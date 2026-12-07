'use client'

// components/PenandaAkun.tsx
// Pita identitas akun di PALING ATAS semua halaman staf:
//
//   ADMINUTAMA (SADEWA)
//
// Dipasang sekali di app/layout.tsx, jadi tidak ada halaman yang terlewat —
// termasuk hasil 🖨️ Cetak / simpan PDF (bukan hanya pratinjau di layar).
// Halaman pembeli (beranda, pilih jadwal, form, pembayaran, e-tiket, cek
// tiket) tidak pernah menampilkannya; daftar halaman staf ada di
// lib/penandaAkun.ts.
//
// Isi teks: label peran + nama profil yang sedang login. Agen & petugas
// memakai sesi lokal (getOperatorSession); Admin Utama memakai sesi Supabase
// Auth (getProfile).
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { getOperatorSession, getProfile } from '@/lib/supabase'
import { perluPenandaAkun, teksPenandaAkun } from '@/lib/penandaAkun'

export default function PenandaAkun() {
  const pathname = usePathname() || ''
  const tampil = perluPenandaAkun(pathname)
  const [identitas, setIdentitas] = useState('')

  useEffect(() => {
    // Tidak ada setState di badan effect: identitas hanya ditulis setelah
    // membaca sesi (async), supaya tidak memicu render berantai saat mount.
    if (!tampil) return

    let masihAktif = true

    async function muat() {
      let profil = getOperatorSession()
      if (!profil) profil = await getProfile()
      if (!masihAktif || !profil) return
      setIdentitas(teksPenandaAkun(profil.nama, profil.role))
    }

    muat()
    return () => {
      masihAktif = false
    }
  }, [tampil, pathname])

  if (!tampil || !identitas) return null

  return (
    <div
      data-penanda-akun
      className="w-full bg-gray-900 text-white text-[10px] md:text-xs font-bold tracking-wide uppercase px-3 py-[3px] sticky top-0 z-50 print:static print:z-auto print:bg-white print:text-black print:border-b print:border-gray-800 print:px-0"
    >
      <span className="block max-w-[1600px] mx-auto leading-tight">{identitas}</span>
    </div>
  )
}
