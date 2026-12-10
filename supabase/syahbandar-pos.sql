-- =====================================================================
-- AKUN SYAHBANDAR PER DAERAH (POS) — TIKET KAPAL
--
-- Sejak revisi ini, satu akun Syahbandar hanya membuka manifest SATU daerah
-- (profiles.lokasi). Akun dibuat/diubah Superadmin di:
--   Pusat Kontrol -> Akun Syahbandar
--
-- PENTING: berkas ini TIDAK mengubah struktur tabel dan TIDAK menghapus data.
-- Semua isinya SELECT saja. Alasannya:
--   * kolom public.profiles.lokasi sudah ada sejak lama (dipakai agen/petugas),
--     jadi TIDAK perlu migrasi skema -> REAL dan DEMO otomatis berperilaku sama.
--   * mengisi daerah per akun TIDAK bisa diotomatiskan: hanya pemilik platform
--     yang tahu akun mana memegang daerah mana. Isi lewat halaman Superadmin.
--
-- Kenapa akun per daerah penting: /syahbandar membaca profiles.lokasi akun yang
-- login dan mengunci halaman ke daerah itu. Akun lama dengan lokasi NULL tetap
-- bebas memilih semua daerah (perilaku lama) supaya tidak ada manifest yang
-- tiba-tiba kosong saat transisi.
--
-- Jalankan berkas ini di Supabase SQL Editor project REAL **dan** DEMO, lalu
-- bandingkan hasilnya supaya tidak ada perbedaan yang membingungkan petugas
-- (mereka belajar di DEMO).
-- =====================================================================

-- 1. Semua akun Syahbandar + daerah tugasnya.
select
  nama,
  coalesce(nullif(btrim(lokasi), ''), '(belum diisi — semua daerah)') as daerah_tugas,
  unit,
  coalesce(aktif, true) as aktif,
  case when password_hash is not null then 'hash'
       when password_plain is not null then 'plaintext (lama)'
       else 'belum punya password' end as jenis_password
from public.profiles
where role = 'syahbandar'
order by daerah_tugas, nama;

-- 2. Akun yang BELUM punya daerah tugas (harus segera diisi di Superadmin).
--    Selama kosong, akun itu masih bisa membuka manifest semua daerah.
select nama, unit, coalesce(aktif, true) as aktif, created_at
from public.profiles
where role = 'syahbandar'
  and (lokasi is null or btrim(lokasi) = '')
order by created_at;

-- 3. Daerah yang punya lebih dari satu akun aktif.
--    Boleh, TETAPI password antar akun wajib berbeda — login Syahbandar hanya
--    memakai password, jadi password kembar akan memunculkan pilihan nama.
select
  btrim(lokasi) as daerah,
  count(*) as jumlah_akun_aktif,
  string_agg(nama, ', ' order by nama) as daftar_akun
from public.profiles
where role = 'syahbandar'
  and coalesce(aktif, true)
  and lokasi is not null
  and btrim(lokasi) <> ''
group by btrim(lokasi)
having count(*) > 1
order by daerah;

-- 4. Pastikan nama daerah pada akun benar-benar ada di Master Rute (Daerah),
--    supaya halaman /syahbandar menemukan rute/jadwal untuk daerah tersebut.
--    Kalau ada baris di sini, perbaiki ejaannya di Superadmin (mis. "Tj. Selor"
--    -> "Tanjung Selor"), jangan mengubah Master Rute.
with daerah_akun as (
  select distinct btrim(p.lokasi) as daerah
  from public.profiles p
  where p.role = 'syahbandar'
    and p.lokasi is not null
    and btrim(p.lokasi) <> ''
),
daerah_master as (
  select distinct btrim(nama_kota) as daerah from public.master_kota
  union
  select distinct btrim(rute_asal) from public.master_rute where rute_asal is not null
  union
  select distinct btrim(rute_tujuan) from public.master_rute where rute_tujuan is not null
)
select a.daerah as daerah_akun_yang_tidak_ada_di_master
from daerah_akun a
left join daerah_master m on lower(m.daerah) = lower(a.daerah)
where m.daerah is null
order by 1;
