// Browser HP Android tertentu (Huawei Browser, browser bawaan HP, browser di
// dalam WhatsApp/Instagram) tidak menyediakan Web Bluetooth, jadi printer
// thermal Bluetooth tidak akan pernah muncul di daftar perangkat. Chrome
// Android menyediakannya, karena itu halaman cetak menawarkan satu ketukan
// untuk membuka alamat yang sama di Chrome lewat intent Android.

export function hpTanpaBluetooth(): boolean {
  if (typeof navigator === 'undefined') return false
  if (!/Android/i.test(navigator.userAgent)) return false
  return !('bluetooth' in navigator)
}

export function tautanBukaChrome(kunciCari?: string): string {
  if (typeof window === 'undefined') return '#'

  const url = new URL(window.location.href)
  url.hash = ''

  const kunci = (kunciCari || '').trim()
  if (kunci) url.searchParams.set('cari', kunci)
  else url.searchParams.delete('cari')

  // Kalau Chrome tidak terpasang, Android membuka `cadangan` di browser sekarang
  // (halaman tetap tampil seperti biasa, tidak ada pengalihan berulang).
  const cadangan = encodeURIComponent(url.toString())
  const jalur = `${url.pathname}${url.search}`

  return `intent://${url.host}${jalur}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${cadangan};end`
}
