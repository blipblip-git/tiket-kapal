'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import QRCode from 'qrcode'
import { supabase } from '@/lib/supabase'
import SpinTombol from '@/components/SpinTombol'

// Halaman Keamanan Akun — pendaftaran & pengelolaan 2FA (TOTP).
//
// Alur: mulai -> scan QR / ketik rahasia di aplikasi authenticator -> masukkan
// kode 6 digit -> 2FA aktif. Setelah aktif, setiap login di /login meminta kode
// 6 digit (atau salah satu kode cadangan sekali pakai).

type StatusMfa = {
  tabelSiap: boolean
  siap: boolean
  aktif: boolean
  cadanganSisa: number
}

type DataMulai = {
  rahasia: string
  cadangan: string[]
  uri: string
}

export default function KeamananPage() {
  const router = useRouter()
  const [memuat, setMemuat] = useState(true)
  const [proses, setProses] = useState(false)
  const [status, setStatus] = useState<StatusMfa | null>(null)
  const [pesan, setPesan] = useState('')
  const [mulai, setMulai] = useState<DataMulai | null>(null)
  const [qr, setQr] = useState('')
  const [kode, setKode] = useState('')
  const [cadanganTampil, setCadanganTampil] = useState<string[]>([])

  const panggil = useCallback(async (body?: Record<string, unknown>) => {
    const { data: sesi } = await supabase.auth.getSession()
    const token = sesi.session?.access_token || ''
    if (!token) {
      return { ok: false, data: { error: 'Sesi login tidak ditemukan. Silakan login ulang.' } }
    }

    const res = await fetch('/api/mfa', {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    })

    const data = await res.json().catch(() => ({}))
    return { ok: res.ok, data }
  }, [])

  const muatStatus = useCallback(async () => {
    setMemuat(true)
    const hasil = await panggil()
    if (hasil.ok) setStatus(hasil.data as StatusMfa)
    else setPesan(String((hasil.data as { error?: string })?.error || 'Gagal memuat status 2FA.'))
    setMemuat(false)
  }, [panggil])

  useEffect(() => {
    void muatStatus()
  }, [muatStatus])

  async function mulaiPendaftaran() {
    setProses(true)
    setPesan('')
    setMulai(null)
    setQr('')
    setKode('')
    setCadanganTampil([])

    const hasil = await panggil({ aksi: 'mulai' })
    const data = hasil.data as Partial<DataMulai> & { error?: string }

    if (!hasil.ok || !data.rahasia || !data.uri) {
      setPesan(data.error || 'Gagal memulai pendaftaran 2FA.')
      setProses(false)
      return
    }

    setMulai({ rahasia: data.rahasia, cadangan: data.cadangan || [], uri: data.uri })
    setCadanganTampil(data.cadangan || [])

    try {
      setQr(await QRCode.toDataURL(data.uri, { width: 220, margin: 1 }))
    } catch {
      setQr('')
    }
    setProses(false)
  }

  async function kirimKode(aksi: 'aktifkan' | 'matikan' | 'cadangan_baru') {
    if (!kode.trim()) {
      setPesan('Masukkan kode 6 digit dari aplikasi authenticator (atau kode cadangan).')
      return
    }

    setProses(true)
    setPesan('')
    const hasil = await panggil({ aksi, kode: kode.trim() })
    const data = hasil.data as { error?: string; cadangan?: string[] }

    if (!hasil.ok) {
      setPesan(data.error || 'Kode tidak diterima. Coba lagi.')
      setProses(false)
      return
    }

    if (aksi === 'aktifkan') {
      setStatus((lama) => (lama ? { ...lama, aktif: true } : { tabelSiap: true, siap: true, aktif: true, cadanganSisa: cadanganTampil.length }))
      setMulai(null)
      setQr('')
      setPesan('2FA berhasil diaktifkan. Mulai sekarang login meminta kode 6 digit.')
    } else if (aksi === 'matikan') {
      setStatus((lama) => (lama ? { ...lama, aktif: false, cadanganSisa: 0 } : lama))
      setCadanganTampil([])
      setMulai(null)
      setPesan('2FA dimatikan. Akun kembali dilindungi password saja.')
    } else {
      setCadanganTampil(data.cadangan || [])
      setPesan('Kode cadangan baru dibuat. Simpan sekarang — tidak akan ditampilkan lagi.')
    }

    setKode('')
    setProses(false)
  }

  const mfaAktif = !!status?.aktif

  return (
    <div className="flex min-h-screen items-start justify-center bg-gray-100 p-4">
      <div className="w-full max-w-md overflow-hidden rounded-xl bg-white shadow-lg">
        <div className="bg-gray-800 p-6 text-center">
          <h2 className="text-2xl font-bold tracking-widest text-white">KEAMANAN AKUN</h2>
          <p className="mt-1 text-sm text-gray-300">Verifikasi 2 Langkah (2FA)</p>
        </div>

        <div className="space-y-4 p-6">
          {memuat ? (
            <SpinTombol teks="Memuat status 2FA..." />
          ) : !status ? (
            <p className="text-sm text-red-600">{pesan || 'Gagal memuat status 2FA.'}</p>
          ) : !status.tabelSiap ? (
            <p className="text-sm leading-relaxed text-red-600">
              Tabel 2FA belum ada di database. Minta Superadmin menjalankan file{' '}
              <code className="rounded bg-gray-100 px-1">supabase/mfa-totp.sql</code> di SQL Editor Supabase, lalu buka ulang halaman ini.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between rounded-lg border px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-gray-800">Status 2FA</p>
                  <p className="text-xs text-gray-500">
                    {mfaAktif
                      ? `Aktif — sisa kode cadangan: ${status.cadanganSisa}`
                      : 'Belum aktif — login hanya memakai password'}
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    status.aktif ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {status.aktif ? 'AKTIF' : 'OFF'}
                </span>
              </div>

              {!mulai && !mfaAktif && (
                <button
                  type="button"
                  onClick={() => void mulaiPendaftaran()}
                  disabled={proses}
                  className="w-full rounded bg-blue-600 py-2.5 font-bold tracking-wider text-white hover:bg-blue-700 disabled:bg-gray-400"
                >
                  {proses ? <SpinTombol teks="Menyiapkan..." /> : 'AKTIFKAN 2FA'}
                </button>
              )}

              {mulai && (
                <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
                  <p className="text-sm font-medium text-gray-900">1. Scan QR di aplikasi authenticator</p>
                  {qr ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={qr} alt="QR code 2FA" className="mx-auto rounded bg-white p-2" width={220} height={220} />
                  ) : null}
                  <p className="text-xs text-gray-600">
                    Tidak bisa scan? Ketik rahasia ini di aplikasi (akun Lintasair):
                  </p>
                  <code className="block select-all break-all rounded bg-white px-3 py-2 text-center text-sm font-bold tracking-widest text-gray-900">
                    {mulai.rahasia}
                  </code>

                  <p className="text-sm font-medium text-gray-900">2. Masukkan kode 6 digit yang muncul</p>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={kode}
                    onChange={(e) => setKode(e.target.value)}
                    className="w-full rounded border px-3 py-2 text-center text-lg tracking-widest text-gray-900 focus:border-blue-500 focus:ring-blue-500"
                    placeholder="123456"
                  />
                  <button
                    type="button"
                    onClick={() => void kirimKode('aktifkan')}
                    disabled={proses}
                    className="w-full rounded bg-blue-600 py-2.5 font-bold tracking-wider text-white hover:bg-blue-700 disabled:bg-gray-400"
                  >
                    {proses ? <SpinTombol teks="Memeriksa..." /> : 'VERIFIKASI & AKTIFKAN'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMulai(null)
                      setQr('')
                      setKode('')
                      setPesan('')
                    }}
                    disabled={proses}
                    className="w-full text-center text-xs text-gray-500 hover:text-gray-700 hover:underline"
                  >
                    Batal
                  </button>
                </div>
              )}

              {mfaAktif && (
                <div className="space-y-3 rounded-lg border p-4">
                  <p className="text-sm leading-snug text-gray-600">
                    Untuk mematikan 2FA atau membuat kode cadangan baru, masukkan kode 6 digit dari aplikasi authenticator (atau salah satu kode cadangan).
                  </p>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={kode}
                    onChange={(e) => setKode(e.target.value)}
                    className="w-full rounded border px-3 py-2 text-center text-lg tracking-widest text-gray-900 focus:border-blue-500 focus:ring-blue-500"
                    placeholder="123456"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void kirimKode('cadangan_baru')}
                      disabled={proses}
                      className="flex-1 rounded bg-gray-700 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:bg-gray-400"
                    >
                      Kode cadangan baru
                    </button>
                    <button
                      type="button"
                      onClick={() => void kirimKode('matikan')}
                      disabled={proses}
                      className="flex-1 rounded bg-red-600 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:bg-gray-400"
                    >
                      Matikan 2FA
                    </button>
                  </div>
                </div>
              )}

              {cadanganTampil.length > 0 && (
                <div className="rounded-lg border border-yellow-300 bg-yellow-50 p-4">
                  <p className="mb-2 text-sm font-semibold text-gray-900">
                    Kode cadangan (sekali pakai) — simpan di tempat aman:
                  </p>
                  <div className="grid grid-cols-2 gap-1">
                    {cadanganTampil.map((c) => (
                      <code key={c} className="select-all rounded bg-white px-2 py-1 text-center text-sm tracking-widest text-gray-900">
                        {c}
                      </code>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] leading-snug text-gray-600">
                    Pakai salah satu kode ini kalau HP/aplikasi authenticator hilang. Setiap kode hanya berlaku sekali dan tidak akan ditampilkan lagi.
                  </p>
                </div>
              )}

              {pesan && (
                <p
                  className={`break-words text-center text-sm ${
                    /berhasil|baru dibuat|dimatikan/i.test(pesan) ? 'text-green-600' : 'text-red-600'
                  }`}
                >
                  {pesan}
                </p>
              )}
            </>
          )}

          <div className="border-t border-gray-200 pt-4 text-center">
            <button
              type="button"
              onClick={() => router.back()}
              className="text-sm text-gray-500 hover:text-blue-600 hover:underline"
            >
              &larr; Kembali
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
