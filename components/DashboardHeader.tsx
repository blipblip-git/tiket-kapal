import React from 'react'
import SpinWarna from '@/components/SpinWarna'

// components/DashboardHeader.tsx
// Kepala dashboard yang dipakai SEMUA role (admin utama, agen, petugas
// keberangkatan) supaya seragam di HP maupun desktop.
//
// Susunan yang diminta pemilik (4 Des 2026) dan sekarang dipakai:
//
//   PT SADEWA GEMILANG INDUSTRI                        (ikon refresh)
//   Dashboard Admin Utama
//   Sadewa
//   [Ganti Password] [Logout]
//
// • Ikon refresh menempel di POJOK KANAN ATAS kartu (absolute), tidak lagi ikut
//   berbaris bersama tombol lain — dulu refresh/ganti password/logout berjejer
//   satu baris sehingga di HP memakan tinggi dan tombol aksi terdorong ke kanan.
// • Tombol aksi turun ke bawah nama dan RATA KIRI, jadi kartu terlihat rapat.
// • Padding kartu lebih kecil (p-3) supaya semua kartu di dashboard tetap utuh
//   dalam satu layar HP tanpa perlu di-scroll.
type DashboardHeaderProps = {
  namaPerusahaan: string
  judul: string
  subJudul?: string
  aksi?: React.ReactNode
  onRefresh?: () => void
  refreshing?: boolean
}

export default function DashboardHeader({ namaPerusahaan, judul, subJudul, aksi, onRefresh, refreshing }: DashboardHeaderProps) {
  return (
    <div className="relative bg-white p-3 md:p-4 rounded-xl shadow-md border border-gray-100 mb-3 md:mb-4 flex-shrink-0">
      {/* Ikon refresh: selalu di pojok kanan atas kartu. */}
      {onRefresh && (
        <button
          onClick={onRefresh}
          disabled={refreshing}
          title="Muat ulang data"
          aria-label="Muat ulang data"
          className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded border border-gray-300 bg-gray-100 text-gray-700 shadow-sm hover:bg-gray-200 disabled:opacity-50"
        >
          {refreshing ? (
            <SpinWarna ukuran={16} />
          ) : (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          )}
        </button>
      )}

      {/* pr-10 = ruang untuk ikon refresh supaya judul tidak menabraknya. */}
      <div className="min-w-0 pr-10">
        <p className="text-[10px] md:text-[11px] font-bold uppercase tracking-wide text-gray-500 truncate leading-tight">
          {namaPerusahaan}
        </p>
        <h1 className="text-base md:text-xl font-bold text-gray-900 leading-tight mt-0.5 break-words">{judul}</h1>
        {subJudul && <p className="text-xs md:text-sm text-gray-600 mt-0.5 font-medium break-words leading-tight">{subJudul}</p>}
      </div>

      {/* Tombol aksi: baris sendiri, RATA KIRI di bawah nama. */}
      {aksi && (
        <div className="mt-2 flex items-center justify-start gap-2 flex-wrap [&>button]:whitespace-nowrap">
          {aksi}
        </div>
      )}
    </div>
  )
}
