'use client'

// app/dashboard-superadmin/penyewa/demo/syahbandar/jam-kerja/page.tsx
// Setting jam kerja syahbandar untuk database DEMO (khusus Superadmin REAL).

import PengaturanJamSyahbandar from '@/components/PengaturanJamSyahbandar'

export default function JamKerjaSyahbandarDemoPage() {
  return (
    <PengaturanJamSyahbandar
      mode="demo"
      kembaliKe="/dashboard-superadmin/penyewa/demo/syahbandar"
    />
  )
}
