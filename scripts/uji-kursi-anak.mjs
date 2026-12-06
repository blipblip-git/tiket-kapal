// Uji pemilihan KURSI ANAK (> 3 th) untuk form penjualan loket/agen/online.
//
//   npm run uji:kursi-anak
//   node scripts/uji-kursi-anak.mjs
//
// Menirukan memo `kursiAnakOtomatis` di:
//   app/loket-jual/page.tsx, app/agen/loket-jual/page.tsx,
//   app/superadmin/pusat-kontrol/{petugas,agen}/loket-jual/form/page.tsx
// Aturan: 1 anak = 1 kursi sendiri, dipilih sistem di sebelah kursi orang
// tuanya; kalau sebelahnya terisi orang lain dipakai kursi terdekat.
// Butuh Node >= 22.18 (impor .ts langsung / type stripping).
// Keluar dengan kode 1 bila ada pemeriksaan yang salah (siap dipakai di CI).
import { pilihKursiAnak } from '../lib/kursiAnak.ts'

let gagal = 0

function cek(nama, dapat, harap) {
  const ok = JSON.stringify(dapat) === JSON.stringify(harap)
  if (!ok) gagal += 1
  console.log(
    `${ok ? 'OK   ' : 'SALAH'} ${nama}: ${JSON.stringify(dapat)}` +
      (ok ? '' : ` (harap ${JSON.stringify(harap)})`)
  )
}

/** Kursi 1..n, `terisi` = nomor kursi yang sudah dipakai orang lain. */
const buatKursi = (n, terisi = []) =>
  Array.from({ length: n }, (_, i) => ({
    id: `k${i + 1}`,
    nomor_kursi: String(i + 1),
    status: terisi.includes(i + 1) ? 'terisi' : 'kosong',
  }))

/**
 * Tiruan memo di form: dewasa = `kursiDipilih` (urutan blok), anak = `anak`
 * per blok. Kursi terpakai = terisi orang lain + kursi dewasa + kursi anak
 * yang sudah diberikan sebelumnya.
 */
function hitung(blok, kursiDipilih, semuaKursi, layout) {
  const terpakai = new Set()
  const terpakaiOrangLain = new Set()
  for (const k of semuaKursi) if (k.status !== 'kosong') terpakaiOrangLain.add(k.id)
  for (const k of semuaKursi) if (k.status !== 'kosong') terpakai.add(k.id)
  for (const id of kursiDipilih) terpakai.add(id)

  const hasil = []
  blok.forEach((p, idx) => {
    p.anak.forEach(() => {
      const r = pilihKursiAnak({
        semuaKursi,
        kursiIndukId: kursiDipilih[idx],
        terpakai,
        layout,
      })
      if (r.kursi) terpakai.add(r.kursi.id)
      hasil.push({
        nomor: r.kursi?.nomor_kursi ?? null,
        // Info "kursi sebelah terisi" hanya untuk kursi milik ORANG LAIN —
        // kursi dewasa/anak lain di transaksi yang sama tidak dihitung.
        bergeser: Boolean(r.kursiSebelah && terpakaiOrangLain.has(r.kursiSebelah.id)),
        nomorSebelah: r.kursiSebelah?.nomor_kursi ?? null,
        nomorInduk: r.nomorInduk,
      })
    })
  })
  return hasil
}

// 1 dewasa (kursi 4) + 1 anak -> kursi 3 (sebelah kiri, sisi yang sama).
cek('1 dewasa K4 + 1 anak', hitung([{ anak: ['a'] }], ['k4'], buatKursi(50), '2-3'), [
  { nomor: '3', bergeser: false, nomorSebelah: '3', nomorInduk: '4' },
])

// 2 anak di blok yang sama -> kursi berbeda (3 dan 5), tanpa info menakutkan.
cek('1 dewasa K4 + 2 anak', hitung([{ anak: ['a', 'b'] }], ['k4'], buatKursi(50), '2-3'), [
  { nomor: '3', bergeser: false, nomorSebelah: '3', nomorInduk: '4' },
  { nomor: '5', bergeser: false, nomorSebelah: '3', nomorInduk: '4' },
])

// Ayah di K4 + ibu di K3 (satu transaksi): anak dapat K5, bukan "bergeser".
cek('2 dewasa satu keluarga (K4+K3), anak di blok 1', hitung([{ anak: ['a'] }, { anak: [] }], ['k4', 'k3'], buatKursi(50), '2-3'), [
  { nomor: '5', bergeser: false, nomorSebelah: '3', nomorInduk: '4' },
])

// Kursi dewasa lain tidak boleh direbut anak.
cek('2 dewasa K4+K10, anak di blok 1', hitung([{ anak: ['a'] }, { anak: [] }], ['k4', 'k10'], buatKursi(50), '2-3'), [
  { nomor: '3', bergeser: false, nomorSebelah: '3', nomorInduk: '4' },
])

// Kursi sebelah sudah terisi orang lain -> kursi terdekat + tanda bergeser.
cek('sebelah terisi -> bergeser', hitung([{ anak: ['a'] }], ['k4'], buatKursi(50, [3, 5]), '2-3'), [
  { nomor: '2', bergeser: true, nomorSebelah: '3', nomorInduk: '4' },
])

// Kapal hampir penuh: anak tetap dapat kursi terakhir.
cek('hampir penuh -> tetap dapat kursi', hitung([{ anak: ['a'] }], ['k49'], buatKursi(50, [...Array(48)].map((_, i) => i + 1)), '2-3'), [
  { nomor: '50', bergeser: true, nomorSebelah: '48', nomorInduk: '49' },
])

// Kapal penuh: tidak ada kursi untuk anak -> form menahan transaksi.
cek('kapal penuh -> null (transaksi ditahan)', hitung([{ anak: ['a'] }], ['k1'], buatKursi(5, [2, 3, 4, 5]), '2-3'), [
  { nomor: null, bergeser: true, nomorSebelah: '2', nomorInduk: '1' },
])

console.log(gagal === 0 ? '\nSEMUA UJI LULUS' : `\n${gagal} UJI GAGAL`)
process.exit(gagal === 0 ? 0 : 1)
