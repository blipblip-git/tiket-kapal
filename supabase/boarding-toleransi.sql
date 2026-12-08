-- supabase/boarding-toleransi.sql
--
-- JENDELA WAKTU SCAN BOARDING yang bisa diatur Admin Utama per penyewa.
--
-- Latar belakang (8 Des 2026): halaman /scan hanya menerima tembakan mulai
-- 30 menit sebelum sampai 5 menit sesudah jam berangkat. Petugas yang baru
-- bisa scan setelah kapal terlambat berangkat selalu mendapat "Tiket hangus!",
-- boarding tidak tersimpan, dan di laporan manifest penumpang tetap
-- "belum boarding" — sehingga tampak seperti scanner tidak tersambung.
--
-- Kolom di bawah membuat batas itu dapat diubah dari /pengaturan tanpa
-- menyentuh kode. Kalau SQL ini BELUM dijalankan, aplikasi tetap berjalan
-- memakai nilai bawaan (30 menit sebelum, 120 menit sesudah) — lihat
-- lib/boarding.ts.
--
-- Aman dijalankan berulang kali (IF NOT EXISTS). Tidak mengubah data lama.

alter table public.pengaturan_sistem
  add column if not exists boarding_buka_menit integer not null default 30,
  add column if not exists boarding_tutup_menit integer not null default 120;

comment on column public.pengaturan_sistem.boarding_buka_menit is
  'Menit sebelum jam berangkat saat scan boarding mulai dibuka (bawaan 30).';

comment on column public.pengaturan_sistem.boarding_tutup_menit is
  'Menit sesudah jam berangkat saat scan boarding masih diterima (bawaan 120).';

-- Jaga nilai tetap wajar walaupun ada yang menulis langsung ke database.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'pengaturan_sistem_boarding_buka_menit_cek'
  ) then
    alter table public.pengaturan_sistem
      add constraint pengaturan_sistem_boarding_buka_menit_cek
      check (boarding_buka_menit between 0 and 1440);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'pengaturan_sistem_boarding_tutup_menit_cek'
  ) then
    alter table public.pengaturan_sistem
      add constraint pengaturan_sistem_boarding_tutup_menit_cek
      check (boarding_tutup_menit between 0 and 1440);
  end if;
end $$;
