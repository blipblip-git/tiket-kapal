/**
 * Terjemahan error printer thermal menjadi instruksi yang bisa langsung
 * dikerjakan petugas.
 *
 * Dua jalur cetak:
 *  - Web Bluetooth  -> printer thermal Bluetooth (mis. SPP-02N) di HP/laptop.
 *  - Web Serial     -> printer lewat kabel USB (mode laptop).
 *
 * Kenapa perlu: pesan bawaan Chrome cuma "Failed to execute 'open' on
 * 'SerialPort': Failed to open serial port." atau "User cancelled the
 * requestDevice() chooser." — petugas tidak tahu harus apa.
 *
 * Modul ini sengaja tanpa import (tanpa Supabase/DOM) supaya bisa diuji
 * langsung dengan Node: `npm run uji:pesan-printer`.
 */

function ambilPesan(err: unknown): string {
  // Hanya `message` yang dipakai: `String({})` menghasilkan "[object Object]"
  // yang tidak berguna bagi petugas.
  return typeof err === 'string' ? err : String((err as { message?: unknown } | null)?.message ?? '')
}

/** Error jalur KABEL USB (Web Serial). */
export function pesanGagalSerial(err: unknown): string {
  const m = ambilPesan(err)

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
      '(2) tekan Cetak USB lagi dan pilih port USB-Serial printer ' +
      '(Windows: "USB-SERIAL CH340 (COM3)", Linux: /dev/ttyUSB0) — jangan pilih COM/tty lain; ' +
      '(3) kalau tetap gagal: driver USB-Serial belum terpasang, atau kabel/printer bermasalah. ' +
      'Sementara itu pakai tombol Cetak Bluetooth atau Simpan Gambar.'
    )
  }

  if (/no port selected|no port was selected|not found|cancel/i.test(m)) {
    return (
      '❌ Port printer belum dipilih. Ketuk Cetak USB lalu pilih port printer pada jendela ' +
      'pemilihan port yang muncul (jangan ditutup).'
    )
  }

  if (/already open|invalidstate/i.test(m)) {
    return (
      '❌ Port printer masih terbuka dari cetak sebelumnya. Tutup tab/aplikasi lain yang ' +
      'memakai printer, lalu ketuk Cetak USB lagi.'
    )
  }

  return '❌ Gagal mencetak: ' + (m || 'Pastikan printer menyala dan port dipilih.')
}

/** Error jalur BLUETOOTH (Web Bluetooth). */
export function pesanGagalBluetooth(err: unknown): string {
  const m = ambilPesan(err)

  // Petugas menutup jendela pemilihan printer / tidak ada printer terdeteksi.
  if (/user cancelled|chooser|not found|no devices|cancel/i.test(m)) {
    return (
      '❌ Printer belum dipilih. Ketuk Cetak Bluetooth lalu pilih printer (mis. SPP-02N) ' +
      'di daftar yang muncul, dan tunggu sampai sambungan selesai.'
    )
  }

  // Printer dimatikan, terlalu jauh, atau sedang tersambung ke HP lain
  // (printer thermal Bluetooth hanya mau satu sambungan).
  if (/gatt|network|disconnect|not connected|notreachable/i.test(m)) {
    return (
      '❌ Koneksi ke printer Bluetooth terputus / gagal. Pastikan printer menyala, ' +
      'belum tersambung ke HP/laptop lain, jarak dekat, lalu ketuk Cetak Bluetooth lagi.'
    )
  }

  if (/not supported|adapter|unavailable|bluetooth is not/i.test(m)) {
    return (
      '❌ Bluetooth perangkat ini tidak bisa dipakai Chrome (mis. Chrome di Linux). ' +
      'Pakai Chrome di Android/Windows, atau cetak lewat kabel USB (tombol Cetak USB).'
    )
  }

  // Printer Bluetooth model lama (Bluetooth Classic/SPP) tidak punya layanan
  // GATT yang dikenal Web Bluetooth. Jalan keluarnya: pasangkan printer di
  // pengaturan Bluetooth perangkat, lalu cetak lewat port COM Bluetooth itu.
  if (/service|characteristic|uuid/i.test(m)) {
    return (
      '❌ Printer Bluetooth ini tidak memakai layanan cetak yang dikenal Web Bluetooth ' +
      '(umum pada printer model lama / Bluetooth Classic). ' +
      'Pasangkan printer di pengaturan Bluetooth perangkat, lalu tekan Cetak USB dan pilih ' +
      'port "Standard Serial over Bluetooth link (COMx)".'
    )
  }

  return '❌ Gagal mencetak: ' + (m || 'Pastikan printer menyala dan izin Bluetooth diberikan.')
}
