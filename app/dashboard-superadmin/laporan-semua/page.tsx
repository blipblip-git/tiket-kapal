'use client'

// app/dashboard-superadmin/laporan-semua/page.tsx
// LAPORAN PENJUALAN TIKET SEMUA KAPAL (khusus Superadmin).
//
// Satu tabel untuk SEMUA penyewa: per kapal, berapa tiket & rupiah penjualan
// OFFLINE QRIS / OFFLINE CASH / ONLINE, dan berapa FEE platform yang
// seharusnya diterima pemilik platform dari masing-masing kanal itu.
//
// Tujuan halaman ini (permintaan pemilik, 8 Des 2026): bisa membandingkan
// jumlah tiket yang terjual dengan fee yang dibayarkan penyewa — kalau 100
// tiket tapi fee hanya dihitung 50 tiket, selisihnya langsung kelihatan.
//
// Dua mode: HARIAN (1 tanggal) dan BULANAN (1 bulan). Tanggal yang dipakai
// adalah tanggal KEBERANGKATAN (`jadwal.tanggal`), sama seperti laporan fee.
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { muatLaporanSemuaKapal, type HasilLaporanSemua, type UangSemua } from '@/lib/laporanSemua'
import { bulanSekarang, formatAngka, labelBulan, formatTanggalPendek } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak from '@/components/JudulCetak'
import { TotalKlik, KELAS_BARIS_KLIK_GELAP } from '@/components/TotalKlik'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'

function tanggalHariIni(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** Satu sel uang: rupiah di atas, jumlah tiket kecil di bawahnya. */
function SelUang({ uang, warna = '' }: { uang: UangSemua; warna?: string }) {
  if (uang.tiket === 0) return <span className="text-gray-500 print:text-gray-400">–</span>
  return (
    <span className="block leading-tight">
      <span className={`block font-bold ${warna || 'text-white print:text-black'}`}>{formatAngka(uang.penjualan)}</span>
      <span className="block text-[10px] text-gray-400 print:text-gray-600">{uang.tiket} tiket</span>
    </span>
  )
}

/** Satu sel fee: rupiah fee + jumlah tiket penyusunnya. */
function SelFee({ uang, warna = 'text-amber-300' }: { uang: UangSemua; warna?: string }) {
  if (uang.tiket === 0) return <span className="text-gray-500 print:text-gray-400">–</span>
  return (
    <span className="block leading-tight">
      <span className={`block font-bold ${warna} print:text-black`}>{formatAngka(uang.fee)}</span>
      <span className="block text-[10px] text-gray-400 print:text-gray-600">{uang.tiket} tiket</span>
    </span>
  )
}

export default function LaporanSemuaKapalPage() {
  const router = useRouter()

  const [siap, setSiap] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'harian' | 'bulanan'>('harian')
  const [tanggal, setTanggal] = useState('')
  const [bulan, setBulan] = useState('')
  const [hasil, setHasil] = useState<HasilLaporanSemua | null>(null)
  const [cari, setCari] = useState('')
  /** Naikkan angka ini untuk memaksa muat ulang (tombol ↻). */
  const [refresh, setRefresh] = useState(0)

  // Saklar pemilik: saat "Koneksi Penjualan Online" mati, kolom ONLINE
  // (penjualan + fee) dan kartu ONLINE di bawah disembunyikan
  // (permintaan pemilik, 29 Des 2026).
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()

  // Tanggal/bulan hari ini dibaca SETELAH halaman tampil (bukan saat
  // prerender), supaya build tidak mengunci tanggal statis.
  useEffect(() => {
    async function isiTanggal() {
      setTanggal(tanggalHariIni())
      setBulan(bulanSekarang())
    }
    isiTanggal()
  }, [])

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
        const siapa = profil ? String(profil.nama_perusahaan || profil.nama || 'akun lain').trim() : 'akun lain'
        setError(
          `Browser ini sedang login sebagai ${siapa}, bukan Superadmin. ` +
          'Logout dulu, lalu login Superadmin untuk membuka laporan ini.'
        )
        setLoading(false)
        return
      }
      setSiap(true)
    }
    cek()
  }, [router])

  useEffect(() => {
    async function muatData() {
      if (!siap) return
      if (mode === 'harian' && !tanggal) return
      if (mode === 'bulanan' && !bulan) return
      setLoading(true)
      setError('')
      const data = await muatLaporanSemuaKapal(mode === 'harian' ? { mode, tanggal } : { mode, bulan })
      if (data.error) setError(data.error)
      setHasil(data.error ? null : data)
      setLoading(false)
    }
    muatData()
  }, [siap, mode, tanggal, bulan, refresh])

  const penyewaTampil = useMemo(() => {
    const daftar = hasil?.penyewa || []
    const kunci = cari.trim().toLowerCase()
    if (!kunci) return daftar
    return daftar
      .map((blok) => ({
        ...blok,
        kapal: blok.kapal.filter(
          (k) => k.namaKapal.toLowerCase().includes(kunci) || blok.namaPenyewa.toLowerCase().includes(kunci)
        )
      }))
      .filter((blok) => blok.kapal.length > 0)
  }, [hasil, cari])

  /** URL halaman rincian milik satu penyewa (boleh sekalian 1 kapal). */
  function urlRinci(operatorId: string, kapalId?: string) {
    const param = new URLSearchParams({
      operator: operatorId,
      mode,
      [mode === 'harian' ? 'tanggal' : 'bulan']: mode === 'harian' ? tanggal : bulan
    })
    if (kapalId) param.set('kapal', kapalId)
    return `/dashboard-superadmin/laporan-semua/rinci?${param.toString()}`
  }

  if (loading && !hasil && !error) return <MemuatPenuh gelap teks="Memuat penjualan semua penyewa..." />

  if (error) {
    return (
      <div className="min-h-screen bg-gray-900 p-6 text-white flex items-center justify-center">
        <div className="w-full max-w-lg bg-red-950 border border-red-800 rounded-xl p-5">
          <p className="text-sm font-bold text-red-200">Tidak bisa membuka laporan</p>
          <p className="text-xs text-red-100 mt-2 leading-relaxed">{error}</p>
          <div className="mt-4 flex gap-2">
            <button onClick={() => router.push('/dashboard-superadmin')} className="bg-gray-800 hover:bg-gray-700 text-white px-3 py-2 rounded text-xs font-bold border border-gray-700">
              Kembali
            </button>
            <button onClick={() => router.push('/superadmin')} className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded text-xs font-bold">
              Login Superadmin
            </button>
          </div>
        </div>
      </div>
    )
  }

  const judulPeriode = mode === 'harian' ? formatTanggalPendek(tanggal) : labelBulan(bulan)
  const total = hasil?.total
  const adaLain = hasil?.adaLain === true
  // Jumlah kolom per grup PENJUALAN/FEE: ONLINE ikut hilang saat saklar
  // "Koneksi Penjualan Online" mati (permintaan pemilik, 29 Des 2026).
  const kolomUang = (adaLain ? 4 : 3) - (saklarOnlineAktif ? 0 : 1)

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

      <div className="max-w-7xl mx-auto">
        {/* Identitas khusus cetak */}
        <div className="hidden print:block mb-2 border-b-2 border-gray-800 pb-1">
          <JudulCetak align="left">
            <p className="text-sm font-bold text-gray-900">LAPORAN PENJUALAN TIKET SEMUA KAPAL</p>
            <p className="text-[11px] text-gray-700">
              {mode === 'harian' ? `Tanggal ${judulPeriode}` : `Bulan ${judulPeriode}`} &bull; {hasil?.jumlahTiket || 0} tiket lunas &bull; seluruh penyewa
            </p>
          </JudulCetak>
        </div>

        {/* HEADER */}
        <div className="flex flex-wrap justify-between items-start gap-2 mb-4 bg-red-950 border border-red-800 p-4 rounded-xl print-hidden">
          <div>
            <h1 className="text-lg md:text-xl font-bold">LAPORAN PENJUALAN TIKET SEMUA KAPAL</h1>
            <p className="text-sm text-red-200">
              {mode === 'harian' ? `Tanggal ${judulPeriode}` : `Bulan ${judulPeriode}`} &bull; {hasil?.jumlahTiket || 0} tiket lunas &bull; semua penyewa
            </p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setTimeout(() => window.print(), 100)} className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded text-sm font-bold">
              🖨️ Cetak
            </button>
            <button onClick={() => router.push('/dashboard-superadmin')} className="bg-gray-800 hover:bg-gray-700 text-white px-3 py-2 rounded text-sm font-bold border border-gray-700">
              &larr; Kembali
            </button>
          </div>
        </div>

        {/* PILIH PERIODE: HARIAN / BULANAN */}
        <div className="bg-gray-800 border border-gray-700 p-3 rounded-xl mb-4 flex flex-wrap items-center gap-3 print-hidden">
          <div className="flex rounded-md overflow-hidden border border-gray-600">
            <button
              onClick={() => setMode('harian')}
              className={`px-3 py-1.5 text-xs font-bold ${mode === 'harian' ? 'bg-red-600 text-white' : 'bg-gray-900 text-gray-300 hover:bg-gray-700'}`}
            >
              HARIAN
            </button>
            <button
              onClick={() => setMode('bulanan')}
              className={`px-3 py-1.5 text-xs font-bold ${mode === 'bulanan' ? 'bg-red-600 text-white' : 'bg-gray-900 text-gray-300 hover:bg-gray-700'}`}
            >
              BULANAN
            </button>
          </div>

          {mode === 'harian' ? (
            <label className="text-xs text-gray-300 flex items-center gap-2">
              Tanggal
              <input name="tanggal"
                type="date"
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="border border-gray-600 bg-gray-900 text-white rounded px-2 py-1 text-sm"
              />
            </label>
          ) : (
            <label className="text-xs text-gray-300 flex items-center gap-2">
              Bulan
              <input name="bulan"
                type="month"
                value={bulan}
                onChange={(e) => setBulan(e.target.value)}
                className="border border-gray-600 bg-gray-900 text-white rounded px-2 py-1 text-sm"
              />
            </label>
          )}

          <input name="cari" aria-label="Cari kapal atau penyewa"
            type="text"
            value={cari}
            onChange={(e) => setCari(e.target.value)}
            placeholder="Cari kapal / penyewa..."
            className="border border-gray-600 bg-gray-900 text-white rounded px-2 py-1 text-sm min-w-[170px]"
          />

          <button
            onClick={() => setRefresh((n) => n + 1)}
            disabled={loading}
            className="bg-gray-900 hover:bg-gray-700 disabled:opacity-50 text-white px-3 py-1.5 rounded text-xs font-bold border border-gray-600"
          >
            {loading ? 'Memuat...' : '↻ Muat ulang'}
          </button>

          <span className="text-[11px] text-gray-400 ml-auto">Semua angka dalam Rp (Rupiah)</span>
        </div>

        {hasil?.terpotong && (
          <p className="mb-3 text-xs text-amber-200 bg-amber-950 border border-amber-800 rounded p-2 print-hidden">
            Data terlalu banyak untuk sekali muat (batas pengaman 200.000 tiket).
          </p>
        )}

        {penyewaTampil.length === 0 && (
          <div className="bg-gray-800 border border-gray-700 rounded-xl p-8 text-center print-hidden">
            <p className="text-sm text-gray-300">
              {cari ? 'Tidak ada kapal/penyewa yang cocok dengan pencarian.' : 'Belum ada penjualan lunas pada periode ini.'}
            </p>
          </div>
        )}

        {penyewaTampil.length > 0 && (
          <div className="overflow-x-auto bg-gray-800 border border-red-800 rounded-xl print:bg-white print:border-gray-400">
            <table className="w-full text-[11px] md:text-xs border-collapse">
              <thead className="bg-gray-900 text-gray-300 print:bg-gray-100 print:text-black">
                <tr>
                  <th rowSpan={2} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center w-8">NO</th>
                  <th rowSpan={2} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-left min-w-[130px]">NAMA KAPAL</th>
                  <th colSpan={kolomUang} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center">PENJUALAN</th>
                  <th colSpan={kolomUang} className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center bg-red-950 print:bg-white">FEE</th>
                </tr>
                <tr>
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">OFFLINE QRIS</th>
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">OFFLINE CASH</th>
                  {adaLain && <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">OFFLINE LAIN</th>}
                  {saklarOnlineAktif && (
                    <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right">ONLINE</th>
                  )}
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">OFFLINE QRIS</th>
                  <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">OFFLINE CASH</th>
                  {adaLain && <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">OFFLINE LAIN</th>}
                  {saklarOnlineAktif && (
                    <th className="px-2 py-1 border border-gray-700 print:border-gray-400 text-right bg-red-950 print:bg-white">ONLINE</th>
                  )}
                </tr>
              </thead>

              <tbody>
                {penyewaTampil.map((blok) => (
                  <Fragment key={blok.operatorId}>
                    {/* Kepala penyewa: total semua kapalnya + tombol rincian penyewa */}
                    <tr
                      className={`bg-red-950/70 print:bg-gray-200 ${KELAS_BARIS_KLIK_GELAP}`}
                      onClick={() => router.push(urlRinci(blok.operatorId))}
                    >
                      <td colSpan={2} className="px-2 py-1.5 border border-gray-700 print:border-gray-400">
                        <span className="font-bold text-white print:text-black">🏢 {blok.namaPenyewa}</span>
                        <span className="block text-[10px] text-red-200 print:text-gray-700">
                          {/* Fee online hanya ditulis saat saklar "Koneksi
                              Penjualan Online" hidup (permintaan pemilik,
                              29 Des 2026). */}
                          Fee berlaku: offline {formatAngka(blok.feeOffline)}
                          {saklarOnlineAktif && <> &bull; online {formatAngka(blok.feeOnline)}</>} / tiket
                        </span>
                      </td>
                      <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                        <SelUang uang={blok.ringkas.qris} />
                      </td>
                      <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                        <SelUang uang={blok.ringkas.cash} />
                      </td>
                      {adaLain && (
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <SelUang uang={blok.ringkas.lain} />
                        </td>
                      )}
                      {saklarOnlineAktif && (
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <TotalKlik
                            onClick={() => router.push(urlRinci(blok.operatorId))}
                            judul={`Rincian penjualan ${blok.namaPenyewa}`}
                          >
                            <SelUang uang={blok.ringkas.online} />
                          </TotalKlik>
                        </td>
                      )}
                      <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                        <SelFee uang={blok.ringkas.qris} />
                      </td>
                      <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                        <SelFee uang={blok.ringkas.cash} />
                      </td>
                      {adaLain && (
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <SelFee uang={blok.ringkas.lain} warna="text-gray-300" />
                        </td>
                      )}
                      {saklarOnlineAktif && (
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <SelFee uang={blok.ringkas.online} />
                        </td>
                      )}
                    </tr>

                    {/* Baris per kapal */}
                    {blok.kapal.map((k, idx) => (
                      <tr
                        key={k.kunci}
                        className={`border-t border-gray-700 print:border-gray-300 ${KELAS_BARIS_KLIK_GELAP}`}
                        onClick={() => router.push(urlRinci(blok.operatorId, k.kapalId))}
                      >
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-center text-gray-400 print:text-gray-600">
                          {idx + 1}
                        </td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 font-medium text-white print:text-black">
                          {k.namaKapal}
                        </td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <SelUang uang={k.ringkas.qris} />
                        </td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <SelUang uang={k.ringkas.cash} />
                        </td>
                        {adaLain && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                            <SelUang uang={k.ringkas.lain} />
                          </td>
                        )}
                        {saklarOnlineAktif && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                            <TotalKlik
                              onClick={() => router.push(urlRinci(blok.operatorId, k.kapalId))}
                              judul={`Rincian penjualan ${k.namaKapal}`}
                            >
                              <SelUang uang={k.ringkas.online} />
                            </TotalKlik>
                          </td>
                        )}
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <SelFee uang={k.ringkas.qris} />
                        </td>
                        <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                          <SelFee uang={k.ringkas.cash} />
                        </td>
                        {adaLain && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                            <SelFee uang={k.ringkas.lain} warna="text-gray-300" />
                          </td>
                        )}
                        {saklarOnlineAktif && (
                          <td className="px-2 py-1.5 border border-gray-700 print:border-gray-400 text-right">
                            <SelFee uang={k.ringkas.online} />
                          </td>
                        )}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TOTAL SEMUA PENYEWA */}
        <div className="mt-3 bg-red-950 border border-red-700 rounded-xl p-3 print:bg-white print:border-gray-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="text-sm font-bold text-white print:text-black">
              TOTAL SEMUA PENYEWA &bull; {hasil?.jumlahTiket || 0} TIKET
            </p>
            <p className="text-xs text-red-200 print:text-gray-700">
              Penjualan {formatAngka(total?.semua.penjualan || 0)} &bull; Fee {formatAngka(total?.semua.fee || 0)}
            </p>
          </div>
          <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
              <p className="text-[10px] text-gray-400 print:text-gray-600">OFFLINE QRIS</p>
              <p className="font-bold text-white print:text-black">{formatAngka(total?.qris.tiket || 0)} tiket</p>
              <p className="text-gray-300 print:text-gray-700">Fee {formatAngka(total?.qris.fee || 0)}</p>
            </div>
            <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
              <p className="text-[10px] text-gray-400 print:text-gray-600">OFFLINE CASH</p>
              <p className="font-bold text-white print:text-black">{formatAngka(total?.cash.tiket || 0)} tiket</p>
              <p className="text-gray-300 print:text-gray-700">Fee {formatAngka(total?.cash.fee || 0)}</p>
            </div>
            {adaLain && (
              <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
                <p className="text-[10px] text-gray-400 print:text-gray-600">OFFLINE LAIN</p>
                <p className="font-bold text-white print:text-black">{formatAngka(total?.lain.tiket || 0)} tiket</p>
                <p className="text-gray-300 print:text-gray-700">Fee {formatAngka(total?.lain.fee || 0)}</p>
              </div>
            )}
            {saklarOnlineAktif && (
              <div className="bg-gray-900 rounded p-2 print:bg-white print:border print:border-gray-300">
                <p className="text-[10px] text-gray-400 print:text-gray-600">ONLINE</p>
                <p className="font-bold text-white print:text-black">{formatAngka(total?.online.tiket || 0)} tiket</p>
                <p className="text-amber-300 print:text-gray-700">Fee {formatAngka(total?.online.fee || 0)}</p>
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  )
}

