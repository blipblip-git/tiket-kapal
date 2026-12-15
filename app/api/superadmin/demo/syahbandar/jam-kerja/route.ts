import { connection, NextResponse } from 'next/server'
import { wajibSuperadmin } from '@/lib/serverAuth'
import { buatClientDemoAdmin, pesanError, statusDemo } from '@/lib/demoServer'
import { bacaJamSyahbandar, simpanJamSyahbandar } from '@/lib/jamKerjaServer'

/**
 * Jam kerja SYAHBANDAR di database DEMO (khusus Superadmin REAL).
 *
 * Sama seperti versi REAL: baris PLATFORM pengaturan_sistem (operator_id NULL).
 * Database REAL tidak pernah disentuh dari route ini.
 *
 * GET : baca jam kerja syahbandar demo.
 * PUT : simpan jam kerja syahbandar demo.
 */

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

    const { data, error } = await bacaJamSyahbandar(demo)
    if (error) {
      return NextResponse.json(
        { error: 'Gagal membaca jam kerja syahbandar demo: ' + error },
        { status: 500 }
      )
    }

    return NextResponse.json({ pengaturan: data })
  } catch (error: unknown) {
    console.error('Error baca jam kerja syahbandar demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}

export async function PUT(request: Request) {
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
    const { data, error } = await simpanJamSyahbandar(demo, body || {}, auth.profile.nama || 'Superadmin')

    if (error) return NextResponse.json({ error: error }, { status: 400 })

    return NextResponse.json({
      success: true,
      message: 'Jam kerja syahbandar demo berhasil disimpan.',
      pengaturan: data
    })
  } catch (error: unknown) {
    console.error('Error simpan jam kerja syahbandar demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}
