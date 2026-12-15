import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { pesanError } from '@/lib/demoServer'
import { hapusAkunAuthProfil } from '@/lib/akunAuth'
import { hashPasswordServer, kolomPasswordHashBelumAda } from '@/lib/passwordServer'
import { normalisasiNomorHp, nomorHpValid, varianNomorHp } from '@/lib/nomorHp'
import { keJudul } from '@/lib/teks'
import { uuidValid } from '@/lib/serverAuth'
import { kolomDibuatOlehBelumAda, PESAN_SQL_PETUGAS, wajibPimpinanSyahbandar } from '@/lib/syahbandarAuth'

/**
 * KELOLA satu akun PETUGAS Syahbandar (dari Pimpinan daerahnya).
 *
 * PATCH  : edit identitas (nama, No. HP, unit/instansi), reset password,
 *          aktif/nonaktif.
 * DELETE : hapus permanen (termasuk akun Supabase Auth kalau sudah pernah login).
 *
 * Hanya akun `role='syahbandar'` di daerah si pimpinan DAN `dibuat_oleh` terisi
 * (petugas) yang boleh disentuh. Akun pimpinan sendiri & akun daerah lain
 * ditolak 404.
 */

type KonteksRute = { params: Promise<{ id: string }> }

type AkunPetugas = {
  id: string
  nama: string | null
  role: string | null
  lokasi: string | null
  unit: string | null
  aktif: boolean | null
  dibuat_oleh: string | null
}

async function ambilPetugas(
  admin: SupabaseClient,
  id: string
): Promise<{ target: AkunPetugas | null; error: string | null }> {
  const { data, error } = await admin
    .from('profiles')
    .select('id, nama, role, lokasi, unit, aktif, dibuat_oleh')
    .eq('id', id)
    .maybeSingle()

  if (error) return { target: null, error: error.message }
  return { target: (data as AkunPetugas | null) || null, error: null }
}

/** Target sah = akun petugas (dibuat_oleh terisi) di daerah pimpinan ini. */
function petugasSah(target: AkunPetugas | null, lokasi: string): target is AkunPetugas {
  return Boolean(
    target &&
      (target.role || '').trim().toLowerCase() === 'syahbandar' &&
      String(target.lokasi || '').trim() === lokasi &&
      target.dibuat_oleh
  )
}

export async function PATCH(request: Request, konteks: KonteksRute) {
  try {
    const auth = await wajibPimpinanSyahbandar(request)
    if (!auth.ok) return auth.response

    const { admin, profile } = auth
    const { id } = await konteks.params
    if (!uuidValid(id)) {
      return NextResponse.json({ error: 'ID akun petugas tidak valid.' }, { status: 400 })
    }

    const { target, error: errorCari } = await ambilPetugas(admin, id)
    if (errorCari) {
      if (kolomDibuatOlehBelumAda({ message: errorCari })) {
        return NextResponse.json({ error: PESAN_SQL_PETUGAS }, { status: 503 })
      }
      return NextResponse.json({ error: 'Gagal memeriksa akun petugas: ' + errorCari }, { status: 500 })
    }

    const lokasi = String(profile.lokasi || '').trim()
    if (!petugasSah(target, lokasi)) {
      return NextResponse.json(
        { error: 'Akun tidak ditemukan di daftar petugas daerah Anda.' },
        { status: 404 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const update: Record<string, unknown> = {}

    if (body?.aktif !== undefined) {
      const aktif = body.aktif === true
      update.aktif = aktif
      update.dinonaktifkan_oleh = aktif ? null : profile.id
      update.waktu_dinonaktifkan = aktif ? null : new Date().toISOString()
    }

    if (body?.nama !== undefined && String(body.nama || '').trim()) {
      update.nama = keJudul(String(body.nama).trim())
    }

    if (body?.unit !== undefined) {
      const unitBersih = String(body.unit || '').trim()
      update.unit = keJudul(
        unitBersih || String(profile.unit || '').trim() || `KSOP ${lokasi}`
      )
    }

    // Nomor HP = identitas login. Bila diubah: wajib valid dan belum dipakai akun lain.
    if (body?.nomor_hp !== undefined) {
      const nomorHpBersih = normalisasiNomorHp(body.nomor_hp)
      if (!nomorHpValid(body.nomor_hp)) {
        return NextResponse.json(
          { error: 'Nomor HP petugas wajib diisi dengan format 08xxxxxxxxxx (dipakai untuk login).' },
          { status: 400 }
        )
      }

      const { data: pemakai } = await admin
        .from('profiles')
        .select('id, nama')
        .in('nomor_hp', varianNomorHp(nomorHpBersih))
        .neq('id', id)
        .limit(1)
        .maybeSingle()

      if (pemakai) {
        return NextResponse.json(
          { error: `Nomor HP ${nomorHpBersih} sudah dipakai akun ${pemakai.nama || 'lain'}.` },
          { status: 409 }
        )
      }

      update.nomor_hp = nomorHpBersih
    }

    const passwordBaru = body?.password === undefined ? '' : String(body.password || '')
    if (passwordBaru) {
      if (passwordBaru.length < 8) {
        return NextResponse.json({ error: 'Password minimal 8 karakter.' }, { status: 400 })
      }
      update.password_hash = hashPasswordServer(passwordBaru)
      update.password_plain = null
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: 'Tidak ada perubahan yang dikirim.' }, { status: 400 })
    }

    let { error: errorUbah } = await admin.from('profiles').update(update).eq('id', id)

    if (errorUbah && Object.prototype.hasOwnProperty.call(update, 'password_hash') && kolomPasswordHashBelumAda(errorUbah)) {
      // Database lama: simpan password apa adanya.
      const cadangan: Record<string, unknown> = { ...update }
      delete cadangan.password_hash
      delete cadangan.password_plain
      ;({ error: errorUbah } = await admin
        .from('profiles')
        .update({ ...cadangan, password_plain: passwordBaru })
        .eq('id', id))
    }

    if (errorUbah && /dinonaktifkan_oleh|waktu_dinonaktifkan/i.test(errorUbah.message || '')) {
      // Kolom audit nonaktif belum ada: cukup ubah status aktif.
      const { error: errorUlang } = await admin
        .from('profiles')
        .update({ aktif: update.aktif })
        .eq('id', id)
      errorUbah = errorUlang
    }

    if (
      errorUbah &&
      (errorUbah.code === '23505' ||
        /duplicate key|profiles_nomor_hp_unik/i.test(errorUbah.message || ''))
    ) {
      return NextResponse.json(
        { error: 'Nomor HP sudah dipakai akun lain. Satu nomor HP hanya untuk satu login.' },
        { status: 409 }
      )
    }

    if (errorUbah) {
      return NextResponse.json({ error: 'Gagal mengubah akun petugas: ' + errorUbah.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, message: 'Akun petugas diperbarui.' })
  } catch (error: unknown) {
    console.error('Error ubah petugas syahbandar:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}

export async function DELETE(request: Request, konteks: KonteksRute) {
  try {
    const auth = await wajibPimpinanSyahbandar(request)
    if (!auth.ok) return auth.response

    const { admin, profile } = auth
    const { id } = await konteks.params
    if (!uuidValid(id)) {
      return NextResponse.json({ error: 'ID akun petugas tidak valid.' }, { status: 400 })
    }

    const { target, error: errorCari } = await ambilPetugas(admin, id)
    if (errorCari) {
      if (kolomDibuatOlehBelumAda({ message: errorCari })) {
        return NextResponse.json({ error: PESAN_SQL_PETUGAS }, { status: 503 })
      }
      return NextResponse.json({ error: 'Gagal memeriksa akun petugas: ' + errorCari }, { status: 500 })
    }

    const lokasi = String(profile.lokasi || '').trim()
    if (!petugasSah(target, lokasi)) {
      return NextResponse.json(
        { error: 'Akun tidak ditemukan di daftar petugas daerah Anda.' },
        { status: 404 }
      )
    }

    const { error: errorHapus } = await admin.from('profiles').delete().eq('id', id)
    if (errorHapus) {
      return NextResponse.json({ error: 'Gagal menghapus akun petugas: ' + errorHapus.message }, { status: 500 })
    }

    // Akun login Supabase Auth ikut dibersihkan supaya tidak jadi akun yatim.
    await hapusAkunAuthProfil(admin, [id])

    return NextResponse.json({ success: true, message: 'Akun petugas dihapus.' })
  } catch (error: unknown) {
    console.error('Error hapus petugas syahbandar:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}

