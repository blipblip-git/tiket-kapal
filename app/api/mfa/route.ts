// app/api/mfa/route.ts
// Kelola 2FA (TOTP) milik akun yang sedang login.
//
//   GET  -> status 2FA akun ini ({ tabelSiap, siap, aktif, cadanganSisa })
//   POST { aksi: 'mulai' }              -> rahasia + kode cadangan (belum aktif)
//   POST { aksi: 'aktifkan', kode }     -> verifikasi kode lalu aktifkan 2FA
//   POST { aksi: 'matikan', kode }      -> verifikasi kode lalu matikan 2FA
//   POST { aksi: 'cadangan_baru', kode } -> kode cadangan baru (2FA aktif)
//
// Identitas diambil dari Bearer access token Supabase Auth (bukan dari body),
// sama seperti /api/auth/sesi. Semua error database hanya masuk log server.

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { kenaBatasBersama } from '@/lib/rateLimit'
import { uriOtpauth } from '@/lib/totp'
import {
  PESAN_TABEL_MFA,
  aktifkanMfa,
  ambilMfa,
  gantiKodeCadangan,
  matikanMfa,
  mulaiMfa,
  mfaSiap,
  periksaKodeMfa,
  tandaiMfaDipakai
} from '@/lib/mfaServer'

const JENDELA_MS = 10 * 60 * 1000
const BATAS_KODE = 10 // percobaan kode 2FA per 10 menit per akun

type ProfilMfa = {
  id: string
  nama: string | null
  email: string | null
  nomor_hp: string | null
  role: string | null
  aktif: boolean | null
  operator_id: string | null
}

async function profilPemilikToken(
  admin: SupabaseClient,
  request: Request
): Promise<{ profil: ProfilMfa | null; error?: string; status: number }> {
  const header = request.headers.get('authorization') || ''
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
  if (!token) return { profil: null, status: 401, error: 'Sesi login tidak ditemukan. Silakan login ulang.' }

  const { data: userData, error: errorUser } = await admin.auth.getUser(token)
  if (errorUser || !userData?.user) {
    return { profil: null, status: 401, error: 'Sesi login tidak valid atau kedaluwarsa. Silakan login ulang.' }
  }

  const kolom = 'id, nama, email, nomor_hp, role, aktif, operator_id'
  const { data: langsung, error: errorLangsung } = await admin
    .from('profiles')
    .select(kolom)
    .eq('id', userData.user.id)
    .maybeSingle()

  if (errorLangsung) console.error('Gagal memeriksa profil (2FA):', errorLangsung.message)
  if (langsung) return { profil: langsung as ProfilMfa, status: 200 }

  const { data: viaAuth, error: errorAuth } = await admin
    .from('profiles')
    .select(kolom)
    .eq('auth_user_id', userData.user.id)
    .maybeSingle()

  if (errorAuth) {
    if (!/auth_user_id|does not exist|schema cache/i.test(errorAuth.message || '')) {
      console.error('Gagal memeriksa profil staf (2FA):', errorAuth.message)
    }
    return { profil: null, status: 401, error: 'Akun tidak ditemukan. Silakan login ulang.' }
  }

  return viaAuth
    ? { profil: viaAuth as ProfilMfa, status: 200 }
    : { profil: null, status: 401, error: 'Akun tidak ditemukan. Silakan login ulang.' }
}

async function catatAuditMfa(
  admin: SupabaseClient,
  profil: ProfilMfa,
  aksi: string,
  detail: Record<string, unknown>
) {
  try {
    const { error } = await admin.from('audit_log').insert({
      petugas_id: profil.id,
      petugas_email: profil.email || profil.nomor_hp || profil.nama || '',
      aksi,
      detail,
      operator_id: profil.operator_id || null
    })
    if (error) console.error('Gagal catat audit 2FA:', error.message)
  } catch (err) {
    console.error('Gagal catat audit 2FA:', err instanceof Error ? err.message : err)
  }
}

export async function GET(request: Request) {
  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const { profil, status, error } = await profilPemilikToken(admin, request)
  if (!profil) return NextResponse.json({ error }, { status })

  const hasil = await ambilMfa(admin, profil.id)
  if (hasil.error && hasil.error !== PESAN_TABEL_MFA) {
    console.error('Gagal membaca 2FA:', hasil.error)
    return NextResponse.json({ error: 'Gagal memeriksa pengaturan 2FA. Coba lagi.' }, { status: 500 })
  }

  return NextResponse.json({
    tabelSiap: hasil.error !== PESAN_TABEL_MFA,
    siap: mfaSiap(),
    aktif: !!hasil.data?.aktif,
    cadanganSisa: Array.isArray(hasil.data?.cadangan) ? (hasil.data?.cadangan as string[]).length : 0
  })
}

export async function POST(request: Request) {
  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  let body: { aksi?: unknown; kode?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const { profil, status, error } = await profilPemilikToken(admin, request)
  if (!profil) return NextResponse.json({ error }, { status })
  if (profil.aktif === false) {
    return NextResponse.json({ error: 'Akun dinonaktifkan.' }, { status: 403 })
  }

  const aksi = String(body.aksi ?? '').trim().toLowerCase()
  const kode = String(body.kode ?? '').replace(/\s+/g, '')

  if (aksi === 'mulai') {
    const ada = await ambilMfa(admin, profil.id)
    if (ada.data?.aktif) {
      return NextResponse.json(
        { error: '2FA sudah aktif di akun ini. Matikan dulu untuk mendaftar ulang.' },
        { status: 409 }
      )
    }

    const hasil = await mulaiMfa(admin, profil.id)
    if (!hasil.ok) return NextResponse.json({ error: hasil.error }, { status: 409 })

    const akun = profil.email || profil.nomor_hp || profil.nama || profil.id
    return NextResponse.json({
      rahasia: hasil.rahasia,
      cadangan: hasil.cadangan,
      uri: uriOtpauth({ rahasia: hasil.rahasia, akun, penerbit: 'Lintasair' })
    })
  }

  if (aksi !== 'aktifkan' && aksi !== 'matikan' && aksi !== 'cadangan_baru') {
    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 })
  }

  // Batasi percobaan kode 2FA (mencegah tebak-tebakan 6 digit dari sesi yang dicuri).
  if (await kenaBatasBersama(admin, `mfa|${profil.id}`, BATAS_KODE, JENDELA_MS)) {
    return NextResponse.json(
      { error: 'Terlalu banyak percobaan kode 2FA. Tunggu 10 menit lalu coba lagi.' },
      { status: 429 }
    )
  }

  if (aksi === 'aktifkan') {
    if (!kode) {
      return NextResponse.json({ error: 'Masukkan kode 6 digit dari aplikasi authenticator.' }, { status: 400 })
    }

    const hasil = await aktifkanMfa(admin, profil.id, kode)
    if (!hasil.ok) {
      return NextResponse.json({ error: hasil.error }, { status: hasil.tabelBelumAda ? 409 : 400 })
    }
    await catatAuditMfa(admin, profil, 'mfa_diaktifkan', { waktu: new Date().toISOString() })
    return NextResponse.json({ aktif: true })
  }

  if (aksi === 'matikan') {
    if (!kode) {
      return NextResponse.json(
        { error: 'Masukkan kode 6 digit (atau kode cadangan) untuk mematikan 2FA.' },
        { status: 400 }
      )
    }

    const hasil = await matikanMfa(admin, profil.id, kode)
    if (!hasil.ok) return NextResponse.json({ error: hasil.error }, { status: 400 })
    await catatAuditMfa(admin, profil, 'mfa_dimatikan', { waktu: new Date().toISOString() })
    return NextResponse.json({ aktif: false })
  }

  // aksi === 'cadangan_baru': buat 8 kode cadangan baru (wajib kode 2FA yang sah).
  const baris = await ambilMfa(admin, profil.id)
  if (!baris.data?.aktif) {
    return NextResponse.json({ error: 'Aktifkan 2FA dulu sebelum membuat kode cadangan.' }, { status: 409 })
  }
  const cek = periksaKodeMfa(baris.data, kode)
  if (!cek) {
    return NextResponse.json({ error: 'Kode 2FA salah.' }, { status: 400 })
  }
  if (cek.jenis === 'cadangan') await tandaiMfaDipakai(admin, profil.id, cek.cadanganBaru)

  const baru = await gantiKodeCadangan(admin, profil.id)
  if (!baru.ok) return NextResponse.json({ error: baru.error }, { status: 400 })
  return NextResponse.json({ cadangan: baru.cadangan })
}
