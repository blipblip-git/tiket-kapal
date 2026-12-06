// Uji penerjemahan error Web Serial (printer thermal kabel USB, mode laptop).
//
//   npm run uji:pesan-printer
//   node scripts/uji-pesan-printer.mjs
//
// Kasus nyata yang dilaporkan pemilik (6 Des 2026): menekan "Cetak Thermal"
// di halaman Cetak Ulang hanya menampilkan pesan mentah Chrome
//   "Failed to execute 'open' on 'SerialPort': Failed to open serial port."
// Petugas tidak tahu bahwa itu masalah port/kabel, bukan aplikasi. Sekarang
// pesan itu diterjemahkan jadi langkah perbaikan (tutup tab lain, cabut-colok
// USB, pilih port USB-Serial yang benar, pasang driver CH340/CP210x/FTDI).
// Butuh Node >= 22.18 (impor .ts langsung / type stripping).
import { pesanGagalSerial } from '../lib/pesanPrinterSerial.ts'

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

// 1) Pesan asli Chrome yang dilaporkan pemilik.
cek(
  'Failed to open serial port -> langkah perbaikan',
  pesanGagalSerial(err("Failed to execute 'open' on 'SerialPort': Failed to open serial port.")),
  ['Port printer tidak bisa dibuka', 'cabut-colok', 'ttyUSB0', 'Simpan Gambar']
)

// 2) Jendela pemilihan port ditutup / tidak ada port dipilih.
cek(
  'No port selected -> suruh pilih port',
  pesanGagalSerial(err('Failed to execute \'requestPort\' on \'Serial\': No port selected.')),
  ['Printer belum dipilih', 'Cetak Thermal']
)

// 3) Port masih dipegang cetak sebelumnya.
cek(
  "InvalidStateError 'already open' -> suruh tutup tab lain",
  pesanGagalSerial(err("Failed to execute 'open' on 'SerialPort': The port is already open.")),
  ['masih terbuka', 'cetak sebelumnya']
)

// 4) Izin port (Linux: grup dialout).
cek(
  'Access denied -> saran dialout',
  pesanGagalSerial(err("Failed to open serial port: Access denied")),
  ['Izin memakai port printer ditolak', 'dialout']
)

// 5) Error tak dikenal tetap ditampilkan apa adanya.
cek(
  'Error lain -> pesan asli ikut tampil',
  pesanGagalSerial(err('Printer kehabisan kertas')),
  ['Gagal mencetak', 'Printer kehabisan kertas']
)

// 6) Error tanpa message tidak boleh kosong / "undefined".
cek(
  'Error tanpa message -> ada saran bawaan',
  pesanGagalSerial({}),
  ['Gagal mencetak', 'Pastikan printer menyala']
)

console.log(gagal === 0 ? '\nSemua pemeriksaan OK.' : `\n${gagal} pemeriksaan SALAH.`)
process.exit(gagal === 0 ? 0 : 1)
