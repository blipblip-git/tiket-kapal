'use client'

import { useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { adalahKolektor } from '@/lib/kolektor'
import { supabase, simpanTokenSesiPerangkat } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'

// Pesan dari SessionGuard / periksaSesiPerangkat: sesi lama sudah tidak dipakai.
function pesanDariQuery(kode: string | null): string {
  if (kode === 'session_expired') {
    return 'Sesi login berakhir. Silakan login ulang untuk melanjutkan.'
  }
  if (kode === 'jam_kerja_selesai') {
    return 'Jam kerja sudah berakhir. Sesi ditutup. Hubungi Admin Utama (staf penyewa) atau Superadmin (syahbandar) jika jam operasional perlu diubah.'
  }
  if (kode === 'perangkat_lain') {
    return 'Akun ini baru dipakai login di perangkat lain, jadi sesi di perangkat ini ditutup. Satu akun hanya boleh dipakai di satu perangkat. Kalau bukan Anda, segera ganti password.'
  }
  if (kode === 'sesi_berakhir') {
    return 'Sesi perangkat ini sudah ditutup. Silakan login ulang.'
  }
  if (kode === 'akun_nonaktif') {
    return 'Akun ini dinonaktifkan. Hubungi Admin Utama / pemilik platform.'
  }
  return ''
}

function LoginContent() {
  const searchParams = useSearchParams()
  const initialTab = (searchParams.get('tab') as 'operator' | 'syahbandar') || 'operator'

  const [tab, setTab] = useState<'operator' | 'syahbandar'>(initialTab)
  const [noHp, setNoHp] = useState('')
  const [password, setPassword] = useState('')
  const [pesan, setPesan] = useState(() => pesanDariQuery(searchParams.get('pesan')))
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  // Password Syahbandar boleh sama di beberapa akun. Kalau itu terjadi, server
  // mengembalikan kode 'pilih_akun' + daftar nama, lalu pengguna memilih.
  const [pilihanAkun, setPilihanAkun] = useState<{ id: string; nama: string; lokasi?: string | null }[]>([])
  // 2FA (TOTP): akun yang mengaktifkan 2FA diminta kode 6 digit setelah
  // password benar. Kode dikirim bersama password pada permintaan berikutnya.
  const [mfaPerlu, setMfaPerlu] = useState(false)
  const [kodeMfa, setKodeMfa] = useState('')
  // Akun Syahbandar yang sudah dipilih saat password dipakai beberapa akun —
  // diingat supaya permintaan ulang (mis. setelah mengisi kode 2FA) tetap
  // mengarah ke akun yang sama.
  const [akunDipilih, setAkunDipilih] = useState<string | undefined>(undefined)

  async function prosesLogin(akunId?: string, kode?: string) {
    // Tab Syahbandar: nomor HP petugas (didaftarkan Superadmin di Data Penyewa
    // → Daftar Syahbandar → Akun Syahbandar) + password. Nomor HP
    // menentukan akun & daerah tugas, jadi petugas langsung masuk beranda
    // daerahnya tanpa memilih daerah lagi.
    if (tab === 'syahbandar' && !noHp.trim() && !akunId) {
      setPesan('No. HP petugas wajib diisi.')
      return
    }
    if (tab === 'syahbandar' && !password) {
      setPesan('Password wajib diisi.')
      return
    }

    setLoading(true)
    setPesan('Memeriksa data...')
    setPilihanAkun([])

    const inputLogin = noHp.trim()
    const akunIdKirim = akunId || akunDipilih
    if (akunId) setAkunDipilih(akunId)
    
    // Login diproses di server (/api/auth/login) — password dicek ke hash di server.
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Syahbandar: server mencocokkan nomor HP petugas (bentuk 08/62/+62
        // semuanya diterima) lalu memeriksa password akun itu. Mode lain
        // (petugas/agen/admin) tetap nomor HP/email + password.
        body: JSON.stringify(
          tab === 'syahbandar'
            ? {
                mode: 'syahbandar',
                identifier: inputLogin,
                password,
                ...(akunIdKirim ? { akunId: akunIdKirim } : {}),
                ...(kode ? { kode } : {})
              }
            : { identifier: inputLogin, password, ...(kode ? { kode } : {}) }
        )
      })

      const hasil = await response.json()

      if (!response.ok) {
        // Password dipakai lebih dari satu akun Syahbandar: tampilkan pilihan
        // nama, bukan menolak login.
        if (hasil?.kode === 'pilih_akun' && Array.isArray(hasil.akun)) {
          setPilihanAkun(
            (hasil.akun as { id?: unknown; nama?: unknown; lokasi?: unknown }[])
              .filter((a) => typeof a?.id === 'string')
              .map((a) => ({
                id: String(a.id),
                nama: String(a.nama || 'Tanpa nama'),
                lokasi: a.lokasi ? String(a.lokasi) : null
              }))
          )
          setPesan(hasil.error || 'Pilih nama Anda.')
          setLoading(false)
          return
        }

        // 2FA aktif: password sudah benar, akun meminta kode 6 digit dari
        // aplikasi authenticator (atau kode cadangan).
        if (hasil?.kode === 'mfa_diperlukan' || hasil?.kode === 'mfa_salah') {
          setMfaPerlu(true)
          setPilihanAkun([])
          setPesan(hasil.error || 'Masukkan kode 6 digit dari aplikasi authenticator.')
          setLoading(false)
          return
        }

        // Termasuk penolakan karena nomor HP dipakai lebih dari satu akun
        // atau login di luar jam operasional.
        setPesan(hasil.error || 'Login gagal. Coba lagi.')
        setLoading(false)
        return
      }

      const data = hasil.profile

      // Sesi Supabase Auth dipasang di browser. Inilah "KTP digital" staf untuk
      // database: setiap tulis/baca akan dikenali sebagai akun ini (RLS).
      // Tanpa sesi ini (mis. SUPABASE_SERVICE_ROLE_KEY tidak terbaca di server),
      // staf bisa masuk aplikasi tetapi semua baca/tulis ditolak dan halaman
      // tampil kosong. Jadi jangan lanjut login kalau sesinya tidak ada.
      if (!hasil.session?.access_token || !hasil.session?.refresh_token) {
        console.error('Sesi pengaman tidak tersedia:', hasil.peringatan)
        setPesan(
          'Login gagal: sesi pengaman tidak bisa dipasang. Hubungi Admin Utama (periksa SUPABASE_SERVICE_ROLE_KEY di server).'
        )
        setLoading(false)
        return
      }

      try {
        await supabase.auth.setSession({
          access_token: hasil.session.access_token,
          refresh_token: hasil.session.refresh_token
        })
      } catch (err) {
        console.error('Gagal memasang sesi pengaman:', err)
        setPesan('Login gagal: sesi pengaman tidak bisa dipasang di browser ini. Coba lagi.')
        setLoading(false)
        return
      }

      // Identitas saja — TANPA token rahasia. Token perangkat & token kolektor
      // sudah dipasang server di cookie HttpOnly (tidak terbaca JavaScript).
      localStorage.setItem('petugas_session', JSON.stringify({
        id: data.id, nama: data.nama, role: data.role, lokasi: data.lokasi, unit: data.unit,
        email: data.email, nomor_hp: data.nomor_hp,
        operator_id: data.operator_id || null,
        nama_perusahaan: data.nama_perusahaan || null
      }))

      // Aturan 1 akun = 1 gadget: server baru saja mendaftarkan perangkat ini
      // sebagai pemilik sesi (dan membatalkan perangkat sebelumnya). Tokennya
      // ada di cookie HttpOnly; sisa token lama di localStorage dibersihkan.
      simpanTokenSesiPerangkat(null)

      setMfaPerlu(false)
      setKodeMfa('')
      setAkunDipilih(undefined)

      setPesan('Login berhasil, mengalihkan...');
      setTimeout(() => {
        if (data.role === 'syahbandar') {
          // Akun syahbandar selalu bermuara ke manifest, bukan dashboard petugas.
          window.location.href = '/syahbandar';
        } else if (data.role === 'admin_utama') {
          window.location.href = '/dashboard'; 
        } else if (data.role === 'asisten') {
          // Asisten: dashboard Admin Utama dalam MODE HANYA LIHAT (angka sama,
          // semua tombol terkunci). Lihat app/dashboard/page.tsx.
          window.location.href = '/dashboard';
        } else if (data.role === 'terminal_keberangkatan') {
          window.location.href = '/dashboard/keberangkatan';
        } else if (data.role === 'agen') {
          window.location.href = '/dashboard/agen';
        } else if (data.role === 'kolektor' || adalahKolektor(data)) {
          window.location.href = '/dashboard/kolektor';
        } else {
          window.location.href = '/pilih-mode';
        }
      }, 500);
      
    } catch (err) {
      setPesan('Error: ' + (err instanceof Error ? err.message : 'Terjadi kesalahan'))
      setLoading(false)
    }
  }

  function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    // Kalau 2FA sedang diminta, tombol/Enter pada form ikut mengirim kodenya.
    if (mfaPerlu) {
      void prosesLogin(undefined, kodeMfa.trim())
      return
    }
    void prosesLogin()
  }

  // Tab Syahbandar tidak memakai nomor HP/email: cukup password akun.

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100 p-4">
      <div className="w-full max-w-sm transition-all duration-300">

        <h1 className="mb-4 text-center text-xl font-bold leading-snug text-gray-900">
          Login Petugas/Agen dan Syahbandar
        </h1>

        <div className="bg-white rounded shadow-md overflow-hidden">
          <div className="flex border-b">
            <button onClick={() => { setTab('operator'); setPesan(''); setPilihanAkun([]) }} className={`flex-1 py-3 text-sm font-medium transition ${tab === 'operator' ? 'bg-blue-50 text-blue-700 border-b-2 border-blue-600' : 'text-gray-500 hover:bg-gray-50'}`}>Petugas / Agen</button>
            <button onClick={() => { setTab('syahbandar'); setPesan(''); setPilihanAkun([]) }} className={`flex-1 py-3 text-sm font-medium transition ${tab === 'syahbandar' ? 'bg-blue-50 text-blue-700 border-b-2 border-blue-600' : 'text-gray-500 hover:bg-gray-50'}`}>Syahbandar</button>
          </div>

          <form onSubmit={handleLogin} className="p-6" autoComplete="off">
            {tab === 'operator' ? (
              <>
                <label htmlFor="login-hp" className="block mb-2 text-sm font-medium text-gray-900">Nomor HP / Email</label>
                <input id="login-hp" type="text" name="operator_hp_no_autofill" value={noHp} onChange={(e) => setNoHp(e.target.value)} className="w-full border rounded px-3 py-2 mb-4 text-gray-900 focus:ring-blue-500 focus:border-blue-500" required autoComplete="off" />
              </>
            ) : (
              <>
                <label htmlFor="login-hp-syahbandar" className="block mb-2 text-sm font-medium text-gray-900">No. HP Petugas Syahbandar</label>
                <input id="login-hp-syahbandar" type="tel" inputMode="tel" name="syahbandar_hp_no_autofill" value={noHp} onChange={(e) => setNoHp(e.target.value)} className="w-full border rounded px-3 py-2 mb-1 text-gray-900 focus:ring-blue-500 focus:border-blue-500" placeholder="0810xxxxxxxx" required autoComplete="off" />
                <p className="mb-3 text-[11px] leading-snug text-gray-500">
                  Pakai nomor HP yang didaftarkan Pimpinan Syahbandar daerah Anda — daerah tugas langsung terbuka otomatis.
                </p>
              </>
            )}

            <label htmlFor="login-password" className="block mb-2 text-sm font-medium text-gray-900">Password</label>
            <div className="relative mb-4">
              <input id="login-password" type={showPassword ? 'text' : 'password'} name="admin_pass_no_autofill" value={password} onChange={(e) => { setPassword(e.target.value); setPilihanAkun([]) }} className="w-full border rounded px-3 py-2 pr-10 text-gray-900 focus:ring-blue-500 focus:border-blue-500" required autoComplete="new-password" />
              <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-500 hover:text-gray-700 focus:outline-none">
                {showPassword ? '🙈' : '👁️'}
              </button>
            </div>

            {tab === 'syahbandar' && (
              <p className="mb-4 text-[11px] leading-snug text-gray-500">
                Masuk dengan No. HP petugas + password akun Syahbandar. Password tidak dikirim lewat chat — minta reset ke Admin bila lupa.
              </p>
            )}

            <button type="submit" disabled={loading} className="w-full bg-blue-600 text-white py-2 rounded hover:bg-blue-700 disabled:bg-gray-400 font-medium">
              {loading ? <SpinTombol teks="Memproses..." /> : tab === 'syahbandar' ? 'Masuk Syahbandar' : 'Login'}
            </button>

            {pesan && (
              <p className={`mt-4 text-sm text-center break-words font-medium ${pesan.includes('berhasil') ? 'text-green-600' : 'text-red-600'}`}>{pesan}</p>
            )}

            {mfaPerlu && (
              <div className="mt-4 rounded border border-blue-200 bg-blue-50 p-3">
                <label htmlFor="login-kode-mfa" className="mb-1 block text-sm font-medium text-gray-900">
                  Kode 2FA
                </label>
                <p className="mb-2 text-[11px] leading-snug text-gray-600">
                  Buka aplikasi authenticator (Google Authenticator / Authy), lalu ketik kode 6 digit untuk akun ini. Bisa juga memakai salah satu kode cadangan.
                </p>
                <div className="flex gap-2">
                  <input
                    id="login-kode-mfa"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={kodeMfa}
                    onChange={(e) => setKodeMfa(e.target.value)}
                    className="w-full border rounded px-3 py-2 text-gray-900 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="123456"
                  />
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void prosesLogin(undefined, kodeMfa.trim())}
                    className="whitespace-nowrap rounded bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                  >
                    Kirim
                  </button>
                </div>
              </div>
            )}

            {pilihanAkun.length > 0 && (
              <div className="mt-3 space-y-2">
                <p className="text-xs text-gray-600">Pilih akun Anda:</p>
                {pilihanAkun.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    disabled={loading}
                    onClick={() => void prosesLogin(a.id)}
                    className="w-full rounded border border-gray-300 px-3 py-2 text-left text-sm text-gray-900 hover:bg-blue-50 disabled:bg-gray-100"
                  >
                    {a.nama}
                    {a.lokasi ? (
                      <span className="mt-0.5 block text-[11px] font-normal text-gray-500">Daerah: {a.lokasi}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LoginContent />
    </Suspense>
  )
}