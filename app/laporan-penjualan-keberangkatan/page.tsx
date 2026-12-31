'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getOperatorSession, type Profile } from '@/lib/supabase'
import { idOperator, ambilOperatorKapal, cocokOperator } from '@/lib/tenant'
import { kelompokMetodePesanan } from '@/lib/fee'
import { hitungBiayaBaris, muatPetaPenjual, netTampil } from '@/lib/laporanFee'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import { petaFeePenyewa } from '@/lib/feePenyewa'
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
import { hitungPenumpang } from '@/lib/ringkasanPenumpang'
import { formatAngka } from '@/lib/periode'
import { singkatLokasi } from '@/lib/lokasi'
import { TotalKlik, KELAS_BARIS_KLIK } from '@/components/TotalKlik'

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
  /** 'L' / 'P' dari form penjualan. Data lama & balita bisa kosong. */
  jenis_kelamin: string | null
}

type LaporanJam = {
  /** Kunci baris: jam|kapal_id|rute_asal|rute_tujuan (satu baris = satu kapal+rute). */
  kunci: string
  jam: string
  nama_kapal: string
  rute: string
  /** Dewasa + anak + bayi (total penumpang pada jam ini). */
  total_penumpang: number
  total_dewasa: number
  total_dewasa_l: number
  total_dewasa_p: number
  /** ANAK (> 3 th): bayar penuh, kursi sendiri. */
  total_anak: number
  total_balita: number
  total_cash: number
  total_qris: number
  total_pendapatan: number
  total_fee_agen: number
  total_fee_platform: number
  total_fee_online: number
  total_net: number
  detail: LaporanDetail[]
}

export default function LaporanPenjualanKeberangkatanPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [tanggal, setTanggal] = useState('')

  const [laporan, setLaporan] = useState<LaporanJam[]>([])
  const [kunciTerpilih, setKunciTerpilih] = useState<string | null>(null)
  const [printMode, setPrintMode] = useState<'rekap' | 'rincian'>('rekap')

  // Saklar pemilik: saat "Koneksi Penjualan Online" mati, kolom FEE ONLINE
  // disembunyikan — potongan online ditambahkan kembali ke NET lewat netTampil
  // supaya NET tetap cocok dengan kolom yang terlihat (permintaan pemilik,
  // 29 Des 2026).
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()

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

    const identitasPenjual = profile.nomor_hp || profile.email
    const operatorId = idOperator(profile)

    // Pakai ilike biar nemu yang ada @petugas.local atau yang murni nomor HP.
    // Snapshot fee ikut dibaca; kalau kolomnya belum ada (DB lama), ulangi
    // tanpa kolom fee supaya laporan tetap tampil.
    const kolomDasar = `
        id, nama_penumpang, kode_tiket, kanal, is_balita, is_anak, jenis_kelamin, created_at, petugas_jual,
        jadwal:jadwal_id (harga, rute_asal, rute_tujuan, jam_berangkat, tanggal, kapal_id, operator_id),
        kursi:kursi_id (nomor_kursi),
        pembayaran:pembayaran (metode)
      `

    const ambilPesanan = (kolom: string) =>
      ambilSemua<any>((dari, sampai) =>
        supabase
          .from('pesanan')
          .select(kolom)
          .eq('status', 'paid')
          // 'petugas' = kanal baru untuk semua akun staf; 'keberangkatan' = data lama.
          .in('kanal', ['petugas', 'keberangkatan'])
          .ilike('petugas_jual', `%${identitasPenjual}%`)
          .order('created_at', { ascending: true })
          .order('id') // tie-break: paging tidak melewatkan baris berjam sama
          .range(dari, sampai)
      )

    let { data, error } = await ambilPesanan(kolomDasar.replace('petugas_jual,', 'petugas_jual, fee_agen, fee_platform,'))
    if (error && /fee_agen|fee_platform|column|schema cache|does not exist/i.test(error.message || '')) {
      const ulang = await ambilPesanan(kolomDasar)
      data = ulang.data
      error = ulang.error
    }

    if (error) {
      console.error('Gagal load laporan:', error)
      setLoading(false)
      return
    }

    // Pemilik data lama ditentukan dari kapal (jadwal.operator_id bisa NULL).
    const petaOperatorKapal = await ambilOperatorKapal(
      (data || []).map((item: any) => item.jadwal?.kapal_id)
    )

    const filteredData = (data || []).filter((item: any) => {
      const cocokTanggal = item.jadwal?.tanggal === tanggal
      const cocokLokasi = item.jadwal?.rute_asal === profile.lokasi
      const cocokPemilik = cocokOperator(item.jadwal, operatorId, petaOperatorKapal)

      return cocokTanggal && cocokLokasi && cocokPemilik
    })

    // Nama kapal per jam dibutuhkan kolom "Jam / Kapal" (sama seperti rekap
    // Admin Utama). jadwal hanya menyimpan kapal_id, jadi nama diambil di sini.
    const idKapal = [...new Set(
      filteredData.map((item: any) => item.jadwal?.kapal_id).filter(Boolean)
    )] as string[]
    const namaKapalMap = new Map<string, string>()
    if (idKapal.length > 0) {
      const { data: kapalData } = await supabase.from('kapal').select('id, nama').in('id', idKapal)
      kapalData?.forEach((k: any) => namaKapalMap.set(k.id, k.nama || '-'))
    }

    const grouped: Record<string, LaporanJam> = {}

    // Fee per tiket: fee agen (kanal agen) + fee platform offline penyewa.
    const petaPenjual = await muatPetaPenjual()
    const daftarFee = await petaFeePenyewa()
    const feePenyewa = new Map(daftarFee.map((p) => [p.id, p]))

    filteredData.forEach((item: any) => {
      const jamKapal = item.jadwal?.jam_berangkat
      const jamStr = jamKapal ? jamKapal.slice(0, 5) : '00:00'
      // KUNCI BARIS = jam + kapal + rute. Dulu hanya jam, sehingga dua kapal /
      // rute berbeda di jam yang sama tergabung jadi satu baris.
      const kunci = `${jamStr}|${item.jadwal?.kapal_id || '-'}|${item.jadwal?.rute_asal || '-'}|${item.jadwal?.rute_tujuan || '-'}`

      const hargaAsli = item.jadwal?.harga || 0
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
          nama_kapal: namaKapalMap.get(String(item.jadwal?.kapal_id || '')) || '-',
          rute: `${item.jadwal?.rute_asal || '-'} - ${item.jadwal?.rute_tujuan || '-'}`,
          total_penumpang: 0,
          total_dewasa: 0,
          total_dewasa_l: 0,
          total_dewasa_p: 0,
          total_anak: 0,
          total_balita: 0,
          total_cash: 0,
          total_qris: 0,
          total_pendapatan: 0,
          total_fee_agen: 0,
          total_fee_platform: 0,
          total_fee_online: 0,
          total_net: 0,
          detail: [],
        }
      }

      const group = grouped[kunci]
      const jenisKelamin = String(item.jenis_kelamin || '').trim().toUpperCase()
      if (!group.nama_kapal || group.nama_kapal === '-') {
        const namaKapal = namaKapalMap.get(String(item.jadwal?.kapal_id || ''))
        if (namaKapal) group.nama_kapal = namaKapal
      }

      // Hitung DEWASA (L/P/T), ANAK, dan BAYI persis seperti rekap Admin Utama,
      // supaya angka petugas bisa dijumlahkan menjadi angka admin.
      const barisAnak = item.is_anak === true || (!item.is_balita && /^ANK-/i.test(String(item.kode_tiket || '')))
      if (item.is_balita) {
        group.total_balita += 1
      } else if (barisAnak) {
        group.total_anak += 1
      } else {
        group.total_dewasa += 1
        if (jenisKelamin === 'L') group.total_dewasa_l += 1
        else if (jenisKelamin === 'P') group.total_dewasa_p += 1
      }
      group.total_penumpang = group.total_dewasa + group.total_anak + group.total_balita

      if (!item.is_balita) {
        const pemilik = String(item.jadwal?.operator_id || operatorId || profile.id)
        const biaya = hitungBiayaBaris(
          {
            kanal: item.kanal,
            harga: hargaAsli,
            jam: jamStr,
            petugas_jual: item.petugas_jual,
            fee_agen: item.fee_agen,
            fee_platform: item.fee_platform,
          },
          {
            namaPenjual: petaPenjual.namaPenjual,
            feeAgenBawaan: petaPenjual.feeAgenBawaan,
            feeOffline: feePenyewa.get(pemilik)?.offline || 0,
            feeOnline: feePenyewa.get(pemilik)?.online || 0,
            harga: hargaAsli,
          }
        )
        grouped[kunci].total_fee_agen += biaya.feeAgen
        grouped[kunci].total_fee_platform += biaya.feePlatform
        grouped[kunci].total_fee_online += biaya.feeOnline
        grouped[kunci].total_net += biaya.net
      }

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
        is_anak: barisAnak,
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

  // Fee & net hanya untuk pemilik (Admin Utama) / Superadmin.
  const roleBersih = String(profile?.role || '').trim().toLowerCase()
  const tampilkanFee = roleBersih === 'admin_utama' || roleBersih === 'superadmin'

  // NET yang DICETAK: potongan online ditambahkan kembali ke NET saat kolom
  // FEE ONLINE disembunyikan (saklar "Koneksi Penjualan Online" mati).
  const tampilFeeOnline = tampilkanFee && saklarOnlineAktif
  const netBaris = (net: number, feePlatform: number, feeOnline: number) =>
    netTampil({ net, feePlatform, feeOnline }, tampilkanFee, tampilFeeOnline)
  // Kolom FEE = AGEN | PLTFRM | (ONLINE) | TOTAL. TOTAL hanya menjumlah kolom
  // fee yang TERLIHAT, jadi SALES − FEE TOTAL = NET SALES tetap pas di kertas
  // (permintaan pemilik, 30 Des 2026).
  const kolomFee = 3 + (tampilFeeOnline ? 1 : 0)
  const feeTotal = (agen: number, platform: number, online: number) =>
    agen + platform + (tampilFeeOnline ? online : 0)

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
      agen: acc.agen + curr.total_fee_agen,
      platform: acc.platform + curr.total_fee_platform,
      online: acc.online + curr.total_fee_online,
      net: acc.net + curr.total_net,
    }),
    { penumpang: 0, dewasa: 0, dewasaL: 0, dewasaP: 0, anak: 0, balita: 0, cash: 0, qris: 0, pendapatan: 0, agen: 0, platform: 0, online: 0, net: 0 }
  )

  const dataTerpilih = laporan.find((l) => l.kunci === kunciTerpilih)
  const jamTerpilih = dataTerpilih?.jam || ''
  const kapalTerpilih = dataTerpilih?.nama_kapal || '-'

  // Enam kolom komposisi penumpang (format terbaru pemilik, 7 Des 2026):
  // DEWASA L/P/T lalu ANAK > 3Th / < 3Th / T.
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

  // Nomor tiket tampil UTUH (mis. TKT-1796014938212-L0-77) — sama dengan yang
  // tercetak di etiket. Jangan dipotong: petugas & penumpang mencocokkan kode
  // yang tertulis di etiket, bukan 6 karakter terakhirnya.
  const kodeTiket = (kode: string) => (kode ? kode : '-')

  const formatTanggal = (tgl: string) => {
    if (!tgl) return '-'
    const [year, month, day] = tgl.split('-')
    return `${day}/${month}/${year}`
  }

  const asal = profile?.lokasi || 'Tarakan'
  const tujuan = asal === 'Tarakan' ? 'Tanjung Selor' : 'Tarakan'
  const teksRute = `${asal} - ${tujuan}`

  // Komposisi penumpang rincian (L/P/ANAK/BAYI) memakai satu aturan bersama.
  const hitungRincian = hitungPenumpang(dataTerpilih ? dataTerpilih.detail : [])
  const jmlDewasa = hitungRincian.dewasaL + hitungRincian.dewasaP + hitungRincian.dewasaLain
  const jmlDewasaL = hitungRincian.dewasaL + hitungRincian.dewasaLain
  const jmlDewasaP = hitungRincian.dewasaP
  const jmlAnak = hitungRincian.anak
  const jmlBalita = hitungRincian.bayi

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
              <p className="text-xs md:text-sm text-gray-600 mt-0.5">Petugas : {profile?.nama} ({singkatLokasi(profile?.lokasi)})</p>
            </div>
            <button onClick={() => router.push('/pusat-laporan-keberangkatan')} className="text-[10px] md:text-sm text-blue-600 hover:underline bg-gray-50 px-2 py-1 md:px-3 md:py-1.5 rounded border border-gray-200 mt-1">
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
                    <h2 className="text-white font-bold text-[10px] md:text-base">Rekapan Penjualan {teksRute}</h2>
                    <span className="text-white font-medium text-[9px] md:text-sm">{profile?.nama}</span>
                    <div className="flex items-center gap-1 md:gap-2">
                      <span className="text-[9px] md:text-[11px] text-blue-100">Semua angka dalam Rp (Rupiah)</span>
                      <button onClick={() => handlePrint('rekap')} className="bg-white text-blue-700 px-2 py-0.5 md:px-4 md:py-1.5 rounded text-[9px] md:text-sm font-bold hover:bg-gray-100">🖨️ Cetak</button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-[9px] md:text-sm">
                      <thead className="bg-gray-200 border-b text-center text-gray-900">
                        {/* Sama dengan rekap Admin Utama: DEWASA dipecah L/P/T lalu
                            ANAK >3Th / <3Th / T, disusul SALES (Cash|Qris|TOTAL),
                            FEE (AGEN|PLTFRM|ONLINE|TOTAL), dan NET SALES. */}
                        <tr>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 w-6 md:w-auto" rowSpan={2}>No</th>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap" rowSpan={2}>Jam / Kapal</th>
                          <KepalaGrupPenumpang kelas="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap" />
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap" colSpan={3}>SALES</th>
                          {tampilkanFee && <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap" colSpan={kolomFee}>FEE</th>}
                          {tampilkanFee && <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap" rowSpan={2}>NET SALES</th>}
                        </tr>
                        <tr>
                          <KepalaSubPenumpang kelas="px-1 py-1 md:px-2 md:py-1 border border-gray-300 whitespace-nowrap" />
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Cash</th>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">Qris</th>
                          <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300">TOTAL</th>
                          {tampilkanFee && (
                            <>
                              <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap">AGEN</th>
                              <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap">PLTFRM</th>
                              {tampilFeeOnline && (
                                <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap">ONLINE</th>
                              )}
                              <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 whitespace-nowrap">TOTAL</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {laporan.map((l, idx) => (
                          <tr
                            key={l.kunci}
                            className={`border-b last:border-0 text-center ${KELAS_BARIS_KLIK}`}
                            onClick={() => setKunciTerpilih(l.jam)}
                          >
                            <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 border border-gray-300">{idx + 1}</td>
                            <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-gray-900 border border-gray-300 text-left leading-tight whitespace-nowrap">
                              <div>{l.jam}</div>
                              <div className="text-[8px] md:text-[10px] font-normal text-gray-600">{l.nama_kapal}</div>
                            </td>
                            <SelPenumpang
                              angka={angkaJam(l)}
                              kelas="px-1 py-1 md:px-2 md:py-1 border border-gray-300"
                              kelasDewasa="text-blue-600 font-bold"
                              kelasAnak="text-amber-600 font-bold"
                              kelasBayi="text-emerald-600 font-bold"
                            />
                            <td className="px-1 py-1 md:px-4 md:py-2 text-gray-700 border border-gray-300 whitespace-nowrap text-right">{formatAngka(l.total_cash)}</td>
                            <td className="px-1 py-1 md:px-4 md:py-2 text-gray-700 border border-gray-300 whitespace-nowrap text-right">{formatAngka(l.total_qris)}</td>
                            <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-gray-900 border border-gray-300 whitespace-nowrap text-right">
                              <TotalKlik
                                onClick={() => setKunciTerpilih(l.jam)}
                                judul={`Rincian jam ${l.jam} - ${l.nama_kapal}`}
                              >
                                {formatAngka(l.total_pendapatan)}
                              </TotalKlik>
                            </td>
                            {tampilkanFee && (
                              <>
                                <td className="px-1 py-1 md:px-4 md:py-2 text-gray-700 border border-gray-300 whitespace-nowrap text-right">{formatAngka(l.total_fee_agen)}</td>
                                <td className="px-1 py-1 md:px-4 md:py-2 text-gray-700 border border-gray-300 whitespace-nowrap text-right">{formatAngka(l.total_fee_platform)}</td>
                                {tampilFeeOnline && (
                                  <td className="px-1 py-1 md:px-4 md:py-2 text-gray-700 border border-gray-300 whitespace-nowrap text-right">{formatAngka(l.total_fee_online)}</td>
                                )}
                                <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-red-700 border border-gray-300 whitespace-nowrap text-right">{formatAngka(feeTotal(l.total_fee_agen, l.total_fee_platform, l.total_fee_online))}</td>
                                <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-green-700 border border-gray-300 whitespace-nowrap text-right">{formatAngka(netBaris(l.total_net, l.total_fee_platform, l.total_fee_online))}</td>
                              </>
                            )}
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
                          <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(grandTotal.cash)}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(grandTotal.qris)}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(grandTotal.pendapatan)}</td>
                          {tampilkanFee && (
                            <>
                              <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(grandTotal.agen)}</td>
                              <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(grandTotal.platform)}</td>
                              {tampilFeeOnline && (
                                <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(grandTotal.online)}</td>
                              )}
                              <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(feeTotal(grandTotal.agen, grandTotal.platform, grandTotal.online))}</td>
                              <td className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 whitespace-nowrap text-right">{formatAngka(netBaris(grandTotal.net, grandTotal.platform, grandTotal.online))}</td>
                            </>
                          )}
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
                  <h2 className="text-white font-bold text-[10px] md:text-base">Rincian Jam {jamTerpilih} &middot; {kapalTerpilih}</h2>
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
                <span className="text-white font-medium text-[9px] md:text-sm">{dataTerpilih.rute}</span>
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
                      <th className="px-1 py-1 md:px-4 md:py-2 border border-gray-300 w-8 md:w-auto">JK</th>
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
                          {/* Balita & anak > 3 th tidak punya isian jenis kelamin
                              (ikut orang tua / tanpa NIK) -> kolom JK dikosongkan
                              pakai '-', bukan '?' yang terlihat seperti data
                              rusak. Permintaan pemilik, 6 Des 2026. */}
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 font-bold border border-gray-300">{d.is_balita || d.is_anak ? '-' : (d.jenis_kelamin || '?')}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-800 font-mono text-[8px] md:text-xs border border-gray-300 whitespace-nowrap">{kodeTiket(d.kode_tiket)}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 border border-gray-300 text-right">{isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 text-gray-900 border border-gray-300 text-right">{!isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                          <td className="px-1 py-1 md:px-4 md:py-2 font-bold text-gray-900 border border-gray-300 text-right">{d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot className="bg-blue-600 text-white font-bold text-center">
                    <tr>
                      <td colSpan={4} className="px-1 py-1 md:px-4 md:py-2 border border-blue-700 text-right">TOTAL</td>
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
          {/* Kotak TOTAL PENUMPANG di sisi KANAN kepala (sama seperti laporan
              Admin Utama), catatan satuan uang menempel tepat di atas tabel. */}
          <div className="mt-4 flex items-start justify-between gap-6 text-left">
            <div className="text-sm grid grid-cols-[100px_10px_1fr] gap-y-1">
              <span>Petugas</span><span>:</span><span>{profile?.nama}</span>
              <span>Tanggal</span><span>:</span><span>{formatTanggal(tanggal)}</span>
              <span>Rute</span><span>:</span><span>{teksRute}</span>
            </div>
            <RingkasanPenumpang
              hitung={{
                dewasaL: grandTotal.dewasaL,
                dewasaP: grandTotal.dewasaP,
                dewasaLain: Math.max(grandTotal.dewasa - grandTotal.dewasaL - grandTotal.dewasaP, 0),
                anak: grandTotal.anak,
                bayi: grandTotal.balita
              }}
              className="shrink-0"
            />
          </div>
        </div>
        {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
        <SatuanRupiah />
        <table className="w-full text-sm border-collapse border border-gray-400">
          <thead>
            <tr className="bg-gray-200 text-center text-gray-900">
              <th className="border border-gray-400 px-1 py-2" rowSpan={2}>No</th>
              <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>Jam</th>
              <th className="border border-gray-400 px-1 py-2" rowSpan={2}>Kapal</th>
              <KepalaGrupPenumpang kelas="border border-gray-400 px-1 py-2 whitespace-nowrap" />
              <th className="border border-gray-400 px-1 py-2" colSpan={3}>SALES</th>
              {tampilkanFee && <th className="border border-gray-400 px-1 py-2" colSpan={kolomFee}>FEE</th>}
              {tampilkanFee && <th className="border border-gray-400 px-1 py-2 whitespace-nowrap" rowSpan={2}>NET SALES</th>}
            </tr>
            <tr className="bg-gray-200 text-center text-gray-900">
              <KepalaSubPenumpang kelas="border border-gray-400 px-1 py-1 whitespace-nowrap" />
              <th className="border border-gray-400 px-1 py-1">Cash</th>
              <th className="border border-gray-400 px-1 py-1">Qris</th>
              <th className="border border-gray-400 px-1 py-1">TOTAL</th>
              {tampilkanFee && (
                <>
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">AGEN</th>
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">PLTFRM</th>
                  {tampilFeeOnline && (
                    <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">ONLINE</th>
                  )}
                  <th className="border border-gray-400 px-1 py-1 whitespace-nowrap">TOTAL</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {laporan.map((l, idx) => (
              <tr key={l.kunci} className="text-center text-gray-900">
                <td className="border border-gray-400 px-1 py-1">{idx + 1}</td>
                <td className="border border-gray-400 px-1 py-1 font-bold whitespace-nowrap">{l.jam}</td>
                <td className="border border-gray-400 px-1 py-1 whitespace-nowrap">{l.nama_kapal}</td>
                <SelPenumpang angka={angkaJam(l)} kelas="border border-gray-400 px-1 py-1" />
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(l.total_cash)}</td>
                <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(l.total_qris)}</td>
                <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(l.total_pendapatan)}</td>
                {tampilkanFee && (
                  <>
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(l.total_fee_agen)}</td>
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(l.total_fee_platform)}</td>
                    {tampilFeeOnline && (
                      <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(l.total_fee_online)}</td>
                    )}
                    <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(feeTotal(l.total_fee_agen, l.total_fee_platform, l.total_fee_online))}</td>
                    <td className="border border-gray-400 px-1 py-1 text-right font-bold whitespace-nowrap">{formatAngka(netBaris(l.total_net, l.total_fee_platform, l.total_fee_online))}</td>
                  </>
                )}
              </tr>
            ))}
            <tr className="font-bold bg-gray-300 text-center text-gray-900">
              <td className="border border-gray-400 px-1 py-1" colSpan={3}>TOTAL</td>
              <SelPenumpang
                angka={angkaTotal}
                kelas="border border-gray-400 px-1 py-1"
                kelasDewasa=""
                kelasAnak=""
                kelasBayi=""
                kelasTotal=""
              />
              <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(grandTotal.cash)}</td>
              <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(grandTotal.qris)}</td>
              <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(grandTotal.pendapatan)}</td>
              {tampilkanFee && (
                <>
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(grandTotal.agen)}</td>
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(grandTotal.platform)}</td>
                  {tampilFeeOnline && (
                    <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(grandTotal.online)}</td>
                  )}
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(feeTotal(grandTotal.agen, grandTotal.platform, grandTotal.online))}</td>
                  <td className="border border-gray-400 px-1 py-1 text-right whitespace-nowrap">{formatAngka(netBaris(grandTotal.net, grandTotal.platform, grandTotal.online))}</td>
                </>
              )}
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
                  <td className="align-top whitespace-nowrap font-bold">{kapalTerpilih}</td>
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
                <th className="border border-gray-400 px-2 py-1 w-8">JK</th>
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
                    <td className="border border-gray-400 px-2 py-1 font-bold">{d.is_balita || d.is_anak ? '-' : (d.jenis_kelamin || '?')}</td>
                    <td className="border border-gray-400 px-2 py-1 text-xs font-mono whitespace-nowrap">{kodeTiket(d.kode_tiket)}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right">{isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right">{!isCash && d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                    <td className="border border-gray-400 px-2 py-1 text-right font-bold">{d.harga > 0 ? formatAngka(d.harga) : '-'}</td>
                  </tr>
                )
              })}
              <tr className="font-bold bg-gray-300 text-center text-gray-900">
                <td colSpan={4} className="border border-gray-400 px-2 py-1 text-right">TOTAL</td>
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