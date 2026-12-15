-- supabase/pengaturan-platform-superadmin.sql
-- ---------------------------------------------------------------------
-- BARIS PLATFORM pengaturan_sistem (operator_id NULL) = jam kerja SYAHBANDAR.
-- Hanya Superadmin yang boleh menulis/menghapus baris itu.
--
-- Masalah: policy `tulis_sistem` versi lama memakai
--   using (is_superadmin() or operator_id = my_operator_id() or operator_id is null)
--   with check (is_superadmin() or operator_id = my_operator_id())
-- Bagian `operator_id is null` di USING membuat SEMUA akun yang login boleh
-- UPDATE / DELETE baris platform. WITH CHECK tidak menolong karena penyewa
-- cukup mengisi operator_id = id-nya sendiri saat UPDATE: USING lolos (baris
-- lama operator_id NULL), WITH CHECK lolos (baris baru miliknya) — baris
-- platform pun berpindah tangan dan jam kerja Syahbandar bisa diubah penyewa.
--
-- Perbaikan: `operator_id is null` dicabut dari USING. Baris penyewa tetap
-- boleh ditulis pemiliknya (operator_id = my_operator_id()); baris platform
-- hanya lolos lewat is_superadmin(). Semua penulisan dari halaman Superadmin
-- (REAL & DEMO) lewat service role di server, jadi tidak bergantung policy ini.
--
-- Aman dijalankan berulang. Jalankan di REAL dan DEMO.
-- ---------------------------------------------------------------------

alter table public.pengaturan_sistem enable row level security;

drop policy if exists tulis_sistem on public.pengaturan_sistem;
create policy tulis_sistem on public.pengaturan_sistem for all to authenticated
  using (public.is_superadmin() or operator_id = public.my_operator_id())
  with check (public.is_superadmin() or operator_id = public.my_operator_id());

-- Baca baris platform tetap boleh untuk semua staf (dipakai halaman /pengaturan
-- milik penyewa tidak perlu baris platform, tetapi policy baca lama dibiarkan).
notify pgrst, 'reload schema';
