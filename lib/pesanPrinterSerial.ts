/**
 * Terjemahan error Web Serial (printer thermal lewat kabel USB, mode laptop)
 * menjadi instruksi yang bisa langsung dikerjakan petugas.
 *
 * Kenapa dipisah: pesan bawaan Chrome cuma "Failed to execute 'open' on
 * 'SerialPort': Failed to open serial port." — petugas tidak tahu harus apa.
 * Padahal penyebabnya selalu salah satu dari empat hal di bawah, dan semuanya
 * BUKAN bug aplikasi.
 *
 * Modul ini sengaja tanpa import (tanpa Supabase/DOM) supaya bisa diuji
 * langsung dengan Node: `npm run uji:pesan-printer`.
 */
export function pesanGagalSerial(err: unknown): string {
  // Hanya `message` yang dipakai: `String({})` menghasilkan "[object Object]"
  // yang tidak berguna bagi petugas.
  const m = typeof err === 'string' ? err : String((err as { message?: unknown } | null)?.message ?? '')

  // Izin diperiksa LEBIH DULU: Chrome mengirim "Failed to open serial port:
  // Access denied", jadi kalau urutannya terbalik, saran grup `dialout`
  // (Linux) tidak pernah muncul.
  if (/access denied|permission|not permitted|not allowed/i.test(m)) {
    return (
      '❌ Izin memakai port printer ditolak. Linux: jalankan ' +
      '"sudo usermod -aG dialout $USER" lalu login ulang. ' +
      'Windows: tutup aplikasi lain yang memakai COM yang sama.'
    )
  }

  // Port ada di daftar & dipilih, tapi OS menolak membukanya: port sedang
  // dipakai aplikasi/tab lain, kabel/printer mati, atau driver USB-Serial
  // (CH340/CP210x/FTDI) belum terpasang.
  if (/failed to open serial port/i.test(m)) {
    return (
      '❌ Port printer tidak bisa dibuka (Failed to open serial port). ' +
      'Langkah perbaikan: (1) tutup tab loket lain / aplikasi printer yang memakai port yang sama, ' +
      'lalu cabut-colok kabel USB printer; ' +
      '(2) tekan Cetak Thermal lagi dan pilih port USB-Serial printer ' +
      '(Windows: "USB-SERIAL CH340 (COM3)", Linux: /dev/ttyUSB0) — jangan pilih COM/tty lain; ' +
      '(3) kalau tetap gagal: driver USB-Serial belum terpasang, atau kabel/printer bermasalah. ' +
      'Sementara itu pakai tombol Simpan Gambar lalu cetak dari aplikasi printer.'
    )
  }

  if (/no port selected|no port was selected|not found|cancel/i.test(m)) {
    return (
      '❌ Printer belum dipilih. Ketuk Cetak Thermal lalu pilih printer pada jendela ' +
      'pemilihan port yang muncul (jangan ditutup).'
    )
  }

  if (/already open|invalidstate/i.test(m)) {
    return (
      '❌ Port printer masih terbuka dari cetak sebelumnya. Tutup tab/aplikasi lain yang ' +
      'memakai printer, lalu ketuk Cetak Thermal lagi.'
    )
  }

  return '❌ Gagal mencetak: ' + (m || 'Pastikan printer menyala dan port dipilih.')
}
