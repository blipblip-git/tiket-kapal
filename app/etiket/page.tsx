'use client'

import { useEffect, useRef, useState, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { supabase, getOperatorSession } from '@/lib/supabase'
import { fetchPublik } from '@/lib/publikFetch'
import { ambilPesananPublik, type PesananPublik } from '@/lib/publikPesanan'
import QRCode from 'qrcode'
import { tangkapGambarTiket } from '@/lib/gambarTiket'
import { buatBlobPdfTiket, buatBlobPdfTiketBanyak, unduhBlob } from '@/lib/pdfTiket'
import { namaBerkode, daftarBalitaBerkode } from '@/lib/kodePenumpang'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import ToastSingkat from '@/components/ToastSingkat'

type Detail = {
  rute_asal: string
  rute_tujuan: string
  tanggal: string
  jam_berangkat: string
  harga: number
  /** Biaya admin online per tiket dewasa milik penyewa (0 = tanpa biaya). */
  biayaAdmin: number
  nama_kapal: string
}

type TiketLengkap = {
  pesanan: PesananPublik
  nomor_kursi: string
  qrUrl: string
  nama_balita: string[]
}

type BarisTiket = {
  induk: PesananPublik
  anak: PesananPublik[]
}

function LayarMemuat({ teks }: { teks: string }) {
  return (
    <MemuatPenuh teks={teks} />
  )
}

/** Ikon unduh sederhana; warnanya ikut tombol (currentColor). */
function IkonUnduh({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  )
}

/**
 * Satu baris tiket = satu penumpang dewasa + balita yang menempel padanya.
 * Baris balita tidak dibuatkan boarding pass terpisah.
 */
function susunBarisTiket(data: PesananPublik[]): BarisTiket[] {
  const dewasa = data.filter((x) => !x.is_balita)
  const balita = data.filter((x) => x.is_balita)
  const terpakai = new Set<string>()
  // Tanpa induk_id/grup (RPC lama), balita hanya bisa dipastikan milik
  // orang tuanya kalau di URL memang hanya ada satu tiket dewasa.
  const hanyaSatuDewasa = dewasa.length === 1

  const baris: BarisTiket[] = dewasa.map((induk) => {
    const anak = balita.filter((b) => {
      if (terpakai.has(b.id)) return false
      if (b.induk_id) return b.induk_id === induk.id
      // Data lama: induk_id kosong. Tempelkan ke dewasa pertama di grup yang sama.
      if (b.grup_transaksi_id) {
        const dewasaPertama = dewasa.find(
          (d) => d.grup_transaksi_id && d.grup_transaksi_id === b.grup_transaksi_id
        )
        return dewasaPertama?.id === induk.id
      }
      return hanyaSatuDewasa
    })
    anak.forEach((b) => terpakai.add(b.id))
    return { induk, anak }
  })

  // Balita tanpa orang tua (data lama) tetap dicetak sebagai tiket sendiri.
  balita.filter((b) => !terpakai.has(b.id)).forEach((b) => baris.push({ induk: b, anak: [] }))
  return baris
}

function TiketCard({ tiket, detail }: { tiket: TiketLengkap; detail: Detail }) {
  // Yang dibayar pembeli online = harga tiket + biaya admin penyewa
  // (lib/payment/biayaAdmin.ts), jadi etiket harus memakai angka yang sama
  // dengan layar pembayaran. Balita tetap gratis.
  const hargaTampil = tiket.pesanan.is_balita ? 0 : detail.harga + detail.biayaAdmin

  return (
    <div className="thermal-card p-3 md:p-6 text-gray-900 bg-white flex flex-col">
      <div className="text-center mb-2 md:mb-4 space-y-1">
        <p className="font-bold text-xs md:text-sm leading-tight break-words">
          {detail.nama_kapal}
        </p>
        <p className="text-[11px] md:text-sm leading-tight break-words">
          {detail.rute_asal} - {detail.rute_tujuan}
        </p>
        <p className="font-bold text-xs md:text-sm thermal-title">{tiket.pesanan.kode_tiket}</p>
      </div>

      <div className="flex justify-center mb-2 md:mb-4">
        <img src={tiket.qrUrl} alt="QR Code" className="w-28 h-28 md:w-40 md:h-40 thermal-qr object-contain" />
      </div>

      <hr className="my-2 md:my-4 border-dashed border-gray-300" />

      <div className="text-[11px] md:text-sm space-y-1 md:space-y-2 thermal-text">
        <div className="flex justify-between">
          <span className="text-gray-500">Nama / Kursi</span>
          <span className="font-bold text-gray-900 text-right">
            {namaBerkode(tiket.pesanan.nama_penumpang, tiket.pesanan)}
            {' / '}{tiket.nomor_kursi}
          </span>
        </div>
        {/* Penanda ANAK (> 3 th): bayar penuh & punya kursi sendiri, jadi
            petugas di kapal tahu ini anak tanpa menganggapnya bayi. */}
        {tiket.pesanan.is_anak && (
          <div className="flex justify-between">
            <span className="text-gray-500">Kategori</span>
            <span className="font-bold text-gray-900 text-right">ANAK (&gt; 3 th)</span>
          </div>
        )}
        {tiket.nama_balita.length > 0 && (
          <div className="flex justify-between">
            <span className="text-gray-500">Bayi</span>
            <span className="font-medium text-gray-900 text-right">{daftarBalitaBerkode(tiket.nama_balita)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-gray-500">Tgl/Jam</span>
          <span className="font-medium text-gray-900">{detail.tanggal}/{detail.jam_berangkat.substring(0, 5)}</span>
        </div>
      </div>

      <hr className="my-2 md:my-4 border-dashed border-gray-300" />

      <div className="flex justify-between items-center thermal-text">
        <span className="font-bold text-gray-900 text-center w-full block text-xs md:text-sm">
          {tiket.pesanan.is_balita ? 'GRATIS (Bayi < 3 th, dipangku)' : `TOTAL: Rp ${hargaTampil.toLocaleString('id-ID')}`}
        </span>
      </div>

      <div className="mt-2 md:mt-4 text-center text-[9px] md:text-xs text-gray-400 border-t pt-1 md:pt-2 thermal-text">
        Perlihatkan e-tiket ke petugas<br/>
        Pembelian Online
      </div>
    </div>
  )
}

function EtiketPublikContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pesananParam = searchParams.get('pesanan')
  const dari = searchParams.get('dari')

  const [tiketList, setTiketList] = useState<TiketLengkap[]>([])
  const [detail, setDetail] = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pesanShare, setPesanShare] = useState('')
  // Pengganti popup "Tersimpan: ...": cukup satu kalimat yang hilang sendiri,
  // supaya tombol BUKA PDF / TUTUP tidak lagi menutupi tiket di HP.
  const [toast, setToast] = useState('')
  // Setiap tiket dirender jadi GAMBAR UTUH lalu ditampilkan sebagai <img>.
  // Alasannya: menu Android "Buka di Browser / Simpan gambar / Berbagi gambar /
  // Pindai kode QR" hanya muncul saat yang ditekan lama adalah elemen <img>.
  // Dulu yang <img> cuma QR-nya, jadi nama/rute/harga tidak bisa disimpan.
  // Kuncinya kode_tiket supaya tiap tiket punya gambar sendiri.
  const [gambarTiket, setGambarTiket] = useState<Record<string, string>>({})
  const [activeTiketIndex, setActiveTiketIndex] = useState(0)

  // Hasil tombol "Simpan Etiket" dulu disimpan di state untuk popup
  // Tersimpan/BUKA PDF/TUTUP. Sekarang cukup toast singkat (lihat `toast`).

  const [renderData, setRenderData] = useState<TiketLengkap | null>(null)
  const renderRef = useRef<HTMLDivElement>(null)

  const pesananIds = pesananParam ? pesananParam.split(',').filter(Boolean) : []

  async function fetchData() {
    try {
      const { data, error: errP } = await ambilPesananPublik(pesananIds)
      if (errP) throw new Error(errP)

      if (!data || data.length === 0) {
        setError('Tiket tidak ditemukan atau waktu pembayaran sudah habis.')
        return
      }

      if (data.some((x) => x.status !== 'paid')) {
        router.replace(`/pembayaran?pesanan=${pesananIds.join(',')}`)
        return
      }

      const baris = susunBarisTiket(data)
      if (baris.length === 0) {
        setError('Tiket tidak ditemukan.')
        return
      }

      const { data: j } = await supabase
        .from('jadwal')
        .select('rute_asal, rute_tujuan, tanggal, jam_berangkat, harga, kapal_id')
        .eq('id', baris[0].induk.jadwal_id)
        .maybeSingle()

      let namaKapal = '-'
      if (j?.kapal_id) {
        const { data: kap } = await supabase
          .from('kapal')
          .select('nama')
          .eq('id', j.kapal_id)
          .maybeSingle()
        if (kap?.nama) namaKapal = kap.nama
      }

      const ruteAsal = j?.rute_asal || '-'
      const ruteTujuan = j?.rute_tujuan || '-'

      // Biaya admin online penyewa dihitung server (angka yang sama dengan
      // halaman /pembayaran), supaya nominal di etiket = nominal yang dibayar.
      // Tiket loket tidak dikenai biaya admin online.
      let biayaAdmin = 0
      const tiketOnline = data.some((x) => String(x.kanal || '').toLowerCase() === 'online')
      if (tiketOnline) {
        try {
          const res = await fetchPublik(
            `/api/publik/metode?pesanan=${encodeURIComponent(pesananIds.join(','))}`
          )
          const hasil = await res.json()
          if (res.ok) biayaAdmin = Math.max(0, Math.round(Number(hasil?.biayaAdmin) || 0))
        } catch {
          // Gagal memuat biaya: etiket tetap dicetak dengan harga tiket saja.
        }
      }

      setDetail({
        rute_asal: ruteAsal,
        rute_tujuan: ruteTujuan,
        tanggal: j?.tanggal || '-',
        jam_berangkat: j?.jam_berangkat || '',
        harga: Number(j?.harga || 0),
        biayaAdmin,
        nama_kapal: namaKapal
      })

      const tiketLengkap: TiketLengkap[] = []

      for (const { induk, anak } of baris) {
        // Nomor kursi penumpang. Anak (> 3 th) selalu punya kursi sendiri sejak
        // sistem memilihkan kursi sebelah orang tuanya; '-' hanya untuk tiket
        // lama yang tersimpan sebelum aturan itu berlaku / data kursi terhapus.
        let nomorKursi = '-'
        if (induk.kursi_id) {
          const { data: k } = await supabase
            .from('kursi')
            .select('nomor_kursi')
            .eq('id', induk.kursi_id)
            .maybeSingle()
          if (k?.nomor_kursi) nomorKursi = k.nomor_kursi
        }

        const qrUrl = await QRCode.toDataURL(induk.kode_tiket, {
          width: 200,
          margin: 1
        })

        tiketLengkap.push({
          pesanan: induk,
          nomor_kursi: nomorKursi,
          qrUrl,
          nama_balita: anak.map((a) => a.nama_penumpang)
        })
      }

      setTiketList(tiketLengkap)
    } catch (err) {
      console.error(err)
      const pesan = err instanceof Error ? err.message : 'Kesalahan tidak diketahui'
      setError('Gagal memuat e-tiket: ' + pesan)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let dibatalkan = false

    async function init() {
      // Staf yang membuka e-tiket (termasuk alur loket/agen) tetap memakai
      // halaman pusat-kontrol yang punya cetak thermal & data penjual.
      // Pembeli online TIDAK punya sesi, jadi tidak boleh ditendang ke /superadmin.
      const sesiLokal = getOperatorSession()
      const { data: { session } } = await supabase.auth.getSession()

      if (dibatalkan) return

      if (dari || sesiLokal || session) {
        const kanalParam = dari ? `&dari=${encodeURIComponent(dari)}` : ''
        router.replace(`/superadmin/pusat-kontrol/etiket?pesanan=${pesananParam || ''}${kanalParam}`)
        return
      }

      if (!pesananParam || pesananIds.length === 0) {
        router.replace('/')
        return
      }

      await fetchData()
    }

    init()
    return () => {
      dibatalkan = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Semua kebutuhan gambar (tampilan tiket, Simpan Etiket)
  // mengambil dari SATU sumber: kartu tersembunyi selebar 350px. Kartu yang
  // tampil ikut aturan `md:` milik layar, sehingga di tablet hasil tangkapannya
  // bisa lebih lebar dan terpotong; dengan lebar tetap, hasil di HP, tablet,
  // dan laptop sama persis.
  //
  // Permintaan diantrekan karena halaman ini menangkap gambar otomatis saat
  // dibuka; tanpa antrean, aksi PDF yang ditekan berbarengan bisa memakai
  // wadah render yang sama dan menghasilkan gambar tiket yang salah.
  async function tangkapSatuTiket(t: TiketLengkap): Promise<string> {
    setRenderData(t)

    // Biarkan React memasang wadah + QR (data URL) ter-decode lebih dulu.
    await new Promise((r) => setTimeout(r, 80))
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    if (typeof document !== 'undefined' && document.fonts?.ready) await document.fonts.ready

    const node = renderRef.current
    if (!node) throw new Error('Area render tiket belum siap.')

    await Promise.all(
      Array.from(node.querySelectorAll('img')).map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((selesai) => {
              img.onload = () => selesai()
              img.onerror = () => selesai()
            })
      )
    )

    try {
      return await tangkapGambarTiket(node)
    } finally {
      setRenderData(null)
    }
  }

  const antreanTangkap = useRef<Promise<unknown>>(Promise.resolve())

  function tangkapDariRender(t: TiketLengkap): Promise<string> {
    const tugas = antreanTangkap.current.then(() => tangkapSatuTiket(t))
    antreanTangkap.current = tugas.catch(() => undefined)
    return tugas
  }

  // Begitu data tiket siap, tiap tiket dirender jadi gambar. Selama proses
  // (biasanya < 1 detik) TiketCard HTML tetap tampil supaya layar tidak kosong.
  useEffect(() => {
    if (!detail || tiketList.length === 0) return

    let dibatalkan = false

    ;(async () => {
      for (const t of tiketList) {
        const kode = t.pesanan.kode_tiket
        if (dibatalkan) return

        try {
          const dataUrl = await tangkapDariRender(t)
          if (dibatalkan) return
          setGambarTiket((prev) => ({ ...prev, [kode]: dataUrl }))
        } catch (err) {
          // Gagal render bukan alasan menahan tiket: HTML tetap tampil dan
          // QR-nya masih bisa dipindai petugas.
          console.error('Gagal membuat gambar tiket', kode, err)
        }
      }
    })()

    return () => {
      dibatalkan = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, tiketList])

  // '' = tidak sedang menyimpan, 'satu' = tiket yang tampil, 'semua' = satu PDF
  // berisi seluruh tiket satu grup. Dipakai untuk mematikan kedua tombol selama
  // proses supaya ketukan ganda tidak menumpuk pekerjaan render.
  const [menyimpan, setMenyimpan] = useState<'' | 'satu' | 'semua'>('')

  function namaBerkasAman(teks: string): string {
    return String(teks || '')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
  }

  async function simpanPdfSatu(t: TiketLengkap) {
    if (menyimpan) return
    setPesanShare('')
    setMenyimpan('satu')
    try {
      const dataUrl = await tangkapDariRender(t)
      const namaDepan = t.pesanan.nama_penumpang.split(' ')[0] || 'Tiket'
      const nama = `${namaBerkasAman(`${namaDepan}-${t.pesanan.kode_tiket}`) || 'Tiket'}.pdf`

      const blob = await buatBlobPdfTiket(dataUrl)
      unduhBlob(blob, nama)

      // Satu kalimat lalu hilang sendiri; tidak ada lagi panel "BUKA PDF /
      // TUTUP" yang menutupi tiket (dan tidak ada navigator.canShare yang bisa
      // melempar error di browser lama).
      setToast('E-tiket berhasil disimpan')
    } catch (err) {
      console.error('Gagal menyimpan etiket:', err)
      setPesanShare('Gagal menyimpan etiket.')
    } finally {
      setMenyimpan('')
    }
  }

  /**
   * "Simpan Semua" = SATU file PDF berisi semua tiket (1 tiket = 1 halaman).
   *
   * Tidak mengunduh berkas satu per satu karena HP/tablet hanya mengizinkan
   * satu unduhan per ketukan; unduhan kedua dan seterusnya diblokir browser,
   * sehingga pembeli cuma dapat tiket pertama. Satu file juga lebih mudah
   * dibagikan lewat WhatsApp/email.
   */
  async function simpanPdfSemua() {
    if (menyimpan || tiketList.length === 0) return
    setPesanShare('')
    setMenyimpan('semua')
    try {
      const gambar: string[] = []
      for (const tiket of tiketList) {
        gambar.push(await tangkapDariRender(tiket))
      }

      const blob = await buatBlobPdfTiketBanyak(gambar)
      const dasar = namaBerkasAman(`E-Tiket-${detail?.tanggal || ''}-${tiketList.length}tiket`) || 'E-Tiket'
      unduhBlob(blob, `${dasar}.pdf`)

      setToast(`Semua ${tiketList.length} e-tiket disimpan dalam 1 PDF`)
    } catch (err) {
      console.error('Gagal menyimpan semua etiket:', err)
      setPesanShare('Gagal menyimpan semua etiket.')
    } finally {
      setMenyimpan('')
    }
  }

  function handleKembali() {
    router.replace('/')
  }

  if (loading) return <LayarMemuat teks="Memuat e-tiket Anda..." />

  if (error) {
    return (
      <div className="min-h-[100dvh] bg-gray-50 flex flex-col items-center justify-center p-6">
        <p className="text-center text-red-600 font-medium mb-4">{error}</p>
        <button
          onClick={handleKembali}
          className="bg-blue-600 text-white px-4 py-2 rounded-md text-sm font-bold hover:bg-blue-700"
        >
          Kembali ke Beranda
        </button>
      </div>
    )
  }

  if (tiketList.length === 0 || !detail) {
    return (
      <div className="min-h-[100dvh] bg-gray-50 flex flex-col items-center justify-center p-6">
        <p className="text-center text-gray-700 font-medium mb-4">Data tiket tidak lengkap.</p>
        <button
          onClick={handleKembali}
          className="bg-blue-600 text-white px-4 py-2 rounded-md text-sm font-bold hover:bg-blue-700"
        >
          Kembali ke Beranda
        </button>
      </div>
    )
  }

  const t = tiketList[Math.min(activeTiketIndex, tiketList.length - 1)]

  return (
    <div className="h-[100dvh] w-full bg-gray-100 flex flex-col overflow-hidden">
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page { size: 58mm auto; margin: 0; }
          body { margin: 0; padding: 0; background: white; -webkit-print-color-adjust: exact; }
          .print-hidden { display: none !important; }
          body * { visibility: hidden; }
          .thermal-wrapper, .thermal-wrapper * { visibility: visible; }
          .thermal-wrapper { position: absolute; left: 0; top: 0; width: 100%; margin: 0; padding: 5px; }
          .thermal-card { box-shadow: none !important; border: none !important; padding: 0 !important; }
        }
      `}} />

      <div className="flex-shrink-0 bg-white shadow-sm z-10 px-3 py-2 md:px-6 md:py-4 print-hidden">
        <div className="max-w-md mx-auto flex justify-between items-center">
          <button
            onClick={handleKembali}
            className="text-blue-600 text-[11px] md:text-sm hover:underline font-medium bg-gray-50 px-2 py-1.5 md:px-3 md:py-1.5 rounded border border-gray-200"
          >
            ← Halaman Utama
          </button>
          <div className="text-right">
            <h1 className="text-base md:text-xl font-bold text-gray-900">E-Tiket</h1>
            <p className="text-[10px] md:text-xs text-gray-600">
              Online • Total {tiketList.length} tiket
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto w-full pb-24 print:pb-0">
        <div className="max-w-md mx-auto p-3 md:p-4 space-y-3 md:space-y-6">
          {pesanShare && (
            <p className="text-[10px] md:text-sm text-center text-gray-900 mb-2 bg-yellow-100 p-2 rounded print-hidden">
              {pesanShare}
            </p>
          )}

          {/* Tab tiket: nomor + NAMA penumpang yang tertera di tiket
              ("Tiket #1 Kujang"), bukan lagi "Dewasa/Anak", supaya pembeli
              langsung tahu tiket mana milik siapa. */}
          {tiketList.length > 1 && (
            <div className="flex overflow-x-auto gap-1 pb-1 mb-2 print-hidden">
              {tiketList.map((_, i) => (
                <button
                  key={i}
                  onClick={() => setActiveTiketIndex(i)}
                  title={`Tiket #${i + 1} - ${tiketList[i].pesanan.nama_penumpang}`}
                  className={`flex-shrink-0 whitespace-nowrap px-3 py-1.5 text-xs md:text-sm rounded-t-lg font-medium transition-colors ${
                    activeTiketIndex === i
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                  }`}
                >
                  Tiket #{i + 1}{' '}
                  {String(tiketList[i].pesanan.nama_penumpang || '').trim() ||
                    (tiketList[i].pesanan.is_anak ? 'Anak' : 'Dewasa')}
                </button>
              ))}
            </div>
          )}

          <div className="bg-white rounded-lg shadow-md overflow-hidden print:shadow-none print:border-none border border-gray-200 flex flex-col thermal-wrapper">
            <div className="bg-blue-600 text-white px-3 py-1.5 md:px-4 md:py-2 text-[10px] md:text-sm font-medium print-hidden text-center">
              Tiket #{activeTiketIndex + 1} dari {tiketList.length}
            </div>

            <div className="bg-white">
              {/* Cegah tekan-lama pada gambar ikut terbawa saat cetak: gambar
                  hanya untuk layar, versi HTML dipakai untuk printer thermal. */}
              {gambarTiket[t.pesanan.kode_tiket] && (
                <img
                  src={gambarTiket[t.pesanan.kode_tiket]}
                  alt={`E-Tiket ${t.pesanan.kode_tiket} - ${t.pesanan.nama_penumpang}`}
                  className="block w-full h-auto print:hidden"
                />
              )}

              {/* Selama gambar belum jadi (biasanya < 1 detik) HTML ini yang
                  tampil; setelah itu disembunyikan di layar tapi tetap dipakai
                  saat dicetak ke printer thermal. */}
              <div className={gambarTiket[t.pesanan.kode_tiket] ? 'hidden print:block' : ''}>
                <TiketCard tiket={t} detail={detail} />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex-shrink-0 bg-white border-t border-gray-200 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] z-20 print-hidden relative">
        <div className="max-w-md mx-auto px-3 py-2 md:px-4 md:py-3 space-y-2">
          {/* "Simpan Semua" hanya muncul kalau grupnya lebih dari 1 tiket.
              Semua perangkat (HP, tablet, laptop) memakai tombol yang sama:
              SATU PDF berisi seluruh tiket, karena HP/tablet memblokir unduhan
              kedua dan seterusnya. */}
          {tiketList.length > 1 && (
            <button
              onClick={simpanPdfSemua}
              disabled={Boolean(menyimpan)}
              className="w-full inline-flex items-center justify-center gap-2 bg-blue-600 text-white py-3 md:py-3.5 rounded-md hover:bg-blue-700 active:bg-blue-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-sm md:text-base font-bold shadow-sm transition-colors"
            >
              {menyimpan === 'semua' ? (
                <SpinTombol teks="Menyiapkan PDF..." />
              ) : (
                <>
                  <IkonUnduh className="w-4 h-4 md:w-5 md:h-5" />
                  Simpan Semua ({tiketList.length} Tiket)
                </>
              )}
            </button>
          )}

          <button
            onClick={() => simpanPdfSatu(t)}
            disabled={Boolean(menyimpan)}
            className={
              tiketList.length > 1
                ? 'w-full inline-flex items-center justify-center gap-2 bg-white text-blue-700 border-2 border-blue-600 py-2.5 md:py-3 rounded-md hover:bg-blue-50 active:bg-blue-100 disabled:border-gray-300 disabled:text-gray-400 disabled:cursor-not-allowed text-sm md:text-base font-bold shadow-sm transition-colors'
                : 'w-full inline-flex items-center justify-center gap-2 bg-blue-600 text-white py-3 md:py-3.5 rounded-md hover:bg-blue-700 active:bg-blue-800 disabled:bg-gray-400 disabled:cursor-not-allowed text-sm md:text-base font-bold shadow-sm transition-colors'
            }
          >
            {menyimpan === 'satu' ? (
              <SpinTombol teks="Menyimpan..." />
            ) : (
              <>
                <IkonUnduh className="w-4 h-4 md:w-5 md:h-5" />
                {tiketList.length > 1 ? 'Simpan Etiket Ini' : 'Simpan Etiket'}
              </>
            )}
          </button>

          {/* HP & tablet: PDF tidak masuk Galeri. Tekan-lama gambar etiket tetap
              jadi jalan untuk menyimpan gambar / membagikannya ke WhatsApp. */}
          <p className="text-[10px] md:text-[11px] text-gray-500 text-center leading-snug">
            {tiketList.length > 1 ? `${tiketList.length} e-tiket disimpan dalam 1 file PDF. ` : ''}
            PDF masuk folder Unduhan/File. Di HP/tablet, tekan &amp; tahan gambar etiket untuk simpan gambar atau bagikan.
          </p>
        </div>
      </div>

      <div style={{ position: 'absolute', top: '-9999px', left: '-9999px' }}>
        {renderData && (
          <div ref={renderRef} className="bg-white" style={{ width: '350px' }}>
            <TiketCard tiket={renderData} detail={detail} />
          </div>
        )}
      </div>

      <ToastSingkat teks={toast} onSelesai={() => setToast('')} />

    </div>
  )
}

export default function EtiketPage() {
  return (
    <Suspense fallback={<LayarMemuat teks="Memuat e-tiket..." />}>
      <EtiketPublikContent />
    </Suspense>
  )
}







