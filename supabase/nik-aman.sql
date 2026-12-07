-- supabase/nik-aman.sql
-- ATURAN NIK PENUMPANG (permintaan pemilik, 5 Des 2026):
--   1. NIK TERSIMPAN UTUH di database  -> tabel public.pesanan_nik (16 digit).
--   2. Yang dicetak/ditampilkan WAJIB TERSAMAR -> fungsi public.mask_nik().
--   3. Hanya SUPERADMIN yang boleh membuka NIK utuh, dan setiap pembukaan
--      dicatat di audit_log (lewat API /api/superadmin/nik-asli).
--
-- Kenapa NIK utuh dipisah ke tabel sendiri (bukan menumpang di pesanan.nik):
--   tabel `pesanan` dibaca staf (agen/petugas/syahbandar) lewat RLS
--   `jadwal_izin()`. Kalau NIK utuh disimpan di sana, siapa pun yang punya
--   anon key + sesi staf bisa membaca NIK mentah langsung dari browser.
--   `pesanan.nik` tetap diisi versi TERSAMAR (untuk tampilan & cek-tiket
--   4 digit terakhir), sedangkan NIK utuh hanya bisa dibaca service role.
--
-- AMAN DIJALANKAN BERULANG (idempotent): semua langkah memakai
-- `if not exists` atau `create or replace`, dan satu-satunya yang di-drop
-- hanyalah fungsi `publik_manifest_jadwal` (tipe kembaliannya berubah, jadi
-- Postgres mewajibkan drop). Data pesanan tidak disentuh sama sekali.
-- Jalankan di SEMUA project (REAL & DEMO) — kode aplikasi sudah memanggil
-- RPC di sini, jadi database yang belum menjalankannya akan menampilkan
-- kolom NIK kosong ("-") tanpa error.

begin;

-- ============================================================
-- 1. Tabel NIK utuh (tertutup total)
-- ============================================================
create table if not exists public.pesanan_nik (
  pesanan_id uuid primary key references public.pesanan(id) on delete cascade,
  nik text not null,
  dibuat_pada timestamptz not null default now(),
  constraint pesanan_nik_16_digit check (nik ~ '^[0-9]{16}$')
);

comment on table public.pesanan_nik is
  'NIK 16 digit UTUH. RLS aktif TANPA policy: anon & authenticated tidak bisa membaca/menulis. Hanya service role (server). Tampilan memakai public.mask_nik().';

alter table public.pesanan_nik enable row level security;
revoke all on table public.pesanan_nik from anon, authenticated;

-- ============================================================
-- 2. Fungsi penyamar NIK
--    layar  : 1234XXXX5678XXXX  (4 digit awal & 4 digit tengah -> semua tampilan)
--    cetak  : 1234XXXX5678XXXX  (manifest Syahbandar: format yang sama)
--    publik : XXXXXXXXXXXX5678  (hanya 4 terakhir, untuk e-tiket pembeli)
--    CATATAN: format 4-4-4-4 ini permintaan pemilik (8 Des 2026), menggantikan
--    format lama 1234XXXXXXXX5678. Data tersimpan lama tetap dibaca apa adanya.
-- ============================================================
create or replace function public.mask_nik(p_nik text, p_mode text default 'layar')
returns text
language plpgsql
immutable
as $$
declare
  v text := coalesce(p_nik, '');
  d text;
  m text := lower(coalesce(p_mode, 'layar'));
begin
  if v = '' then
    return null;
  end if;

  d := regexp_replace(v, '\D', '', 'g');

  -- Sudah tersamar sebelumnya (mengandung * atau X): JANGAN menambah informasi.
  if v ~ '[*Xx]' then
    -- Format sekarang (1234XXXX5678XXXX): boleh dipakai apa adanya.
    if v ~ '^[0-9]{4}[*Xx]{4}[0-9]{4}[*Xx]{4}$' then
      if m = 'publik' then
        return repeat('X', 12) || right(d, 4);
      end if;
      return v;
    end if;
    -- Format lama layar (1234XXXXXXXX5678): dibiarkan apa adanya supaya data
    -- tersimpan lama tidak berubah saat ditampilkan.
    if v ~ '^[0-9]{4}[*Xx]{8}[0-9]{4}$' then
      if m = 'publik' then
        return repeat('X', 12) || right(d, 4);
      end if;
      return v;
    end if;
    -- Data lama ****************1234: hanya 4 digit terakhir yang diketahui.
    return repeat('X', greatest(16 - length(d), 0)) || right(d, 4);
  end if;

  if length(d) = 16 then
    if m = 'cetak' then
      return substr(d, 1, 4) || 'XXXX' || substr(d, 9, 4) || 'XXXX';
    elsif m = 'publik' then
      return repeat('X', 12) || right(d, 4);
    else
      -- layar: 1234XXXX5678XXXX (sama dengan cetak sejak 8 Des 2026)
      return substr(d, 1, 4) || 'XXXX' || substr(d, 9, 4) || 'XXXX';
    end if;
  end if;

  -- Bukan 16 digit: anggap hanya 4 digit terakhir yang layak tampil.
  return repeat('X', greatest(16 - length(d), 0)) || right(d, 4);
end;
$$;

comment on function public.mask_nik(text, text) is
  'Menyamarkan NIK: layar & cetak 1234XXXX5678XXXX, publik XXXXXXXXXXXX5678. Nilai yang sudah tersamar (termasuk format lama 1234XXXXXXXX5678) tidak ditambah informasinya.';

-- ============================================================
-- 3. Satu-satunya jalan menulis NIK utuh
--    Dipanggil klien (anon/authenticated) SETELAH baris pesanan dibuat.
--    - hanya menyimpan bila pesanan benar-benar ada,
--    - hanya sekali (on conflict do nothing) -> NIK tidak bisa ditimpa orang lain,
--    - NIK bukan 16 digit / id bukan uuid: dilewati diam-diam.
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
  v_nik text;
  jumlah integer := 0;
begin
  if p_daftar is null or jsonb_typeof(p_daftar) <> 'array' then
    raise exception 'Daftar NIK tidak valid';
  end if;

  for item in select * from jsonb_array_elements(p_daftar) loop
    if coalesce(item->>'id', '') !~ '^[0-9a-fA-F-]{36}$' then
      continue;
    end if;

    v_id := (item->>'id')::uuid;
    v_nik := regexp_replace(coalesce(item->>'nik', ''), '\D', '', 'g');

    if length(v_nik) <> 16 then
      continue;
    end if;

    insert into public.pesanan_nik (pesanan_id, nik)
    select v_id, v_nik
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
  'Menyimpan NIK utuh untuk baris pesanan yang sudah dibuat. Hanya sekali per pesanan; nilai yang sudah ada tidak bisa ditimpa.';

revoke all on function public.simpan_nik_penumpang(jsonb) from public;
grant execute on function public.simpan_nik_penumpang(jsonb) to anon, authenticated, service_role;

-- ============================================================
-- 4. Manifest: kirim NIK TERSAMAR (layar + cetak)
-- Fungsi lama WAJIB dibuang dulu karena tipe kembaliannya berubah (tambah
-- `nik` & `nik_cetak`) dan Postgres tidak bisa `create or replace` fungsi
-- yang kolom hasilnya berbeda. Dibuang lewat DO blok — bukan satu
-- `drop function public.publik_manifest_jadwal(uuid[], integer, integer)` —
-- supaya tetap aman di server yang tanda tangannya sedikit berbeda (mis.
-- parameter tambahan): `create function` bisa bentrok kalau ada overload
-- lain yang tertinggal. Yang disentuh hanya fungsi bernama itu.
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
  nik_cetak text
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
      when n.nik is not null then public.mask_nik(n.nik, 'layar')
      else public.mask_nik(p.nik, 'layar')
    end as nik,
    case
      when n.nik is not null then public.mask_nik(n.nik, 'cetak')
      else public.mask_nik(p.nik, 'cetak')
    end as nik_cetak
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
-- PENTING: manifest tetap privat (lihat supabase/manifest-privat.sql) — `anon`
-- TIDAK boleh memanggilnya, hanya akun login (authenticated) & server.
revoke all on function public.publik_manifest_jadwal(uuid[], integer, integer) from anon;
grant execute on function public.publik_manifest_jadwal(uuid[], integer, integer) to authenticated, service_role;

commit;

-- Supabase/PostgREST menyimpan daftar kolom hasil fungsi di cache-nya.
-- Tanpa ini, aplikasi bisa tetap melihat versi LAMA (tanpa `nik`/`nik_cetak`)
-- sampai project di-reload — gejalanya: API jalan tapi kolom NIK kosong.
notify pgrst, 'reload schema';
