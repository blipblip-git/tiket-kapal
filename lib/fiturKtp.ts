// lib/fiturKtp.ts
// Saklar fitur "Scan KTP" (foto kartu -> Nama & NIK terisi otomatis).
//
// Kenapa DIMATIKAN (5 Des 2026):
//   Pemilik menguji langsung di HP dengan KTP asli (kertas biru). Walau foto
//   sudah dipotong ke baris NIK + Nama (V-KTPCROP3) dan kemiringannya dikoreksi,
//   hasil bacanya masih belum layak dipakai petugas — NIK sering salah baca.
//   Daripada penjualan tertahan oleh salah baca, pemilik memilih INPUT MANUAL
//   dulu; seluruh mesin OCR/AI tetap disimpan supaya bisa dihidupkan lagi.
//
// Yang ikut mati selama saklar ini `false`:
//   • tombol "📸 Scan KTP" + panel kamera di /form (pembeli online),
//     /loket-jual (petugas loket), /agen/loket-jual (agen) — halaman memeriksa
//     saklar ini SEBELUM merender, jadi bundle OCR (tesseract.js + react-webcam)
//     tidak ikut terunduh di HP pengguna;
//   • /api/ktp/baca menolak lebih awal (`aktif: false`) sehingga TIDAK ada
//     panggilan ke Gemini/kuota terpakai walau endpoint ditembak langsung.
//
// Yang TETAP jalan (sengaja tidak diubah): kolom Nama & NIK manual, validasi
// 16 digit (lib/nik.ts), dan penyimpanan NIK tersamar/utuh (lib/nikSimpan.ts).
//
// Cara MENGAKTIFKAN lagi: ubah nilai di bawah menjadi `true`, lalu jalankan
// `npm run typecheck`, `npm run uji:ocr-ktp`, `npx next build`, commit & push,
// dan `bash scripts/demo-deploy.sh` (REAL + DEMO). Tidak ada kode lain yang
// perlu diubah: `components/KtpScanner.tsx`, `lib/ocrKtp.ts`, `lib/ktpAi.ts`,
// dan `app/api/ktp/baca/route.ts` masih utuh dan hanya menunggu saklar ini.
export const SCAN_KTP_AKTIF = false
