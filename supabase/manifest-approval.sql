-- supabase/manifest-approval.sql
-- APPROVAL MANIFEST: arsip PDF manifest yang sudah ditandatangani petugas
-- Syahbandar. Sekali tersimpan, arsip TIDAK bisa diubah/dihapus dan tanda
-- tangan manifest tersebut TERKUNCI (trigger di bawah).
--
-- Isi:
--   1. Tabel  public.manifest_approval      (metadata + lokasi berkas)
--   2. Hak akses: staf boleh BACA + TAMBAH, tidak boleh ubah/hapus
--   3. Trigger pengunci tanda tangan di public.manifest_ttd
--   4. Bucket Storage privat "manifest-pdf" + policy baca/unggah staf
--
-- Aman dijalankan ulang (idempotent).

-- 1. TABEL ARSIP -------------------------------------------------------------
create table if not exists public.manifest_approval (
  id uuid primary key default gen_random_uuid(),
  jadwal_id uuid not null,
  tanggal date not null,
  jam text not null,
  nama_kapal text,
  nomor_voy text,
  pelabuhan_asal text,
  pelabuhan_tujuan text,
  rute_asal text,
  rute_tujuan text,
  daerah text,
  operator_id uuid,
  jumlah_penumpang integer not null default 0,
  nama_file text not null,
  storage_path text not null,
  ukuran integer,
  profil_id uuid,
  nama_petugas text,
  jabatan text,
  dibuat_oleh uuid,
  dibuat timestamptz not null default now()
);

create unique index if not exists manifest_approval_jadwal_tanggal_key
  on public.manifest_approval (jadwal_id, tanggal);
create index if not exists manifest_approval_operator_idx
  on public.manifest_approval (operator_id);
create index if not exists manifest_approval_daerah_idx
  on public.manifest_approval (daerah);
create index if not exists manifest_approval_profil_idx
  on public.manifest_approval (profil_id);

comment on table public.manifest_approval is
  'Arsip PDF manifest (Approval Manifest). Satu baris = satu berkas PDF per jadwal+tanggal. Tidak bisa diubah/dihapus staf.';

-- 2. HAK AKSES ---------------------------------------------------------------
alter table public.manifest_approval enable row level security;

grant select, insert on public.manifest_approval to authenticated;
revoke all on public.manifest_approval from anon;
-- Arsip bersifat PERMANEN: staf tidak boleh UPDATE / DELETE.
revoke update, delete, truncate on public.manifest_approval from authenticated, anon;

drop policy if exists manifest_approval_baca on public.manifest_approval;
create policy manifest_approval_baca on public.manifest_approval
  for select to authenticated using (true);

drop policy if exists manifest_approval_tambah on public.manifest_approval;
create policy manifest_approval_tambah on public.manifest_approval
  for insert to authenticated with check (true);

-- 3. TANDA TANGAN TERKUNCI SETELAH TERSIMPAN --------------------------------
-- "Tanda tangan tidak boleh diganti/ditimpa kalau sudah tersimpan."
create or replace function public.kunci_ttd_manifest()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.manifest_approval a
    where a.jadwal_id = old.jadwal_id
      and a.tanggal = old.tanggal
  ) then
    raise exception 'Tanda tangan terkunci: manifest ini sudah tersimpan di arsip Approval Manifest.';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_kunci_ttd_manifest on public.manifest_ttd;
create trigger trg_kunci_ttd_manifest
  before update or delete on public.manifest_ttd
  for each row execute function public.kunci_ttd_manifest();

-- 4. BUCKET STORAGE PRIVAT ---------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('manifest-pdf', 'manifest-pdf', false, 10485760, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = 10485760,
      allowed_mime_types = array['application/pdf'];

drop policy if exists manifest_pdf_baca on storage.objects;
create policy manifest_pdf_baca on storage.objects
  for select to authenticated
  using (bucket_id = 'manifest-pdf');

drop policy if exists manifest_pdf_unggah on storage.objects;
create policy manifest_pdf_unggah on storage.objects
  for insert to authenticated
  with check (bucket_id = 'manifest-pdf');
