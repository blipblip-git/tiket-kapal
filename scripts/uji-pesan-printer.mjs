// Uji penerjemahan error printer thermal (Web Serial = kabel USB, Web
// Bluetooth = printer Bluetooth seperti SPP-02N).
//
//   npm run uji:pesan-printer
//   node scripts/uji-pesan-printer.mjs
//
// Kasus nyata yang dilaporkan pemilik (6 Des 2026): menekan "Cetak Thermal"
// di halaman Cetak Ulang hanya menampilkan pesan mentah Chrome
//   "Failed to execute 'open' on 'SerialPort': Failed to open serial port."
// Ternyata printernya Bluetooth (SPP-02N) dan dulu laptop SELALU dipaksa lewat
// jalur USB. Sekarang halaman punya dua tombol (Bluetooth / USB) dan pesan
// error keduanya diterjemahkan jadi langkah perbaikan.
// Butuh Node >= 22.18 (impor .ts langsung / type stripping).
import { pesanGagalBluetooth, pesanGagalSerial } from '../lib/pesanPrinter.ts'

let gagal = 0

function cek(nama, dapat, harusAda) {
  const kata = Array.isArray(harusAda) ? harusAda : [harusAda]
  const hilang = kata.filter((k) => !dapat.includes(k))
  const ok = hilang.length === 0
  if (!ok) gagal += 1
  console.log(`${ok ? 'OK   ' : 'SALAH'} ${nama}` + (ok ? '' : ` — tidak memuat ${JSON.stringify(hilang)}`))
  if (!ok) console.log(`       pesan: ${dapat}`)
}

const err = (message) => new Error(message)

// === Jalur kabel USB (Web Serial) ===

// 1) Pesan asli Chrome yang dilaporkan pemilik.
cek(
  'Serial: Failed to open serial port -> langkah perbaikan',
  pesanGagalSerial(err("Failed to execute 'open' on 'SerialPort': Failed to open serial port.")),
  ['Port printer tidak bisa dibuka', 'cabut-colok', 'ttyUSB0', 'Cetak Bluetooth']
)

// 2) Jendela pemilihan port ditutup / tidak ada port dipilih.
cek(
  'Serial: No port selected -> suruh pilih port',
  pesanGagalSerial(err('Failed to execute \'requestPort\' on \'Serial\': No port selected.')),
  ['Port printer belum dipilih', 'Cetak USB']
)

// 3) Port masih dipegang cetak sebelumnya.
cek(
  "Serial: InvalidStateError 'already open' -> suruh tutup tab lain",
  pesanGagalSerial(err("Failed to execute 'open' on 'SerialPort': The port is already open.")),
  ['masih terbuka', 'cetak sebelumnya']
)

// 4) Izin port (Linux: grup dialout).
cek(
  'Serial: Access denied -> saran dialout',
  pesanGagalSerial(err('Failed to open serial port: Access denied')),
  ['Izin memakai port printer ditolak', 'dialout']
)

// 5) Error tak dikenal tetap ditampilkan apa adanya.
cek(
  'Serial: error lain -> pesan asli ikut tampil',
  pesanGagalSerial(err('Printer kehabisan kertas')),
  ['Gagal mencetak', 'Printer kehabisan kertas']
)

// 6) Error tanpa message tidak boleh kosong / "[object Object]".
cek(
  'Serial: error tanpa message -> ada saran bawaan',
  pesanGagalSerial({}),
  ['Gagal mencetak', 'Pastikan printer menyala']
)

// === Jalur Bluetooth (Web Bluetooth) ===

// 7) Petugas menutup jendela pemilihan printer.
cek(
  'Bluetooth: chooser dibatalkan -> suruh pilih printer',
  pesanGagalBluetooth(err('NotFoundError: User cancelled the requestDevice() chooser.')),
  ['Printer belum dipilih', 'Cetak Bluetooth', 'SPP-02N']
)

// 8) Printer mati / sedang dipakai HP lain.
cek(
  'Bluetooth: GATT terputus -> cek printer & HP lain',
  pesanGagalBluetooth(err('NetworkError: GATT Server is disconnected. Cannot perform GATT operations.')),
  ['Koneksi ke printer Bluetooth terputus', 'menyala']
)

// 9) Chrome di platform tanpa Web Bluetooth (mis. Linux).
cek(
  'Bluetooth: tidak didukung -> arahkan ke Android/Windows atau USB',
  pesanGagalBluetooth(err('Bluetooth adapter not available.')),
  ['tidak bisa dipakai Chrome', 'Cetak USB']
)

// 10) Printer model lama (Bluetooth Classic/SPP) tanpa layanan GATT.
cek(
  'Bluetooth: layanan GATT tidak dikenal -> pakai COM Bluetooth',
  pesanGagalBluetooth(err('NotFoundError: No Services matching UUID found in Device.')),
  ['tidak memakai layanan cetak yang dikenal', 'COMx']
)

// 11) Error tanpa message tidak boleh "[object Object]".
const kosong = pesanGagalBluetooth({})
cek('Bluetooth: error tanpa message -> ada saran bawaan', kosong, [
  'Pastikan printer menyala',
])
if (kosong.includes('[object Object]')) {
  gagal += 1
  console.log('SALAH Bluetooth: pesan mentah "[object Object]" ikut tampil')
}

console.log(gagal === 0 ? '\nSemua pemeriksaan OK.' : `\n${gagal} pemeriksaan SALAH.`)
process.exit(gagal === 0 ? 0 : 1)
