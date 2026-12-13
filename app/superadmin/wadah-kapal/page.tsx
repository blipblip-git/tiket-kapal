'use client'

// app/superadmin/wadah-kapal/page.tsx
// ==================== CLOSING WADAH PER KAPAL (SUPERADMIN) ====================
//
// Satu baris = SATU KAPAL pada SATU TANGGAL, angkanya dari
// /api/superadmin/wadah (view v_wadah_kapal + v_wadah_pemilik).
//
// Alur uangnya:
//   tutup wadah per kapal  ->  semua wadah satu PT digabung di
//   /superadmin/transfer-pemilik  ->  satu transfer bank per PT.
// Jadi tombol "Tutup wadah" di halaman ini TIDAK mengirim uang ke siapa pun;
// ia hanya mengunci angka hari itu supaya tidak berubah setelah ditransfer.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import { formatAngka } from '@/lib/periode'

type WadahKapal = {
  operator_id: string | null
  nama_pt: string | null
  kapal_id: string | null
  kode_kapal: string | null
  nama_kapal: string | null
  tanggal: string
  jumlah_tagihan: number
  jumlah_tiket: number
  total_dasar: number
  bagian_pemilik: number
  bagian_platform: number
  bagian_agen: number
  ditahan: number
  dicairkan: number
}

type Closing = {
  id: string
  kapal_id: string | null
  tanggal: string
  status: string
  bagian_pemilik: number
}

type SiapTransfer = {
  operator_id: string
  nama_pt: string | null
  jumlah_kapal: number
  nominal: number
  tanggal_awal: string
  tanggal_akhir: string
}

type Muatan = {
  dari: string
  sampai: string
  wadahKapal: WadahKapal[]
  siapTransfer: SiapTransfer[]
  closing: Closing[]
}

const LABEL_STATUS: Record<string, { teks: string; kelas: string }> = {
  dihitung: { teks: 'Siap transfer', kelas: 'bg-blue-900 text-blue-200' },
  ditransfer: { teks: 'Sudah ditransfer', kelas: 'bg-indigo-900 text-indigo-200' },
  selesai: { teks: 'Selesai', kelas: 'bg-green-900 text-green-300' },
  dibatalkan: { teks: 'Dibatalkan', kelas: 'bg-red-900 text-red-300' },
  terbuka: { teks: 'Terbuka', kelas: 'bg-gray-700 text-gray-300' },
}

/** Tanggal WITA (UTC+8) — supaya "hari ini" di layar = hari ini di Tarakan. */
function tanggalWita(geserHari = 0): string {
  const wita = new Date(Date.now() + 8 * 60 * 60 * 1000 + geserHari * 86400000)
  return wita.toISOString().slice(0, 10)
}

/** "2026-12-04" -> "04 Des 2026". */
function tanggalPendek(iso: string): string {
  const [t, b, h] = iso.split('-').map(Number)
  const bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  if (!t || !b || !h) return iso
  return `${String(h).padStart(2, '0')} ${bulan[b - 1] || b} ${t}`
}

export default function WadahKapalPage() {
  const router = useRouter()

  const [namaSuperadmin, setNamaSuperadmin] = useState('')
  const [siap, setSiap] = useState(false)
  const [galat, setGalat] = useState('')

  // Tanggal default TIDAK dihitung saat render: `Date.now()` di dalam pratinjau
  // statis Next.js membuat build gagal (blocking-prerender-current-time).
  // Nilainya diisi di cekSesi() sesudah `await`, baru data dimuat.
  const [dari, setDari] = useState('')
  const [sampai, setSampai] = useState('')

  const [muatan, setMuatan] = useState<Muatan | null>(null)
  const [memuat, setMemuat] = useState(false)
  const [pesan, setPesan] = useState('')
  const [proses, setProses] = useState('')

  // ---------- pintu: hanya Superadmin ----------
  useEffect(() => {
    async function cekSesi() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        router.push('/superadmin')
        return
      }

      const { data: p } = await supabase
        .from('profiles')
        .select('id, nama, role, aktif')
        .eq('id', user.id)
        .single()

      if (!p || p.role !== 'superadmin' || p.aktif === false) {
        setGalat('Halaman ini khusus Superadmin.')
        setSiap(true)
        return
      }

      setNamaSuperadmin(p.nama || 'superadmin')
      // Rentang bawaan: 7 hari terakhir (WITA), dihitung sesudah await.
      setSampai(tanggalWita(0))
      setDari(tanggalWita(-6))
      setSiap(true)
    }
    cekSesi()
  }, [router])

  // ---------- ambil data ----------
  const muat = useCallback(async (diam = false) => {
    // Belum ada rentang tanggal (masih cek sesi) -> jangan memanggil API.
    if (!dari || !sampai) return

    // Sengaja menunggu sesi DULU sebelum setState: aturan react-hooks melarang
    // setState sinkron di dalam useEffect, dan fungsi ini dipanggil dari effect.
    const { data: { session } } = await supabase.auth.getSession()

    if (!diam) setMemuat(true)
    setGalat('')

    if (!session) {
      setGalat('Sesi berakhir. Silakan login ulang di /superadmin.')
      setMemuat(false)
      return
    }

    const r = await fetch(
      `/api/superadmin/wadah?dari=${encodeURIComponent(dari)}&sampai=${encodeURIComponent(sampai)}`,
      { headers: { Authorization: `Bearer ${session.access_token}` } }
    )
    const hasil = await r.json().catch(() => null)

    if (!r.ok) {
      setGalat(hasil?.error || 'Gagal memuat wadah.')
      setMemuat(false)
      return
    }

    setMuatan(hasil as Muatan)
    setMemuat(false)
  }, [dari, sampai])

  useEffect(() => {
    if (!siap || !namaSuperadmin || !dari || !sampai) return
    // muat() mengambil data secara async (await sesi lebih dulu); semua setState
    // terjadi SESUDAH await. Aturan react-hooks tetap menganggap pemanggilan ini
    // "setState di dalam effect", jadi pengecualiannya ditulis eksplisit.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    muat()
  }, [siap, namaSuperadmin, dari, sampai, muat])

  // ---------- tutup satu wadah ----------
  async function tutupWadah(b: WadahKapal) {
    if (!b.kapal_id) return

    const kunci = `${b.kapal_id}|${b.tanggal}`
    const isi =
      `${b.nama_kapal || 'Kapal'} tanggal ${tanggalPendek(b.tanggal)}\n` +
      `${b.jumlah_tiket || 0} tiket • bagian pemilik Rp ${formatAngka(Number(b.bagian_pemilik || 0))}\n\n` +
      'Setelah ditutup, angka ini masuk antrean Transfer Pemilik dan tidak dihitung ulang.'

    if (!confirm(`Tutup wadah?\n\n${isi}`)) return

    setProses(kunci)
    setPesan('')
    setGalat('')

    const { data: { session } } = await supabase.auth.getSession()
    const r = await fetch('/api/superadmin/wadah', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session?.access_token || ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kapalId: b.kapal_id, tanggal: b.tanggal }),
    })
    const hasil = await r.json().catch(() => null)

    if (!r.ok) setGalat(hasil?.error || 'Gagal menutup wadah.')
    else setPesan(hasil?.message || 'Wadah ditutup.')

    setProses('')
    await muat(true)
  }

  // ---------- ringkasan ----------
  const statusPerKapal = useMemo(() => {
    const peta = new Map<string, Closing>()
    for (const c of muatan?.closing || []) {
      if (!c.kapal_id) continue
      peta.set(`${c.kapal_id}|${c.tanggal}`, c)
    }
    return peta
  }, [muatan])

  const ringkas = useMemo(() => {
    const hasil = { belum: 0, belumNominal: 0, siap: 0, siapNominal: 0, selesaiNominal: 0 }
    for (const b of muatan?.wadahKapal || []) {
      const status = statusPerKapal.get(`${b.kapal_id}|${b.tanggal}`)?.status
      const nominal = Number(b.bagian_pemilik || 0)
      if (!status) {
        hasil.belum += 1
        hasil.belumNominal += nominal
      } else if (status === 'dihitung') {
        hasil.siap += 1
        hasil.siapNominal += nominal
      } else if (status === 'selesai') {
        hasil.selesaiNominal += nominal
      }
    }
    return hasil
  }, [muatan, statusPerKapal])

  if (!siap) return <MemuatPenuh gelap />
  if (galat && !muatan) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center p-6">
        <p className="text-red-400 text-center max-w-md">{galat}</p>
      </div>
    )
  }

  const baris = muatan?.wadahKapal || []

  return (
    <div className="min-h-screen bg-gray-900 p-4 md:p-6">
      <div className="max-w-6xl mx-auto">

        {/* ---------- kepala ---------- */}
        <div className="flex flex-wrap justify-between items-start gap-3 mb-6">
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-white">Closing Wadah Kapal</h1>
            <p className="text-xs md:text-sm text-gray-400 max-w-2xl">
              Satu baris = satu kapal pada satu tanggal. Tutup wadah untuk mengunci angkanya;
              uang baru dikirim di halaman Transfer Pemilik (semua wadah satu PT digabung jadi satu transfer).
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => router.push('/superadmin/transfer-pemilik')}
              className="bg-emerald-700 text-white px-4 py-2 rounded hover:bg-emerald-600 text-sm font-medium"
            >
              Transfer Pemilik &rarr;
            </button>
            <button
              onClick={() => router.push('/dashboard-superadmin')}
              className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium"
            >
              &larr; Kembali
            </button>
          </div>
        </div>

        {/* ---------- filter tanggal ---------- */}
        <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 mb-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] uppercase text-gray-400">Dari</span>
            <input name="dari"
              type="date"
              value={dari}
              onChange={(e) => setDari(e.target.value)}
              className="bg-gray-900 border border-gray-600 text-white rounded px-2 py-1.5 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] uppercase text-gray-400">Sampai</span>
            <input name="sampai"
              type="date"
              value={sampai}
              onChange={(e) => setSampai(e.target.value)}
              className="bg-gray-900 border border-gray-600 text-white rounded px-2 py-1.5 text-sm"
            />
          </label>
          <button
            onClick={() => muat()}
            disabled={memuat}
            className="bg-blue-700 text-white px-4 py-2 rounded hover:bg-blue-600 text-sm font-medium disabled:opacity-60"
          >
            {memuat ? <SpinTombol teks="Memuat..." /> : 'Muat ulang'}
          </button>
          <span className="text-[11px] text-gray-500 ml-auto">
            Login sebagai <b className="text-gray-300">{namaSuperadmin}</b>
          </span>
        </div>

        {pesan && (
          <p className="mb-4 text-sm bg-green-900/50 border border-green-700 text-green-200 rounded-lg px-4 py-2">
            {pesan}
          </p>
        )}
        {galat && muatan && (
          <p className="mb-4 text-sm bg-red-900/50 border border-red-700 text-red-200 rounded-lg px-4 py-2">
            {galat}
          </p>
        )}

        {/* ---------- ringkasan ---------- */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
          <div className="bg-amber-900/30 border border-amber-700 rounded-xl p-4">
            <p className="text-[11px] uppercase text-amber-300">Belum ditutup</p>
            <p className="text-2xl font-bold text-white">{ringkas.belum} wadah</p>
            <p className="text-xs text-amber-200">Rp {formatAngka(ringkas.belumNominal)} untuk pemilik</p>
          </div>
          <div className="bg-blue-900/30 border border-blue-700 rounded-xl p-4">
            <p className="text-[11px] uppercase text-blue-300">Siap transfer</p>
            <p className="text-2xl font-bold text-white">{ringkas.siap} wadah</p>
            <p className="text-xs text-blue-200">Rp {formatAngka(ringkas.siapNominal)} menunggu digabung</p>
          </div>
          <div className="bg-green-900/30 border border-green-700 rounded-xl p-4">
            <p className="text-[11px] uppercase text-green-300">Sudah selesai</p>
            <p className="text-2xl font-bold text-white">Rp {formatAngka(ringkas.selesaiNominal)}</p>
            <p className="text-xs text-green-200">sudah diterima pemilik</p>
          </div>
        </div>

        {/* ---------- tabel wadah ---------- */}
        <div className="bg-gray-800 border border-gray-700 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-gray-200">
              <thead className="bg-gray-900/60 text-[11px] uppercase text-gray-400">
                <tr>
                  <th className="px-3 py-2 text-left">Tanggal</th>
                  <th className="px-3 py-2 text-left">Kapal</th>
                  <th className="px-3 py-2 text-left">PT</th>
                  <th className="px-3 py-2 text-center">Tiket</th>
                  <th className="px-3 py-2 text-right">Dasar</th>
                  <th className="px-3 py-2 text-right">Pemilik</th>
                  <th className="px-3 py-2 text-right">Platform</th>
                  <th className="px-3 py-2 text-right">Agen</th>
                  <th className="px-3 py-2 text-center">Status</th>
                  <th className="px-3 py-2 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-700">
                {memuat && baris.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-3 py-8 text-center text-gray-400">
                      <SpinTombol teks="Memuat wadah..." />
                    </td>
                  </tr>
                ) : baris.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-3 py-8 text-center text-gray-500 italic">
                      Belum ada tagihan lunas pada rentang tanggal ini.
                    </td>
                  </tr>
                ) : (
                  baris.map((b) => {
                    const kunci = `${b.kapal_id}|${b.tanggal}`
                    const closing = statusPerKapal.get(kunci)
                    const label = closing ? LABEL_STATUS[closing.status] || {
                      teks: closing.status,
                      kelas: 'bg-gray-700 text-gray-300',
                    } : { teks: 'Belum ditutup', kelas: 'bg-amber-900 text-amber-200' }

                    return (
                      <tr key={kunci} className="hover:bg-gray-750 transition">
                        <td className="px-3 py-2 whitespace-nowrap">{tanggalPendek(b.tanggal)}</td>
                        <td className="px-3 py-2">
                          <p className="font-bold text-white">{b.nama_kapal || '-'}</p>
                          <p className="text-[11px] text-gray-400">{b.kode_kapal || ''}</p>
                        </td>
                        <td className="px-3 py-2 text-xs text-gray-300">{b.nama_pt || '-'}</td>
                        <td className="px-3 py-2 text-center">{b.jumlah_tiket || 0}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{formatAngka(Number(b.total_dasar || 0))}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap font-bold text-emerald-300">
                          {formatAngka(Number(b.bagian_pemilik || 0))}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{formatAngka(Number(b.bagian_platform || 0))}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{formatAngka(Number(b.bagian_agen || 0))}</td>
                        <td className="px-3 py-2 text-center">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${label.kelas}`}>
                            {label.teks}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center">
                          {!b.kapal_id ? (
                            <span className="text-[11px] text-gray-500">tanpa kapal</span>
                          ) : !closing || closing.status === 'dibatalkan' ? (
                            <button
                              onClick={() => tutupWadah(b)}
                              disabled={proses === kunci}
                              className="bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-[11px] font-bold px-3 py-1 rounded"
                            >
                              {proses === kunci ? <SpinTombol teks="Menutup..." /> : 'Tutup wadah'}
                            </button>
                          ) : (
                            <span className="text-[11px] text-gray-500">terkunci</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <p className="text-[11px] text-gray-500 mt-3">
          Angka diambil dari tagihan <b>lunas</b> saja. Baris yang sudah <b>Siap transfer</b> tidak perlu
          ditutup lagi — buka halaman <b>Transfer Pemilik</b> untuk menggabungkannya per PT.
        </p>
      </div>
    </div>
  )
}

