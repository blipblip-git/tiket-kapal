-- =====================================================================
-- /cek-tiket: NIK 4 digit terakhir + SELURUH TIKET SATU GRUP
--
-- PERINGATAN: ini versi LAMA dari RPC publik_tiket_hp (batas bayar masih
-- 10 menit, hasil tanpa kolom waktu_expired). JANGAN dijalankan ulang --
-- yang berlaku sekarang: supabase/cek-tiket-15menit.sql (15 menit +
-- urutan "BELUM BAYAR paling atas").
--
-- MASALAH YANG DIPERBAIKI
--   Sejak NIK disamarkan untuk layar/cetak (supabase/nik-aman.sql, format
--   4-4-4-4 `2123XXXX2314XXXX`), fungsi publik_tiket_hp memeriksa
--   `right(p.nik, 4)`. Pada NIK tersamar, 4 karakter terakhir adalah
--   `XXXX` - Jadi HP + 4 digit NIK yang BENAR selalu menghasilkan
--   "Tidak ada tiket aktif".
--
--   NIK utuh 16 digit tidak ada lagi di public.pesanan; satu-satunya
--   sumber yang benar adalah tabel tertutup public.pesanan_nik
--   (RLS aktif, hanya service role / fungsi security definer).
--
--   Masalah kedua: tiket BAYI (< 3 th) dan ANAK (> 3 th) sengaja tidak
--   punya NIK sendiri, jadi pencocokan per baris hanya bisa menemukan
--   tiket orang tuanya. Sekarang, setelah HP + NIK orang tua cocok,
--   SELURUH tiket aktif dalam grup transaksi yang sama ikut dikembalikan
--   (dewasa + bayi + anak), sehingga pembeli tidak perlu mencari ulang.
--
-- AMAN dijalankan berulang. Jalankan di Supabase SQL Editor.
-- WAJIB dijalankan SETELAH `supabase/nik-aman.sql` (membaca tabel
-- public.pesanan_nik). Setelah file ini, `notify pgrst` sudah termasuk
-- di bagian akhir.
-- =====================================================================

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
      -- Bentuk lain nomor Indonesia: 0812... = 62812... = 812...
      case when hp_kanonik <> '' then '62' || substr(hp_kanonik, 2) else '' end as hp_62,
      case when hp_kanonik <> '' then substr(hp_kanonik, 2) else '' end as hp_8,
      nik4
    from (
      select
        d as hp_mentah,
        -- Samakan bentuk nomor HP: 0812..., 62812..., +62 812..., 812...
        -- semuanya menjadi 0812... supaya data lama & baru tetap ketemu.
        case
          when d = '' then ''
          when left(d, 2) = '62' then '0' || substr(d, 3)
          when left(d, 1) = '8' then '0' || d
          else d
        end as hp_kanonik,
        -- Hanya 4 digit terakhir yang dipakai; NIK utuh yang ditempel juga
        -- otomatis dipotong. Kurang dari 4 digit = tidak mungkin cocok.
        case when length(n) >= 4 then right(n, 4) else '' end as nik4
      from angka
    ) y
  ),

  -- 1) Temukan grup transaksi dari nomor HP. Nomor HP dipakai bersama oleh
  --    semua penumpang dalam satu pemesanan, jadi grup ini yang menjadi
  --    batas pencarian (bukan hanya baris yang kebetulan punya NIK).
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

  -- 2) Ambil SEMUA tiket aktif dalam grup tersebut (dewasa, bayi, anak).
  kandidat as (
    select
      p.id,
      p.nama_penumpang,
      p.jenis_kelamin,
      p.nik,
      p.kode_tiket,
      p.status,
      p.waktu_pesan,
      p.grup_transaksi_id,
      p.jadwal_id,
      p.is_balita,
      p.is_anak,
      p.induk_id,
      coalesce(p.grup_transaksi_id, p.id) as kunci_grup
    from public.pesanan p
    join grup_hp g on g.kunci_grup = coalesce(p.grup_transaksi_id, p.id)
    where p.status = 'paid'
      or (p.status = 'pending' and p.waktu_pesan > now() - interval '10 minutes')
  ),

  -- 3) Verifikasi NIK orang tua/dewasa. Sumber utama: pesanan_nik (utuh).
  --    Cadangan: pesanan.nik lama yang belum tersamar / tersamar format
  --    lama - hanya bila 4 karakter terakhirnya benar-benar angka.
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
              select 1
              from public.pesanan_nik n
              where n.pesanan_id = d.id
                and right(n.nik, 4) = q.nik4
            )
            or (
              right(coalesce(d.nik, ''), 4) ~ '^[0-9]{4}$'
              and right(d.nik, 4) = q.nik4
            )
          )
      )
  )

  select
    t.id,
    t.nama_penumpang,
    t.jenis_kelamin,
    t.nik,
    t.kode_tiket,
    t.status,
    t.waktu_pesan,
    t.grup_transaksi_id,
    t.jadwal_id,
    t.is_balita,
    t.is_anak,
    t.induk_id,
    j.rute_asal::text,
    j.rute_tujuan::text,
    j.tanggal::text,
    j.jam_berangkat::text
  from terverifikasi t
  left join public.jadwal j on j.id = t.jadwal_id
  -- Tiket orang tua lebih dulu, lalu bayi yang menempel, lalu tiket anak.
  order by t.is_anak, coalesce(t.induk_id, t.id), t.is_balita, t.waktu_pesan
  limit 50
$$;

revoke all on function public.publik_tiket_hp(text, text) from public;
grant execute on function public.publik_tiket_hp(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
