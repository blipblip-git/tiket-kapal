-- supabase/rpc-jadwal-tanpa-kursi.sql
-- ============================================================
-- SATU pertanyaan untuk banyak jadwal: "jadwal mana yang BELUM punya kursi?"
--
-- Kenapa perlu:
-- `lib/jadwalHarian.ts` dulu menanyakan kursi untuk SETIAP jadwal satu per
-- satu (`SELECT id FROM kursi WHERE jadwal_id = ... LIMIT 1`). Untuk 600 jadwal
-- dalam satu hari itu berarti 600 permintaan ke database setiap kali halaman
-- jadwal publik atau halaman Jual Tiket dibuka — lambat dan memakan kuota.
--
-- Fungsi ini menjawab semuanya sekaligus dan HANYA mengembalikan daftar id
-- jadwal yang kosong (bukan seluruh baris kursi), jadi datanya kecil.
--
-- Aman dijalankan berulang (create or replace). Tidak mengubah/menghapus data.
-- Pemakaian dari kode: db.rpc('fn_jadwal_tanpa_kursi', { p_jadwal_ids: ids })
-- ============================================================

create or replace function public.fn_jadwal_tanpa_kursi(p_jadwal_ids uuid[])
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(i order by i), '{}'::uuid[])
  from unnest(coalesce(p_jadwal_ids, '{}'::uuid[])) as i
  where not exists (
    select 1 from public.kursi k where k.jadwal_id = i
  )
$$;

-- Hanya membaca keberadaan kursi, tidak membuka isi tabel:
-- aman diberikan ke pengunjung publik (anon) karena halaman jadwal publik
-- memakainya lewat klien browser.
revoke all on function public.fn_jadwal_tanpa_kursi(uuid[]) from public;
grant execute on function public.fn_jadwal_tanpa_kursi(uuid[]) to anon, authenticated, service_role;
