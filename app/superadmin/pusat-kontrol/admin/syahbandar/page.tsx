// app/superadmin/pusat-kontrol/admin/syahbandar/page.tsx
// Halaman lama. Pengelolaan akun syahbandar pindah ke
// Data Penyewa -> Daftar Penyewa Real -> Daftar Syahbandar -> Akun Syahbandar.
// Link lama diarahkan ke lokasi baru supaya bookmark tidak rusak.
import { redirect } from 'next/navigation'

export default function PindahAkunSyahbandarPage() {
  redirect('/dashboard-superadmin/penyewa/daftar/syahbandar/akun')
}
