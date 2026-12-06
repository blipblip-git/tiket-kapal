'use client'

import { useState, useEffect, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getOperatorSession, getProfile } from '@/lib/supabase'
import { kodeDaerah } from '@/lib/fee'
import QRCode from 'qrcode'
import { toPng } from 'html-to-image'
import { cetakTiketThermal } from '@/lib/thermalPrinter'
import { namaBerkode, daftarBalitaBerkode } from '@/lib/kodePenumpang'
import { gabungTiketKeluarga, grupTransaksi, urutkanTiketKeluarga, bayiMenempel } from '@/lib/cetakUlang'
import { labelMetodeBayar } from '@/lib/metodeBayar'
import { hpTanpaBluetooth } from '@/lib/bukaChrome'
import BukaDiChrome from '@/components/BukaDiChrome'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinWarna from '@/components/SpinWarna'

type HasilPencarian = {
  id: string
  nama_penumpang: string
  jenis_kelamin: string | null
  kode_tiket: string
  kanal: string
  kursi: string
  jadwal: string
  jadwal_singkat: string
  kapal: string
  tanggal: string
  jam: string
  harga: number
  is_balita: boolean
  /** true = ANAK (> 3 th): bayar penuh 1 tiket & punya kursi sendiri. */
  is_anak?: boolean
  /** 'cash_loket' | 'simulasi_online' dari tabel pembayaran (label Cash/Qris). */
  metode_bayar: string
  nama_balita?: string[]
  /**
   * Nama BAYI (< 3 th) yang namanya ikut tercetak di tiket ini. Dipakai di
   * daftar hasil pencarian supaya petugas tahu bahwa "anak yang dicari"
   * tersimpan sebagai bayi (tidak punya tiket sendiri).
   */
  bayi_menempel?: string[]
  teks_loket_layar: string
  teks_loket_print: string
}

function CetakUlangContent() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [hasil, setHasil] = useState<HasilPencarian[]>([])
  const [sedangCari, setSedangCari] = useState(false)
  const [pesan, setPesan] = useState('')
  const [butuhChrome, setButuhChrome] = useState(false)
  
  const [detailPilih, setDetailPilih] = useState<HasilPencarian | null>(null)
  const [qrUrl, setQrUrl] = useState('')

  useEffect(() => {
    async function init() {
      const sesi = getOperatorSession()
      if (!sesi) {
        const admin = await getProfile()
        if (!admin || admin.role !== 'admin_utama') {
          router.push('/login')
          return
        }
      }
      setLoading(false)
      if (hpTanpaBluetooth()) setButuhChrome(true)

      // Kalau halaman ini dibuka lewat tombol "Buka di Chrome", ulangi
      // pencarian terakhir supaya hasilnya tidak perlu diketik ulang.
      const kunciAwal = new URLSearchParams(window.location.search).get('cari')
      if (kunciAwal && kunciAwal.trim()) {
        setKeyword(kunciAwal)
        await cariTiket(kunciAwal)
      }
    }
    init()
  }, [router])

  async function handleCari(e: React.FormEvent) {
    e.preventDefault()
    await cariTiket(keyword)
  }

  async function cariTiket(kata: string) {
    const kunci = kata.trim()
    if (!kunci) return
    setKeyword(kunci)
    setSedangCari(true)
    setPesan('')
    setHasil([])
    setDetailPilih(null)

    // Kode tiket diterima UTUH seperti di etiket (TKT-1796014938212-A0-523)
    // maupun potongan belakangnya (A0-523). Dulu dipakai `kode_tiket.eq`
    // sehingga petugas yang mengetik kode lengkap/berbeda spasi tidak dapat
    // hasil. Karakter khusus PostgREST , ( ) % * dibuang supaya filter .or()
    // tidak pecah (bukan bagian dari kode tiket).
    const kunciAman = kunci.replace(/[,()%*]/g, ' ').trim() || kunci

    // Kolom yang dipakai layar + cetakan. `grup_transaksi_id` & `induk_id`
    // ikut diambil supaya satu keluarga bisa dicetak bersama (lihat langkah 3).
    const KOLOM_TIKET = `
        id, nama_penumpang, jenis_kelamin, kode_tiket, kanal, is_balita, is_anak, petugas_jual,
        grup_transaksi_id, induk_id,
        jadwal:jadwal_id (rute_asal, rute_tujuan, tanggal, jam_berangkat, harga, kapal:kapal_id(nama)),
        kursi:kursi_id (nomor_kursi)
      `
    const filterNamaKode = `nama_penumpang.ilike.%${kunciAman}%,kode_tiket.ilike.%${kunciAman}%`

    // 1) Tiket dewasa/utama (induk_id null = bukan baris yang menempel).
    const { data: dataDewasa, error } = await supabase
      .from('pesanan')
      .select(KOLOM_TIKET)
      .or(filterNamaKode)
      .eq('status', 'paid')
      .is('induk_id', null)

    if (error) {
      setPesan('Gagal mencari: ' + error.message)
      setSedangCari(false)
      return
    }

    // 2) TIKET ANAK (> 3 th). Anak punya tiket & kursi sendiri (kode ANK-),
    //    tetapi barisnya TETAP menyimpan induk_id ke tiket orang tuanya. Dulu
    //    filter `induk_id null` di atas ikut membuang baris ini, jadi saat
    //    dicetak ulang petugas/agen hanya melihat tiket orang tuanya (mis.
    //    KOBOY) dan tiket anaknya (mis. Baboy) tidak pernah muncul — laporan
    //    pemilik 6 Des 2026. Sekarang tiket anak dicari terpisah.
    const { data: dataAnak } = await supabase
      .from('pesanan')
      .select(KOLOM_TIKET)
      .or(filterNamaKode)
      .eq('status', 'paid')
      .eq('is_anak', true)

    // 2b) BAYI (< 3 th) yang namanya/kodenya diketik. Bayi tidak punya tiket
    //     sendiri — namanya tercetak di tiket orang tuanya — jadi hasil yang
    //     ditampilkan adalah tiket ORANG TUANYA. Ini juga menolong data lama
    //     yang menyimpan anak sebagai baris BAYI (sebelum anak > 3 th dipisah):
    //     mencari nama anak tetap menemukan tiket orang tuanya.
    const { data: dataBayi } = await supabase
      .from('pesanan')
      .select('id, induk_id, grup_transaksi_id')
      .or(filterNamaKode)
      .eq('status', 'paid')
      .eq('is_balita', true)

    const indukBayi = Array.from(
      new Set(
        (dataBayi || [])
          .map((b: any) => (b.induk_id ? String(b.induk_id) : ''))
          .filter((id: string) => id.length > 0)
      )
    )
    const grupBayi = Array.from(
      new Set(
        (dataBayi || [])
          .map((b: any) => (b.grup_transaksi_id ? String(b.grup_transaksi_id) : ''))
          .filter((g: string) => g.length > 0)
      )
    )

    const tiketOrangTua: any[] = []
    if (indukBayi.length > 0) {
      const { data: ortu } = await supabase
        .from('pesanan')
        .select(KOLOM_TIKET)
        .in('id', indukBayi)
        .eq('status', 'paid')
      tiketOrangTua.push(...(ortu || []))
    }
    if (grupBayi.length > 0) {
      const { data: ortuGrup } = await supabase
        .from('pesanan')
        .select(KOLOM_TIKET)
        .in('grup_transaksi_id', grupBayi)
        .eq('status', 'paid')
        .or('is_balita.is.null,is_balita.eq.false')
      tiketOrangTua.push(...(ortuGrup || []))
    }

    const dataAwal: any[] = gabungTiketKeluarga(
      [...(dataDewasa || []), ...(dataAnak || [])],
      tiketOrangTua
    )

    // 3) Satu keluarga tampil bersama: mencari nama orang tua (mis. KOBOY)
    //    juga memunculkan tiket anaknya (Baboy / ANK-), dan sebaliknya mencari
    //    nama anak memunculkan tiket orang tuanya supaya bisa dicetak
    //    sekaligus. BAYI tetap tanpa tiket sendiri, tapi namanya ditampilkan
    //    sebagai "Bayi menempel" di tiket orang tuanya.
    let semuaBaris: any[] = dataAwal
    let gabungan: any[] = dataAwal
    const grupIds = grupTransaksi(dataAwal)
    if (grupIds.length > 0) {
      const { data: saudara } = await supabase
        .from('pesanan')
        .select(KOLOM_TIKET)
        .in('grup_transaksi_id', grupIds)
        .eq('status', 'paid')
      semuaBaris = [...dataAwal, ...(saudara || [])]
      // `gabungTiketKeluarga` membuang baris BAYI dari daftar cetak.
      gabungan = gabungTiketKeluarga(dataAwal, saudara || [])
    }

    const petaBayi = bayiMenempel(dataAwal, semuaBaris)
    const data: any[] = urutkanTiketKeluarga(dataAwal, gabungan)

    if (data.length > 0) {
      // Ambil semua master_kota & profiles untuk lookup
      const { data: kotaData } = await supabase.from('master_kota').select('nama_kota, singkatan')
      const kotaMap = new Map(kotaData?.map((k) => [k.nama_kota, k.singkatan]) || [])

      const { data: allProfiles } = await supabase.from('profiles').select('email, nomor_hp, nama, lokasi, role')

      // Metode bayar untuk label "Cash" / "Qris" di cetakan. Tabel `pesanan`
      // tidak menyimpan metode; sumbernya baris `pembayaran` yang ditulis
      // loket/agen ('cash_loket' / 'simulasi_online').
      const { data: pembayaranData } = await supabase
        .from('pembayaran')
        .select('pesanan_id, metode')
        .in('pesanan_id', data.map((x: any) => x.id))
      const metodeMap = new Map<string, string>(
        (pembayaranData || []).map((b: any) => [String(b.pesanan_id), String(b.metode || '')])
      )

      const mapped = data.map((item: any) => {
        const asal = item.jadwal?.rute_asal || ''
        const tujuan = item.jadwal?.rute_tujuan || ''
        const singAsal = kotaMap.get(asal) || kodeDaerah(asal)
        const singTujuan = kotaMap.get(tujuan) || kodeDaerah(tujuan)

        // CARI NAMA PENJUAL ASLI
        let teksLoketLayar = '-'
        let teksLoketPrint = '-'

        if (item.kanal === 'online') {
          teksLoketLayar = 'Online'
          teksLoketPrint = 'Online'
        } else if (item.petugas_jual) {
          const nomorHpMurni = item.petugas_jual.includes('@') 
            ? item.petugas_jual.split('@')[0] 
            : item.petugas_jual;
          
          const bersihHp = nomorHpMurni.replace(/\D/g, '')

          const profilPenjual = allProfiles?.find(
            (prof: any) => {
              const profHp = prof.nomor_hp ? String(prof.nomor_hp).replace(/\D/g, '') : ''
              return profHp === bersihHp || prof.email === item.petugas_jual
            }
          )

          if (profilPenjual) {
            let singkatanKota = ''
            if (profilPenjual.lokasi) {
              singkatanKota = kotaMap.get(profilPenjual.lokasi) || ''
            }

            if (profilPenjual.role === 'agen') {
              const teksGabung = singkatanKota ? `Agen : ${profilPenjual.nama} - ${singkatanKota}` : `Agen : ${profilPenjual.nama}`
              teksLoketLayar = teksGabung
              teksLoketPrint = teksGabung
            } else {
              const teksGabung = singkatanKota ? `Petugas : ${profilPenjual.nama} - ${singkatanKota}` : `Petugas : ${profilPenjual.nama}`
              teksLoketLayar = teksGabung
              teksLoketPrint = teksGabung
            }
          } else {
            teksLoketLayar = `Petugas : ${nomorHpMurni}`
            teksLoketPrint = `Petugas : ${nomorHpMurni}`
          }
        } else {
          // Fallback kalau petugas_jual kosong tapi kanal bukan online
          teksLoketLayar = 'Loket'
          teksLoketPrint = 'Loket'
        }

        return {
          id: item.id,
          nama_penumpang: item.nama_penumpang,
          jenis_kelamin: item.jenis_kelamin || null,
          kode_tiket: item.kode_tiket,
          kanal: item.kanal,
          kursi: item.kursi?.nomor_kursi || '-',
          jadwal: `${asal} - ${tujuan}`,
          jadwal_singkat: `${singAsal} - ${singTujuan}`,
          kapal: item.jadwal?.kapal?.nama || '-',
          tanggal: item.jadwal?.tanggal || '-',
          jam: item.jadwal?.jam_berangkat || '-',
          harga: item.jadwal?.harga || 0,
          is_balita: item.is_balita || false,
          is_anak: Boolean(item.is_anak),
          metode_bayar: metodeMap.get(item.id) || (item.kanal === 'online' ? 'simulasi_online' : ''),
          bayi_menempel: petaBayi.get(String(item.id)) || [],
          teks_loket_layar: teksLoketLayar,
          teks_loket_print: teksLoketPrint
        }
      })
      setHasil(mapped)
    } else {
      setPesan('Tiket tidak ditemukan.')
    }
    setSedangCari(false)
  }

  async function handlePilih(tiket: HasilPencarian) {
    setDetailPilih(tiket)
    setQrUrl('') 
    const qr = await QRCode.toDataURL(tiket.kode_tiket, { width: 300, margin: 2 })
    setQrUrl(qr)

    // BAYI (< 3 th) yang menempel di tiket dewasa (induk_id). ANAK (> 3 th)
    // tidak ikut di sini karena sudah punya tiket sendiri (ANK-) yang bisa
    // dicetak terpisah.
    if (!tiket.is_balita && !tiket.is_anak) {
      const { data: balitaData } = await supabase
        .from('pesanan')
        .select('nama_penumpang')
        .eq('induk_id', tiket.id)
        .eq('is_balita', true)
      const namaBalita = (balitaData || []).map((b: any) => b.nama_penumpang)
      if (namaBalita.length > 0) {
        setDetailPilih({ ...tiket, nama_balita: namaBalita })
      }
    }
  }

  async function handleSimpan() {
    if (!detailPilih) return
    setPesan('Menyiapkan gambar...')
    
    const el = document.getElementById('area-tiket-ulang')
    if (el) {
      try {
        const dataUrl = await toPng(el, { quality: 0.85, pixelRatio: 1.5, backgroundColor: '#ffffff' })
        const link = document.createElement('a')
        link.download = `${detailPilih.nama_penumpang.split(' ')[0]}.png`
        link.href = dataUrl
        link.click()
        setPesan('Berhasil diunduh.')
      } catch (err) {
        setPesan('Gagal mengunduh gambar.')
      }
    }
  }

  async function handlePrintThermal(mode: 'bluetooth' | 'serial') {
    if (!detailPilih) return

    // Browser HP ini tidak punya Web Bluetooth (mis. Huawei Browser), jadi
    // printer Bluetooth tidak mungkin muncul. Tawarkan buka di Chrome.
    // Jalur kabel USB tidak butuh Bluetooth, jadi tidak ikut dihalangi.
    if (mode === 'bluetooth' && hpTanpaBluetooth()) {
      setButuhChrome(true)
      setPesan('Cetak Bluetooth butuh Chrome. Ketuk tombol hijau di bawah, atau cetak lewat kabel USB.')
      return
    }

    setPesan(mode === 'bluetooth' ? 'Menghubungkan ke printer Bluetooth...' : 'Menyiapkan port USB printer...')
    const result = await cetakTiketThermal(
      {
        ...detailPilih,
        jadwal: detailPilih.jadwal,
        jadwal_singkat: detailPilih.jadwal_singkat,
        kapal: detailPilih.kapal,
        jam: detailPilih.jam,
        tanggal: detailPilih.tanggal,
        harga: detailPilih.is_balita ? 0 : detailPilih.harga,
        kursi: detailPilih.kursi,
        nama_balita: detailPilih.nama_balita || [],
        teks_loket: detailPilih.teks_loket_print,
      },
      { mode }
    )
    setPesan(result.message)
  }

  function handleKembali() {
    const sesi = getOperatorSession()
    if (sesi) {
      if (sesi.role === 'terminal_keberangkatan') router.push('/dashboard/keberangkatan')
      else if (sesi.role === 'agen') router.push('/dashboard/agen')
      else router.push('/dashboard/loket-menu')
    } else {
      router.push('/dashboard')
    }
  }

  if (loading) return <MemuatPenuh />

  const sesi = getOperatorSession()
  const isAgenAtauKeberangkatan = sesi?.role === 'agen' || sesi?.role === 'terminal_keberangkatan'

  return (
    <div className="h-[100dvh] w-full bg-gray-50 flex flex-col overflow-hidden print:h-auto print:overflow-visible print:bg-white print:block">
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page { size: 58mm auto; margin: 0; }
          body { margin: 0; padding: 0; background: white; -webkit-print-color-adjust: exact; }
          .print-hidden { display: none !important; }
          
          body * { visibility: hidden; }
          #area-tiket-ulang, #area-tiket-ulang * { visibility: visible; }
          
          #area-tiket-ulang { 
            position: absolute; 
            left: 0; 
            top: 0; 
            width: 100%;
            margin: 0;
            padding: 5px; 
            border: none !important; 
            box-shadow: none !important; 
          }
        }
      `}} />

      <div className="flex-shrink-0 bg-white shadow-sm z-10 px-4 py-3 md:py-4 print-hidden">
        <div className="max-w-md mx-auto flex justify-between items-center">
          <h1 className="text-xl font-bold text-gray-900 leading-tight">Cetak Ulang Tiket</h1>
          <button onClick={handleKembali} className="text-xs text-blue-600 hover:underline bg-gray-50 px-2 py-1.5 rounded border border-gray-200">
            &larr; Kembali
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto w-full p-4 print:overflow-visible">
        <div className="max-w-md mx-auto space-y-4">
          
          <div className="bg-white p-3 rounded-lg shadow-sm border border-gray-200">
            <form onSubmit={handleCari} className="flex gap-2">
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Cari berdasarkan Nama atau Kode..."
                className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 min-w-0"
              />
              <button type="submit" disabled={sedangCari} className="bg-blue-600 text-white px-4 py-2 rounded-md font-bold text-sm hover:bg-blue-700 disabled:bg-gray-400 whitespace-nowrap transition-colors">
                {sedangCari ? '...' : 'Cari'}
              </button>
            </form>
            {pesan && (
              <p className={`text-xs mt-2 font-medium ${pesan.startsWith('❌') ? 'text-red-600' : pesan.startsWith('✅') ? 'text-green-600' : 'text-blue-600'}`}>
                {pesan}
              </p>
            )}
            <BukaDiChrome tampil={butuhChrome} kunciCari={keyword} />
          </div>

          {hasil.length > 0 && !detailPilih && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
              <div className="divide-y divide-gray-100">
                {hasil.map((h) => (
                  <div key={h.id} className="p-3 hover:bg-gray-50 transition flex justify-between items-center gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-gray-900 truncate">
                        {namaBerkode(h.nama_penumpang, h)}
                        {h.is_anak && (
                          <span className="ml-1 text-[9px] font-bold text-amber-600">(Anak)</span>
                        )}
                      </p>
                      <p className="text-[10px] text-gray-600 font-mono truncate">{h.kode_tiket}</p>
                      <p className="text-[10px] text-gray-600 truncate">{h.jadwal}</p>
                      {h.bayi_menempel && h.bayi_menempel.length > 0 && (
                        <p className="text-[10px] text-orange-700 truncate">
                          Bayi menempel: {daftarBalitaBerkode(h.bayi_menempel)}
                        </p>
                      )}
                    </div>
                    <button onClick={() => handlePilih(h)} className="flex-shrink-0 text-xs bg-blue-50 text-blue-700 font-bold px-3 py-1.5 rounded hover:bg-blue-100 transition">
                      Lihat
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {detailPilih && (
            <div className="flex flex-col items-center">
              <div className="w-full flex justify-between mb-3">
                <button onClick={() => setDetailPilih(null)} className="text-xs text-gray-600 hover:underline font-medium">
                  &larr; Kembali ke Hasil
                </button>
                
                {isAgenAtauKeberangkatan ? (
                  <div className="flex items-center gap-1">
                    <button onClick={() => handlePrintThermal('bluetooth')} className="bg-blue-600 text-white px-3 py-1.5 rounded-md font-bold text-xs hover:bg-blue-700 shadow-sm flex items-center gap-1">
                      🖨️ Bluetooth
                    </button>
                    <button onClick={() => handlePrintThermal('serial')} className="bg-gray-700 text-white px-3 py-1.5 rounded-md font-bold text-xs hover:bg-gray-800 shadow-sm flex items-center gap-1">
                      🔌 USB
                    </button>
                  </div>
                ) : (
                  detailPilih.kanal === 'online' ? (
                    <button onClick={handleSimpan} className="bg-green-600 text-white px-3 py-1.5 rounded-md font-bold text-xs hover:bg-green-700 shadow-sm">
                      📥 Simpan Tiket
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button onClick={() => handlePrintThermal('bluetooth')} className="bg-blue-600 text-white px-3 py-1.5 rounded-md font-bold text-xs hover:bg-blue-700 shadow-sm flex items-center gap-1">
                        🖨️ Bluetooth
                      </button>
                      <button onClick={() => handlePrintThermal('serial')} className="bg-gray-700 text-white px-3 py-1.5 rounded-md font-bold text-xs hover:bg-gray-800 shadow-sm flex items-center gap-1">
                        🔌 USB
                      </button>
                    </div>
                  )
                )}
              </div>

              <div id="area-tiket-ulang" className="bg-white rounded-lg shadow-md p-4 md:p-6 text-gray-900 w-full border border-gray-200 print:shadow-none print:p-0 print:border-none">
                <div className="text-center mb-3 space-y-1">
                  <p className="font-bold text-xs md:text-sm leading-tight break-words">{detailPilih.kapal}</p>
                  <p className="text-[11px] md:text-sm leading-tight break-words">{detailPilih.jadwal}</p>
                  <p className="font-bold text-sm">{detailPilih.kode_tiket}</p>
                </div>
                
                <div className="flex justify-center mb-3">
                  {qrUrl ? (
                    <img src={qrUrl} alt="QR" className="w-32 h-32 md:w-40 md:h-40 object-contain" />
                  ) : (
                    <div className="w-32 h-32 md:w-40 md:h-40 bg-gray-100 rounded-md flex items-center justify-center">
                      <SpinWarna ukuran={32} teks="Memuat QR..." />
                    </div>
                  )}
                </div>

                <hr className="my-3 border-dashed border-gray-300" />
                
                <div className="text-[11px] md:text-sm space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Nama</span>
                    <span className="font-bold text-gray-900 text-right">
                      {namaBerkode(detailPilih.nama_penumpang, detailPilih)}
                    </span>
                  </div>
                  {detailPilih.is_anak && (
                    <div className="flex justify-between">
                      <span className="text-gray-500">Kategori</span>
                      <span className="font-bold text-gray-900 text-right">ANAK (&gt; 3 th)</span>
                    </div>
                  )}
                  {detailPilih.nama_balita && detailPilih.nama_balita.length > 0 && (
                    <div className="flex justify-between">
                      <span className="text-gray-500">Nama Bayi</span>
                      <span className="font-medium text-gray-900 text-right">{daftarBalitaBerkode(detailPilih.nama_balita)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-gray-500">Tgl / Jam</span>
                    <span className="font-medium text-gray-900">{detailPilih.tanggal} / {detailPilih.jam.substring(0,5)}</span>
                  </div>
                  <div className="flex justify-between items-center bg-blue-50 p-2 rounded -mx-2 mt-2">
                    <span className="text-blue-800 font-bold text-xs">Kursi</span>
                    <span className="font-bold text-blue-700 text-lg">{detailPilih.kursi}</span>
                  </div>
                </div>
                
                <hr className="my-3 border-dashed border-gray-300" />
                
                <div className="flex justify-between items-center gap-2">
                  <span className="font-bold text-gray-900 text-xs md:text-sm">Total Bayar</span>
                  <span className="flex items-baseline gap-1.5">
                    <span className="font-bold text-gray-900 text-sm md:text-lg">
                      {detailPilih.is_balita ? 'GRATIS (Bayi < 3 th, dipangku)' : `Rp ${detailPilih.harga.toLocaleString('id-ID')}`}
                    </span>
                    {!detailPilih.is_balita && labelMetodeBayar(detailPilih.metode_bayar) && (
                      <span className="font-bold text-gray-700 text-xs md:text-sm whitespace-nowrap">
                        {labelMetodeBayar(detailPilih.metode_bayar)}
                      </span>
                    )}
                  </span>
                </div>
                
                <div className="mt-3 text-center text-[9px] md:text-xs text-gray-400 border-t pt-2">
                  Perlihatkan e-tiket ke petugas<br/>
                  {detailPilih.teks_loket_layar}
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  )
}

export default function CetakUlangPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <CetakUlangContent />
    </Suspense>
  )
}