-- supabase/rate-limit-bersama.sql
-- Pembatas percobaan BERSAMA (bukan per-instance server).
-- Sebelumnya catatan percobaan hanya di memori proses; di serverless tiap
-- instance punya catatan sendiri sehingga batas login/API mudah dilewati.
-- Tabel ini dipakai lewat RPC fn_rate_limit() oleh route server (service role).

create table if not exists public.rate_limit (
  kunci text primary key,
  jendela_mulai timestamptz not null default now(),
  jumlah integer not null default 0
);

alter table public.rate_limit enable row level security;
revoke all on table public.rate_limit from anon, authenticated;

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
  if random() < 0.01 then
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
