'use client'

// Jaring terakhir: dipakai kalau yang gagal adalah kerangka terluar aplikasi
// (root layout). Tidak memakai hook router karena pohon aplikasi belum tentu
// hidup — semua tombol memakai navigasi browser biasa.

import { useEffect } from 'react'
import { berandaSesi } from '@/lib/beranda'

export default function GalatGlobal({
  error,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('Galat global:', error)
  }, [error])

  function muatUlang() {
    if (typeof window !== 'undefined') window.location.reload()
  }

  function kembali() {
    if (typeof window !== 'undefined') window.location.replace(berandaSesi())
  }

  return (
    <html lang="id">
      <body style={{ margin: 0 }}>
        <div
          style={{
            minHeight: '100dvh',
            background: '#f9fafb',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            textAlign: 'center',
            fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
            color: '#111827',
          }}
        >
          <h1 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px' }}>Halaman gagal dimuat</h1>
          <p style={{ fontSize: 14, color: '#4b5563', margin: '0 0 20px', maxWidth: 320, lineHeight: 1.45 }}>
            Sinyal mungkin terputus sesaat, atau aplikasi baru saja diperbarui.
            Tekan <b>Muat Ulang</b> untuk mencoba lagi.
          </p>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              onClick={muatUlang}
              style={{
                background: '#2563eb',
                color: '#fff',
                border: 'none',
                padding: '8px 16px',
                borderRadius: 6,
                fontSize: 14,
                fontWeight: 700,
              }}
            >
              Muat Ulang
            </button>
            <button
              type="button"
              onClick={kembali}
              style={{
                background: '#e5e7eb',
                color: '#1f2937',
                border: 'none',
                padding: '8px 16px',
                borderRadius: 6,
                fontSize: 14,
                fontWeight: 700,
              }}
            >
              Kembali ke Beranda
            </button>
          </div>

          {error?.message ? (
            <p style={{ marginTop: 16, fontSize: 10, color: '#9ca3af', maxWidth: 320, wordBreak: 'break-all' }} translate="no">
              {error.message}
            </p>
          ) : null}
        </div>
      </body>
    </html>
  )
}
