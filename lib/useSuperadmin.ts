// lib/useSuperadmin.ts
// Satu tempat untuk menjawab: "apakah yang sedang memakai layar ini Superadmin?"
// Dipakai halaman manifest (Syahbandar, Petugas, Admin) untuk menampilkan tombol
// "Lihat NIK Asli". Ini hanya menyembunyikan tombol — izin sesungguhnya tetap
// diperiksa server di /api/superadmin/nik-asli (wajibSuperadmin).

import { useEffect, useState } from 'react'
import { getProfile } from '@/lib/supabase'

export function useApakahSuperadmin(): boolean {
  const [superadmin, setSuperadmin] = useState(false)

  useEffect(() => {
    let batal = false

    // utamakanAuth: yang menentukan adalah sesi Supabase Auth (Superadmin),
    // bukan sesi lokal petugas yang mungkin masih tersisa di browser yang sama.
    getProfile({ utamakanAuth: true })
      .then((profil) => {
        if (batal) return
        setSuperadmin(Boolean(profil && profil.role === 'superadmin' && profil.aktif !== false))
      })
      .catch(() => {
        if (!batal) setSuperadmin(false)
      })

    return () => {
      batal = true
    }
  }, [])

  return superadmin
}
