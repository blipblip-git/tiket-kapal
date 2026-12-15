import { connection, NextResponse } from 'next/server'
import { pesanError } from '@/lib/demoServer'
import { hashPasswordServer, kolomPasswordHashBelumAda } from '@/lib/passwordServer'
import { normalisasiNomorHp, nomorHpValid, varianNomorHp } from '@/lib/nomorHp'
import { keJudul } from '@/lib/teks'
import {
  kolomDibuatOlehBelumAda,
  PESAN_SQL_PETUGAS,
  wajibPimpinanSyahbandar
} from '@/lib/syahbandarAuth'

/**
 * AKUN PETUGAS SYAHBANDAR (dibuat & dikelola Pimpinan daerah).
 *
 * Alur akun Syahbandar:
 *   Superadmin (Pusat Kontrol -> Akun Syahbandar) membuat akun PIMPINAN per
 *   daerah (profiles.dibuat_oleh = NULL). Pimpinan itu lalu membuat akun
 *   PETUGAS untuk daerahnya sendiri lewat beranda /syahbandar -> kartu
 *   "Akun Petugas" (profiles.dibuat_oleh = id pimpinan).
 *
 * Semua penyaringan memakai service role di SERVER:
 *   - daerah selalu dari profiles.lokasi si pimpinan (bukan dari body/URL),
 *   - akun yang bisa dikelola hanya akun syahbandar di daerah itu yang
 *     dibuat_oleh-nya terisi (petugas), jadi akun pimpinan & daerah lain aman.
 *
 * Route ini dipakai REAL maupun DEMO: database yang disentuh selalu database
 * aplikasi yang sedang berjalan (buatClientAdmin), jadi instalasi DEMO
 * otomatis membuat petugas di database DEMO.
 */

const KOLOM_DAFTAR = 'id, nama, nomor_hp, unit, aktif, created_at'

export async function GET(request: Request) {
  // WAJIB di luar try/catch (sinyal prerender Next).
  await connection()

  try {
    const auth = await wajibPimpinanSyahbandar(request)
    if (!auth.ok) return auth.response

    const { admin, profile } = auth
    const lokasi = String(profile.lokasi || '').trim()

    const { data, error } = await admin
      .from('profiles')
      .select(KOLOM_DAFTAR)
      .eq('role', 'syahbandar')
      .eq('lokasi', lokasi)
      .not('dibuat_oleh', 'is', null)
      .order('nama', { ascending: true })

    if (error) {
      if (kolomDibuatOlehBelumAda(error)) {
        return NextResponse.json({ error: PESAN_SQL_PETUGAS }, { status: 503 })
      }
      return NextResponse.json(
        { error: 'Gagal membaca akun petugas: ' + error.message },
        { status: 500 }
      )
    }

    return NextResponse.json({ lokasi, akun: data || [] })
  } catch (error: unknown) {
    console.error('Error daftar petugas syahbandar:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await wajibPimpinanSyahbandar(request)
    if (!auth.ok) return auth.response

    const { admin, profile } = auth
    const lokasi = String(profile.lokasi || '').trim()

    const body = await request.json().catch(() => ({}))
    const namaBersih = String(body?.nama || '').trim()
    const passwordBersih = String(body?.password || '')
    const unitBersih =
      String(body?.unit || '').trim() || String(profile.unit || '').trim() || `KSOP ${lokasi}`

    if (!namaBersih) {
      return NextResponse.json({ error: 'Nama petugas wajib diisi.' }, { status: 400 })
    }

    if (passwordBersih.length < 8) {
      return NextResponse.json({ error: 'Password minimal 8 karakter.' }, { status: 400 })
    }

    if (!nomorHpValid(body?.nomor_hp)) {
      return NextResponse.json(
        { error: 'Nomor HP petugas wajib diisi dengan format 08xxxxxxxxxx (dipakai untuk login).' },
        { status: 400 }
      )
    }

    const nomorHpBersih = normalisasiNomorHp(body?.nomor_hp)

    // Satu nomor HP = satu akun login (semua penulisan 08/62/+62 dianggap sama).
    const { data: pemakai } = await admin
      .from('profiles')
      .select('id, nama')
      .in('nomor_hp', varianNomorHp(nomorHpBersih))
      .limit(1)
      .maybeSingle()

    if (pemakai) {
      return NextResponse.json(
        { error: `Nomor HP ${nomorHpBersih} sudah dipakai akun ${pemakai.nama || 'lain'}.` },
        { status: 409 }
      )
    }

    const profilDasar = {
      id: crypto.randomUUID(),
      email: null,
      nama: keJudul(namaBersih),
      // Daerah dipaksa sama dengan daerah si pimpinan.
      lokasi,
      unit: keJudul(unitBersih),
      nomor_hp: nomorHpBersih,
      role: 'syahbandar',
      aktif: true,
      operator_id: null, // akun platform lintas penyewa
      dibuat_oleh: profile.id
    }

    let profileError = (
      await admin
        .from('profiles')
        .insert({ ...profilDasar, password_hash: hashPasswordServer(passwordBersih) })
    ).error

    if (profileError && kolomPasswordHashBelumAda(profileError)) {
      // Database lama: tetap jalan dengan kolom password_plain.
      profileError = (
        await admin
          .from('profiles')
          .insert({ ...profilDasar, password_plain: passwordBersih })
      ).error
    }

    if (profileError) {
      if (kolomDibuatOlehBelumAda(profileError)) {
        return NextResponse.json({ error: PESAN_SQL_PETUGAS }, { status: 503 })
      }
      if (profileError.code === '23505' || /duplicate key|profiles_nomor_hp_unik/i.test(profileError.message || '')) {
        return NextResponse.json(
          { error: 'Nomor HP sudah dipakai akun lain. Satu nomor HP hanya untuk satu login.' },
          { status: 409 }
        )
      }
      return NextResponse.json({ error: 'Profile Error: ' + profileError.message }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      message: 'Akun petugas berhasil dibuat',
      akun: {
        id: profilDasar.id,
        nama: profilDasar.nama,
        lokasi: profilDasar.lokasi,
        unit: profilDasar.unit,
        nomor_hp: profilDasar.nomor_hp,
        aktif: true
      }
    })
  } catch (error: unknown) {
    console.error('Error tambah petugas syahbandar:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}
