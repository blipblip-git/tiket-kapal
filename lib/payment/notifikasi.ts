// lib/payment/notifikasi.ts
// Satu pintu penerapan "kabar pembayaran" (webhook gateway atau cek status
// manual) ke tabel tagihan + pesanan + kursi.
//
// Kenapa dikumpulkan: webhook Midtrans dan endpoint status publik harus
// mengambil keputusan yang SAMA untuk paid / expired / gagal / refund. Semua
// penulisan lewat RPC atomik (supabase/midtrans-langkah2.sql) supaya aman
// kalau notifikasi datang dobel atau bersamaan dengan pembeli menutup halaman.
//
// Hanya untuk SERVER (service role).

import type { SupabaseClient } from '@supabase/supabase-js'
import { batalkanTagihan, tandaiLunasTagihan, type HasilStatusTagihan } from './layanan'
import type { StatusPembayaran } from './types'

export type KabarPembayaran = {
  /** kode_bayar = order_id yang dikirim ke gateway. */
  kodeBayar: string
  status: StatusPembayaran
  pgRef?: string | null
  mdrAktual?: number | null
  paidAt?: string | null
  sumber: 'webhook' | 'cek-status'
}

export type HasilKabar = {
  /** Nama aksi yang dijalankan, untuk dicatat di webhook_event.hasil. */
  aksi: string
  status: string
  duplikat?: boolean
  rincian?: HasilStatusTagihan | null
}

export async function terapkanStatusTagihan(
  admin: SupabaseClient,
  kabar: KabarPembayaran
): Promise<HasilKabar> {
  if (kabar.status === 'paid') {
    const rincian = await tandaiLunasTagihan(admin, kabar.kodeBayar, {
      pgRef: kabar.pgRef || null,
      mdrAktual: kabar.mdrAktual ?? null,
      paidAt: kabar.paidAt || null,
    })
    return {
      aksi: 'tandai_lunas',
      status: String(rincian.status || 'paid'),
      duplikat: Boolean(rincian.duplikat),
      rincian,
    }
  }

  if (kabar.status === 'expired' || kabar.status === 'gagal') {
    const rincian = await batalkanTagihan(admin, kabar.kodeBayar, kabar.status)
    return {
      aksi: `batalkan_${kabar.status}`,
      status: String(rincian.status || kabar.status),
      duplikat: Boolean(rincian.duplikat),
      rincian,
    }
  }

  if (kabar.status === 'refund') {
    // Uang sudah diterima lalu dikembalikan (refund/chargeback): TIDAK ditangani
    // otomatis. Status tagihan dibiarkan `paid` supaya laporan tidak bohong;
    // admin menindaklanjuti manual.
    return { aksi: 'refund_manual', status: 'refund', rincian: null }
  }

  // pending: belum ada uang masuk, tidak ada yang ditulis.
  return { aksi: 'tidak_ada_perubahan', status: 'pending', rincian: null }
}
