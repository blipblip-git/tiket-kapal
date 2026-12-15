import { connection, NextResponse } from 'next/server'
import { wajibSuperadmin } from '@/lib/serverAuth'
import { pesanError } from '@/lib/demoServer'
import { bacaJamSyahbandar, simpanJamSyahbandar } from '@/lib/jamKerjaServer'

/**
 * Jam kerja SYAHBANDAR di database REAL (khusus Superadmin).
 *
 * Disimpan di baris PLATFORM pengaturan_sistem (operator_id NULL) — bukan baris
 * penyewa. Penyewa/Admin Utama tidak bisa mengubah baris ini.
 *
 * GET : baca jam kerja platform (kalau baris belum ada → nilai bawaan 06:00-17:00).
 * PUT : simpan jam kerja platform.
 */

export async function GET(request: Request) {
  // WAJIB di luar try/catch (sinyal prerender Next).
  await connection()

  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response

    const { data, error } = await bacaJamSyahbandar(auth.admin)
    if (error) {
      return NextResponse.json(
        { error: 'Gagal membaca jam kerja syahbandar: ' + error },
        { status: 500 }
      )
    }

    return NextResponse.json({ pengaturan: data })
  } catch (error: unknown) {
    console.error('Error baca jam kerja syahbandar:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response

    const body = await request.json()
    const { data, error } = await simpanJamSyahbandar(auth.admin, body || {}, auth.profile.nama || 'Superadmin')

    if (error) return NextResponse.json({ error: error }, { status: 400 })

    return NextResponse.json({
      success: true,
      message: 'Jam kerja syahbandar berhasil disimpan.',
      pengaturan: data
    })
  } catch (error: unknown) {
    console.error('Error simpan jam kerja syahbandar:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}
