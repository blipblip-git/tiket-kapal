-- =====================================================================
-- SEED AKUN SYAHBANDAR PER DAERAH — **HANYA UNTUK PROJECT DEMO**
-- (demo.lintasair.com / project Supabase DEMO `wymrqolithdsreganqpr`)
--
-- JANGAN jalankan di project REAL `bhbxupwrkyuymzozgvvv`.
--
-- Kenapa perlu: halaman pembuat akun Syahbandar ada di area Superadmin, dan
-- area Superadmin SENGAJA ditutup (404) di deployment demo (lihat proxy.ts).
-- Akun Syahbandar juga bukan milik satu penyewa, jadi tidak ikut dibuat oleh
-- fitur "Daftar Penyewa Demo". Akibatnya project DEMO tidak punya akun
-- Syahbandar sama sekali, padahal petugas belajar di DEMO.
--
-- Cara pakai:
--   1. GANTI kata kunci di bawah: 'GantiIni-'  ->  kata rahasia pilihan Anda.
--      Password tiap akun otomatis berbeda per daerah
--      (mis. GantiIni-tarakan, GantiIni-tanjungselor), jadi login tidak
--      memunculkan pilihan nama.
--   2. Jalankan berkas ini di Supabase SQL Editor project DEMO.
--   3. Login di https://demo.lintasair.com/login?tab=syahbandar.
--      Saat login pertama, password_plain otomatis diubah aplikasi menjadi
--      password_hash dan kolom plaintext dikosongkan (lihat /api/auth/login).
--
-- Aman dijalankan berulang: akun yang sudah ada (nama sama) tidak diduplikasi.
-- Hanya membuat akun untuk daerah yang ada di master_kota.
-- =====================================================================

insert into public.profiles (id, email, nomor_hp, nama, role, lokasi, unit, aktif, operator_id, password_plain)
select
  gen_random_uuid(),
  null,
  null,
  'Syahbandar ' || btrim(k.nama_kota),
  'syahbandar',
  btrim(k.nama_kota),
  'KSOP ' || btrim(k.nama_kota),
  true,
  null,
  -- GANTI 'GantiIni-' dengan kata rahasia Anda sebelum menjalankan berkas ini.
  'GantiIni-' || lower(regexp_replace(btrim(k.nama_kota), '[^a-zA-Z0-9]', '', 'g'))
from public.master_kota k
where btrim(coalesce(k.nama_kota, '')) <> ''
  and not exists (
    select 1 from public.profiles p
    where p.role = 'syahbandar'
      and lower(btrim(p.nama)) = lower('Syahbandar ' || btrim(k.nama_kota))
  )
order by k.nama_kota;

-- Cek hasil: satu baris per daerah, kolom daerah_tugas harus terisi.
select
  nama,
  lokasi as daerah_tugas,
  unit,
  aktif,
  (password_plain is not null) as punya_password_awal
from public.profiles
where role = 'syahbandar'
order by lokasi, nama;
