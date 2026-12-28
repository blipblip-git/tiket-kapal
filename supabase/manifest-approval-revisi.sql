-- supabase/manifest-approval-revisi.sql
-- REVISI MANIFEST (cetak ulang) — permintaan pemilik, 28 Des 2026.
--
-- Alur cetak PDF di portal Syahbandar:
--   * cetak pertama  -> satu baris arsip dengan revisi_ke = 0, nama berkas
--                       otomatis (mis. minsenexpress14.00-25122026trk-bny.pdf)
--   * cetak ulang    -> konfirmasi "LAPORAN MANIFEST INI SUDAH DICETAK, APAKAH
--                       ANDA INGIN MEREVISI?"; kalau setuju, berkas baru memakai
--                       akhiran Rev-1 / Rev-2 / ... dan tercatat sebagai baris
--                       arsip BARU dengan revisi_ke = revisi terakhir + 1.
--
-- Karena revisi = baris arsip baru (bukan menimpa berkas lama), keunikan arsip
-- diubah dari (jadwal_id, tanggal) menjadi (jadwal_id, tanggal, revisi_ke).
-- Arsip lama tetap utuh: staf tetap hanya boleh BACA + TAMBAH (tidak ada
-- UPDATE/DELETE), jadi jejak berkas yang sudah dicetak tidak bisa dihapus.
--
-- Aman dijalankan ulang (idempotent). Jalankan SETELAH manifest-approval.sql.

-- 1. KOLOM PENANDA REVISI -----------------------------------------------------
alter table public.manifest_approval
  add column if not exists revisi_ke integer not null default 0;

comment on column public.manifest_approval.revisi_ke is
  'Versi cetak manifest: 0 = cetak pertama, 1 = Rev-1, 2 = Rev-2, ...';

-- 2. KEUNIKAN ARSIP: satu jadwal+tanggal boleh punya beberapa revisi ----------
drop index if exists public.manifest_approval_jadwal_tanggal_key;
create unique index if not exists manifest_approval_jadwal_tanggal_rev_key
  on public.manifest_approval (jadwal_id, tanggal, revisi_ke);

-- Pencarian arsip terakhir per jadwal+tanggal (revisi_ke tertinggi).
create index if not exists manifest_approval_jadwal_tanggal_idx
  on public.manifest_approval (jadwal_id, tanggal);

-- 3. HAK AKSES ---------------------------------------------------------------
-- Tidak berubah: staf hanya BACA + TAMBAH. Revisi memakai INSERT baris baru
-- (revisi_ke berikutnya), bukan UPDATE/DELETE, sehingga arsip lama tetap kekal.
grant select, insert on public.manifest_approval to authenticated;
revoke update, delete, truncate on public.manifest_approval from authenticated, anon;
