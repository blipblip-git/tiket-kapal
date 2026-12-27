'use client'

// Layar galat milik aplikasi (pengganti layar bawaan Next.js
// "This page couldn't load" yang gelap dan tanpa jalan pulang).
//
// Muncul kalau ada komponen yang gagal dirender atau potongan halaman (chunk)
// gagal diunduh saat pindah halaman — biasanya karena sinyal putus sesaat atau
// aplikasi baru saja di-deploy ulang. Pemakai diberi dua tombol: muat ulang
// halaman, atau kembali ke dasbor perannya (petugas/agen/superadmin).

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { berandaSesi } from '@/lib/beranda'

export default function GalatHalaman({
  error,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const router = useRouter()

  useEffect(() => {
    console.error('Galat halaman:', error)
  }, [error])

  function muatUlang() {
    if (typeof window !== 'undefined') window.location.reload()
  }

  return (
    <div className="min-h-[100dvh] bg-gray-50 flex flex-col items-center justify-center p-6 text-center">
      <h1 className="text-lg font-bold text-gray-900 mb-1">Halaman gagal dimuat</h1>
      <p className="text-sm text-gray-600 mb-5 max-w-xs leading-snug">
        Sinyal mungkin terputus sesaat, atau aplikasi baru saja diperbarui.
        Tekan <b>Muat Ulang</b> untuk mencoba lagi.
      </p>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={muatUlang}
          className="bg-blue-600 text-white px-4 py-2 rounded-md text-sm font-bold hover:bg-blue-700"
        >
          Muat Ulang
        </button>
        <button
          type="button"
          onClick={() => router.replace(berandaSesi())}
          className="bg-gray-200 text-gray-800 px-4 py-2 rounded-md text-sm font-bold hover:bg-gray-300"
        >
          Kembali ke Beranda
        </button>
      </div>

      {error?.message ? (
        <p className="mt-4 text-[10px] text-gray-400 break-all max-w-xs" translate="no">
          {error.message}
        </p>
      ) : null}
    </div>
  )
}
