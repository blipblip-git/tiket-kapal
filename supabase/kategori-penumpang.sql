-- =====================================================================
-- KATEGORI PENUMPANG: BAYI (< 3 th) & ANAK (> 3 th)
--
-- Latar belakang aturan bisnis:
--   - BAYI  (< 3 th) : GRATIS, dipangku, TIDAK dapat kursi, menempel di
--                      e-tiket orang tuanya.  -> sudah ada sebagai
--                      pesanan.is_balita = true + induk_id.
--   - ANAK  (> 3 th) : BAYAR PENUH 1 tiket, dapat 1 kursi sendiri, dan
--                      DICETAK sebagai tiket sendiri dengan kode sendiri
--                      (ANK-xxxx). Sebelumnya tidak ada penandanya, jadi
--                      anak tercampur dengan penumpang dewasa.
--   - DEWASA         : is_balita = false dan is_anak = false (bawaan).
--
-- Kenapa penandanya kolom boolean terpisah (bukan kolom kategori baru)?
--   Semua laporan/uang/kuota sudah memakai pola `is_balita` (baris
--   non-balita = 1 tiket penuh). Dengan is_anak, baris anak OTOMATIS
--   dihitung & ditagih penuh tanpa mengubah satu pun perhitungan uang —
--   yang berubah hanya label, kode tiket, dan rekap jumlah penumpang.
--
-- Aman dijalankan berulang. Jalankan di Supabase SQL Editor.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Kolom penanda
-- ---------------------------------------------------------------------
alter table public.pesanan
  add column if not exists is_anak boolean not null default false;

comment on column public.pesanan.is_anak is
  'true = penumpang ANAK (> 3 th): bayar penuh 1 tiket, punya kursi & kode tiket sendiri';

comment on column public.pesanan.is_balita is
  'true = penumpang BAYI (< 3 th): gratis, dipangku, tanpa kursi, menempel di tiket induk_id';

-- Data lama: seluruh baris dianggap DEWASA (is_anak = false). Tidak ada
-- cara mengetahui riwayat umur penumpang, dan harga yang sudah dibayar
-- memang harga penuh, jadi tidak ada yang perlu diubah.

-- ---------------------------------------------------------------------
-- 2. RPC untuk /pembayaran & /etiket (berdasarkan ID yang diketahui)
--    Ditambah kolom is_anak supaya e-tiket bisa menulis "ANAK (> 3 th)".
--    Ganti tipe kembalian = fungsi harus di-drop lebih dulu.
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
  is_anak boolean,
  induk_id uuid,
  grup_transaksi_id uuid,
  kanal text
)
language sql stable security definer set search_path = public as $$
  select
    p.id, p.nama_penumpang, p.jenis_kelamin, p.kode_tiket, p.status,
    p.jadwal_id, p.kursi_id, p.is_balita, p.is_anak,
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
      -- Tiket ANAK (> 3 th) TIDAK memakai induk_id (anak punya kursi sendiri),
      -- jadi tautan lama yang hanya memuat id ORANG TUA (mis. e-tiket yang
      -- pernah di-bookmark) dulu tidak menampilkan tiket ANK- anaknya.
      -- Sekarang tiket anak satu grup ikut dikembalikan supaya e-tiket lengkap
      -- dan sisa tagihan anak tidak pernah tertinggal.
      or (
        p.is_anak
        and p.grup_transaksi_id is not null
        and p.grup_transaksi_id in (
          select p3.grup_transaksi_id
          from public.pesanan p3
          where p3.id = any(coalesce(p_ids, array[]::uuid[]))
            and p3.grup_transaksi_id is not null
        )
      )
    )
    and (p.status = 'paid' or p.waktu_pesan > now() - interval '15 minutes')
  -- Urutan cetak: tiket DEWASA (beserta bayi yang menempel) lebih dulu, baru
  -- tiket ANAK (> 3 th, kode ANK-) supaya e-tiket anak tercetak SETELAH
  -- tiket orang tuanya.
  order by p.is_anak, coalesce(p.induk_id, p.id), p.is_balita
  limit 50
$$;

-- ---------------------------------------------------------------------
-- 3. RPC untuk /cek-tiket (berdasarkan nomor HP)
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
  select
    p.id, p.nama_penumpang, p.jenis_kelamin, p.nik, p.kode_tiket, p.status, p.waktu_pesan,
    p.grup_transaksi_id, p.jadwal_id, p.is_balita, p.is_anak, p.induk_id,
    j.rute_asal::text, j.rute_tujuan::text, j.tanggal::text, j.jam_berangkat::text
  from public.pesanan p
  left join public.jadwal j on j.id = p.jadwal_id
  where regexp_replace(coalesce(p_hp, ''), '\D', '', 'g') <> ''
    and regexp_replace(coalesce(p.nomor_hp, ''), '\D', '', 'g')
        = regexp_replace(coalesce(p_hp, ''), '\D', '', 'g')
    -- Verifikasi 4 digit terakhir NIK (NIK tersimpan tersamar: ****1234).
    -- Bayi tidak punya NIK; bayi hanya ikut bila orang tuanya cocok.
    and (
      coalesce(regexp_replace(coalesce(p_nik4, ''), '\D', '', 'g'), '') = ''
      or (
        p.is_balita = false
        and right(coalesce(p.nik, ''), 4) = right(regexp_replace(coalesce(p_nik4, ''), '\D', '', 'g'), 4)
      )
      or (
        p.is_balita = true
        and exists (
          select 1
          from public.pesanan d
          where d.id = p.induk_id
            and right(coalesce(d.nik, ''), 4) = right(regexp_replace(coalesce(p_nik4, ''), '\D', '', 'g'), 4)
        )
      )
      -- ANAK (> 3 th) dicetak sebagai tiket SENDIRI dengan NIK kosong (anak
      -- kecil belum tentu punya KTP), jadi verifikasi NIK dilakukan lewat
      -- orang tuanya: satu grup transaksi yang sama.
      or (
        p.is_anak = true
        and p.grup_transaksi_id is not null
        and exists (
          select 1
          from public.pesanan d
          where d.grup_transaksi_id = p.grup_transaksi_id
            and d.is_balita = false
            and d.is_anak = false
            and right(coalesce(d.nik, ''), 4) = right(regexp_replace(coalesce(p_nik4, ''), '\D', '', 'g'), 4)
        )
      )
    )
    and (
      p.status = 'paid'
      or (p.status = 'pending' and p.waktu_pesan > now() - interval '10 minutes')
    )
  order by p.waktu_pesan desc
  limit 50
$$;

revoke all on function public.publik_pesanan_ids(uuid[]) from public;
revoke all on function public.publik_tiket_hp(text, text) from public;
grant execute on function public.publik_pesanan_ids(uuid[]) to anon, authenticated;
grant execute on function public.publik_tiket_hp(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
