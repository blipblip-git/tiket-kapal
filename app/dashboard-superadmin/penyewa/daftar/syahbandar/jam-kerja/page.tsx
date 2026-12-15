'use client'

// app/dashboard-superadmin/penyewa/daftar/syahbandar/jam-kerja/page.tsx
// Setting jam kerja syahbandar untuk database REAL (khusus Superadmin).

import PengaturanJamSyahbandar from '@/components/PengaturanJamSyahbandar'

export default function JamKerjaSyahbandarRealPage() {
  return (
    <PengaturanJamSyahbandar
      mode="real"
      kembaliKe="/dashboard-superadmin/penyewa/daftar/syahbandar"
    />
  )
}
