'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { idOperator, ambilOperatorKapal, cocokOperator } from '@/lib/tenant'
import { hitungBiayaBaris, muatPetaPenjual, netTampil } from '@/lib/laporanFee'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { kelompokMetodePesanan } from '@/lib/fee'
import { petaFeePenyewa } from '@/lib/feePenyewa'
import { ambilSemua, ambilSemuaIn } from '@/lib/ambilSemua'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import TombolUnduhCsv from '@/components/TombolUnduhCsv'
import { formatAngka } from '@/lib/periode'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import { dariHitung, KepalaGrupPenumpang, KepalaSubPenumpang, SelPenumpang } from '@/components/KolomPenumpang'
import { kosongPenumpang, tambahBaris, tambahPenumpang, type HitungPenumpang } from '@/lib/ringkasanPenumpang'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'

type RincianPenumpang = {
  id: string
  nama: string
  kursi: string
  kode_tiket: string
  harga: number
  metode_bayar: string
}

type LaporanPerJam = {
  /** Kunci baris: jam|kapal_id|rute_asal|rute_tujuan (satu baris = satu kapal+rute). */
  kunci: string
  jam: string
  nama_kapal: string
  rute: string
  total_terjual: number
  total_pendapatan: number
  total_cash: number
  total_qris: number
  total_fee_agen: number
  total_fee_platform: number
  total_fee_online: number
  total_net: number
  rincian: RincianPenumpang[]
  /** Komposisi DEWASA (L/P) / ANAK / BAYI untuk jam ini. */
  hitung: HitungPenumpang
}

export default function LaporanKasirPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [laporan, setLaporan] = useState<LaporanPerJam[]>([])
  const [tanggal, setTanggal] = useState('')

  const [kunciTerpilih, setKunciTerpilih] = useState<string | null>(null)
  const [printMode, setPrintMode] = useState<'rekap' | 'rincian'>('rekap')

  // Saklar pemilik: saat "Koneksi Penjualan Online" mati, kolom FEE ONLINE
  // disembunyikan — potongan online ditambahkan kembali ke NET lewat netTampil
  // supaya NET tetap cocok dengan kolom yang terlihat (permintaan pemilik,
  // 29 Des 2026).
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()

      if (!currentProfile) {
        const adminProfile = await getProfile()
        if (adminProfile) currentProfile = adminProfile
      }

      if (!currentProfile) {
        router.push('/login')
        return
      }

      const { data: dbProfile, error: dbError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', currentProfile.id)
        .single()

      if (dbError || !dbProfile) {
        setError('Gagal memvalidasi akun. Silakan login ulang.')
        setLoading(false)
        return
      }

      setProfile(dbProfile as Profile)
      setLoading(false)
    }
    init()
  }, [router])

  useEffect(() => {
    const today = new Date()
    const offset = today.getTimezoneOffset() * 60000
    const localDate = new Date(today.getTime() - offset).toISOString().split('T')[0]
    setTanggal(localDate)
  }, [])

  useEffect(() => {
    async function fetchLaporan() {
      if (!profile || !tanggal) return

      const operatorId = idOperator(profile)

      // 1. Ambil jadwal tanggal ini, lalu saring pemiliknya (data lama bisa
      //    operator_id NULL sehingga pemilik dilihat dari kapal).
      const { data: jadwalSemua, error: errJadwal } = await ambilSemua<any>((dari, sampai) =>
        supabase
          .from('jadwal')
          .select('id, harga, tanggal, jam_berangkat, rute_asal, rute_tujuan, kapal_id, operator_id, kapal:kapal_id(nama)')
          .eq('tanggal', tanggal)
          .eq('rute_asal', profile.lokasi)
          .order('id')
          .range(dari, sampai)
      )

      if (errJadwal) {
        setError('Gagal memuat jadwal: ' + errJadwal.message)
        return
      }

      const petaOperatorKapal = await ambilOperatorKapal(
        (jadwalSemua || []).map((j: any) => j.kapal_id)
      )
      const jadwalData = (jadwalSemua || []).filter((j: any) =>
        cocokOperator(j, operatorId, petaOperatorKapal)
      )

      if (jadwalData.length === 0) {
        setLaporan([])
        return
      }

      const jadwalIds = jadwalData.map(j => j.id)

      // 2. Ambil pesanan yang jadwal_id-nya ada di daftar jadwal di atas.
      //    Snapshot fee ikut dibaca; kalau kolomnya belum ada (DB lama), ulangi
      //    tanpa kolom fee supaya laporan tetap tampil.
      const kolomDasar = 'id, nama_penumpang, kode_tiket, jadwal_id, kursi_id, kanal, petugas_jual, is_balita, is_anak, jenis_kelamin'
      // ID jadwal bisa ratusan → dipotong + di-paging (bukan hanya 1.000 baris).
      const ambilPesanan = (kolom: string) =>
        ambilSemuaIn<any>(jadwalIds, (sebagian, dari, sampai) =>
          supabase
            .from('pesanan')
            .select(kolom)
            .eq('status', 'paid')
            .in('jadwal_id', sebagian) // KUNCI: Hanya pesanan dari jadwal milik operator ini
            .order('id')
            .range(dari, sampai)
        )

      let { data: pesananData, error: errPesanan } = await ambilPesanan(`${kolomDasar}, fee_agen, fee_platform`)
      if (errPesanan && /fee_agen|fee_platform|column|schema cache|does not exist/i.test(errPesanan.message || '')) {
        const ulang = await ambilPesanan(kolomDasar)
        pesananData = ulang.data
        errPesanan = ulang.error
      }

      if (errPesanan) {
        setError('Gagal memuat pesanan: ' + errPesanan.message)
        return
      }

      if (!pesananData || pesananData.length === 0) {
        setLaporan([])
        return
      }

      const pesananIds = pesananData.map((p: any) => p.id)
      const hasilBayar = await ambilSemuaIn<any>(pesananIds, (sebagian, dari, sampai) =>
        supabase
          .from('pembayaran')
          .select('pesanan_id, metode')
          .in('pesanan_id', sebagian)
          .order('id')
          .range(dari, sampai)
      )
      const pembayaranData = hasilBayar.data

      const metodeMap = new Map()
      pembayaranData?.forEach((p: any) => metodeMap.set(p.pesanan_id, p.metode))

      const kursiIds = pesananData.map((p: any) => p.kursi_id).filter(Boolean)
      const hasilKursi = await ambilSemuaIn<any>(kursiIds, (sebagian, dari, sampai) =>
        supabase
          .from('kursi')
          .select('id, nomor_kursi')
          .in('id', sebagian)
          .order('id')
          .range(dari, sampai)
      )
      const kursiData = hasilKursi.data

      const kursiMap = new Map(kursiData?.map(k => [k.id, k.nomor_kursi]) || [])
      const jadwalMap = new Map(jadwalData?.map(j => [j.id, j]) || [])

      const filteredData = pesananData.filter((p: any) => jadwalMap.has(p.jadwal_id))

      // Fee per tiket: fee agen (kanal agen) + fee platform offline penyewa.
      const petaPenjual = await muatPetaPenjual()
      const daftarFee = await petaFeePenyewa()
      const feePenyewa = new Map(daftarFee.map((p) => [p.id, p]))

      const groupedByJam: { [key: string]: LaporanPerJam } = {}

      filteredData.forEach((item: any) => {
        const jadwal = jadwalMap.get(item.jadwal_id)
        if (!jadwal) return

        const jam = jadwal.jam_berangkat.substring(0, 5)
        // KUNCI BARIS = jam + kapal + rute. Dulu hanya jam, sehingga kapal /
        // rute berbeda di jam yang sama tergabung jadi satu baris.
        const kunci = `${jam}|${jadwal.kapal_id || '-'}|${jadwal.rute_asal || '-'}|${jadwal.rute_tujuan || '-'}`

        if (!groupedByJam[kunci]) {
          groupedByJam[kunci] = {
            kunci,
            jam: jam,
            nama_kapal: jadwal.kapal?.nama || '-',
            rute: `${jadwal.rute_asal || '-'} - ${jadwal.rute_tujuan || '-'}`,
            total_terjual: 0,
            total_pendapatan: 0,
            total_cash: 0,
            total_qris: 0,
            total_fee_agen: 0,
            total_fee_platform: 0,
            total_fee_online: 0,
            total_net: 0,
            rincian: [],
            hitung: kosongPenumpang()
          }
        }

        const group = groupedByJam[kunci]
        // Komposisi penumpang dari SEMUA baris (bayi ikut), lalu bayi dilewati
        // untuk penumpang berbayar / pendapatan / fee.
        tambahBaris(group.hitung, item)

        // Balita gratis: tidak dihitung sebagai penumpang berbayar / pendapatan / fee.
        if (item.is_balita) return
        const harga = jadwal.harga || 0
        group.total_terjual += 1
        group.total_pendapatan += harga

        const pemilik = String(jadwal.operator_id || operatorId || profile.id)
        const biaya = hitungBiayaBaris(
          {
            kanal: item.kanal,
            harga,
            jam,
            petugas_jual: item.petugas_jual,
            fee_agen: item.fee_agen,
            fee_platform: item.fee_platform,
          },
          {
            namaPenjual: petaPenjual.namaPenjual,
            feeAgenBawaan: petaPenjual.feeAgenBawaan,
            feeOffline: feePenyewa.get(pemilik)?.offline || 0,
            feeOnline: feePenyewa.get(pemilik)?.online || 0,
            harga,
          }
        )
        group.total_fee_agen += biaya.feeAgen
        group.total_fee_platform += biaya.feePlatform
        group.total_fee_online += biaya.feeOnline
        group.total_net += biaya.net

        const metode = metodeMap.get(item.id) || '-'
        // Aturan bersama lib/fee: kanal 'online' SELALU QRIS (metode gateway
        // 'online_gopay'/'online_bni_va'/tanpa pembayaran). Tanpa ini penjualan
        // online tidak masuk kolom CASH maupun QRIS.
        const kelompokBayar = kelompokMetodePesanan(metode, item.kanal)
        const labelMetode = kelompokBayar === 'cash' ? 'Cash' : kelompokBayar === 'qris' ? 'QRIS' : metode

        if (kelompokBayar === 'cash') {
          group.total_cash += harga
        } else if (kelompokBayar === 'qris') {
          group.total_qris += harga
        }

        group.rincian.push({
          id: item.id,
          nama: item.nama_penumpang,
          kursi: kursiMap.get(item.kursi_id) || '-',
          kode_tiket: item.kode_tiket,
          harga: harga,
          metode_bayar: labelMetode
        })
      })

      const laporanArray = Object.values(groupedByJam).sort((a, b) =>
        a.jam.localeCompare(b.jam) || a.nama_kapal.localeCompare(b.nama_kapal) || a.rute.localeCompare(b.rute)
      )
      setLaporan(laporanArray)
    }

    fetchLaporan()
  }, [profile, tanggal])

  const handlePrint = (mode: 'rekap' | 'rincian') => {
    setPrintMode(mode)
    setTimeout(() => {
      window.print()
    }, 100)
  }

  if (loading) return <MemuatPenuh />
  if (error) return (
    <div className="min-h-screen bg-gray-100 p-6 flex justify-center items-center">
      <div className="bg-white p-8 rounded shadow max-w-md text-center">
        <h2 className="text-xl font-bold text-red-600 mb-4">Error</h2>
        <p className="text-gray-700 mb-6">{error}</p>
        <button onClick={() => router.push('/login')} className="bg-blue-600 text-white px-4 py-2 rounded">Login Ulang</button>
      </div>
    </div>
  )
  if (!profile) return null

  let labelRole = 'Operator'
  if (profile.role === 'petugas_loket') labelRole = 'Operator Loket'
  if (profile.role === 'petugas_mobile') labelRole = 'Operator Mobile'
  if (profile.role === 'terminal_keberangkatan') labelRole = 'Petugas Keberangkatan'
  if (profile.role === 'admin_utama') labelRole = 'Admin Utama'

  // Fee & net hanya untuk pemilik (Admin Utama) / Superadmin. Petugas tidak
  // boleh melihat potongan platform.
  const roleBersih = String(profile.role || '').trim().toLowerCase()
  const tampilkanFee = roleBersih === 'admin_utama' || roleBersih === 'superadmin'

  // NET yang DICETAK: petugas/loket tidak boleh melihat FEE PLTFRM, jadi
  // potongan platform tidak dikurangkan dari angka yang mereka lihat
  // (permintaan pemilik, 7 Des 2026). Potongan online ikut ditambahkan kembali
  // saat kolom FEE ONLINE disembunyikan (saklar mati) — lewat netTampil.
  const tampilFeeOnline = tampilkanFee && saklarOnlineAktif
  const netBaris = (net: number, feePlatform: number, feeOnline: number) =>
    netTampil({ net, feePlatform, feeOnline }, tampilkanFee, tampilFeeOnline)

  const grandTotal = laporan.reduce(
    (acc, curr) => ({
      penumpang: acc.penumpang + curr.total_terjual,
      cash: acc.cash + curr.total_cash,
      qris: acc.qris + curr.total_qris,
      pendapatan: acc.pendapatan + curr.total_pendapatan,
      agen: acc.agen + curr.total_fee_agen,
      platform: acc.platform + curr.total_fee_platform,
      online: acc.online + curr.total_fee_online,
      net: acc.net + curr.total_net,
    }),
    { penumpang: 0, cash: 0, qris: 0, pendapatan: 0, agen: 0, platform: 0, online: 0, net: 0 }
  )

  const dataTerpilih = laporan.find((l) => l.kunci === kunciTerpilih)
  const jamTerpilih = dataTerpilih?.jam || ''
  const kapalTerpilih = dataTerpilih?.nama_kapal || '-'

  // Komposisi penumpang seluruh hari (DEWASA L/P, ANAK, BAYI).
  const hitungTotal = laporan.reduce((acc, l) => tambahPenumpang(acc, l.hitung), kosongPenumpang())

  const potongKode = (kode: string) => {
    if (!kode) return '-'
    return kode.length > 6 ? `...${kode.slice(-6)}` : kode
  }

  const formatTanggal = (tgl: string) => {
    if (!tgl) return '-'
    const [year, month, day] = tgl.split('-')
    return `${day}/${month}/${year}`
  }

  const asal = profile?.lokasi || 'Tarakan'
  const tujuan = asal === 'Tarakan' ? 'Tanjung Selor' : 'Tarakan'
  const teksRute = `${asal} - ${tujuan}`

  return (
    <div className="min-h-screen bg-gray-100 p-6 print:p-0 print:bg-white">
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page { size: A4 portrait; margin: 15mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          .print-rekap-only { display: ${printMode === 'rekap' ? 'block' : 'none'} !important; }
          .print-rincian-only { display: ${printMode === 'rincian' ? 'block' : 'none'} !important; }
        }
      `}} />

      <div className="max-w-5xl mx-auto">

        <div className="flex justify-between items-start mb-6 print-hidden">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Laporan Penjualan</h1>
            <p className="text-sm text-gray-600">{profile.nama}</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            {/* Satuan uang cukup di bar biru tabel; di sini tidak perlu lagi
                supaya tidak tampil dobel. */}
            <button onClick={() => {
              if (profile.role === 'terminal_keberangkatan') router.push('/dashboard/keberangkatan')
              else router.push('/dashboard/loket-menu')
            }} className="text-sm text-blue-600 hover:underline">
              &larr; Kembali ke Menu
            </button>
          </div>
        </div>

        <div className="bg-white p-4 rounded shadow mb-6 flex items-center gap-4 print-hidden">
          <label htmlFor="tanggal" className="text-sm font-medium text-gray-700">Pilih Tanggal:</label>
          <input id="tanggal" 
            type="date" 
            value={tanggal}
            onChange={(e) => {
              setTanggal(e.target.value)
              setKunciTerpilih(null)
            }}
            className="border rounded px-3 py-2 text-sm text-gray-900"
          />
        </div>

        <div className="print-hidden">

          {!kunciTerpilih && (
            <div className="bg-white rounded shadow overflow-hidden">
              {laporan.length === 0 ? (
                <p className="p-6 text-center text-gray-600">Tidak ada penjualan di tanggal ini.</p>
              ) : (
                <>
                  <div className="bg-blue-600 px-4 py-3 flex justify-between items-center">
                    <div className="flex items-center gap-3">
                      <h2 className="text-white font-bold">Rekapan Laporan Penjualan</h2>
                      <span className="text-white font-medium text-sm">{teksRute}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-[9px] md:text-[11px] text-blue-100">Semua angka dalam Rp (Rupiah)</span>
                      <button onClick={() => handlePrint('rekap')} className="bg-white text-blue-700 px-3 py-1 rounded text-sm font-bold hover:bg-gray-100">🖨️ Cetak Rekap</button>
                    </div>
                  </div>
                  {/* Komposisi penumpang: DEWASA (L/P) / ANAK / BAYI. */}
                  <div className="px-4 py-3 border-b bg-gray-50">
                    <RingkasanPenumpang hitung={hitungTotal} className="max-w-[340px]" />
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-200 border-b text-center text-gray-900">
                      <tr>
                        <th className="px-4 py-3 border" rowSpan={2}>Jam / Kapal</th>
                        <KepalaGrupPenumpang kelas="px-4 py-3 border whitespace-nowrap" />
                        <th className="px-4 py-3 border" colSpan={3}>Penjualan</th>
                        {tampilkanFee && <th className="px-4 py-3 border" colSpan={3}>Potongan</th>}
                      </tr>
                      <tr>
                        <KepalaSubPenumpang kelas="px-4 py-3 border whitespace-nowrap" />
                        <th className="px-4 py-3 border">Cash</th>
                        <th className="px-4 py-3 border">Qris</th>
                        <th className="px-4 py-3 border">Total</th>
                        {tampilkanFee && (
                          <>
                            <th className="px-4 py-3 border">Fee Agen</th>
                            <th className="px-4 py-3 border">Fee Platform</th>
                            <th className="px-4 py-3 border">Net</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {laporan.map((l) => (
                        <tr
                          key={l.kunci}
                          className={`border-b last:border-0 text-center ${KELAS_BARIS_KLIK}`}
                          onClick={() => setKunciTerpilih(l.jam)}
                        >
                          <td className="px-4 py-3 font-bold text-gray-900 text-left leading-tight whitespace-nowrap">
                            <div>{l.jam}</div>
                            <div className="text-[10px] font-normal text-gray-600">{l.nama_kapal} &middot; {l.rute}</div>
                          </td>
                          <SelPenumpang angka={dariHitung(l.hitung)} kelas="px-4 py-3" />
                          <td className="px-4 py-3 text-right text-gray-900">{formatAngka(l.total_cash)}</td>
                          <td className="px-4 py-3 text-right text-gray-900">{formatAngka(l.total_qris)}</td>
                          <td className="px-4 py-3 text-right font-bold text-gray-900">
                            <TotalKlik
                              onClick={() => setKunciTerpilih(l.jam)}
                              judul={`Rincian jam ${l.jam} - ${l.nama_kapal}`}
                            >
                              {formatAngka(l.total_pendapatan)}
                            </TotalKlik>
                          </td>
                          {tampilkanFee && (
                            <>
                              <td className="px-4 py-3 text-right text-gray-700">{formatAngka(l.total_fee_agen)}</td>
                              <td className="px-4 py-3 text-right text-gray-700">{formatAngka(l.total_fee_platform)}</td>
                              <td className="px-4 py-3 text-right font-bold text-green-700">{formatAngka(netBaris(l.total_net, l.total_fee_platform, l.total_fee_online))}</td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-blue-600 text-white font-bold text-center">
                      <tr>
                        <td className="px-4 py-3 border">TOTAL</td>
                        <SelPenumpang
                          angka={dariHitung(hitungTotal)}
                          kelas="px-4 py-3 border"
                          kelasDewasa=""
                          kelasAnak=""
                          kelasBayi=""
                          kelasTotal=""
                        />
                        <td className="px-4 py-3 border text-right">{formatAngka(grandTotal.cash)}</td>
                        <td className="px-4 py-3 border text-right">{formatAngka(grandTotal.qris)}</td>
                        <td className="px-4 py-3 border text-right">{formatAngka(grandTotal.pendapatan)}</td>
                        {tampilkanFee && (
                          <>
                            <td className="px-4 py-3 border text-right">{formatAngka(grandTotal.agen)}</td>
                            <td className="px-4 py-3 border text-right">{formatAngka(grandTotal.platform)}</td>
                            <td className="px-4 py-3 border text-right">{formatAngka(netBaris(grandTotal.net, grandTotal.platform, grandTotal.online))}</td>
                          </>
                        )}
                      </tr>
                    </tfoot>
                  </table>
                </>
              )}
            </div>
          )}

          {kunciTerpilih && dataTerpilih && (
            <div className="bg-white rounded shadow overflow-hidden">
              <div className="bg-blue-600 px-4 py-3 flex justify-between items-center">
                <div className="flex items-center gap-3">
                  <h2 className="text-white font-bold">Rincian Laporan Penjualan - Jam {jamTerpilih} &middot; {kapalTerpilih}</h2>
                  <span className="text-white font-medium text-sm">{dataTerpilih.rute}</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-[9px] md:text-[11px] text-blue-100 self-center">Semua angka dalam Rp (Rupiah)</span>
                  <button onClick={() => handlePrint('rincian')} className="bg-white text-blue-700 px-3 py-1 rounded text-sm font-bold hover:bg-gray-100">🖨️ Cetak Rincian</button>
                  <TombolUnduhCsv
                    nama={`rincian-kasir-${tanggal}-${jamTerpilih}-${kapalTerpilih.replace(/\s+/g, '-')}`}
                    kolom={[
                      { judul: 'Nama', nilai: (d: RincianPenumpang) => d.nama },
                      { judul: 'Kursi', nilai: (d: RincianPenumpang) => d.kursi },
                      { judul: 'Kode Tiket', nilai: (d: RincianPenumpang) => d.kode_tiket },
                      { judul: 'Metode', nilai: (d: RincianPenumpang) => d.metode_bayar },
                      { judul: 'Cash', nilai: (d: RincianPenumpang) => (d.metode_bayar === 'Cash' ? d.harga : 0) },
                      { judul: 'QRIS', nilai: (d: RincianPenumpang) => (d.metode_bayar === 'QRIS' ? d.harga : 0) },
                      { judul: 'Total', nilai: (d: RincianPenumpang) => d.harga },
                    ]}
                    baris={dataTerpilih.rincian}
                  />
                  <button onClick={() => setKunciTerpilih(null)} className="bg-blue-700 text-white px-3 py-1 rounded text-sm hover:bg-blue-800">&larr; Kembali</button>
                </div>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-gray-200 border-b text-center text-gray-900">
                  <tr>
                    <th className="px-2 py-3 border w-10" rowSpan={2}>No</th>
                    <th className="px-4 py-3 border text-center" rowSpan={2}>Nama / Kursi</th>
                    <th className="px-4 py-3 border" rowSpan={2}>Kode Tiket</th>
                    <th className="px-4 py-3 border" colSpan={3}>Penjualan</th>
                  </tr>
                  <tr>
                    <th className="px-4 py-3 border">Cash</th>
                    <th className="px-4 py-3 border">Qris</th>
                    <th className="px-4 py-3 border">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {dataTerpilih.rincian.map((d, idx) => {
                    const isCash = d.metode_bayar === 'Cash';
                    const isQris = d.metode_bayar === 'QRIS';
                    return (
                      <tr key={d.id} className="border-b last:border-0 hover:bg-gray-50 text-center">
                        <td className="px-2 py-3 text-gray-900 font-bold">{idx + 1}</td>
                        <td className="px-4 py-3 font-bold text-gray-900 text-center">{d.nama} / {d.kursi}</td>
                        <td className="px-4 py-3 font-mono text-gray-800">{potongKode(d.kode_tiket)}</td>
                        <td className="px-4 py-3 text-right text-gray-900">{isCash ? formatAngka(d.harga) : '-'}</td>
                        <td className="px-4 py-3 text-right text-gray-900">{isQris ? formatAngka(d.harga) : '-'}</td>
                        <td className="px-4 py-3 text-right font-bold text-gray-900">{formatAngka(d.harga)}</td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot className="bg-blue-600 text-white font-bold text-center">
                  <tr>
                    <td colSpan={3} className="px-4 py-3 border text-right">TOTAL</td>
                    <td className="px-4 py-3 border text-right">{formatAngka(dataTerpilih.total_cash)}</td>
                    <td className="px-4 py-3 border text-right">{formatAngka(dataTerpilih.total_qris)}</td>
                    <td className="px-4 py-3 border text-right">{formatAngka(dataTerpilih.total_pendapatan)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        <div className="hidden print-rekap-only">
          <div className="mb-4">
            <JudulCetak>Rekapan Laporan Penjualan {teksRute}</JudulCetak>
            {/* Kotak TOTAL PENUMPANG di sisi KANAN kepala; catatan satuan uang
                menempel tepat di atas tabel (koreksi pemilik, 7 Des 2026). */}
            <div className="mt-4 flex items-start justify-between gap-6 text-left">
              <div className="text-sm grid grid-cols-[100px_10px_1fr] gap-y-1">
                <span>Petugas</span><span>:</span><span>{profile.nama}</span>
                <span>Tanggal</span><span>:</span><span>{formatTanggal(tanggal)}</span>
                <span>Rute</span><span>:</span><span>{teksRute}</span>
              </div>
              <RingkasanPenumpang hitung={hitungTotal} className="shrink-0" />
            </div>
          </div>
          {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
          <SatuanRupiah />
          <table className="w-full text-sm border-collapse border border-gray-400">
            <thead>
              <tr className="bg-gray-200 text-center text-gray-900">
                <th className="border border-gray-400 px-2 py-2" rowSpan={2}>Jam</th>
                <th className="border border-gray-400 px-2 py-2" rowSpan={2}>Kapal</th>
                <KepalaGrupPenumpang kelas="border border-gray-400 px-2 py-2 whitespace-nowrap" />
                <th className="border border-gray-400 px-2 py-2" colSpan={3}>Penjualan</th>
                {tampilkanFee && <th className="border border-gray-400 px-2 py-2" colSpan={3}>Potongan</th>}
              </tr>
              <tr className="bg-gray-200 text-center text-gray-900">
                <KepalaSubPenumpang kelas="border border-gray-400 px-2 py-1 whitespace-nowrap" />
                <th className="border border-gray-400 px-2 py-1">Cash</th>
                <th className="border border-gray-400 px-2 py-1">Qris</th>
                <th className="border border-gray-400 px-2 py-1">Total</th>
                {tampilkanFee && (
                  <>
                    <th className="border border-gray-400 px-2 py-1">Fee Agen</th>
                    <th className="border border-gray-400 px-2 py-1">Fee Platform</th>
                    <th className="border border-gray-400 px-2 py-1">Net</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {laporan.map((l) => (
                <tr key={l.kunci} className="text-center text-gray-900">
                  <td className="border border-gray-400 px-2 py-1 font-bold whitespace-nowrap">{l.jam}</td>
                  <td className="border border-gray-400 px-2 py-1 whitespace-nowrap">{l.nama_kapal}</td>
                  <SelPenumpang angka={dariHitung(l.hitung)} kelas="border border-gray-400 px-2 py-1" />
                  <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(l.total_cash)}</td>
                  <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(l.total_qris)}</td>
                  <td className="border border-gray-400 px-2 py-1 text-right font-bold">{formatAngka(l.total_pendapatan)}</td>
                  {tampilkanFee && (
                    <>
                      <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(l.total_fee_agen)}</td>
                      <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(l.total_fee_platform)}</td>
                      <td className="border border-gray-400 px-2 py-1 text-right font-bold">{formatAngka(netBaris(l.total_net, l.total_fee_platform, l.total_fee_online))}</td>
                    </>
                  )}
                </tr>
              ))}
              <tr className="font-bold bg-gray-300 text-center text-gray-900">
                <td className="border border-gray-400 px-2 py-1" colSpan={2}>TOTAL</td>
                <SelPenumpang
                  angka={dariHitung(hitungTotal)}
                  kelas="border border-gray-400 px-2 py-1"
                  kelasDewasa=""
                  kelasAnak=""
                  kelasBayi=""
                  kelasTotal=""
                />
                <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.cash)}</td>
                <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.qris)}</td>
                <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.pendapatan)}</td>
                {tampilkanFee && (
                  <>
                    <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.agen)}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.platform)}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(netBaris(grandTotal.net, grandTotal.platform, grandTotal.online))}</td>
                  </>
                )}
              </tr>
            </tbody>
          </table>
        </div>

        {dataTerpilih && (
          <div className="hidden print-rincian-only">
            <div className="text-center mb-6">
              <JudulCetak>Rincian Laporan Penjualan {teksRute}</JudulCetak>
              <div className="text-sm text-left mt-4 grid grid-cols-[100px_10px_1fr] gap-y-1">
                <span>Petugas</span><span>:</span><span>{profile.nama}</span>
                <span>Tanggal</span><span>:</span><span>{formatTanggal(tanggal)}</span>
                <span>Rute</span><span>:</span><span>{dataTerpilih.rute}</span>
                <span>Kapal</span><span>:</span><span>{kapalTerpilih}</span>
                <span>Jam</span><span>:</span><span>{jamTerpilih}</span>
              </div>
            </div>
            {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
            <SatuanRupiah />
            <table className="w-full text-sm border-collapse border border-gray-400">
              <thead>
                <tr className="bg-gray-200 text-center text-gray-900">
                  <th className="border border-gray-400 px-2 py-2 w-10" rowSpan={2}>No</th>
                  <th className="border border-gray-400 px-2 py-2 text-center" rowSpan={2}>Nama / Kursi</th>
                  <th className="border border-gray-400 px-2 py-2" rowSpan={2}>Kode Tiket</th>
                  <th className="border border-gray-400 px-2 py-2" colSpan={3}>Penjualan</th>
                </tr>
                <tr className="bg-gray-200 text-center text-gray-900">
                  <th className="border border-gray-400 px-2 py-1">Cash</th>
                  <th className="border border-gray-400 px-2 py-1">Qris</th>
                  <th className="border border-gray-400 px-2 py-1">Total</th>
                </tr>
              </thead>
              <tbody>
                {dataTerpilih.rincian.map((d, idx) => {
                  const isCash = d.metode_bayar === 'Cash';
                  const isQris = d.metode_bayar === 'QRIS';
                  return (
                    <tr key={d.id} className="text-center text-gray-900">
                      <td className="border border-gray-400 px-2 py-1">{idx + 1}</td>
                      <td className="border border-gray-400 px-2 py-1 text-center font-bold">{d.nama} / {d.kursi}</td>
                      <td className="border border-gray-400 px-2 py-1 font-mono text-xs">{potongKode(d.kode_tiket)}</td>
                      <td className="border border-gray-400 px-2 py-1 text-right">{isCash ? formatAngka(d.harga) : '-'}</td>
                      <td className="border border-gray-400 px-2 py-1 text-right">{isQris ? formatAngka(d.harga) : '-'}</td>
                      <td className="border border-gray-400 px-2 py-1 text-right font-bold">{formatAngka(d.harga)}</td>
                    </tr>
                  )
                })}
                <tr className="font-bold bg-gray-300 text-center text-gray-900">
                  <td colSpan={3} className="border border-gray-400 px-2 py-1 text-right">TOTAL</td>
                  <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(dataTerpilih.total_cash)}</td>
                  <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(dataTerpilih.total_qris)}</td>
                  <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(dataTerpilih.total_pendapatan)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

      </div>
    </div>
  )
}