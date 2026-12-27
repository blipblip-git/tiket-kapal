'use client'

// JALUR LAMA. Halaman pembayaran agen sekarang SATU saja:
// /superadmin/pusat-kontrol/pembayaran (dengan ?kanal=agen|petugas).
// Berkas ini dulu salinan terpisah 235 baris yang tidak pernah ditaut dari
// mana pun, jadi perbaikannya selalu ketinggalan (mis. `if (!profile) return
// null` → layar putih). Sekarang ia hanya mengalihkan ke halaman utama.

import { useEffect, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import MemuatPenuh from '@/components/MemuatPenuh'

function PengalihPembayaranAgen() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const pesanan = searchParams.get('pesanan')

  useEffect(() => {
    const q = new URLSearchParams()
    if (pesanan) q.set('pesanan', pesanan)
    q.set('kanal', 'agen')
    router.replace(`/superadmin/pusat-kontrol/pembayaran?${q.toString()}`)
  }, [pesanan, router])

  return <MemuatPenuh />
}

export default function PembayaranAgenLamaPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <PengalihPembayaranAgen />
    </Suspense>
  )
}
