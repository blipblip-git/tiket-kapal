'use client'

// components/AkunPetugasSyahbandar.tsx
// Panel "Akun Petugas" di beranda /syahbandar — HANYA untuk akun Pimpinan
// Syahbandar daerah (profiles.dibuat_oleh = NULL).
//
// Pimpinan membuat akun petugas untuk daerahnya sendiri di sini; petugas itu
// login di tab Syahbandar (/login) memakai No. HP + password, lalu mencetak
// manifest seperti biasa. Semua pemeriksaan lokasi/role dilakukan di server
// (/api/syahbandar/petugas), bukan di komponen ini.
//
// Panel ini dipakai REAL maupun DEMO: fetch memakai sesi login halaman, dan
// server menyentuh database aplikasi yang sedang berjalan.

import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '@/lib/supabase'

type AkunPetugas = {
  id: string
  nama: string | null
  nomor_hp: string | null
  unit: string | null
  aktif: boolean | null
  created_at?: string | null
}

type Props = {
  lokasi: string
  unitDefault: string
  namaPimpinan: string
  onKembali: () => void
}

export default function AkunPetugasSyahbandar({ lokasi, unitDefault, namaPimpinan, onKembali }: Props) {
  const [daftar, setDaftar] = useState<AkunPetugas[]>([])
  const [memuat, setMemuat] = useState(true)
  const [error, setError] = useState('')
  const [butuhSql, setButuhSql] = useState(false)
  const [pesanSukses, setPesanSukses] = useState('')
  const [sedangSimpan, setSedangSimpan] = useState(false)
  const [sedangProses, setSedangProses] = useState('')

  const [nama, setNama] = useState('')
  const [nomorHp, setNomorHp] = useState('')
  const [unit, setUnit] = useState(unitDefault)
  const [password, setPassword] = useState('')

  // Form edit (inline) untuk satu petugas.
  const [editId, setEditId] = useState('')
  const [editNama, setEditNama] = useState('')
  const [editNomorHp, setEditNomorHp] = useState('')
  const [editUnit, setEditUnit] = useState('')
  const [editPassword, setEditPassword] = useState('')

  async function ambilToken(): Promise<string> {
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token || ''
  }

  async function muat() {
    setMemuat(true)
    const token = await ambilToken()
    if (!token) {
      setError('Sesi login tidak ditemukan. Silakan login ulang.')
      setMemuat(false)
      return
    }
    try {
      const res = await fetch('/api/syahbandar/petugas', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const hasil = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 503) setButuhSql(true)
        setError(hasil?.error || 'Gagal memuat daftar petugas.')
        setDaftar([])
      } else {
        setError('')
        setDaftar(Array.isArray(hasil?.akun) ? (hasil.akun as AkunPetugas[]) : [])
      }
    } catch (err) {
      setError('Gagal memuat daftar petugas: ' + (err instanceof Error ? err.message : 'koneksi bermasalah'))
    }
    setMemuat(false)
  }

  useEffect(() => {
    void muat()
    // Hanya sekali saat panel dibuka.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function buatPetugas(e: FormEvent) {
    e.preventDefault()
    setError('')
    setPesanSukses('')

    if (!nama.trim()) {
      setError('Nama petugas wajib diisi.')
      return
    }
    if (password.length < 8) {
      setError('Password minimal 8 karakter.')
      return
    }

    setSedangSimpan(true)
    const token = await ambilToken()
    if (!token) {
      setError('Sesi login tidak ditemukan. Silakan login ulang.')
      setSedangSimpan(false)
      return
    }

    try {
      const res = await fetch('/api/syahbandar/petugas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ nama, nomor_hp: nomorHp, unit, password })
      })
      const hasil = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 503) setButuhSql(true)
        setError(hasil?.error || 'Gagal membuat akun petugas.')
        setSedangSimpan(false)
        return
      }

      const akun = hasil?.akun || {}
      setPesanSukses(
        `Akun petugas ${akun.nama || nama} berhasil dibuat. Login di tab Syahbandar memakai No. HP ${akun.nomor_hp || nomorHp} dan password yang Anda isi.`
      )
      setNama('')
      setNomorHp('')
      setPassword('')
      setUnit(unitDefault)
      await muat()
    } catch (err) {
      setError('Gagal membuat akun petugas: ' + (err instanceof Error ? err.message : 'koneksi bermasalah'))
    }
    setSedangSimpan(false)
  }

  async function ubahPetugas(
    id: string,
    body: Record<string, unknown>,
    kunci: string
  ): Promise<boolean> {
    setError('')
    setPesanSukses('')
    setSedangProses(kunci)
    const token = await ambilToken()
    if (!token) {
      setError('Sesi login tidak ditemukan. Silakan login ulang.')
      setSedangProses('')
      return false
    }
    let sukses = false
    try {
      const res = await fetch(`/api/syahbandar/petugas/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      })
      const hasil = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 503) setButuhSql(true)
        setError(hasil?.error || 'Gagal mengubah akun petugas.')
      } else {
        sukses = true
        await muat()
      }
    } catch (err) {
      setError('Gagal mengubah akun petugas: ' + (err instanceof Error ? err.message : 'koneksi bermasalah'))
    }
    setSedangProses('')
    return sukses
  }

  function mulaiEdit(akun: AkunPetugas) {
    setError('')
    setPesanSukses('')
    if (editId === akun.id) {
      batalEdit()
      return
    }
    setEditId(akun.id)
    setEditNama(akun.nama || '')
    setEditNomorHp(akun.nomor_hp || '')
    setEditUnit(akun.unit || '')
    setEditPassword('')
  }

  function batalEdit() {
    setEditId('')
    setEditNama('')
    setEditNomorHp('')
    setEditUnit('')
    setEditPassword('')
  }

  async function simpanEdit(e: FormEvent, akun: AkunPetugas) {
    e.preventDefault()
    setError('')
    setPesanSukses('')

    if (!editNama.trim()) {
      setError('Nama petugas wajib diisi.')
      return
    }
    if (!editNomorHp.trim()) {
      setError('Nomor HP petugas wajib diisi dengan format 08xxxxxxxxxx (dipakai untuk login).')
      return
    }
    if (editPassword && editPassword.length < 8) {
      setError('Password minimal 8 karakter.')
      return
    }

    const body: Record<string, unknown> = {
      nama: editNama.trim(),
      nomor_hp: editNomorHp.trim(),
      unit: editUnit.trim()
    }
    if (editPassword) body.password = editPassword

    const ok = await ubahPetugas(akun.id, body, `edit-${akun.id}`)
    if (ok) {
      setPesanSukses(
        `Akun petugas ${editNama.trim()} berhasil diperbarui.` +
          (editPassword ? ' Password login juga sudah diganti.' : '')
      )
      batalEdit()
    }
  }

  async function hapusPetugas(akun: AkunPetugas) {
    if (!window.confirm(`Hapus akun petugas ${akun.nama || akun.nomor_hp || ''}? Akun tidak bisa dipakai login lagi.`)) return
    setError('')
    setPesanSukses('')
    setSedangProses(`hapus-${akun.id}`)
    const token = await ambilToken()
    if (!token) {
      setError('Sesi login tidak ditemukan. Silakan login ulang.')
      setSedangProses('')
      return
    }
    try {
      const res = await fetch(`/api/syahbandar/petugas/${akun.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      const hasil = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(hasil?.error || 'Gagal menghapus akun petugas.')
      } else {
        await muat()
      }
    } catch (err) {
      setError('Gagal menghapus akun petugas: ' + (err instanceof Error ? err.message : 'koneksi bermasalah'))
    }
    setSedangProses('')
  }

  function resetPassword(akun: AkunPetugas) {
    const baru = window.prompt(`Password baru untuk ${akun.nama || akun.nomor_hp || 'petugas'} (minimal 8 karakter):`)
    if (baru === null) return
    if (baru.length < 8) {
      setError('Password minimal 8 karakter.')
      return
    }
    void ubahPetugas(akun.id, { password: baru }, `sandi-${akun.id}`)
  }

  return (
    <div className="h-[100dvh] w-full bg-gray-50 flex flex-col overflow-hidden">
      <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4">
        <div className="max-w-md mx-auto flex justify-between items-start">
          <div>
            <h1 className="text-xl font-bold text-gray-900 leading-tight">Akun Petugas Syahbandar</h1>
            <p className="text-sm text-gray-600 mt-0.5">Daerah {lokasi} — pimpinan: {namaPimpinan}</p>
          </div>
          <button
            type="button"
            onClick={onKembali}
            className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1"
          >
            &larr; Beranda
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto w-full p-4">
        <div className="max-w-md mx-auto space-y-3 pb-6">
          {pesanSukses && (
            <p className="text-xs font-medium text-green-700 bg-green-50 border border-green-200 rounded-lg p-3">
              {pesanSukses}
            </p>
          )}
          {error && (
            <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              {error}
            </p>
          )}
          {butuhSql && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Jalankan file <strong>supabase/syahbandar-petugas.sql</strong> di SQL Editor Supabase (sekali
              saja) supaya fitur ini aktif.
            </p>
          )}

          <form onSubmit={buatPetugas} className="bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
            <h2 className="text-sm font-bold text-gray-900 mb-1">Tambah Petugas</h2>
            <p className="text-[11px] text-gray-500 mb-3">
              Petugas login di tab Syahbandar memakai No. HP + password, dan hanya bisa melihat manifest
              daerah {lokasi}.
            </p>

            <label htmlFor="nama-petugas" className="block text-xs font-bold text-gray-700 mb-1">
              Nama Petugas
            </label>
            <input
              id="nama-petugas"
              type="text"
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              placeholder="Nama lengkap petugas"
              className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-3 focus:ring-blue-500 focus:border-blue-500"
            />

            <label htmlFor="hp-petugas" className="block text-xs font-bold text-gray-700 mb-1">
              No. HP Petugas (untuk login)
            </label>
            <input
              id="hp-petugas"
              type="tel"
              inputMode="numeric"
              value={nomorHp}
              onChange={(e) => setNomorHp(e.target.value)}
              placeholder="08xxxxxxxxxx"
              className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-3 focus:ring-blue-500 focus:border-blue-500"
            />

            <label htmlFor="unit-petugas" className="block text-xs font-bold text-gray-700 mb-1">
              Instansi / Jabatan
            </label>
            <input
              id="unit-petugas"
              type="text"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder={`KSOP ${lokasi}`}
              className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-3 focus:ring-blue-500 focus:border-blue-500"
            />

            <label htmlFor="sandi-petugas" className="block text-xs font-bold text-gray-700 mb-1">
              Password (minimal 8 karakter)
            </label>
            <input
              id="sandi-petugas"
              type="text"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="minimal 8 karakter"
              className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-3 focus:ring-blue-500 focus:border-blue-500"
            />

            <button
              type="submit"
              disabled={sedangSimpan}
              className="w-full rounded-lg bg-blue-600 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:bg-gray-400"
            >
              {sedangSimpan ? 'Menyimpan…' : 'Buat Akun Petugas'}
            </button>
          </form>

          <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
            <h2 className="text-sm font-bold text-gray-900 mb-2">
              Petugas Terdaftar {memuat ? '' : `(${daftar.length})`}
            </h2>

            {memuat ? (
              <p className="text-xs text-gray-500">Memuat daftar petugas…</p>
            ) : daftar.length === 0 ? (
              <p className="text-xs text-gray-500">
                Belum ada petugas di daerah {lokasi}. Buat lewat formulir di atas.
              </p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {daftar.map((akun) => {
                  const aktif = akun.aktif !== false
                  return (
                    <li key={akun.id} className="py-2.5 first:pt-0 last:pb-0">
                      <div className="flex justify-between items-start gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-gray-900 truncate">{akun.nama || '-'}</p>
                          <p className="text-[11px] text-gray-600">{akun.nomor_hp || '-'}</p>
                          {akun.unit && <p className="text-[11px] text-gray-500">{akun.unit}</p>}
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${
                            aktif ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {aktif ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={sedangProses === `edit-${akun.id}`}
                          onClick={() => mulaiEdit(akun)}
                          className="text-[11px] font-bold px-2 py-1 rounded border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 disabled:opacity-50"
                        >
                          {editId === akun.id ? 'Tutup' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          disabled={sedangProses === `aktif-${akun.id}`}
                          onClick={() =>
                            void ubahPetugas(akun.id, { aktif: !aktif }, `aktif-${akun.id}`)
                          }
                          className="text-[11px] font-bold px-2 py-1 rounded border border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                        >
                          {aktif ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        <button
                          type="button"
                          disabled={sedangProses === `sandi-${akun.id}`}
                          onClick={() => resetPassword(akun)}
                          className="text-[11px] font-bold px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                        >
                          Reset Password
                        </button>
                        <button
                          type="button"
                          disabled={sedangProses === `hapus-${akun.id}`}
                          onClick={() => void hapusPetugas(akun)}
                          className="text-[11px] font-bold px-2 py-1 rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          Hapus
                        </button>
                      </div>

                      {editId === akun.id && (
                        <form
                          onSubmit={(e) => void simpanEdit(e, akun)}
                          className="mt-2 rounded-md border border-amber-200 bg-amber-50/40 p-3"
                        >
                          <p className="text-[11px] font-bold text-gray-800 mb-2">Edit Akun Petugas</p>

                          <label
                            htmlFor={`edit-nama-${akun.id}`}
                            className="block text-xs font-bold text-gray-700 mb-1"
                          >
                            Nama Petugas
                          </label>
                          <input
                            id={`edit-nama-${akun.id}`}
                            type="text"
                            value={editNama}
                            onChange={(e) => setEditNama(e.target.value)}
                            placeholder="Nama lengkap petugas"
                            className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-2 focus:ring-blue-500 focus:border-blue-500"
                          />

                          <label
                            htmlFor={`edit-hp-${akun.id}`}
                            className="block text-xs font-bold text-gray-700 mb-1"
                          >
                            No. HP Petugas (untuk login)
                          </label>
                          <input
                            id={`edit-hp-${akun.id}`}
                            type="tel"
                            inputMode="numeric"
                            value={editNomorHp}
                            onChange={(e) => setEditNomorHp(e.target.value)}
                            placeholder="08xxxxxxxxxx"
                            className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-2 focus:ring-blue-500 focus:border-blue-500"
                          />

                          <label
                            htmlFor={`edit-unit-${akun.id}`}
                            className="block text-xs font-bold text-gray-700 mb-1"
                          >
                            Instansi / Jabatan
                          </label>
                          <input
                            id={`edit-unit-${akun.id}`}
                            type="text"
                            value={editUnit}
                            onChange={(e) => setEditUnit(e.target.value)}
                            placeholder={`KSOP ${lokasi}`}
                            className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-2 focus:ring-blue-500 focus:border-blue-500"
                          />

                          <label
                            htmlFor={`edit-sandi-${akun.id}`}
                            className="block text-xs font-bold text-gray-700 mb-1"
                          >
                            Password Baru (opsional, minimal 8 karakter)
                          </label>
                          <input
                            id={`edit-sandi-${akun.id}`}
                            type="text"
                            value={editPassword}
                            onChange={(e) => setEditPassword(e.target.value)}
                            placeholder="Kosongkan bila password tidak diganti"
                            className="w-full border rounded-md px-3 py-2 text-sm text-gray-900 shadow-sm mb-2 focus:ring-blue-500 focus:border-blue-500"
                          />

                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={sedangProses === `edit-${akun.id}`}
                              className="flex-1 rounded-md bg-blue-600 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:bg-gray-400"
                            >
                              {sedangProses === `edit-${akun.id}` ? 'Menyimpan…' : 'Simpan Perubahan'}
                            </button>
                            <button
                              type="button"
                              onClick={batalEdit}
                              className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-100"
                            >
                              Batal
                            </button>
                          </div>
                        </form>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
