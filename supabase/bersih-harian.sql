-- ============================================================================
-- PEMBERSIH HARIAN (housekeeping) — LintasAir
-- ----------------------------------------------------------------------------
-- Kenapa perlu: setiap tanggal yang dibuka membuat satu baris `kursi` per nomor
-- kursi (100 kapal x 2 jadwal x 40 kursi = 8.000 baris/hari). Tanpa pembersihan,
-- tabel `kursi` tumbuh tanpa batas (±215 byte/baris termasuk index) dan kuota
-- Supabase Free 500 MB habis dalam hitungan bulan.
--
-- Fungsi ini melakukan SATU perintah DELETE untuk semua kandidat, bukan ribuan
-- request REST per 100 id. Skrip lama (scripts/bersih-kursi.mjs) tetap dipakai
-- untuk audit manual/dry-run di laptop, tetapi TIDAK dipakai untuk cron karena
-- jumlah request-nya tumbuh mengikuti umur data.
--
-- Aturan aman (JANGAN diubah tanpa alasan kuat):
--  1. Default `p_jalankan = false` (dry-run) — hapus hanya kalau diminta.
--  2. Hanya kursi berstatus 'kosong' yang dihapus.
--  3. Kursi yang dirujuk `pesanan.kursi_id` TIDAK PERNAH dihapus. Ini wajib:
--     FK pesanan.kursi_id memakai ON DELETE CASCADE, jadi satu baris kursi yang
--     salah hapus bisa ikut menghapus tiket penumpang.
--  4. Hanya jadwal lebih tua dari `p_hari` (minimal 30 hari) yang disentuh.
--  5. `p_maks` membatasi jumlah baris per pemanggilan supaya satu job tidak
--     pernah berubah menjadi operasi 40 menit.
--  6. Pesanan online yang ditinggal pembeli ditandai 'batal' (BUKAN dihapus)
--     setelah lewat 1 hari — jejak audit dan laporan tetap utuh.
--  7. Penghitung pembatas percobaan (`rate_limit`) yang lebih tua dari 1 hari
--     dibuang. Bukan data bisnis: ini status runtime yang dulu menumpuk jadi
--     sampah (REAL punya 55 baris sisa uji 3-9 Des 2026). V-SAMPAH-AUTO.
--
-- Dipanggil oleh: app/api/cron/bersih/route.ts (Vercel Cron, 01:30 WITA).
-- Aman dipanggil berulang kali (idempoten).
-- ============================================================================

create or replace function public.bersih_harian(
  p_hari integer default 180,
  p_maks integer default 20000,
  p_jalankan boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hari     integer := greatest(coalesce(p_hari, 180), 30);
  v_maks     integer := greatest(coalesce(p_maks, 20000), 1);
  v_batas    date    := ((now() at time zone 'Asia/Makassar')::date - v_hari);
  v_kandidat bigint  := 0;
  v_kursi    integer := 0;
  v_kunci    integer := 0;
  v_hold     integer := 0;
  v_batal    integer := 0;
  v_rate     integer := 0;
begin
  -- Hitung kandidat lebih dulu: angka ini juga menjadi hasil dry-run.
  select count(*)
    into v_kandidat
  from kursi k
  join jadwal j on j.id = k.jadwal_id
  where j.tanggal < v_batas
    and k.status = 'kosong'
    and not exists (select 1 from pesanan p where p.kursi_id = k.id);

  if p_jalankan then
    -- 1) Kursi jadwal lama yang kosong dan tidak dirujuk pesanan mana pun.
    with kandidat as (
      select k.id
      from kursi k
      join jadwal j on j.id = k.jadwal_id
      where j.tanggal < v_batas
        and k.status = 'kosong'
        and not exists (select 1 from pesanan p where p.kursi_id = k.id)
      limit v_maks
    )
    delete from kursi k using kandidat c where k.id = c.id;
    get diagnostics v_kursi = row_count;

    -- 2) Kunci segmen (kursi_pakai) untuk keberangkatan yang sudah jauh lewat.
    --    Tidak ada lagi yang membacanya: pencarian & manifest hanya memakai
    --    keberangkatan hari ini/mendatang.
    delete from kursi_pakai kp
    using pesanan p, jadwal j
    where kp.pesanan_id = p.id
      and j.id = p.jadwal_id
      and j.tanggal < v_batas;
    get diagnostics v_kunci = row_count;

    -- 3) Kunci online yang sudah lewat masa bayar 15 menit. Dilepas sekarang,
    --    bukan menunggu ada pembeli lain kebetulan memesan (/api/publik/pesan
    --    hanya membersihkan secara "lazy" saat ada pesanan baru).
    delete from kursi_pakai kp
    using pesanan p
    where kp.pesanan_id = p.id
      and p.status = 'pending'
      and p.kanal = 'online'
      and p.waktu_expired is not null
      and p.waktu_expired < now();
    get diagnostics v_hold = row_count;

    -- 4) Pesanan online yang ditinggal pembeli: tutup bukunya, JANGAN dihapus.
    --    Dulu app/kursi/page.tsx menghapus barisnya (audit hilang). Lebih dari
    --    satu hari supaya tidak bertabrakan dengan pembayaran yang sedang jalan.
    update pesanan
       set status = 'batal'
     where status = 'pending'
       and kanal = 'online'
       and waktu_expired is not null
       and waktu_expired < now() - interval '1 day';
    get diagnostics v_batal = row_count;

    -- 5) Penghitung pembatas percobaan (rate_limit) yang sudah kedaluwarsa.
    --    fn_rate_limit hanya membersihkan 5% peluang tiap panggilan, jadi job
    --    harian inilah yang menjamin tabel tidak menyimpan kunci berminggu-minggu.
    --    Aman: baris > 1 hari sudah pasti lewat jendela (KTP harian = 24 jam).
    if to_regclass('public.rate_limit') is not null then
      delete from public.rate_limit
       where jendela_mulai < now() - interval '1 day';
      get diagnostics v_rate = row_count;
    end if;
  end if;

  return jsonb_build_object(
    'batas_tanggal', v_batas,
    'hari', v_hari,
    'kandidat_kursi', v_kandidat,
    'kursi_dihapus', v_kursi,
    'sisa_kandidat', greatest(v_kandidat - v_kursi, 0),
    'kunci_lama_dihapus', v_kunci,
    'hold_kedaluwarsa_dilepas', v_hold,
    'pending_dibatalkan', v_batal,
    'rate_limit_dihapus', v_rate,
    'dijalankan', p_jalankan
  );
end;
$$;

comment on function public.bersih_harian(integer, integer, boolean) is
  'Housekeeping harian: buang kursi jadwal lama yang tak terpakai, lepas kunci kursi kedaluwarsa, tutup pesanan online yang ditinggal, buang penghitung rate_limit > 1 hari. Idempoten; default dry-run.';

-- Hanya server (service_role) yang boleh menjalankan. Anon/authenticated tidak,
-- supaya endpoint publik tidak bisa dipakai menghapus data.
revoke all on function public.bersih_harian(integer, integer, boolean) from public;
revoke all on function public.bersih_harian(integer, integer, boolean) from anon;
revoke all on function public.bersih_harian(integer, integer, boolean) from authenticated;
grant execute on function public.bersih_harian(integer, integer, boolean) to service_role;
