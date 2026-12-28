-- supabase/batas-jual-offline.sql
--
-- BATAS PENJUALAN TIKET OFFLINE per penyewa (diatur Admin Utama di /pengaturan).
--
-- ATURAN PEMILIK KAPAL (Des 2026):
--   * Penjualan tiket OFFLINE (petugas loket, agen, terminal keberangkatan)
--     dibatasi sampai N hari ke depan — 10, 15, 30 hari, ... hingga 1 tahun.
--   * Penjualan ONLINE (pembeli lewat web) TIDAK dibatasi setelan ini.
--   * Bawaan 30 hari, rentang 1..365 hari.
--
-- Aman dijalankan berulang kali (idempotent). Tidak menghapus data.

alter table public.pengaturan_sistem
  add column if not exists batas_jual_offline_hari integer not null default 30;

-- Default selalu 30 walaupun kolomnya sudah ada lebih dulu.
alter table public.pengaturan_sistem
  alter column batas_jual_offline_hari set default 30;

-- Nilai lama dirapikan ke rentang aturan (1..365).
update public.pengaturan_sistem
   set batas_jual_offline_hari = 30
 where batas_jual_offline_hari is null
    or batas_jual_offline_hari < 1
    or batas_jual_offline_hari > 365;

alter table public.pengaturan_sistem
  alter column batas_jual_offline_hari set not null;

comment on column public.pengaturan_sistem.batas_jual_offline_hari is
  'Batas penjualan tiket OFFLINE (hari ke depan). Diatur Admin Utama di /pengaturan. 1..365, bawaan 30. Penjualan online tidak dibatasi.';

-- Batas nilai: 1..365 hari (maksimal 1 tahun).
alter table public.pengaturan_sistem
  drop constraint if exists pengaturan_sistem_batas_jual_offline_hari_cek;

alter table public.pengaturan_sistem
  add constraint pengaturan_sistem_batas_jual_offline_hari_cek
    check (batas_jual_offline_hari between 1 and 365);
