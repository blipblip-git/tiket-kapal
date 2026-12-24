-- =====================================================================
-- /cek-tiket: masa bayar tiket pending 15 MENIT (bukan 10)
--
-- MASALAH YANG DIPERBAIKI
--   Fungsi publik_tiket_hp memotong tiket `pending` di
--   `waktu_pesan > now() - interval '10 minutes'`, padahal masa bayar online
--   (pesanan.waktu_expired dari /api/publik/pesan) 15 menit. Akibatnya
--   pembeli yang menutup halaman pembayaran lalu membuka /cek-tiket lagi
--   pada menit ke-11..15 dijawab "Tidak ada tiket aktif" - tombol
--   "Lanjutkan Pembayaran" hilang padahal kursinya masih dikunci.
--
--   Sekarang: batas memakai kolom `waktu_expired` (batas resmi pesanan),
--   cadangannya `waktu_pesan + 15 menit` untuk tiket lama yang kolomnya
--   kosong. Kolom `waktu_expired` ikut dikembalikan supaya halaman bisa
--   menampilkan jam batas bayar ("Batas bayar 14:35").
--
--   Halaman /cek-tiket sendiri membaca data lewat /api/publik/cek-tiket
--   (service role) - file ini menyamakan jalur cadangan RPC-nya.
--
-- AMAN dijalankan berulang. Jalankan di Supabase SQL Editor (REAL & DEMO).
-- Isi fungsi = versi supabase/cek-tiket-nik-grup.sql + 15 menit + kolom
-- waktu_expired + URUTAN BARU: BELUM BAYAR (pending) paling atas, lalu
-- pesanan terbaru (dulu urutannya waktu_pesan naik sehingga tiket pending
-- yang baru dibuat tenggelam di bawah tiket lunas lama).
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
  waktu_expired timestamptz,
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
  --    Tiket pending hanya ikut selama masa bayar 15 menit belum lewat.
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
        or (
          p.status = 'pending'
          and coalesce(p.waktu_expired, p.waktu_pesan + interval '15 minutes') > now()
        )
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
      p.waktu_expired,
      p.grup_transaksi_id,
      p.jadwal_id,
      p.is_balita,
      p.is_anak,
      p.induk_id,
      coalesce(p.grup_transaksi_id, p.id) as kunci_grup
    from public.pesanan p
    join grup_hp g on g.kunci_grup = coalesce(p.grup_transaksi_id, p.id)
    where p.status = 'paid'
      or (
        p.status = 'pending'
        and coalesce(p.waktu_expired, p.waktu_pesan + interval '15 minutes') > now()
      )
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

  -- 4) Waktu pesan terakhir per grup transaksi -> pesanan TERBARU di atas.
  final as (
    select t.*, max(t.waktu_pesan) over (partition by t.kunci_grup) as waktu_grup
    from terverifikasi t
  )

  select
    t.id,
    t.nama_penumpang,
    t.jenis_kelamin,
    t.nik,
    t.kode_tiket,
    t.status,
    t.waktu_pesan,
    t.waktu_expired,
    t.grup_transaksi_id,
    t.jadwal_id,
    t.is_balita,
    t.is_anak,
    t.induk_id,
    j.rute_asal::text,
    j.rute_tujuan::text,
    j.tanggal::text,
    j.jam_berangkat::text
  from final t
  left join public.jadwal j on j.id = t.jadwal_id
  -- BELUM BAYAR (pending) paling atas, lalu pesanan terbaru; di dalam satu
  -- grup: tiket orang tua, lalu bayi yang menempel, lalu tiket anak.
  order by
    (t.status = 'paid'),
    t.waktu_grup desc,
    t.is_anak,
    coalesce(t.induk_id, t.id),
    t.is_balita,
    t.waktu_pesan
  limit 50
$$;

revoke all on function public.publik_tiket_hp(text, text) from public;
grant execute on function public.publik_tiket_hp(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

