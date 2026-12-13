'use client'

// app/dashboard-superadmin/penerimaan-fee/page.tsx
// KHUSUS SUPERADMIN: Fee Platform sekarang diatur PER PENYEWA (fee_online &
// fee_offline di akun Admin Utama masing-masing penyewa), BUKAN satu tarif
// global pengaturan_platform. Halaman ini untuk mengatur fee tiap penyewa dan
// melihat penerimaannya (angka diambil dari snapshot `pesanan.fee_platform`).
import { useEffect, useState, Suspense } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { petaFeePenyewa, simpanFeePenyewa, type FeePenyewaProfil } from '@/lib/feePenyewa'
import { muatLaporanFeePlatform } from '@/lib/laporanFee'
import { bulanSekarang, formatAngka, labelBulan } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'

type Isian = { online: string; offline: string }

type RingkasPenyewa = {
  nama: string
  tiketOffline: number
  feeOffline: number
  tiketOnline: number
  feeOnline: number
}

export default function PenerimaanFeePage() {
  return (
    <Suspense fallback={<MemuatPenuh gelap />}>
      <PenerimaanFeeContent />
    </Suspense>
  )
}


function PenerimaanFeeContent() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pesan, setPesan] = useState('')
  const [penyewa, setPenyewa] = useState<FeePenyewaProfil[]>([])
  const [isian, setIsian] = useState<{ [id: string]: Isian }>({})
  const [sedangSimpan, setSedangSimpan] = useState('')
  const [ringkas, setRingkas] = useState<{ [id: string]: RingkasPenyewa }>({})
  const [total, setTotal] = useState({
    tiketOffline: 0,
    feeOffline: 0,
    tiketOnline: 0,
    feeOnline: 0
  })

  const bulanAktif = bulanSekarang()

  const muatRingkasan = async () => {
    const offline = await muatLaporanFeePlatform({ mode: 'bulanan', bulan: bulanAktif, kanal: 'offline' })
    const online = await muatLaporanFeePlatform({ mode: 'bulanan', bulan: bulanAktif, kanal: 'online' })

    const peta: { [id: string]: RingkasPenyewa } = {}
    const pastikan = (operatorId: string, nama: string) => {
      if (!peta[operatorId]) {
        peta[operatorId] = { nama, tiketOffline: 0, feeOffline: 0, tiketOnline: 0, feeOnline: 0 }
      }
      return peta[operatorId]
    }

    offline.blok.forEach((b) => {
      const r = pastikan(b.operatorId, b.namaPenyewa)
      r.tiketOffline += b.tiket
      r.feeOffline += b.total
    })
    online.blok.forEach((b) => {
      const r = pastikan(b.operatorId, b.namaPenyewa)
      r.tiketOnline += b.tiket
      r.feeOnline += b.total
    })

    setRingkas(peta)
    setTotal({
      tiketOffline: offline.totalTiket,
      feeOffline: offline.totalFee,
      tiketOnline: online.totalTiket,
      feeOnline: online.totalFee
    })
  }

  useEffect(() => {
    async function loadData() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        setError(
          'Sesi Superadmin tidak ditemukan di browser ini. Supabase hanya menyimpan satu sesi login per browser, ' +
          'jadi login Admin Utama / agen / petugas di browser yang sama menimpa sesi Superadmin. Login Superadmin lagi, ' +
          'atau pakai jendela incognito terpisah khusus Superadmin.'
        )
        setLoading(false)
        return
      }

      // Akun staf memakai Supabase Auth terpisah (profiles.auth_user_id), jadi
      // yang muncul di sini bisa saja sesi staf — bukan Superadmin.
      type ProfilSesi = { id: string; role: string | null; nama: string | null; nama_perusahaan: string | null }
      const kolomProfil = 'id, role, nama, nama_perusahaan'

      const { data: langsung } = await supabase
        .from('profiles')
        .select(kolomProfil)
        .eq('id', user.id)
        .maybeSingle()

      let profil = (langsung as ProfilSesi | null) || null
      if (!profil) {
        const { data: viaAuth } = await supabase
          .from('profiles')
          .select(kolomProfil)
          .eq('auth_user_id', user.id)
          .maybeSingle()
        profil = (viaAuth as ProfilSesi | null) || null
      }

      if ((profil?.role || '').trim().toLowerCase() !== 'superadmin') {
        const siapa = profil
          ? `${String(profil.nama_perusahaan || profil.nama || 'akun lain').trim()} (role ${profil.role || '-'})`
          : 'akun lain'
        setError(
          `Browser ini sedang login sebagai ${siapa}, bukan Superadmin. ` +
          'Disimpan hanya satu sesi per browser: logout dulu, lalu login Superadmin untuk membuka halaman ini.'
        )
        setLoading(false)
        return
      }

      const daftar = await petaFeePenyewa()
      setPenyewa(daftar)

      const awal: { [id: string]: Isian } = {}
      daftar.forEach((row) => {
        awal[row.id] = { online: String(row.online), offline: String(row.offline) }
      })
      setIsian(awal)

      await muatRingkasan()
      setLoading(false)
    }
    loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router])

  const simpan = async (operatorId: string) => {
    setSedangSimpan(operatorId)
    setPesan('')
    const nilai = isian[operatorId] || { online: '0', offline: '0' }
    const online = Math.max(0, Math.round(Number(nilai.online) || 0))
    const offline = Math.max(0, Math.round(Number(nilai.offline) || 0))

    const hasil = await simpanFeePenyewa(operatorId, { online, offline })
    if (hasil) {
      setPesan(hasil)
    } else {
      setPenyewa((lama) => lama.map((row) => (
        row.id === operatorId ? { ...row, online, offline } : row
      )))
      setPesan('Fee penyewa tersimpan. Transaksi berikutnya memakai nilai baru.')
      await muatRingkasan()
    }
    setSedangSimpan('')
  }


  if (loading) return <MemuatPenuh gelap />
  if (error) {
    return (
      <div className="min-h-screen bg-gray-900 p-6 text-white flex items-center justify-center">
        <div className="w-full max-w-lg bg-red-950 border border-red-800 rounded-xl p-5">
          <p className="text-sm font-bold text-red-200">Akses ditolak</p>
          <p className="text-xs text-red-100 mt-2 leading-relaxed">{error}</p>
          <button
            onClick={() => router.push('/superadmin')}
            className="mt-4 bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded text-xs font-bold"
          >
            Login Superadmin
          </button>
        </div>
      </div>
    )
  }

  const daftarRingkas = Object.entries(ringkas)

  return (
    <div className="min-h-screen bg-gray-900 p-6 text-white">
      <div className="max-w-4xl mx-auto">

        <div className="flex justify-between items-center mb-6 bg-red-950 border border-red-800 p-5 rounded-xl">
          <div>
            <h1 className="text-2xl font-bold">Penerimaan Fee Real</h1>
            <p className="text-sm text-red-200">
              Fee platform per penyewa: offline (petugas &amp; agen) dan online (web).
            </p>
          </div>
          <button onClick={() => router.push('/dashboard-superadmin')} className="text-sm bg-gray-800 text-white px-3 py-2 rounded hover:bg-gray-700 border border-gray-700 font-bold">
            &larr; Kembali
          </button>
        </div>

        {/* FEE PER PENYEWA (BUKAN TARIF GLOBAL) */}
        <div className="bg-gray-800 border border-gray-700 rounded-xl p-5 mb-6">
          <div className="flex items-center gap-3 mb-3">
            <div className="text-3xl">💵</div>
            <div className="flex-1 min-w-[220px]">
              <p className="text-sm font-bold text-white">Fee Platform per Penyewa</p>
              <p className="text-xs text-gray-400">
                Tiap penyewa punya 2 angka sendiri. Penjualan online <span className="font-bold text-red-300">tidak</span> ditambah tarif offline.
              </p>
            </div>
          </div>

          {penyewa.length === 0 ? (
            <p className="text-sm text-gray-300">Belum ada penyewa terdaftar.</p>
          ) : (
            <div className="space-y-2">
              {penyewa.map((row) => {
                const nilai = isian[row.id] || { online: '0', offline: '0' }
                return (
                  <div key={row.id} className="bg-gray-900 border border-gray-700 rounded-lg px-3 py-2 flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[150px]">
                      <p className="text-sm font-bold text-white">{row.nama}</p>
                      <p className="text-[11px] text-gray-400">
                        Berlaku: offline {formatAngka(row.offline)} &bull; online {formatAngka(row.online)} / tiket dewasa
                      </p>
                    </div>

                    <label className="text-[11px] text-gray-400">
                      Offline
                      <input name="offline"
                        type="number"
                        min={0}
                        step={500}
                        value={nilai.offline}
                        onChange={(e) => setIsian({ ...isian, [row.id]: { ...nilai, offline: e.target.value } })}
                        className="block w-24 border border-gray-600 bg-gray-800 text-white rounded px-2 py-1 text-sm mt-0.5"
                      />
                    </label>

                    <label className="text-[11px] text-gray-400">
                      Online
                      <input name="online"
                        type="number"
                        min={0}
                        step={500}
                        value={nilai.online}
                        onChange={(e) => setIsian({ ...isian, [row.id]: { ...nilai, online: e.target.value } })}
                        className="block w-24 border border-gray-600 bg-gray-800 text-white rounded px-2 py-1 text-sm mt-0.5"
                      />
                    </label>

                    <button
                      onClick={() => simpan(row.id)}
                      disabled={sedangSimpan === row.id}
                      className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-3 py-1.5 rounded text-xs font-bold self-end"
                    >
                      {sedangSimpan === row.id ? <SpinTombol teks="Menyimpan..." /> : 'Simpan'}
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {pesan && <p className="mt-3 text-xs text-green-300">{pesan}</p>}
          <p className="mt-3 text-[11px] text-gray-400">
            Aturan: Fee offline <span className="font-bold">memotong</span> penjualan pemilik (Net = Total Penjualan - Fee Agen - Fee Offline).
            Fee online <span className="font-bold">ditambahkan</span> ke harga yang dibayar pembeli, jadi tidak memotong net pemilik.
            Isi 0 kalau penyewa memang tanpa fee.
          </p>
        </div>


        {/* RINGKASAN BULAN INI (PER PENYEWA) */}
        <div className="bg-gray-800 border border-red-800 rounded-xl p-5 mb-6">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <p className="text-sm font-bold text-white">Fee {labelBulan(bulanAktif)}</p>
            <p className="text-[11px] text-gray-400 ml-auto">Semua angka dalam Rp (Rupiah)</p>
          </div>

          {daftarRingkas.length === 0 ? (
            <p className="text-sm text-gray-300">Belum ada penjualan pada bulan ini.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs md:text-sm">
                <thead className="text-gray-400">
                  <tr>
                    <th className="text-left py-1 pr-2">Penyewa</th>
                    <th className="text-right py-1 px-2">Tiket Offline</th>
                    <th className="text-right py-1 px-2">Fee Offline</th>
                    <th className="text-right py-1 px-2">Tiket Online</th>
                    <th className="text-right py-1 pl-2">Fee Online</th>
                  </tr>
                </thead>
                <tbody>
                  {daftarRingkas.map(([id, row]) => (
                    <tr key={id} className="border-t border-gray-700">
                      <td className="py-1.5 pr-2 font-bold text-white">{row.nama}</td>
                      <td className="py-1.5 px-2 text-right text-gray-300">{row.tiketOffline}</td>
                      <td className="py-1.5 px-2 text-right text-red-300">{formatAngka(row.feeOffline)}</td>
                      <td className="py-1.5 px-2 text-right text-gray-300">{row.tiketOnline}</td>
                      <td className="py-1.5 pl-2 text-right text-amber-300">{formatAngka(row.feeOnline)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-red-800 font-bold">
                    <td className="py-1.5 pr-2 text-white">TOTAL</td>
                    <td className="py-1.5 px-2 text-right text-white">{total.tiketOffline}</td>
                    <td className="py-1.5 px-2 text-right text-red-300">{formatAngka(total.feeOffline)}</td>
                    <td className="py-1.5 px-2 text-right text-white">{total.tiketOnline}</td>
                    <td className="py-1.5 pl-2 text-right text-amber-300">{formatAngka(total.feeOnline)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <p className="mt-2 text-[11px] text-gray-400">
            Fee offline = potongan penjualan pemilik. Fee online = biaya admin yang dibayar pembeli (pendapatan platform, bukan potongan pemilik).
            Nilai dibekukan di setiap transaksi; transaksi lama tanpa catatan fee dihitung memakai fee penyewa yang berlaku sekarang.
          </p>
          <p className="mt-1 text-[11px] text-amber-200">
            Catatan: tiket dihitung menurut <span className="font-bold">tanggal keberangkatan</span> untuk seluruh bulan ini, bukan tanggal pembelian.
            Jadi total tiket di sini bisa lebih banyak daripada laporan harian 1 tanggal (contoh: tiket yang berangkat 25 Desember ikut terhitung walau dibeli 25 November).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <button
            onClick={() => router.push('/dashboard-superadmin/penerimaan-fee/harian?kanal=offline')}
            className="bg-red-950 p-8 rounded-xl border border-red-800 hover:bg-red-900 transition text-left flex flex-col items-start h-44 justify-center"
          >
            <div className="text-4xl mb-3">📅</div>
            <h2 className="text-lg font-bold text-white mb-1">Laporan Fee Harian</h2>
            <p className="text-xs text-red-200">Fee platform per jam &amp; kapal untuk 1 tanggal (offline / online).</p>
          </button>

          <button
            onClick={() => router.push('/dashboard-superadmin/penerimaan-fee/bulanan?kanal=offline')}
            className="bg-red-950 p-8 rounded-xl border border-red-800 hover:bg-red-900 transition text-left flex flex-col items-start h-44 justify-center"
          >
            <div className="text-4xl mb-3">🗓️</div>
            <h2 className="text-lg font-bold text-white mb-1">Laporan Fee Bulanan</h2>
            <p className="text-xs text-red-200">Fee platform per tanggal &amp; kapal dalam 1 bulan (offline / online).</p>
          </button>

          <button
            onClick={() => router.push('/dashboard-superadmin/penerimaan-fee/demo')}
            className="md:col-span-2 bg-amber-950 p-8 rounded-xl border border-amber-800 hover:bg-amber-900 transition text-left flex flex-col items-start h-44 justify-center"
          >
            <div className="text-4xl mb-3">🧪</div>
            <h2 className="text-lg font-bold text-white mb-1">Penerimaan Fee Demo</h2>
            <p className="text-xs text-amber-200">
              Fee dari database demo. <span className="font-bold">SIMULASI — bukan pendapatan nyata.</span>
            </p>
          </button>
        </div>
      </div>
    </div>
  )
}

