-- supabase/syahbandar-petugas.sql
-- Fitur "Akun Petugas" di beranda /syahbandar (khusus akun PIMPINAN daerah).
--
-- Pembeda Pimpinan vs Petugas memakai kolom profiles.dibuat_oleh:
--   dibuat_oleh NULL      = Pimpinan daerah (dibuat Superadmin di Pusat Kontrol
--                           -> Akun Syahbandar: REAL maupun DEMO).
--   dibuat_oleh terisi    = Petugas buatan pimpinan (isinya id pimpinan).
--
-- Aman dijalankan berulang kali. Jalankan di SQL Editor project yang dipakai
-- aplikasi: database REAL dan database DEMO (dua project terpisah).

alter table public.profiles
  add column if not exists dibuat_oleh uuid;

comment on column public.profiles.dibuat_oleh is
  'Akun syahbandar: NULL = Pimpinan daerah (dibuat Superadmin), terisi id pimpinan = Petugas buatan pimpinan daerah itu.';

-- Cek hasil: daftar Pimpinan & Petugas per daerah.
select
  lokasi,
  nama,
  nomor_hp,
  unit,
  aktif,
  case when dibuat_oleh is null then 'PIMPINAN' else 'PETUGAS' end as tingkat
from public.profiles
where role = 'syahbandar'
order by lokasi, tingkat, nama;
