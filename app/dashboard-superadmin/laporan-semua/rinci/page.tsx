'use client'

// app/dashboard-superadmin/laporan-semua/rinci/page.tsx
// RINCIAN penjualan SATU penyewa (dibuka dari tombol AKSI di Laporan Penjualan
// Tiket Semua Kapal). Menampilkan per kapal: tiket & rupiah per kanal
// (QRIS/CASH/ONLINE) + fee-nya, dan bisa dibuka sampai daftar tiket
// (nama penumpang, kode tiket, penjual, metode bayar, harga, fee).
//
// Dipakai Superadmin untuk memeriksa penyewa yang jumlah tiketnya tidak cocok
// dengan fee yang dibayarkan. Angka diambil dari fungsi yang SAMA dengan
// halaman induknya (lib/laporanSemua.ts) supaya tidak ada 2 versi kebenaran.
import { Fragment, Suspense, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { muatLaporanSemuaKapal, type HasilLaporanSemua, type UangSemua } from '@/lib/laporanSemua'
import { formatAngka, formatTanggalPendek, labelBulan } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak from '@/components/JudulCetak'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'

function SelUangRinci({ uang }: { uang: UangSemua }) {
  if (uang.tiket === 0) return <span className="text-gray-500 print:text-gray-400">–</span>
  return (
    <span className="block leading-tight">
      <span className="block font-bold text-white print:text-black">{formatAngka(uang.penjualan)}</span>
      <span className="block text-[10px] text-gray-400 print:text-gray-600">{uang.tiket} tiket</span>
    </span>
  )
}

function SelFeeRinci({ uang }: { uang: UangSemua }) {
  if (uang.tiket === 0) return <span className="text-gray-500 print:text-gray-400">–</span>
  return (
    <span className="block leading-tight">
      <span className="block font-bold text-amber-300 print:text-black">{formatAngka(uang.fee)}</span>
      <span className="block text-[10px] text-gray-400 print:text-gray-600">{uang.tiket} tiket</span>
    </span>
  )
}

function RinciSemuaContent() {
  const router = useRouter()
  const params = useSearchParams()

  const operator = params.get('operator') || ''
  const mode = params.get('mode') === 'bulanan' ? 'bulanan' : 'harian'
  const tanggal = params.get('tanggal') || ''
  const bulan = params.get('bulan') || ''
  const kapalFilter = params.get('kapal') || ''

  const [siap, setSiap] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasil, setHasil] = useState<HasilLaporanSemua | null>(null)
  const [buka, setBuka] = useState<{ [kunci: string]: boolean }>({})

  // Saklar pemilik: saat "Koneksi Penjualan Online" mati, kolom ONLINE
  // (penjualan + fee), kartu ONLINE, dan fee online di keterangan disembunyikan
  // (permintaan pemilik, 29 Des 2026).
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()

  // ---- Cek akses Superadmin -------------------------------------------
  useEffect(() => {
    async function cek() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/superadmin'); return }

      const kolom = 'id, role, nama, nama_perusahaan'
      type ProfilSesi = { role: string | null; nama: string | null; nama_perusahaan: string | null }
      const { data: langsung } = await supabase.from('profiles').select(kolom).eq('id', user.id).maybeSingle()
      let profil = (langsung as ProfilSesi | null) || null
      if (!profil) {
        const { data: viaAuth } = await supabase.from('profiles').select(kolom).eq('auth_user_id', user.id).maybeSingle()
        profil = (viaAuth as ProfilSesi | null) || null
      }
      if ((profil?.role || '').trim().toLowerCase() !== 'superadmin') {
        setError('Akses ditolak. Halaman ini khusus Superadmin — logout lalu login sebagai Superadmin.')
        setLoading(false)
        return
      }
      setSiap(true)
    }
    cek()
  }, [router])

  useEffect(() => {
    async function muat() {
      if (!siap) return
      if (!operator) {
        setError('Penyewa tidak dikenali. Buka halaman ini lewat tombol RINCI di laporan.')
        setLoading(false)
        return
      }
      setLoading(true)
      setError('')
      const data = await muatLaporanSemuaKapal({ mode, tanggal, bulan, operatorId: operator, denganTiket: true })
      if (data.error) setError(data.error)
      setHasil(data.error ? null : data)
      setLoading(false)
    }
    muat()
  }, [siap, operator, mode, tanggal, bulan])

  const blok = useMemo(() => hasil?.penyewa.find((p) => p.operatorId === operator) || null, [hasil, operator])

  const kapalTampil = useMemo(() => {
    const daftar = blok?.kapal || []
    if (!kapalFilter) return daftar
    return daftar.filter((k) => k.kapalId === kapalFilter)
  }, [blok, kapalFilter])

  const judulPeriode = mode === 'harian' ? formatTanggalPendek(tanggal) : labelBulan(bulan)

  /** URL halaman ini dengan mode lain (HARIAN <-> BULANAN). */
  function urlMode(modeBaru: 'harian' | 'bulanan') {
    const param = new URLSearchParams({
      operator,
      mode: modeBaru,
      [modeBaru === 'harian' ? 'tanggal' : 'bulan']: modeBaru === 'harian' ? tanggal || '' : bulan || ''
    })
    if (kapalFilter) param.set('kapal', kapalFilter)
    return `/dashboard-superadmin/laporan-semua/rinci?${param.toString()}`
  }

  if (loading && !hasil && !error) return <MemuatPenuh gelap teks="Memuat rincian penjualan..." />

  if (error) {
    return (
      <div className="min-h-screen bg-gray-900 p-6 text-white flex items-center justify-center">
        <div className="w-full max-w-lg bg-red-950 border border-red-800 rounded-xl p-5">
          <p className="text-sm font-bold text-red-200">Tidak bisa membuka rincian</p>
          <p className="text-xs text-red-100 mt-2 leading-relaxed">{error}</p>
          <div className="mt-4 flex gap-2">
            <button onClick={() => router.push('/dashboard-superadmin/laporan-semua')} className="bg-gray-800 hover:bg-gray-700 text-white px-3 py-2 rounded text-xs font-bold border border-gray-700">
              &larr; Laporan Semua Kapal
            </button>
            <button onClick={() => router.push('/superadmin')} className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded text-xs font-bold">
              Login Superadmin
            </button>
          </div>
        </div>
      </div>
    )
  }

  const adaTiket = (blok?.ringkas.semua.tiket || 0) > 0
  // Jumlah kolom per grup PENJUALAN/FEE: ONLINE ikut hilang saat saklar
  // "Koneksi Penjualan Online" mati.
  const kolomUang = (hasil?.adaLain ? 4 : 3) - (saklarOnlineAktif ? 0 : 1)

  return (
    <div className="min-h-screen bg-gray-900 p-4 md:p-6 text-white print:bg-white print:p-0">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          body { background: white !important; color: black !important; }
          .print-hidden { display: none !important; }
          tr { page-break-inside: avoid; }
        }
      `}} />

      <div className="max-w-6xl mx-auto">
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <JudulCetak align="left">
            <p className="text-sm font-bold text-gray-900">RINCIAN PENJUALAN — {blok?.namaPenyewa || 'Penyewa'}</p>
            <p className="text-[11px] text-gray-700">
              {mode === 'harian' ? `Tanggal ${judulPeriode}` : `Bulan ${judulPeriode}`} &bull; {blok?.ringkas.semua.tiket || 0} tiket lunas
              {kapalFilter && kapalTampil[0] ? ` • kapal ${kapalTampil[0].namaKapal}` : ''}
            </p>
          </JudulCetak>
        </div>

        <div className="flex flex-wrap justify-between items-start gap-2 mb-4 bg-red-950 border border-red-800 p-4 rounded-xl print-hidden">
          <div>
            <h1 className="text-lg md:text-xl font-bold">{blok?.namaPenyewa || 'Rincian Penyewa'}</h1>
            <p className="text-sm text-red-200">
              {mode === 'harian' ? `Tanggal ${judulPeriode}` : `Bulan ${judulPeriode}`} &bull; {blok?.ringkas.semua.tiket || 0} tiket lunas
              {kapalFilter && kapalTampil[0] ? ` • kapal ${kapalTampil[0].namaKapal}` : ' • semua kapal'}
            </p>
            <p className="text-[11px] text-red-200 mt-1">
              {/* Fee online hanya ditulis saat saklar "Koneksi Penjualan Online"
                  hidup (permintaan pemilik, 29 Des 2026). */}
              Fee berlaku sekarang: offline {formatAngka(blok?.feeOffline || 0)}
              {saklarOnlineAktif && <> &bull; online {formatAngka(blok?.feeOnline || 0)}</>} / tiket
            </p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setTimeout(() => window.print(), 100)} className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded text-sm font-bold">
              🖨️ Cetak
            </button>
            <button onClick={() => router.push('/dashboard-superadmin/laporan-semua')} className="bg-gray-800 hover:bg-gray-700 text-white px-3 py-2 rounded text-sm font-bold border border-gray-700">
              &larr; Kembali
            </button>
          </div>
        </div>

        <div className="bg-gray-800 border border-gray-700 p-3 rounded-xl mb-4 flex flex-wrap items-center gap-3 print-hidden">
          <div className="flex rounded-md overflow-hidden border border-gray-600">
            <button
              onClick={() => router.replace(urlMode('harian'))}
              className={`px-3 py-1.5 text-xs font-bold ${mode === 'harian' ? 'bg-red-600 text-white' : 'bg-gray-900 text-gray-300 hover:bg-gray-700'}`}
            >
              HARIAN
            </button>
            <button
              onClick={() => router.replace(urlMode('bulanan'))}
              className={`px-3 py-1.5 text-xs font-bold ${mode === 'bulanan' ? 'bg-red-600 text-white' : 'bg-gray-900 text-gray-300 hover:bg-gray-700'}`}
            >
              BULANAN
            </button>
          </div>
          <span className="text-[11px] text-gray-400">
            Tiket menurut tanggal keberangkatan. Tombol <span className="font-bold text-white">TIKET</span> membuka daftar penumpang per kapal.
          </span>
          <span className="text-[11px] text-gray-400 ml-auto">Semua angka dalam Rp (Rupiah)</span>
        </div>

        {!adaTiket && (
          <div className="bg-gray-800 border border-gray-700 rounded-xl p-8 text-center">
            <p className="text-sm text-gray-300">
              Belum ada penjualan lunas untuk penyewa ini pada {mode === 'harian' ? 'tanggal' : 'bulan'} tersebut.
            </p>
          </div>
        )}

        {adaTiket && (
          <div className="overflow-x-auto bg-gray-800 border border-red-800 rounded-xl print:bg-white print:border-gray-400">
            <table className="w-full text-[11px] md:text-xs border-collapse">
              <thead className="bg-gray-900 text-gray-300 print:bg-gray-100 print:text-black">
                <tr>
                  <th rowSpan={2} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center w-8">NO</th>
                  <th rowSpan={2} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-left min-w-[130px]">KAPAL</th>
                  <th colSpan={kolomUang} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center">PENJUALAN</th>
                  <th colSpan={kolomUang} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center bg-red-950 print:bg-white">FEE</th>
                  <th rowSpan={2} className="px-2 py-1 border border-gray-700 print:border-gray-400 text-center">TOTAL FEE</th>
                  <th rowSpan={2} className="px-2 py-1 border border-gray-700 print:border-gray-400 text-center print-hidden">TIKET</th>
                </tr>
                <tr>
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">QRIS</th>
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">CASH</th>
                  {hasil?.adaLain && <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">LAIN</th>}
                  {saklarOnlineAktif && (
                    <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">ONLINE</th>
                  )}
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">QRIS</th>
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">CASH</th>
                  {hasil?.adaLain && <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">LAIN</th>}
                  {saklarOnlineAktif && (
                    <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">ONLINE</th>
                  )}
                </tr>
              </thead>

              <tbody>
                {kapalTampil.map((k, idx) => {
                  const terbuka = buka[k.kunci] === true
                  return (
                    <Fragment key={k.kunci}>
                      <tr className="border-t border-gray-700 print:border-gray-300">
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center text-gray-400 print:text-gray-600">{idx + 1}</td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 font-medium text-white print:text-black">{k.namaKapal}</td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelUangRinci uang={k.ringkas.qris} /></td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelUangRinci uang={k.ringkas.cash} /></td>
                        {hasil?.adaLain && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelUangRinci uang={k.ringkas.lain} /></td>
                        )}
                        {saklarOnlineAktif && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelUangRinci uang={k.ringkas.online} /></td>
                        )}
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelFeeRinci uang={k.ringkas.qris} /></td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelFeeRinci uang={k.ringkas.cash} /></td>
                        {hasil?.adaLain && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelFeeRinci uang={k.ringkas.lain} /></td>
                        )}
                        {saklarOnlineAktif && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right"><SelFeeRinci uang={k.ringkas.online} /></td>
                        )}
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right font-bold text-red-200 print:text-black">
                          {formatAngka(k.ringkas.semua.fee)}
                        </td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center print-hidden">
                          <button
                            onClick={() => setBuka({ ...buka, [k.kunci]: !terbuka })}
                            className="bg-gray-900 hover:bg-gray-700 border border-gray-600 text-white px-2 py-1 rounded text-[10px] font-bold whitespace-nowrap"
                          >
                            {terbuka ? 'TUTUP' : `TIKET (${k.tiket.length})`}
                          </button>
                        </td>
                      </tr>
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* DAFTAR TIKET per kapal yang dibuka (level penumpang) */}
        {kapalTampil
          .filter((k) => buka[k.kunci] === true)
          .map((k) => (
            <div key={k.kunci} className="mt-4 bg-gray-800 border border-red-800 rounded-xl overflow-hidden print:bg-white print:border-gray-400">
              <div className="bg-red-950 px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 print:bg-white">
                <p className="text-sm font-bold text-white print:text-black">TIKET — {k.namaKapal}</p>
                <span className="text-xs text-red-200 print:text-gray-700">{k.tiket.length} tiket lunas</span>
                <span className="ml-auto text-xs font-bold text-red-200 print:text-black">
                  Penjualan {formatAngka(k.ringkas.semua.penjualan)} &bull; Fee {formatAngka(k.ringkas.semua.fee)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[10px] md:text-[11px] border-collapse">
                  <thead className="bg-gray-900 text-gray-300 print:bg-gray-100 print:text-black">
                    <tr>
                      <th className="px-2 py-1 text-center w-8 border border-gray-700 print:border-gray-400">NO</th>
                      {mode === 'bulanan' && <th className="px-2 py-1 text-left border border-gray-700 print:border-gray-400">TANGGAL</th>}
                      <th className="px-2 py-1 text-left border border-gray-700 print:border-gray-400">JAM</th>
                      <th className="px-2 py-1 text-left border border-gray-700 print:border-gray-400">NAMA PENUMPANG</th>
                      <th className="px-2 py-1 text-left border border-gray-700 print:border-gray-400">KODE TIKET</th>
                      <th className="px-2 py-1 text-left border border-gray-700 print:border-gray-400">PENJUAL</th>
                      <th className="px-2 py-1 text-left border border-gray-700 print:border-gray-400">KANAL / METODE</th>
                      <th className="px-2 py-1 text-right border border-gray-700 print:border-gray-400">HARGA</th>
                      <th className="px-2 py-1 text-right border border-gray-700 print:border-gray-400">FEE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {k.tiket.map((t, nomor) => (
                      <tr key={t.id} className="border-t border-gray-700 print:border-gray-300">
                        <td className="px-2 py-0.5 text-center text-gray-400 border border-gray-700 print:border-gray-300 print:text-gray-600">{nomor + 1}</td>
                        {mode === 'bulanan' && (
                          <td className="px-2 py-0.5 text-gray-300 border border-gray-700 print:border-gray-300 print:text-black">{formatTanggalPendek(t.tanggal)}</td>
                        )}
                        <td className="px-2 py-0.5 text-gray-300 border border-gray-700 print:border-gray-300 print:text-black">{t.jam}</td>
                        <td className="px-2 py-0.5 text-white border border-gray-700 print:border-gray-300 print:text-black">
                          {t.namaPenumpang}{t.isAnak ? ' (anak)' : ''}
                        </td>
                        <td className="px-2 py-0.5 text-gray-300 border border-gray-700 print:border-gray-300 print:text-black">{t.kodeTiket}</td>
                        <td className="px-2 py-0.5 text-gray-300 border border-gray-700 print:border-gray-300 print:text-black">{t.penjual}</td>
                        <td className="px-2 py-0.5 text-gray-300 border border-gray-700 print:border-gray-300 print:text-black">
                          {t.kanal.toUpperCase()} / {t.metode}
                        </td>
                        <td className="px-2 py-0.5 text-right text-white border border-gray-700 print:border-gray-300 print:text-black">{formatAngka(t.harga)}</td>
                        <td className="px-2 py-0.5 text-right text-amber-300 border border-gray-700 print:border-gray-300 print:text-black">{formatAngka(t.fee)}</td>
                      </tr>
                    ))}
                    <tr className="bg-red-950/40 font-bold print:bg-gray-100">
                      <td colSpan={mode === 'bulanan' ? 7 : 6} className="px-2 py-1 text-right text-white border border-gray-700 print:border-gray-300 print:text-black">
                        Subtotal {k.namaKapal}
                      </td>
                      <td className="px-2 py-1 text-right text-white border border-gray-700 print:border-gray-300 print:text-black">
                        {formatAngka(k.ringkas.semua.penjualan)}
                      </td>
                      <td className="px-2 py-1 text-right text-amber-300 border border-gray-700 print:border-gray-300 print:text-black">
                        {formatAngka(k.ringkas.semua.fee)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))}

        {/* RINGKASAN PENYEWA */}
        {adaTiket && (
          <div className="mt-3 bg-red-950 border border-red-700 rounded-xl p-3 print:bg-white print:border-gray-400">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <p className="text-sm font-bold text-white print:text-black">
                TOTAL {blok?.namaPenyewa} &bull; {blok?.ringkas.semua.tiket || 0} TIKET
              </p>
              <p className="text-xs text-red-200 print:text-gray-700">
                Penjualan {formatAngka(blok?.ringkas.semua.penjualan || 0)} &bull; Fee {formatAngka(blok?.ringkas.semua.fee || 0)}
              </p>
            </div>
            <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
              <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
                <p className="text-[10px] text-gray-400 print:text-gray-600">OFFLINE QRIS</p>
                <p className="font-bold text-white print:text-black">{formatAngka(blok?.ringkas.qris.tiket || 0)} tiket</p>
                <p className="text-gray-300 print:text-gray-700">Fee {formatAngka(blok?.ringkas.qris.fee || 0)}</p>
              </div>
              <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
                <p className="text-[10px] text-gray-400 print:text-gray-600">OFFLINE CASH</p>
                <p className="font-bold text-white print:text-black">{formatAngka(blok?.ringkas.cash.tiket || 0)} tiket</p>
                <p className="text-gray-300 print:text-gray-700">Fee {formatAngka(blok?.ringkas.cash.fee || 0)}</p>
              </div>
              {hasil?.adaLain && (
                <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
                  <p className="text-[10px] text-gray-400 print:text-gray-600">OFFLINE LAIN</p>
                  <p className="font-bold text-white print:text-black">{formatAngka(blok?.ringkas.lain.tiket || 0)} tiket</p>
                  <p className="text-gray-300 print:text-gray-700">Fee {formatAngka(blok?.ringkas.lain.fee || 0)}</p>
                </div>
              )}
              {saklarOnlineAktif && (
                <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
                  <p className="text-[10px] text-gray-400 print:text-gray-600">ONLINE</p>
                  <p className="font-bold text-white print:text-black">{formatAngka(blok?.ringkas.online.tiket || 0)} tiket</p>
                  <p className="text-amber-300 print:text-gray-700">Fee {formatAngka(blok?.ringkas.online.fee || 0)}</p>
                </div>
              )}
            </div>
          </div>
        )}

      </div>
    </div>
  )
}

export default function RinciLaporanSemuaPage() {
  return (
    <Suspense fallback={<MemuatPenuh gelap />}>
      <RinciSemuaContent />
    </Suspense>
  )
}

