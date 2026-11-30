// Cincin berputar 4 warna — satu-satunya indikator "sedang memuat" di aplikasi.
//
// Dipakai untuk menunggu halaman terbuka, memuat jadwal, menyimpan data, sampai
// memproses pembayaran, supaya semua penantian tampil sama di desktop dan HP.
// Animasi ada di app/globals.css (kelas `.spin-warna`), bukan <style> per
// halaman, supaya tidak diduplikasi dan tetap ringan.

type Props = {
  /** Diameter cincin dalam piksel. 14–20 untuk di dalam tombol, 96 untuk layar penuh. */
  ukuran?: number
  /** Tulisan kecil di bawah cincin. Kosongkan kalau tidak perlu. */
  teks?: string
  /** Teks versi terang untuk halaman bertema gelap (dashboard Superadmin). */
  gelap?: boolean
  className?: string
}

export default function SpinWarna({ ukuran = 96, teks, gelap = false, className = '' }: Props) {
  const tebal = ukuran <= 20 ? 'border-2' : ukuran <= 40 ? 'border-[3px]' : 'border-4'
  return (
    <div className={`flex flex-col items-center justify-center gap-2 ${className}`} role="status" aria-live="polite">
      <div
        className={`spin-warna rounded-full border-transparent border-t-red-500 border-r-yellow-400 border-b-green-500 border-l-blue-500 ${tebal}`}
        style={{ width: ukuran, height: ukuran }}
      />
      {teks ? (
        <span className={`text-xs font-bold ${gelap ? 'text-gray-400' : 'text-gray-500'}`}>{teks}</span>
      ) : null}
    </div>
  )
}
