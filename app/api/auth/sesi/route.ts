// app/api/auth/sesi/route.ts
// Pemeriksaan + heartbeat "1 akun = 1 gadget".
//
// Dipanggil dari browser (SessionGuard) setiap kali halaman dibuka, setiap 60
// detik, dan saat tab kembali aktif. Satu endpoint untuk tiga tugas:
//
//   aksi 'cek'    -> apakah token perangkat di browser ini masih yang terdaftar
//                    di profiles.sesi_aktif? Sekaligus memperbarui waktu
//                    heartbeat (maksimal sekali per JEDA_HEARTBEAT_MS).
//   aksi 'ambil'  -> adopsi sesi lama (nilai 'true' dari versi sebelumnya):
//                    server membuat token baru dan mengembalikannya supaya
//                    browser menyimpannya. Dua perangkat lama yang sama-sama
//                    mengadopsi: yang kalah langsung ditandai 'beda'.
//   aksi 'keluar' -> logout: hapus token HANYA kalau masih milik perangkat ini,
//                    supaya HP lama tidak bisa mematikan sesi HP baru.
//
// Identitas diambil dari Bearer access token Supabase Auth (bukan dari body).

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { buatTokenPerangkat, nilaiSesiBaru } from '@/lib/sesiPerangkatServer'
import {
  COOKIE_SESI_PERANGKAT,
  bacaCookie,
  hapusCookieSesi,
  pasangCookiePerangkat
} from '@/lib/sesiCookie'
import {
  JEDA_HEARTBEAT_MS,
  sesiPerangkatKosong,
  tokenSesiCocok,
  uraiSesiPerangkat
} from '@/lib/sesiPerangkat'

type ProfilSesi = {
  id: string
  role: string | null
  aktif: boolean | null
  sesi_aktif: string | boolean | null
}

const KOLOM = 'id, role, aktif, sesi_aktif'

async function cariProfil(admin: SupabaseClient, userId: string): Promise<ProfilSesi | null> {
  const { data: langsung, error: errorLangsung } = await admin
    .from('profiles')
    .select(KOLOM)
    .eq('id', userId)
    .maybeSingle()

  if (errorLangsung) throw new Error(errorLangsung.message)
  if (langsung) return langsung as ProfilSesi

  // Staf (admin utama/agen/petugas) punya auth_user_id terpisah dari profiles.id.
  const { data: viaAuth, error: errorAuth } = await admin
    .from('profiles')
    .select(KOLOM)
    .eq('auth_user_id', userId)
    .maybeSingle()

  if (errorAuth) {
    if (/auth_user_id|does not exist|schema cache/i.test(errorAuth.message || '')) return null
    throw new Error(errorAuth.message)
  }

  return (viaAuth as ProfilSesi | null) || null
}

export async function POST(request: Request) {
  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const header = request.headers.get('authorization') || ''
  const tokenAkses = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''

  if (!tokenAkses) {
    return NextResponse.json({
      status: 'tanpa-sesi',
      error: 'Sesi pengaman tidak ditemukan. Silakan login ulang.'
    }, { status: 401 })
  }

  let body: { aksi?: unknown; token?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ status: 'gagal', error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const aksi = String(body.aksi ?? 'cek').trim().toLowerCase()
  if (aksi !== 'cek' && aksi !== 'ambil' && aksi !== 'keluar') {
    return NextResponse.json({ status: 'gagal', error: 'Aksi tidak dikenal.' }, { status: 400 })
  }

  // Token perangkat sekarang disimpan di cookie HttpOnly (diatur saat login).
  // body.token tetap dibaca untuk kompatibilitas sesi lama yang masih
  // menyimpannya di localStorage; saat cocok, nilainya diadopsi ke cookie.
  const tokenDariBody = typeof body.token === 'string' ? body.token.trim() : ''
  const tokenDariCookie = bacaCookie(request, COOKIE_SESI_PERANGKAT)
  // Cookie (sesi baru) diutamakan; body hanya dipakai kalau belum ada cookie
  // (sesi lama yang tokennya masih tersimpan di localStorage).
  const tokenPerangkat = tokenDariCookie || tokenDariBody

  try {
    const { data: userData, error: errorUser } = await admin.auth.getUser(tokenAkses)
    if (errorUser || !userData?.user) {
      return NextResponse.json({
        status: 'tanpa-sesi',
        error: 'Sesi pengaman tidak valid atau kedaluwarsa. Silakan login ulang.'
      }, { status: 401 })
    }

    const profil = await cariProfil(admin, userData.user.id)
    if (!profil) {
      return NextResponse.json({
        status: 'tanpa-sesi',
        error: 'Akun tidak ditemukan. Silakan login ulang.'
      }, { status: 401 })
    }

    if (profil.aktif === false) {
      return NextResponse.json({ status: 'nonaktif', error: 'Akun dinonaktifkan.' }, { status: 403 })
    }

    // Superadmin (pemilik platform) dikecualikan: dia memang membuka banyak
    // perangkat (HP + laptop) untuk mengelola penyewa.
    if ((profil.role || '').trim().toLowerCase() === 'superadmin') {
      return NextResponse.json({ status: 'dikecualikan' })
    }

    const nilaiTersimpan = profil.sesi_aktif

    // --- Logout -------------------------------------------------------------
    if (aksi === 'keluar') {
      const bolehHapus =
        tokenSesiCocok(nilaiTersimpan, tokenPerangkat) ||
        // Sesi versi lama (nilai 'true') belum punya pemilik; biarkan perangkat
        // yang logout membersihkannya.
        (!sesiPerangkatKosong(nilaiTersimpan) && !uraiSesiPerangkat(nilaiTersimpan) && !tokenPerangkat)

      if (bolehHapus) {
        const { error } = await admin
          .from('profiles')
          .update({ sesi_aktif: null })
          .eq('id', profil.id)
        if (error) console.error('Gagal menutup sesi perangkat:', error.message)
      }

      // Cookie HttpOnly ikut dihapus supaya perangkat ini benar-benar bersih.
      const balasan = NextResponse.json({ status: 'keluar' })
      hapusCookieSesi(balasan)
      return balasan
    }

    // --- Adopsi sesi versi lama --------------------------------------------
    if (aksi === 'ambil') {
      if (!uraiSesiPerangkat(nilaiTersimpan) && !sesiPerangkatKosong(nilaiTersimpan)) {
        const tokenBaru = buatTokenPerangkat()
        const { error } = await admin
          .from('profiles')
          .update({ sesi_aktif: nilaiSesiBaru(tokenBaru) })
          .eq('id', profil.id)

        if (error) {
          return NextResponse.json({ status: 'gagal', error: error.message }, { status: 500 })
        }
        const balasan = NextResponse.json({ status: 'diambil', token: tokenBaru })
        pasangCookiePerangkat(balasan, tokenBaru)
        return balasan
      }

      // Sudah ada token perangkat / sesi sudah ditutup: perlakukan seperti 'cek'.
      if (sesiPerangkatKosong(nilaiTersimpan)) return NextResponse.json({ status: 'kosong' })
      return NextResponse.json({ status: 'beda' })
    }

    // --- Pemeriksaan + heartbeat -------------------------------------------
    if (sesiPerangkatKosong(nilaiTersimpan)) {
      return NextResponse.json({ status: 'kosong' })
    }

    const tersimpan = uraiSesiPerangkat(nilaiTersimpan)

    // Nilai lama ('true'/'false' string) -> minta browser melakukan 'ambil'.
    if (!tersimpan) {
      return NextResponse.json({ status: 'lama' })
    }

    if (!tokenPerangkat || tersimpan.token !== tokenPerangkat) {
      return NextResponse.json({ status: 'beda' })
    }

    // Token cocok. Segarkan waktu heartbeat kalau sudah lewat jeda (hemat tulis).
    if (Date.now() - tersimpan.waktu > JEDA_HEARTBEAT_MS) {
      const { error } = await admin
        .from('profiles')
        .update({ sesi_aktif: nilaiSesiBaru(tersimpan.token) })
        .eq('id', profil.id)

      if (error) console.error('Gagal memperbarui heartbeat sesi:', error.message)
    }

    const balasan = NextResponse.json({ status: 'ok' })
    // Sesi lama (token masih di localStorage) diadopsi ke cookie HttpOnly
    // begitu tokennya terbukti cocok — pengguna tidak perlu login ulang.
    if (!tokenDariCookie && tokenPerangkat) pasangCookiePerangkat(balasan, tokenPerangkat)
    return balasan
  } catch (error) {
    console.error('Error pemeriksaan sesi:', error)
    return NextResponse.json({
      status: 'gagal',
      error: error instanceof Error ? error.message : 'Terjadi kesalahan'
    }, { status: 500 })
  }
}
