import QRCode from 'qrcode'
import { namaBerkode, daftarBalitaBerkode } from '@/lib/kodePenumpang'
import { labelMetodeBayar } from '@/lib/metodeBayar'
import { pesanGagalSerial } from '@/lib/pesanPrinterSerial'

const LEBAR_BARIS_THERMAL = 32

/**
 * Bentuk minimal Web Serial yang dipakai di sini (tidak menambah dependensi
 * `@types/w3c-web-serial` hanya untuk dua method).
 */
type PenulisSerial = {
  write: (data: Uint8Array) => Promise<void>
  releaseLock: () => void
}

type PortSerial = {
  readable: unknown
  writable: { getWriter: () => PenulisSerial } | null
  open: (opsi: { baudRate: number }) => Promise<void>
  close: () => Promise<void>
}

/**
 * Port Web Serial yang sudah dipilih petugas di tab ini.
 *
 * Disimpan supaya: (1) petugas tidak disodori jendela pemilihan port setiap
 * kali cetak — di jendela itu gampang salah pilih (mis. ttyS0/COM1 bawaan
 * laptop) sehingga muncul "Failed to open serial port"; (2) setelah satu kali
 * berhasil, cetakan berikutnya tinggal jalan.
 */
let portLaptop: PortSerial | null = null

/**
 * Buka port printer mode laptop.
 * Kalau cetak sebelumnya gagal di tengah jalan, port bisa tertinggal terbuka
 * dan `open()` menolak — jadi port ditutup dulu. Bila port simpanan ternyata
 * bermasalah (kabel dicabut / port dipakai aplikasi lain), simpanan dibuang
 * supaya percobaan berikutnya memilih port lagi.
 */
async function bukaPortLaptop(): Promise<PortSerial> {
  const serial = (navigator as unknown as { serial?: { requestPort: () => Promise<PortSerial> } }).serial
  if (!serial) throw new Error('Browser ini tidak punya Web Serial. Gunakan Chrome terbaru.')

  let port = portLaptop

  if (!port) {
    port = await serial.requestPort()
    portLaptop = port
  }

  if (port.readable || port.writable) {
    try {
      await port.close()
    } catch {
      // Biarkan: kalau memang belum bisa ditutup, open() di bawah yang melapor.
    }
  }

  try {
    await port.open({ baudRate: 9600 })
  } catch (err) {
    portLaptop = null
    throw err
  }

  return port
}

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
 * Satu baris 32 karakter: teks di kiri, label metode bayar di kanan.
 * Dipakai baris TOTAL supaya "Cash"/"Qris" menempel di kanan tanpa mengubah
 * perintah alignment printer (ESC a 1 untuk TOTAL tetap dipakai).
 */
function barisKiriKanan(kiri: string, kanan: string): string {
  const k = String(kiri || '').trim()
  const ka = String(kanan || '').trim()
  if (!ka) return `${k}\n`
  const spasi = Math.max(1, LEBAR_BARIS_THERMAL - k.length - ka.length)
  return `${k}${' '.repeat(spasi)}${ka}\n`
}

export async function cetakTiketThermal(tiket: any) {
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)

  // Metode bayar ("Cash" / "Qris") dicetak rata kanan pada baris TOTAL.
  // Tiket loket/agen membawa `metode_bayar` dari tabel pembayaran; tiket lama
  // tanpa catatan metode memakai kanal sebagai cadangan.
  const labelBayar = labelMetodeBayar(tiket.metode_bayar) || (tiket.kanal === 'online' ? 'Qris' : '')
  
  const teksFooter = `Perlihatkan e-tiket ke petugas\n${tiket.teks_loket || '-'}\n`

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
      textData += `Nama / Kursi : ${namaBerkode(tiket.nama_penumpang, tiket)} / ${tiket.kursi}\n`
      // ANAK (> 3 th): bayar penuh & punya kursi sendiri, jadi dicetak tegas
      // supaya tidak dikira bayi yang dipangku.
      if (tiket.is_anak) {
        textData += 'Kategori     : ANAK (> 3 th)\n'
      }
      if (tiket.nama_balita && tiket.nama_balita.length > 0) {
        textData += `Nama Bayi    : ${daftarBalitaBerkode(tiket.nama_balita)}\n`
      }
      const jamPotong = tiket.jam.substring(0, 5) 
      textData += `Tgl/Jam      : ${tiket.tanggal}/${jamPotong}\n` 
      textData += '--------------------------------\n'
      textData += '\x1B\x61\x01' 
      textData += barisKiriKanan(`TOTAL: Rp ${tiket.harga.toLocaleString('id-ID')}`, labelBayar)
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

    const port = await bukaPortLaptop()

    const encoder = new TextEncoder()
    let writer: PenulisSerial | null = null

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
    textData += `Nama / Kursi : ${namaBerkode(tiket.nama_penumpang, tiket)} / ${tiket.kursi}\n`
    // ANAK (> 3 th): bayar penuh & punya kursi sendiri.
    if (tiket.is_anak) {
      textData += 'Kategori     : ANAK (> 3 th)\n'
    }
    if (tiket.nama_balita && tiket.nama_balita.length > 0) {
      textData += `Nama Bayi    : ${daftarBalitaBerkode(tiket.nama_balita)}\n`
    }
    const jamPotong = tiket.jam.substring(0, 5) 
    textData += `Tgl/Jam      : ${tiket.tanggal}/${jamPotong}\n` 
    textData += '--------------------------------\n'
    textData += '\x1B\x61\x01' 
    textData += barisKiriKanan(`TOTAL: Rp ${tiket.harga.toLocaleString('id-ID')}`, labelBayar)
    textData += '\x1B\x61\x00' 
    textData += '--------------------------------\n'
    textData += teksFooter

    try {
      if (!port.writable) throw new Error('Port printer tidak bisa ditulisi (writable kosong).')
      writer = port.writable.getWriter()

      await writer.write(encoder.encode(textData))
      await writer.write(encoder.encode('\x1B\x61\x01'))

      const imageBytes = new Uint8Array(rasterData.length)
      for (let i = 0; i < rasterData.length; i++) {
        imageBytes[i] = rasterData.charCodeAt(i)
      }
      await writer.write(imageBytes)

      // === LAPTOP: FEED SEBELUM CUT 72 DOTS ===
      // ESC J 72 (\x1B\x4A\x48) = 72 dot ~ 9 mm, hasil uji di printer fisik.
      const endData = '\x1B\x4A\x48\x1D\x56\x00'
      await writer.write(encoder.encode(endData))
    } finally {
      // Penulis (writer) & port WAJIB dilepas walau penulisan gagal di tengah
      // jalan. Kalau tidak, port tertinggal terbuka dan cetak berikutnya
      // ditolak ("Failed to open serial port") sampai tab ini ditutup.
      try {
        if (writer) writer.releaseLock()
      } catch {}
      try {
        await port.close()
      } catch {}
    }

    return { success: true, message: '✅ Berhasil dikirim ke printer!' }

  } catch (err: any) {
    console.error(err)
    return { success: false, message: pesanGagalSerial(err) }
  }
}