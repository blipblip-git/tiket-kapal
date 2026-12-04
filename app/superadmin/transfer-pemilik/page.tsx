'use client'

// app/superadmin/transfer-pemilik/page.tsx
// ==================== TRANSFER KE PEMILIK / PT (SUPERADMIN) ====================
//
// Halaman ini melanjutkan /superadmin/wadah-kapal:
//   wadah kapal yang sudah DITUTUP (status 'dihitung') digabung di sini menjadi
//   SATU transfer per PT — supaya biaya transfer bank (Rp3.000) tidak dikali
//   jumlah kapal milik PT itu.
//
// Semua angkanya dihitung server (RPC `siapkan_transfer_pemilik`). Halaman ini
// hanya: menampilkan, memicu penyiapan, lalu mencatat bukti/status pengiriman.
// Rekening tujuan diambil dari rekening_penerima milik PT yang berstatus
// 'aktif' dan bertipe 'bank'; kalau belum ada, transfer ditolak dengan pesan jelas.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import { formatAngka } from '@/lib/periode'

type SiapTransfer = {
  operator_id: string
  nama_pt: string | null
  jumlah_kapal: number
  nominal: number
  tanggal_awal: string
  tanggal_akhir: string
}

type ItemTransfer = {
  transfer_id: string
  closing_kapal_id: string
  nominal: number
  closing_kapal: {
    tanggal: string
    nama_kapal: string | null
    bagian_pemilik: number
    status: string
  } | null
}

type Transfer = {
  id: string
  operator_id: string
  nama_pt: string | null
  periode_dari: string
  periode_sampai: string
  jumlah_kapal: number
  nominal: number
  rekening_id: string | null
  bank_kode: string | null
  nomor_rekening: string | null
  nama_rekening: string | null
  status: string
  pg_ref: string | null
  bukti_url: string | null
  catatan: string | null
  dibuat_at: string
  dikirim_at: string | null
}

type Muatan = {
  dari: string
  sampai: string
  siapTransfer: SiapTransfer[]
  transfer: Transfer[]
  item: ItemTransfer[]
}

const LABEL_STATUS: Record<string, { teks: string; kelas: string }> = {
  menunggu: { teks: 'Menunggu dikirim', kelas: 'bg-amber-900 text-amber-200' },
  dikirim: { teks: 'Sudah dikirim', kelas: 'bg-blue-900 text-blue-200' },
  selesai: { teks: 'Selesai', kelas: 'bg-green-900 text-green-300' },
  gagal: { teks: 'Gagal', kelas: 'bg-red-900 text-red-300' },
}

function tanggalWita(geserHari = 0): string {
  const wita = new Date(Date.now() + 8 * 60 * 60 * 1000 + geserHari * 86400000)
  return wita.toISOString().slice(0, 10)
}

function tanggalPendek(iso: string | null | undefined): string {
  if (!iso) return '-'
  const [t, b, h] = iso.split('-').map(Number)
  const bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  if (!t || !b || !h) return iso
  return `${String(h).padStart(2, '0')} ${bulan[b - 1] || b} ${t}`
}

function waktuRingkas(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
}

export default function TransferPemilikPage() {
  const router = useRouter()

  const [namaSuperadmin, setNamaSuperadmin] = useState('')
  const [siap, setSiap] = useState(false)
  const [galat, setGalat] = useState('')

  // Tanggal default diisi di cekSesi() (sesudah await), bukan saat render —
  // pratinjau statis Next.js melarang membaca jam sekarang di badan komponen.
  const [dari, setDari] = useState('')
  const [sampai, setSampai] = useState('')

  const [muatan, setMuatan] = useState<Muatan | null>(null)
  const [memuat, setMemuat] = useState(false)
  const [pesan, setPesan] = useState('')
  const [proses, setProses] = useState('')

  // Transfer yang sedang dicatat bukti/statusnya.
  const [pilih, setPilih] = useState<Transfer | null>(null)
  const [formStatus, setFormStatus] = useState('dikirim')
  const [formBukti, setFormBukti] = useState('')
  const [formRef, setFormRef] = useState('')
  const [formCatatan, setFormCatatan] = useState('')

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

    // Await sesi lebih dulu supaya tidak ada setState sinkron di dalam effect
    // (aturan react-hooks/set-state-in-effect).
    const { data: { session } } = await supabase.auth.getSession()

    if (!diam) setMemuat(true)

    if (!session) {
      setGalat('Sesi berakhir. Silakan login ulang di /superadmin.')
      setMemuat(false)
      return
    }

    const r = await fetch(
      `/api/superadmin/transfer-pemilik?dari=${encodeURIComponent(dari)}&sampai=${encodeURIComponent(sampai)}`,
      { headers: { Authorization: `Bearer ${session.access_token}` } }
    )
    const hasil = await r.json().catch(() => null)

    if (!r.ok) {
      setGalat(hasil?.error || 'Gagal memuat transfer.')
      setMemuat(false)
      return
    }

    setMuatan(hasil as Muatan)
    setMemuat(false)
  }, [dari, sampai])

  useEffect(() => {
    if (!siap || !namaSuperadmin || !dari || !sampai) return
    // Sama seperti halaman Closing Wadah: muat() async, setState setelah await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    muat()
  }, [siap, namaSuperadmin, dari, sampai, muat])

  // ---------- siapkan transfer satu PT ----------
  async function siapkan(s: SiapTransfer) {
    const isi =
      `${s.nama_pt || 'PT'} • ${s.jumlah_kapal} kapal\n` +
      `Periode ${tanggalPendek(s.tanggal_awal)} s/d ${tanggalPendek(s.tanggal_akhir)}\n` +
      `Nominal Rp ${formatAngka(Number(s.nominal || 0))}\n\n` +
      'Satu transfer gabungan akan dibuat untuk PT ini (belum terkirim).'

    if (!confirm(`Siapkan transfer?\n\n${isi}`)) return

    setProses(s.operator_id)
    setPesan('')
    setGalat('')

    const { data: { session } } = await supabase.auth.getSession()
    const r = await fetch('/api/superadmin/transfer-pemilik', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session?.access_token || ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ operatorId: s.operator_id, dari, sampai }),
    })
    const hasil = await r.json().catch(() => null)

    if (!r.ok) setGalat(hasil?.error || 'Gagal menyiapkan transfer.')
    else setPesan(hasil?.message || 'Transfer disiapkan.')

    setProses('')
    await muat(true)
  }

  // ---------- buka form catat bukti ----------
  function bukaForm(t: Transfer) {
    setPilih(t)
    setFormStatus(t.status === 'menunggu' ? 'dikirim' : t.status)
    setFormBukti(t.bukti_url || '')
    setFormRef(t.pg_ref || '')
    setFormCatatan(t.catatan || '')
    setPesan('')
    setGalat('')
  }

  // ---------- simpan bukti / status ----------
  async function simpanPerubahan() {
    if (!pilih) return

    if (formStatus === 'selesai' && !formBukti.trim()) {
      const lanjut = confirm(
        'Bukti transfer masih kosong.\n\nSimpan sebagai SELESAI tanpa bukti? ' +
          'Wadah di dalamnya akan dianggap sudah diterima pemilik.'
      )
      if (!lanjut) return
    }

    setProses(pilih.id)
    setGalat('')

    const { data: { session } } = await supabase.auth.getSession()
    const r = await fetch('/api/superadmin/transfer-pemilik', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${session?.access_token || ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        transferId: pilih.id,
        status: formStatus,
        buktiUrl: formBukti,
        pgRef: formRef,
        catatan: formCatatan,
      }),
    })
    const hasil = await r.json().catch(() => null)

    if (!r.ok) {
      setGalat(hasil?.error || 'Gagal memperbarui transfer.')
      setProses('')
      return
    }

    setPesan(hasil?.message || 'Transfer diperbarui.')
    setPilih(null)
    setProses('')
    await muat(true)
  }

  // Rincian wadah per transfer (untuk ditampilkan di bawah tiap baris).
  const itemPerTransfer = useMemo(() => {
    const peta = new Map<string, ItemTransfer[]>()
    for (const i of muatan?.item || []) {
      const daftar = peta.get(i.transfer_id) || []
      daftar.push(i)
      peta.set(i.transfer_id, daftar)
    }
    return peta
  }, [muatan])

  if (!siap) return <MemuatPenuh gelap />
  if (galat && !muatan) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center p-6">
        <p className="text-red-400 text-center max-w-md">{galat}</p>
      </div>
    )
  }

  const antrean = muatan?.siapTransfer || []
  const daftarTransfer = muatan?.transfer || []
  const totalSiap = antrean.reduce((n, s) => n + Number(s.nominal || 0), 0)

  return (
    <div className="min-h-screen bg-gray-900 p-4 md:p-6">
      <div className="max-w-6xl mx-auto">

        {/* ---------- kepala ---------- */}
        <div className="flex flex-wrap justify-between items-start gap-3 mb-6">
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-white">Transfer ke Pemilik (per PT)</h1>
            <p className="text-xs md:text-sm text-gray-400 max-w-2xl">
              Wadah kapal yang sudah ditutup digabung jadi <b>satu transfer per PT</b>, supaya biaya
              transfer bank tidak dikali jumlah kapal. Rekening diambil dari rekening aktif milik PT.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => router.push('/superadmin/wadah-kapal')}
              className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium"
            >
              &larr; Closing Wadah
            </button>
            <button
              onClick={() => router.push('/dashboard-superadmin')}
              className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium"
            >
              Dashboard
            </button>
          </div>
        </div>

        {/* ---------- filter tanggal ---------- */}
        <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 mb-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] uppercase text-gray-400">Periode dari</span>
            <input
              type="date"
              value={dari}
              onChange={(e) => setDari(e.target.value)}
              className="bg-gray-900 border border-gray-600 text-white rounded px-2 py-1.5 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] uppercase text-gray-400">Sampai</span>
            <input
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


        {/* ---------- antrean: siap disiapkan ---------- */}
        <div className="bg-gray-800 border border-gray-700 rounded-xl overflow-hidden mb-6">
          <div className="px-4 py-3 border-b border-gray-700 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-white">Siap ditransfer</h2>
              <p className="text-[11px] text-gray-400">
                {antrean.length} PT menunggu digabung &bull; total Rp {formatAngka(totalSiap)}
              </p>
            </div>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-900/60 text-blue-200 border border-blue-700">
              langkah 2 dari 2
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-gray-200">
              <thead className="bg-gray-900/60 text-[11px] uppercase text-gray-400">
                <tr>
                  <th className="px-3 py-2 text-left">PT / Pemilik</th>
                  <th className="px-3 py-2 text-center">Kapal</th>
                  <th className="px-3 py-2 text-left">Periode wadah</th>
                  <th className="px-3 py-2 text-right">Nominal</th>
                  <th className="px-3 py-2 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-700">
                {memuat && antrean.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-gray-400">
                      <SpinTombol teks="Memuat antrean..." />
                    </td>
                  </tr>
                ) : antrean.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-gray-500 italic">
                      Tidak ada wadah siap transfer. Tutup dulu wadahnya di halaman Closing Wadah Kapal.
                    </td>
                  </tr>
                ) : (
                  antrean.map((s) => (
                    <tr key={s.operator_id} className="hover:bg-gray-750 transition">
                      <td className="px-3 py-2 font-bold text-white">{s.nama_pt || 'Tanpa nama PT'}</td>
                      <td className="px-3 py-2 text-center">{s.jumlah_kapal}</td>
                      <td className="px-3 py-2 text-xs text-gray-300 whitespace-nowrap">
                        {tanggalPendek(s.tanggal_awal)} &ndash; {tanggalPendek(s.tanggal_akhir)}
                      </td>
                      <td className="px-3 py-2 text-right font-bold text-emerald-300 whitespace-nowrap">
                        {formatAngka(Number(s.nominal || 0))}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <button
                          onClick={() => siapkan(s)}
                          disabled={proses === s.operator_id}
                          className="bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white text-[11px] font-bold px-3 py-1 rounded"
                        >
                          {proses === s.operator_id ? <SpinTombol teks="Menyiapkan..." /> : 'Siapkan transfer'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>



        {/* ---------- daftar transfer ---------- */}
        <div className="bg-gray-800 border border-gray-700 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-700 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-white">Transfer tercatat</h2>
              <p className="text-[11px] text-gray-400">
                {daftarTransfer.length} transfer pada periode ini &bull; isi bukti setelah uang benar-benar terkirim
              </p>
            </div>
            <button
              onClick={() => muat()}
              disabled={memuat}
              className="text-[11px] font-bold text-gray-300 hover:text-white"
            >
              Segarkan
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-gray-200">
              <thead className="bg-gray-900/60 text-[11px] uppercase text-gray-400">
                <tr>
                  <th className="px-3 py-2 text-left">PT</th>
                  <th className="px-3 py-2 text-left">Periode</th>
                  <th className="px-3 py-2 text-left">Rekening tujuan</th>
                  <th className="px-3 py-2 text-right">Nominal</th>
                  <th className="px-3 py-2 text-center">Status</th>
                  <th className="px-3 py-2 text-center">Bukti</th>
                  <th className="px-3 py-2 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-700">
                {daftarTransfer.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-gray-500 italic">
                      Belum ada transfer pada periode ini.
                    </td>
                  </tr>
                ) : (
                  daftarTransfer.map((t) => {
                    const label = LABEL_STATUS[t.status] || {
                      teks: t.status,
                      kelas: 'bg-gray-700 text-gray-300',
                    }
                    const rincian = itemPerTransfer.get(t.id) || []

                    return (
                      <tr key={t.id} className="hover:bg-gray-750 transition align-top">
                        <td className="px-3 py-2">
                          <p className="font-bold text-white">{t.nama_pt || 'Tanpa nama PT'}</p>
                          <p className="text-[11px] text-gray-400">{t.jumlah_kapal} wadah kapal</p>
                          {rincian.length > 0 && (
                            <details className="mt-1">
                              <summary className="text-[10px] text-blue-300 cursor-pointer">
                                lihat {rincian.length} wadah
                              </summary>
                              <ul className="mt-1 space-y-0.5">
                                {rincian.map((i) => (
                                  <li key={i.closing_kapal_id} className="text-[10px] text-gray-400">
                                    {tanggalPendek(i.closing_kapal?.tanggal)} &bull;{' '}
                                    {i.closing_kapal?.nama_kapal || 'Kapal'} &bull;{' '}
                                    {formatAngka(Number(i.nominal || 0))}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-gray-300 whitespace-nowrap">
                          {tanggalPendek(t.periode_dari)} &ndash; {tanggalPendek(t.periode_sampai)}
                          <p className="text-[10px] text-gray-500">dibuat {waktuRingkas(t.dibuat_at)}</p>
                        </td>
                        <td className="px-3 py-2 text-xs whitespace-nowrap">
                          {t.bank_kode ? (
                            <>
                              <p className="text-white font-medium">{t.bank_kode}</p>
                              <p className="text-gray-300">{t.nomor_rekening || '-'}</p>
                              <p className="text-gray-500">a.n. {t.nama_rekening || '-'}</p>
                            </>
                          ) : (
                            <span className="text-red-300">rekening tidak tercatat</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-emerald-300 whitespace-nowrap">
                          {formatAngka(Number(t.nominal || 0))}
                        </td>


                        <td className="px-3 py-2 text-center">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${label.kelas}`}>
                            {label.teks}
                          </span>
                          {t.dikirim_at && (
                            <p className="text-[10px] text-gray-500 mt-1">{waktuRingkas(t.dikirim_at)}</p>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center text-[11px]">
                          {t.bukti_url ? (
                            <a
                              href={t.bukti_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-300 hover:text-blue-200 underline"
                            >
                              lihat
                            </a>
                          ) : (
                            <span className="text-gray-500">-</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            onClick={() => bukaForm(t)}
                            className="bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-bold px-3 py-1 rounded whitespace-nowrap"
                          >
                            Catat bukti
                          </button>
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
          Status <b>Selesai</b> membuat wadah di dalamnya ikut selesai. Status <b>Gagal</b> membatalkan
          wadahnya supaya bisa disiapkan ulang (mis. salah rekening).
        </p>
      </div>

      {/* ---------- form catat bukti ---------- */}
      {pilih && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-800 rounded-xl shadow-2xl w-full max-w-md border border-gray-700 overflow-hidden">
            <div className="flex justify-between items-start p-4 border-b border-gray-700">
              <div>
                <h3 className="font-bold text-white">Catat transfer</h3>
                <p className="text-[11px] text-gray-400">
                  {pilih.nama_pt || 'Tanpa nama PT'} &bull; Rp {formatAngka(Number(pilih.nominal || 0))}
                </p>
                <p className="text-[11px] text-gray-500">
                  {pilih.bank_kode || '-'} {pilih.nomor_rekening || ''} a.n. {pilih.nama_rekening || '-'}
                </p>
              </div>
              <button
                onClick={() => setPilih(null)}
                className="text-gray-400 hover:text-white text-lg leading-none"
                aria-label="Tutup"
              >
                &times;
              </button>
            </div>

            <div className="p-4 space-y-3">
              <label className="block">
                <span className="text-[11px] uppercase text-gray-400">Status</span>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value)}
                  className="mt-1 w-full bg-gray-900 border border-gray-600 text-white rounded px-2 py-1.5 text-sm"
                >
                  <option value="menunggu">Menunggu dikirim</option>
                  <option value="dikirim">Sudah dikirim</option>
                  <option value="selesai">Selesai (diterima pemilik)</option>
                  <option value="gagal">Gagal / dibatalkan</option>
                </select>
              </label>

              <label className="block">
                <span className="text-[11px] uppercase text-gray-400">Bukti transfer (URL)</span>
                <input
                  type="url"
                  value={formBukti}
                  onChange={(e) => setFormBukti(e.target.value)}
                  placeholder="https://... / link foto bukti"
                  className="mt-1 w-full bg-gray-900 border border-gray-600 text-white rounded px-2 py-1.5 text-sm"
                />
              </label>

              <label className="block">
                <span className="text-[11px] uppercase text-gray-400">Nomor referensi bank</span>
                <input
                  type="text"
                  value={formRef}
                  onChange={(e) => setFormRef(e.target.value)}
                  placeholder="mis. TRX-123456"
                  className="mt-1 w-full bg-gray-900 border border-gray-600 text-white rounded px-2 py-1.5 text-sm"
                />
              </label>

              <label className="block">
                <span className="text-[11px] uppercase text-gray-400">Catatan</span>
                <textarea
                  value={formCatatan}
                  onChange={(e) => setFormCatatan(e.target.value)}
                  rows={2}
                  placeholder="mis. dikirim dari rekening BNI atas nama PT"
                  className="mt-1 w-full bg-gray-900 border border-gray-600 text-white rounded px-2 py-1.5 text-sm"
                />
              </label>

              <p className="text-[10px] text-gray-500">
                Mengubah status ke <b>Gagal</b> membatalkan wadah di dalam transfer ini. Wadah yang
                dibatalkan <b>tidak</b> otomatis masuk antrean baru — tutup ulang di halaman Closing
                setelah masalahnya diperbaiki.
              </p>
            </div>

            <div className="p-4 border-t border-gray-700 flex justify-end gap-2">
              <button
                onClick={() => setPilih(null)}
                className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium"
              >
                Batal
              </button>
              <button
                onClick={simpanPerubahan}
                disabled={proses === pilih.id}
                className="bg-emerald-700 text-white px-4 py-2 rounded hover:bg-emerald-600 text-sm font-bold disabled:opacity-60"
              >
                {proses === pilih.id ? <SpinTombol teks="Menyimpan..." /> : 'Simpan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

