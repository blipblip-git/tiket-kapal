'use client'

// components/KtpScanner.tsx
// Layar "Scan KTP" (agen & petugas loket): foto KTP -> **hanya Nama & NIK** terisi.
//
// Cara kerja (diperbarui 5 Des 2026 — fokus 2 poin: Nama & NIK):
//  1. Kamera dibingkai sesuai ukuran KTP (85,6 : 54). Di dalam bingkai ada dua
//     garis penuntun: kuning untuk baris NIK, biru untuk baris Nama.
//  2. Mesin HANYA memotong dua baris itu (lib/ocrKtp: WILAYAH_NIK, WILAYAH_NAMA).
//     Seluruh kartu tidak dibaca: data lain (tempat/tgl lahir, alamat, agama,
//     pekerjaan) tidak dibutuhkan tiket dan dulu justru memperlambat proses.
//  3. Potongan baris NIK diperbesar, dijadikan abu-abu, kontrasnya direnggangkan,
//     lalu ditegaskan dengan Sauvola (ambang lokal) supaya angka tipis terbaca.
//     NIK dibaca dua variasi (tegas & lembut), lalu dipilih kandidat terbaik
//     yang susunannya wajar (lihat lib/ocrKtp).
//  4. Hasil selalu bisa dikoreksi; potongan baris NIK dan baris Nama
//     ditampilkan sebagai pratinjau supaya pengguna bisa menilai sendiri
//     benar/salah bacanya.
//
// Catatan: NIK tetap OPSIONAL untuk penjualan offline (lib/nik.ts) dan yang
// disimpan ke database hanya 4 digit terakhir — tapi mesin ini tetap membaca
// 16 digit karena kolom NIK di layar kasir menampilkan angka lengkap.

import { useCallback, useRef, useState } from 'react'
import Webcam from 'react-webcam'
import Tesseract from 'tesseract.js'
import { bersihkanNik, pesanNikTidakValid } from '@/lib/nik'
import {
  WILAYAH_NAMA,
  WILAYAH_NIK,
  ekstrakNama,
  hitungSkala,
  kandidatNik,
  kanvasKeDataUrl,
  kotakDiDalam,
  muatGambar,
  pesanNikTidakWajar,
  pilihNik,
  siapkanPotongan,
  type Kotak,
} from '@/lib/ocrKtp'

interface KtpScannerProps {
  onScanSuccess: (nama: string, nik: string) => void
}

type Tahap = 'pilih' | 'kamera' | 'review' | 'hasil'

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
    setMode('review')
  }, [ukurKotakKartu])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (event) => {
      setImage((event.target?.result as string) || null)
      // Foto dari galeri tidak punya bingkai: seluruh gambar dianggap kartu.
      setKartu(null)
      setError('')
      setMode('review')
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

      // FOKUS 2 POIN: yang dipotong hanya baris NIK dan baris Nama. Seluruh
      // kartu tidak pernah dibaca lagi — dulu langkah itu yang paling lambat
      // dan hasilnya (alamat, agama, pekerjaan) tidak dipakai sama sekali.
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
        // --- 1. NIK: hanya angka, satu baris ---
        await worker.setParameters({
          tessedit_char_whitelist: '0123456789',
          tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE,
          preserve_interword_spaces: '0',
        })

        setTahap('Membaca NIK (1/2)...')
        const bacaNikTegas = await worker.recognize(nikTegas)

        setTahap('Membaca NIK (2/2)...')
        const bacaNikLembut = await worker.recognize(nikLembut)

        const nikTerpilih = pilihNik([
          ...kandidatNik(bacaNikTegas.data.text).map((nik) => ({
            nik,
            keyakinan: bacaNikTegas.data.confidence,
          })),
          ...kandidatNik(bacaNikLembut.data.text).map((nik) => ({
            nik,
            keyakinan: bacaNikLembut.data.confidence,
          })),
        ])

        // --- 2. NAMA: huruf, satu baris, hanya dari potongan baris nama ---
        await worker.setParameters({
          tessedit_char_whitelist: '',
          tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE,
        })

        setTahap('Membaca nama...')
        const bacaNama = await worker.recognize(namaLembut)
        let nama = ekstrakNama(bacaNama.data.text)

        if (!nama) {
          // Cadangan: potongan nama ditegaskan (Sauvola) — membantu foto pudar.
          setTahap('Membaca nama (variasi 2)...')
          const namaTegas = siapkanPotongan(gambar, kotakNama, {
            skala: hitungSkala(kotakNama, 120),
            binar: true,
            k: 0.2,
            bingkai: 16,
          })
          const bacaNamaTegas = await worker.recognize(namaTegas)
          nama = ekstrakNama(bacaNamaTegas.data.text)
        }

        setHasilNama(nama)
        setHasilNik(nikTerpilih?.nik ?? '')
        setKeyakinanNik(nikTerpilih ? nikTerpilih.keyakinan : null)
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

      <input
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
            Foto diproses di HP ini saja — gambar KTP tidak dikirim ke server.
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
            Masukkan seluruh KTP ke dalam kotak putih. Baris NIK ke garis kuning, baris Nama ke garis biru.
            Jangan sampai ada pantulan cahaya.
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

            <div>
              <label className="block text-[10px] font-medium text-gray-700 mb-0.5">Nama</label>
              <input
                type="text"
                value={hasilNama}
                onChange={(e) => setHasilNama(e.target.value)}
                className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500"
                placeholder="Nama tidak terbaca — isi manual"
              />
            </div>

            <div>
              <label className="block text-[10px] font-medium text-gray-700 mb-0.5">
                NIK (16 digit)
                {keyakinanNik !== null && (
                  <span className="ml-1 font-normal text-gray-500">
                    keyakinan mesin {keyakinanNik}%
                  </span>
                )}
              </label>
              <input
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
