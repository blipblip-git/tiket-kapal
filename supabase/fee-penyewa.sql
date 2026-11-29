-- supabase/fee-penyewa.sql
-- FEE PER PEMILIK KAPAL (PENYEWA), 2 angka per penyewa:
--   * fee_online  = biaya admin online per TIKET DEWASA. DITAMBAHKAN ke harga
--                   tiket yang dibeli lewat web (harga tiket pemilik utuh).
--   * fee_offline = fee platform per TIKET DEWASA untuk penjualan OFFLINE
--                   (petugas/agen). Ini POTONGAN penjualan pemilik:
--                   Net pemilik = Total Penjualan - Fee Agen - Fee Offline.
-- Keduanya berlaku untuk tiket dewasa saja (balita gratis = 0).
-- 0 (atau kosong) berarti benar-benar 0 - TIDAK lagi mengambil tarif global
-- pengaturan_platform (kolom itu hanya cadangan untuk database lama).
--
-- Aman dijalankan ulang (idempotent). Jalankan di REAL dan DEMO.

alter table public.profiles
  add column if not exists fee_online bigint not null default 0,
  add column if not exists fee_offline bigint not null default 0;

-- Pindahkan nilai lama: `profiles.fee` pada akun Admin Utama penyewa dulu
-- dipakai sebagai biaya admin online. Kolom `fee` sendiri TETAP dipakai
-- sebagai fee/komisi AGEN, jadi baris agen tidak disentuh.
update public.profiles
   set fee_online = coalesce(fee, 0)
 where role = 'admin_utama'
   and coalesce(fee_online, 0) = 0
   and coalesce(fee, 0) > 0;

comment on column public.profiles.fee_online is
  'Biaya admin online per tiket dewasa (ditambahkan ke harga tiket web). 0 = tanpa biaya.';
comment on column public.profiles.fee_offline is
  'Fee platform offline per tiket dewasa (potongan penjualan pemilik). 0 = tanpa potongan.';

-- Peta fee online per penyewa untuk halaman publik (harga jadi = harga tiket +
-- fee online). Security definer supaya pembeli tidak perlu akses tabel profiles,
-- dan hanya mengembalikan 2 kolom yang memang sudah tampil di harga jual.
create or replace function public.publik_fee_online(p_operator_ids uuid[])
returns table (operator_id uuid, fee_online bigint)
language sql
security definer
set search_path = public
as $$
  select p.id as operator_id,
         greatest(0, coalesce(p.fee_online, 0))::bigint as fee_online
  from public.profiles p
  where p.role = 'admin_utama'
    and p.id = any (p_operator_ids);
$$;

revoke all on function public.publik_fee_online(uuid[]) from public;
grant execute on function public.publik_fee_online(uuid[]) to anon, authenticated;

-- ============================================================
-- 4) TRIGGER SNAPSHOT FEE IKUT FEE PER PENYEWA
-- ------------------------------------------------------------
-- Versi lama (supabase/fee-kanal.sql) SELALU memakai tarif global
-- pengaturan_platform, sehingga menimpa fee per penyewa yang dikirim
-- aplikasi. Versi ini:
--   * hanya MENGISI kalau aplikasi tidak mengirim nilai (NULL);
--   * memakai fee_online / fee_offline milik penyewa pemilik jadwal
--     (jadwal.operator_id, cadangan kapal.operator_id);
--   * balita gratis tidak dikenai fee.
-- ============================================================
create or replace function public.fn_fee_snapshot() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  kanal    text   := lower(btrim(coalesce(new.kanal, '')));
  pemilik  uuid;
  ada      boolean := false;
  fee_on   bigint := 0;
  fee_off  bigint := 0;
  fee_agt  bigint := 0;
  agt_ada  boolean := false;
  penjual  text   := lower(btrim(coalesce(new.petugas_jual, '')));
  hp       text   := regexp_replace(coalesce(new.petugas_jual, ''), '\D', '', 'g');
begin
  -- Balita gratis: tanpa fee.
  if coalesce(new.is_balita, false) then
    new.fee_platform := 0;
    new.fee_agen := 0;
    return new;
  end if;

  -- Pemilik jadwal = penyewa yang menerima uang tiket.
  begin
    select coalesce(j.operator_id, k.operator_id)
      into pemilik
    from public.jadwal j
    left join public.kapal k on k.id = j.kapal_id
    where j.id = new.jadwal_id;
  exception when others then
    pemilik := null;
  end;

  if pemilik is not null then
    begin
      select coalesce(fee_online, 0), coalesce(fee_offline, 0)
        into fee_on, fee_off
      from public.profiles
      where id = pemilik
        and role = 'admin_utama';
      ada := found;
    exception when others then
      ada := false;
    end;
  end if;

  -- Snapshot fee platform = fee penyewa pemilik jadwal sesuai kanal.
  -- (App juga mengirim nilai ini; DB jadi penentu akhir supaya tidak pernah
  --  tertimpa tarif global.) Kalau penyewa tidak terbaca, pakai nilai app.
  if ada then
    new.fee_platform := case when kanal = 'online' then fee_on else fee_off end;
  else
    new.fee_platform := coalesce(new.fee_platform, 0);
  end if;

  -- Fee agen hanya untuk kanal 'agen' (komisi `profiles.fee` akun penjual).
  if kanal = 'agen' and penjual <> '' then
    begin
      select coalesce(fee, 0) into fee_agt
      from public.profiles
      where (lower(coalesce(email, '')) = penjual)
         or (hp <> '' and regexp_replace(coalesce(nomor_hp, ''), '\D', '', 'g') = hp)
      limit 1;
      agt_ada := found;
    exception when others then
      agt_ada := false;
    end;
    new.fee_agen := case when agt_ada then fee_agt else coalesce(new.fee_agen, 0) end;
  else
    new.fee_agen := 0;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_fee_snapshot on public.pesanan;
create trigger trg_fee_snapshot before insert on public.pesanan
  for each row execute function public.fn_fee_snapshot();

notify pgrst, 'reload schema';
