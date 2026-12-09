-- ============================================================
-- HAPUS PENYEWA (TOTAL) — jalankan SEKALI di SQL Editor Supabase
-- Aman dijalankan berulang (idempotent).
--
-- Dipakai oleh: app/api/superadmin/hapus-penyewa/route.ts
-- Status: SUDAH dijalankan di project REAL (tiket-kapal-kaltara) dan DEMO
--         (lintasair-demo) pada 27 Nov 2026.
--         V-HAPUSTOTAL2 (8 Des 2026): versi lengkap (kunci kursi, tagihan,
--         closing kapal, transfer pemilik, API klien, master kota penyewa)
--         sudah dijalankan ke REAL bhbxupwrkyuymzozgvvv & DEMO
--         wymrqolithdsreganqpr. Aman dijalankan ulang kapan saja.
-- ============================================================

-- 1) Catatan identitas penyewa yang dihapus.
--    Isinya HANYA 4 data: nama pemilik, nama perusahaan, email, no HP.
--    (kolom id hanya identitas baris, bukan data tambahan)
create table if not exists public.penyewa_dihapus (
  id uuid primary key default gen_random_uuid(),
  nama_pemilik text,
  nama_perusahaan text,
  email text,
  nomor_hp text
);

-- 1b) PENGAMAN WAJIB.
--     Default privilege Supabase memberi anon/authenticated TRUNCATE pada tabel
--     baru, dan TRUNCATE TIDAK bisa dihalangi RLS. Jadi hak aksesnya dicabut
--     dan hanya service_role (API route) yang boleh menyentuh tabel ini.
alter table public.penyewa_dihapus enable row level security;
revoke all on public.penyewa_dihapus from public, anon, authenticated;
grant select, insert, update, delete on public.penyewa_dihapus to service_role;

-- 2) Fungsi purge: hapus SEMUA data milik 1 penyewa secara atomik.
--    V-HAPUSTOTAL2 (8 Des 2026): dulu fungsi ini HANYA menghapus kapal, jadwal,
--    kursi, pesanan, pembayaran, refund, template, master rute, pengaturan,
--    audit log, dan profil. Tabel turunan yang TIDAK punya FK cascade jadi
--    tertinggal sebagai sampah: kursi_pakai (kunci kursi), tagihan/tagihan_split,
--    closing_kapal, transfer_pemilik(_item), api_klien (kunci API penyewa masih
--    hidup!), dan master_kota milik penyewa. Sekarang semuanya ikut dihapus.
--    V-SAMPAH-AUTO (10 Des 2026): penghitung percobaan login di public.rate_limit
--    (`login|<ip>|<email/nomor hp>`) juga ikut dibuang lewat
--    public.rate_limit_buang_identitas, supaya hapus 1 penyewa tidak meninggalkan
--    kunci milik akun yang sudah tidak ada.
--    Setiap tabel opsional dijaga `to_regclass` supaya fungsi tetap jalan di
--    database yang belum punya tabel tersebut.
--    Urutan: kunci percobaan -> kunci kursi -> tagihan ->
--    refund/pembayaran/pesanan/kursi/jadwal -> transfer/closing -> template/kapal
--    -> master_rute/master_kota/api_klien -> pengaturan_sistem -> audit_log ->
--    staf -> akun penyewa.
--    Catatan: pesanan_nik, pembayaran, refund ikut terhapus otomatis (FK CASCADE),
--    rekening_penerima ikut terhapus saat profil pemilik dihapus (FK CASCADE).
create or replace function public.hapus_penyewa_total(
  p_id uuid,
  p_nama_pemilik text,
  p_nama_perusahaan text,
  p_email text,
  p_nomor_hp text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_jadwal uuid[];
  v_pesanan uuid[];
  v_kapal uuid[];
  v_staf uuid[];
  v_kunci text[];
  v_tagihan uuid[];
  v_transfer uuid[];
  v_identitas text[];
  v_n_kursi_pakai int := 0;
  v_n_tagihan int := 0;
  v_n_closing int := 0;
  v_n_transfer int := 0;
  v_n_api int := 0;
  v_n_kota int := 0;
  v_n_rate int := 0;
begin
  -- catat identitas (4 field saja)
  insert into public.penyewa_dihapus (nama_pemilik, nama_perusahaan, email, nomor_hp)
  values (p_nama_pemilik, p_nama_perusahaan, p_email, p_nomor_hp);

  select coalesce(array_agg(id), '{}'::uuid[]) into v_kapal
  from public.kapal where operator_id = p_id;

  select coalesce(array_agg(id), '{}'::uuid[]) into v_jadwal
  from public.jadwal
  where operator_id = p_id or kapal_id = any(v_kapal);

  select coalesce(array_agg(id), '{}'::uuid[]) into v_pesanan
  from public.pesanan where jadwal_id = any(v_jadwal);

  select coalesce(array_agg(id), '{}'::uuid[]) into v_staf
  from public.profiles where operator_id = p_id;

  -- Identitas yang mungkin muncul di kunci pembatas percobaan
  -- (`login|<ip>|<email/nomor hp>`, lihat app/api/auth/login/route.ts).
  -- Pemilik + seluruh staf, supaya hapus 1 penyewa tidak meninggalkan
  -- penghitung percobaan milik akun yang sudah tidak ada.
  select coalesce(array_agg(distinct x), '{}'::text[]) into v_identitas
  from (
    select p_id::text as x
    union all select p_email
    union all select p_nomor_hp
    union all select pr.email from public.profiles pr where pr.operator_id = p_id
    union all select pr.nomor_hp from public.profiles pr where pr.operator_id = p_id
    union all select pr.id::text from public.profiles pr where pr.operator_id = p_id
  ) s
  where x is not null and length(btrim(x)) >= 3;

  -- (a0) KUNCI PEMBATAS PERCOBAAN (rate_limit). Bukan data bisnis, tapi kalau
  --      dibiarkan menyebut email penyewa yang sudah dihapus ia jadi sampah.
  --      Fungsi pembantu bisa belum dipasang (SQL rate-limit lama) -> lewati.
  if to_regprocedure('public.rate_limit_buang_identitas(text[])') is not null then
    v_n_rate := public.rate_limit_buang_identitas(v_identitas);
  end if;

  -- kunci keberangkatan = kapal_id|tanggal|jam (lihat supabase/kursi-segmen.sql)
  select coalesce(array_agg(kapal_id::text || '|' || to_char(tanggal, 'YYYY-MM-DD')
                || '|' || left(jam_berangkat::text, 5)), '{}'::text[])
    into v_kunci
  from public.jadwal where id = any(v_jadwal);

  -- (a) KUNCI KURSI. kursi_pakai tidak punya FK sama sekali, jadi dulu tertinggal
  --     dan bisa "mengunci" kursi kapal yang sama di jadwal baru.
  if to_regclass('public.kursi_pakai') is not null then
    delete from public.kursi_pakai kp
    where kp.pesanan_id = any(v_pesanan)
       or kp.keberangkatan_key = any(v_kunci)
       or exists (
            select 1 from public.kapal k
            where k.id = any(v_kapal)
              and kp.keberangkatan_key like k.id::text || '|%'
          );
    get diagnostics v_n_kursi_pakai = row_count;
  end if;

  -- (b) TAGIHAN pembayaran online (anak-cucu dulu).
  if to_regclass('public.tagihan') is not null then
    select coalesce(array_agg(id), '{}'::uuid[]) into v_tagihan
    from public.tagihan
    where operator_id = p_id
       or jadwal_id = any(v_jadwal)
       or kapal_id = any(v_kapal);

    if to_regclass('public.tagihan_split') is not null then
      delete from public.tagihan_split
      where tagihan_id = any(v_tagihan)
         or penerima_id = p_id
         or penerima_id = any(v_staf);
    end if;

    delete from public.tagihan where id = any(v_tagihan);
    get diagnostics v_n_tagihan = row_count;
  end if;

  -- (c) PENJUALAN. pesanan_nik & pembayaran ikut CASCADE dari pesanan.
  delete from public.refund where pesanan_id = any(v_pesanan) or jadwal_id = any(v_jadwal);
  delete from public.pembayaran where pesanan_id = any(v_pesanan);
  delete from public.pesanan where jadwal_id = any(v_jadwal);
  delete from public.kursi where jadwal_id = any(v_jadwal);
  delete from public.jadwal where id = any(v_jadwal);

  -- (d) SETORAN KE PEMILIK & CLOSING KAPAL (rincian dulu, baru induknya).
  if to_regclass('public.transfer_pemilik') is not null then
    select coalesce(array_agg(id), '{}'::uuid[]) into v_transfer
    from public.transfer_pemilik where operator_id = p_id;

    if to_regclass('public.transfer_pemilik_item') is not null then
      delete from public.transfer_pemilik_item
      where transfer_id = any(v_transfer)
         or kapal_id = any(v_kapal)
         or closing_kapal_id in (
              select id from public.closing_kapal
              where operator_id = p_id or kapal_id = any(v_kapal)
            );
    end if;

    delete from public.transfer_pemilik where id = any(v_transfer);
    get diagnostics v_n_transfer = row_count;
  end if;

  if to_regclass('public.closing_kapal') is not null then
    delete from public.closing_kapal
    where operator_id = p_id or kapal_id = any(v_kapal);
    get diagnostics v_n_closing = row_count;
  end if;

  -- (e) ARMADA & DAERAH MILIK PENYEWA.
  delete from public.template_jadwal where operator_id = p_id or kapal_id = any(v_kapal);
  delete from public.kapal where id = any(v_kapal);
  delete from public.master_rute where operator_id = p_id;

  -- master_kota: hanya kota tambahan milik penyewa; daftar pusat (operator_id null) aman.
  if to_regclass('public.master_kota') is not null then
    delete from public.master_kota where operator_id = p_id;
    get diagnostics v_n_kota = row_count;
  end if;

  -- (f) KUNCI API PENYEWA — wajib mati, kalau tidak kunci lama tetap bisa dipakai.
  if to_regclass('public.api_klien') is not null then
    delete from public.api_klien where operator_id = p_id;
    get diagnostics v_n_api = row_count;
  end if;

  -- (g) SISTEM, LOG, DAN AKUN.
  delete from public.pengaturan_sistem where operator_id = p_id;
  delete from public.audit_log where operator_id = p_id;
  delete from public.profiles where operator_id = p_id and id <> p_id;
  delete from public.profiles where id = p_id;

  return jsonb_build_object(
    'kapal', coalesce(array_length(v_kapal, 1), 0),
    'jadwal', coalesce(array_length(v_jadwal, 1), 0),
    'pesanan', coalesce(array_length(v_pesanan, 1), 0),
    'kursi_pakai', v_n_kursi_pakai,
    'tagihan', v_n_tagihan,
    'closing_kapal', v_n_closing,
    'transfer_pemilik', v_n_transfer,
    'api_klien', v_n_api,
    'master_kota', v_n_kota,
    'rate_limit', v_n_rate
  );
end;
$$;

-- 3) PENGAMAN WAJIB.
--    Default privilege Supabase juga memberi EXECUTE ke anon untuk fungsi baru.
--    Fungsi ini security definer dan menghapus data, jadi hak panggilnya dicabut
--    dan hanya service_role (API route Superadmin) yang boleh memakainya.
revoke all on function public.hapus_penyewa_total(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.hapus_penyewa_total(uuid, text, text, text, text)
  to service_role;

-- 4) Cek baris pengaturan_sistem yatim (operator_id sudah tidak ada profilnya).
--    TIDAK dihapus otomatis lagi — dulu baris ini langsung `delete`, jadi
--    menjalankan file ini bisa menghapus data produksi tanpa disadari.
--    Lihat daftarnya dulu, hapus manual kalau memang mau dibersihkan.
select ps.id, ps.operator_id, ps.updated_at
from public.pengaturan_sistem ps
where ps.operator_id is not null
  and not exists (select 1 from public.profiles p where p.id = ps.operator_id);

-- Kalau daftar di atas memang sampah (penyewanya sudah tidak ada), baru jalankan:
-- delete from public.pengaturan_sistem ps
-- where ps.operator_id is not null
--   and not exists (select 1 from public.profiles p where p.id = ps.operator_id);

-- 5) Supaya fungsi langsung dikenali PostgREST
notify pgrst, 'reload schema';
