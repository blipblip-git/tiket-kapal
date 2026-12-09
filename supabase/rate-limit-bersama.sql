-- supabase/rate-limit-bersama.sql
-- Pembatas percobaan BERSAMA (bukan per-instance server).
-- Sebelumnya catatan percobaan hanya di memori proses; di serverless tiap
-- instance punya catatan sendiri sehingga batas login/API mudah dilewati.
-- Tabel ini dipakai lewat RPC fn_rate_limit() oleh route server (service role).
--
-- V-SAMPAH-AUTO (10 Des 2026): tabel ini DULU bisa menyisakan sampah. Contoh
-- nyata: 36 baris di DEMO dan 55 baris di REAL berisi kunci login/publik dari
-- uji 29 Nov-9 Des yang tidak pernah terhapus, karena pembersihan otomatis di
-- fn_rate_limit hanya 1% peluang dan tidak ada pembersihan saat penyewa dihapus.
-- Sekarang:
--   1. fn_rate_limit membersihkan baris kedaluwarsa 5% peluang tiap panggilan
--      (cukup sering untuk ribuan panggilan/hari, tetap tidak membebani).
--   2. bersih_harian (cron 01:30) SELALU membuang baris > 1 hari.
--   3. hapus_penyewa_total membuang kunci `login|…` milik penyewa yang dihapus
--      (hapus_penyewa_total -> rate_limit_buang_identitas).
--   4. "Hapus Semua Data Demo" mengosongkan SELURUH tabel (rate_limit_kosongkan).
--   5. Index jendela_mulai supaya pembersihan tidak memindai seluruh tabel.

create table if not exists public.rate_limit (
  kunci text primary key,
  jendela_mulai timestamptz not null default now(),
  jumlah integer not null default 0
);

alter table public.rate_limit enable row level security;
revoke all on table public.rate_limit from anon, authenticated;

create index if not exists rate_limit_jendela_idx
  on public.rate_limit (jendela_mulai);

-- Mengembalikan true kalau permintaan MASIH BOLEH (jumlah <= batas).
create or replace function public.fn_rate_limit(
  p_kunci text,
  p_batas integer,
  p_jendela_detik integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jumlah integer;
  v_batas integer := greatest(1, coalesce(p_batas, 1));
  v_jendela integer := greatest(1, coalesce(p_jendela_detik, 60));
begin
  -- Bersih-bersih sesekali supaya tabel tidak tumbuh terus.
  -- Ambang 1 hari dipilih karena ada batas harian (KTP: 24 jam); baris yang
  -- lebih tua dari itu pasti sudah di-reset ulang oleh logika upsert di bawah.
  -- Peluang 5% (dulu 1%) dipakai bersama cron bersih_harian supaya tidak ada
  -- kunci kedaluwarsa yang bertahan berhari-hari.
  if random() < 0.05 then
    delete from public.rate_limit where jendela_mulai < now() - interval '1 day';
  end if;

  insert into public.rate_limit as r (kunci, jendela_mulai, jumlah)
  values (p_kunci, now(), 1)
  on conflict (kunci) do update set
    jumlah = case
      when r.jendela_mulai < now() - make_interval(secs => v_jendela) then 1
      else r.jumlah + 1
    end,
    jendela_mulai = case
      when r.jendela_mulai < now() - make_interval(secs => v_jendela) then now()
      else r.jendela_mulai
    end
  returning r.jumlah into v_jumlah;

  return v_jumlah <= v_batas;
end $$;

revoke all on function public.fn_rate_limit(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.fn_rate_limit(text, integer, integer)
  to service_role;

-- ============================================================================
-- PEMBERSIHAN (V-SAMPAH-AUTO, 10 Des 2026)
-- ============================================================================

-- 1) Buang kunci yang menyebut identitas tertentu (email / nomor HP / id akun).
--    Kunci login dibuat di app/api/auth/login/route.ts:
--      `login|<ip>|<identifier huruf kecil>`
--    Jadi mencocokkan potongan teks identitas sudah cukup untuk membuang
--    penghitung percobaan milik akun yang baru saja dihapus.
--    Dipanggil public.hapus_penyewa_total supaya hapus 1 penyewa (REAL maupun
--    DEMO) tidak meninggalkan baris `login|…|<email>` milik akun yang sudah
--    tidak ada.
create or replace function public.rate_limit_buang_identitas(p_identitas text[])
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer := 0;
begin
  if p_identitas is null or coalesce(array_length(p_identitas, 1), 0) = 0 then
    return 0;
  end if;

  delete from public.rate_limit r
  where exists (
    select 1
    from unnest(p_identitas) as i(nilai)
    where i.nilai is not null
      and length(btrim(i.nilai)) >= 3
      and position(lower(btrim(i.nilai)) in lower(r.kunci)) > 0
  );
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- 2) Kosongkan seluruh tabel. Hanya dipakai "Hapus Semua Data Demo": setelah
--    semua penyewa demo hilang, semua penghitung percobaan memang sampah.
--    TIDAK dipanggil di REAL (di sana cukup per penyewa + cron bersih_harian).
create or replace function public.rate_limit_kosongkan()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer := 0;
begin
  delete from public.rate_limit;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public.rate_limit_buang_identitas(text[]) from public, anon, authenticated;
revoke all on function public.rate_limit_kosongkan() from public, anon, authenticated;
grant execute on function public.rate_limit_buang_identitas(text[]) to service_role;
grant execute on function public.rate_limit_kosongkan() to service_role;

-- Supaya fungsi baru langsung dikenali PostgREST.
notify pgrst, 'reload schema';
