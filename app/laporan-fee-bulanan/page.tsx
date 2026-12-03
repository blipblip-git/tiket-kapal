'use client'

// app/laporan-fee-bulanan/page.tsx
// Halaman lama. Laporan Fee Bulanan sekarang jadi SATU halaman dengan Harian
// (/laporan-fee-harian, toggle Harian/Bulanan), jadi file ini hanya meneruskan
// parameter lama (?lokasi= / ?saya=1&bulan=YYYY-MM) supaya tautan & bookmark
// yang sudah beredar tetap membuka laporan yang benar.
import { Suspense, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import MemuatPenuh from '@/components/MemuatPenuh'

function AlihkanKeFeeBulanan() {
  const router = useRouter()
  const searchParams = useSearchParams()

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('mode', 'bulanan')
    router.replace(`/laporan-fee-harian?${params.toString()}`)
  }, [router, searchParams])

  return <MemuatPenuh />
}

export default function LaporanFeeBulananPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <AlihkanKeFeeBulanan />
    </Suspense>
  )
}
