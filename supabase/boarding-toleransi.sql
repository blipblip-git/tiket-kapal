-- supabase/boarding-toleransi.sql
--
-- JENDELA WAKTU SCAN BOARDING per penyewa (diatur Admin Utama di /pengaturan).
--
-- ATURAN PEMILIK KAPAL:
--   * Scan dibuka 30 menit SEBELUM jam berangkat (boleh diatur).
--   * Toleransi boarding MAKSIMAL 5 MENIT sesudah jam berangkat.
--     Check constraint di bawah MENOLAK nilai lebih besar dari 5, dan UPDATE
--     di bawah menurunkan nilai lama yang keburu tersimpan lebih besar
--     (mis. 120 dari versi pertama file ini).
--
-- Aman dijalankan berulang kali (idempotent). Tidak menghapus data.

alter table public.pengaturan_sistem
  add column if not exists boarding_buka_menit integer not null default 30,
  add column if not exists boarding_tutup_menit integer not null default 5;

-- Default selalu mengikuti aturan, walaupun kolomnya sudah ada lebih dulu.
alter table public.pengaturan_sistem alter column boarding_buka_menit set default 30;
alter table public.pengaturan_sistem alter column boarding_tutup_menit set default 5;

-- Nilai lama dirapikan ke rentang aturan (tutup tidak boleh lebih dari 5).
update public.pengaturan_sistem
   set boarding_tutup_menit = 5
 where boarding_tutup_menit > 5;

update public.pengaturan_sistem
   set boarding_tutup_menit = 0
 where boarding_tutup_menit < 0;

update public.pengaturan_sistem
   set boarding_buka_menit = 0
 where boarding_buka_menit < 0;

comment on column public.pengaturan_sistem.boarding_buka_menit is
  'Menit sebelum jam berangkat saat scan boarding mulai dibuka (bawaan 30).';

comment on column public.pengaturan_sistem.boarding_tutup_menit is
  'Menit sesudah jam berangkat saat scan boarding masih diterima (bawaan 5, MAKSIMAL 5).';

-- Batas nilai: buka 0..1440 menit, tutup 0..5 menit (aturan pemilik).
alter table public.pengaturan_sistem
  drop constraint if exists pengaturan_sistem_boarding_buka_menit_cek,
  drop constraint if exists pengaturan_sistem_boarding_tutup_menit_cek;

alter table public.pengaturan_sistem
  add constraint pengaturan_sistem_boarding_buka_menit_cek
    check (boarding_buka_menit between 0 and 1440),
  add constraint pengaturan_sistem_boarding_tutup_menit_cek
    check (boarding_tutup_menit between 0 and 5);
