# 1 akun = 1 gadget (V-SESI1)

Aturan: **satu akun hanya boleh dipakai di satu perangkat pada satu waktu.**
Login di perangkat kedua tidak ditolak — perangkat pertama yang dikeluarkan
otomatis (paling lambat 60 detik).

Cakupan: Admin Utama, Agen, Petugas (loket/mobile/terminal), Kolektor, Syahbandar.
**Superadmin dikecualikan** (pemilik platform memang membuka HP + laptop).

## Bagaimana bekerja

| Bagian | Isi |
|---|---|
| `profiles.sesi_aktif` (text, sudah ada) | token perangkat: `1.<32 hex>.<epoch-ms>` |
| `localStorage.sesi_perangkat_token` | token yang sama di browser yang login |
| `POST /api/auth/login` | login sukses membuat token baru + menimpanya di database, lalu mengirim `sesi_token` ke browser |
| `POST /api/auth/sesi` `{aksi:'cek'}` | token browser = token database? Sekaligus heartbeat (tulis ulang epoch paling cepat 30 detik sekali) |
| `SessionGuard` | memanggil `cek` saat halaman dibuka, **tiap 60 detik**, dan saat tab kembali dilihat |
| `POST /api/auth/sesi` `{aksi:'keluar'}` | logout: hapus token **hanya** kalau masih milik perangkat ini |

Jawaban server dan artinya:

| status | arti | tindakan aplikasi |
|---|---|---|
| `ok` | perangkat berhak | lanjut |
| `beda` | token browser ≠ token database (akun dipakai di perangkat lain) | keluar + pesan "Akun ini baru dipakai login di perangkat lain…" |
| `kosong` | sesi ditutup (logout di perangkat lain / akun dinonaktifkan) | keluar + pesan "Sesi perangkat ini sudah ditutup…" |
| `lama` | nilai `'true'` versi sebelumnya | diadopsi (`aksi=ambil`), tidak ada yang dipaksa login ulang |
| `nonaktif` | `profiles.aktif = false` | keluar |
| `gangguan` | jaringan/server error / 500 | **tetap lanjut** (jangan tendang pengguna) |

## Hal yang perlu diketahui

- **Tidak ada migrasi database.** Kolom `sesi_aktif` yang lama dipakai apa adanya
  (isinya dulu `'true'`/`'false'`). Jangan menambahkan constraint yang mengunci
  isi kolom ini, karena nilai lamanya masih dibaca sebagai `lama`.
- **Menutup sesi semua perangkat** = `update public.profiles set sesi_aktif = null where id = '<id>'`
  (tombol Nonaktifkan di Pusat Kontrol dan saklar penyewa Superadmin sudah
  melakukan ini).
- **Melihat perangkat yang sedang login**: `sesi_aktif` tidak null dan awalan `1.`
  (epoch di belakangnya = kapan terakhir heartbeat).
- **HP hilang / ganti HP**: cukup login di HP baru — HP lama otomatis keluar.
- **Wifi jelek**: gangguan jaringan tidak pernah menendang pengguna; yang
  menendang hanya jawaban tegas server (`beda`/`kosong`).
- **Banyak tab di satu browser** tetap boleh (token disimpan per browser, bukan
  per tab).
- **Ganti password** tidak merotasi token (endpoint login dipakai dengan
  `cekSaja: true`), jadi tidak menendang perangkat yang sedang dipakai.
- **Logout** memakai `signOut({ scope: 'local' })`; signOut global akan ikut
  mencabut sesi perangkat baru.

## Berkas

- `lib/sesiPerangkat.ts` — format token, parser, pembanding (aman untuk client + server)
- `lib/sesiPerangkatServer.ts` — pembuat token acak (server saja)
- `app/api/auth/sesi/route.ts` — `cek` / `ambil` / `keluar`
- `app/api/auth/login/route.ts` — menulis token perangkat saat login
- `lib/supabase.ts` — `periksaSesiPerangkat`, `kirimKeluarSesi`, `logoutOperator`, `logout`
- `components/SessionGuard.tsx` — penjadwal pemeriksaan (heartbeat 60 detik)
