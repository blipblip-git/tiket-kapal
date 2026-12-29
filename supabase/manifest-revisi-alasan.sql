-- supabase/manifest-revisi-alasan.sql
-- ============================================================================
-- REVISI MANIFEST: ALASAN REVISI + WAKTU TANDA TANGAN ULANG (29 Des 2026)
-- ============================================================================
-- Permintaan pemilik: setiap kali petugas merevisi (mencetak ulang) laporan
-- manifest, alasannya harus dicatat dan TERCETAK di kotak di atas tanda tangan
-- manifest; waktu tanda tangan ulangnya juga wajib tercatat.
--
-- Isi:
--   alasan_revisi = alasan yang diketik petugas saat merevisi (tercetak di
--                   kotak "REVISI KE-N" di atas tanda tangan manifest PDF)
--   ttd_pada      = waktu (UTC) petugas melakukan TANDA TANGAN ULANG untuk
--                   revisi itu; dicetak/ditampilkan sebagai WITA
--
-- Kenapa tidak disimpan di manifest_ttd: tanda tangan manifest_ttd TERKUNCI
-- begitu arsip pertama tersimpan (trigger trg_kunci_ttd_manifest di
-- manifest-approval.sql). Revisi = baris arsip BARU (revisi_ke = terakhir + 1),
-- jadi alasan + waktu tanda tangan ulang menempel di baris arsip itu sendiri.
--
-- Aman dijalankan berulang (idempotent). Jalankan SETELAH manifest-approval.sql
-- dan manifest-approval-revisi.sql.
-- ============================================================================

begin;

alter table public.manifest_approval
  add column if not exists alasan_revisi text;

alter table public.manifest_approval
  add column if not exists ttd_pada timestamptz;

comment on column public.manifest_approval.alasan_revisi is
  'Alasan petugas merevisi (mencetak ulang) manifest. Tercetak di kotak di atas tanda tangan.';

comment on column public.manifest_approval.ttd_pada is
  'Waktu (UTC) petugas melakukan tanda tangan ulang untuk revisi ini.';

commit;

-- PostgREST menyimpan cache skema; tanpa ini kolom baru bisa dianggap belum ada.
notify pgrst, 'reload schema';
