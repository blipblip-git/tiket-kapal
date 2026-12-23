-- ============================================================
-- MIDTRANS — LANGKAH 2: RPC ATOMIK STATUS TAGIHAN
--
-- Jalankan di SQL Editor project REAL (bhbxupwrkyuymzozgvvv) SAJA.
-- JANGAN dijalankan di DEMO (uji Midtrans hanya di REAL).
-- Prasyarat: `supabase/midtrans-online.sql` (langkah 1) sudah jalan.
-- Aman dijalankan berulang (`create or replace`).
--
-- Isi:
--   1. tandai_lunas_tagihan(kode_bayar, pg_ref, mdr_aktual, paid_at)
--        tagihan -> paid, tagihan_split -> ditahan, pesanan -> paid,
--        kursi -> terisi, pembayaran -> sukses (satu transaksi DB).
--        Dipanggil webhook Midtrans & rekonsiliasi cek-status.
--   2. batalkan_tagihan(kode_bayar, status)
--        tagihan pending -> expired/gagal, pesanan -> batal,
--        kunci kursi dilepas, kursi -> kosong.
--        ANTI-DOWNGRADE: tagihan yang sudah paid/refund TIDAK diturunkan.
--
-- Keduanya memakai `select ... for update` sehingga notifikasi dobel yang
-- datang bersamaan diproses berurutan: yang kedua melihat status terbaru.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Tandai lunas
-- ------------------------------------------------------------
create or replace function public.tandai_lunas_tagihan(
  p_kode_bayar text,
  p_pg_ref     text        default null,
  p_mdr_aktual bigint      default null,
  p_paid_at    timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tagihan    public.tagihan;
  v_waktu      timestamptz := coalesce(p_paid_at, now());
  v_pesanan    integer := 0;
  v_kursi      integer := 0;
  v_pembayaran integer := 0;
begin
  select * into v_tagihan
    from public.tagihan
   where kode_bayar = p_kode_bayar
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'alasan', 'tagihan_tidak_ditemukan', 'kode_bayar', p_kode_bayar);
  end if;

  -- Sudah lunas: jangan tulis apa pun (idempoten, notifikasi dobel aman).
  if v_tagihan.status = 'paid' then
    return jsonb_build_object(
      'ok', true, 'status', 'paid', 'duplikat', true, 'kode_bayar', v_tagihan.kode_bayar,
      'pesanan_diperbarui', 0, 'kursi_diperbarui', 0, 'pembayaran_dicatat', 0
    );
  end if;

  -- Uang sudah diterima: `paid` menang atas `expired`/`gagal` (settlement telat).
  update public.tagihan
     set status     = 'paid',
         paid_at    = coalesce(paid_at, v_waktu),
         mdr_aktual = coalesce(p_mdr_aktual, mdr_aktual, mdr_estimasi),
         pg_ref     = coalesce(nullif(p_pg_ref, ''), pg_ref),
         updated_at = now()
   where id = v_tagihan.id;

  -- Dana pemilik ditahan sampai dicairkan (closing kapal).
  update public.tagihan_split
     set status = 'ditahan'
   where tagihan_id = v_tagihan.id
     and status = 'menunggu';

  -- Pesanan ikut lunas. 'batal' ikut diubah: kalau pembayaran benar-benar
  -- masuk setelah pesanan dibatalkan, uangnya tetap tercatat; 'refund' tidak.
  update public.pesanan
     set status = 'paid',
         waktu_bayar = coalesce(waktu_bayar, v_waktu)
   where tagihan_id = v_tagihan.id
     and status in ('pending', 'batal');
  get diagnostics v_pesanan = row_count;

  -- Kursi (tabel lama, kalau masih dipakai halaman kursi/loket).
  update public.kursi k
     set status = 'terisi',
         waktu_hold = null
    from public.pesanan p
   where p.tagihan_id = v_tagihan.id
     and p.kursi_id = k.id
     and coalesce(p.is_balita, false) = false
     and k.status is distinct from 'terisi';
  get diagnostics v_kursi = row_count;

  -- Catatan kasir/laporan: satu baris `pembayaran` per tiket dewasa.
  -- metode 'online_<kanal>' supaya kelompokMetode()/labelMetodeBayar()
  -- (lib/fee.ts, lib/metodeBayar.ts) membacanya sebagai QRIS/online.
  insert into public.pembayaran (pesanan_id, metode, jumlah, status, referensi, waktu_bayar)
  select p.id,
         'online_' || coalesce(nullif(v_tagihan.pg_channel, ''), nullif(v_tagihan.pg_provider, ''), 'gateway'),
         least(greatest(coalesce(p.total_bayar, 0), 0), 2147483647)::integer,
         'sukses',
         v_tagihan.kode_bayar,
         v_waktu
    from public.pesanan p
   where p.tagihan_id = v_tagihan.id
     and coalesce(p.is_balita, false) = false
     and coalesce(p.total_bayar, 0) > 0
     and not exists (
       select 1 from public.pembayaran b
        where b.pesanan_id = p.id and b.status = 'sukses'
     );
  get diagnostics v_pembayaran = row_count;

  return jsonb_build_object(
    'ok', true, 'status', 'paid', 'duplikat', false, 'kode_bayar', v_tagihan.kode_bayar,
    'pesanan_diperbarui', v_pesanan, 'kursi_diperbarui', v_kursi, 'pembayaran_dicatat', v_pembayaran
  );
end;
$$;

comment on function public.tandai_lunas_tagihan(text, text, bigint, timestamptz) is
  'Midtrans/webhook: tandai tagihan lunas + pesanan paid + kursi terisi + pembayaran sukses dalam satu transaksi. Idempoten; tagihan paid dijawab duplikat.';

-- ------------------------------------------------------------
-- 2) Batalkan tagihan (expired / gagal)
-- ------------------------------------------------------------
create or replace function public.batalkan_tagihan(
  p_kode_bayar text,
  p_status     text default 'expired'
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tagihan public.tagihan;
  v_status  text := case when lower(coalesce(p_status, '')) = 'gagal' then 'gagal' else 'expired' end;
  v_pesanan integer := 0;
  v_kunci   integer := 0;
  v_kursi   integer := 0;
begin
  select * into v_tagihan
    from public.tagihan
   where kode_bayar = p_kode_bayar
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'alasan', 'tagihan_tidak_ditemukan', 'kode_bayar', p_kode_bayar);
  end if;

  -- ANTI-DOWNGRADE: uang sudah masuk (paid/refund) tidak boleh jadi expired/gagal.
  if v_tagihan.status in ('paid', 'refund') then
    return jsonb_build_object(
      'ok', true, 'status', v_tagihan.status, 'dilewati', true,
      'alasan', 'tagihan_sudah_' || v_tagihan.status, 'kode_bayar', v_tagihan.kode_bayar
    );
  end if;

  if v_tagihan.status = v_status then
    return jsonb_build_object('ok', true, 'status', v_status, 'duplikat', true, 'kode_bayar', v_tagihan.kode_bayar);
  end if;

  update public.tagihan
     set status = v_status, updated_at = now()
   where id = v_tagihan.id;

  -- Pesanan yang belum dibayar ditutup (bukan dihapus: jejak audit tetap ada).
  update public.pesanan
     set status = 'batal'
   where tagihan_id = v_tagihan.id
     and status = 'pending';
  get diagnostics v_pesanan = row_count;

  -- Lepas kunci kursi per potongan jalan (tabel kursi_pakai).
  if to_regclass('public.kursi_pakai') is not null then
    delete from public.kursi_pakai kp
     using public.pesanan p
     where kp.pesanan_id = p.id
       and p.tagihan_id = v_tagihan.id;
    get diagnostics v_kunci = row_count;
  end if;

  -- Kursi tabel lama dikembalikan ke 'kosong'.
  update public.kursi k
     set status = 'kosong',
         waktu_hold = null
    from public.pesanan p
   where p.tagihan_id = v_tagihan.id
     and p.kursi_id = k.id
     and coalesce(p.is_balita, false) = false
     and k.status is distinct from 'kosong';
  get diagnostics v_kursi = row_count;

  return jsonb_build_object(
    'ok', true, 'status', v_status, 'duplikat', false, 'kode_bayar', v_tagihan.kode_bayar,
    'pesanan_dibatalkan', v_pesanan, 'kunci_dilepas', v_kunci, 'kursi_dikosongkan', v_kursi
  );
end;
$$;

comment on function public.batalkan_tagihan(text, text) is
  'Midtrans/webhook: batalkan tagihan pending (expired/gagal) + pesanan batal + lepas kunci kursi. Anti-downgrade: paid/refund tidak diturunkan.';

-- ------------------------------------------------------------
-- 3) Hak akses: HANYA service_role (server). Anon/authenticated ditolak.
-- ------------------------------------------------------------
revoke all on function public.tandai_lunas_tagihan(text, text, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.tandai_lunas_tagihan(text, text, bigint, timestamptz) to service_role;

revoke all on function public.batalkan_tagihan(text, text) from public, anon, authenticated;
grant execute on function public.batalkan_tagihan(text, text) to service_role;

-- ------------------------------------------------------------
-- 4) Cek hasil: kedua fungsi harus ada (rpc_lunas / rpc_batal = nama fungsi)
-- ------------------------------------------------------------
select
  (select p.proname
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'tandai_lunas_tagihan'
    limit 1) as rpc_lunas,
  (select p.proname
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'batalkan_tagihan'
    limit 1) as rpc_batal,
  (select count(*) from public.webhook_event) as baris_webhook;

notify pgrst, 'reload schema';
