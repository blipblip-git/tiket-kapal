'use client'

// components/TombolNikAsli.tsx
// Tombol "Lihat NIK Asli" untuk layar manifest — HANYA dirender untuk Superadmin.
//
// Setiap klik memanggil /api/superadmin/nik-asli yang:
//   1. memeriksa sesi Superadmin (server, bukan tombol yang menyembunyikan),
//   2. mencatat audit_log LEBIH DULU,
//   3. baru mengembalikan NIK utuh.
// NIK yang tampil otomatis disembunyikan lagi setelah 60 detik supaya tidak
// tertinggal di layar petugas (mis. HP ditinggal di loket).

import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'

const LAMA_TAMPIL_MS = 60_000

export default function TombolNikAsli({ pesananId, nama }: { pesananId: string; nama: string }) {
  const [memuat, setMemuat] = useState(false)
  const [nik, setNik] = useState('')
  const [galat, setGalat] = useState('')
  const [terbuka, setTerbuka] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  const tutup = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setTerbuka(false)
    setNik('')
    setGalat('')
  }

  async function buka() {
    setMemuat(true)
    setGalat('')
    setNik('')
    setTerbuka(true)

    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.access_token) {
        setGalat('Sesi Superadmin tidak ditemukan. Silakan login ulang di /superadmin.')
        return
      }

      const respon = await fetch('/api/superadmin/nik-asli', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ pesanan_id: pesananId }),
      })

      const hasil = await respon.json().catch(() => ({}))
      if (!respon.ok) {
        setGalat(hasil?.error || 'Identitas gagal dibuka.')
        return
      }

      setNik(String(hasil.nik || ''))
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        setTerbuka(false)
        setNik('')
      }, LAMA_TAMPIL_MS)
    } catch (err) {
      setGalat(err instanceof Error ? err.message : 'Identitas gagal dibuka.')
    } finally {
      setMemuat(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={buka}
        disabled={memuat}
        className="mt-0.5 inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50 print:hidden"
        title="Buka NIK / No. Paspor asli (tercatat di audit log)"
      >
        {memuat ? '...' : '🔓 NIK / Paspor'}
      </button>

      {terbuka && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:hidden">
          <div className="w-full max-w-xs rounded-xl bg-white p-4 shadow-xl">
            <p className="text-xs font-bold text-gray-900">Identitas Asli Penumpang (NIK / No. Paspor)</p>
            <p className="mt-0.5 text-[11px] text-gray-600 break-words">{nama || '-'}</p>

            {galat ? (
              <p className="mt-3 rounded border border-red-200 bg-red-50 px-2 py-2 text-[11px] font-medium text-red-700">
                {galat}
              </p>
            ) : nik ? (
              <p className="mt-3 rounded border border-gray-200 bg-gray-50 px-2 py-2 text-center font-mono text-base font-bold tracking-wider text-gray-900">
                {nik}
              </p>
            ) : (
              <p className="mt-3 text-center text-[11px] text-gray-500">Memuat identitas...</p>
            )}

            <p className="mt-3 text-[10px] leading-snug text-gray-500">
              Akses ini dicatat di audit log (siapa, kapan, penumpang mana). Identitas tertutup otomatis
              setelah 60 detik.
            </p>

            <button
              type="button"
              onClick={tutup}
              className="mt-3 w-full rounded-lg bg-gray-900 py-2 text-xs font-bold text-white hover:bg-gray-800"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </>
  )
}
