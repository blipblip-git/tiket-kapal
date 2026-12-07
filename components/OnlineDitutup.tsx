'use client'

// components/OnlineDitutup.tsx
//
// Tirai penjualan online. Selama saklar `online_aktif` dimatikan pemilik
// (Pusat Kendali Lintasair), halaman etalase publik (/pilih-jadwal) dan form
// pemesanan (/form) menampilkan pemberitahuan ini dan tidak bisa dipakai.
//
// Server tetap menjadi penjaga utama: /api/publik/pesan menolak pesanan baru
// walau tirai ini dilewati (mis. lewat tautan langsung / API).

import Link from 'next/link'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'

export default function OnlineDitutup() {
  const { onlineAktif, onlineSejak, muat } = useSaklarPlatform()

  // Belum terbaca / masih tersambung -> tidak menutup apa pun.
  if (!muat || onlineAktif) return null

  const sejak = onlineSejak
    ? new Date(onlineSejak).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''

  return (
    <div className="fixed inset-0 z-[90] bg-white flex items-center justify-center p-5 print:hidden">
      <div className="max-w-md w-full text-center">
        <div className="text-5xl mb-4">🎫</div>
        <h1 className="text-lg md:text-xl font-bold text-gray-900 mb-3">
          Penjualan Tiket Online Ditutup Sementara
        </h1>
        <p className="text-sm text-gray-600 leading-relaxed mb-2">
          Pembelian tiket lewat web sedang diputus sementara. Silakan beli tiket di{' '}
          <b>loket pelabuhan</b> atau melalui <b>agen resmi</b> terdekat.
        </p>
        {sejak && <p className="text-xs text-gray-400 mb-4">Ditutup sejak {sejak}</p>}

        <div className="flex flex-col gap-2 mt-5">
          <Link
            href="/"
            className="w-full bg-aqua-tua text-white py-3 rounded-lg font-bold hover:bg-aqua-gelap transition"
          >
            Kembali ke Beranda
          </Link>
          <Link
            href="/cek-tiket"
            className="w-full bg-gray-100 text-gray-700 py-3 rounded-lg font-bold hover:bg-gray-200 transition"
          >
            Cek Tiket yang Sudah Dibeli
          </Link>
        </div>

        <p className="text-[11px] text-gray-400 mt-5">
          Tiket yang sudah dibeli tetap berlaku dan bisa dicetak ulang di loket.
        </p>
      </div>
    </div>
  )
}
