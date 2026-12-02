'use client'

// lib/useJagaHari.ts
// Hook "jaga hari": memberi tahu halaman saat TANGGAL WITA berganti (tengah
// malam) atau saat tab kembali aktif setelah lama tersembunyi/dimatikan.
//
// Tanpa ini, tab loket/agen yang dibiarkan terbuka semalaman tetap memakai
// tanggal kemarin sampai ada yang menekan reload manual. Sekarang tanggal
// dihitung ulang tiap menit (tanpa request jaringan) dan data dimuat ulang
// hanya ketika benar-benar berubah.

import { useEffect, useRef } from 'react'
import { tanggalWITA } from './hariIni'

type OpsiJagaHari = {
  /** Dipanggil SEKALI saat tanggal WITA berganti (mis. 00:00 tengah malam). */
  saatGantiHari?: (tanggalBaru: string) => void
  /** Dipanggil saat tab kembali terlihat setelah tersembunyi minimal `jedaAktifMs`. */
  saatAktifKembali?: (tanggalHariIni: string) => void
  /** Jarak pemeriksaan tanggal. Default 60 detik. */
  intervalMs?: number
  /** Lama minimal tab tersembunyi sebelum `saatAktifKembali` dijalankan. Default 5 menit. */
  jedaAktifMs?: number
}

export function useJagaHari(opsi: OpsiJagaHari) {
  const opsiRef = useRef(opsi)
  const intervalMs = opsi.intervalMs ?? 60_000
  const jedaAktifMs = opsi.jedaAktifMs ?? 5 * 60_000

  // Selalu pakai callback terbaru tanpa memasang ulang listener.
  useEffect(() => {
    opsiRef.current = opsi
  }, [opsi])

  useEffect(() => {
    if (typeof window === 'undefined') return

    let tanggalTerakhir = tanggalWITA()
    let saatTersembunyi: number | null = null

    const periksaTanggal = () => {
      const sekarang = tanggalWITA()
      if (sekarang === tanggalTerakhir) return
      tanggalTerakhir = sekarang
      opsiRef.current.saatGantiHari?.(sekarang)
    }

    const saatTerlihat = () => {
      if (document.visibilityState !== 'visible') return

      const tersembunyiSelama = saatTersembunyi === null ? 0 : Date.now() - saatTersembunyi
      saatTersembunyi = null

      // Cek tanggal dulu: kalau sudah ganti hari, itu yang paling penting.
      const sebelum = tanggalTerakhir
      periksaTanggal()
      if (tanggalTerakhir !== sebelum) return

      if (tersembunyiSelama >= jedaAktifMs) {
        opsiRef.current.saatAktifKembali?.(tanggalTerakhir)
      }
    }

    const saatTersembunyiHandler = () => {
      if (document.visibilityState === 'hidden') saatTersembunyi = Date.now()
    }

    const timer = window.setInterval(periksaTanggal, intervalMs)
    document.addEventListener('visibilitychange', saatTerlihat)
    document.addEventListener('visibilitychange', saatTersembunyiHandler)
    window.addEventListener('focus', saatTerlihat)

    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', saatTerlihat)
      document.removeEventListener('visibilitychange', saatTersembunyiHandler)
      window.removeEventListener('focus', saatTerlihat)
    }
  }, [intervalMs, jedaAktifMs])
}
