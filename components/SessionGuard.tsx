'use client'

import { useEffect } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  bolehModePratinjau,
  cekValidasiSesi,
  cekAutoLogout,
  cekStatusOperator,
  getOperatorSession,
  hapusSesiAuthLokal,
  hapusTokenSesiPerangkat,
  logoutOperator,
  periksaSesiPerangkat,
  supabase,
} from '@/lib/supabase'

/** Jeda heartbeat. 60 detik: cukup cepat untuk menendang perangkat lama,
 *  cukup longgar untuk tidak membebani database. */
const JEDA_HEARTBEAT = 60_000

export default function SessionGuard() {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()

  useEffect(() => {
    // 1. CEK MODE PREVIEW DARI SUPERADMIN
    // ?preview=true BUKAN tiket masuk gratis: harus ada sesi Supabase Auth
    // milik Superadmin/Admin Utama (lihat bolehModePratinjau). Sebelumnya cek
    // ini hanya `return`, sehingga siapa pun bisa membuka halaman staf tanpa
    // login cukup dengan menambahkan ?preview=true di URL.
    const isPreview = searchParams.get('preview') === 'true'
    if (isPreview) {
      bolehModePratinjau().then((boleh) => {
        if (!boleh) {
          console.log('Mode pratinjau ditolak: bukan sesi Superadmin.')
          router.replace('/superadmin')
        }
      })
      return
    }

    // 2. Hanya halaman staf/admin yang perlu dicek login.
    // PENTING: jangan memakai daftar halaman publik dengan startsWith('/') — '/'
    // cocok dengan SEMUA path, sehingga guard ini tidak pernah berjalan (bug lama).
    const awalanWajibLogin = [
      '/dashboard', // termasuk /dashboard-superadmin/...
      '/agen', // termasuk /agen-tenant
      '/audit',
      '/backup-data',
      '/cetak-ulang',
      '/ganti-password',
      '/kapal',
      '/keamanan',
      '/laporan',
      '/pengaturan',
      '/pilih-mode',
      '/pusat-laporan-keberangkatan',
      '/rekap-bagi-hasil',
      '/scan',
      '/syahbandar',
      '/template-jadwal',
      '/superadmin/pusat-kontrol',
    ]

    const wajibLogin = awalanWajibLogin.some((awalan) => pathname.startsWith(awalan))
    if (!wajibLogin) {
      return
    }

    // 3. PENJAGA SESI BERJALAN — heartbeat + aturan "1 akun = 1 gadget".
    //
    // Dipicu tiga hal: saat halaman dibuka, setiap 60 detik, dan saat tab
    // kembali dilihat. Pemeriksaan jam kerja & status akun hanya pada pemicu
    // pertama (tidak perlu diulang tiap menit).
    let masihTerpasang = true

    async function periksaSesi(cekTambahan: boolean) {
      const sesiLokal = getOperatorSession()
      const { data: { session } } = await supabase.auth.getSession()
      if (!masihTerpasang) return

      // --- Petugas / Agen / Kolektor / Syahbandar (sesi lokal di localStorage) ---
      if (sesiLokal) {
        // Sesi lokal saja TIDAK cukup sejak security-tahap2.sql. Tanpa token
        // Supabase Auth, semua query jalan sebagai anon: halaman admin tampil
        // kosong / "permission denied". Jadi paksa login ulang kalau hilang.
        if (!session) {
          console.log('Sesi Supabase Auth tidak ada, memaksa login ulang...')
          logoutOperator('session_expired')
          return
        }

        const status = await periksaSesiPerangkat()
        if (!masihTerpasang) return

        if (status === 'beda') {
          console.log('Akun dipakai di perangkat lain, mengeluarkan perangkat ini...')
          logoutOperator('perangkat_lain')
          return
        }
        if (status === 'kosong') {
          console.log('Sesi perangkat sudah ditutup, memaksa login ulang...')
          logoutOperator('sesi_berakhir')
          return
        }
        if (status === 'nonaktif') {
          logoutOperator('akun_nonaktif')
          return
        }
        if (status === 'tanpa-sesi') {
          logoutOperator('session_expired')
          return
        }

        if (!cekTambahan) return

        const harusLogout = await cekAutoLogout(sesiLokal)
        if (!masihTerpasang) return
        if (harusLogout) {
          console.log('Jam kerja selesai, auto-logout petugas...')
          logoutOperator('jam_kerja_selesai')
          return
        }

        // Akun/perusahaan dinonaktifkan atau dihapus Superadmin -> tendang.
        const masihAktif = await cekStatusOperator(sesiLokal)
        if (!masihTerpasang) return
        if (!masihAktif) {
          console.log('Akun atau perusahaan dinonaktifkan, mengalihkan ke login...')
          logoutOperator()
        }
        return
      }

      // --- Admin Utama / Superadmin (hanya sesi Supabase Auth) ---
      if (!session) {
        // Dua-duanya kosong: cek validasi lalu tendang ke halaman login.
        const isValid = await cekValidasiSesi()
        if (!masihTerpasang) return
        if (!isValid) {
          console.log('Sesi tidak valid, mengalihkan ke login...')
          // Superadmin punya halaman login sendiri di /superadmin.
          router.push(pathname.startsWith('/superadmin') ? '/superadmin' : '/login')
        }
        return
      }

      // Admin Utama juga hanya boleh satu perangkat. Superadmin dikecualikan
      // di server (status 'dikecualikan' = lewat).
      const status = await periksaSesiPerangkat()
      if (!masihTerpasang) return

      if (status === 'beda' || status === 'kosong') {
        const pesan = status === 'beda' ? 'perangkat_lain' : 'sesi_berakhir'
        try {
          // scope 'local': cukup bersihkan browser INI. Jangan signOut global —
          // itu akan ikut mencabut sesi perangkat baru yang sedang dipakai.
          await supabase.auth.signOut({ scope: 'local' })
        } catch {
          // abaikan: storage tetap dibersihkan di bawah
        }
        hapusSesiAuthLokal()
        hapusTokenSesiPerangkat()
        window.location.href = `/login?pesan=${pesan}`
      }
    }

    void periksaSesi(true)

    const timer = setInterval(() => { void periksaSesi(false) }, JEDA_HEARTBEAT)

    function saatTabTerlihat() {
      if (document.visibilityState === 'visible') void periksaSesi(false)
    }
    document.addEventListener('visibilitychange', saatTabTerlihat)
    window.addEventListener('focus', saatTabTerlihat)

    return () => {
      masihTerpasang = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', saatTabTerlihat)
      window.removeEventListener('focus', saatTabTerlihat)
    }
  }, [pathname, router, searchParams])


  return null
}