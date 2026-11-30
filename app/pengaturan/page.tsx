// app/pengaturan/page.tsx
'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import Jam24 from '@/components/Jam24'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'

export default function PengaturanPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [pesan, setPesan] = useState<{ tipe: 'ok' | 'err'; teks: string } | null>(null)

  const [jamMulai, setJamMulai] = useState('06:00')
  const [jamSelesai, setJamSelesai] = useState('17:00')
  const [autoLogoutAktif, setAutoLogoutAktif] = useState(true)
  const [settingId, setSettingId] = useState<string | null>(null)

  useEffect(() => {
    async function init() {
      // 1. Cek Sesi (Auth + LocalStorage)
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }
      if (!p || p.role !== 'admin_utama') {
        router.push('/login')
        return
      }
      setProfile(p)

      // 2. Ambil Pengaturan Milik Operator Ini Saja
      const { data: setting, error: errSetting } = await supabase
        .from('pengaturan_sistem')
        .select('*')
        .eq('operator_id', p.id) // <-- DINDING PEMISAH
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (errSetting) {
        // Biasanya karena tabel belum di-GRANT / RLS masih aktif.
        setPesan({
          tipe: 'err',
          teks: 'Gagal memuat pengaturan: ' + errSetting.message + ' (jalankan supabase/fix-pengaturan-audit.sql di Supabase)',
        })
      }

      if (setting) {
        setSettingId(setting.id)
        setJamMulai((setting.jam_mulai_kerja || '06:00').slice(0, 5))
        setJamSelesai((setting.jam_selesai_kerja || '17:00').slice(0, 5))
        setAutoLogoutAktif(setting.auto_logout_aktif !== false)
      }
      setLoading(false)
    }
    init()
  }, [router])

  async function handleSimpan(e: React.FormEvent) {
    e.preventDefault()
    if (!profile) return
    setSaving(true)
    setPesan(null)

    const payload = {
      jam_mulai_kerja: jamMulai,
      jam_selesai_kerja: jamSelesai,
      auto_logout_aktif: autoLogoutAktif,
      updated_at: new Date().toISOString(),
      updated_by: profile.email,
      operator_id: profile.id, // <-- DINDING PEMISAH
    }

    if (settingId) {
      // Update kalau udah ada
      const { error } = await supabase
        .from('pengaturan_sistem')
        .update(payload)
        .eq('id', settingId)
        .eq('operator_id', profile.id)

      if (error) {
        setPesan({ tipe: 'err', teks: 'Gagal menyimpan: ' + error.message })
        setSaving(false)
        return
      }
    } else {
      // Insert kalau belum ada
      const { data, error } = await supabase
        .from('pengaturan_sistem')
        .insert(payload)
        .select()
        .single()

      if (error) {
        setPesan({ tipe: 'err', teks: 'Gagal menyimpan: ' + error.message })
        setSaving(false)
        return
      }
      if (data) setSettingId(data.id)
    }

    setSaving(false)
    setPesan({ tipe: 'ok', teks: 'Pengaturan berhasil disimpan.' })
  }

  if (loading) return <MemuatPenuh teks="Memuat pengaturan..." />

  return (
    <div className="min-h-screen bg-gray-100 p-6">
      <div className="max-w-2xl mx-auto">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Pengaturan Sistem</h1>
            <p className="text-sm text-gray-700">Atur jam kerja dan auto-logout petugas</p>
          </div>
          <button onClick={() => router.push('/dashboard')} className="text-sm text-blue-600 hover:underline">
            ← Kembali ke Dashboard
          </button>
        </div>

        {pesan && (
          <div className={`mb-4 px-4 py-3 rounded-lg text-sm ${pesan.tipe === 'ok' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
            {pesan.teks}
          </div>
        )}

        <div className="bg-white rounded-lg shadow p-6">
          <form onSubmit={handleSimpan}>
            
            <div className="mb-6">
              <h3 className="text-lg font-bold text-gray-900 mb-3 border-b pb-2">Jam Kerja Petugas</h3>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Jam Mulai Kerja</label>
                  <Jam24 value={jamMulai} onChange={setJamMulai} ariaLabel="Jam mulai kerja" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Jam Selesai Kerja</label>
                  <Jam24 value={jamSelesai} onChange={setJamSelesai} ariaLabel="Jam selesai kerja" />
                </div>
              </div>
              <p className="text-xs text-gray-500 mt-2">Di luar jam mulai-selesai, petugas/agen/kolektor tidak bisa login dan sesi yang masih berjalan otomatis logout. Hanya Admin Utama yang dapat mengubah jam ini.</p>
            </div>

            <div className="mb-6">
              <h3 className="text-lg font-bold text-gray-900 mb-3 border-b pb-2">Fitur Auto-Logout</h3>
              <label className="flex items-center gap-3 cursor-pointer">
                <input type="checkbox" checked={autoLogoutAktif} onChange={(e) => setAutoLogoutAktif(e.target.checked)} className="w-5 h-5 text-blue-600 rounded" />
                <span className="text-sm text-gray-800 font-medium">Aktifkan pembatasan jam operasional &amp; auto-logout untuk semua petugas lapangan</span>
              </label>
              <p className="text-xs text-gray-500 mt-2 ml-8">Kalau dimatikan, petugas bisa login di luar jam kerja. Admin Utama tidak akan terkena auto-logout.</p>
            </div>

            <div className="border-t pt-4 flex justify-end">
              <button type="submit" disabled={saving} className="bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700 disabled:bg-gray-400 font-medium">
                {saving ? <SpinTombol teks="Menyimpan..." /> : 'Simpan Pengaturan'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}