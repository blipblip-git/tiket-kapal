-- supabase/identitas-paspor.sql
-- IDENTITAS PENUMPANG: NIK (KTP 16 digit) atau NOMOR PASPOR (6–9 huruf+angka).
-- Permintaan pemilik, 29 Des 2026 — penumpang warga negara asing tidak punya
-- NIK, jadi identitasnya memakai nomor paspor.
--
-- ATURAN:
--   1. Isian tetap SATU kolom dengan pilihan jenis: 'ktp' (bawaan) / 'paspor'.
--   2. NIK KTP TETAP 16 digit angka — tidak dilonggarkan sama sekali.
--   3. Nomor paspor: 6–9 karakter A–Z dan 0–9 (huruf besar), tanpa spasi.
--      (ICAO Doc 9303: nomor dokumen maksimal 9 karakter alfanumerik.)
--   4. `pesanan.nik` tetap berisi versi TERSAMAR:
--        KTP    -> 1234XXXX5678XXXX
--        Paspor -> A1****67  (2 karakter awal + bintang + 2 karakter akhir)
--      Versi UTUH tetap hanya di tabel tertutup public.pesanan_nik.
--   5. Hanya Superadmin yang boleh membuka versi utuh (audit_log), sama seperti
--      aturan NIK sebelumnya (supabase/nik-aman.sql).
--
-- URUTAN PEMASANGAN: jalankan `supabase/nik-aman.sql` DULU, baru berkas ini.
-- Berkas ini AMAN DIJALANKAN BERULANG (idempotent): semua langkah memakai
-- `if not exists` / `create or replace` / `drop ... if exists`.
-- Jalankan di SEMUA project (REAL & DEMO).

begin;

-- ============================================================
-- 1. Jenis identitas per baris pesanan
--    Nullable dengan bawaan 'ktp' supaya kode lama / database yang belum
--    menjalankan berkas ini tetap bisa INSERT tanpa menyebut kolomnya.
-- ============================================================
alter table public.pesanan
  add column if not exists jenis_identitas text default 'ktp';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'pesanan_jenis_identitas_check'
      and conrelid = 'public.pesanan'::regclass
  ) then
    alter table public.pesanan
      add constraint pesanan_jenis_identitas_check
      check (jenis_identitas is null or jenis_identitas in ('ktp', 'paspor'));
  end if;
end $$;

comment on column public.pesanan.jenis_identitas is
  'ktp (bawaan) atau paspor. Kolom `nik` tetap berisi versi TERSAMAR.';

-- ============================================================
-- 2. Tabel identitas utuh: kolom jenis + constraint sesuai jenis
--    Constraint lama `pesanan_nik_16_digit` dibuang; aturan 16 digit TETAP
--    berlaku untuk KTP, paspor punya aturannya sendiri.
-- ============================================================
alter table public.pesanan_nik
  add column if not exists jenis text default 'ktp';

do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.pesanan_nik'::regclass
      and contype = 'c'
      and conname <> 'pesanan_nik_identitas_check'
  loop
    execute format('alter table public.pesanan_nik drop constraint %I', c.conname);
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conname = 'pesanan_nik_identitas_check'
      and conrelid = 'public.pesanan_nik'::regclass
  ) then
    alter table public.pesanan_nik
      add constraint pesanan_nik_identitas_check check (
        ((jenis is null or jenis = 'ktp') and nik ~ '^[0-9]{16}$')
        or (jenis = 'paspor' and nik ~ '^[A-Z0-9]{6,9}$')
      );
  end if;
end $$;

comment on column public.pesanan_nik.jenis is
  'ktp = NIK 16 digit angka; paspor = nomor paspor 6–9 karakter A–Z0–9 (huruf besar).';
comment on table public.pesanan_nik is
  'NIK 16 digit / nomor paspor UTUH. RLS aktif TANPA policy: anon & authenticated tidak bisa membaca/menulis. Hanya service role (server). Tampilan memakai public.mask_identitas().';

-- ============================================================
-- 3. Penyamar identitas (NIK & paspor)
--    mask_nik() TIDAK diubah supaya pemanggil lama tetap jalan.
-- ============================================================
create or replace function public.mask_identitas(
  p_nilai text,
  p_jenis text default 'ktp',
  p_mode text default 'layar'
)
returns text
language plpgsql
immutable
as $$
declare
  v text := upper(btrim(coalesce(p_nilai, '')));
  j text := lower(coalesce(nullif(btrim(coalesce(p_jenis, '')), ''), 'ktp'));
  d text;
begin
  if v = '' then
    return null;
  end if;

  -- NIK: aturan lama dipakai apa adanya.
  if j <> 'paspor' then
    return public.mask_nik(p_nilai, p_mode);
  end if;

  -- Sudah tersamar (A1****67): jangan ditambah informasinya.
  if v ~ '^[A-Z0-9]{2}\*+[A-Z0-9]{2}$' then
    return v;
  end if;

  d := regexp_replace(v, '[^A-Z0-9]', '', 'g');
  if d = '' then
    return null;
  end if;
  if length(d) < 5 then
    return left(d, 1) || repeat('*', greatest(length(d) - 1, 0));
  end if;

  -- 2 karakter awal + bintang + 2 karakter akhir: A1234567 -> A1****67
  return left(d, 2) || repeat('*', length(d) - 4) || right(d, 2);
end;
$$;

comment on function public.mask_identitas(text, text, text) is
  'Menyamarkan identitas: KTP -> 1234XXXX5678XXXX (mask_nik), paspor -> A1****67. Nilai yang sudah tersamar dikembalikan apa adanya.';

-- ============================================================
-- 4. Satu-satunya jalan menulis identitas utuh (NIK / paspor)
--    - item: { "id": "<uuid pesanan>", "nik": "<nilai>", "jenis": "ktp|paspor" }
--    - `jenis` boleh kosong -> dianggap 'ktp' (kompatibel dengan kode lama).
--    - nilai yang tidak sah dilewati diam-diam (sama seperti sebelumnya).
-- ============================================================
create or replace function public.simpan_nik_penumpang(p_daftar jsonb)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  item jsonb;
  v_id uuid;
  v_jenis text;
  v_nik text;
  jumlah integer := 0;
begin
  if p_daftar is null or jsonb_typeof(p_daftar) <> 'array' then
    raise exception 'Daftar identitas tidak valid';
  end if;

  for item in select * from jsonb_array_elements(p_daftar) loop
    if coalesce(item->>'id', '') !~ '^[0-9a-fA-F-]{36}$' then
      continue;
    end if;

    v_id := (item->>'id')::uuid;
    v_jenis := lower(coalesce(nullif(btrim(coalesce(item->>'jenis', '')), ''), 'ktp'));

    if v_jenis = 'paspor' then
      v_nik := upper(regexp_replace(coalesce(item->>'nik', ''), '[^A-Za-z0-9]', '', 'g'));
      if v_nik !~ '^[A-Z0-9]{6,9}$' then
        continue;
      end if;
    else
      v_jenis := 'ktp';
      v_nik := regexp_replace(coalesce(item->>'nik', ''), '\D', '', 'g');
      if length(v_nik) <> 16 then
        continue;
      end if;
    end if;

    insert into public.pesanan_nik (pesanan_id, nik, jenis)
    select v_id, v_nik, v_jenis
    where exists (select 1 from public.pesanan p where p.id = v_id)
    on conflict (pesanan_id) do nothing;

    if found then
      jumlah := jumlah + 1;
    end if;
  end loop;

  return jumlah;
end;
$$;

comment on function public.simpan_nik_penumpang(jsonb) is
  'Menyimpan NIK 16 digit / nomor paspor UTUH untuk baris pesanan yang sudah dibuat. Hanya sekali per pesanan; nilai yang sudah ada tidak bisa ditimpa.';

revoke all on function public.simpan_nik_penumpang(jsonb) from public;
grant execute on function public.simpan_nik_penumpang(jsonb) to anon, authenticated, service_role;

-- ============================================================
-- 5. Manifest: tambah kolom `jenis_identitas` + samaran sesuai jenis
--    Tipe kembalian berubah (tambah 1 kolom), jadi fungsi WAJIB dibuang dulu
--    lalu dibuat ulang — lihat penjelasan di supabase/nik-aman.sql.
-- ============================================================
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'publik_manifest_jadwal'
  loop
    execute format('drop function if exists %s', f.sig);
  end loop;
end $$;

create function public.publik_manifest_jadwal(
  p_jadwal_ids uuid[],
  p_limit integer default 1000,
  p_offset integer default 0
)
returns table (
  id uuid,
  nama_penumpang text,
  jenis_kelamin text,
  kode_tiket text,
  nomor_hp text,
  status_boarding text,
  waktu_boarding timestamp with time zone,
  is_balita boolean,
  induk_id uuid,
  grup_transaksi_id uuid,
  jadwal_id uuid,
  nomor_kursi text,
  nik text,
  nik_cetak text,
  jenis_identitas text
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select
    p.id,
    p.nama_penumpang,
    p.jenis_kelamin,
    p.kode_tiket,
    p.nomor_hp,
    p.status_boarding,
    p.waktu_boarding,
    p.is_balita,
    p.induk_id,
    p.grup_transaksi_id,
    p.jadwal_id,
    k.nomor_kursi,
    case
      when n.nik is not null then public.mask_identitas(n.nik, coalesce(nullif(n.jenis, ''), p.jenis_identitas), 'layar')
      else public.mask_identitas(p.nik, p.jenis_identitas, 'layar')
    end as nik,
    case
      when n.nik is not null then public.mask_identitas(n.nik, coalesce(nullif(n.jenis, ''), p.jenis_identitas), 'cetak')
      else public.mask_identitas(p.nik, p.jenis_identitas, 'cetak')
    end as nik_cetak,
    case
      when coalesce(nullif(n.jenis, ''), p.jenis_identitas) = 'paspor' then 'paspor'
      else 'ktp'
    end as jenis_identitas
  from public.pesanan p
  left join public.kursi k on k.id = p.kursi_id
  left join public.pesanan_nik n on n.pesanan_id = p.id
  where p.jadwal_id = any(coalesce(p_jadwal_ids, array[]::uuid[]))
    and p.status = 'paid'
  order by p.id
  limit greatest(coalesce(p_limit, 1000), 1)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke all on function public.publik_manifest_jadwal(uuid[], integer, integer) from public;
-- Manifest tetap privat (supabase/manifest-privat.sql): anon TIDAK boleh memanggil.
revoke all on function public.publik_manifest_jadwal(uuid[], integer, integer) from anon;
grant execute on function public.publik_manifest_jadwal(uuid[], integer, integer) to authenticated, service_role;

commit;

-- Supabase/PostgREST menyimpan daftar kolom hasil fungsi di cache-nya.
notify pgrst, 'reload schema';
