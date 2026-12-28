// app/pengaturan/page.tsx
'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import Jam24 from '@/components/Jam24'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import {
  BUKA_SEBELUM_MENIT_BAWAAN,
  MENIT_MAKSIMAL,
  TUTUP_SESUDAH_MENIT_BAWAAN,
  TUTUP_SESUDAH_MENIT_MAKS,
  lupakanBatasBoarding,
  normalisasiBatas,
} from '@/lib/boarding'
import {
  BATAS_JUAL_OFFLINE_BAWAAN,
  BATAS_JUAL_OFFLINE_MAKS,
  BATAS_JUAL_OFFLINE_MIN,
  PILIHAN_BATAS_JUAL_OFFLINE,
  lupakanBatasJualOffline,
  rapikanBatasJualOffline,
  tanggalPanjangMaksJualOffline,
} from '@/lib/batasJualOfflineDb'

/**
 * Pesan simpan yang bisa ditindaklanjuti. Kolom jendela scan adalah kolom BARU
 * (supabase/boarding-toleransi.sql); kalau SQL-nya belum dijalankan di database
 * yang sedang dipakai, jangan tampilkan error mentah "column ... does not exist".
 */
function pesanGagalSimpan(pesanAsli: string): string {
  if (/column .*(boarding_buka_menit|boarding_tutup_menit).* does not exist/i.test(pesanAsli)) {
    return 'Kolom jendela scan boarding belum ada di database ini. Jalankan SQL supabase/boarding-toleransi.sql di Supabase SQL Editor, lalu simpan lagi.'
  }
  return 'Gagal menyimpan: ' + pesanAsli
}

/**
 * Sama seperti di atas, tetapi untuk kolom batas penjualan tiket offline
 * (supabase/batas-jual-offline.sql).
 */
function pesanGagalSimpanBatas(pesanAsli: string): string {
  if (/column .*batas_jual_offline_hari.* does not exist/i.test(pesanAsli)) {
    return 'Kolom batas penjualan tiket offline belum ada di database ini. Jalankan SQL supabase/batas-jual-offline.sql di Supabase SQL Editor, lalu simpan lagi.'
  }
  return 'Gagal menyimpan batas penjualan: ' + pesanAsli
}

export default function PengaturanPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [pesan, setPesan] = useState<{ tipe: 'ok' | 'err'; teks: string } | null>(null)

  const [jamMulai, setJamMulai] = useState('06:00')
  const [jamSelesai, setJamSelesai] = useState('17:00')
  const [autoLogoutAktif, setAutoLogoutAktif] = useState(true)
  // Jendela waktu scan boarding di /scan (bukan jam kerja petugas).
  const [boardingBuka, setBoardingBuka] = useState(String(BUKA_SEBELUM_MENIT_BAWAAN))
  const [boardingTutup, setBoardingTutup] = useState(String(TUTUP_SESUDAH_MENIT_BAWAAN))
  // Batas penjualan tiket OFFLINE (hari ke depan) — 10/15/30/... hingga 1 tahun.
  const [batasJual, setBatasJual] = useState(String(BATAS_JUAL_OFFLINE_BAWAAN))
  const [savingBatas, setSavingBatas] = useState(false)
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
        const batas = normalisasiBatas(setting.boarding_buka_menit, setting.boarding_tutup_menit)
        setBoardingBuka(String(batas.bukaSebelumMenit))
        setBoardingTutup(String(batas.tutupSesudahMenit))
        setBatasJual(
          String(rapikanBatasJualOffline((setting as any).batas_jual_offline_hari ?? BATAS_JUAL_OFFLINE_BAWAAN))
        )
      }
      setLoading(false)
    }
    init()
  }, [router])

  async function handleSimpan(e: React.FormEvent) {
    e.preventDefault()
    if (!profile) return
    const profil = profile
    setSaving(true)
    setPesan(null)

    const batas = normalisasiBatas(boardingBuka, boardingTutup)

    const payloadDasar = {
      jam_mulai_kerja: jamMulai,
      jam_selesai_kerja: jamSelesai,
      auto_logout_aktif: autoLogoutAktif,
      updated_at: new Date().toISOString(),
      updated_by: profil.email,
      operator_id: profil.id, // <-- DINDING PEMISAH
    }

    // Dua kolom jendela scan boarding adalah kolom BARU
    // (supabase/boarding-toleransi.sql). Kalau database yang sedang dipakai
    // belum menjalankannya, menyimpan jam kerja tidak boleh ikut gagal — jadi
    // percobaan pertama memakai dua kolom itu, percobaan kedua tanpa kolom itu.
    const payload = {
      ...payloadDasar,
      boarding_buka_menit: batas.bukaSebelumMenit,
      boarding_tutup_menit: batas.tutupSesudahMenit,
    }

    async function kirim(isi: typeof payloadDasar | typeof payload) {
      if (settingId) {
        const { error } = await supabase
          .from('pengaturan_sistem')
          .update(isi)
          .eq('id', settingId)
          .eq('operator_id', profil.id)
        return { error }
      }

      const { data, error } = await supabase
        .from('pengaturan_sistem')
        .insert(isi)
        .select()
        .single()

      if (data) setSettingId(data.id)
      return { error }
    }

    let { error } = await kirim(payload)
    let boardingTersimpan = true

    if (
      error &&
      /column .*(boarding_buka_menit|boarding_tutup_menit).* does not exist/i.test(error.message)
    ) {
      boardingTersimpan = false
      ;({ error } = await kirim(payloadDasar))
    }

    if (error) {
      setPesan({ tipe: 'err', teks: pesanGagalSimpan(error.message) })
      setSaving(false)
      return
    }

    setSaving(false)
    // Halaman /scan memakai cache batas; buang supaya nilai baru langsung dipakai.
    lupakanBatasBoarding()

    if (boardingTersimpan) {
      setPesan({ tipe: 'ok', teks: 'Pengaturan berhasil disimpan.' })
    } else {
      setPesan({
        tipe: 'err',
        teks:
          'Jam kerja & auto-logout tersimpan, TAPI jendela scan boarding belum bisa disimpan karena kolomnya belum ada di database ini. Jalankan SQL supabase/boarding-toleransi.sql di Supabase SQL Editor, lalu simpan lagi.',
      })
    }
  }

  /**
   * Simpan batas penjualan tiket OFFLINE saja (kolom `batas_jual_offline_hari`).
   * Dipisah dari form jam kerja supaya jam kerja tidak ikut gagal kalau SQL
   * batas penjualan belum dijalankan di database ini.
   */
  async function handleSimpanBatas(e: React.FormEvent) {
    e.preventDefault()
    if (!profile) return
    const profil = profile
    setSavingBatas(true)
    setPesan(null)

    const hari = rapikanBatasJualOffline(batasJual)

    const isi = {
      batas_jual_offline_hari: hari,
      updated_at: new Date().toISOString(),
      updated_by: profil.email,
      operator_id: profil.id, // <-- DINDING PEMISAH
    }

    let error: { message: string } | null = null
    if (settingId) {
      ;({ error } = await supabase
        .from('pengaturan_sistem')
        .update(isi)
        .eq('id', settingId)
        .eq('operator_id', profil.id))
    } else {
      const { data, error: errInsert } = await supabase
        .from('pengaturan_sistem')
        .insert(isi)
        .select()
        .single()
      error = errInsert
      if (data) setSettingId(data.id)
    }

    setSavingBatas(false)

    if (error) {
      setPesan({ tipe: 'err', teks: pesanGagalSimpanBatas(error.message) })
      return
    }

    setBatasJual(String(hari))
    // Layar penjualan memakai cache batas; buang supaya nilai baru langsung dipakai.
    lupakanBatasJualOffline()
    setPesan({
      tipe: 'ok',
      teks: `Batas penjualan tiket offline disimpan: maksimal ${hari} hari kedepan (sampai ${tanggalPanjangMaksJualOffline(hari)}).`,
    })
  }

  if (loading) return <MemuatPenuh teks="Memuat pengaturan..." />

  const batasHariTampil = rapikanBatasJualOffline(batasJual)
  const tanggalMaksTampil = tanggalPanjangMaksJualOffline(batasHariTampil)

  return (
    <div className="min-h-screen bg-gray-100 p-6">
      <div className="max-w-2xl mx-auto">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Pengaturan Sistem</h1>
            <p className="text-sm text-gray-700">Atur jam kerja, auto-logout petugas, jendela waktu scan boarding, dan batas penjualan tiket offline</p>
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
                  <span className="block text-sm font-medium text-gray-700 mb-1">Jam Mulai Kerja</span>
                  <Jam24 value={jamMulai} onChange={setJamMulai} ariaLabel="Jam mulai kerja" />
                </div>
                <div>
                  <span className="block text-sm font-medium text-gray-700 mb-1">Jam Selesai Kerja</span>
                  <Jam24 value={jamSelesai} onChange={setJamSelesai} ariaLabel="Jam selesai kerja" />
                </div>
              </div>
              <p className="text-xs text-gray-500 mt-2">Di luar jam mulai-selesai, petugas/agen/kolektor tidak bisa login dan sesi yang masih berjalan otomatis logout. Hanya Admin Utama yang dapat mengubah jam ini. Jam kerja akun Syahbandar TIDAK memakai setelan ini — diatur Superadmin di Data Penyewa → Daftar Syahbandar → Setting Jam Kerja Syahbandar.</p>
            </div>

            <div className="mb-6">
              <h3 className="text-lg font-bold text-gray-900 mb-3 border-b pb-2">Fitur Auto-Logout</h3>
              <label className="flex items-center gap-3 cursor-pointer">
                <input name="auto-logout" type="checkbox" checked={autoLogoutAktif} onChange={(e) => setAutoLogoutAktif(e.target.checked)} className="w-5 h-5 text-blue-600 rounded" />
                <span className="text-sm text-gray-800 font-medium">Aktifkan pembatasan jam operasional &amp; auto-logout untuk semua petugas lapangan</span>
              </label>
              <p className="text-xs text-gray-500 mt-2 ml-8">Kalau dimatikan, petugas bisa login di luar jam kerja. Admin Utama tidak akan terkena auto-logout.</p>
            </div>

            <div className="mb-6">
              <h3 className="text-lg font-bold text-gray-900 mb-3 border-b pb-2">Jendela Waktu Scan Boarding</h3>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="boarding-buka" className="block text-sm font-medium text-gray-700 mb-1">Dibuka sebelum berangkat (menit)</label>
                  <input id="boarding-buka"
                    type="number"
                    min={0}
                    max={MENIT_MAKSIMAL}
                    step={1}
                    inputMode="numeric"
                    value={boardingBuka}
                    onChange={(e) => setBoardingBuka(e.target.value)}
                    className="w-full border border-gray-300 rounded px-3 py-2 text-sm text-gray-900"
                  />
                </div>
                <div>
                  <label htmlFor="boarding-tutup" className="block text-sm font-medium text-gray-700 mb-1">Masih diterima sesudah berangkat (menit)</label>
                  <input id="boarding-tutup"
                    type="number"
                    min={0}
                    max={TUTUP_SESUDAH_MENIT_MAKS}
                    step={1}
                    inputMode="numeric"
                    value={boardingTutup}
                    onChange={(e) => setBoardingTutup(e.target.value)}
                    className="w-full border border-gray-300 rounded px-3 py-2 text-sm text-gray-900"
                  />
                </div>
              </div>
              <p className="text-xs text-gray-500 mt-2">
                Petugas hanya bisa scan tiket dalam rentang ini. Bawaan 30 menit sebelum berangkat s/d 5 menit sesudah jam berangkat.
                Toleransi sesudah berangkat <strong>maksimal {TUTUP_SESUDAH_MENIT_MAKS} menit</strong> — angka lebih besar otomatis dipotong ke {TUTUP_SESUDAH_MENIT_MAKS}.
              </p>
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 mt-2">
                Tiket yang baru discan lebih dari {TUTUP_SESUDAH_MENIT_MAKS} menit sesudah jam berangkat akan <strong>ditolak</strong> oleh /scan dan boarding-nya tidak tercatat di laporan manifest. Itu memang aturannya, bukan kerusakan alat.
              </p>
            </div>

            <div className="border-t pt-4 flex justify-end">
              <button type="submit" disabled={saving} className="bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700 disabled:bg-gray-400 font-medium">
                {saving ? <SpinTombol teks="Menyimpan..." /> : 'Simpan Pengaturan'}
              </button>
            </div>
          </form>
        </div>

        <div className="bg-white rounded-lg shadow p-6 mt-6">
          <form onSubmit={handleSimpanBatas}>
            <h3 className="text-lg font-bold text-gray-900 mb-3 border-b pb-2">Batas Penjualan Tiket Offline</h3>
            <p className="text-xs text-gray-600 mb-3">
              Petugas loket, agen, dan petugas keberangkatan hanya bisa memilih tanggal dan menjual tiket mulai hari ini
              sampai <strong>{batasHariTampil} hari kedepan</strong> (sampai {tanggalMaksTampil}). Penjualan online
              (pembeli lewat web) tidak dibatasi setelan ini.
            </p>

            <div className="flex flex-wrap gap-2 mb-4">
              {PILIHAN_BATAS_JUAL_OFFLINE.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setBatasJual(String(n))}
                  className={`px-3 py-1.5 rounded text-sm font-medium border ${
                    batasHariTampil === n
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {n} hari
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-4 items-end">
              <div>
                <label htmlFor="batas-jual-hari" className="block text-sm font-medium text-gray-700 mb-1">
                  Atau isi sendiri (hari ke depan)
                </label>
                <input
                  id="batas-jual-hari"
                  name="batas_jual_offline_hari"
                  type="number"
                  min={BATAS_JUAL_OFFLINE_MIN}
                  max={BATAS_JUAL_OFFLINE_MAKS}
                  step={1}
                  inputMode="numeric"
                  value={batasJual}
                  onChange={(e) => setBatasJual(e.target.value)}
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm text-gray-900"
                />
              </div>
              <p className="text-xs text-gray-600">
                Rentang {BATAS_JUAL_OFFLINE_MIN}–{BATAS_JUAL_OFFLINE_MAKS} hari (maksimal 1 tahun). Angka kosong atau di
                luar rentang otomatis dirapikan (bawaan {BATAS_JUAL_OFFLINE_BAWAAN} hari).
              </p>
            </div>

            <div className="border-t pt-4 flex justify-end mt-4">
              <button
                type="submit"
                disabled={savingBatas}
                className="bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700 disabled:bg-gray-400 font-medium"
              >
                {savingBatas ? <SpinTombol teks="Menyimpan..." /> : 'Simpan Batas Penjualan'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}