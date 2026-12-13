'use client'

// components/KtpScanner.tsx
// Layar "Scan KTP" (agen & petugas loket, juga pembelian online /form):
// foto KTP -> **hanya Nama & NIK** terisi.
//
// ⚠️ 5 Des 2026: KOMPONEN INI SEDANG DIMATIKAN. Ketiga halaman pemakainya
// (/form, /loket-jual, /agen/loket-jual) memeriksa `SCAN_KTP_AKTIF`
// (lib/fiturKtp.ts) dan nilainya sekarang `false` → tombol "📸 Scan KTP" tidak
// dirender, panel kamera tidak pernah dimuat, dan Nama & NIK diisi manual.
// Kode di bawah sengaja TIDAK dihapus supaya bisa dihidupkan lagi dengan satu
// saklar; /api/ktp/baca juga menolak lebih awal selama saklar mati.
//
// Cara kerja (diperbarui 5 Des 2026 — tambahan: mesin AI + pemeriksaan foto):
//  0. FOTO DINILAI DULU. Foto kamera HP sering kabur/gelap/silau, dan itulah
//     penyebab utama "tidak terdeteksi". Setelah foto diambil, ketajaman &
//     kecerahan diukur (lib/ocrKtp: ukurKualitasFoto) dan pengguna diminta
//     foto ulang SEBELUM menunggu proses yang lama.
//  1. JALUR AI (opsional, hasil jauh lebih baik): kalau server punya
//     `GEMINI_API_KEY`, foto **dipotong dulu** ke area baris NIK + baris Nama
//     (V-KTPCROP1, lib/ocrKtp: siapkanGambarAi) lalu potongan itu yang dikirim
//     ke /api/ktp/baca. Foto KTP utuh TIDAK dikirim → kuota token Gemini hemat
//     & jawaban lebih cepat. KTP miring dikoreksi dulu (toleransi ±25°); kalau
//     area NIK/Nama tidak terdeteksi, foto utuh dipakai sebagai cadangan. Kalau
//     kuncinya tidak ada, endpoint menjawab "tidak aktif" dan gambar TIDAK
//     dikirim ke mana pun.
//  2. KALAU AI TIDAK AKTIF / hasilnya kurang: mesin di HP (tesseract.js)
//     memotong baris NIK (garis kuning) & baris Nama (garis biru), diperbesar,
//     dijadikan abu-abu, kontrasnya direnggangkan, lalu ditegaskan dengan
//     Sauvola. NIK dibaca dua variasi (tegas & lembut) dan dipilih kandidat
//     paling wajar.
//  3. CADANGAN TERAKHIR: kalau potongan baris tetap gagal (kartu tidak pas di
//     bingkai), SELURUH kartu dibaca sekali lalu NIK & nama dicari dari semua
//     teksnya.
//  4. Hasil selalu bisa dikoreksi; potongan baris NIK & Nama yang dibaca mesin
//     ditampilkan sebagai pratinjau supaya pengguna bisa menilai sendiri.
//
// Catatan: NIK tetap OPSIONAL untuk penjualan offline (lib/nik.ts) dan yang
// tersimpan di kolom pesanan.nik hanya versi tersamar — NIK utuh masuk tabel
// tertutup public.pesanan_nik (lihat supabase/nik-aman.sql).

import { useCallback, useRef, useState } from 'react'
import Webcam from 'react-webcam'
import Tesseract from 'tesseract.js'
import { bersihkanNik, pesanNikTidakValid } from '@/lib/nik'
import { bacaKtpDenganAi } from '@/lib/ktpAi'
import {
  WILAYAH_NAMA,
  WILAYAH_NIK,
  ekstrakNama,
  hitungSkala,
  kandidatNik,
  kanvasKeDataUrl,
  kotakDiDalam,
  muatGambar,
  pesanKualitasFoto,
  pesanNikTidakWajar,
  pilihNik,
  ringkasUkuranDataUrl,
  siapkanGambarAi,
  siapkanPotongan,
  ukurKualitasFoto,
  type HasilGambarAi,
  type Kotak,
} from '@/lib/ocrKtp'

interface KtpScannerProps {
  onScanSuccess: (nama: string, nik: string) => void
}

type Tahap = 'pilih' | 'kamera' | 'review' | 'hasil'

/** Ukuran berkas untuk ditampilkan ke pengguna: 48 (KB) atau 1,2 (MB). */
function ukuranRingkas(byte: number): string {
  if (!byte) return '0'
  if (byte < 1024 * 1024) return String(Math.max(1, Math.round(byte / 1024)))
  return (byte / (1024 * 1024)).toFixed(1).replace('.', ',')
}

export default function KtpScanner({ onScanSuccess }: KtpScannerProps) {
  const [mode, setMode] = useState<Tahap>('pilih')
  const [image, setImage] = useState<string | null>(null)
  const [kartu, setKartu] = useState<Kotak | null>(null)
  const [loading, setLoading] = useState(false)
  const [tahap, setTahap] = useState('')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')

  // Hasil OCR yang bisa diedit
  const [hasilNama, setHasilNama] = useState('')
  const [hasilNik, setHasilNik] = useState('')
  const [keyakinanNik, setKeyakinanNik] = useState<number | null>(null)
  const [potonganNik, setPotonganNik] = useState<string | null>(null)
  // Pratinjau potongan baris nama (yang dibaca mesin), pasangan dari potonganNik.
  const [potonganNama, setPotonganNama] = useState<string | null>(null)
  /** Saran "foto ulang" dari pemeriksaan ketajaman/kecerahan foto. */
  const [peringatanFoto, setPeringatanFoto] = useState<string | null>(null)
  /** Mesin yang akhirnya dipakai: "AI (gemini-..)" atau "pembaca HP". */
  const [mesinBaca, setMesinBaca] = useState('')
  /**
   * Potongan gambar yang benar-benar dikirim ke mesin AI + ukuran foto aslinya.
   * Ditampilkan di layar hasil supaya pengguna (dan pemilik) bisa melihat bahwa
   * yang dikirim hanya baris NIK & Nama, bukan foto KTP utuh.
   */
  const [kirimanAi, setKirimanAi] = useState<{ potongan: HasilGambarAi; asli: number } | null>(null)

  const webcamRef = useRef<Webcam>(null)
  const bingkaiRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  /**
   * Ukuran bingkai di layar -> kotak piksel di dalam foto.
   * getScreenshot() menghasilkan gambar seukuran video asli, sedangkan bingkai
   * diukur dalam piksel layar, jadi keduanya harus dikalikan skala yang sama.
   */
  const ukurKotakKartu = useCallback((): Kotak | null => {
    const video = webcamRef.current?.video
    const bingkai = bingkaiRef.current
    if (!video || !bingkai) return null

    const kotakVideo = video.getBoundingClientRect()
    const kotakBingkai = bingkai.getBoundingClientRect()
    if (kotakVideo.width < 8 || kotakVideo.height < 8 || kotakBingkai.width < 8) return null

    const lebarAsli = video.videoWidth || kotakVideo.width
    const tinggiAsli = video.videoHeight || kotakVideo.height
    const skala = lebarAsli / kotakVideo.width

    const x = Math.max(0, (kotakBingkai.left - kotakVideo.left) * skala)
    const y = Math.max(0, (kotakBingkai.top - kotakVideo.top) * skala)
    const lebar = Math.min(lebarAsli - x, kotakBingkai.width * skala)
    const tinggi = Math.min(tinggiAsli - y, kotakBingkai.height * skala)
    if (lebar < 80 || tinggi < 40) return null

    return { x, y, lebar, tinggi }
  }, [])

  /**
   * Periksa ketajaman & kecerahan foto begitu diambil. Hasilnya hanya saran
   * ("foto ulang"), tidak menghalangi: pengguna tetap boleh memproses foto.
   */
  const nilaiFoto = useCallback(async (sumber: string, kotak: Kotak | null) => {
    setPeringatanFoto(null)
    try {
      const gambar = await muatGambar(sumber)
      const kotakKartu: Kotak =
        kotak ?? { x: 0, y: 0, lebar: gambar.naturalWidth, tinggi: gambar.naturalHeight }
      setPeringatanFoto(pesanKualitasFoto(ukurKualitasFoto(gambar, kotakKartu)))
    } catch {
      setPeringatanFoto(null)
    }
  }, [])

  const capture = useCallback(() => {
    const kotak = ukurKotakKartu()
    const gambar = webcamRef.current?.getScreenshot()
    if (!gambar) {
      setError('Kamera belum siap. Tunggu sebentar lalu tekan Ambil Gambar lagi.')
      return
    }
    setKartu(kotak)
    setImage(gambar)
    setError('')
    setPeringatanFoto(null)
    setMode('review')
    void nilaiFoto(gambar, kotak)
  }, [nilaiFoto, ukurKotakKartu])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (event) => {
      const sumber = (event.target?.result as string) || null
      setImage(sumber)
      // Foto dari galeri tidak punya bingkai: seluruh gambar dianggap kartu.
      setKartu(null)
      setError('')
      setMode('review')
      if (sumber) void nilaiFoto(sumber, null)
    }
    reader.readAsDataURL(file)
  }

  const prosesOcr = async () => {
    if (!image) return
    setLoading(true)
    setError('')
    setProgress(0)
    setTahap('Menyiapkan mesin pembaca...')

    try {
      const gambar = await muatGambar(image)
      const kotakKartu: Kotak =
        kartu ?? { x: 0, y: 0, lebar: gambar.naturalWidth, tinggi: gambar.naturalHeight }
      const kotakNik = kotakDiDalam(kotakKartu, WILAYAH_NIK)
      const kotakNama = kotakDiDalam(kotakKartu, WILAYAH_NAMA)

      // --- 0. JALUR AI (opsional) --------------------------------------
      // Sebelum dikirim, foto DIPOTONG dulu ke area baris NIK + baris Nama
      // (lib/ocrKtp: siapkanGambarAi, V-KTPCROP1). Foto KTP utuh TIDAK dikirim:
      // token Gemini jauh lebih hemat, jawaban lebih cepat, dan huruf NIK/Nama
      // tetap tajam karena hanya sekali penskalaan. Kalau kartu tidak terdeteksi
      // (foto gelap/kabur), fungsi itu mengembalikan foto utuh yang diperkecil
      // sebagai cadangan — scan tidak pernah gagal karena auto-crop.
      setTahap('Memotong area NIK & Nama...')
      const potongan = siapkanGambarAi(gambar, { kotakKartu: kartu })
      setKirimanAi({ potongan, asli: ringkasUkuranDataUrl(image) })

      // Kalau server punya GEMINI_API_KEY, potongan dibaca model AI yang jauh
      // lebih tahan terhadap KTP miring/silau. Kalau tidak aktif, fungsi ini
      // kembali tanpa mengirim apa pun — gambar tetap di HP.
      setTahap('Mencoba mesin AI...')
      const hasilAi = await bacaKtpDenganAi(potongan.dataUrl)
      const namaAi = hasilAi.aktif ? hasilAi.nama : ''
      const nikAi = hasilAi.aktif ? hasilAi.nik : ''
      const nikAiSah = /^\d{16}$/.test(nikAi)
      const labelAi = hasilAi.aktif ? `AI (${hasilAi.mesin || 'gemini'})` : ''

      // AI sudah memberi nama DAN NIK: tesseract tidak perlu dijalankan
      // (di HP kelas bawah prosesnya bisa 10–30 detik).
      if (nikAiSah && namaAi) {
        setHasilNama(namaAi)
        setHasilNik(nikAi)
        setKeyakinanNik(null)
        setPotonganNik(null)
        setPotonganNama(null)
        setMesinBaca(labelAi)
        setProgress(100)
        setMode('hasil')
        return
      }

      // Yang dibaca lebih dulu hanya baris NIK & baris Nama (data lain di KTP
      // tidak dibutuhkan tiket). Kalau dua potongan itu gagal, langkah 3 di
      // bawah membaca seluruh kartu sebagai cadangan.
      const nikTegas = siapkanPotongan(gambar, kotakNik, {
        skala: hitungSkala(kotakNik),
        binar: true,
        k: 0.18,
      })
      const nikLembut = siapkanPotongan(gambar, kotakNik, {
        skala: hitungSkala(kotakNik),
        binar: false,
      })
      const namaLembut = siapkanPotongan(gambar, kotakNama, {
        skala: hitungSkala(kotakNama, 120),
        binar: false,
        bingkai: 16,
      })
      setPotonganNik(kanvasKeDataUrl(nikTegas))
      setPotonganNama(kanvasKeDataUrl(namaLembut))

      const worker = await Tesseract.createWorker('ind', Tesseract.OEM.LSTM_ONLY, {
        logger: (pesan) => {
          if (pesan.status === 'recognizing text') setProgress(Math.round(pesan.progress * 100))
        },
      })

      try {
        // --- 1. NIK dari potongan baris NIK ---
        // `user_defined_dpi` wajib: tanpa itu mesin LSTM menebak ukuran huruf
        // dan hasilnya lebih buruk pada gambar hasil perbesaran.
        // `tessedit_char_whitelist` SENGAJA tidak dipakai: pada mesin LSTM
        // whitelist sering "menghilangkan" digit, sedangkan normalisasiAngka()
        // sudah membetulkan O->0, I->1, S->5, B->8, dst. Dua variasi gambar
        // (tegas & lembut) dipakai supaya peluang NIK terbaca berlipat.
        await worker.setParameters({
          tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE,
          user_defined_dpi: '300',
          preserve_interword_spaces: '0',
        })

        let nikTerpilih: ReturnType<typeof pilihNik> = null
        if (!nikAiSah) {
          setTahap('Membaca NIK (1/2)...')
          const bacaNikTegas = await worker.recognize(nikTegas)

          setTahap('Membaca NIK (2/2)...')
          const bacaNikLembut = await worker.recognize(nikLembut)

          nikTerpilih = pilihNik([
            ...kandidatNik(bacaNikTegas.data.text).map((nik) => ({
              nik,
              keyakinan: bacaNikTegas.data.confidence,
            })),
            ...kandidatNik(bacaNikLembut.data.text).map((nik) => ({
              nik,
              keyakinan: bacaNikLembut.data.confidence,
            })),
          ])
        }

        // --- 2. NAMA dari potongan baris Nama ---
        let namaLokal = ''
        if (!namaAi) {
          await worker.setParameters({
            tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE,
            user_defined_dpi: '300',
          })

          setTahap('Membaca nama...')
          const bacaNama = await worker.recognize(namaLembut)
          namaLokal = ekstrakNama(bacaNama.data.text)

          if (!namaLokal) {
            // Cadangan: potongan nama ditegaskan (Sauvola) — membantu foto pudar.
            setTahap('Membaca nama (variasi 2)...')
            const namaTegas = siapkanPotongan(gambar, kotakNama, {
              skala: hitungSkala(kotakNama, 120),
              binar: true,
              k: 0.2,
              bingkai: 16,
            })
            const bacaNamaTegas = await worker.recognize(namaTegas)
            namaLokal = ekstrakNama(bacaNamaTegas.data.text)
          }
        }

        // --- 3. CADANGAN: SELURUH kartu dibaca sekali -------------------
        // Dipakai kalau potongan baris meleset: kartu tidak pas di bingkai,
        // foto dari galeri, atau posisi KTP di dalam bingkai bergeser.
        if (!nikTerpilih || !namaLokal) {
          setTahap('Membaca ulang seluruh kartu...')
          const kartuPenuh = siapkanPotongan(gambar, kotakKartu, {
            skala: hitungSkala(kotakKartu, 60, 1800),
            binar: false,
          })
          await worker.setParameters({
            tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK,
            user_defined_dpi: '300',
          })
          const bacaKartu = await worker.recognize(kartuPenuh)
          const teksKartu = bacaKartu.data.text
          if (!nikTerpilih) {
            nikTerpilih = pilihNik(
              kandidatNik(teksKartu).map((nik) => ({
                nik,
                keyakinan: bacaKartu.data.confidence,
              })),
            )
          }
          if (!namaLokal) namaLokal = ekstrakNama(teksKartu)
        }

        setHasilNama(namaAi || namaLokal)
        setHasilNik(nikAiSah ? nikAi : nikTerpilih?.nik || '')
        setKeyakinanNik(nikAiSah ? null : nikTerpilih ? nikTerpilih.keyakinan : null)
        setMesinBaca(labelAi ? `${labelAi} + pembaca HP` : 'pembaca HP (tesseract)')
        setProgress(100)
        setMode('hasil')
      } finally {
        await worker.terminate()
      }
    } catch (err) {
      const pesan = err instanceof Error ? err.message : String(err)
      setError(`Gagal membaca KTP: ${pesan}. Coba foto ulang dengan cahaya cukup.`)
    } finally {
      setLoading(false)
      setTahap('')
    }
  }

  const handleGunakanData = () => {
    onScanSuccess(hasilNama.trim(), bersihkanNik(hasilNik))
    resetAll()
  }

  const resetAll = () => {
    setImage(null)
    setKartu(null)
    setError('')
    setProgress(0)
    setTahap('')
    setHasilNama('')
    setHasilNik('')
    setKeyakinanNik(null)
    setPotonganNik(null)
    setPotonganNama(null)
    setPeringatanFoto(null)
    setMesinBaca('')
    setKirimanAi(null)
    setMode('pilih')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const peringatanNik = hasilNik ? pesanNikTidakWajar(hasilNik) || pesanNikTidakValid(hasilNik, 'penumpang') : null
  const adaIsi = Boolean(hasilNama.trim() || bersihkanNik(hasilNik))

  return (
    <div className="border border-gray-300 rounded-lg p-3 bg-gray-50">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-sm font-semibold text-gray-700">Scan KTP</h3>
        <span className="text-[10px] text-gray-500">Hanya Nama &amp; NIK</span>
      </div>

      <input name="pilih-berkas-gambar-ktp" aria-label="Pilih berkas gambar KTP"
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        ref={fileInputRef}
        className="hidden"
      />

      {mode === 'pilih' && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setError('')
              setMode('kamera')
            }}
            className="w-full py-2.5 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 flex items-center justify-center gap-2"
          >
            📷 Buka Kamera
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-2.5 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 flex items-center justify-center gap-2"
          >
            🖼️ Pilih Foto dari Galeri
          </button>
          <p className="text-[10px] text-gray-500 text-center leading-snug">
            Foto diproses di HP ini. Kalau mesin AI aktif, yang dikirim hanya potongan baris NIK &amp;
            Nama — bukan foto KTP utuh.
          </p>
        </div>
      )}

      {mode === 'kamera' && (
        <div className="space-y-3">
          <div className="relative rounded-md overflow-hidden bg-black">
            <Webcam
              audio={false}
              ref={webcamRef}
              screenshotFormat="image/jpeg"
              videoConstraints={{
                facingMode: { ideal: 'environment' },
                width: { ideal: 1920 },
                height: { ideal: 1080 },
              }}
              className="w-full h-auto"
            />
            {/* Bingkai ukuran KTP. Kotak ini yang diukur saat memotong foto. */}
            <div
              ref={bingkaiRef}
              style={{ aspectRatio: '85.6 / 54' }}
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[92%] rounded-md border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
            >
              <div className="absolute left-[3%] right-[3%] top-[14%] h-[16%] rounded-sm border border-dashed border-amber-300 bg-amber-300/15" />
              {/* Penuntun baris Nama — sama dengan WILAYAH_NAMA (x 4%–72%, y 27%–40%). */}
              <div className="absolute left-[4%] right-[28%] top-[27%] h-[13%] rounded-sm border border-dashed border-sky-300 bg-sky-300/15" />
            </div>
          </div>

          <p className="text-[11px] text-gray-600 text-center leading-snug">
            Letakkan KTP di meja, masukkan seluruh kartu ke dalam kotak putih (baris NIK ke garis kuning,
            baris Nama ke garis biru), lalu tahan HP dengan mantap. Hindari pantulan cahaya.
          </p>

          {error && <p className="text-xs text-red-600 text-center">{error}</p>}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={capture}
              className="flex-1 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-green-600 hover:bg-green-700"
            >
              Ambil Gambar
            </button>
            <button
              type="button"
              onClick={() => setMode('pilih')}
              className="flex-1 py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {mode === 'review' && image && (
        <div className="space-y-3">
          <img
            src={image}
            alt="Pratinjau foto KTP"
            className="w-full h-auto max-h-48 object-contain rounded-md border bg-white"
          />

          <p className="text-[11px] text-gray-600 text-center leading-snug">
            {kartu
              ? 'Foto siap dibaca: mesin memotong baris NIK (garis kuning) & baris Nama (garis biru).'
              : 'Foto dari galeri: mesin membaca baris NIK & Nama pada posisi yang sama seperti di kotak kamera. Kalau hasilnya salah, foto ulang lewat kamera supaya KTP pas di kotak.'}
          </p>

          {peringatanFoto && !loading && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-300 rounded-md px-2 py-1.5 leading-snug">
              ⚠️ {peringatanFoto}
            </p>
          )}

          {error && <p className="text-xs text-red-600 text-center">{error}</p>}

          {loading ? (
            <div>
              <p className="text-xs text-blue-700 font-medium mb-1 text-center">
                {tahap || 'Membaca KTP...'} {progress > 0 ? `${progress}%` : ''}
              </p>
              <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-blue-600 h-2 rounded-full transition-all"
                  style={{ width: `${Math.max(5, progress)}%` }}
                />
              </div>
              <p className="text-[10px] text-gray-500 text-center mt-1">
                Pemakaian pertama butuh beberapa detik untuk memuat mesin pembaca.
              </p>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                onClick={prosesOcr}
                type="button"
                className="flex-1 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700"
              >
                Proses KTP
              </button>
              <button
                onClick={resetAll}
                type="button"
                className="flex-1 py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50"
              >
                Foto Ulang
              </button>
            </div>
          )}
        </div>
      )}

      {mode === 'hasil' && (
        <div className="space-y-3">
          <div className="bg-blue-50 border border-blue-200 p-2.5 rounded-md space-y-2.5">
            <p className="text-[11px] text-blue-900 leading-snug">
              <b>Hasil baca mesin (hanya Nama &amp; NIK) — cek dulu sebelum dipakai.</b> Huruf/angka
              yang salah bisa langsung dibetulkan di kolom di bawah.
            </p>

            {mesinBaca && (
              <p className="text-[10px] text-gray-600 leading-snug">Dibaca dengan: {mesinBaca}</p>
            )}

            {/* V-KTPCROP1: bukti bahwa yang dikirim ke AI hanya potongan NIK & Nama. */}
            {kirimanAi && mesinBaca.startsWith('AI') && (
              <div>
                <p className="text-[10px] text-gray-600 leading-snug">
                  Dikirim ke mesin AI:{' '}
                  {kirimanAi.potongan.sumber === 'penuh'
                    ? 'foto utuh (area NIK tidak terdeteksi — cadangan)'
                    : 'potongan baris NIK & Nama'}
                  {kirimanAi.potongan.sudut !== 0 && `, kemiringan ${Math.abs(kirimanAi.potongan.sudut)}° dikoreksi`}
                  {' — '}
                  {kirimanAi.potongan.lebar}×{kirimanAi.potongan.tinggi} px, ±
                  {ukuranRingkas(kirimanAi.potongan.byte)} KB (foto asli ±{ukuranRingkas(kirimanAi.asli)} KB).
                </p>
                <img
                  src={kirimanAi.potongan.dataUrl}
                  alt="Potongan gambar yang dikirim ke mesin AI"
                  className="w-full max-h-24 object-contain rounded border border-emerald-200 bg-white mt-1"
                />
              </div>
            )}

            {peringatanFoto && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-300 rounded px-2 py-1.5 leading-snug">
                ⚠️ {peringatanFoto}
              </p>
            )}

            <div>
              <label htmlFor="hasil-nama" className="block text-[10px] font-medium text-gray-700 mb-0.5">Nama</label>
              <input id="hasil-nama"
                type="text"
                value={hasilNama}
                onChange={(e) => setHasilNama(e.target.value)}
                className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500"
                placeholder="Nama tidak terbaca — isi manual"
              />
            </div>

            <div>
              <label htmlFor="hasil-nik" className="block text-[10px] font-medium text-gray-700 mb-0.5">
                NIK (16 digit)
                {keyakinanNik !== null && (
                  <span className="ml-1 font-normal text-gray-500">
                    keyakinan mesin {keyakinanNik}%
                  </span>
                )}
              </label>
              <input id="hasil-nik"
                type="text"
                inputMode="numeric"
                maxLength={16}
                value={hasilNik}
                onChange={(e) => setHasilNik(bersihkanNik(e.target.value))}
                className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm text-gray-900 tracking-wider focus:ring-blue-500 focus:border-blue-500"
                placeholder="NIK tidak terbaca — isi manual"
              />
              {peringatanNik && (
                <p className="text-[10px] text-amber-700 mt-1 leading-snug">{peringatanNik}</p>
              )}
            </div>

            {/* Fokus 2 poin: yang ditampilkan hanya dua potongan yang dibaca mesin. */}
            {potonganNik && (
              <div>
                <p className="text-[10px] font-medium text-gray-700 mb-0.5">
                  Yang dibaca mesin — baris NIK
                </p>
                <img
                  src={potonganNik}
                  alt="Potongan baris NIK yang dibaca"
                  className="w-full max-h-20 object-contain rounded border border-blue-200 bg-white"
                />
              </div>
            )}

            {potonganNama && (
              <div>
                <p className="text-[10px] font-medium text-gray-700 mb-0.5">
                  Yang dibaca mesin — baris Nama
                </p>
                <img
                  src={potonganNama}
                  alt="Potongan baris Nama yang dibaca"
                  className="w-full max-h-20 object-contain rounded border border-blue-200 bg-white"
                />
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <button
              onClick={handleGunakanData}
              type="button"
              disabled={!adaIsi}
              className="flex-1 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-green-600 hover:bg-green-700 disabled:bg-gray-300 disabled:text-gray-500"
            >
              ✓ Gunakan Data Ini
            </button>
            <button
              onClick={resetAll}
              type="button"
              className="flex-1 py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50"
            >
              Scan Ulang
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
