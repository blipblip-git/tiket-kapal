-- supabase/security-higiene-grant.sql
-- Merapikan izin database yang TIDAK dipakai aplikasi (higiene keamanan).
--
-- 1. TRUNCATE (mengosongkan tabel sekaligus) tidak pernah dipakai aplikasi,
--    jadi dicabut dari anon & authenticated di seluruh schema public.
-- 2. Nomor pesanan (kursi_pakai.pesanan_id) tidak boleh dibaca pengunjung:
--    papan kursi publik hanya perlu tahu kursi mana yang terpakai. Pengunjung
--    yang tahu ID pesanan bisa memakai /api/publik/batal & /api/publik/bayar.
-- 3. Fungsi trigger / event trigger tidak bisa dipanggil langsung; izin
--    EXECUTE-nya tetap dicabut supaya tidak muncul sebagai "bisa dipanggil anon".
-- 4. Fungsi bantu policy RLS (is_superadmin, my_profile_id, dst.) tetap boleh
--    dipanggil anon/authenticated karena dipakai policy, tapi bukan PUBLIC.
--
-- Aman dijalankan berulang (idempoten).

-- 1. Cabut TRUNCATE dari seluruh tabel public.
do $$
declare
  r record;
begin
  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
  loop
    execute format('revoke truncate on table public.%I from anon, authenticated', r.relname);
  end loop;
end $$;

-- 2. Papan kursi publik: semua kolom kecuali pesanan_id.
revoke select on table public.kursi_pakai from anon;
grant select (keberangkatan_key, nomor_kursi, segmen_dari, segmen_sampai, kanal, status)
  on table public.kursi_pakai to anon;

-- 3. Fungsi trigger & event trigger: tidak untuk umum.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype)
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

-- 4. Fungsi bantu policy: izin eksplisit (bukan PUBLIC).
do $$
declare
  f text;
  daftar text[] := array[
    'public.fn_istimewa()',
    'public.is_admin_utama()',
    'public.is_superadmin()',
    'public.jadwal_izin(uuid)',
    'public.my_operator_id()',
    'public.my_profile_id()',
    'public.pesanan_izin(uuid)',
    'public.pesanan_publik_izin(uuid)'
  ];
begin
  foreach f in array daftar loop
    if to_regprocedure(f) is not null then
      execute format('revoke all on function %s from public', f);
      execute format('grant execute on function %s to anon, authenticated, service_role', f);
    end if;
  end loop;
end $$;
