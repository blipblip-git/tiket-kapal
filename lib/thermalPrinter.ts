import QRCode from 'qrcode'
import { namaBerkode, daftarBalitaBerkode } from '@/lib/kodePenumpang'
import { labelMetodeBayar } from '@/lib/metodeBayar'

const LEBAR_BARIS_THERMAL = 32

/**
 * Lebar maksimum baris yang dicetak = 31 kolom (BUKAN 32).
 * Baris berisi tepat 32 karakter + '\n' bikin printer auto-wrap: karakter ke-32
 * memenuhi buffer, lalu '\n' maju 1-2 baris lagi -> kertas jadi ± 9 mm lebih
 * panjang (kasus 24 Des 2026: garis pemisah 32 '-' bikin tiket 8 cm -> 9 cm).
 * Jadi garis pemisah & baris Total (rata kanan) dibatasi 31 kolom.
 */
const LEBAR_BARIS_MAKS = LEBAR_BARIS_THERMAL - 1

/**
 * Lebar gambar QR (px = dot printer, 1 dot = 0,125 mm).
 * 150 px (± 18,8 mm) = ukuran yang dipakai sejak 25 Des 2026 (permintaan
 * pemilik: 200 px terlalu besar). Riwayat: 250 px bikin tiket kepanjangan,
 * 115 px terlalu kecil. Hanya memengaruhi panjang tiket (± 6 mm lebih pendek
 * dari 200 px); TIDAK memengaruhi jarak potong bawah (feed 0 + tanpa LF).
 */
const QR_WIDTH_PX = 150

/**
 * Label baris rincian: nama kolom + titik dua sejajar di kolom ke-10, supaya
 * sisa lebar 22 karakter (dari 32 kolom) untuk isi -> nama panjang tidak
 * turun ke baris kedua.
 *   Nama    : ...
 *   Tgl/jam : ...
 *   Kursi   : ...
 *   Total   : Rp 25.000      Cash
 * `kanan` (opsional) = label pendek yang ditempel rata kanan di kolom ke-32,
 * dipakai baris Total untuk "Cash"/"Qris" (dulu pakai barisKiriKanan yang
 * membuat titik dua Total tidak sejajar).
 */
function barisRincian(label: string, isi: string, kanan = ''): string {
  const kiri = `${label.padEnd(8)}: ${isi}`
  const ka = String(kanan || '').trim()
  if (!ka) return `${kiri}\n`
  const spasi = Math.max(1, LEBAR_BARIS_MAKS - kiri.length - ka.length)
  return `${kiri}${' '.repeat(spasi)}${ka}\n`
}

/** Garis pemisah selebar kertas (di bawah baris Total). */
const GARIS_PEMISAH = '-'.repeat(LEBAR_BARIS_MAKS)

/**
 * Feed kertas SEBELUM potong (satuan dot, 1 dot = 0,125 mm), dikirim sebagai
 * `ESC J n` lalu `GS V 0`.
 *
 * ============================================================================
 * ATURAN PENTING (dibuktikan 25 Des 2026, 4 titik ukur — JANGAN DIBALIK LAGI):
 *   MENAMBAH angka feed = kertas JADI LEBIH PANJANG (kertas kosong di bawah
 *   "Agen : ..." bertambah). MENGURANGI angka feed = kertas jadi lebih pendek.
 *   1 dot = 0,125 mm, jadi tiap 8 dot = +1 mm panjang kertas.
 * ============================================================================
 * Rumus: sisa_bawah(mm) = 12,25 + feed(mm)   (12,25 mm = jarak print head -> pisau)
 * Bukti ukur (1 dot = 0,125 mm, persis sama dengan hitungan):
 *   feed   0 dot + TANPA '\n' penutup -> sisa 12,25 mm, tiket 11 baris + QR 150
 *                                       px = 72,25 mm  <-- SEKARANG (ideal pemilik)
 *   feed  72 dot ( 9,0 mm) + '\n'     -> sisa 25,0 mm  (ukur pemilik, sebelum revisi)
 *   feed 192 dot (24,0 mm) + '\n'     -> sisa 40,0 mm  (percobaan salah arah:
 *                                        pemilik bilang "makin panjang")
 *   feed 247 dot (30,9 mm) + '\n'     -> sisa 47,0 mm  = "kertas kosong ± 5 cm"
 *                                        (catatan 24 Des 2026)
 * Karena itu feed = 0 DAN '\n' sesudah "Agen : ..." DIBUANG (lihat teksFooter):
 * 25 mm -> 12,25 mm. Nilai 0 = BATAS BAWAH (angka negatif tidak didukung
 * ESC/POS), jadi jangan dikurangi lagi; kalau mau lebih pendek, kurangi
 * QR_WIDTH_PX atau jumlah baris teks.
 */
const FEED_SEBELUM_POTONG = 0

/**
 * `ESC J n` (feed) + `GS V 0` (potong penuh).
 * n = 0..255, TAPI jalur kirim memakai TextEncoder (UTF-8): byte > 127 akan
 * jadi 2 byte sehingga perintah rusak. Karena itu feed dipecah per <= 127 dot
 * (mis. 247 = 127 + 120, 192 = 127 + 65); printer menjumlahkan feed-nya.
 * Untuk feed <= 127
 * hasilnya tetap satu perintah `ESC J n`.
 */
function perintahPotong(): string {
  let perintah = ''
  let sisa = FEED_SEBELUM_POTONG
  while (sisa > 0) {
    const n = Math.min(127, sisa)
    perintah += `\x1B\x4A${String.fromCharCode(n)}`
    sisa -= n
  }
  return `${perintah}\x1D\x56\x00`
}

function barisTeks(nilai: string): string {
  const isi = String(nilai || '-').trim() || '-'
  const kata = isi.split(/\s+/)
  const hasil: string[] = []
  let baris = ''

  for (const k of kata) {
    if (!baris) {
      baris = k
    } else if (`${baris} ${k}`.length <= LEBAR_BARIS_MAKS) {
      baris += ` ${k}`
    } else {
      hasil.push(baris)
      baris = k
    }
  }
  if (baris) hasil.push(baris)

  return hasil.map((b) => `${b}\n`).join('')
}

/**
 * Susun teks tiket thermal menjadi DUA bagian:
 *   atas  = kepala tiket (kapal, rute, kode tiket) — rata tengah
 *   bawah = rincian penumpang, TOTAL, footer
 * QR/barcode dicetak DI ANTARA keduanya, jadi urutannya sama dengan e-tiket
 * online (kepala → QR → rincian → TOTAL → footer). Dulu QR dikirim paling
 * akhir sehingga menempel di ujung kertas dan sering terkena potongan.
 */
function susunTeksTiket(tiket: any, labelBayar: string, teksFooter: string) {
  let atas = ''
  atas += '\x1B\x40'
  atas += '\x1B\x33\x05'
  // TANPA feed awal (dulu '\x1B\x4A\x0A' = ESC J 10 dot): baris pertama langsung
  // dicetak di titik berhenti kertas sekarang, jadi seluruh isi tiket naik
  // ± 1,25 mm dan tidak ada kertas kosong yang didorong dulu sebelum huruf.
  // Ini sudah MAKSIMAL: jarak tepi-atas ke baris pertama = jarak pisau potong
  // ke print head (tetap, ± 10 mm) + feed awal (sekarang 0).
  // Kalau kepala tiket jadi terlalu mepet / terpotong miring, kembalikan baris:
  //   atas += '\x1B\x4A\x0A'
  atas += '\x1B\x61\x01'
  atas += barisTeks(tiket.kapal)
  atas += barisTeks(tiket.jadwal || tiket.jadwal_singkat || '-')
  atas += `${tiket.kode_tiket}\n`

  let bawah = ''
  bawah += '\x1B\x61\x00'
  // CATATAN 24 Des 2026: tiga garis pemisah '-----' DIHAPUS supaya potongan
  // kertas turun dari ± 94 mm ke ± 81 mm (1 baris = ± 4,5 mm). Sekarang dipakai
  // SATU garis pemisah saja, tepat di bawah baris Total (lihat bawah +=
  // GARIS_PEMISAH) — 1 baris tambahan = potongan lebih panjang ± 4,5 mm.
  // Urutan baris rincian: Nama -> (Kategori anak) -> (Bayi) -> Tgl/jam -> Kursi.
  bawah += barisRincian('Nama', namaBerkode(tiket.nama_penumpang, tiket))
  // ANAK (> 3 th): bayar penuh & punya kursi sendiri, jadi dicetak tegas
  // supaya tidak dikira bayi yang dipangku.
  if (tiket.is_anak) {
    bawah += barisRincian('Kategori', 'ANAK (> 3 th)')
  }
  // Baris Bayi hanya dicetak kalau memang membawa bayi (nama_balita terisi).
  if (tiket.nama_balita && tiket.nama_balita.length > 0) {
    bawah += barisRincian('Bayi', daftarBalitaBerkode(tiket.nama_balita))
  }
  const jamPotong = String(tiket.jam || '').substring(0, 5)
  bawah += barisRincian('Tgl/jam', `${tiket.tanggal}/${jamPotong}`)
  bawah += barisRincian('Kursi', String(tiket.kursi ?? '-'))
  // Baris Total: huruf kecil + titik dua sejajar dengan baris di atasnya
  // (kolom ke-10), metode bayar menempel rata kanan di kolom ke-32.
  bawah += barisRincian('Total', `Rp ${tiket.harga.toLocaleString('id-ID')}`, labelBayar)
  // Garis pemisah tepat di bawah Total, tanpa baris kosong supaya rapat.
  bawah += `${GARIS_PEMISAH}\n`
  bawah += teksFooter

  return { atas, bawah }
}

export async function cetakTiketThermal(tiket: any) {
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

  // Metode bayar ("Cash" / "Qris") dicetak rata kanan pada baris TOTAL.
  // Tiket loket/agen membawa `metode_bayar` dari tabel pembayaran; tiket lama
  // tanpa catatan metode memakai kanal sebagai cadangan.
  const labelBayar = labelMetodeBayar(tiket.metode_bayar) || (tiket.kanal === 'online' ? 'Qris' : '')
  
  // Footer: baris perintah + baris agen.
  // teks_loket dari halaman cetak SUDAH berlabel:
  //   "Petugas : NAMA - KOTA" (penjual role petugas)
  //   "Agen : NAMA - KOTA"    (penjual role agen)  <-- ini yang dulu jadi dobel
  //   "Online" / "Loket" / "-" (tanpa label)
  // Jadi label lama dibuang dulu, lalu label yang dipakai selalu "Agen :".
  const loketMentah = String(tiket.teks_loket || '').trim()
  const loketBerlabel = /^(petugas|agen)\s*:/i.test(loketMentah)
  const isiAgen = loketMentah.replace(/^(petugas|agen)\s*:\s*/i, '').trim() || '-'
  const barisAgen = loketBerlabel ? `Agen : ${isiAgen}` : isiAgen
  // 25 Des 2026: '\n' SESUDAH "Agen : ..." DIHAPUS. Satu LF = 1 baris = 30 dot
  // = 3,75 mm dan itu menambah kertas kosong di bawah tulisan terakhir (ikut
  // menyumbang sisa bawah 25 mm). Huruf tetap tercetak tanpa LF karena printer
  // mencetak begitu byte karakter diterima; LF cuma memajukan kertas.
  const teksFooter = `Tunjukkan e-tiket pada petugas\n${barisAgen}`

  // =========================================================
  // MODE HP: WEB BLUETOOTH
  // =========================================================
  if (isMobile || !('serial' in navigator)) {
    if (!('bluetooth' in navigator)) {
      alert('Browser Anda tidak mendukung Bluetooth. Gunakan Chrome terbaru.')
      return { success: false, message: 'Browser tidak mendukung Web Bluetooth.' }
    }

    try {
      const device = await (navigator as any).bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2']
      })

      if (!device.gatt) throw new Error('Gagal terhubung ke GATT server.')
      
      const server = await device.gatt.connect()
      
      let service
      try {
        service = await server.getPrimaryService('000018f0-0000-1000-8000-00805f9b34fb')
      } catch (e) {
        service = await server.getPrimaryService('e7810a71-73ae-499d-8c15-faa9aef0c3f2')
      }

      const characteristics = await service.getCharacteristics()
      const writeCharacteristic = characteristics.find((c: any) => c.properties.write || c.properties.writeWithoutResponse)
      
      if (!writeCharacteristic) throw new Error('Karakteristik printer tidak ditemukan.')

      const qrUrlForPrint = await QRCode.toDataURL(tiket.kode_tiket, { width: QR_WIDTH_PX, margin: 1 })
      const img = new Image()
      img.src = qrUrlForPrint
      await new Promise((resolve) => { img.onload = resolve })
      
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Gagal membuat canvas')
      ctx.drawImage(img, 0, 0)
      
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const widthBytes = Math.ceil(canvas.width / 8)
      const height = canvas.height
      
      let rasterData = `\x1D\x76\x30\x00${String.fromCharCode(widthBytes % 256, Math.floor(widthBytes / 256), height % 256, Math.floor(height / 256))}`
      
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < widthBytes; x++) {
          let byte = 0
          for (let bit = 0; bit < 8; bit++) {
            const pixelX = x * 8 + bit
            if (pixelX < canvas.width) {
              const idx = (y * canvas.width + pixelX) * 4
              const r = imgData.data[idx]
              const g = imgData.data[idx + 1]
              const b = imgData.data[idx + 2]
              const isBlack = (r + g + b) / 3 < 128
              if (isBlack) {
                byte |= (1 << (7 - bit))
              }
            }
          }
          rasterData += String.fromCharCode(byte)
        }
      }

      const { atas: teksAtas, bawah: teksBawah } = susunTeksTiket(tiket, labelBayar, teksFooter)

      const encoder = new TextEncoder()
      
      const sendData = async (data: Uint8Array) => {
        const CHUNK_SIZE = 100
        for (let i = 0; i < data.length; i += CHUNK_SIZE) {
          const chunk = data.slice(i, i + CHUNK_SIZE)
          await writeCharacteristic.writeValue(chunk)
          await new Promise(r => setTimeout(r, 10))
        }
      }

      // Raster QR (200x200 px) = ~5 KB, dikirim jauh lebih cepat daripada
      // kecepatan cetak printer (9600 baud ~ 960 byte/detik). Tanpa jeda
      // napas, buffer printer penuh dan byte paling belakang dibuang.
      const kirimRaster = async (data: Uint8Array) => {
        const CHUNK_SIZE = 100
        for (let i = 0; i < data.length; i += CHUNK_SIZE) {
          const chunk = data.slice(i, i + CHUNK_SIZE)
          await writeCharacteristic.writeValue(chunk)
          await new Promise(r => setTimeout(r, 10))
          if (i > 0 && i % 1000 === 0) {
            await new Promise(r => setTimeout(r, 80))
          }
        }
      }

      // Urutan cetak = urutan e-tiket online: kepala -> QR -> rincian -> TOTAL
      // -> footer. QR jadi berada di TENGAH kertas, jauh dari pisau potong.
      await sendData(encoder.encode(teksAtas))
      await sendData(encoder.encode('\x1B\x61\x01'))

      const imageBytes = new Uint8Array(rasterData.length)
      for (let i = 0; i < rasterData.length; i++) {
        imageBytes[i] = rasterData.charCodeAt(i)
      }
      await kirimRaster(imageBytes)

      // Beri waktu printer mencetak raster sebelum teks di bawah QR dikirim
      // (buffer penuh = byte terakhir teks dibuang).
      await new Promise((r) => setTimeout(r, 1500))
      await sendData(encoder.encode(teksBawah))
      await new Promise((r) => setTimeout(r, 1500))

      // === MOBILE: FEED (FEED_SEBELUM_POTONG) + POTONG ===
      // Kalau dikirim beruntun tepat setelah data, printer yang buffer-nya
      // masih penuh akan membuang byte terakhir -> potongan tidak jalan.
      // Jadi: tunggu printer selesai, lalu kirim ESC J n + GS V 0 dalam SATU
      // tulisan pendek.
      await sendData(encoder.encode(perintahPotong()))
      await new Promise((r) => setTimeout(r, 600)) // beri waktu potong selesai

      device.gatt.disconnect()
      
      return { success: true, message: '✅ Berhasil dikirim ke printer Bluetooth!' }
      
    } catch (err: any) {
      console.error(err)
      return { success: false, message: '❌ Gagal mencetak: ' + (err.message || 'Pastikan printer menyala dan izin Bluetooth diberikan.') }
    }
  }

  // =========================================================
  // MODE LAPTOP: WEB SERIAL
  // =========================================================
  try {
    const qrUrlForPrint = await QRCode.toDataURL(tiket.kode_tiket, { width: QR_WIDTH_PX, margin: 1 })
    
    const img = new Image()
    img.src = qrUrlForPrint
    await new Promise((resolve) => { img.onload = resolve })
    
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Gagal membuat canvas')
    ctx.drawImage(img, 0, 0)
    
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const widthBytes = Math.ceil(canvas.width / 8)
    const height = canvas.height
    
    let rasterData = `\x1D\x76\x30\x00${String.fromCharCode(widthBytes % 256, Math.floor(widthBytes / 256), height % 256, Math.floor(height / 256))}`
    
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < widthBytes; x++) {
        let byte = 0
        for (let bit = 0; bit < 8; bit++) {
          const pixelX = x * 8 + bit
          if (pixelX < canvas.width) {
            const idx = (y * canvas.width + pixelX) * 4
            const r = imgData.data[idx]
            const g = imgData.data[idx + 1]
            const b = imgData.data[idx + 2]
            const isBlack = (r + g + b) / 3 < 128
            if (isBlack) {
              byte |= (1 << (7 - bit))
            }
          }
        }
        rasterData += String.fromCharCode(byte)
      }
    }

    const port = await (navigator as any).serial.requestPort()
    try {
      await port.open({ baudRate: 9600 })
    } catch (errBuka: any) {
      // Chrome MENGINGAT izin port yang pernah dipilih, jadi port masih muncul
      // di daftar walau printer sudah dicabut/dimatikan -> open() gagal dengan
      // "Failed to open serial port". Penyebab lain: port sedang dipegang tab
      // Chrome lain atau program lain (CUPS, ModemManager), atau kabel USB
      // hanya kabel cas (tidak ada jalur data).
      console.error(errBuka)
      const pesan = port?.connected === false
        ? 'Printer tidak terdeteksi di USB. Pastikan printer menyala & kabel USB tercolok, lalu tekan Cetak dan pilih port-nya lagi.'
        : 'Port USB tidak bisa dibuka. Tutup tab/jendela lain yang sedang mencetak, cabut-colok kabel USB, lalu tekan Cetak sekali lagi.'
      return { success: false, message: '❌ Gagal mencetak: ' + pesan }
    }

    const encoder = new TextEncoder()
    const writer = port.writable.getWriter()

    const { atas: teksAtas, bawah: teksBawah } = susunTeksTiket(tiket, labelBayar, teksFooter)

    try {
      // Kepala -> QR -> rincian -> TOTAL -> footer (sama dengan e-tiket online).
      await writer.write(encoder.encode(teksAtas))
      await writer.write(encoder.encode('\x1B\x61\x01'))

      const imageBytes = new Uint8Array(rasterData.length)
      for (let i = 0; i < rasterData.length; i++) {
        imageBytes[i] = rasterData.charCodeAt(i)
      }
      await writer.write(imageBytes)

      await writer.write(encoder.encode(teksBawah))

      // === LAPTOP: FEED SEBELUM POTONG (sama dengan jalur Bluetooth) ===
      const endData = perintahPotong()
      await writer.write(encoder.encode(endData))
    } finally {
      // Writer & port WAJIB dilepas walau penulisan gagal di tengah jalan.
      // Kalau tertinggal terbuka, Chrome menolak cetak berikutnya dengan
      // "Failed to open serial port" sampai tab ini ditutup.
      try { writer.releaseLock() } catch {}
      try { await port.close() } catch {}
    }
    
    return { success: true, message: '✅ Berhasil dikirim ke printer!' }
    
  } catch (err: any) {
    console.error(err)
    return { success: false, message: '❌ Gagal mencetak: ' + (err.message || 'Pastikan printer menyala dan port dipilih.') }
  }
}