import QRCode from 'qrcode'

const LEBAR_BARIS_THERMAL = 32

function barisTeks(nilai: string): string {
  const isi = String(nilai || '-').trim() || '-'
  const kata = isi.split(/\s+/)
  const hasil: string[] = []
  let baris = ''

  for (const k of kata) {
    if (!baris) {
      baris = k
    } else if (`${baris} ${k}`.length <= LEBAR_BARIS_THERMAL) {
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
 * Pesan baku saat browser tidak punya Web Bluetooth (Safari/iOS, Firefox,
 * browser bawaan HP, WebView aplikasi chat). Di kondisi ini halaman WAJIB
 * langsung memanggil `window.print()` (CSS `@media print` 58 mm) dalam SATU
 * ketukan tombol Cetak Thermal: di Android dialog cetak itu memuat printer
 * thermal (RPP02N) dan langsung mencetak begitu dipilih - inilah alur lama
 * yang dipakai pemilik (PROJECT-NOTES V-REVISI4). Jangan menambah tombol
 * konfirmasi "Cetak via Browser" dan jangan memakai `alert`; langkah tambahan
 * itu dinilai pemilik sebagai "kerjaan tersendat".
 */
export const PESAN_TANPA_BLUETOOTH =
  'Printer Bluetooth tidak terdeteksi di browser ini, jadi dialog cetak HP dibuka otomatis - pilih printer RPP02N (jangan "Simpan sebagai PDF"). Cetak langsung tanpa dialog hanya bisa dari Chrome.'

/**
 * Pesan saat printer SUDAH terpilih tapi sambungannya gagal. RPP02N adalah
 * printer BLE: hanya melayani SATU perangkat pada satu waktu. Kalau printer
 * masih terpegang HP/PC lain (atau sisa sambungan yang tidak dilepas), printer
 * yang sama tidak bisa dipakai di tablet/HP kedua - ini yang membuat cetak
 * "kadang bisa, kadang tidak". Tidak ada tombol tambahan: halaman tetap
 * langsung membuka dialog cetak browser sebagai cadangan.
 */
export const PESAN_GAGAL_BLUETOOTH =
  'Printer RPP02N gagal disambungkan (printer hanya bisa dipakai satu perangkat). Pastikan printer menyala dan dekat HP, lalu tekan Cetak Thermal sekali lagi. Dialog cetak HP tetap dibuka sebagai cadangan - pilih RPP02N di sana.'

/**
 * Nama situs yang sedang dibuka (`www.lintasair.com` atau `demo.lintasair.com`).
 * Chrome menyimpan izin Bluetooth PER SITUS, jadi izin yang sudah jalan di REAL
 * belum tentu berlaku di DEMO - pesan di layar harus menyebut situs yang benar
 * supaya petugas tahu situs mana yang izinnya harus dibuka.
 */
function namaSitus(): string {
  try {
    return typeof location !== 'undefined' && location.host ? location.host : 'situs ini'
  } catch {
    return 'situs ini'
  }
}

/**
 * Pesan gagal sambung yang menyebut SITUS dan NAMA GALAT aslinya. Tanpa ini
 * keluhan "REAL bisa, DEMO tidak" tidak bisa ditelusuri dari layar HP: teks
 * harus membedakan izin diblokir (NotAllowedError), printer sibuk, dan galat
 * lain. Tetap satu ketukan - halaman langsung membuka dialog cetak HP.
 */
export function pesanGagalBluetooth(namaGalat?: string): string {
  const host = namaSitus()
  const galat = String(namaGalat || '')
  if (galat === 'NotAllowedError' || galat === 'SecurityError') {
    return `Izin Bluetooth untuk ${host} diblokir browser. Buka Chrome - ketuk ikon gembok di address bar - Izin/Setelan situs - Bluetooth - Izinkan, lalu tekan Cetak Thermal sekali lagi (izin di REAL tidak berlaku di DEMO). Dialog cetak HP tetap dibuka sebagai cadangan.`
  }
  return `${PESAN_GAGAL_BLUETOOTH} [${host}${galat ? ` / ${galat}` : ''}]`
}

/**
 * Sama seperti PESAN_TANPA_BLUETOOTH, ditambah pengingat: kalau halaman dibuka
 * dari aplikasi yang dipasang di layar utama (PWA) dan Web Bluetooth tidak ada,
 * buka alamatnya di Chrome - di sana jalur Bluetooth tersedia.
 */
export function pesanTanpaBluetooth(): string {
  const host = namaSitus()
  return `Printer Bluetooth tidak terdeteksi di browser ini (${host}), jadi dialog cetak HP dibuka otomatis - pilih printer RPP02N (jangan "Simpan sebagai PDF"). Cetak langsung tanpa dialog hanya bisa dari Chrome; kalau ini aplikasi yang dipasang di layar utama, buka ${host} di Chrome.`
}

export type HasilCetakThermal = {
  success: boolean
  message: string
  /**
   * true = browser ini tidak punya Web Bluetooth (maupun Web Serial), mis.
   * Safari/iOS, Firefox, browser bawaan HP, atau WebView aplikasi chat.
   * Halaman pemanggil harus LANGSUNG memanggil `window.print()` (satu ketukan,
   * tanpa tombol konfirmasi tambahan) memakai CSS `@media print` 58 mm.
   */
  perluCetakBrowser?: boolean
}

/** Kemampuan cetak langsung yang tersedia di browser ini. */
export function dukunganCetak(): { bluetooth: boolean; serial: boolean } {
  if (typeof navigator === 'undefined') return { bluetooth: false, serial: false }
  return {
    bluetooth: 'bluetooth' in navigator,
    serial: 'serial' in navigator,
  }
}

export async function cetakTiketThermal(tiket: any): Promise<HasilCetakThermal> {
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

  const teksFooter = `Perlihatkan e-tiket ke petugas\n${tiket.teks_loket || '-'}\n`

  // =========================================================
  // MODE HP: WEB BLUETOOTH
  // =========================================================
  if (isMobile || !('serial' in navigator)) {
    if (!('bluetooth' in navigator)) {
      // HP/tablet tanpa Web Bluetooth (iOS/iPadOS, Firefox, browser bawaan HP,
      // WebView WhatsApp/Instagram). Jalur Bluetooth TIDAK diubah sedikit pun;
      // di sini hanya dilaporkan bahwa browser ini tidak bisa mencetak langsung,
      // lalu halaman langsung membuka dialog cetak HP (satu ketukan).
      return {
        success: false,
        perluCetakBrowser: true,
        message: pesanTanpaBluetooth(),
      }
    }

    // RPP02N = printer BLE (GATT 18f0). Link-nya HARUS dilepas lagi di blok
    // `finally`, termasuk saat gagal di tengah jalan: printer BLE hanya
    // melayani satu perangkat, jadi sisa sambungan membuat HP/tablet lain
    // tidak bisa mencetak sampai printer dimatikan.
    let device: any = null

    try {
      device = await (navigator as any).bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2']
      })

      if (!device.gatt) throw new Error('Gagal terhubung ke GATT server.')

      // Percobaan pertama bisa gagal hanya karena link lama (dari HP/PC lain)
      // belum dilepas printer. Coba sekali lagi setelah 1,2 detik.
      let server: any = null
      for (let percobaan = 0; percobaan < 2 && !server; percobaan++) {
        try {
          server = await device.gatt.connect()
        } catch (e) {
          if (percobaan === 1) throw e
          await new Promise((r) => setTimeout(r, 1200))
        }
      }

      let service
      try {
        service = await server.getPrimaryService('000018f0-0000-1000-8000-00805f9b34fb')
      } catch (e) {
        service = await server.getPrimaryService('e7810a71-73ae-499d-8c15-faa9aef0c3f2')
      }

      const characteristics = await service.getCharacteristics()
      const writeCharacteristic = characteristics.find((c: any) => c.properties.write || c.properties.writeWithoutResponse)

      if (!writeCharacteristic) throw new Error('Karakteristik printer tidak ditemukan.')

      // Sebagian printer BLE hanya mengumumkan `writeWithoutResponse`.
      // `writeValue()` pada karakteristik seperti itu melempar NotSupportedError,
      // jadi pakai method sesuai properti karakteristiknya.
      const tulis = async (chunk: Uint8Array) => {
        if (writeCharacteristic.properties.write) {
          await writeCharacteristic.writeValue(chunk)
        } else {
          await writeCharacteristic.writeValueWithoutResponse(chunk)
        }
      }

      const qrUrlForPrint = await QRCode.toDataURL(tiket.kode_tiket, { width: 200, margin: 1 })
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

      let textData = ''
      textData += '\x1B\x40' 
      textData += '\x1B\x33\x05' 
      textData += '\x1B\x4A\x0A' 
      textData += '\x1B\x61\x01' 
      textData += barisTeks(tiket.kapal)
      textData += barisTeks(tiket.jadwal || tiket.jadwal_singkat || '-')
      textData += `${tiket.kode_tiket}\n` 
      textData += '\x1B\x61\x00' 
      textData += '--------------------------------\n'
      textData += `Nama / Kursi : ${tiket.nama_penumpang} / ${tiket.kursi}\n`
      if (tiket.nama_balita && tiket.nama_balita.length > 0) {
        textData += `Nama Balita  : ${tiket.nama_balita.join(', ')}\n`
      }
      const jamPotong = tiket.jam.substring(0, 5) 
      textData += `Tgl/Jam      : ${tiket.tanggal}/${jamPotong}\n` 
      textData += '--------------------------------\n'
      textData += '\x1B\x61\x01' 
      textData += `TOTAL: Rp ${tiket.harga.toLocaleString('id-ID')}\n`
      textData += '\x1B\x61\x00' 
      textData += '--------------------------------\n'
      textData += teksFooter

      const encoder = new TextEncoder()

      const sendData = async (data: Uint8Array) => {
        const CHUNK_SIZE = 100
        for (let i = 0; i < data.length; i += CHUNK_SIZE) {
          const chunk = data.slice(i, i + CHUNK_SIZE)
          await tulis(chunk)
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
          await tulis(chunk)
          await new Promise(r => setTimeout(r, 10))
          if (i > 0 && i % 1000 === 0) {
            await new Promise(r => setTimeout(r, 80))
          }
        }
      }

      await sendData(encoder.encode(textData))
      await sendData(encoder.encode('\x1B\x61\x01'))

      const imageBytes = new Uint8Array(rasterData.length)
      for (let i = 0; i < rasterData.length; i++) {
        imageBytes[i] = rasterData.charCodeAt(i)
      }
      await kirimRaster(imageBytes)

      // === MOBILE: FEED 72 DOTS + POTONG (ANGKA FINAL, JANGAN DIUBAH) ===
      // ESC J 72 (\x1B\x4A\x48) = 72 dot ~ 9 mm, hasil uji di printer fisik.
      // Kalau dikirim beruntun tepat setelah raster, printer yang buffer-nya
      // masih penuh akan membuang byte terakhir -> kertas berhenti menempel di
      // barcode dan potongan tidak jalan. Jadi: tunggu printer selesai, lalu
      // kirim ESC J 72 + GS V 0 dalam SATU tulisan pendek.
      await new Promise((r) => setTimeout(r, 2500))
      await sendData(encoder.encode('\x1B\x4A\x48\x1D\x56\x00'))
      await new Promise((r) => setTimeout(r, 600)) // beri waktu potong selesai

      return { success: true, message: '✅ Berhasil dikirim ke printer Bluetooth!' }

    } catch (err: any) {
      console.error(err)
      // Dibatalkan sendiri oleh petugas (daftar perangkat ditutup) = jangan
      // dipaksa mencetak, cukup beri pesan.
      if (String(err?.name || '') === 'NotFoundError') {
        return {
          success: false,
          message: 'Pemilihan printer dibatalkan. Tekan Cetak Thermal sekali lagi untuk memilih printer.',
        }
      }
      // Bluetooth diblokir kebijakan/permission atau koneksi ke printer gagal:
      // jangan berhenti di pesan error. Halaman tetap langsung membuka dialog
      // cetak HP (RPP02N) supaya tiket tetap tercetak dalam satu ketukan.
      const nama = String(err?.name || '')
      return {
        success: false,
        perluCetakBrowser: true,
        message: pesanGagalBluetooth(nama),
      }
    } finally {
      // Link BLE wajib dilepas, berhasil maupun gagal: printer RPP02N hanya
      // melayani satu perangkat, jadi sisa sambungan membuat HP/tablet lain
      // gagal menyambung sampai printer dimatikan.
      try {
        if (device?.gatt?.connected) device.gatt.disconnect()
      } catch {}
    }
  }

  // =========================================================
  // MODE LAPTOP: WEB SERIAL
  // =========================================================
  try {
    const qrUrlForPrint = await QRCode.toDataURL(tiket.kode_tiket, { width: 200, margin: 1 })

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
    await port.open({ baudRate: 9600 })

    const encoder = new TextEncoder()
    const writer = port.writable.getWriter()

    let textData = ''
    textData += '\x1B\x40' 
    textData += '\x1B\x33\x05' 
    textData += '\x1B\x4A\x0A' 
    textData += '\x1B\x61\x01' 
    textData += barisTeks(tiket.kapal)
    textData += barisTeks(tiket.jadwal || tiket.jadwal_singkat || '-')
    textData += `${tiket.kode_tiket}\n` 
    textData += '\x1B\x61\x00' 
    textData += '--------------------------------\n'
    textData += `Nama / Kursi : ${tiket.nama_penumpang} / ${tiket.kursi}\n`
    if (tiket.nama_balita && tiket.nama_balita.length > 0) {
      textData += `Nama Balita  : ${tiket.nama_balita.join(', ')}\n`
    }
    const jamPotong = tiket.jam.substring(0, 5) 
    textData += `Tgl/Jam      : ${tiket.tanggal}/${jamPotong}\n` 
    textData += '--------------------------------\n'
    textData += '\x1B\x61\x01' 
    textData += `TOTAL: Rp ${tiket.harga.toLocaleString('id-ID')}\n`
    textData += '\x1B\x61\x00' 
    textData += '--------------------------------\n'
    textData += teksFooter

    await writer.write(encoder.encode(textData))
    await writer.write(encoder.encode('\x1B\x61\x01'))

    const imageBytes = new Uint8Array(rasterData.length)
    for (let i = 0; i < rasterData.length; i++) {
      imageBytes[i] = rasterData.charCodeAt(i)
    }
    await writer.write(imageBytes)

    // === LAPTOP: FEED SEBELUM CUT 72 DOTS ===
    // \x1B\x4A\x48 = ESC J 72
    const endData = '\x1B\x4A\x48\x1D\x56\x00' 
    await writer.write(encoder.encode(endData))

    writer.releaseLock()
    await port.close()

    return { success: true, message: '✅ Berhasil dikirim ke printer!' }

  } catch (err: any) {
    console.error(err)
    // Laptop tanpa port serial (mis. printer Bluetooth BLE yang tidak punya
    // port USB/serial, atau petugas menutup daftar port): jangan berhenti di
    // pesan error - buka dialog cetak browser sekali ketuk (printer jaringan /
    // USB yang terpasang di sistem tetap bisa dipakai dari sana).
    return {
      success: false,
      perluCetakBrowser: true,
      message:
        'Printer serial tidak terpilih (' +
        (err?.message || 'daftar port ditutup') +
        '). Dialog cetak browser dibuka otomatis sebagai cadangan.',
    }
  }
}
