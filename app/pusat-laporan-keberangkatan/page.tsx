'use client'

// app/pusat-laporan-keberangkatan/page.tsx
// Pusat Laporan Petugas Terminal Keberangkatan.
//
// Isi menu:
//   1. Laporan Penjualan -> /laporan-penjualan-keberangkatan (rekapan uang).
//   2. Laporan Manifest  -> panel manifest bersama.
//
// PENTING: manifest petugas memakai komponen <ManifestKeberangkatan /> supaya
// hasilnya SAMA PERSIS dengan manifest Admin Utama dan Syahbandar untuk
// keberangkatan yang sama. Sebelumnya halaman ini punya format sendiri
// (NO | NAMA / KURSI | SCAN) sehingga cetakan petugas berbeda dari yang
// diterima Syahbandar.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { idOperator } from '@/lib/tenant'
import MemuatPenuh from '@/components/MemuatPenuh'
import ManifestKeberangkatan from '@/components/ManifestKeberangkatan'

export default function PusatLaporanPage() {
  const router = useRouter()

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'menu' | 'manifest'>('menu')

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) {
        const adminProfile = await getProfile()
        if (adminProfile && adminProfile.role === 'admin_utama') currentProfile = adminProfile
      }
      if (!currentProfile) { router.push('/login'); return }
      if (currentProfile.role !== 'terminal_keberangkatan' && currentProfile.role !== 'admin_utama') {
        setError('Akses Ditolak: Anda tidak memiliki wewenang untuk melihat Laporan ini.')
        setLoading(false); return
      }
      setProfile(currentProfile)
      setLoading(false)
    }
    init()
  }, [router])

  if (loading) return <MemuatPenuh />
  if (error) return (
    <div className="h-[100dvh] bg-gray-100 flex justify-center items-center p-6">
      <div className="bg-white p-8 rounded-xl shadow-lg max-w-md text-center">
        <h2 className="text-xl font-bold text-red-600 mb-4">Akses Ditolak</h2>
        <p className="text-gray-700 mb-6">{error}</p>
        <button onClick={() => router.push('/dashboard/keberangkatan')} className="bg-blue-600 text-white px-4 py-2 rounded-lg font-bold">Kembali</button>
      </div>
    </div>
  )
  if (!profile) return null

  if (mode === 'manifest') {
    return (
      <ManifestKeberangkatan
        lokasi={profile.lokasi || ''}
        operatorId={idOperator(profile)}
        judul="Laporan Manifest"
        subjudul={`Petugas ${profile.lokasi || '-'} - ${profile.nama}`}
        onKembali={() => setMode('menu')}
      />
    )
  }

  return (
    <div className="h-[100dvh] w-full bg-gray-50 flex flex-col overflow-hidden">
      <div className="max-w-md w-full mx-auto p-4 flex-1 flex flex-col">
        <div className="bg-white p-4 rounded-xl shadow-md border border-gray-100 mb-4 flex-shrink-0">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-lg md:text-xl font-bold text-gray-900 leading-tight">Pusat Laporan Petugas</h1>
              <p className="text-sm text-gray-600 mt-1 font-medium">{profile.lokasi} - {profile.nama}</p>
            </div>
            <button
              onClick={() => router.push('/dashboard/keberangkatan')}
              className="text-xs bg-gray-50 text-blue-600 px-3 py-1.5 rounded hover:underline border border-gray-200 font-bold shadow-sm"
            >
              &larr; Kembali
            </button>
          </div>
        </div>

        <div className="flex-1 flex flex-col gap-3 justify-center pb-4">
          <button
            onClick={() => router.push('/laporan-penjualan-keberangkatan')}
            className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
          >
            <div className="text-3xl bg-blue-50 w-14 h-14 flex items-center justify-center rounded-lg">💰</div>
            <div>
              <h2 className="text-base font-bold text-gray-900">Laporan Penjualan</h2>
              <p className="text-xs text-gray-500 mt-0.5">Rekap uang tunai &amp; QRIS yang Anda jual.</p>
            </div>
          </button>

          <button
            onClick={() => setMode('manifest')}
            className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
          >
            <div className="text-3xl bg-orange-50 w-14 h-14 flex items-center justify-center rounded-lg">📋</div>
            <div>
              <h2 className="text-base font-bold text-gray-900">Laporan Manifest</h2>
              <p className="text-xs text-gray-500 mt-0.5">Cetak daftar penumpang untuk Syahbandar.</p>
            </div>
          </button>

          {/* Arsip PDF manifest bertanda tangan Syahbandar (Approval Manifest). */}
          <button
            onClick={() => router.push('/approval-manifest')}
            className="bg-white p-4 rounded-xl shadow-sm hover:shadow-md transition border border-gray-200 text-left flex items-center gap-4"
          >
            <div className="text-3xl bg-emerald-50 w-14 h-14 flex items-center justify-center rounded-lg">🗂️</div>
            <div>
              <h2 className="text-base font-bold text-gray-900">Approval Manifest</h2>
              <p className="text-xs text-gray-500 mt-0.5">Unduh PDF manifest yang sudah ditandatangani Syahbandar.</p>
            </div>
          </button>
        </div>
      </div>
    </div>
  )
}
