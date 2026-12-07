// lib/useSaklarPlatform.ts
//
// Hook React untuk membaca SAKLAR TAMPILAN (fee platform & penjualan online).
// Nilai & cache-nya ada di lib/saklarPlatform.ts — file itu sengaja bebas React
// supaya bisa dipakai route server, sedangkan hook di sini hanya diimpor
// komponen client ("use client").
//
// Selama `muat` masih false, pemanggil WAJIB memperlakukan saklar sebagai
// MENYALA supaya laporan tidak berkedip tersembunyi lalu muncul lagi.

'use client'

import { useEffect, useState } from 'react'
import {
  muatSaklarPlatform,
  pantauSaklarPlatform,
  saklarSiap,
  saklarTersimpan,
  type SaklarPlatform,
} from '@/lib/saklarPlatform'

/** Nilai saklar + penanda `muat` (false = masih dibaca dari database). */
export function useSaklarPlatform(): SaklarPlatform & { muat: boolean } {
  const [nilai, setNilai] = useState<SaklarPlatform>(() => saklarTersimpan())
  const [muat, setMuat] = useState<boolean>(() => saklarSiap())

  useEffect(() => {
    let hidup = true

    const lepas = pantauSaklarPlatform((baru) => {
      if (!hidup) return
      setNilai(baru)
      setMuat(true)
    })

    muatSaklarPlatform()
      .then((baru) => {
        if (!hidup) return
        setNilai(baru)
        setMuat(true)
      })
      .catch(() => {
        if (hidup) setMuat(true)
      })

    return () => {
      hidup = false
      lepas()
    }
  }, [])

  return { ...nilai, muat }
}

export default useSaklarPlatform
