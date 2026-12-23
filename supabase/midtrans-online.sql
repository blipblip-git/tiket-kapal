-- ============================================================
-- MIDTRANS — LANGKAH 1: KOLOM TAGIHAN + IDEMPOTENCY WEBHOOK + SEED KANAL
--
-- Jalankan di SQL Editor project REAL (bhbxupwrkyuymzozgvvv) SAJA.
-- JANGAN dijalankan di DEMO (uji Midtrans hanya di REAL).
-- Aman dijalankan berulang (semua `if not exists` / `on conflict do nothing`).
--
-- Yang dikerjakan:
--   1. Kolom Midtrans di tabel `tagihan` (kanal, VA, bill_key, QR, is_test)
--   2. Tabel `webhook_event` + unique index (webhook Midtrans dobel diabaikan)
--   3. Baris kanal Midtrans di `metode_bayar` — sengaja `aktif = false` supaya
--      tampilan checkout yang sekarang (5 kanal mode simulasi) TIDAK berubah
--
-- Tidak menyentuh: tabel lama `pembayaran` (laporan kasir), `pesanan`,
-- `tagihan_split`, maupun data transaksi yang sudah ada.
-- Prasyarat: `supabase/tagihan-online.sql` (tabel `tagihan`, `metode_bayar`)
-- sudah jalan di REAL — per 4 Des 2026 sudah (lihat PROJECT-NOTES V-MIGRASI1).
-- ============================================================

-- ------------------------------------------------------------
-- 1) Kolom Midtrans di `tagihan`
-- ------------------------------------------------------------
alter table public.tagihan
  add column if not exists is_test       boolean not null default false,
  add column if not exists pg_channel    text,   -- kode kanal lib/payment/kanal.ts, mis. 'bni_va'
  add column if not exists payment_type  text,   -- bank_transfer | echannel | permata | gopay | qris
  add column if not exists va_bank       text,   -- danamon | cimb | bni | bri | permata | bsi
  add column if not exists va_nomor      text,   -- va_numbers[].va_number / permata_va_number
  add column if not exists bill_key      text,   -- Mandiri echannel (8 digit)
  add column if not exists biller_code   text,   -- Mandiri echannel (5 digit, mis. 70012)
  add column if not exists qr_string     text,   -- QRIS: payload mentah (digambar jadi QR di layar)
  add column if not exists qr_url        text,   -- URL gambar QR dari Midtrans (kalau ada)
  add column if not exists deeplink_url  text;   -- GoPay/OVO/DANA: actions[].url untuk tombol bayar

comment on column public.tagihan.is_test is
  'true = transaksi uji (sandbox / tester internal). Laporan & closing boleh memfilter ini.';
comment on column public.tagihan.pg_channel is
  'Kode kanal pembayaran (lib/payment/kanal.ts / metode_bayar.kode), mis. bni_va, mandiri_echannel, gopay.';

create index if not exists idx_tagihan_test on public.tagihan(is_test);
create index if not exists idx_tagihan_channel on public.tagihan(pg_provider, pg_channel);

-- ------------------------------------------------------------
-- 2) Idempotency webhook: webhook_event
--    Midtrans TIDAK punya event_id unik, dan bisa mengirim status yang sama
--    berkali-kali. Kunci idempotency dibuat sendiri di server:
--      event_id = sha256(order_id | transaction_status | status_code | gross_amount)
-- ------------------------------------------------------------
create table if not exists public.webhook_event (
  id                 uuid primary key default gen_random_uuid(),
  pg_provider        text not null default 'midtrans',
  event_id           text not null unique,
  order_id           text,                        -- kode_bayar yang dikirim ke Midtrans
  transaction_status text,                        -- capture | settlement | pending | deny | expire | cancel | refund | ...
  status_code        text,
  gross_amount       numeric,
  signature_valid    boolean not null default false,
  payload            jsonb,                       -- isi body webhook apa adanya
  received_at        timestamptz not null default now(),
  processed_at       timestamptz,
  hasil              text                         -- ok | duplikat | ditolak | <pesan galat>
);

create index if not exists idx_webhook_event_order
  on public.webhook_event(order_id, received_at desc);

comment on table public.webhook_event is
  'Log + pengunci idempotency webhook gateway. Hanya server (service role) yang membaca/menulis.';

alter table public.webhook_event enable row level security;

-- Tanpa policy = anon & authenticated tidak bisa apa-apa (sama seperti pesanan_nik).
revoke all on public.webhook_event from anon, authenticated;
grant all on public.webhook_event to service_role;

-- ------------------------------------------------------------
-- 3) Seed kanal Midtrans di `metode_bayar`
--
--    aktif = false  -> BELUM tampil di checkout. Nyalakan nanti (langkah UI)
--                      bersamaan dengan `status` di `lib/payment/kanal.ts`.
--    CATATAN: kode `qris` sudah ada sejak `tagihan-online.sql` (tarif iPaymu),
--    jadi baris itu TIDAK ditimpa (`on conflict do nothing`) — hasil seed = 10
--    baris baru. Saat QRIS Midtrans diaktifkan nanti, UPDATE baris `qris` itu
--    (pg_provider, tarif, aktif) jangan INSERT baru.
--    Tarif = PERKIRAAN publikasi Midtrans; cocokkan dengan kontrak/dashboard
--    sebelum dibebankan ke pembeli:
--      QRIS (GoPay Dynamic) : 0,7%
--      VA semua bank         : Rp4.000 flat
--      GoPay                 : 2%
--      OVO / DANA            : 1,5%
-- ------------------------------------------------------------
insert into public.metode_bayar
  (kode, nama, tipe, pg_provider, biaya_tipe, biaya_nilai, biaya_min, settlement_hari, aktif, urutan, catatan)
values
  ('danamon_va',       'Danamon',                     'va',      'midtrans', 'flat',   4000,  0, 2, false, 11, 'Midtrans VA. Tarif perkiraan, cek kontrak.'),
  ('cimb_va',          'CIMB Niaga',                  'va',      'midtrans', 'flat',   4000,  0, 2, false, 12, 'Midtrans VA. Tarif perkiraan, cek kontrak.'),
  ('bni_va',           'BNI',                         'va',      'midtrans', 'flat',   4000,  0, 2, false, 13, 'Midtrans VA. Tarif perkiraan, cek kontrak.'),
  ('bri_va',           'BRI',                         'va',      'midtrans', 'flat',   4000,  0, 2, false, 14, 'Midtrans VA. Tarif perkiraan, cek kontrak.'),
  ('mandiri_echannel', 'Bank Mandiri (Mandiri Bill)', 'va',      'midtrans', 'flat',   4000,  0, 2, false, 15, 'Midtrans echannel: bill_key + biller_code. Tarif perkiraan.'),
  ('permata_va',       'PermataBank',                 'va',      'midtrans', 'flat',   4000,  0, 2, false, 16, 'Midtrans permata_va_number. Tarif perkiraan.'),
  ('gopay',            'GoPay',                       'ewallet', 'midtrans', 'persen', 0.02,  0, 2, false, 17, 'Midtrans GoPay (deeplink/QR). Tarif perkiraan 2%.'),
  ('qris',             'QRIS (GoPay Dynamic)',        'qris',    'midtrans', 'persen', 0.007, 0, 2, false, 18, 'MENUNGGU AKTIVASI Midtrans. Tarif 0,7%.'),
  ('bsi_va',           'BSI',                         'va',      'midtrans', 'flat',   4000,  0, 2, false, 19, 'MENUNGGU AKTIVASI Midtrans. Tarif perkiraan.'),
  ('ovo',              'OVO',                         'ewallet', 'midtrans', 'persen', 0.015, 0, 2, false, 20, 'MENUNGGU AKTIVASI Midtrans. Tarif perkiraan 1,5%.'),
  ('dana',             'DANA',                        'ewallet', 'midtrans', 'persen', 0.015, 0, 2, false, 21, 'MENUNGGU AKTIVASI Midtrans. Tarif perkiraan 1,5%.')
on conflict (kode) do nothing;

-- ------------------------------------------------------------
-- 4) Cek hasil: kolom_baru = 10, tabel_webhook = webhook_event,
--    kanal_midtrans = 10, kanal_midtrans_aktif = 0
-- ------------------------------------------------------------
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'tagihan'
      and column_name in ('is_test','pg_channel','payment_type','va_bank','va_nomor',
                          'bill_key','biller_code','qr_string','qr_url','deeplink_url')) as kolom_baru,
  to_regclass('public.webhook_event') as tabel_webhook,
  (select count(*) from public.metode_bayar where pg_provider = 'midtrans') as kanal_midtrans,
  (select count(*) from public.metode_bayar where pg_provider = 'midtrans' and aktif) as kanal_midtrans_aktif;

notify pgrst, 'reload schema';
