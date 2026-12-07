-- ============================================================
-- supabase/saklar-tampilan.sql
--
-- SAKLAR TAMPILAN (mode presentasi) pemilik situs.
-- Dijalankan SEKALI di SQL Editor Supabase, aman diulang (idempoten),
-- dan harus dijalankan di KEDUA project: REAL & DEMO.
--
-- Dua saklar, disimpan di tabel pengaturan_platform (baris yang sama dengan
-- tarif fee) supaya berlaku untuk semua perangkat & semua domain:
--
--   1. fee_platform_tampil = false
--      -> kolom & laporan FEE PLATFORM (fee offline/online milik platform)
--         disembunyikan di semua laporan (layar, cetak, PDF).
--         fee_platform_sejak = kapan saklar ini terakhir diubah.
--
--   2. online_aktif = false
--      -> penjualan tiket lewat WEB diputus: /api/publik/pesan menolak
--         pesanan baru, /pilih-jadwal & /form menampilkan "ditutup sementara".
--         Penjualan OFFLINE (petugas/agen/loket) tidak terpengaruh.
--         online_sejak = kapan saklar online terakhir diubah.
--
-- ATURAN: saklar TIDAK berlaku mundur. Tidak ada data penjualan lama yang
-- diubah/dihapus; saklar hanya mengatur tampilan kolom dan koneksi penjualan
-- online sejak saat diubah.
--
-- CATATAN HAK AKSES (penting):
-- Tabel ini memakai GRANT per kolom (lihat security-higiene-grant.sql), jadi
-- kolom baru TIDAK otomatis bisa dibaca/ditulis. Karena itu di bawah ini
-- dibuatkan GRANT-nya:
--   anon          : SELECT (halaman publik perlu tahu online_aktif)
--   authenticated : SELECT + INSERT + UPDATE (tombol saklar di Pusat Kontrol)
--   RLS tetap penentu akhir: hanya Superadmin yang boleh menulis
--   (policy tulis_platform = is_superadmin()).
-- ============================================================

-- 1. Kolom saklar
alter table public.pengaturan_platform
  add column if not exists fee_platform_tampil boolean not null default true,
  add column if not exists fee_platform_sejak  timestamptz,
  add column if not exists online_aktif         boolean not null default true,
  add column if not exists online_sejak         timestamptz;

comment on column public.pengaturan_platform.fee_platform_tampil is
  'false = kolom/laporan FEE PLATFORM disembunyikan untuk semua pengguna (mode presentasi).';
comment on column public.pengaturan_platform.fee_platform_sejak is
  'Waktu saklar Fee Platform terakhir diubah.';
comment on column public.pengaturan_platform.online_aktif is
  'false = penjualan tiket lewat web ditutup sementara (penjualan offline tetap jalan).';
comment on column public.pengaturan_platform.online_sejak is
  'Waktu saklar penjualan online terakhir diubah (dipakai untuk "tersambung sejak ...").';

-- 2. Hak akses kolom baru (tabel ini memakai grant per kolom)
grant select (fee_platform_tampil, fee_platform_sejak, online_aktif, online_sejak)
  on public.pengaturan_platform to anon, authenticated;
grant insert (fee_platform_tampil, fee_platform_sejak, online_aktif, online_sejak)
  on public.pengaturan_platform to authenticated;
grant update (fee_platform_tampil, fee_platform_sejak, online_aktif, online_sejak)
  on public.pengaturan_platform to authenticated;

-- 3. Pastikan baris pengaturan ada, dan isi baris lama dengan nilai MENYALA
--    (kalau baris belum pernah ada, insert di bawah membuatnya).
insert into public.pengaturan_platform (fee_platform, fee_offline, fee_online, biaya_layanan_aktif)
select 0, 0, 0, true
where not exists (select 1 from public.pengaturan_platform);

update public.pengaturan_platform
   set fee_platform_tampil = coalesce(fee_platform_tampil, true),
       online_aktif        = coalesce(online_aktif, true)
 where fee_platform_tampil is null
    or online_aktif is null;

-- 4. Cek hasil: dua kolom boolean harus ada dan bernilai true (saklar menyala)
select id, fee_platform_tampil, online_aktif, fee_platform_sejak, online_sejak, updated_at
  from public.pengaturan_platform
 order by updated_at desc
 limit 1;
