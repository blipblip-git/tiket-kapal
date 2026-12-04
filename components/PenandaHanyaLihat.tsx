'use client'

import { useEffect } from 'react'

// components/PenandaHanyaLihat.tsx
// Spanduk + palang pintu untuk akun ASISTEN (role 'asisten').
//
// Pemilik meminta akun asisten benar-benar hanya bisa MEMBACA: tidak bisa
// mengeksekusi perintah, mengirim, menyimpan, menyalin, maupun mencetak.
//
// Yang bisa dikunci dari halaman web:
//   • klik kanan / menu konteks
//   • salin & potong (Ctrl+C / Ctrl+X) dan seleksi teks
//   • simpan halaman (Ctrl+S) dan cetak (Ctrl+P / tombol Print / PrintScreen)
//   • tarik-lepas (drag) gambar/teks ke luar halaman
//
// Yang TIDAK bisa dikunci dari halaman web — perlu diketahui pemilik:
//   • tangkapan layar dari tombol HP, aplikasi screenshot, atau kamera
//     perangkat lain. Tidak ada satu pun situs yang bisa mencegahnya.
//   • siapa pun yang memotret layar. Jadi larangan screenshot hanya bisa
//     ditegakkan lewat aturan internal, bukan lewat kode.
//
// Pengaman yang sebenarnya ada di database: supabase/role-asisten.sql menolak
// semua INSERT/UPDATE/DELETE dari akun asisten, jadi data tidak mungkin berubah
// walau tombolnya diakali lewat DevTools.
export default function PenandaHanyaLihat({ nama }: { nama?: string }) {
  useEffect(() => {
    const cegah = (e: Event) => {
      e.preventDefault()
    }

    const cegahTombol = (e: KeyboardEvent) => {
      const tekanCtrl = e.ctrlKey || e.metaKey
      const huruf = (e.key || '').toLowerCase()

      // PrintScreen: sebagian browser tidak mengizinkan pembatalan, tetapi
      // tetap dicoba supaya clipboard tidak terisi.
      if (e.key === 'PrintScreen' || e.key === 'Snapshot') {
        e.preventDefault()
        return
      }

      // Ctrl/Cmd + P (cetak), S (simpan), C/X/A (salin), U (lihat sumber).
      if (tekanCtrl && ['p', 's', 'c', 'x', 'a', 'u'].includes(huruf)) {
        e.preventDefault()
      }
    }

    window.addEventListener('contextmenu', cegah)
    window.addEventListener('copy', cegah)
    window.addEventListener('cut', cegah)
    window.addEventListener('dragstart', cegah)
    window.addEventListener('beforeprint', cegah)
    window.addEventListener('keydown', cegahTombol)

    // window.print() dipanggil tombol browser: dibuat tidak berefek.
    const cetakAsli = window.print
    window.print = () => {
      // sengaja tidak melakukan apa pun
    }

    return () => {
      window.removeEventListener('contextmenu', cegah)
      window.removeEventListener('copy', cegah)
      window.removeEventListener('cut', cegah)
      window.removeEventListener('dragstart', cegah)
      window.removeEventListener('beforeprint', cegah)
      window.removeEventListener('keydown', cegahTombol)
      window.print = cetakAsli
    }
  }, [])

  return (
    <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-amber-900 flex-shrink-0">
      <p className="text-[11px] md:text-sm font-bold leading-tight">
        👁️ Mode Hanya Lihat{nama ? ` — ${nama}` : ''}
      </p>
      <p className="mt-0.5 text-[10px] md:text-xs leading-tight">
        Hanya bisa membaca. Tambah, ubah, hapus, kirim, simpan, salin, dan cetak dikunci.
      </p>
    </div>
  )
}
