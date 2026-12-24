// app/api/auth/login/route.ts
// Login Petugas / Agen / Admin Utama diproses di SERVER:
// - password dicek terhadap hash (password_plain lama dimigrasi otomatis saat login)
// - browser tidak lagi membaca kolom password dari tabel profiles
//
// Mode 'syahbandar' (portal manifest): No. HP petugas (didaftarkan Pimpinan
// Syahbandar untuk daerahnya) + password. Nomor HP menentukan akun & daerah
// tugas, jadi petugas langsung masuk beranda daerahnya. Jalur password-saja
// tetap ada di server hanya untuk kompatibilitas klien lama/akun yang belum
// diisi nomor HP (halaman /login sekarang mewajibkan nomor HP). Bila beberapa
// akun memakai password sama, pengguna diminta memilih namanya (kode
// 'pilih_akun'). Percobaan login dibatasi per IP + nomor HP.

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { pastikanSesiStaf } from '@/lib/akunAuth'
import { kenaBatasBersama } from '@/lib/rateLimit'
import { hashPasswordServer, kolomPasswordHashBelumAda, verifyPassword } from '@/lib/passwordServer'
import { buatTokenSesi } from '@/lib/sessionToken'
import { buatTokenPerangkat, nilaiSesiBaru } from '@/lib/sesiPerangkatServer'
import { pasangCookieSesi } from '@/lib/sesiCookie'
import { PESAN_TABEL_MFA, ambilMfa, periksaKodeMfa, tandaiMfaDipakai } from '@/lib/mfaServer'
import { ROLE_KOLEKTOR, adalahKolektor } from '@/lib/kolektor'
import { normalisasiNomorHp, nomorHpValid, varianNomorHp } from '@/lib/nomorHp'
import { diLuarJamKerja, JAM_MULAI_DEFAULT, JAM_SELESAI_DEFAULT, rentangJamKerja } from '@/lib/jamKerja'
import type { SupabaseClient } from '@supabase/supabase-js'


const BATAS_PERCOBAAN = 8
/** Batas bersama (database) menghitung SEMUA percobaan, bukan hanya gagal. */
const BATAS_LOGIN_BERSAMA = 20
const JENDELA_MS = 10 * 60 * 1000 // 10 menit

const catatanPercobaan = new Map<string, { jumlah: number; mulai: number }>()

function kunciPercobaan(request: Request, identifier: string) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'tanpa-ip'
  return `${ip}|${identifier.toLowerCase()}`
}

function kenaLimit(kunci: string): boolean {
  const data = catatanPercobaan.get(kunci)
  if (!data) return false
  if (Date.now() - data.mulai > JENDELA_MS) {
    catatanPercobaan.delete(kunci)
    return false
  }
  return data.jumlah >= BATAS_PERCOBAAN
}

function catatGagal(kunci: string) {
  const data = catatanPercobaan.get(kunci)
  if (!data || Date.now() - data.mulai > JENDELA_MS) {
    catatanPercobaan.set(kunci, { jumlah: 1, mulai: Date.now() })
    return
  }
  data.jumlah += 1
}

function ipPemanggil(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'tanpa-ip'
}

// Jejak audit login (best-effort): percobaan gagal / diblokir / berhasil dicatat
// ke audit_log supaya brute force bisa ditelusuri (halaman /audit untuk
// superadmin, atau langsung di tabel). Tidak pernah menggagalkan proses login.
// Password TIDAK ikut dicatat — hanya identitas, IP, dan alasan.
async function catatAuditLogin(
  admin: SupabaseClient,
  data: {
    profilId?: string | null
    operatorId?: string | null
    identitas: string
    aksi: 'login_gagal' | 'login_berhasil' | 'login_diblokir'
    detail: Record<string, unknown>
  }
): Promise<void> {
  try {
    const { error } = await admin.from('audit_log').insert({
      petugas_id: data.profilId || null,
      petugas_email: data.identitas,
      aksi: data.aksi,
      detail: data.detail,
      operator_id: data.operatorId || null
    })
    if (error) console.error('Gagal catat audit login:', error.message)
  } catch (err) {
    console.error('Gagal catat audit login:', err instanceof Error ? err.message : err)
  }
}

const KOLOM_DASAR =
  'id, email, nama, role, lokasi, unit, nomor_hp, operator_id, nama_perusahaan, aktif, sesi_aktif'
const KOLOM_LENGKAP = `${KOLOM_DASAR}, password_plain, password_hash`
const KOLOM_TANPA_HASH = `${KOLOM_DASAR}, password_plain`
const KOLOM_TANPA_PLAIN = `${KOLOM_DASAR}, password_hash`

type ProfilLogin = {
  id: string
  email: string | null
  nama: string | null
  role: string | null
  lokasi: string | null
  unit: string | null
  nomor_hp: string | null
  operator_id: string | null
  nama_perusahaan: string | null
  aktif: boolean | null
  sesi_aktif: boolean | string | null
  password_plain?: string | null
  password_hash?: string | null
}

async function cariProfil(
  admin: SupabaseClient,
  kolom: 'email' | 'nomor_hp',
  nilai: string
): Promise<{ profiles: ProfilLogin[]; adaKolomHash: boolean; error: string | null }> {
  // Urutan percobaan: kolom lengkap -> tanpa hash (DB lama) -> tanpa plaintext (setelah migrasi).
  const pilihanKolom = [KOLOM_LENGKAP, KOLOM_TANPA_HASH, KOLOM_TANPA_PLAIN, KOLOM_DASAR]
  let errorTerakhir: string | null = null

  for (const pilihan of pilihanKolom) {
    // Jangan maybeSingle(): nomor HP bisa dipakai lebih dari satu akun
    // (mis. satu agen dan satu petugas). Semua kandidat diambil, lalu
    // password yang menentukan akun mana yang dipakai.
    const { data, error } = await admin
      .from('profiles')
      .select(pilihan)
      .eq(kolom, nilai)
      .limit(50)

    if (!error) {
      return {
        profiles: (data as unknown as ProfilLogin[] | null) ?? [],
        adaKolomHash: pilihan.includes('password_hash'),
        error: null
      }
    }

    const masalahKolom =
      kolomPasswordHashBelumAda(error) ||
      /password_plain/i.test(error.message || '') ||
      /does not exist/i.test(error.message || '')

    if (!masalahKolom) {
      return { profiles: [], adaKolomHash: false, error: error.message }
    }

    errorTerakhir = error.message
  }

  return { profiles: [], adaKolomHash: false, error: errorTerakhir }
}

// Kandidat login syahbandar tanpa nomor HP (jalur kompatibilitas): SEMUA akun
// ber-role syahbandar (aktif maupun tidak, supaya akun nonaktif tetap dapat
// pesan yang jelas). Password-lah yang menyaring akun. Kalau beberapa akun
// memakai password yang sama, klien mengirim `akunId` hasil pemilihan nama.
// Jalur utama sekarang memakai No. HP (cariKandidatSyahbandarHp di bawah).
async function cariKandidatSyahbandar(
  admin: SupabaseClient
): Promise<{ profiles: ProfilLogin[]; adaKolomHash: boolean; error: string | null }> {
  const pilihanKolom = [KOLOM_LENGKAP, KOLOM_TANPA_HASH, KOLOM_TANPA_PLAIN, KOLOM_DASAR]
  let errorTerakhir: string | null = null

  for (const pilihan of pilihanKolom) {
    const { data, error } = await admin
      .from('profiles')
      .select(pilihan)
      .eq('role', 'syahbandar')
      .limit(200)

    if (!error) {
      return {
        profiles: (data as unknown as ProfilLogin[] | null) ?? [],
        adaKolomHash: pilihan.includes('password_hash'),
        error: null
      }
    }

    const masalahKolom =
      kolomPasswordHashBelumAda(error) ||
      /password_plain/i.test(error.message || '') ||
      /does not exist/i.test(error.message || '')

    if (!masalahKolom) {
      return { profiles: [], adaKolomHash: false, error: error.message }
    }

    errorTerakhir = error.message
  }

  return { profiles: [], adaKolomHash: false, error: errorTerakhir }
}

// Kandidat login syahbandar lewat No. HP: hanya akun ber-role syahbandar yang
// nomor HP-nya cocok. Nomor dicoba dalam beberapa varian (08..., 62...)
// supaya data lama yang tersimpan beda format tetap ketemu.
async function cariKandidatSyahbandarHp(
  admin: SupabaseClient,
  varian: string[]
): Promise<{ profiles: ProfilLogin[]; adaKolomHash: boolean; error: string | null }> {
  const pilihanKolom = [KOLOM_LENGKAP, KOLOM_TANPA_HASH, KOLOM_TANPA_PLAIN, KOLOM_DASAR]
  let errorTerakhir: string | null = null

  for (const pilihan of pilihanKolom) {
    const { data, error } = await admin
      .from('profiles')
      .select(pilihan)
      .eq('role', 'syahbandar')
      .in('nomor_hp', varian)
      .limit(50)

    if (!error) {
      return {
        profiles: (data as unknown as ProfilLogin[] | null) ?? [],
        adaKolomHash: pilihan.includes('password_hash'),
        error: null
      }
    }

    const masalahKolom =
      kolomPasswordHashBelumAda(error) ||
      /password_plain/i.test(error.message || '') ||
      /does not exist/i.test(error.message || '')

    if (!masalahKolom) {
      return { profiles: [], adaKolomHash: false, error: error.message }
    }

    errorTerakhir = error.message
  }

  return { profiles: [], adaKolomHash: false, error: errorTerakhir }
}

export async function POST(request: Request) {
  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  let body: { identifier?: unknown; login?: unknown; password?: unknown; mode?: unknown; akunId?: unknown; cekSaja?: unknown; kode?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  // mode 'syahbandar' = portal syahbandar: No. HP petugas + password. Kalau
  // nomor HP dikosongkan (klien lama / akun yang belum diisi Admin), jalur
  // password-saja tetap dilayani supaya tidak ada petugas yang terkunci saat
  // transisi. Mode lain (petugas/agen/admin) tetap nomor HP/email + password.
  const mode = String(body.mode ?? '').trim().toLowerCase()
  const loginSyahbandar = mode === 'syahbandar'

  const identifier = String(body.identifier ?? body.login ?? '').trim()
  const password = String(body.password ?? '')
  // Nomor HP petugas syahbandar dalam bentuk baku 08... (input +62/62 diterima).
  const hpSyahbandar = loginSyahbandar && identifier && !identifier.includes('@')
    ? normalisasiNomorHp(identifier)
    : ''

  if (loginSyahbandar) {
    if (!password) {
      return NextResponse.json({ error: 'Password Syahbandar wajib diisi.' }, { status: 400 })
    }
    if (identifier && !hpSyahbandar) {
      return NextResponse.json({ error: 'Nomor HP petugas tidak valid. Tulis seperti 0810xxxxxxxx.' }, { status: 400 })
    }
    if (identifier.length > 30) {
      return NextResponse.json({ error: 'Nomor HP tidak valid.' }, { status: 400 })
    }
    if (password.length < 6) {
      return NextResponse.json({ error: 'Password minimal 6 karakter.' }, { status: 400 })
    }
    if (password.length > 200) {
      return NextResponse.json({ error: 'Password tidak valid.' }, { status: 400 })
    }
  } else {
    if (!identifier || !password) {
      return NextResponse.json({ error: 'Nomor HP/Email dan password wajib diisi.' }, { status: 400 })
    }

    if (identifier.length > 120 || password.length > 200) {
      return NextResponse.json({ error: 'Nomor HP/Email atau password tidak valid.' }, { status: 400 })
    }
  }

  // Kunci pembatas percobaan memakai No. HP petugas; jalur password-saja hanya
  // memakai IP. Dua lapis: memori (hanya kegagalan) + database bersama (semua
  // percobaan, supaya tidak bisa dilewati dengan berpindah instance server).
  const identitasAudit = loginSyahbandar ? (hpSyahbandar || 'syahbandar') : identifier
  const kunci = kunciPercobaan(request, identitasAudit)
  if (kenaLimit(kunci)) {
    return NextResponse.json({
      error: 'Terlalu banyak percobaan login. Tunggu 10 menit lalu coba lagi.'
    }, { status: 429 })
  }
  if (await kenaBatasBersama(admin, `login|${kunci}`, BATAS_LOGIN_BERSAMA, JENDELA_MS)) {
    return NextResponse.json({
      error: 'Terlalu banyak percobaan login. Tunggu 10 menit lalu coba lagi.'
    }, { status: 429 })
  }

  try {
    // Profil bisa datang dari dua pintu: password saja (syahbandar) atau
    // nomor HP/email + password (petugas/agen/admin).
    let profil: ProfilLogin | null = null
    let adaKolomHash = false

    if (loginSyahbandar) {
      // Dua jalur: lewat No. HP petugas (jalur utama, akun per daerah) atau
      // password saja (klien lama / akun yang nomor HP-nya belum diisi Admin).
      const hasilSyahbandar = hpSyahbandar
        ? await cariKandidatSyahbandarHp(admin, varianNomorHp(identifier).length > 0 ? varianNomorHp(identifier) : [identifier])
        : await cariKandidatSyahbandar(admin)

      if (hasilSyahbandar.error) {
        // Detail error database hanya untuk log server (jangan dibocorkan ke browser).
        console.error('Gagal memeriksa akun Syahbandar:', hasilSyahbandar.error)
        return NextResponse.json({
          error: 'Gagal memeriksa akun Syahbandar. Coba lagi beberapa saat lagi.'
        }, { status: 500 })
      }

      if (hasilSyahbandar.profiles.length === 0) {
        catatGagal(kunci)
        await catatAuditLogin(admin, {
          identitas: identitasAudit,
          aksi: 'login_gagal',
          detail: { mode: 'syahbandar', alasan: 'akun_tidak_ditemukan', ip: ipPemanggil(request) }
        })
        return NextResponse.json({
          error: hpSyahbandar
            ? 'Nomor HP petugas ini belum terdaftar sebagai akun Syahbandar. Minta Pimpinan Syahbandar/Admin mendaftarkannya di Pusat Kontrol → Akun Syahbandar.'
            : 'Belum ada akun Syahbandar. Minta Admin membuatkannya di Pusat Kontrol → Akun Syahbandar.',
          kode: 'akun_tidak_ditemukan'
        }, { status: 401 })
      }

      adaKolomHash = hasilSyahbandar.adaKolomHash

      const cocokSyahbandar = hasilSyahbandar.profiles.filter((p) => {
        const hashTersimpan = p.password_hash || null
        return hashTersimpan
          ? verifyPassword(password, hashTersimpan)
          : verifyPassword(password, p.password_plain)
      })

      if (cocokSyahbandar.length === 0) {
        catatGagal(kunci)
        await catatAuditLogin(admin, {
          identitas: identitasAudit,
          aksi: 'login_gagal',
          detail: { mode: 'syahbandar', alasan: 'password_salah', ip: ipPemanggil(request) }
        })
        return NextResponse.json({
          error: hpSyahbandar ? 'Nomor HP atau password Syahbandar salah.' : 'Password Syahbandar salah.'
        }, { status: 401 })
      }

      // Lebih dari satu akun memakai password yang sama: minta pengguna memilih
      // namanya. Jangan menebak, supaya tidak ada yang masuk sebagai akun orang
      // lain. Setelah memilih, klien mengirim ulang password + akunId.
      if (cocokSyahbandar.length > 1) {
        const akunId = String(body.akunId ?? '').trim()

        if (!akunId) {
          return NextResponse.json({
            error: 'Password ini dipakai beberapa akun Syahbandar. Pilih nama Anda.',
            kode: 'pilih_akun',
            akun: cocokSyahbandar.map((p) => ({
              id: p.id,
              nama: p.nama || p.email || 'Tanpa nama',
              // Daerah tugas ikut dikirim supaya petugas tidak salah memilih
              // saat beberapa akun memakai password yang sama.
              lokasi: p.lokasi || null
            }))
          }, { status: 409 })
        }

        const dipilih = cocokSyahbandar.find((p) => p.id === akunId)
        if (!dipilih) {
          catatGagal(kunci)
          await catatAuditLogin(admin, {
            identitas: identitasAudit,
            aksi: 'login_gagal',
            detail: { mode: 'syahbandar', alasan: 'akun_pilihan_tidak_cocok', ip: ipPemanggil(request) }
          })
          return NextResponse.json({ error: 'Akun yang dipilih tidak cocok dengan password.' }, { status: 401 })
        }

        profil = dipilih
      } else {
        profil = cocokSyahbandar[0]
      }
    } else {
      // Nomor HP disimpan dalam bentuk baku 08..., tetapi input pengguna boleh
      // memakai +62/62/spasi. Semua varian dicoba (varianNomorHp) supaya data
      // lama — termasuk akun Syahbandar yang nomornya tersimpan 62... — tetap
      // bisa masuk lewat formulir Login yang satu ini.
      // Cari berdasarkan email dulu, lalu nomor HP (tanpa menyisipkan input ke filter PostgREST).
      let hasil = await cariProfil(admin, 'email', identifier)
      if (hasil.profiles.length === 0 && !hasil.error) {
        hasil = await cariProfil(admin, 'nomor_hp', identifier)
      }
      if (hasil.profiles.length === 0 && !hasil.error && !identifier.includes('@') && nomorHpValid(identifier)) {
        for (const varian of varianNomorHp(identifier)) {
          if (varian === identifier) continue
          hasil = await cariProfil(admin, 'nomor_hp', varian)
          if (hasil.profiles.length > 0 || hasil.error) break
        }
      }

      if (hasil.error) {
        // Detail error database cukup di log server, jangan dikirim ke browser.
        console.error('Gagal memeriksa akun:', hasil.error)
        return NextResponse.json({ error: 'Gagal memeriksa akun. Coba lagi beberapa saat lagi.' }, { status: 500 })
      }

      // Cocokkan password ke semua kandidat. Kalau ada lebih dari satu akun yang
      // cocok, data nomor HP sedang ganda: tolak, jangan beri pilihan akun.
      const cocokPassword = hasil.profiles.filter((p) => {
        const hashTersimpan = p.password_hash || null
        return hashTersimpan
          ? verifyPassword(password, hashTersimpan)
          : verifyPassword(password, p.password_plain)
      })

      if (cocokPassword.length === 0) {
        catatGagal(kunci)
        await catatAuditLogin(admin, {
          identitas: identitasAudit,
          aksi: 'login_gagal',
          detail: { mode: 'umum', alasan: 'password_atau_akun_salah', ip: ipPemanggil(request) }
        })
        return NextResponse.json({ error: 'Nomor HP/Email atau password salah.' }, { status: 401 })
      }

      if (cocokPassword.length > 1) {
        return NextResponse.json({
          error: 'Nomor HP ini terdaftar pada lebih dari satu akun. Satu nomor HP hanya boleh untuk satu login. Hubungi Admin Utama agar salah satu akun diganti nomor HP-nya.',
          kode: 'nomor_hp_ganda'
        }, { status: 409 })
      }

      profil = cocokPassword[0]
      adaKolomHash = hasil.adaKolomHash
    }

    // Semua cabang di atas sudah menolak kalau akun tidak ketemu; ini penjaga
    // supaya TypeScript tahu profil tidak kosong.
    if (!profil) {
      return NextResponse.json({ error: 'Akun tidak ditemukan.' }, { status: 401 })
    }

    const hash = profil.password_hash || null

    if (profil.aktif === false) {
      return NextResponse.json({
        error: 'Akun dinonaktifkan. Hubungi Admin Utama / pemilik platform.'
      }, { status: 403 })
    }

    // Staf/agen: ikut status perusahaan penyewanya (saklar NonAktifkan dari Superadmin).
    if (profil.operator_id) {
      const { data: induk, error: errorInduk } = await admin
        .from('profiles')
        .select('id, nama_perusahaan, aktif')
        .eq('id', profil.operator_id)
        .maybeSingle()

      if (errorInduk) {
        console.error('Gagal memeriksa perusahaan penyewa:', errorInduk.message)
        return NextResponse.json({ error: 'Gagal memeriksa perusahaan penyewa. Coba lagi beberapa saat lagi.' }, { status: 500 })
      }

      if (!induk || induk.aktif === false) {
        return NextResponse.json({
          error: `Perusahaan ${induk?.nama_perusahaan || 'penyewa'} sedang dinonaktifkan. Hubungi Admin Utama / pemilik platform.`
        }, { status: 403 })
      }
    }

    // Jam operasional wajib dipatuhi. Admin Utama sendiri dikecualikan. Kalau
    // setelan auto-logout dimatikan, pembatasan ikut mati.
    //
    // Staf/agen/kolektor penyewa mengikuti setelan penyewanya (diatur Admin
    // Utama di /pengaturan). Syahbandar tidak terikat satu penyewa
    // (operator_id kosong), jadi jam kerjanya memakai setelan PLATFORM — baris
    // pengaturan_sistem dengan operator_id NULL yang HANYA diatur Superadmin
    // di Data Penyewa -> Daftar Syahbandar -> Setting Jam Kerja Syahbandar.
    // Tanpa cabang ini, pencarian setelan memakai id profil syahbandar dan
    // hasilnya kosong, sehingga login mereka lolos tanpa batas jam sama sekali.
    const roleLogin = adalahKolektor(profil) ? ROLE_KOLEKTOR : (profil.role || '')
    if (roleLogin !== 'admin_utama' && roleLogin !== 'superadmin') {
      const pakaiJamPlatform = roleLogin === 'syahbandar'
      const operatorId = profil.operator_id || profil.id
      const pihakPengatur = pakaiJamPlatform ? 'Superadmin' : 'Admin Utama'

      const kueriSetelan = admin
        .from('pengaturan_sistem')
        .select('jam_mulai_kerja, jam_selesai_kerja, auto_logout_aktif')

      const { data: setelan, error: errorSetelan } = await (pakaiJamPlatform
        ? kueriSetelan.is('operator_id', null)
        : kueriSetelan.eq('operator_id', operatorId)
      )
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (errorSetelan) {
        console.error('Gagal memeriksa jam operasional:', errorSetelan.message)
        return NextResponse.json({
          error: 'Gagal memeriksa jam operasional. Coba lagi beberapa saat lagi.'
        }, { status: 500 })
      }

      // Petugas/agen tanpa baris setelan = tidak dibatasi (perilaku lama).
      // Syahbandar tetap dibatasi jam bawaan 06:00-17:00 walau barisnya hilang,
      // karena manifest berisi data pribadi penumpang.
      const batasiJam = setelan ? setelan.auto_logout_aktif !== false : pakaiJamPlatform

      if (batasiJam) {
        const jamMulai = setelan?.jam_mulai_kerja || JAM_MULAI_DEFAULT
        const jamSelesai = setelan?.jam_selesai_kerja || JAM_SELESAI_DEFAULT

        if (diLuarJamKerja(new Date(), jamMulai, jamSelesai)) {
          return NextResponse.json({
            error: `Login ditolak. Sekarang di luar jam operasional (${rentangJamKerja(jamMulai, jamSelesai)}). Hubungi ${pihakPengatur} jika jam kerja perlu diubah.`,
            kode: 'di_luar_jam_kerja'
          }, { status: 403 })
        }
      }
    }

    // 2FA (TOTP) --------------------------------------------------------------
    // Akun yang sudah mengaktifkan 2FA wajib mengirim kode 6 digit (atau kode
    // cadangan) bersama password. Tanpa kode, server menjawab kode
    // 'mfa_diperlukan' dan TIDAK membuat sesi / merotasi token perangkat.
    // Halaman /ganti-password memakai body.cekSaja (hanya menguji password),
    // jadi tidak melewati 2FA karena tidak membuat sesi apa pun.
    let metodeMfa: string | null = null
    if (body.cekSaja !== true) {
      const hasilMfa = await ambilMfa(admin, profil.id)

      if (hasilMfa.error === PESAN_TABEL_MFA) {
        // SQL mfa-totp.sql belum dijalankan: belum ada akun yang bisa punya 2FA.
      } else if (hasilMfa.error) {
        console.error('Gagal memeriksa pengaturan 2FA:', hasilMfa.error)
        return NextResponse.json(
          { error: 'Gagal memeriksa pengaturan 2FA. Coba lagi beberapa saat lagi.' },
          { status: 500 }
        )
      } else if (hasilMfa.data?.aktif) {
        const kode = String(body.kode ?? '').replace(/\s+/g, '')

        if (!kode) {
          return NextResponse.json({
            error: 'Masukkan kode 6 digit dari aplikasi authenticator (atau kode cadangan).',
            kode: 'mfa_diperlukan'
          }, { status: 401 })
        }

        const cekKode = periksaKodeMfa(hasilMfa.data, kode)
        if (!cekKode) {
          catatGagal(kunci)
          await catatAuditLogin(admin, {
            profilId: profil.id,
            operatorId: profil.operator_id || null,
            identitas: identitasAudit,
            aksi: 'login_gagal',
            detail: { mode: loginSyahbandar ? 'syahbandar' : 'umum', alasan: 'mfa_salah', ip: ipPemanggil(request) }
          })
          return NextResponse.json({
            error: 'Kode 2FA salah atau sudah kedaluwarsa.',
            kode: 'mfa_salah'
          }, { status: 401 })
        }

        // Kode cadangan langsung dihanguskan (sekali pakai).
        await tandaiMfaDipakai(admin, profil.id, cekKode.cadanganBaru)
        metodeMfa = cekKode.jenis
      }
    }

    // ATURAN 1 AKUN = 1 GADGET ------------------------------------------------
    // Setiap login berhasil membuat token perangkat BARU dan menimpa token
    // sebelumnya di profiles.sesi_aktif. Perangkat lama kehilangan haknya dan
    // otomatis keluar pada pemeriksaan sesi berikutnya (SessionGuard, tiap 60
    // detik). Jadi tidak ada "satu akun dipakai dua HP" — HP kedua yang login
    // akan menendang HP pertama, bukan ditolak.
    //
    // Halaman ganti-password memakai endpoint ini hanya untuk MENGUJI password
    // lama (body.cekSaja). Jangan sampai rotasi token di situ, nanti perangkat
    // yang sedang dipakai justru ikut ter-logout.
    let tokenPerangkat: string | null = null
    if (body.cekSaja !== true) {
      const tokenBaru = buatTokenPerangkat()
      const { error: errorSesi } = await admin
        .from('profiles')
        .update({ sesi_aktif: nilaiSesiBaru(tokenBaru) })
        .eq('id', profil.id)

      if (errorSesi) {
        // Best-effort: login tetap jalan. Tanpa token, perangkat ini akan
        // dianggap "belum terdaftar" dan diminta login ulang oleh SessionGuard.
        console.error('Gagal menyimpan token perangkat:', errorSesi.message)
      } else {
        tokenPerangkat = tokenBaru
      }
    }

    // Migrasi otomatis akun lama: plaintext -> hash, lalu hapus plaintext-nya.
    if (!hash && adaKolomHash && profil.password_plain) {
      const hashBaru = hashPasswordServer(password)
      const { error: errorMigrasi } = await admin
        .from('profiles')
        .update({ password_hash: hashBaru, password_plain: null })
        .eq('id', profil.id)

      if (errorMigrasi) {
        // Kolom password_plain mungkin sudah di-drop; simpan hash saja.
        if (/password_plain/i.test(errorMigrasi.message)) {
          await admin.from('profiles').update({ password_hash: hashBaru }).eq('id', profil.id)
        } else {
          console.error('Gagal migrasi password ke hash:', errorMigrasi.message)
        }
      }
    }

    catatanPercobaan.delete(kunci)

    // Jejak audit: login berhasil dicatat (tanpa password) supaya ada riwayat
    // siapa masuk, dari IP mana, dan sebagai role apa.
    await catatAuditLogin(admin, {
      profilId: profil.id,
      operatorId: profil.operator_id || (profil.role === 'admin_utama' ? profil.id : null),
      identitas: profil.email || profil.nomor_hp || profil.nama || identitasAudit,
      aksi: 'login_berhasil',
      detail: { role: profil.role || null, lokasi: profil.lokasi || null, ip: ipPemanggil(request), mfa: metodeMfa }
    })

    // Sesi Supabase Auth: dipakai database (RLS) untuk mengenali staf ini.
    // Tanpa sesi ini, staf tetap bisa login aplikasi tetapi tidak bisa menulis
    // data setelah SQL pengamanan tahap 2 dijalankan.
    let sesiAuth: { access_token: string; refresh_token: string } | null = null
    let peringatanSesi: string | null = null
    try {
      const { data: dataAuth, error: errorAuth } = await admin
        .from('profiles')
        .select('auth_user_id')
        .eq('id', profil.id)
        .maybeSingle()

      if (errorAuth && !/auth_user_id/i.test(errorAuth.message || '')) {
        peringatanSesi = 'Gagal membaca penghubung akun: ' + errorAuth.message
      } else {
        const dataAuthTerpilih = dataAuth as { auth_user_id?: string | null } | null
        const hasilSesi = await pastikanSesiStaf(
          admin,
          { id: profil.id, auth_user_id: dataAuthTerpilih?.auth_user_id || null },
          password
        )
        sesiAuth = hasilSesi.session
        if (!sesiAuth) {
          peringatanSesi = hasilSesi.error || 'Sesi pengaman tidak tersedia.'
          console.error('Sesi Auth staf gagal dibuat:', peringatanSesi)
        }
      }
    } catch (err) {
      peringatanSesi = err instanceof Error ? err.message : 'Sesi pengaman tidak tersedia.'
      console.error('Sesi Auth staf error:', peringatanSesi)
    }

    // Kolektor bisa tersimpan sebagai role 'kolektor' atau — kalau database lama
    // menolak role baru — sebagai 'petugas_loket' + unit "Kolektor".
    // Keduanya dikirim ke browser sebagai role 'kolektor'.
    const kolektor = adalahKolektor(profil)
    const roleProfil = kolektor ? ROLE_KOLEKTOR : (profil.role || '')
    const tokenKolektor = kolektor ? buatTokenSesi(profil.id) : null

    const balasan = NextResponse.json({
      success: true,
      profile: {
        id: profil.id,
        nama: profil.nama,
        role: roleProfil,
        lokasi: profil.lokasi,
        unit: profil.unit,
        email: profil.email,
        nomor_hp: profil.nomor_hp,
        operator_id: profil.operator_id || null,
        nama_perusahaan: profil.nama_perusahaan || null
      },
      // Token khusus kolektor untuk memanggil API laporan (read-only, terkunci
      // ke lokasi + operator akun tersebut). Role lain tidak butuh token ini.
      api_token: tokenKolektor,
      // Token perangkat (aturan 1 akun = 1 gadget). Disimpan di cookie HttpOnly
      // oleh server (lihat pasangCookieSesi di bawah); field ini hanya untuk
      // kompatibilitas klien lama.
      sesi_token: tokenPerangkat,
      // Sesi Supabase Auth (access + refresh token) dipasang di browser oleh
      // halaman /login supaya database mengenali staf ini (RLS per penyewa).
      session: sesiAuth,
      peringatan: peringatanSesi
    })

    // Token rahasia (perangkat + kolektor) masuk cookie HttpOnly: browser
    // mengirimnya otomatis ke API, tetapi JavaScript (termasuk XSS) tidak bisa
    // membacanya, jadi tidak lagi disimpan di localStorage.
    pasangCookieSesi(balasan, { tokenPerangkat, tokenKolektor })

    return balasan
  } catch (error) {
    console.error('Error login:', error)
    return NextResponse.json({
      error: 'Terjadi kesalahan di server. Coba lagi beberapa saat lagi.'
    }, { status: 500 })
  }
}
