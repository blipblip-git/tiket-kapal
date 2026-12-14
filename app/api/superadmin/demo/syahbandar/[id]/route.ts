import { NextResponse } from 'next/server'
import { uuidValid, wajibSuperadmin } from '@/lib/serverAuth'
import { buatClientDemoAdmin, pesanError, statusDemo } from '@/lib/demoServer'
import { hapusAkunAuthProfil } from '@/lib/akunAuth'
import { hashPasswordServer, kolomPasswordHashBelumAda } from '@/lib/passwordServer'
import { normalisasiNomorHp, nomorHpValid } from '@/lib/nomorHp'
import { keJudul } from '@/lib/teks'

/**
 * EDIT & HAPUS satu akun SYAHBANDAR di database DEMO.
 *
 * PATCH  : ubah nama / daerah / instansi / nomor HP / status, dan reset password
 *          kalau kolom password diisi.
 * DELETE : hapus permanen akun syahbandar demo (termasuk akun login Supabase
 *          Auth demo kalau sudah pernah login).
 */

type KonteksRute = { params: Promise<{ id: string }> }

type AkunDemo = {
  id: string
  nama: string | null
  lokasi: string | null
  unit: string | null
  nomor_hp: string | null
  role: string | null
  operator_id: string | null
  aktif: boolean | null
  auth_user_id: string | null
}

export async function PATCH(request: Request, konteks: KonteksRute) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response

    const status = statusDemo()
    if (!status.siap) {
      return NextResponse.json({ error: status.alasan }, { status: 503 })
    }

    const demo = buatClientDemoAdmin()
    if (!demo) {
      return NextResponse.json({ error: 'Klien database demo tidak tersedia.' }, { status: 503 })
    }

    const { id } = await konteks.params
    if (!uuidValid(id)) {
      return NextResponse.json({ error: 'ID akun syahbandar demo tidak valid' }, { status: 400 })
    }

    const { data: targetData, error: errorCari } = await demo
      .from('profiles')
      .select('id, nama, lokasi, unit, nomor_hp, role, operator_id, aktif')
      .eq('id', id)
      .maybeSingle()

    if (errorCari) {
      return NextResponse.json({ error: 'Gagal memeriksa akun demo: ' + errorCari.message }, { status: 500 })
    }

    const target = (targetData || null) as AkunDemo | null
    if (!target) {
      return NextResponse.json({ error: 'Akun syahbandar demo tidak ditemukan' }, { status: 404 })
    }

    if ((target.role || '').trim().toLowerCase() !== 'syahbandar' || target.operator_id) {
      return NextResponse.json({
        error: 'Hanya akun syahbandar demo yang boleh diubah dari halaman ini.'
      }, { status: 403 })
    }

    const body = await request.json()
    const { nama, lokasi, unit, nomor_hp, aktif, password } = body

    // `aktif` saja (tombol Nonaktifkan/Aktifkan) tidak boleh dipaksa mengirim
    // nama/daerah/instansi: akun lama bisa saja belum punya daerah.
    const ubahIdentitas = nama !== undefined || lokasi !== undefined || unit !== undefined
    const namaBersih = nama === undefined ? (target.nama || '') : String(nama).trim()
    const lokasiBersih = lokasi === undefined ? (target.lokasi || '') : String(lokasi).trim()
    const unitBersih = unit === undefined ? (target.unit || '') : String(unit).trim()

    if (ubahIdentitas && (!namaBersih || !lokasiBersih || !unitBersih)) {
      return NextResponse.json({
        error: 'Nama, daerah/pos, dan instansi wajib diisi'
      }, { status: 400 })
    }

    let nomorHpBersih: string | null = target.nomor_hp
    if (nomor_hp !== undefined) {
      const teksHp = String(nomor_hp || '').trim()
      // Nomor HP tidak boleh dikosongkan: sejak login Syahbandar memakai
      // No. HP + password, akun tanpa nomor HP tidak bisa dipakai petugas.
      if (!nomorHpValid(teksHp)) {
        return NextResponse.json({
          error: 'Nomor HP petugas wajib diisi dengan benar (contoh 0810xxxxxxxx) — dipakai untuk login.'
        }, { status: 400 })
      }
      nomorHpBersih = normalisasiNomorHp(teksHp)

      const { data: pemakai } = await demo
        .from('profiles')
        .select('id, nama')
        .eq('nomor_hp', nomorHpBersih)
        .neq('id', id)
        .maybeSingle()

      if (pemakai) {
        return NextResponse.json({
          error: `Nomor HP ${nomorHpBersih} sudah dipakai akun ${pemakai.nama || 'lain'} di database demo.`
        }, { status: 409 })
      }
    }

    const update: Record<string, unknown> = {
      nomor_hp: nomorHpBersih,
      email: null,
      operator_id: null
    }

    // Identitas hanya ditulis kalau memang dikirim, supaya tombol status tidak
    // menimpa nama/daerah/instansi dengan nilai kosong.
    if (ubahIdentitas) {
      update.nama = keJudul(namaBersih)
      update.lokasi = lokasiBersih
      update.unit = keJudul(unitBersih)
    }

    if (typeof aktif === 'boolean') update.aktif = aktif

    // Password hanya diganti kalau diisi (dipakai sebagai reset password).
    const passwordBersih = String(password || '')
    if (passwordBersih) {
      if (passwordBersih.length < 8) {
        return NextResponse.json({ error: 'Password minimal 8 karakter' }, { status: 400 })
      }
      update.password_hash = hashPasswordServer(passwordBersih)
      update.password_plain = null
    }

    let { error: errorSimpan } = await demo.from('profiles').update(update).eq('id', id)

    if (errorSimpan && kolomPasswordHashBelumAda(errorSimpan)) {
      delete update.password_hash
      // Jangan menulis password_plain kosong: itu menghapus password akun lama.
      if (passwordBersih) update.password_plain = passwordBersih
      else delete update.password_plain
      ;({ error: errorSimpan } = await demo.from('profiles').update(update).eq('id', id))
    }

    if (errorSimpan) {
      return NextResponse.json({ error: 'Gagal menyimpan: ' + errorSimpan.message }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      message: 'Akun syahbandar demo disimpan'
    })
  } catch (error: unknown) {
    console.error('Error edit syahbandar demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}


export async function DELETE(request: Request, konteks: KonteksRute) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response

    const status = statusDemo()
    if (!status.siap) {
      return NextResponse.json({ error: status.alasan }, { status: 503 })
    }

    const demo = buatClientDemoAdmin()
    if (!demo) {
      return NextResponse.json({ error: 'Klien database demo tidak tersedia.' }, { status: 503 })
    }

    const { id } = await konteks.params
    if (!uuidValid(id)) {
      return NextResponse.json({ error: 'ID akun syahbandar demo tidak valid' }, { status: 400 })
    }

    const { data: targetData, error: errorCari } = await demo
      .from('profiles')
      .select('id, nama, role, operator_id, auth_user_id')
      .eq('id', id)
      .maybeSingle()

    if (errorCari) {
      return NextResponse.json({ error: 'Gagal memeriksa akun demo: ' + errorCari.message }, { status: 500 })
    }

    const target = (targetData || null) as AkunDemo | null
    if (!target) {
      return NextResponse.json({ error: 'Akun syahbandar demo tidak ditemukan' }, { status: 404 })
    }

    if ((target.role || '').trim().toLowerCase() !== 'syahbandar') {
      return NextResponse.json({
        error: 'Hanya akun syahbandar demo yang boleh dihapus dari halaman ini.'
      }, { status: 403 })
    }

    const { error: errorHapus } = await demo.from('profiles').delete().eq('id', id)
    if (errorHapus) {
      return NextResponse.json({ error: 'Gagal hapus profil demo: ' + errorHapus.message }, { status: 500 })
    }

    // Akun Supabase Auth demo dibuat saat login pertama dengan email
    // `staf-<id profil>@akun.tempakul.app` (kolom auth_user_id bisa kosong kalau
    // baris profil belum sempat disimpan), jadi pencarian lewat helper:
    // id profil, email staf, dan user_metadata.profil_id.
    try {
      const hasilAuth = await hapusAkunAuthProfil(demo, [id])
      if (hasilAuth.gagal > 0) {
        console.warn('hapus syahbandar demo: ' + hasilAuth.gagal + ' akun login gagal dihapus')
      }
    } catch (err: unknown) {
      console.warn('hapus syahbandar demo: akun login gagal dihapus —', err instanceof Error ? err.message : String(err))
    }

    return NextResponse.json({ success: true, message: 'Akun syahbandar demo dihapus' })
  } catch (error: unknown) {
    console.error('Error hapus syahbandar demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}
