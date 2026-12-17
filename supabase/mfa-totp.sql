-- supabase/mfa-totp.sql — 2FA (TOTP) untuk semua akun staf/agen/syahbandar/admin.
-- Jalankan sekali di SQL Editor project REAL dan DEMO. Aman dijalankan ulang.
--
-- Tabel ini HANYA disentuh server (service role): RLS aktif TANPA policy dan
-- hak anon/authenticated dicabut, jadi browser tidak bisa membaca rahasia 2FA.
--
-- Kolom:
--   rahasia   = rahasia TOTP (base32) terenkripsi AES-256-GCM oleh server
--   cadangan  = daftar HASH kode cadangan sekali pakai (jsonb array)
--   aktif     = true setelah pendaftaran 2FA dikonfirmasi kode 6 digit
--   terakhir_dipakai = waktu terakhir kode 2FA dipakai (login / kelola)

create table if not exists public.mfa_pengguna (
  profil_id uuid primary key references public.profiles(id) on delete cascade,
  rahasia text not null,
  cadangan jsonb not null default '[]'::jsonb,
  aktif boolean not null default false,
  dibuat timestamptz not null default now(),
  terakhir_dipakai timestamptz
);

alter table public.mfa_pengguna enable row level security;

-- Tier API publik tidak boleh menyentuh tabel ini sama sekali.
revoke all on table public.mfa_pengguna from anon;
revoke all on table public.mfa_pengguna from authenticated;
grant select, insert, update, delete on table public.mfa_pengguna to service_role;
