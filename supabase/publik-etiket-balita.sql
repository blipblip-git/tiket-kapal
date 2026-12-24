-- =====================================================================
-- E-TIKET PUBLIK + BALITA
--
-- PERINGATAN: bagian publik_tiket_hp di file ini versi LAMA (batas bayar
-- 10 menit, tanpa kolom waktu_expired). JANGAN dijalankan ulang --
-- yang berlaku sekarang: supabase/cek-tiket-15menit.sql.
--
-- Tujuan:
--   1. /etiket (pembeli online) dan /cek-tiket bisa tahu mana baris balita
--      dan siapa induknya, supaya boarding pass balita menempel ke tiket
--      orang tuanya (tidak tercetak sebagai tiket terpisah).
--   2. RPC publik_pesanan_ids ikut mengembalikan baris balita yang
--      induk_id-nya ada di daftar ID yang diminta.
--
-- Aman dijalankan berulang. Jalankan di Supabase SQL Editor SETELAH
-- security-tahap3-publik.sql.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. RPC untuk /pembayaran & /etiket (berdasarkan ID yang diketahui)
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
-- 2. RPC untuk /cek-tiket (nomor HP + 4 digit terakhir NIK)
--
--    NIK di public.pesanan sudah TERSAMAR, jadi 4 digit terakhir dibaca
--    dari tabel tertutup public.pesanan_nik. Setelah HP + NIK orang tua
--    cocok, SELURUH tiket aktif satu grup ikut dikembalikan (bayi & anak).
--    `is_anak` dibaca lewat to_jsonb supaya file ini tetap bisa dijalankan
--    sebelum kolomnya dibuat oleh kategori-penumpang.sql.
--    Penjelasan lengkap: supabase/cek-tiket-nik-grup.sql.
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
