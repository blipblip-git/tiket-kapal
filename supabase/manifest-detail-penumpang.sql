-- =====================================================================
-- MANIFEST DETAIL PENUMPANG + JENIS KELAMIN + NOMOR VOY + PELABUHAN
--
-- PERINGATAN: bagian publik_tiket_hp di file ini versi LAMA (batas bayar
-- 10 menit, tanpa kolom waktu_expired). JANGAN dijalankan ulang --
-- yang berlaku sekarang: supabase/cek-tiket-15menit.sql.
--
-- Jalankan di Supabase SQL Editor SETELAH:
--   1. security-tahap3-publik.sql
--   2. publik-etiket-balita.sql
--   3. manifest-publik.sql + manifest-privat.sql
--
-- Isi:
--   1. Kolom baru:
--      - pesanan.jenis_kelamin  ('L' / 'P', NULL untuk data lama & balita)
--      - kapal.nomor_voy        (nomor voyage kapal, diisi di Manajemen Kapal)
--      - jadwal.pelabuhan_asal / pelabuhan_tujuan
--      - template_jadwal.pelabuhan_asal / pelabuhan_tujuan
--   2. Backfill pelabuhan dari rute untuk data lama (rute tetap dipakai
--      sebagai cadangan bila pelabuhan belum diisi).
--   3. RPC manifest: tambah kode_tiket, nomor_hp, jenis_kelamin, induk_id
--      (dipakai halaman Syahbandar & Manifest Admin).
--   4. RPC e-tiket publik: tambah jenis_kelamin + nik (4 digit terakhir)
--      untuk /etiket, dan p_nik4 untuk verifikasi /cek-tiket.
--
-- Aman dijalankan berulang (idempotent).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kolom baru
-- ---------------------------------------------------------------------
alter table public.pesanan add column if not exists jenis_kelamin text;
alter table public.kapal add column if not exists nomor_voy text;
alter table public.jadwal add column if not exists pelabuhan_asal text;
alter table public.jadwal add column if not exists pelabuhan_tujuan text;
alter table public.template_jadwal add column if not exists pelabuhan_asal text;
alter table public.template_jadwal add column if not exists pelabuhan_tujuan text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'pesanan_jenis_kelamin_check'
  ) then
    alter table public.pesanan
      add constraint pesanan_jenis_kelamin_check
      check (jenis_kelamin is null or jenis_kelamin in ('L', 'P'));
  end if;
end $$;

comment on column public.pesanan.jenis_kelamin is
  'L = laki-laki, P = perempuan. NULL untuk balita dan data lama.';
comment on column public.kapal.nomor_voy is
  'Nomor voyage kapal, dicetak di manifest.';
comment on column public.jadwal.pelabuhan_asal is
  'Nama pelabuhan asal (boleh beda dengan nama daerah rute).';
comment on column public.jadwal.pelabuhan_tujuan is
  'Nama pelabuhan tujuan.';

-- ---------------------------------------------------------------------
-- 2. Backfill pelabuhan dari rute (data lama & template lama)
-- ---------------------------------------------------------------------
update public.jadwal
   set pelabuhan_asal = rute_asal
 where pelabuhan_asal is null and rute_asal is not null;

update public.jadwal
   set pelabuhan_tujuan = rute_tujuan
 where pelabuhan_tujuan is null and rute_tujuan is not null;

update public.template_jadwal
   set pelabuhan_asal = rute_asal
 where pelabuhan_asal is null and rute_asal is not null;

update public.template_jadwal
   set pelabuhan_tujuan = rute_tujuan
 where pelabuhan_tujuan is null and rute_tujuan is not null;

-- ---------------------------------------------------------------------
-- 3. RPC manifest (Syahbandar + Manifest Admin)
--    Tetap hanya untuk akun login (authenticated); anon dicabut.
-- ---------------------------------------------------------------------
drop function if exists public.publik_manifest_jadwal(uuid[], int, int);

create or replace function public.publik_manifest_jadwal(
  p_jadwal_ids uuid[],
  p_limit int default 1000,
  p_offset int default 0
)
returns table (
  id uuid,
  nama_penumpang text,
  jenis_kelamin text,
  kode_tiket text,
  nomor_hp text,
  status_boarding text,
  waktu_boarding timestamptz,
  is_balita boolean,
  induk_id uuid,
  grup_transaksi_id uuid,
  jadwal_id uuid,
  nomor_kursi text
)
language sql stable security definer set search_path = public as $$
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
    k.nomor_kursi
  from public.pesanan p
  left join public.kursi k on k.id = p.kursi_id
  where p.jadwal_id = any(coalesce(p_jadwal_ids, array[]::uuid[]))
    and p.status = 'paid'
  order by p.id
  limit greatest(coalesce(p_limit, 1000), 1)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke all on function public.publik_manifest_jadwal(uuid[], int, int) from public;
revoke all on function public.publik_manifest_jadwal(uuid[], int, int) from anon;
grant execute on function public.publik_manifest_jadwal(uuid[], int, int) to authenticated;

-- ---------------------------------------------------------------------
-- 4. RPC e-tiket publik
-- ---------------------------------------------------------------------
drop function if exists public.publik_pesanan_ids(uuid[]);

create or replace function public.publik_pesanan_ids(p_ids uuid[])
returns table (
  id uuid,
  nama_penumpang text,
  jenis_kelamin text,
  kode_tiket text,
  status text,
  jadwal_id uuid,
  kursi_id uuid,
  is_balita boolean,
  induk_id uuid,
  grup_transaksi_id uuid,
  kanal text
)
language sql stable security definer set search_path = public as $$
  select
    p.id, p.nama_penumpang, p.jenis_kelamin, p.kode_tiket, p.status,
    p.jadwal_id, p.kursi_id, p.is_balita,
    p.induk_id, p.grup_transaksi_id, p.kanal
  from public.pesanan p
  where (
      p.id = any(coalesce(p_ids, array[]::uuid[]))
      or p.induk_id = any(coalesce(p_ids, array[]::uuid[]))
      -- Data lama yang induk_id-nya kosong: ikutkan balita dalam grup yang sama.
      or (
        p.is_balita
        and p.grup_transaksi_id is not null
        and p.grup_transaksi_id in (
          select p2.grup_transaksi_id
          from public.pesanan p2
          where p2.id = any(coalesce(p_ids, array[]::uuid[]))
            and p2.grup_transaksi_id is not null
        )
      )
    )
    and (p.status = 'paid' or p.waktu_pesan > now() - interval '15 minutes')
  order by coalesce(p.induk_id, p.id), p.is_balita
  limit 50
$$;

-- ---------------------------------------------------------------------
-- RPC /cek-tiket: HP + 4 digit terakhir NIK.
-- NIK dibaca dari public.pesanan_nik (NIK di pesanan sudah tersamar) dan
-- SELURUH tiket satu grup dikembalikan. `is_anak` dibaca lewat to_jsonb
-- supaya file ini aman dijalankan sebelum/ sesudah kategori-penumpang.sql.
-- Detail: supabase/cek-tiket-nik-grup.sql.
-- ---------------------------------------------------------------------
drop function if exists public.publik_tiket_hp(text, text);
drop function if exists public.publik_tiket_hp(text);

create or replace function public.publik_tiket_hp(p_hp text, p_nik4 text default null)
returns table (
  id uuid,
  nama_penumpang text,
  jenis_kelamin text,
  nik text,
  kode_tiket text,
  status text,
  waktu_pesan timestamptz,
  grup_transaksi_id uuid,
  jadwal_id uuid,
  is_balita boolean,
  is_anak boolean,
  induk_id uuid,
  rute_asal text,
  rute_tujuan text,
  tanggal text,
  jam_berangkat text
)
language sql stable security definer set search_path = public as $$
  with angka as (
    select
      regexp_replace(coalesce(p_hp, ''), '\D', '', 'g') as d,
      regexp_replace(coalesce(p_nik4, ''), '\D', '', 'g') as n
  ),
  parameter as (
    select
      hp_mentah,
      hp_kanonik,
      case when hp_kanonik <> '' then '62' || substr(hp_kanonik, 2) else '' end as hp_62,
      case when hp_kanonik <> '' then substr(hp_kanonik, 2) else '' end as hp_8,
      nik4
    from (
      select
        d as hp_mentah,
        case
          when d = '' then ''
          when left(d, 2) = '62' then '0' || substr(d, 3)
          when left(d, 1) = '8' then '0' || d
          else d
        end as hp_kanonik,
        case when length(n) >= 4 then right(n, 4) else '' end as nik4
      from angka
    ) y
  ),
  grup_hp as (
    select distinct coalesce(p.grup_transaksi_id, p.id) as kunci_grup
    from public.pesanan p
    cross join parameter q
    where q.hp_mentah <> ''
      and (
        p.nomor_hp in (q.hp_kanonik, q.hp_62, q.hp_8)
        or regexp_replace(coalesce(p.nomor_hp, ''), '\D', '', 'g')
           in (q.hp_kanonik, q.hp_62, q.hp_8)
      )
      and (
        p.status = 'paid'
        or (p.status = 'pending' and p.waktu_pesan > now() - interval '10 minutes')
      )
  ),
  kandidat as (
    select
      p.id, p.nama_penumpang, p.jenis_kelamin, p.nik, p.kode_tiket, p.status,
      p.waktu_pesan, p.grup_transaksi_id, p.jadwal_id, p.is_balita,
      coalesce((to_jsonb(p) ->> 'is_anak')::boolean, false) as is_anak,
      p.induk_id, coalesce(p.grup_transaksi_id, p.id) as kunci_grup
    from public.pesanan p
    join grup_hp g on g.kunci_grup = coalesce(p.grup_transaksi_id, p.id)
    where p.status = 'paid'
      or (p.status = 'pending' and p.waktu_pesan > now() - interval '10 minutes')
  ),
  terverifikasi as (
    select k.*
    from kandidat k
    cross join parameter q
    where q.nik4 <> ''
      and exists (
        select 1
        from kandidat d
        where d.kunci_grup = k.kunci_grup
          -- is_balita boleh NULL pada baris lama (kolomnya nullable),
          -- jadi NULL harus dibaca sebagai "bukan bayi", bukan "tidak cocok".
          and coalesce(d.is_balita, false) = false
          and coalesce(d.is_anak, false) = false
          and (
            exists (
              select 1 from public.pesanan_nik n
              where n.pesanan_id = d.id and right(n.nik, 4) = q.nik4
            )
            or (
              right(coalesce(d.nik, ''), 4) ~ '^[0-9]{4}$'
              and right(d.nik, 4) = q.nik4
            )
          )
      )
  )
  select
    t.id, t.nama_penumpang, t.jenis_kelamin, t.nik, t.kode_tiket, t.status,
    t.waktu_pesan, t.grup_transaksi_id, t.jadwal_id, t.is_balita, t.is_anak,
    t.induk_id, j.rute_asal::text, j.rute_tujuan::text, j.tanggal::text,
    j.jam_berangkat::text
  from terverifikasi t
  left join public.jadwal j on j.id = t.jadwal_id
  order by t.is_anak, coalesce(t.induk_id, t.id), t.is_balita, t.waktu_pesan
  limit 50
$$;

revoke all on function public.publik_pesanan_ids(uuid[]) from public;
revoke all on function public.publik_tiket_hp(text, text) from public;
grant execute on function public.publik_pesanan_ids(uuid[]) to anon, authenticated;
grant execute on function public.publik_tiket_hp(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
