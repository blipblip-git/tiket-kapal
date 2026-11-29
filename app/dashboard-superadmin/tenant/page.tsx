import { redirect } from 'next/navigation'

// Halaman lama "Manajemen Tenant" membuat akun penyewa langsung dari browser
// lewat supabase.auth.signUp(). Itu bertentangan dengan aturan platform:
//
//   Akun Admin Utama / penyewa HANYA dibuat Superadmin, yaitu lewat
//   /api/superadmin/tambah-penyewa (token Superadmin diperiksa di server).
//
// Halaman ini tidak ditautkan dari mana pun sejak Pusat Kontrol memakai
// /dashboard-superadmin/penyewa/daftar. Dipertahankan sebagai pengalihan saja
// supaya bookmark lama tidak berakhir 404.
export default function ManajemenTenantPage() {
  redirect('/dashboard-superadmin/penyewa/daftar')
}
