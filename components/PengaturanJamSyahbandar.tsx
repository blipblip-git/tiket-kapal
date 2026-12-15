'use client'

// components/PengaturanJamSyahbandar.tsx
// Kartu "Setting Jam Kerja Syahbandar" (khusus Superadmin).
//
// Jam kerja syahbandar adalah setelan PLATFORM (baris pengaturan_sistem dengan
// operator_id NULL), berlaku untuk semua akun syahbandar di semua daerah.
// Karena itu pengaturannya hanya ada di Data Penyewa (REAL) dan Data Penyewa
// Demo, bukan di /pengaturan milik penyewa.
//
// mode 'real' → API /api/superadmin/syahbandar/jam-kerja (database REAL)
// mode 'demo' → API /api/superadmin/demo/syahbandar/jam-kerja (database DEMO)

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile } from '@/lib/supabase'
import Jam24 from '@/components/Jam24'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import { JAM_MULAI_DEFAULT, JAM_SELESAI_DEFAULT, rentangJamKerja } from '@/lib/jamKerja'

type Props = {
  mode: 'real' | 'demo'
  /** Halaman tujuan tombol ← Kembali. */
  kembaliKe: string
}

type Pengaturan = {
  jam_mulai_kerja: string
  jam_selesai_kerja: string
  auto_logout_aktif: boolean
  updated_at: string | null
  updated_by: string | null
  tersimpan: boolean
}

export default function PengaturanJamSyahbandar({ mode, kembaliKe }: Props) {
  const router = useRouter()
  const url = mode === 'demo'
    ? '/api/superadmin/demo/syahbandar/jam-kerja'
    : '/api/superadmin/syahbandar/jam-kerja'

  const [loading, setLoading] = useState(true)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [jamMulai, setJamMulai] = useState(JAM_MULAI_DEFAULT)
  const [jamSelesai, setJamSelesai] = useState(JAM_SELESAI_DEFAULT)
  const [autoLogoutAktif, setAutoLogoutAktif] = useState(true)
  const [info, setInfo] = useState<Pengaturan | null>(null)
  const [pesan, setPesan] = useState<{ tipe: 'ok' | 'err'; teks: string } | null>(null)

  useEffect(() => {
    async function init() {
      // getProfile({ utamakanAuth: true }) juga menemukan profil lewat
      // profiles.auth_user_id, jadi akun Superadmin lama tetap terbaca.
      const profil = await getProfile({ utamakanAuth: true })
      if (!profil || (profil.role || '').trim().toLowerCase() !== 'superadmin') {
        router.push('/superadmin')
        return
      }

      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        router.push('/superadmin')
        return
      }

      setToken(session.access_token)

      try {
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store'
        })
        const hasil = await res.json()
        if (!res.ok) throw new Error(hasil.error || 'Gagal memuat jam kerja syahbandar.')

        const p = hasil.pengaturan as Pengaturan
        setJamMulai(p.jam_mulai_kerja || JAM_MULAI_DEFAULT)
        setJamSelesai(p.jam_selesai_kerja || JAM_SELESAI_DEFAULT)
        setAutoLogoutAktif(p.auto_logout_aktif !== false)
        setInfo(p)
      } catch (err: unknown) {
        setPesan({
          tipe: 'err',
          teks: err instanceof Error ? err.message : 'Gagal memuat jam kerja syahbandar.'
        })
      } finally {
        setLoading(false)
      }
    }
    init()
  }, [router, url])

  async function handleSimpan(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return

    if (!jamMulai || !jamSelesai) {
      setPesan({ tipe: 'err', teks: 'Jam mulai dan jam selesai wajib diisi.' })
      return
    }
    if (jamMulai === jamSelesai) {
      setPesan({ tipe: 'err', teks: 'Jam mulai dan jam selesai tidak boleh sama.' })
      return
    }

    setSaving(true)
    setPesan(null)

    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          jam_mulai_kerja: jamMulai,
          jam_selesai_kerja: jamSelesai,
          auto_logout_aktif: autoLogoutAktif
        })
      })
      const hasil = await res.json()
      if (!res.ok) throw new Error(hasil.error || 'Gagal menyimpan jam kerja syahbandar.')

      const p = hasil.pengaturan as Pengaturan
      setInfo(p)
      setJamMulai(p.jam_mulai_kerja)
      setJamSelesai(p.jam_selesai_kerja)
      setAutoLogoutAktif(p.auto_logout_aktif !== false)
      setPesan({ tipe: 'ok', teks: hasil.message || 'Jam kerja syahbandar berhasil disimpan.' })
    } catch (err: unknown) {
      setPesan({
        tipe: 'err',
        teks: err instanceof Error ? err.message : 'Gagal menyimpan jam kerja syahbandar.'
      })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <MemuatPenuh gelap teks="Memuat jam kerja syahbandar..." />
  }

  const waktuUpdate = info?.updated_at
    ? new Date(info.updated_at).toLocaleString('id-ID', { timeZone: 'Asia/Makassar' }) + ' WITA'
    : ''

  return (
    <div className="min-h-screen bg-gray-900 p-6 text-white">
      <div className="max-w-2xl mx-auto">

        <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">
              Setting Jam Kerja Syahbandar
              {mode === 'demo' && (
                <span className="ml-2 align-middle text-xs bg-amber-900/60 text-amber-200 border border-amber-700 px-2 py-1 rounded-full">
                  DEMO
                </span>
              )}
            </h1>
            <p className="text-sm text-gray-400">
              Setelan platform untuk semua akun syahbandar ({mode === 'demo' ? 'database demo' : 'database real'}). Hanya Superadmin yang bisa mengubah.
            </p>
          </div>
          <button
            onClick={() => router.push(kembaliKe)}
            className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium"
          >
            &larr; Kembali
          </button>
        </div>

        {pesan && (
          <div className={`mb-4 px-4 py-3 rounded-lg text-sm ${pesan.tipe === 'ok' ? 'bg-green-900/50 text-green-300 border border-green-800' : 'bg-red-900/50 text-red-300 border border-red-800'}`}>
            {pesan.teks}
          </div>
        )}

        <form onSubmit={handleSimpan} className="bg-gray-800 border border-gray-700 rounded-xl p-6 space-y-6">

          <div>
            <h3 className="text-base font-bold text-white mb-3 border-b border-gray-700 pb-2">Jam Kerja Syahbandar</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <span className="block text-xs font-bold text-gray-300 mb-1">Jam Mulai Kerja</span>
                <Jam24 value={jamMulai} onChange={setJamMulai} ariaLabel="Jam mulai kerja syahbandar" />
              </div>
              <div>
                <span className="block text-xs font-bold text-gray-300 mb-1">Jam Selesai Kerja</span>
                <Jam24 value={jamSelesai} onChange={setJamSelesai} ariaLabel="Jam selesai kerja syahbandar" />
              </div>
            </div>
            <p className="text-xs text-gray-400 mt-2">
              Berlaku sekarang: <span className="font-bold text-white">{rentangJamKerja(jamMulai, jamSelesai)}</span>.
              Di luar jam ini akun syahbandar ditolak login dan sesi yang sedang berjalan otomatis logout.
            </p>
          </div>

          <div>
            <h3 className="text-base font-bold text-white mb-3 border-b border-gray-700 pb-2">Fitur Auto-Logout</h3>
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                name="auto-logout-syahbandar"
                type="checkbox"
                checked={autoLogoutAktif}
                onChange={(e) => setAutoLogoutAktif(e.target.checked)}
                className="mt-0.5 w-5 h-5 text-blue-600 rounded"
              />
              <span className="text-sm text-gray-200 font-medium">
                Aktifkan pembatasan jam kerja &amp; auto-logout untuk semua akun syahbandar
              </span>
            </label>
            <p className="text-xs text-gray-400 mt-2 ml-8">
              Kalau dimatikan, syahbandar bisa login kapan saja (tidak disarankan karena manifest memuat data pribadi penumpang).
            </p>
          </div>

          <p className="text-xs text-gray-500">
            {info?.tersimpan
              ? `Terakhir diubah${info.updated_by ? ' oleh ' + info.updated_by : ''}${waktuUpdate ? ' · ' + waktuUpdate : ''}.`
              : 'Belum ada setelan platform tersimpan — nilai yang tampil adalah bawaan (06:00-17:00).'}
          </p>

          <div className="border-t border-gray-700 pt-4 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700 disabled:bg-gray-600 font-medium text-sm"
            >
              {saving ? <SpinTombol teks="Menyimpan..." /> : 'Simpan Pengaturan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
