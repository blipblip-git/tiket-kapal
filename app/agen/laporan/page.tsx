'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getOperatorSession, type Profile } from '@/lib/supabase'
import { ambilSemua } from '@/lib/ambilSemua'
import SpinWarna from '@/components/SpinWarna'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import RingkasanPenumpang from '@/components/RingkasanPenumpang'
import {
  KepalaGrupPenumpang,
  KepalaSubPenumpang,
  SelPenumpang,
  type AngkaPenumpang
} from '@/components/KolomPenumpang'
import { hitungPenumpang, kategoriBaris } from '@/lib/ringkasanPenumpang'
import { formatAngka } from '@/lib/periode'
import { cocokPenjual, identitasProfil } from '@/lib/laporanFee'
import { kelompokMetodePesanan } from '@/lib/fee'
import { TotalKlik, PetunjukKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'

type LaporanDetail = {
  id: string
  nama_penumpang: string
  kursi: string
  kode_tiket: string
  metode: string
  harga: number
  is_balita: boolean
  /** true = ANAK (> 3 th): bayar penuh & punya kursi sendiri. */
  is_anak: boolean
  /** 'L' / 'P' dari form penjualan (untuk ringkasan DEWASA L/P). */
  jenis_kelamin: string | null
}

type LaporanJam = {
  /** Kunci baris: jam|kapal_id|rute_asal|rute_tujuan (satu baris = satu kapal+rute). */
  kunci: string
  jam: string
  nama_kapal: string
  rute: string
  /** TOTAL PENUMPANG = DEWASA (L+P) + ANAK + BAYI (bayi gratis ikut). */
  total_penumpang: number
  total_dewasa: number
  total_dewasa_l: number
  total_dewasa_p: number
  /** ANAK (> 3 th): bayar penuh, kursi sendiri. */
  total_anak: number
  /** BAYI (< 3 th): gratis, dipangku (kolom "< 3Th"). */
  total_balita: number
  total_cash: number
  total_qris: number
  total_pendapatan: number
  detail: LaporanDetail[]
}

export default function LaporanAgenPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [tanggal, setTanggal] = useState('')
  
  const [laporan, setLaporan] = useState<LaporanJam[]>([])
  const [kunciTerpilih, setKunciTerpilih] = useState<string | null>(null)
  const [printMode, setPrintMode] = useState<'rekap' | 'rincian'>('rekap')

  useEffect(() => {
    const sesi = getOperatorSession()
    if (!sesi) {
      router.push('/login')
      return
    }
    setProfile(sesi)
    
    const d = new Date()
    const offset = d.getTimezoneOffset()
    const localDate = new Date(d.getTime() - offset * 60 * 1000)
    setTanggal(localDate.toISOString().split('T')[0])
  }, [router])

  useEffect(() => {
    if (profile && tanggal) {
      loadLaporan()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, tanggal])

  async function loadLaporan() {
    if (!profile) return
    setLoading(true)

    // ===== PENYARINGAN PENJUAL (V-AGENLAPOR1) =====
    // `pesanan.petugas_jual` TIDAK diisi email: form jual agen menulis
    // `profile.nomor_hp || profile.email` (lihat app/agen/loket-jual/page.tsx),
    // dan form petugas menulis `nomor_hp || email || nama`. Dulu halaman ini
    // memakai `.eq('petugas_jual', profile.email)` sehingga akun agen yang punya
    // nomor HP (praktis SEMUA agen) selalu mendapat 0 baris → tampil "Tidak ada
    // penjualan di tanggal ini" padahal Laporan Fee Harian menampilkan tiketnya.
    // Sekarang dipakai aturan identitas yang sama dengan Laporan Fee
    // (nama / email / nomor HP + variasi 62/0 lewat lib/laporanFee.ts).
    const identitas = identitasProfil(profile)
    const lokasi = String(profile.lokasi || '').trim()

    const { data, error } = await ambilSemua<any>((dari, sampai) =>
      supabase
        .from('pesanan')
        .select(`
          id, nama_penumpang, kode_tiket, is_balita, is_anak, jenis_kelamin, petugas_jual, created_at,
          jadwal:jadwal_id!inner (harga, rute_asal, rute_tujuan, jam_berangkat, tanggal, kapal_id, kapal:kapal_id(nama)),
          kursi:kursi_id (nomor_kursi),
          pembayaran:pembayaran (metode)
        `)
        .eq('status', 'paid')
        .eq('kanal', 'agen') // sama dengan Laporan Fee: penjualan lewat menu agen
        .eq('jadwal.tanggal', tanggal)
        // Rute TIDAK disaring di SQL: lokasi agen dibandingkan di sisi klien
        // (tanpa beda huruf besar/kecil & spasi). `.eq('jadwal.rute_asal')` di
        // server membuat laporan kosong kalau tulisan lokasi agen dan
        // `jadwal.rute_asal` sedikit berbeda.
        .order('created_at', { ascending: true })
        .order('id') // tie-break: paging tidak melewatkan baris berjam sama
        .range(dari, sampai)
    )

    if (error) {
      console.error('Gagal load laporan:', error)
      setLoading(false)
      return
    }

    const filteredData = data.filter((item: any) => {
      if (!item.jadwal) return false
      if (String(item.jadwal.tanggal || '').slice(0, 10) !== tanggal) return false
      if (lokasi && String(item.jadwal.rute_asal || '').trim().toLowerCase() !== lokasi.toLowerCase()) {
        return false
      }
      return cocokPenjual(item.petugas_jual, identitas)
    })

    const grouped: Record<string, LaporanJam> = {}

    filteredData.forEach((item: any) => {
      const jadwal = item.jadwal || {}
      const jamStr = jadwal.jam_berangkat ? String(jadwal.jam_berangkat).slice(0, 5) : '00:00'
      // KUNCI BARIS = jam + kapal + rute. Dulu hanya jam, sehingga dua kapal /
      // rute berbeda di jam yang sama tergabung jadi satu baris.
      const kunci = `${jamStr}|${jadwal.kapal_id || '-'}|${jadwal.rute_asal || '-'}|${jadwal.rute_tujuan || '-'}`
      
      const hargaAsli = jadwal.harga || 0
      const harga = item.is_balita ? 0 : hargaAsli
      const kursi = item.kursi?.nomor_kursi || '-'
      
      let metode = 'cash'
      if (Array.isArray(item.pembayaran) && item.pembayaran.length > 0) {
        metode = item.pembayaran[0].metode
      } else if (item.pembayaran && item.pembayaran.metode) {
        metode = item.pembayaran.metode
      }

      if (!grouped[kunci]) {
        grouped[kunci] = {
          kunci,
          jam: jamStr,
          nama_kapal: jadwal.kapal?.nama || '-',
          rute: `${jadwal.rute_asal || '-'} - ${jadwal.rute_tujuan || '-'}`,
          total_penumpang: 0,
          total_dewasa: 0,
          total_dewasa_l: 0,
          total_dewasa_p: 0,
          total_anak: 0,
          total_balita: 0,
          total_cash: 0,
          total_qris: 0,
          total_pendapatan: 0,
          detail: [],
        }
      }

      // Komposisi penumpang: SEMUA penumpang dihitung (bayi gratis ikut) supaya
      // kolom DEWASA/ANAK sama dengan laporan admin & petugas.
      const kategori = kategoriBaris(item)
      const jk = String(item.jenis_kelamin || '').trim().toUpperCase()
      if (kategori === 'bayi') {
        grouped[kunci].total_balita += 1
      } else if (kategori === 'anak') {
        grouped[kunci].total_anak += 1
      } else {
        grouped[kunci].total_dewasa += 1
        if (jk === 'L') grouped[kunci].total_dewasa_l += 1
        else if (jk === 'P') grouped[kunci].total_dewasa_p += 1
      }
      grouped[kunci].total_penumpang =
        grouped[kunci].total_dewasa + grouped[kunci].total_anak + grouped[kunci].total_balita
      
      grouped[kunci].total_pendapatan += harga
      
      // Aturan bersama lib/fee: kanal 'online' selalu QRIS (metode gateway
      // 'online_gopay'/'online_bni_va'/tanpa pembayaran).
      const kelompokBayar = kelompokMetodePesanan(metode, item.kanal)
      if (kelompokBayar === 'cash') {
        grouped[kunci].total_cash += harga
      } else if (kelompokBayar === 'qris') {
        grouped[kunci].total_qris += harga
      }

      grouped[kunci].detail.push({
        id: item.id,
        nama_penumpang: item.nama_penumpang,
        kursi,
        kode_tiket: item.kode_tiket,
        metode,
        harga: harga,
        is_balita: item.is_balita || false,
        is_anak: item.is_anak === true || (!item.is_balita && /^ANK-/i.test(String(item.kode_tiket || ''))),
        jenis_kelamin: item.jenis_kelamin || null,
      })
    })

    const sorted = Object.values(grouped).sort((a, b) =>
      a.jam.localeCompare(b.jam) || a.nama_kapal.localeCompare(b.nama_kapal) || a.rute.localeCompare(b.rute)
    )
    setLaporan(sorted)
    setLoading(false)
  }

  const handlePrint = (mode: 'rekap' | 'rincian') => {
    setPrintMode(mode)
    setTimeout(() => window.print(), 100)
  }

  const grandTotal = laporan.reduce(
    (acc, curr) => ({
      penumpang: acc.penumpang + curr.total_penumpang,
      dewasa: acc.dewasa + curr.total_dewasa,
      dewasaL: acc.dewasaL + curr.total_dewasa_l,
      dewasaP: acc.dewasaP + curr.total_dewasa_p,
      anak: acc.anak + curr.total_anak,
      balita: acc.balita + curr.total_balita,
      cash: acc.cash + curr.total_cash,
      qris: acc.qris + curr.total_qris,
      pendapatan: acc.pendapatan + curr.total_pendapatan,
    }),
    { penumpang: 0, dewasa: 0, dewasaL: 0, dewasaP: 0, anak: 0, balita: 0, cash: 0, qris: 0, pendapatan: 0 }
  )

  // Angka 6 kolom komposisi penumpang (DEWASA L/P/T lalu ANAK > 3Th/< 3Th/T).
  const angkaJam = (l: LaporanJam): AngkaPenumpang => ({
    dewasaL: l.total_dewasa_l,
    dewasaP: l.total_dewasa_p,
    dewasaT: l.total_dewasa,
    anak: l.total_anak,
    bayi: l.total_balita
  })
  const angkaTotal: AngkaPenumpang = {
    dewasaL: grandTotal.dewasaL,
    dewasaP: grandTotal.dewasaP,
    dewasaT: grandTotal.dewasa,
    anak: grandTotal.anak,
    bayi: grandTotal.balita
  }
  // Komposisi seluruh hari untuk kotak TOTAL PENUMPANG di cetakan rekap.
  const hitungTotalAgen = {
    dewasaL: grandTotal.dewasaL,
    dewasaP: grandTotal.dewasaP,
    dewasaLain: Math.max(grandTotal.dewasa - grandTotal.dewasaL - grandTotal.dewasaP, 0),
    anak: grandTotal.anak,
    bayi: grandTotal.balita
  }

  const dataTerpilih = laporan.find((l) => l.kunci === kunciTerpilih)
  const jamTerpilih = dataTerpilih?.jam || ''

  // Kode tiket ditampilkan UTUH (TKT-1796014938212-A0-523) supaya sama dengan
  // yang tercetak di etiket. Dulu hanya 6 karakter terakhir (mis. "A0-523")
  // sehingga petugas tidak bisa mencocokkan laporan dengan etiket.
  const potongKode = (kode: string) => (kode ? kode : '-')

  const formatTanggal = (tgl: string) => {
    if (!tgl) return '-'
    const [year, month, day] = tgl.split('-')
    return `${day}/${month}/${year}`
  }

  const asal = profile?.lokasi || 'Tarakan'
  const tujuan = asal === 'Tarakan' ? 'Tanjung Selor' : 'Tarakan'
  const teksRute = `${asal} - ${tujuan}`

  // Komposisi penumpang rincian (L/P/ANAK/BAYI) — satu aturan dengan laporan lain.
  const hitungRincian = hitungPenumpang(dataTerpilih ? dataTerpilih.detail : [])
  const jmlDewasa = hitungRincian.dewasaL + hitungRincian.dewasaP + hitungRincian.dewasaLain
  const jmlAnak = hitungRincian.anak
  const jmlBalita = hitungRincian.bayi
  // Dewasa L/P: penumpang dewasa tanpa jenis kelamin dihitung L supaya
  // L + P selalu = jmlDewasa.
  const jmlDewasaP = hitungRincian.dewasaP
  const jmlDewasaL = jmlDewasa - jmlDewasaP

  return (
    <div className="min-h-[100dvh] w-full bg-gray-100 flex flex-col print:min-h-0 print:bg-white print:block">
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page { size: A4 portrait; margin: 15mm; }
          body { background: white; margin: 0; }
          .print-hidden { display: none !important; }
          .print-rekap-only { display: ${printMode === 'rekap' ? 'block' : 'none'} !important; }
          .print-rincian-only { display: ${printMode === 'rincian' ? 'block' : 'none'} !important; }
          
          html, body {
            height: auto !important;
            overflow: visible !important;
          }
          
          table { font-size: 9px !important; }
          th, td { padding: 2px 4px !important; }
          tr { page-break-inside: avoid; }
          table { page-break-inside: auto; }
          h1 { font-size: 14px !important; margin-bottom: 8px !important; }
        }
      `}} />

      {/* HEADER (Fixed) */}
      <div className="flex-shrink-0 bg-white shadow-sm z-10 p-4 print-hidden">
        <div className="max-w-md md:max-w-5xl mx-auto">
          <div className="flex justify-between items-start mb-3">
            <div>
              <h1 className="text-lg md:text-2xl font-bold text-gray-900 leading-tight">Laporan Penjualan</h1>
              <p className="text-xs md:text-sm text-gray-600 mt-0.5">{profile?.nama}</p>
            </div>
            <button onClick={() => router.push('/dashboard/agen')} className="text-[10px] md:text-sm text-blue-600 hover:underline bg-gray-50 px-2 py-1 md:px-3 md:py-1.5 rounded border border-gray-200 mt-1">
              &larr; Kembali
            </button>
          </div>

          <div className="bg-gray-50 border border-gray-200 p-2 md:p-3 rounded-lg">
            <label htmlFor="tanggal" className="block text-[10px] md:text-sm font-bold text-gray-700 mb-1">Pilih Tanggal</label>
            <input id="tanggal"
              type="date"
              value={tanggal}
              onChange={(e) => {
                setTanggal(e.target.value)
                setKunciTerpilih(null)
              }}
              className="w-full border border-gray-300 rounded-md px-2 py-1.5 md:py-2 text-xs md:text-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>
      </div>

      {/* AREA TENGAH: ikut halaman (bukan kotak gulir sendiri) supaya di HP
          laporan bisa dinaikkan/diturunkan dan bagian bawahnya tidak terpotong. */}
      <div className="w-full p-3 md:p-6 print-hidden">
        <div className="max-w-md md:max-w-5xl mx-auto">
          
          {!kunciTerpilih && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden flex flex-col">
              {loading ? (
                <div className="flex justify-center py-4"><SpinWarna ukuran={28} teks="Memuat data..." /></div>
              ) : laporan.length === 0 ? (
                <p className="p-4 text-center text-gray-600 text-xs md:text-base">Tidak ada penjualan di tanggal ini.</p>
              ) : (
                <>
                  <div className="bg-blue-600 px-3 py-2 md:px-4 md:py-3 flex justify-between items-center flex-wrap gap-2 flex-shrink-0">
                    <h2 className="text-white font-bold text-[10px] md:text-base">Rekapan Penjualan</h2>
                    <span className="text-white font-medium text-[9px] md:text-sm">{teksRute}</span>
                    <div className="flex items-center gap-1 md:gap-2">
                      <span className="text-[9px] md:text-[11px] text-blue-100">Semua angka dalam Rp (Rupiah)</span>
                      <button onClick={() => handlePrint('rekap')} className="bg-white text-blue-700 px-2 py-0.5 md:px-4 md:py-1.5 rounded text-[9px] md:text-sm font-bold hover:bg-gray-100">🖨️ Cetak</button>
                    </div>
                  </div>
                  
                  <div className="overflow-x-auto">
                    <div className="px-2 py-1 print-hidden"><PetunjukKlik /></div>
                    <table className="w-full text-[9px] md:text-sm">
                      <thead className="bg-gray-200 border-b text-center text-gray-900">
                        <tr>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 w-10 md:w-auto" rowSpan={2}>Jam</th>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap" rowSpan={2}>Kapal</th>
                          <KepalaGrupPenumpang kelas="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap" />
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300" colSpan={3}>Penjualan</th>
                        </tr>
                        <tr>
                          <KepalaSubPenumpang kelas="px-1 py-1 md:px-2 md:py-1 border border-gray-300 whitespace-nowrap" />
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Cash</th>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Qris</th>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Penjualan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {laporan.map((l) => (
                          <tr
                            key={l.kunci}
                            className={`border-b last:border-0 text-center ${KELAS_BARIS_KLIK}`}
                            onClick={() => setKunciTerpilih(l.kunci)}
                          >
                            <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-gray-900 border border-gray-300">{l.jam}</td>
                            <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 border border-gray-300">
                              <span className="font-bold">{l.nama_kapal}</span>
                              <span className="block text-[8px] md:text-[11px] text-gray-500">{l.rute}</span>
                            </td>
                            <SelPenumpang
                              angka={angkaJam(l)}
                              kelas="px-1 py-1 md:px-2 md:py-1 border border-gray-300"
                              kelasDewasa="text-blue-600 font-bold"
                              kelasAnak="text-amber-600 font-bold"
                              kelasBayi="text-emerald-600 font-bold"
                            />
                            <td className="px-1 py-1 md:px-4 md:py-2 text-gray-700 border border-gray-300 text-right">{formatAngka(l.total_cash)}</td>
                            <td className="px-1 py-1 md:px-4 md:py-2 text-gray-700 border border-gray-300 text-right">{formatAngka(l.total_qris)}</td>
                            <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-gray-900 border border-gray-300 text-right">
                              <TotalKlik
                                onClick={() => setKunciTerpilih(l.kunci)}
                                judul={`Rincian jam ${l.jam} - ${l.nama_kapal}`}
                              >
                                {formatAngka(l.total_pendapatan)}
                              </TotalKlik>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-blue-600 text-white font-bold text-center">
                        <tr>
                          <td colSpan={2} className="px-1 py-1 md:px-4 md:py-2 border border-blue-700">TOTAL</td>
                          <SelPenumpang
                            angka={angkaTotal}
                            kelas="px-1 py-1 md:px-2 md:py-1 border border-blue-700"
                            kelasDewasa=""
                            kelasAnak=""
                            kelasBayi=""
                            kelasTotal=""
                          />
                          <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">{formatAngka(grandTotal.cash)}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">{formatAngka(grandTotal.qris)}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">{formatAngka(grandTotal.pendapatan)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {kunciTerpilih && dataTerpilih && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
              <div className="bg-blue-600 px-3 py-2 md:px-4 md:py-3 flex justify-between items-center flex-wrap gap-2">
                <div>
                  <h2 className="text-white font-bold text-[10px] md:text-base">Rincian Jam {jamTerpilih} &middot; {dataTerpilih.nama_kapal}</h2>
                  {/* Dua baris: TOTAL PENUMPANG berlabel titik dua, rincian
                      L/P/balita sejajar di bawah angkanya. */}
                  <div className="text-[10px] md:text-xs text-blue-100 font-medium mt-0.5 grid grid-cols-[115px_8px_1fr] gap-x-1 gap-y-0.5">
                    <span className="whitespace-nowrap">TOTAL PENUMPANG</span>
                    <span>:</span>
                    <span className="whitespace-nowrap">{dataTerpilih.detail.length} ORANG</span>
                    <span aria-hidden="true" />
                    <span aria-hidden="true" />
                    <span className="flex flex-wrap gap-x-4 whitespace-nowrap">
                      <span>DEWASA (L) = {jmlDewasaL}</span>
                      <span>DEWASA (P) = {jmlDewasaP}</span>
                      <span>ANAK &gt; 3Th = {jmlAnak}</span>
                      <span>ANAK &lt; 3Th = {jmlBalita}</span>
                    </span>
                  </div>
                </div>
                <span className="text-white font-medium text-[9px] md:text-sm">{teksRute}</span>
                <div className="flex items-center gap-1 md:gap-2 flex-shrink-0">
                  <span className="text-[9px] md:text-[11px] text-blue-100">Semua angka dalam Rp (Rupiah)</span>
                  <button onClick={() => handlePrint('rincian')} className="bg-white text-blue-700 px-2 py-0.5 md:px-4 md:py-1.5 rounded text-[9px] md:text-sm font-bold">🖨️ Cetak</button>
                  <button onClick={() => setKunciTerpilih(null)} className="bg-blue-700 text-white px-2 py-0.5 md:px-4 md:py-1.5 rounded text-[9px] md:text-sm font-bold">&larr; Kembali</button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[9px] md:text-sm">
                  <thead className="bg-gray-200 border-b text-center text-gray-900">
                    <tr>
                      <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 w-6 md:w-auto">No</th>
                      <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 text-left">Nama / Kursi</th>
                      <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Kode</th>
                      <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Cash</th>
                      <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Qris</th>
                      <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dataTerpilih.detail.map((d, idx) => {
                      const isCash = d.metode === 'cash' || d.metode === 'cash_loket';
                      return (
                        <tr key={d.id} className="border-b last:border-0 hover:bg-gray-50 text-center">
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 font-bold border border-gray-300">{idx + 1}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-gray-900 text-left border border-gray-300">
                            {d.nama_penumpang} / {d.kursi}
                            {d.is_balita && <span className="text-[8px] md:text-[10px] text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                            {d.is_anak && <span className="text-[8px] md:text-[10px] text-amber-600 ml-1">(Anak &gt; 3Th)</span>}
                          </td>
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-800 border border-gray-300">{potongKode(d.kode_tiket)}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 border border-gray-300 text-right">{isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 border border-gray-300 text-right">{!isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-gray-900 border border-gray-300 text-right">{d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot className="bg-blue-600 text-white font-bold text-center">
                    <tr>
                      <td colSpan={3} className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">TOTAL</td>
                      <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">{formatAngka(dataTerpilih.total_cash)}</td>
                      <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">{formatAngka(dataTerpilih.total_qris)}</td>
                      <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">{formatAngka(dataTerpilih.total_pendapatan)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ================= TAMPILAN PRINT ================= */}
      
      {/* PRINT REKAP */}
      <div className="hidden print-rekap-only">
        <div className="mb-4">
          <JudulCetak>Rekapan Laporan Penjualan {teksRute}</JudulCetak>
          {/* Kotak TOTAL PENUMPANG di sisi KANAN kepala; catatan satuan uang
              menempel tepat di atas tabel (susunan sama dengan laporan admin). */}
          <div className="mt-4 flex items-start justify-between gap-6 text-left">
            <div className="text-sm grid grid-cols-[100px_10px_1fr] gap-y-1">
              <span>Petugas</span><span>:</span><span>{profile?.nama}</span>
              <span>Tanggal</span><span>:</span><span>{formatTanggal(tanggal)}</span>
              <span>Rute</span><span>:</span><span>{teksRute}</span>
            </div>
            <RingkasanPenumpang hitung={hitungTotalAgen} className="shrink-0" />
          </div>
        </div>
        {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
        <SatuanRupiah />
        <table className="w-full text-sm border-collapse border border-gray-400">
          <thead>
            <tr className="bg-gray-200 text-center text-gray-900">
              <th className="border border-gray-400 px-2 py-2 w-12" rowSpan={2}>Jam</th>
              <th className="border border-gray-400 px-2 py-2 whitespace-nowrap" rowSpan={2}>Kapal</th>
              <KepalaGrupPenumpang kelas="border border-gray-400 px-2 py-2 whitespace-nowrap" />
              <th className="border border-gray-400 px-2 py-2" colSpan={3}>Penjualan</th>
            </tr>
            <tr className="bg-gray-200 text-center text-gray-900">
              <KepalaSubPenumpang kelas="border border-gray-400 px-2 py-1 whitespace-nowrap" />
              <th className="border border-gray-400 px-2 py-1">Cash</th>
              <th className="border border-gray-400 px-2 py-1">Qris</th>
              <th className="border border-gray-400 px-2 py-1">Penjualan</th>
            </tr>
          </thead>
          <tbody>
            {laporan.map((l) => (
              <tr key={l.kunci} className="text-center text-gray-900">
                <td className="border border-gray-400 px-2 py-1 font-bold">{l.jam}</td>
                <td className="border border-gray-400 px-2 py-1 text-left">
                  <span className="font-bold">{l.nama_kapal}</span>
                  <span className="block text-[9px] text-gray-600">{l.rute}</span>
                </td>
                <SelPenumpang angka={angkaJam(l)} kelas="border border-gray-400 px-2 py-1" />
                <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(l.total_cash)}</td>
                <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(l.total_qris)}</td>
                <td className="border border-gray-400 px-2 py-1 text-right font-bold">{formatAngka(l.total_pendapatan)}</td>
              </tr>
            ))}
            <tr className="font-bold bg-gray-300 text-center text-gray-900">
              <td colSpan={2} className="border border-gray-400 px-2 py-1">TOTAL</td>
              <SelPenumpang
                angka={angkaTotal}
                kelas="border border-gray-400 px-2 py-1"
                kelasDewasa=""
                kelasAnak=""
                kelasBayi=""
                kelasTotal=""
              />
              <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.cash)}</td>
              <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.qris)}</td>
              <td className="border border-gray-400 px-2 py-1 text-right">{formatAngka(grandTotal.pendapatan)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* PRINT RINCIAN */}
      {dataTerpilih && (
        <div className="hidden print-rincian-only">
          <div className="text-center mb-6">
            <JudulCetak>Rincian Laporan Penjualan {teksRute}</JudulCetak>
            
            {/* Identitas laporan (kiri) berdampingan dengan KOTAK REKAP
                PENUMPANG di sisi KANAN (rata kanan), sesuai koreksi pemilik
                6 Des 2026. Baris "TOTAL PENUMPANG : n ORANG" yang dulu ada di
                daftar identitas DIHAPUS karena angka yang sama sudah tercetak
                di dalam kotak rekap (dulu muncul dua kali). */}
            <div className="mt-4 flex items-start justify-between gap-6 text-left text-sm">
              <table className="text-sm text-left" style={{ borderCollapse: 'collapse' }}>
              <tbody>
                <tr>
                  <td className="align-top whitespace-nowrap pr-4">Petugas</td>
                  <td className="align-top pr-2">:</td>
                  <td className="align-top whitespace-nowrap">{profile?.nama}</td>
                </tr>
                <tr>
                  <td className="align-top whitespace-nowrap pr-4">Tanggal</td>
                  <td className="align-top pr-2">:</td>
                  <td className="align-top whitespace-nowrap">{formatTanggal(tanggal)}</td>
                </tr>
                <tr>
                  <td className="align-top whitespace-nowrap pr-4">Rute</td>
                  <td className="align-top pr-2">:</td>
                  <td className="align-top whitespace-nowrap">{dataTerpilih.rute}</td>
                </tr>
                <tr>
                  <td className="align-top whitespace-nowrap pr-4">Kapal</td>
                  <td className="align-top pr-2">:</td>
                  <td className="align-top whitespace-nowrap font-bold">{dataTerpilih.nama_kapal}</td>
                </tr>
                <tr>
                  <td className="align-top whitespace-nowrap pr-4">Jam</td>
                  <td className="align-top pr-2">:</td>
                  <td className="align-top whitespace-nowrap">{jamTerpilih}</td>
                </tr>
                </tbody>
              </table>
              <RingkasanPenumpang hitung={hitungRincian} className="shrink-0" />
            </div>

          </div>
          {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
          <SatuanRupiah />
          <table className="w-full text-sm border-collapse border border-gray-400">
            <thead>
              <tr className="bg-gray-200 text-center text-gray-900">
                <th className="border border-gray-400 px-2 py-2 w-10">No</th>
                <th className="border border-gray-400 px-2 py-2 text-left">Nama / Kursi</th>
                <th className="border border-gray-400 px-2 py-2">Kode Tiket</th>
                <th className="border border-gray-400 px-2 py-2">Cash</th>
                <th className="border border-gray-400 px-2 py-2">Qris</th>
                <th className="border border-gray-400 px-2 py-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {dataTerpilih.detail.map((d, idx) => {
                const isCash = d.metode === 'cash' || d.metode === 'cash_loket';
                return (
                  <tr key={d.id} className="text-center text-gray-900">
                    <td className="border border-gray-400 px-2 py-1">{idx + 1}</td>
                    <td className="border border-gray-400 px-2 py-1 text-left font-bold">
                      {d.nama_penumpang} / {d.kursi}
                      {d.is_balita && <span className="text-xs text-orange-600 ml-1">(Anak &lt; 3Th)</span>}
                      {d.is_anak && <span className="text-xs text-amber-600 ml-1">(Anak &gt; 3Th)</span>}
                    </td>
                    <td className="border border-gray-400 px-2 py-1 text-xs">{potongKode(d.kode_tiket)}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right">{isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right">{!isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right font-bold">{d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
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
  )
}