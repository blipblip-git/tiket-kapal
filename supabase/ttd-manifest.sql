-- supabase/ttd-manifest.sql
-- ============================================================================
-- TANDA TANGAN DIGITAL MANIFEST SYAHBANDAR  (aman dijalankan berulang)
-- ============================================================================
-- Kenapa perlu tabel baru: tanda tangan harus menempel pada satu keberangkatan
-- (jadwal + tanggal), bukan pada perangkat. Dengan disimpan di database, cetak
-- ulang manifest dari HP/laptop lain tetap membawa tanda tangan yang sama, dan
-- siapa yang menandatangani ikut tercatat (nama + instansi + profil).
--
-- Isi tabel:
--   gambar       = PNG data URL hasil pad tanda tangan (di layar /syahbandar)
--   nama_petugas = profiles.nama akun Syahbandar yang menandatangani
--   jabatan      = profiles.unit (mis. "Ksop Tarakan")
--   profil_id    = profiles.id penanda tangan (jejak audit)
--
-- Keamanan:
--   * RLS aktif. Hanya `authenticated` (staf yang sudah login lewat /login,
--     termasuk Syahbandar) yang boleh baca/tulis. `anon` dicabut total.
--   * Tidak disentuh sama sekali: tabel pesanan, pembayaran, profiles.
--
-- Setelah file ini dijalankan, halaman /syahbandar menampilkan panel
-- "✍️ Tanda Tangan Digital" di bawah tabel manifest dan tanda tangannya ikut
-- tercetak di atas garis "Diperiksa / Diketahui Oleh" pada PDF manifest.
-- ============================================================================

begin;

create table if not exists public.manifest_ttd (
  id uuid primary key default gen_random_uuid(),
  -- Jadwal yang ditandatangani (baris public.jadwal.id).
  jadwal_id uuid not null,
  tanggal date not null,
  daerah text,
  nama_petugas text not null,
  jabatan text,
  -- PNG data URL (data:image/png;base64,...). Batas praktis ± 100 KB.
  gambar text not null,
  profil_id uuid,
  diperbarui timestamptz not null default now(),
  dibuat timestamptz not null default now()
);

-- Satu manifest (jadwal + tanggal) hanya punya satu tanda tangan; tanda tangan
-- baru menimpa yang lama (upsert dari aplikasi memakai onConflict kolom ini).
create unique index if not exists manifest_ttd_jadwal_tanggal_uniq
  on public.manifest_ttd (jadwal_id, tanggal);

create index if not exists manifest_ttd_tanggal_idx
  on public.manifest_ttd (tanggal);

alter table public.manifest_ttd enable row level security;

-- anon tidak boleh melihat/menulis sama sekali (data pribadi + tanda tangan).
revoke all on public.manifest_ttd from anon;

grant select, insert, update, delete on public.manifest_ttd to authenticated;

drop policy if exists manifest_ttd_baca_staf on public.manifest_ttd;
create policy manifest_ttd_baca_staf on public.manifest_ttd
  for select to authenticated
  using (true);

drop policy if exists manifest_ttd_tulis_staf on public.manifest_ttd;
create policy manifest_ttd_tulis_staf on public.manifest_ttd
  for insert to authenticated
  with check (true);

drop policy if exists manifest_ttd_ubah_staf on public.manifest_ttd;
create policy manifest_ttd_ubah_staf on public.manifest_ttd
  for update to authenticated
  using (true)
  with check (true);

drop policy if exists manifest_ttd_hapus_staf on public.manifest_ttd;
create policy manifest_ttd_hapus_staf on public.manifest_ttd
  for delete to authenticated
  using (true);

commit;

-- PostgREST menyimpan cache skema; tanpa ini halaman bisa menjawab
-- "Could not find the table 'public.manifest_ttd'" walau tabelnya sudah ada.
notify pgrst, 'reload schema';
