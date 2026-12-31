'use client'

// components/ApprovalManifest.tsx
// Kartu "Approval Manifest": ARSIP PDF manifest yang sudah ditandatangani
// petugas Syahbandar (lihat tombol "Cetak Manifest (PDF)" di /syahbandar).
// Halaman ini hanya MELIHAT & MENGUNDUH — tidak ada tombol setujui/tolak.
// Tiga tingkat sesuai permintaan pemilik: Per Jam -> Rekap Harian -> Rekap
// Bulanan.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { unduhBlob } from '@/lib/pdfTiket'
import { formatAngka } from '@/lib/periode'
import { singkatLokasi } from '@/lib/lokasi'
import { formatWaktuTtd, rapikanAlasanRevisi } from '@/lib/waktuTtd'

/** Lingkup arsip yang boleh dilihat akun yang sedang login. */
export type FilterArsipManifest =
  | { jenis: 'profil'; profilId: string }
  | { jenis: 'daerah'; daerah: string }
  | { jenis: 'operator'; operatorId: string }

export type ArsipManifest = {
  id: string
  jadwal_id: string
  tanggal: string
  jam: string
  nama_kapal: string | null
  nomor_voy: string | null
  pelabuhan_asal: string | null
  pelabuhan_tujuan: string | null
  rute_asal: string | null
  rute_tujuan: string | null
  daerah: string | null
  operator_id: string | null
  jumlah_penumpang: number
  nama_file: string
  storage_path: string
  ukuran: number | null
  profil_id: string | null
  nama_petugas: string | null
  jabatan: string | null
  /** 0 = cetak pertama, 1 = Rev-1, 2 = Rev-2, ... (kosong bila migrasi belum jalan). */
  revisi_ke?: number | null
  /** Alasan petugas merevisi manifest (lihat supabase/manifest-revisi-alasan.sql). */
  alasan_revisi?: string | null
  /** Waktu (UTC) petugas melakukan tanda tangan ulang untuk revisi ini. */
  ttd_pada?: string | null
  dibuat: string
}

const NAMA_BULAN = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
]

/** "2026-12-25" -> "Jumat, 25 Desember 2026" (tanpa geser timezone). */
export function formatTanggalArsip(tanggal: string): string {
  const cocok = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(tanggal || ''))
  if (!cocok) return tanggal || '-'
  const utc = new Date(Date.UTC(Number(cocok[1]), Number(cocok[2]) - 1, Number(cocok[3])))
  return utc.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** "2026-12" -> "Desember 2026". */
export function formatBulanArsip(bulan: string): string {
  const cocok = /^(\d{4})-(\d{2})/.exec(String(bulan || ''))
  if (!cocok) return bulan || '-'
  const idx = Number(cocok[2]) - 1
  return `${NAMA_BULAN[idx] || cocok[2]} ${cocok[1]}`
}

type Tab = 'jam' | 'harian' | 'bulanan'

export default function ApprovalManifest({
  filter,
  judul = 'Approval Manifest',
  subjudul = '',
  onKembali,
}: {
  filter: FilterArsipManifest
  judul?: string
  subjudul?: string
  onKembali: () => void
}) {
  const [daftar, setDaftar] = useState<ArsipManifest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('jam')
  const [idUnduh, setIdUnduh] = useState('')
  const [versi, setVersi] = useState(0)

  const profilId = filter.jenis === 'profil' ? filter.profilId : ''
  const daerah = filter.jenis === 'daerah' ? filter.daerah : ''
  const operatorId = filter.jenis === 'operator' ? filter.operatorId : ''

  useEffect(() => {
    let batal = false

    async function muat() {
      setLoading(true)
      setError('')
      let q = supabase
        .from('manifest_approval')
        .select('*')
        .order('tanggal', { ascending: false })
        .order('jam', { ascending: false })

      if (profilId) q = q.eq('profil_id', profilId)
      else if (daerah) q = q.eq('daerah', daerah)
      else if (operatorId) q = q.eq('operator_id', operatorId)
      else {
        setDaftar([])
        setLoading(false)
        return
      }

      const { data, error: err } = await q
      if (batal) return
      if (err) {
        if (/manifest_approval|does not exist|schema cache|Could not find the table/i.test(err.message || '')) {
          setError(
            'Arsip Approval Manifest belum aktif di database ini (jalankan supabase/manifest-approval.sql di SQL Editor Supabase).'
          )
        } else {
          setError('Gagal memuat arsip: ' + err.message)
        }
        setDaftar([])
        setLoading(false)
        return
      }
      setDaftar((data || []) as ArsipManifest[])
      setLoading(false)
    }

    muat()
    return () => {
      batal = true
    }
  }, [profilId, daerah, operatorId, versi])

  const unduh = useCallback(async (a: ArsipManifest) => {
    setIdUnduh(a.id)
    setError('')
    try {
      const { data, error: err } = await supabase.storage
        .from('manifest-pdf')
        .createSignedUrl(a.storage_path, 300)
      if (err || !data?.signedUrl) {
        throw new Error(err?.message || 'Berkas arsip tidak ditemukan di penyimpanan.')
      }
      const res = await fetch(data.signedUrl)
      if (!res.ok) throw new Error(`Berkas gagal diambil (HTTP ${res.status}).`)
      const blob = await res.blob()
      const nama = /\.pdf$/i.test(a.nama_file) ? a.nama_file : `${a.nama_file}.pdf`
      unduhBlob(blob, nama)
    } catch (e) {
      setError('Gagal mengunduh PDF: ' + (e instanceof Error ? e.message : 'kesalahan tidak diketahui'))
    } finally {
      setIdUnduh('')
    }
  }, [])

  const perTanggal = useMemo(() => {
    const peta = new Map<string, ArsipManifest[]>()
    daftar.forEach((a) => {
      if (!peta.has(a.tanggal)) peta.set(a.tanggal, [])
      peta.get(a.tanggal)!.push(a)
    })
    return Array.from(peta.entries())
  }, [daftar])

  const perBulan = useMemo(() => {
    const peta = new Map<string, Map<string, ArsipManifest[]>>()
    daftar.forEach((a) => {
      const bulan = String(a.tanggal || '').slice(0, 7)
      if (!peta.has(bulan)) peta.set(bulan, new Map())
      const isiBulan = peta.get(bulan)!
      if (!isiBulan.has(a.tanggal)) isiBulan.set(a.tanggal, [])
      isiBulan.get(a.tanggal)!.push(a)
    })
    return Array.from(peta.entries())
  }, [daftar])

  const kartu = (a: ArsipManifest) => (
    <div key={a.id} className="bg-white rounded-lg border border-gray-200 p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold text-gray-900">
            Jam {a.jam} · {a.nama_kapal || '-'}
          </p>
          <p className="text-[10px] text-gray-600">
            {a.pelabuhan_asal || a.rute_asal || '-'} &rarr; {a.pelabuhan_tujuan || a.rute_tujuan || '-'}
            {a.nomor_voy ? ` · Voy ${a.nomor_voy}` : ''}
          </p>
          <p className="text-[10px] text-gray-500 mt-0.5">
            {formatTanggalArsip(a.tanggal)} · {a.jumlah_penumpang} penumpang
            {a.revisi_ke ? ` · Revisi ke-${a.revisi_ke}` : ''}
          </p>
          <p className="text-[10px] text-gray-500">
            Petugas: {a.nama_petugas || '-'}
            {a.daerah ? ` (${singkatLokasi(a.daerah)})` : ''}
          </p>
          {/* Tanggal & jam tanda tangan (revisi memakai waktu tanda tangan ulang). */}
          <p className="text-[10px] font-medium text-gray-500">
            Ditandatangani: {formatWaktuTtd(a.ttd_pada || a.dibuat) || '-'}
          </p>
          {rapikanAlasanRevisi(a.alasan_revisi) ? (
            <p className="mt-1 break-words rounded border border-amber-200 bg-amber-50 px-1.5 py-1 text-[10px] text-amber-900">
              <span className="font-bold">Revisi ke-{Number(a.revisi_ke || 0)} — alasan:</span>{' '}
              {rapikanAlasanRevisi(a.alasan_revisi)}
            </p>
          ) : null}
          <p className="text-[9px] text-gray-400 mt-0.5 break-all">{a.nama_file}.pdf</p>
        </div>
        <button
          type="button"
          onClick={() => void unduh(a)}
          disabled={idUnduh === a.id}
          className="shrink-0 rounded-lg bg-blue-600 px-3 py-2 text-[11px] font-bold text-white hover:bg-blue-700 disabled:bg-gray-400"
        >
          {idUnduh === a.id ? 'Mengunduh…' : 'Unduh PDF'}
        </button>
      </div>
    </div>
  )

  const totalPenumpang = (isi: ArsipManifest[]) => isi.reduce((n, a) => n + Number(a.jumlah_penumpang || 0), 0)

  return (
    <div className="h-[100dvh] w-full bg-gray-50 flex flex-col overflow-hidden">
      <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3">
        <div className="max-w-md mx-auto flex justify-between items-start">
          <div>
            <h1 className="text-xl font-bold text-gray-900 leading-tight">{judul}</h1>
            {subjudul ? <p className="text-sm text-gray-600 mt-0.5">{subjudul}</p> : null}
          </div>
          <button
            type="button"
            onClick={onKembali}
            className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200 mt-1"
          >
            &larr; Kembali
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto w-full p-4">
        <div className="max-w-md mx-auto">
          <div className="grid grid-cols-3 gap-1.5 mb-3">
            {(
              [
                ['jam', 'Per Jam'],
                ['harian', 'Rekap Harian'],
                ['bulanan', 'Rekap Bulanan'],
              ] as [Tab, string][]
            ).map(([kunci, label]) => (
              <button
                key={kunci}
                type="button"
                onClick={() => setTab(kunci)}
                className={`rounded-lg border px-2 py-2 text-[11px] font-bold transition ${
                  tab === kunci
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {error && (
            <div className="mb-3 bg-red-50 border border-red-200 text-red-700 text-[11px] rounded-md px-3 py-2">
              {error}
            </div>
          )}

          <div className="mb-3 flex items-center justify-between">
            <p className="text-[11px] font-bold text-gray-700">{formatAngka(daftar.length)} berkas tersimpan</p>
            <button
              type="button"
              onClick={() => setVersi((v) => v + 1)}
              className="text-[11px] text-blue-600 hover:underline"
            >
              Muat ulang
            </button>
          </div>

          {loading ? (
            <div className="bg-white p-6 rounded-lg border border-gray-200 text-center shadow-sm">
              <p className="text-gray-500 text-xs">Memuat arsip...</p>
            </div>
          ) : daftar.length === 0 ? (
            <div className="bg-white p-6 rounded-lg border border-gray-200 text-center shadow-sm">
              <p className="text-gray-500 text-xs">
                Belum ada manifest yang disimpan. Manifest tersimpan saat petugas Syahbandar menekan &quot;Cetak
                Manifest (PDF)&quot; di portal Syahbandar.
              </p>
            </div>
          ) : tab === 'jam' ? (
            <div className="space-y-2">{daftar.map(kartu)}</div>
          ) : tab === 'harian' ? (
            <div className="space-y-4">
              {perTanggal.map(([tanggal, isi]) => (
                <div key={tanggal}>
                  <div className="flex items-center justify-between border-b border-gray-300 pb-1 mb-2">
                    <h2 className="text-xs font-bold text-gray-800">{formatTanggalArsip(tanggal)}</h2>
                    <span className="text-[10px] text-gray-500">
                      {isi.length} manifest · {formatAngka(totalPenumpang(isi))} penumpang
                    </span>
                  </div>
                  <div className="space-y-2">{isi.map(kartu)}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-5">
              {perBulan.map(([bulan, isiBulan]) => {
                const semua = Array.from(isiBulan.values()).flat()
                return (
                  <div key={bulan}>
                    <div className="flex items-center justify-between border-b-2 border-blue-300 pb-1 mb-2">
                      <h2 className="text-sm font-bold text-blue-900">{formatBulanArsip(bulan)}</h2>
                      <span className="text-[10px] text-gray-500">
                        {semua.length} manifest · {formatAngka(totalPenumpang(semua))} penumpang
                      </span>
                    </div>
                    <div className="space-y-3">
                      {Array.from(isiBulan.entries()).map(([tanggal, isi]) => (
                        <div key={tanggal}>
                          <p className="text-[11px] font-bold text-gray-700 mb-1">{formatTanggalArsip(tanggal)}</p>
                          <div className="space-y-2">{isi.map(kartu)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
