-- =====================================================================
-- ROLE "ASISTEN" (HANYA BACA) — TIKET KAPAL
-- Diminta pemilik (4 Des 2026): satu kartu baru "Asisten Admin" di dashboard
-- Admin Utama. Akun asisten bisa MELIHAT seluruh isi dashboard penyewanya,
-- tetapi TIDAK BOLEH menjalankan perintah apa pun (tidak bisa menambah,
-- mengubah, menghapus, mengirim, menyimpan, atau mengekspor data).
--
-- Kenapa sampai ke database:
--   Menyembunyikan tombol di layar saja tidak cukup. Kalau akun asisten masih
--   memegang token Supabase Auth, siapa pun bisa memanggil API Supabase
--   langsung. Karena itu tulis-data ditutup di level RLS.
--
-- Isi file:
--   1. Izinkan role 'asisten' pada CHECK constraint profiles.role.
--   2. Fungsi my_role() dan hanya_lihat() untuk membaca role akun yang login.
--   3. Policy RESTRICTIVE pada SEMUA tabel yang punya policy tulis untuk staf:
--      akun asisten selalu ditolak untuk INSERT / UPDATE / DELETE, tetapi
--      SELECT (baca) tetap jalan seperti staf lain di penyewanya.
--
-- Aman dijalankan berulang (idempotent). Jalankan di Supabase SQL Editor.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Role baru
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_role_check;

alter table public.profiles
  add constraint profiles_role_check
  check (role in (
    'admin_utama',
    'superadmin',
    'agen',
    'terminal_keberangkatan',
    'petugas_loket',
    'petugas_mobile',
    'kolektor',
    'syahbandar',
    'asisten'
  ));

-- ---------------------------------------------------------------------
-- 2. Fungsi bantu
-- ---------------------------------------------------------------------
-- Role akun yang sedang login (huruf kecil, tanpa spasi pinggir).
-- NULL = tidak ada profil aktif untuk token ini (mis. anon).
create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select lower(btrim(coalesce(p.role, '')))
  from public.profiles p
  where (p.auth_user_id = auth.uid() or p.id = auth.uid())
    and coalesce(p.aktif, true)
  limit 1
$function$;

-- TRUE = akun ini hanya boleh membaca.
create or replace function public.hanya_lihat()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(public.my_role() = 'asisten', false)
$function$;

grant execute on function public.my_role() to authenticated, anon;
grant execute on function public.hanya_lihat() to authenticated, anon;

-- ---------------------------------------------------------------------
-- 3. Tutup semua jalur tulis untuk asisten
-- ---------------------------------------------------------------------
-- Policy RESTRICTIVE digabung dengan AND terhadap policy biasa (permissive).
-- Jadi staf lain tidak berubah sama sekali; hanya akun asisten yang ditolak.
-- Daftar tabel dibaca otomatis dari katalog, supaya tabel baru yang punya
-- policy tulis staf ikut terlindungi saat file ini dijalankan ulang.
do $$
declare
  t record;
begin
  for t in
    select distinct c.relname as tabel
    from pg_policies p
    join pg_class c on c.relname = p.tablename
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where p.schemaname = 'public'
      and p.permissive = 'PERMISSIVE'
      and p.cmd in ('ALL', 'INSERT', 'UPDATE', 'DELETE')
  loop
    execute format(
      'drop policy if exists %I on public.%I',
      'asisten_hanya_baca_insert', t.tabel
    );
    execute format(
      'drop policy if exists %I on public.%I',
      'asisten_hanya_baca_update', t.tabel
    );
    execute format(
      'drop policy if exists %I on public.%I',
      'asisten_hanya_baca_delete', t.tabel
    );

    execute format(
      'create policy %I on public.%I as restrictive for insert to authenticated with check (not public.hanya_lihat())',
      'asisten_hanya_baca_insert', t.tabel
    );
    execute format(
      'create policy %I on public.%I as restrictive for update to authenticated using (not public.hanya_lihat()) with check (not public.hanya_lihat())',
      'asisten_hanya_baca_update', t.tabel
    );
    execute format(
      'create policy %I on public.%I as restrictive for delete to authenticated using (not public.hanya_lihat())',
      'asisten_hanya_baca_delete', t.tabel
    );
  end loop;
end $$;

-- Catatan: policy RESTRICTIVE di atas TIDAK menghalangi baca (SELECT), jadi
-- dashboard tetap bisa menampilkan angka penjualan penyewanya. Policy juga
-- tidak berlaku untuk service role, sehingga proses login/berkas server
-- (menulis sesi perangkat, audit login) tetap berjalan.
