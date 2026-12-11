import { connection, NextResponse } from 'next/server'
import { wajibSuperadmin } from '@/lib/serverAuth'
import { buatClientDemoAdmin, pesanError, statusDemo } from '@/lib/demoServer'
import { hashPasswordServer, kolomPasswordHashBelumAda } from '@/lib/passwordServer'
import { normalisasiNomorHp, nomorHpValid } from '@/lib/nomorHp'
import { keJudul } from '@/lib/teks'

/**
 * Akun SYAHBANDAR di database DEMO.
 *
 * Dibuka dari Superadmin REAL -> Data Penyewa -> Daftar Penyewa Demo ->
 * kartu "Akun Syahbandar". Demo tidak punya Superadmin sendiri, jadi akun
 * syahbandar demo dibuat dari REAL memakai service role key demo di server.
 * Database REAL tidak pernah disentuh di sini.
 *
 * GET  : daftar akun syahbandar demo.
 * POST : buat akun syahbandar demo (role `syahbandar`, satu akun satu daerah).
 */

const KOLOM_DASAR = 'id, nama, lokasi, unit, nomor_hp, aktif, created_at'

// Kolom `lokasi`/`unit` opsional: database demo lama belum punya keduanya.
type BarisAkunDemo = {
  id: string
  nama: string | null
  lokasi?: string | null
  unit?: string | null
  nomor_hp: string | null
  aktif: boolean | null
  created_at: string | null
}

export async function GET(request: Request) {
  // WAJIB di luar try/catch (sinyal prerender Next).
  await connection()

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

    let data: BarisAkunDemo[] | null = null
    let error: { message: string } | null = null

    ;({ data, error } = await demo
      .from('profiles')
      .select(KOLOM_DASAR)
      .eq('role', 'syahbandar')
      .order('nama', { ascending: true }))

    if (error && /lokasi|unit/i.test(error.message || '')) {
      // Skema demo lama belum punya kolom lokasi/unit.
      ;({ data, error } = await demo
        .from('profiles')
        .select('id, nama, nomor_hp, aktif, created_at')
        .eq('role', 'syahbandar')
        .order('nama', { ascending: true }))
    }

    if (error) {
      return NextResponse.json(
        { error: 'Gagal membaca akun syahbandar demo: ' + error.message },
        { status: 500 }
      )
    }

    return NextResponse.json({ akun: data || [] })
  } catch (error: unknown) {
    console.error('Error daftar syahbandar demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}

export async function POST(request: Request) {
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

    const body = await request.json()
    const { nama, lokasi, unit, nomor_hp, password } = body

    const namaBersih = String(nama || '').trim()
    const lokasiBersih = String(lokasi || '').trim()
    const unitBersih = String(unit || '').trim()
    const passwordBersih = String(password || '')

    if (!namaBersih || !lokasiBersih || !unitBersih || !passwordBersih) {
      return NextResponse.json({ error: 'Data tidak lengkap' }, { status: 400 })
    }

    if (passwordBersih.length < 8) {
      return NextResponse.json({ error: 'Password minimal 8 karakter' }, { status: 400 })
    }

    // Nomor HP opsional (hanya untuk kontak/WA). Kalau diisi harus valid & unik.
    let nomorHpBersih: string | null = null
    if (nomor_hp && String(nomor_hp).trim()) {
      if (!nomorHpValid(nomor_hp)) {
        return NextResponse.json({
          error: 'Nomor HP tidak valid. Gunakan format 08xxxxxxxxxx.'
        }, { status: 400 })
      }
      nomorHpBersih = normalisasiNomorHp(nomor_hp)

      const { data: pemakai } = await demo
        .from('profiles')
        .select('id, nama')
        .eq('nomor_hp', nomorHpBersih)
        .maybeSingle()

      if (pemakai) {
        return NextResponse.json({
          error: `Nomor HP ${nomorHpBersih} sudah dipakai akun ${pemakai.nama || 'lain'} di database demo.`
        }, { status: 409 })
      }
    }

    const profilDasar = {
      id: crypto.randomUUID(),
      email: null,
      nama: keJudul(namaBersih),
      lokasi: lokasiBersih,
      unit: keJudul(unitBersih),
      nomor_hp: nomorHpBersih,
      role: 'syahbandar',
      aktif: true,
      operator_id: null // akun platform lintas penyewa
    }

    let profileError = (await demo
      .from('profiles')
      .insert({ ...profilDasar, password_hash: hashPasswordServer(passwordBersih) })
    ).error

    if (profileError && kolomPasswordHashBelumAda(profileError)) {
      // Skema demo lama: tetap jalan dengan cara lama.
      profileError = (await demo
        .from('profiles')
        .insert({ ...profilDasar, password_plain: passwordBersih })
      ).error
    }

    if (profileError) {
      return NextResponse.json(
        { error: 'Profile Error: ' + profileError.message },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      message: 'Akun syahbandar demo berhasil dibuat',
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
    console.error('Error tambah syahbandar demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}
