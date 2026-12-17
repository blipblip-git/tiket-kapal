// lib/supabase.ts
import { createClient } from '@supabase/supabase-js'
import { lepasKunciKursi } from './segmen'
import { diLuarJamKerja, JAM_MULAI_DEFAULT, JAM_SELESAI_DEFAULT } from './jamKerja'
import { pastikanBukanDatabaseReal } from './demoGuard'
import { KUNCI_TOKEN_SESI } from './sesiPerangkat'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

// Instalasi DEMO tidak boleh menunjuk database REAL (lihat lib/demoGuard.ts).
pastikanBukanDatabaseReal(supabaseUrl, 'NEXT_PUBLIC_SUPABASE_URL')

export const supabase = createClient(supabaseUrl, supabaseAnonKey)

// Client publik TANPA sesi login (anon murni). Dipakai halaman portal publik
// seperti manifest Syahbandar: kalau browser kebetulan masih menyimpan sesi
// staf, query lewat client utama akan terkena RLS staf (bisa mengosongkan
// manifest), sedangkan client ini selalu memakai policy baca publik.
//
// Sengaja dibuat MALAS (baru dibuat saat dipakai). Dulu client kedua ini dibuat
// langsung saat modul di-import, sehingga setiap halaman yang memakai Supabase
// menciptakan dua GoTrueClient dan browser mencatat
// "Multiple GoTrueClient instances detected in the same browser context".
let clientPublikSingleton: ReturnType<typeof createClient> | null = null

export function clientPublik() {
  if (!clientPublikSingleton) {
    clientPublikSingleton = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }
  return clientPublikSingleton
}

// ==================== TIPE PROFILE ====================
export type Profile = {
  id: string
  email: string
  nama: string
  role: 'admin_utama' | 'petugas_loket' | 'petugas_mobile' | 'terminal_keberangkatan' | 'asisten' | string
  operator_id: string | null
  aktif: boolean
  dinonaktifkan_oleh: string | null
  waktu_dinonaktifkan: string | null
  password_plain: string | null // kolom lama (plaintext), hanya untuk migrasi akun lama
  password_hash?: string | null // hash PBKDF2, dipakai login sekarang
  email_dummy: string | null
  auto_logout: boolean
  jam_selesai_kerja_override: string | null
  created_at: string
  lokasi?: string
  unit?: string
  nomor_hp?: string
  nama_perusahaan?: string
  sesi_aktif?: string | null
  api_token?: string | null
  auth_user_id?: string | null
  /**
   * Akun Syahbandar: NULL = Pimpinan daerah (dibuat Superadmin di Pusat Kontrol),
   * terisi id pimpinan = akun PETUGAS yang dibuat pimpinan daerah itu.
   * Lihat supabase/syahbandar-petugas.sql.
   */
  dibuat_oleh?: string | null
}

// ==================== ROLE ASISTEN (HANYA BACA) ====================
// Akun pendamping Admin Utama: boleh MELIHAT seluruh dashboard penyewanya,
// tetapi tidak boleh menjalankan perintah apa pun.
//
// Batasannya dijaga dua lapis:
//   1. Di layar — lihat app/dashboard/page.tsx (mode hanya lihat) dan
//      components/PenandaHanyaLihat.tsx (blokir salin/cetak).
//   2. Di database — supabase/role-asisten.sql memasang policy RESTRICTIVE
//      sehingga token akun asisten ditolak untuk INSERT/UPDATE/DELETE pada
//      semua tabel. Jadi walau UI-nya diakali, data tetap tidak bisa diubah.
export const ROLE_ASISTEN = 'asisten'

/** TRUE kalau profil ini akun asisten (pembanding dilakukan aman). */
export function adalahAsisten(profile: Profile | null | undefined): boolean {
  return (profile?.role || '').trim().toLowerCase() === ROLE_ASISTEN
}

// ==================== NAMA PERUSAHAAN UNTUK HEADER DASHBOARD ====================
// Admin Utama memakai nama_perusahaan miliknya sendiri.
// Petugas & Agen memakai nama_perusahaan milik operator induknya.
export async function ambilNamaPerusahaan(profile: Profile): Promise<string> {
  if (profile.nama_perusahaan) return profile.nama_perusahaan

  let operatorId = profile.operator_id || (profile.role === 'admin_utama' ? profile.id : null)

  // Sesi lama (disimpan sebelum login menyertakan operator_id / nama_perusahaan):
  // ambil ulang datanya dari DB supaya tidak perlu logout-login.
  if (!operatorId && profile.id) {
    const { data: diriSendiri } = await supabase
      .from('profiles')
      .select('operator_id, nama_perusahaan, role')
      .eq('id', profile.id)
      .maybeSingle()

    if (diriSendiri?.nama_perusahaan) return diriSendiri.nama_perusahaan
    operatorId = diriSendiri?.operator_id || (diriSendiri?.role === 'admin_utama' ? profile.id : null)
  }

  if (!operatorId) return profile.nama || '-'

  const { data } = await supabase
    .from('profiles')
    .select('nama_perusahaan, nama')
    .eq('id', operatorId)
    .maybeSingle()

  return data?.nama_perusahaan || data?.nama || profile.nama || '-'
}

// ==================== FORMAT DAFTAR ABK (1 BARIS BERNOMOR) ====================
export function formatDaftarAbk(namaAbk?: string[] | null): string {
  if (!namaAbk || namaAbk.length === 0) return '-'
  return namaAbk
    .filter((nama) => nama && nama.trim() !== '')
    .map((nama, idx) => `${idx + 1}. ${nama.trim()}`)
    .join('  ')
}

// ==================== TIPE AUDIT LOG ====================
export type AuditLog = {
  id: string
  petugas_id: string | null
  petugas_email: string
  aksi: string
  detail: unknown
  waktu: string
  operator_id: string | null
}

// ==================== GET PROFILE (KHUSUS ADMIN) ====================
// Catatan: login petugas/penyewa sekarang lewat /login (server) dan disimpan di
// localStorage. Sesi Supabase Auth yang masih tertinggal di browser yang sama
// (misalnya sisa login Superadmin) TIDAK boleh menimpa sesi lokal itu.
export async function getProfile(opsi?: { utamakanAuth?: boolean }): Promise<Profile | null> {
  const sesiLokal = getOperatorSession()
  const { data: { user } } = await supabase.auth.getUser()

  if (!opsi?.utamakanAuth) {
    if (sesiLokal && (!user || user.id !== sesiLokal.id)) return sesiLokal
  }

  if (!user) return null

  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single()

  // Akun staf memakai Supabase Auth terpisah (profiles.auth_user_id), bukan id profil.
  let profil = !error && data ? (data as Profile) : null
  if (!profil) {
    const { data: viaAuth } = await supabase
      .from('profiles')
      .select('*')
      .eq('auth_user_id', user.id)
      .maybeSingle()
    profil = (viaAuth as Profile | null) || null
  }

  if (!profil) return null

  if (profil.aktif === false) {
    await supabase.auth.signOut()
    return null
  }

  return profil
}

// ==================== MODE PRATINJAU (KHUSUS SUPERADMIN) ====================
// Tautan dari Pusat Kontrol Superadmin memakai ?preview=true agar halaman agen
// bisa dilihat tanpa sesi agen. Sebelumnya tanda itu dipercaya mentah-mentah:
// siapa pun yang mengetik ?preview=true membuka halaman staf tanpa login sama
// sekali. Sekarang pratinjau hanya sah bila browser benar-benar memegang sesi
// Supabase Auth milik Superadmin / Admin Utama yang masih aktif.
export async function bolehModePratinjau(): Promise<boolean> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return false

    const profil = await getProfile({ utamakanAuth: true })
    if (!profil || profil.aktif === false) return false

    return profil.role === 'superadmin' || profil.role === 'admin_utama'
  } catch {
    return false
  }
}

// ==================== GET OPERATOR SESSION (KHUSUS OPERATOR) ====================
export function getOperatorSession(): Profile | null {
  if (typeof window === 'undefined') return null
  const sesi = localStorage.getItem('petugas_session')
  if (!sesi) return null
  try {
    return JSON.parse(sesi) as Profile
  } catch (e) {
    return null
  }
}

// ==================== SATPAM: SESI PERANGKAT (1 AKUN = 1 GADGET) ====================
// Kontraknya sederhana:
//   * Saat login, server menulis token perangkat ke profiles.sesi_aktif dan
//     mengirim token itu ke browser (disimpan di localStorage).
//   * Setiap halaman yang dijaga memanggil periksaSesiPerangkat(): kalau token
//     di browser BUKAN token terdaftar, berarti akun sudah dipakai di perangkat
//     lain -> pengguna lama dikeluarkan.
//   * Logout hanya boleh menghapus token kalau memang milik perangkat ini.
//
// Prinsip keselamatan: GANGGUAN JARINGAN/SERVER TIDAK PERNAH MENENDANG
// PENGGUNA. Hanya jawaban tegas dari server ('beda' / 'kosong') yang
// mengeluarkan sesi.

export type StatusSesiPerangkat =
  | 'ok'
  | 'beda'
  | 'kosong'
  | 'lama'
  | 'tanpa-sesi'
  | 'dikecualikan'
  | 'nonaktif'
  | 'gangguan'

export function simpanTokenSesiPerangkat(token: string | null | undefined) {
  // Sejak revisi keamanan, token perangkat disimpan SERVER di cookie HttpOnly
  // (lintasair_sesi) — tidak bisa dibaca JavaScript. Fungsi ini dipertahankan
  // agar pemanggil lama tidak rusak: token tidak lagi ditulis ke localStorage,
  // hanya sisa token lama yang dibersihkan.
  if (typeof window === 'undefined') return
  try {
    if (!token) localStorage.removeItem(KUNCI_TOKEN_SESI)
  } catch {
    // localStorage bisa diblokir (mode privat) — abaikan.
  }
}

/**
 * Sisa token perangkat versi lama (localStorage). Sesi baru tidak punya nilai
 * di sini: token dikirim otomatis lewat cookie HttpOnly. Nilai lama tetap
 * dikirim ke server supaya bisa diadopsi ke cookie tanpa login ulang.
 */
export function ambilTokenSesiPerangkat(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return localStorage.getItem(KUNCI_TOKEN_SESI)
  } catch {
    return null
  }
}

export function hapusTokenSesiPerangkat() {
  simpanTokenSesiPerangkat(null)
}

/**
 * Access token Supabase Auth dibaca SINKRON dari localStorage.
 * Penting untuk alur logout: pemanggil sering langsung menghapus storage,
 * jadi token harus diambil sebelum ada `await` apa pun.
 * null = tidak ada sesi Auth di browser ini.
 */
function tokenAksesLangsung(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const kunci = Object.keys(localStorage)
      .filter((k) => k.startsWith('sb-') && k.includes('-auth-token'))
      // Kunci utama dulu; akhiran .0/.1 hanya potongan kalau JSON-nya besar.
      .sort((a, b) => Number(/\.\d+$/.test(a)) - Number(/\.\d+$/.test(b)))

    for (const k of kunci) {
      const mentah = localStorage.getItem(k)
      if (!mentah) continue
      const isi = JSON.parse(mentah)
      const token = isi?.access_token || isi?.currentSession?.access_token
      if (typeof token === 'string' && token) return token
    }
  } catch {
    // Format storage berbeda/rusak — biarkan pemanggil memakai getSession().
  }
  return null
}

type JawabanSesi = { status: StatusSesiPerangkat; token?: string }

async function panggilApiSesi(
  aksi: 'cek' | 'ambil' | 'keluar',
  token: string | null
): Promise<JawabanSesi> {
  let tokenAkses = tokenAksesLangsung()
  if (!tokenAkses) {
    try {
      const { data } = await supabase.auth.getSession()
      tokenAkses = data.session?.access_token || null
    } catch {
      tokenAkses = null
    }
  }
  if (!tokenAkses) return { status: 'tanpa-sesi' }

  try {
    const res = await fetch('/api/auth/sesi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAkses}` },
      body: JSON.stringify({ aksi, token: token || undefined }),
      cache: 'no-store',
      keepalive: aksi === 'keluar'
    })

    const hasil = await res.json().catch(() => null)
    const status = String(hasil?.status || '')

    if (
      status === 'ok' || status === 'beda' || status === 'kosong' || status === 'lama' ||
      status === 'diambil' || status === 'keluar' || status === 'dikecualikan' ||
      status === 'nonaktif' || status === 'tanpa-sesi'
    ) {
      return {
        status: status === 'diambil' ? 'ok' : (status as StatusSesiPerangkat),
        token: typeof hasil?.token === 'string' ? hasil.token : undefined
      }
    }

    return { status: 'gangguan' }
  } catch {
    return { status: 'gangguan' }
  }
}

/**
 * Periksa hak perangkat ini. Sekaligus heartbeat (server memperbarui waktu
 * sesi paling sering sekali per 30 detik).
 *
 * 'lama' = sesi dari versi aplikasi sebelumnya (nilai 'true'): diadopsi, jadi
 * pengguna yang sudah login TIDAK dipaksa login ulang saat rilis ini.
 */
export async function periksaSesiPerangkat(): Promise<StatusSesiPerangkat> {
  if (typeof window === 'undefined') return 'gangguan'

  const token = ambilTokenSesiPerangkat()
  const hasil = await panggilApiSesi('cek', token)

  if (hasil.status !== 'lama') return hasil.status

  // Adopsi sesi lama: server membuat token baru untuk perangkat ini.
  const adopsi = await panggilApiSesi('ambil', null)
  if (adopsi.status === 'ok' && adopsi.token) {
    simpanTokenSesiPerangkat(adopsi.token)
    return 'ok'
  }
  return adopsi.status
}

/**
 * Kompatibilitas: true = perangkat ini berhak lanjut.
 * Dipakai SessionGuard lama; kode baru sebaiknya memakai periksaSesiPerangkat()
 * supaya bisa membedakan "dipakai di perangkat lain" dan "sesi ditutup".
 */
export async function cekValidasiSesi(): Promise<boolean> {
  if (typeof window === 'undefined') return false
  const status = await periksaSesiPerangkat()
  return status === 'ok' || status === 'gangguan' || status === 'dikecualikan'
}

/**
 * Tutup sesi perangkat ini di server (best-effort, tanpa menunggu).
 * Token dibaca sinkron lebih dulu, jadi aman dipanggil tepat sebelum
 * localStorage dibersihkan oleh halaman pemanggil.
 */
export function kirimKeluarSesi() {
  if (typeof window === 'undefined') return
  const token = ambilTokenSesiPerangkat()
  void panggilApiSesi('keluar', token).finally(() => hapusTokenSesiPerangkat())
}


// ==================== SATPAM: CEK STATUS AKUN STAF (NONAKTIF / DIHAPUS) ====================
// Dipakai SessionGuard: kalau Superadmin menonaktifkan penyewa, semua stafnya
// langsung terlempar ke /login pada navigasi berikutnya.
export async function cekStatusOperator(sesi: Profile | null): Promise<boolean> {
  if (!sesi?.id) return false
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('aktif, operator_id')
      .eq('id', sesi.id)
      .maybeSingle()

    // Gangguan jaringan/DB: jangan tendang pengguna.
    if (error) return true

    // Profil sudah dihapus permanen oleh Superadmin.
    if (!data) return false
    if (data.aktif === false) return false

    // Staf/agen: ikut status perusahaan penyewanya.
    if (data.operator_id) {
      const { data: induk } = await supabase
        .from('profiles')
        .select('aktif')
        .eq('id', data.operator_id)
        .maybeSingle()

      if (!induk || induk.aktif === false) return false
    }

    return true
  } catch {
    return true
  }
}

// ==================== LOGOUT ====================
export async function logout() {
  // Tutup sesi perangkat di server DULU (token Auth dibaca sinkron sebelum
  // signOut menghapusnya), supaya perangkat lain bisa langsung login.
  kirimKeluarSesi()
  hapusTokenSesiPerangkat()

  await supabase.auth.signOut()
  if (typeof window !== 'undefined') {
    localStorage.removeItem('petugas_session')
    localStorage.removeItem('admin_session_token')
    localStorage.removeItem('mode_kerja')
    window.location.href = '/login'
  }
}

// ==================== HAPUS SESI AUTH DI BROWSER ====================
// Sejak security-tahap2.sql, token Supabase Auth adalah "KTP" staf ke database.
// Kalau token tertinggal setelah logout, halaman bisa memakai akun lama atau
// tampil kosong. Hapus langsung dari storage (format sb-<ref>-auth-token[.n]),
// lalu beri tahu client Supabase (best-effort) supaya state di memori ikut bersih.
export function hapusSesiAuthLokal() {
  if (typeof window === 'undefined') return

  try {
    Object.keys(localStorage)
      .filter((kunci) => kunci.startsWith('sb-') && kunci.includes('-auth-token'))
      .forEach((kunci) => localStorage.removeItem(kunci))
  } catch {
    // localStorage bisa diblokir (mode privat) — abaikan.
  }

  try {
    void supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  } catch {
    // abaikan
  }
}

export function logoutOperator(alasan?: string) {
  if (typeof window === 'undefined') return

  // Tutup sesi perangkat di server (1 akun = 1 gadget). Token dibaca sinkron.
  kirimKeluarSesi()
  hapusTokenSesiPerangkat()

  hapusSesiAuthLokal()
  localStorage.removeItem('petugas_session')
  localStorage.removeItem('admin_session_token')
  localStorage.removeItem('mode_kerja')
  window.location.href = alasan
    ? `/login?pesan=${encodeURIComponent(alasan)}`
    : '/login'
}

// ==================== CATAT AUDIT ====================
export async function catatAudit(
  petugas: Profile,
  aksi: string,
  detail?: Record<string, unknown>
): Promise<void> {
  try {
    // operator_id wajib ikut supaya log bisa difilter per penyewa di /audit.
    // Sesi lama belum tentu membawa operator_id, jadi ambil ulang dari DB.
    let operatorId = petugas.operator_id || null
    if (!operatorId && petugas.id) {
      const { data } = await supabase
        .from('profiles')
        .select('operator_id')
        .eq('id', petugas.id)
        .maybeSingle()
      operatorId = data?.operator_id || null
    }

    // Banyak akun login pakai nomor HP (kolom email NULL). Jangan tulis "unknown".
    const identitas =
      petugas.email || petugas.nomor_hp || petugas.nama || 'unknown'

    const { error } = await supabase.from('audit_log').insert({
      petugas_id: petugas.id,
      petugas_email: identitas,
      aksi,
      detail: detail || null,
      operator_id: operatorId || (petugas.role === 'admin_utama' ? petugas.id : null),
    })

    // PostgREST mengembalikan error lewat objek, bukan throw — jangan ditelan.
    if (error) console.error('Gagal catat audit:', error.message)
  } catch (err) {
    console.error('Gagal catat audit:', err)
  }
}

// ==================== AMBIL PENGATURAN SISTEM ====================
// Wajib per operator (penyewa). Tanpa operatorId hanya dipakai sebagai fallback
// untuk data lama yang belum punya operator_id.
export async function ambilPengaturan(operatorId?: string | null) {
  let query = supabase.from('pengaturan_sistem').select('*')

  if (operatorId) query = query.eq('operator_id', operatorId)

  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error || !data) return null
  return data
}

// ==================== AMBIL PENGATURAN PLATFORM ====================
// Baris pengaturan_sistem dengan operator_id KOSONG = setelan milik platform
// (diatur Superadmin). Dipakai akun lintas penyewa seperti Syahbandar.
// Sengaja terpisah dari ambilPengaturan(): tanpa filter operator_id, fungsi itu
// mengambil baris penyewa yang paling baru diubah — bisa jadi 22:00 milik
// penyewa lain, bukan jam kerja platform.
export async function ambilPengaturanPlatform() {
  const { data, error } = await supabase
    .from('pengaturan_sistem')
    .select('*')
    .is('operator_id', null)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error || !data) return null
  return data
}

// ==================== CEK AUTO-LOGOUT ====================
// Aturan ketat: jam operasional dari Admin Utama wajib dipatuhi.
// Staf/agen/kolektor di luar jam mulai-selesai akan ditolak saat login dan
// sesi yang masih berjalan otomatis diakhiri. Admin Utama tidak terkena.
export async function cekAutoLogout(profile: Profile): Promise<boolean> {
  if (!profile || profile.role === 'admin_utama' || profile.role === 'superadmin') return false

  const peran = (profile.role || '').trim().toLowerCase()

  // Syahbandar tidak punya penyewa: jam kerjanya ikut setelan platform.
  // Kalau barisnya hilang, tetap dibatasi jam bawaan (06:00-17:00) karena
  // halaman manifest memuat nama penumpang.
  if (peran === 'syahbandar') {
    const pengaturanPlatform = await ambilPengaturanPlatform()
    if (!pengaturanPlatform) {
      return diLuarJamKerja(new Date(), JAM_MULAI_DEFAULT, JAM_SELESAI_DEFAULT)
    }
    if (pengaturanPlatform.auto_logout_aktif === false) return false

    return diLuarJamKerja(
      new Date(),
      pengaturanPlatform.jam_mulai_kerja || JAM_MULAI_DEFAULT,
      pengaturanPlatform.jam_selesai_kerja || JAM_SELESAI_DEFAULT
    )
  }

  // Sesi dari /login tidak membawa operator_id terbaru untuk akun lama.
  let operatorId = profile.operator_id
  if (!operatorId) {
    const { data: terbaru } = await supabase
      .from('profiles')
      .select('operator_id')
      .eq('id', profile.id)
      .maybeSingle()

    operatorId = terbaru?.operator_id || null
  }

  const pengaturan = await ambilPengaturan(operatorId || profile.id)
  if (!pengaturan) return false
  if (pengaturan.auto_logout_aktif === false) return false

  return diLuarJamKerja(
    new Date(),
    pengaturan.jam_mulai_kerja || JAM_MULAI_DEFAULT,
    pengaturan.jam_selesai_kerja || JAM_SELESAI_DEFAULT
  )
}

// ==================== FUNGSI PEMBERSIH PESANAN EXPIRED (10 MENIT) ====================
export async function bersihkanPesananExpired() {
  try {
    // Waktu 10 menit yang lalu
    const batasWaktu = new Date(Date.now() - 10 * 60 * 1000).toISOString()

    // 1. Cari pesanan yang statusnya pending dan sudah lewat 10 menit
    const { data: expiredOrders } = await supabase
      .from('pesanan')
      .select('id, kursi_id')
      .eq('status', 'pending')
      .lt('waktu_pesan', batasWaktu)

    if (expiredOrders && expiredOrders.length > 0) {
      const orderIds = expiredOrders.map(o => o.id)
      const kursiIds = expiredOrders.map(o => o.kursi_id).filter(Boolean)

      // 2. Hapus pesanannya
      await supabase.from('pesanan').delete().in('id', orderIds)

      // 2b. Lepas kunci kursi per potongan jalan (kalau tabel kursi_pakai ada)
      await lepasKunciKursi(supabase, orderIds)

      // 3. Kosongkan kursinya
      if (kursiIds.length > 0) {
        await supabase.from('kursi').update({ status: 'kosong' }).in('id', kursiIds)
      }
      
      console.log('Berhasil membersihkan ' + expiredOrders.length + ' pesanan expired')
    }
  } catch (err) {
    console.error('Gagal membersihkan pesanan expired:', err)
  }
}