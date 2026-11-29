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
 * Pesan baku saat browser tidak punya Web Bluetooth. Jangan diganti menjadi
 * `alert` dan jangan membuat halaman langsung memanggil `window.print()`:
 * dialog cetak browser yang muncul sendiri terasa seperti "dilarikan ke
 * gambar" dan mengganggu alur petugas (lihat PROJECT-NOTES V-REVISI3).
 */
export const PESAN_TANPA_BLUETOOTH =
  'Cetak langsung ke printer thermal hanya bisa dari Chrome (HP/tablet). Browser ini tidak mendukung Bluetooth, jadi tombol Cetak Thermal tidak bisa mengirim ke printer. Buka aplikasi ini di Chrome lalu cetak lagi - atau tekan "Cetak via Browser" untuk mencetak lewat dialog HP (kertas 58 mm).'

export type HasilCetakThermal = {
  success: boolean
  message: string
  /**
   * true = browser ini tidak punya Web Bluetooth (maupun Web Serial), mis.
   * Safari/iOS, Firefox, browser bawaan HP, atau WebView aplikasi chat.
   * Halaman pemanggil HANYA menampilkan tombol "Cetak via Browser" - jangan
   * memanggil `window.print()` otomatis.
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
      // di sini hanya dilaporkan bahwa browser ini tidak bisa mencetak langsung.
      // Halaman menampilkan tombol "Cetak via Browser" (tidak otomatis), supaya
      // petugas tidak tiba-tiba dilempar ke pratinjau cetak browser.
      return {
        success: false,
        perluCetakBrowser: true,
        message: PESAN_TANPA_BLUETOOTH,
      }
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
    return { success: false, message: '❌ Gagal mencetak: ' + (err.message || 'Pastikan printer menyala dan port dipilih.') }
  }
}