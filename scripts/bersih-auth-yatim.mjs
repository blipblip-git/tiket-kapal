#!/usr/bin/env node
/**
 * Bersihkan akun Supabase Auth YATIM (sisa hapus penyewa/staf).
 *
 *   node scripts/bersih-auth-yatim.mjs            # REAL, hanya daftar (dry-run)
 *   node scripts/bersih-auth-yatim.mjs --hapus    # REAL, benar-benar menghapus
 *   node scripts/bersih-auth-yatim.mjs --demo --hapus   # DEMO
 *
 * Akun dianggap sah kalau salah satu cocok dengan baris `profiles`:
 *   1. id auth = id profil (akun pemilik/penyewa),
 *   2. email = email profil (akun login pemilik/syahbandar),
 *   3. email `staf-<id profil>@akun.tempakul.app` (akun pengaman staf),
 *   4. `user_metadata.profil_id` menunjuk profil yang ada,
 *   5. email `superadmin@gmail.com` (akun Superadmin — selalu dipertahankan).
 *
 * Selain itu = sampah (tidak punya profil) → dihapus bila `--hapus` dikirim.
 * Latar: `public.hapus_penyewa_total` menghapus profil, sedangkan akun staf
 * dibuat dengan email `staf-...` sehingga id auth-nya BUKAN id profil. Route
 * hapus penyewa dulu hanya menghapus lewat id profil → akun staf tertinggal
 * (ditemukan 26 sisa di REAL pada 12 Des 2026). Route sudah diperbaiki; skrip
 * ini untuk membersihkan sisa lama dan untuk pemeriksaan berkala.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const BATAS_WAKTU = 15000
const AKAR = path.join(import.meta.dirname, '..')

function bacaDotEnv(teks) {
  const hasil = {}
  for (const baris of teks.split(/\r?\n/)) {
    const cocok = baris.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!cocok) continue
    let nilai = cocok[2].trim()
    if ((nilai.startsWith('"') && nilai.endsWith('"')) || (nilai.startsWith("'") && nilai.endsWith("'"))) {
      nilai = nilai.slice(1, -1)
    }
    hasil[cocok[1]] = nilai
  }
  return hasil
}

async function bacaEnv(namaFile) {
  try {
    return bacaDotEnv(await readFile(path.join(AKAR, namaFile), 'utf8'))
  } catch {
    return {}
  }
}

async function konfigurasi(modeDemo) {
  const produksi = await bacaEnv('.env.production.local')
  const lokal = await bacaEnv('.env.local')

  if (modeDemo) {
    const url = String(process.env.DEMO_SUPABASE_URL || lokal.DEMO_SUPABASE_URL || lokal.NEXT_PUBLIC_SUPABASE_URL || produksi.DEMO_SUPABASE_URL || '').trim().replace(/\/+$/, '')
    const key = String(process.env.DEMO_SUPABASE_SERVICE_ROLE_KEY || lokal.DEMO_SUPABASE_SERVICE_ROLE_KEY || lokal.SUPABASE_SERVICE_ROLE_KEY || '').trim()
    return { url, key, nama: 'DEMO' }
  }

  const url = String(process.env.NEXT_PUBLIC_SUPABASE_URL || produksi.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '')
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || produksi.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  return { url, key, nama: 'REAL' }
}

function header(key) {
  return { apikey: key, Authorization: `Bearer ${key}` }
}

async function ambilProfil(url, key) {
  const hasil = []
  let dari = 0
  for (let i = 0; i < 50; i++) {
    const res = await fetch(`${url}/rest/v1/profiles?select=id,email,nama,role&limit=1000&offset=${dari}`, {
      headers: header(key),
      signal: AbortSignal.timeout(BATAS_WAKTU)
    })
    if (!res.ok) throw new Error(`profiles: HTTP ${res.status} — ${(await res.text()).slice(0, 200)}`)
    const data = await res.json()
    hasil.push(...data)
    if (data.length < 1000) break
    dari += 1000
  }
  return hasil
}

async function ambilAuth(url, key) {
  const hasil = []
  for (let halaman = 1; halaman <= 50; halaman++) {
    const res = await fetch(`${url}/auth/v1/admin/users?page=${halaman}&per_page=200`, {
      headers: header(key),
      signal: AbortSignal.timeout(BATAS_WAKTU)
    })
    if (!res.ok) throw new Error(`auth users: HTTP ${res.status} — ${(await res.text()).slice(0, 200)}`)
    const json = await res.json()
    const users = json.users || []
    hasil.push(...users)
    if (users.length < 200) break
  }
  return hasil
}

async function utama() {
  const modeDemo = process.argv.includes('--demo')
  const hapus = process.argv.includes('--hapus')
  const { url, key, nama } = await konfigurasi(modeDemo)

  if (!url || !key) {
    console.error(`GAGAL: kredensial ${nama} tidak lengkap (URL / service role key). Script tidak dijalankan.`)
    process.exit(2)
  }

  console.log(`Project ${nama}: ${url}`)
  const profil = await ambilProfil(url, key)
  const idProfil = new Set(profil.map((p) => p.id))
  const emailProfil = new Set(
    profil.map((p) => String(p.email || '').trim().toLowerCase()).filter(Boolean)
  )

  const users = await ambilAuth(url, key)
  console.log(`profil: ${profil.length} baris; akun login (auth.users): ${users.length}`)

  const sah = []
  const yatim = []
  for (const u of users) {
    const email = String(u.email || '').trim().toLowerCase()
    const meta = String((u.user_metadata || {}).profil_id || '')
    const idStaf = (email.match(/^staf-([0-9a-f-]{36})@/) || [])[1] || ''
    const cocok =
      email === 'superadmin@gmail.com' ||
      idProfil.has(u.id) ||
      (email && emailProfil.has(email)) ||
      (idStaf && idProfil.has(idStaf)) ||
      (meta && idProfil.has(meta))
    if (cocok) sah.push(u)
    else yatim.push(u)
  }

  console.log(`  akun sah: ${sah.length}`)
  console.log(`  akun YATIM (tanpa profil): ${yatim.length}`)
  for (const u of yatim.slice(0, 50)) console.log('   -', u.email || u.id)

  if (yatim.length === 0) {
    console.log('Bersih: tidak ada akun yatim.')
    return
  }

  if (!hapus) {
    console.log('\nMode daftar saja (dry-run). Tambahkan --hapus untuk benar-benar menghapus.')
    return
  }

  let berhasil = 0
  let gagal = 0
  for (const u of yatim) {
    const res = await fetch(`${url}/auth/v1/admin/users/${u.id}`, {
      method: 'DELETE',
      headers: header(key),
      signal: AbortSignal.timeout(BATAS_WAKTU)
    })
    if (res.ok) berhasil += 1
    else {
      gagal += 1
      console.error('  gagal hapus', u.email || u.id, '->', res.status)
    }
  }
  console.log(`\nDihapus: ${berhasil}; gagal: ${gagal}`)
  if (gagal > 0) process.exit(1)
}

utama().catch((err) => {
  console.error('GAGAL:', err instanceof Error ? err.message : String(err))
  process.exit(1)
})
