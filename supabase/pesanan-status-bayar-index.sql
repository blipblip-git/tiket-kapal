-- ============================================================================
-- Index untuk kartu "Kas & Pendapatan" / laporan kas
-- (docs/RENCANA-LAPORAN-KAS.md butir C1).
--
-- Halaman yang memakai: /laporan (kartu Kas & Pendapatan) dan
-- /laporan-belum-jatuh-tempo — keduanya menyaring `status = 'paid'` lalu
-- `waktu_bayar` pada satu hari WITA, atau `jadwal.tanggal` > hari ini.
--
-- Status: SUDAH dijalankan di project DEMO (12 Des 2026).
--         REAL BELUM — jalankan skrip ini di SQL Editor project REAL.
-- Aman dijalankan berulang (if not exists), tidak mengubah data.
-- ============================================================================

create index if not exists idx_pesanan_status_bayar
  on public.pesanan (status, waktu_bayar);

-- Cek hasil: harus muncul satu baris berisi
--   idx_pesanan_status_bayar | CREATE INDEX idx_pesanan_status_bayar ON public.pesanan USING btree (status, waktu_bayar)
select indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename = 'pesanan'
  and indexname = 'idx_pesanan_status_bayar';
