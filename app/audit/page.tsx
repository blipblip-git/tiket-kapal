'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile, type AuditLog } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak from '@/components/JudulCetak'
import { formatAngka } from '@/lib/periode'

type DetailPenumpang = {
  nama: string
  kode_tiket: string
  kursi_id: string
  jumlah: number
}

type DetailKonfirmasiCash = {
  grup_transaksi_id?: string
  jumlah_tiket?: number
  total_bayar?: number
  rute?: string
  jam_berangkat?: string
  nomor_hp?: string
  daftar_penumpang?: DetailPenumpang[]
  nama_penumpang?: string
  kode_tiket?: string
  jumlah?: number
}

export default function AuditPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [filterAksi, setFilterAksi] = useState<string>('semua')
  const [filterPetugas, setFilterPetugas] = useState<string>('semua')
  const [filterTanggal, setFilterTanggal] = useState<string>('')

  useEffect(() => {
    async function loadData() {
      // 1. Cek Sesi (Auth + LocalStorage)
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }
      if (!p) {
        router.push('/login')
        return
      }
      if (p.role !== 'admin_utama') {
        setError('Hanya Admin Utama yang bisa akses halaman audit.')
        setLoading(false)
        return
      }
      setProfile(p)
      await loadLogs(p.id)
      setLoading(false)
    }
    loadData()
  }, [router])

  async function loadLogs(operatorId: string) {
    const { data, error: errL } = await supabase
      .from('audit_log')
      .select('*')
      .eq('operator_id', operatorId) // <-- DINDING PEMISAH
      .order('waktu', { ascending: false })
      .limit(500)

    if (errL) {
      setError('Gagal ambil audit log: ' + errL.message)
      return
    }
    setLogs((data || []) as AuditLog[])
  }

  // ==================== FORMAT ====================
  function formatWaktu(iso: string) {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  function labelAksi(aksi: string) {
    const map: Record<string, string> = {
      konfirmasi_cash: '💵 Konfirmasi Cash',
      jual_langsung_loket: '🎟️ Jual Langsung Loket',
      jual_langsung_agen: '🎟️ Jual Langsung Agen',
      force_majeure_refund: '⚠️ Force Majeure / Refund',
      close_jadwal: '🔒 Close Jadwal',
      print_tiket: '🖨️ Print Tiket',
      tutup_shift: '🚪 Tutup Shift',
      tukar_jadwal: '🔄 Tukar Jadwal',
    }
    return map[aksi] || aksi
  }

  // ==================== RENDER DETAIL ====================
  function renderDetail(log: AuditLog) {
    if (!log.detail) return <span className="text-gray-400">-</span>

    if (log.aksi === 'konfirmasi_cash') {
      const d = log.detail as DetailKonfirmasiCash

      if (d.daftar_penumpang && d.daftar_penumpang.length > 0) {
        const total = d.total_bayar || 0
        const jumlahTiket = d.jumlah_tiket || d.daftar_penumpang.length

        return (
          <div className="space-y-3">
            <div className="text-xs text-gray-600">
              <b>{d.rute}</b> • Jam {d.jam_berangkat?.slice(0, 5) || '-'}
              {d.nomor_hp && <> • HP: {d.nomor_hp}</>}
            </div>

            <div className="space-y-3">
              {d.daftar_penumpang.map((p, idx) => (
                <div key={idx} className="text-xs leading-relaxed">
                  <div className="text-gray-800">
                    <span className="text-gray-500">Nama / Kode Tiket / Jam :</span>{' '}
                    <b>{p.nama}</b> / <span className="font-mono">{p.kode_tiket}</span> / {d.jam_berangkat?.slice(0, 5)}
                  </div>
                  <div className="text-gray-800">
                    <span className="text-gray-500">Rute / Jumlah :</span>{' '}
                    {d.rute} / <b className="text-blue-600">{formatAngka(p.jumlah)}</b>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-gray-200 text-sm">
              <span className="text-gray-700">Total Transaksi: </span>
              <b className="text-blue-600 text-base">
                {formatAngka(total)}
              </b>
              <span className="text-xs text-gray-500"> ({jumlahTiket} tiket)</span>
            </div>
          </div>
        )
      }

      return (
        <div className="text-xs leading-relaxed space-y-1">
          <div className="text-gray-800">
            <span className="text-gray-500">Nama / Kode Tiket / Jam :</span>{' '}
            <b>{d.nama_penumpang}</b> / <span className="font-mono">{d.kode_tiket}</span> / {d.jam_berangkat?.slice(0, 5)}
          </div>
          <div className="text-gray-800">
            <span className="text-gray-500">Rute / Jumlah :</span>{' '}
            {d.rute} / <b className="text-blue-600">{formatAngka((d.jumlah || 0))}</b>
          </div>
        </div>
      )
    }

    return (
      <pre className="whitespace-pre-wrap font-mono bg-gray-50 p-2 rounded text-xs text-gray-700 max-w-md">
        {JSON.stringify(log.detail, null, 2)}
      </pre>
    )
  }

  // ==================== DAFTAR UNIK ====================
  const daftarAksi = Array.from(new Set(logs.map((l) => l.aksi)))
  const daftarPetugas = Array.from(new Set(logs.map((l) => l.petugas_email)))

  // ==================== FILTER ====================
  const filtered = logs.filter((l) => {
    if (filterAksi !== 'semua' && l.aksi !== filterAksi) return false
    if (filterPetugas !== 'semua' && l.petugas_email !== filterPetugas) return false
    if (filterTanggal) {
      const tgl = l.waktu.split('T')[0]
      if (tgl !== filterTanggal) return false
    }
    return true
  })

  // ==================== HITUNG TOTAL KESELURUHAN ====================
  const totalKeseluruhan = filtered.reduce((sum, l) => {
    if (l.aksi === 'konfirmasi_cash' && l.detail) {
      const d = l.detail as DetailKonfirmasiCash
      if (d.total_bayar) return sum + d.total_bayar
      if (d.jumlah) return sum + d.jumlah
    }
    return sum
  }, 0)

  if (loading) return <MemuatPenuh teks="Memuat audit log..." />
  if (error) return <p className="p-6 text-red-600">Error: {error}</p>
  if (!profile) return null

  return (
    <div className="min-h-screen bg-gray-100 p-6 print:p-0 print:bg-white">
      {/* Aturan cetak. Dulu halaman ini tidak punya aturan print sama sekali,
          jadi kotak filter, tombol Kembali, dan tautan bawah ikut tercetak,
          sementara kartu log terbelah dua halaman. Sekarang kontrol
          disembunyikan, kartu log diberi garis dan tidak terpotong. */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          body { background: white !important; }
          .print-hidden { display: none !important; }
          .kartu-audit {
            break-inside: avoid;
            page-break-inside: avoid;
            box-shadow: none !important;
            border: 1px solid #9ca3af !important;
            padding: 6px 8px !important;
          }
        }
      `}} />

      <div className="max-w-5xl mx-auto">

        {/* Kepala cetak (hanya tampil di kertas/PDF). */}
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <JudulCetak align="left">
            <p className="text-sm font-bold text-gray-900">
              Audit Log{profile.nama_perusahaan ? ` — ${profile.nama_perusahaan}` : ''}
            </p>
            <p className="text-[11px] text-gray-700">
              Aksi finansial petugas
              {filterPetugas !== 'semua' ? ` • Petugas ${filterPetugas}` : ''}
              {filterAksi !== 'semua' ? ` • Aksi ${labelAksi(filterAksi)}` : ''}
              {filterTanggal ? ` • Tanggal ${filterTanggal.split('-').reverse().join('/')}` : ''}
            </p>
            <p className="text-[11px] text-gray-700">
              {filtered.length} entri{totalKeseluruhan > 0 ? ` • Total pendapatan (cash) ${formatAngka(totalKeseluruhan)}` : ''}
            </p>
          </JudulCetak>
        </div>

        <div className="flex justify-between items-center mb-6 print-hidden">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Audit Log</h1>
            <p className="text-sm text-gray-700">
              Semua aksi finansial yang dilakukan petugas
            </p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <p className="text-[9px] md:text-[11px] text-gray-600">Semua angka dalam Rp (Rupiah)</p>
            <div className="flex items-center gap-2">
              <button onClick={() => setTimeout(() => window.print(), 100)} className="bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 rounded text-sm font-bold">
                🖨️ Cetak
              </button>
              <button onClick={() => router.push('/dashboard')} className="text-sm text-blue-600 hover:underline px-2 font-medium">
                ← Kembali
              </button>
            </div>
          </div>
        </div>

        {/* FILTER */}
        <div className="bg-white p-4 rounded shadow mb-4 grid grid-cols-1 md:grid-cols-3 gap-3 print-hidden">
          <div>
            <label htmlFor="filter-aksi" className="block mb-1 text-xs font-medium text-gray-700">Aksi</label>
            <select id="filter-aksi" value={filterAksi} onChange={(e) => setFilterAksi(e.target.value)} className="w-full border rounded px-3 py-2 text-sm text-gray-900">
              <option value="semua">Semua</option>
              {daftarAksi.map((a) => (
                <option key={a} value={a}>{labelAksi(a)}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-petugas" className="block mb-1 text-xs font-medium text-gray-700">Petugas</label>
            <select id="filter-petugas" value={filterPetugas} onChange={(e) => setFilterPetugas(e.target.value)} className="w-full border rounded px-3 py-2 text-sm text-gray-900">
              <option value="semua">Semua</option>
              {daftarPetugas.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-tanggal" className="block mb-1 text-xs font-medium text-gray-700">Tanggal</label>
            <input id="filter-tanggal" type="date" value={filterTanggal} onChange={(e) => setFilterTanggal(e.target.value)} className="w-full border rounded px-3 py-2 text-sm text-gray-900" />
          </div>
        </div>

        {/* INFO JUMLAH + TOTAL */}
        <div className="bg-white p-4 rounded shadow mb-4 flex flex-wrap justify-between items-center gap-2">
          <p className="text-sm text-gray-700">
            Menampilkan <b>{filtered.length}</b> dari <b>{logs.length}</b> entri
            {(filterAksi !== 'semua' || filterPetugas !== 'semua' || filterTanggal) && (
              <button onClick={() => { setFilterAksi('semua'); setFilterPetugas('semua'); setFilterTanggal('') }} className="ml-3 text-blue-600 hover:underline text-xs print-hidden">
                Reset filter
              </button>
            )}
          </p>
          {totalKeseluruhan > 0 && (
            <p className="text-sm text-gray-900">
              Total Pendapatan (cash):{' '}
              <b className="text-blue-600 text-base">
                {formatAngka(totalKeseluruhan)}
              </b>
            </p>
          )}
        </div>

        {/* DAFTAR LOG */}
        <div className="space-y-3">
          {filtered.length === 0 && (
            <div className="bg-white rounded shadow p-8 text-center text-gray-400 text-sm">
              Belum ada audit log.
            </div>
          )}

          {filtered.map((log) => (
            <div key={log.id} className="bg-white rounded shadow p-4 kartu-audit">
              <div className="flex flex-wrap justify-between items-start gap-2 mb-3 pb-2 border-b border-gray-100">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="text-sm font-bold text-gray-900">
                    {labelAksi(log.aksi)}
                  </span>
                  <span className="text-xs text-gray-500">
                    {formatWaktu(log.waktu)}
                  </span>
                </div>
                <span className="text-xs text-gray-600">
                  👤 {log.petugas_email}
                </span>
              </div>

              {renderDetail(log)}
            </div>
          ))}
        </div>

        <div className="text-center mt-6 print-hidden">
          <a href="/dashboard" className="text-blue-600 text-sm hover:underline">
            ← Kembali ke Dashboard
          </a>
        </div>
      </div>
    </div>
  )
}