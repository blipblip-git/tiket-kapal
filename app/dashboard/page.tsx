'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, ambilNamaPerusahaan, hapusSesiAuthLokal, kirimKeluarSesi, adalahAsisten, type Profile } from '@/lib/supabase'
import { idOperator, ambilOperatorKapal, cocokOperator } from '@/lib/tenant'
import { rekapNetPenjualan, muatPetaPenjual } from '@/lib/laporanFee'
import { ambilFeePenyewa } from '@/lib/feePenyewa'
import { formatAngka } from '@/lib/periode'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import DashboardHeader from '@/components/DashboardHeader'
import PenandaHanyaLihat from '@/components/PenandaHanyaLihat'
import MemuatPenuh from '@/components/MemuatPenuh'

/** Tanggal hari ini menurut WITA (UTC+8), bukan zona waktu browser. */
function tanggalWITA(): string {
  const now = new Date()
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** "2026-11-23" -> "Senin, 23 November 2026" tanpa bergeser karena timezone. */
function labelTanggal(tanggal: string): string {
  const cocok = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggal)
  if (!cocok) return tanggal
  const tanggalUtc = new Date(Date.UTC(Number(cocok[1]), Number(cocok[2]) - 1, Number(cocok[3])))
  return tanggalUtc.toLocaleDateString('id-ID', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC'
  })
}

/**
 * 13745000 -> "Rp.13.745.000"
 *
 * Awalan "Rp." ditulis di SETIAP angka (Sales, fee, net). Dulu hanya ada satu
 * catatan "Semua angka dalam Rp (Rupiah)" di atas tabel, jadi angkanya bisa
 * disalahartikan (mis. 95.000 dibaca 95 rupiah). Dengan awalan ini catatan
 * tersebut tidak diperlukan lagi dan kartu jadi lebih rapat.
 */
function rupiah(nilai: number): string {
  return `Rp.${formatAngka(nilai)}`
}

type PesananDashboard = {
  id: string
  is_balita: boolean | null
  kanal?: string | null
  petugas_jual?: string | null
  fee_agen?: number | null
  fee_platform?: number | null
  jadwal: {
    harga: number | null
    kapal_id: string | null
    operator_id?: string | null
  } | null
}

function DashboardAdminContent() {
  const router = useRouter()
  const inputTanggalRef = useRef<HTMLInputElement | null>(null)
  // Saklar pemilik: saat "Koneksi Penjualan Online" mati, kartu FEE ONLINE
  // disembunyikan dan potongannya tidak lagi mengurangi NET yang terlihat
  // (permintaan pemilik, 29 Des 2026). FEE AGEN & FEE PLTFRM tetap tampil.
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [namaPerusahaan, setNamaPerusahaan] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [error, setError] = useState('')
  const [totalPenjualan, setTotalPenjualan] = useState(0)
  // Potongan fee (semua POTONGAN NYATA pemilik) & NET. Aturannya sama dengan
  // Laporan Gabungan / Laporan Fee: NET = SALES − FEE AGEN − FEE PLTFRM − FEE ONLINE.
  const [totalFeeAgen, setTotalFeeAgen] = useState(0)
  const [totalFeePlatform, setTotalFeePlatform] = useState(0)
  const [totalFeeOnline, setTotalFeeOnline] = useState(0)
  const [totalNet, setTotalNet] = useState(0)
  // Jumlah penumpang dipisah: tiket dewasa (yang menghasilkan pendapatan) dan
  // balita (gratis). Angkanya harus sama dengan kolom T / BALITA di Laporan
  // Gabungan Harian, supaya admin bisa mencocokkan sendiri tanpa buka laporan.
  const [totalTiket, setTotalTiket] = useState(0)
  const [totalBalita, setTotalBalita] = useState(0)
  const [tanggal, setTanggal] = useState(() => tanggalWITA())
  // Akun asisten melihat dashboard yang sama, tetapi semua tombol dikunci.
  const [hanyaLihat, setHanyaLihat] = useState(false)

  const [teks, setTeks] = useState({
    judul_dashboard: 'Dashboard',
    sub_judul: 'Admin Utama',
    tombol_ganti_password: '🔑 Ganti Password',
    tombol_logout: 'Logout',
    menu_kapal: 'Manajemen Kapal',
    menu_jadwal: 'Manajemen Jadwal',
    menu_petugas: 'Manajemen Petugas',
    menu_agen: 'Manajemen Agen',
    menu_pengaturan: 'Pengaturan Sistem',
    menu_laporan: 'Laporan Penjualan',
    menu_analisa: 'Laporan Analisa Penjualan',
    menu_audit: 'Audit Log',
    menu_backup: 'Backup Data (Excel)',
  })

  useEffect(() => {
    let masihAktif = true
    if (!tanggal) return

    async function loadData() {
      if (reloadKey > 0) setRefreshing(true)

      const { data: textData } = await supabase
        .from('pengaturan_teks')
        .select('data_teks')
        .eq('role', 'admin_utama')
        .single()

      if (textData && textData.data_teks && masihAktif) {
        // Digabung dengan teks bawaan (bukan ditimpa) supaya menu baru seperti
        // "Asisten Admin" tetap punya label walau baris lama di database belum
        // memuat kuncinya.
        setTeks((lama) => ({ ...lama, ...(textData.data_teks as Record<string, string>) }))
      }

      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }
      if (!p) {
        router.push('/login')
        return
      }

      // Admin Utama = kelola penuh. Asisten = dashboard yang sama dalam mode
      // hanya lihat (role 'asisten' dijaga juga di database oleh
      // supabase/role-asisten.sql).
      const asisten = adalahAsisten(p)
      if (p.role !== 'admin_utama' && !asisten) {
        setError('Anda tidak punya akses ke halaman ini')
        setLoading(false)
        return
      }
      if (!masihAktif) return
      setHanyaLihat(asisten)
      setProfile(p)
      setNamaPerusahaan(await ambilNamaPerusahaan(p))

      const { data: pesananTanggal } = await supabase
        .from('pesanan')
        .select(`
          id, is_balita, kanal, petugas_jual, fee_agen, fee_platform,
          jadwal:jadwal_id!inner ( tanggal, harga, rute_asal, rute_tujuan, kapal_id, operator_id )
        `)
        .eq('status', 'paid')
        .eq('jadwal.tanggal', tanggal)

      if (!masihAktif) return

      const daftarPesanan = (pesananTanggal || []) as unknown as PesananDashboard[]
      const operatorId = idOperator(p)
      // Data lama bisa punya operator_id NULL — pemiliknya ditentukan dari kapal.
      const petaOperatorKapal = await ambilOperatorKapal(
        daftarPesanan.map((item) => item.jadwal?.kapal_id)
      )

      const milikSendiri = daftarPesanan.filter(
        (item) => item.jadwal && cocokOperator(item.jadwal, operatorId, petaOperatorKapal)
      )

      // Jumlah penumpang dipisah: tiket dewasa (menghasilkan) & balita (gratis).
      let jumlahTiket = 0
      let jumlahBalita = 0
      milikSendiri.forEach((item) => {
        if (item.is_balita) jumlahBalita += 1
        else jumlahTiket += 1
      })

      // Angka uang memakai SATU sumber aturan: rekapNetPenjualan().
      const [petaPenjual, feePemilik] = await Promise.all([muatPetaPenjual(), ambilFeePenyewa(operatorId)])
      const rekap = rekapNetPenjualan(
        milikSendiri.map((item) => ({
          is_balita: item.is_balita,
          kanal: item.kanal,
          // SALES selalu harga jadwal (harga pemilik), bukan total bayar pembeli.
          harga: Number(item.jadwal?.harga || 0),
          petugas_jual: item.petugas_jual,
          fee_agen: item.fee_agen,
          fee_platform: item.fee_platform
        })),
        {
          namaPenjual: petaPenjual.namaPenjual,
          feeAgenBawaan: petaPenjual.feeAgenBawaan,
          feeOfflinePenyewa: feePemilik.offline,
          feeOnlinePenyewa: feePemilik.online
        }
      )

      if (!masihAktif) return
      setTotalPenjualan(rekap.totalPenjualan)
      setTotalFeeAgen(Object.values(rekap.totalFeeAgen).reduce((jumlah, nilai) => jumlah + nilai, 0))
      setTotalFeePlatform(rekap.totalFeePlatform)
      setTotalFeeOnline(rekap.totalFeeOnline)
      setTotalNet(rekap.totalNet)
      setTotalTiket(jumlahTiket)
      setTotalBalita(jumlahBalita)
      setRefreshing(false)
      setLoading(false)
    }

    loadData()

    return () => {
      masihAktif = false
    }
  }, [router, reloadKey, tanggal])

  async function handleLogout() {
    // 1 akun = 1 gadget: tutup sesi perangkat di server supaya HP lain bisa
    // langsung login. Token dibaca sinkron, jadi tidak perlu ditunggu.
    if (profile) kirimKeluarSesi()
    localStorage.removeItem('petugas_session')
    localStorage.removeItem('mode_kerja')
    hapusSesiAuthLokal()
    router.push('/login')
  }

  const geserTanggal = (selisihHari: number) => {
    const cocok = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tanggal)
    const dasar = cocok
      ? new Date(Date.UTC(Number(cocok[1]), Number(cocok[2]) - 1, Number(cocok[3])))
      : new Date()
    dasar.setUTCDate(dasar.getUTCDate() + selisihHari)
    setTanggal(dasar.toISOString().slice(0, 10))
  }

  const bukaKalender = () => {
    const input = inputTanggalRef.current
    if (!input) return
    const denganPicker = input as HTMLInputElement & { showPicker?: () => void }
    if (typeof denganPicker.showPicker === 'function') {
      denganPicker.showPicker()
    } else {
      input.focus()
      input.click()
    }
  }

  // Satu kartu menu dashboard.
  // Admin Utama: kartu = tombol (bisa diklik).
  // Asisten: kartu tetap DITAMPILKAN (semua isi dashboard terlihat) tetapi
  // memakai <div>, jadi tidak ada aksi yang bisa dijalankan.
  const kartuMenu = (path: string, label: string, gaya: string, warna: string) => {
    // Kartu asisten lebih pendek (h-12): kartunya memang tidak bisa ditekan,
    // jadi target sentuh tidak perlu besar — dan dengan begitu dashboard
    // asisten tetap utuh dalam satu layar HP.
    const dasar =
      `flex items-center justify-center ${hanyaLihat ? 'h-12' : 'h-14'} md:h-24 p-1.5 md:p-2 rounded-lg text-center transition shadow-sm`
    const isi = (
      <p className={`font-bold text-[11px] leading-tight md:text-sm ${warna}`}>{label}</p>
    )

    if (hanyaLihat) {
      return (
        <div
          key={path}
          title="Mode hanya lihat — menu tidak bisa dibuka"
          className={`${dasar} ${gaya} opacity-60 cursor-not-allowed`}
        >
          {isi}
        </div>
      )
    }

    return (
      <button
        key={path}
        type="button"
        onClick={() => router.push(path)}
        className={`${dasar} ${gaya}`}
      >
        {isi}
      </button>
    )
  }

  if (loading) return <MemuatPenuh teks="Memuat dashboard..." />
  if (error) return <p className="p-6 text-red-600">Error: {error}</p>
  if (!profile) return null

  return (
    <div className={`min-h-[100dvh] w-full bg-gray-100 p-3 md:p-6 flex flex-col${hanyaLihat ? ' select-none' : ''}`}>
      <div className="max-w-4xl w-full mx-auto flex flex-col">

        {/* HEADER (Format Seragam: Nama Perusahaan / Judul / Nama) */}
        <DashboardHeader
          namaPerusahaan={namaPerusahaan || profile.nama_perusahaan || profile.nama}
          judul={`${teks.judul_dashboard} ${teks.sub_judul}`}
          subJudul={hanyaLihat ? `${profile.nama} (Asisten)` : profile.nama}
          onRefresh={() => setReloadKey((k) => k + 1)}
          refreshing={refreshing}
          aksi={
            <>
              {/* Asisten tidak boleh mengubah apa pun, termasuk password. */}
              {!hanyaLihat && (
                <button onClick={() => router.push('/ganti-password')} className="bg-gray-600 text-white px-3 py-2 rounded hover:bg-gray-700 text-xs md:text-sm font-medium whitespace-nowrap">
                  {teks.tombol_ganti_password}
                </button>
              )}
              <button onClick={handleLogout} className="bg-red-600 text-white px-3 py-2 rounded hover:bg-red-700 text-xs md:text-sm font-medium whitespace-nowrap">
                {teks.tombol_logout}
              </button>
            </>
          }
        />

        {/* Spanduk mode hanya lihat + pengunci salin/cetak (akun asisten). */}
        {hanyaLihat && <PenandaHanyaLihat nama={profile.nama} />}

        {/* KARTU PENJUALAN */}
        <div className="bg-white rounded-xl shadow-md p-3 md:p-5 mb-3 md:mb-4 flex-shrink-0 border border-gray-200">
          {/* Tanggal + tombol ‹ kalender › dipaksa SATU BARIS. Dulu memakai
              flex-wrap justify-between: label panjang membuat tombol terlipat ke
              baris kedua. Ukuran tombol di HP juga dikecilkan (h-7) supaya
              "Penjualan Jumat, 04 Desember 2026" tetap muat di layar 375px. */}
          <div className="flex flex-nowrap items-center justify-between gap-2 mb-2">
            <p className="min-w-0 text-[11px] md:text-sm text-gray-500 font-bold leading-tight">
              Penjualan {labelTanggal(tanggal)}
            </p>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => geserTanggal(-1)}
                aria-label="Hari sebelumnya"
                className="h-7 w-7 md:h-8 md:w-8 rounded border border-gray-300 bg-white text-gray-700 font-bold leading-none hover:bg-gray-50"
              >
                ‹
              </button>

              <div className="relative h-7 w-8 md:h-8 md:w-9">
                <input name="tanggal"
                  ref={inputTanggalRef}
                  type="date"
                  value={tanggal}
                  onChange={(e) => {
                    if (e.target.value) setTanggal(e.target.value)
                  }}
                  aria-label="Pilih tanggal penjualan"
                  className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
                />
                <button
                  type="button"
                  onClick={bukaKalender}
                  aria-label="Buka kalender"
                  className="h-7 w-8 md:h-8 md:w-9 rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                >
                  {/* Ikon kalender SVG (tanpa angka) — emoji 📅 selalu menampilkan "17" */}
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mx-auto h-3.5 w-3.5 md:h-4 md:w-4"
                    aria-hidden="true"
                  >
                    <rect x="3" y="4" width="18" height="18" rx="2" />
                    <path d="M16 2v4M8 2v4M3 10h18" />
                  </svg>
                </button>
              </div>

              <button
                type="button"
                onClick={() => geserTanggal(1)}
                aria-label="Hari berikutnya"
                className="h-7 w-7 md:h-8 md:w-8 rounded border border-gray-300 bg-white text-gray-700 font-bold leading-none hover:bg-gray-50"
              >
                ›
              </button>
            </div>
          </div>

          {/* Baris 1: SALES + nominal (berawalan Rp.) + (Rincian) MENEMPEL di
              kanan angka — bukan didorong ke ujung kartu.
              Baris 2: jumlah tiket & balita turun ke bawah nominal. */}
          <div>
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span className="text-[10px] md:text-xs font-bold text-gray-500 uppercase tracking-wide">Sales</span>
              <p className="text-xl md:text-3xl font-extrabold text-gray-900 whitespace-nowrap">
                {rupiah(totalPenjualan)}
              </p>
              {hanyaLihat ? (
                <span className="text-xs md:text-sm font-bold text-gray-400 whitespace-nowrap">(Rincian)</span>
              ) : (
                <button
                  type="button"
                  onClick={() => router.push(`/laporan-gabungan?mode=harian&tanggal=${tanggal}`)}
                  className="text-xs md:text-sm font-bold text-blue-700 hover:text-blue-900 hover:underline whitespace-nowrap"
                >
                  (Rincian)
                </button>
              )}
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] md:text-sm font-bold text-blue-800 whitespace-nowrap">
                {totalTiket} tiket
              </span>
              {totalBalita > 0 && (
                <span className="text-[11px] md:text-sm font-bold text-gray-500 whitespace-nowrap">
                  + {totalBalita} balita
                </span>
              )}
            </div>
          </div>

          {/* NET = SALES − FEE AGEN − FEE PLTFRM − FEE ONLINE. Semua potongan
              ditampilkan terpisah supaya admin bisa mencocokkan sendiri.
              Saat saklar "Koneksi Penjualan Online" mati, kartu FEE ONLINE
              disembunyikan dan NET kembali = SALES − AGEN − PLTFRM supaya
              angka di layar tetap menjumlah (permintaan pemilik, 29 Des 2026). */}
          <div className={`mt-2 md:mt-3 grid grid-cols-2 ${saklarOnlineAktif ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-1.5 md:gap-2`}>
            <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 md:px-3 md:py-2">
              <p className="text-[9px] md:text-[11px] font-bold text-gray-500 uppercase tracking-wide">Fee Agen</p>
              <p className="text-sm md:text-lg font-bold text-red-700 whitespace-nowrap">{rupiah(totalFeeAgen)}</p>
            </div>
            <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 md:px-3 md:py-2">
              <p className="text-[9px] md:text-[11px] font-bold text-gray-500 uppercase tracking-wide">Fee Pltfrm</p>
              <p className="text-sm md:text-lg font-bold text-red-700 whitespace-nowrap">{rupiah(totalFeePlatform)}</p>
            </div>
            {saklarOnlineAktif && (
              <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 md:px-3 md:py-2">
                <p className="text-[9px] md:text-[11px] font-bold text-gray-500 uppercase tracking-wide">Fee Online</p>
                <p className="text-sm md:text-lg font-bold text-red-700 whitespace-nowrap">{rupiah(totalFeeOnline)}</p>
              </div>
            )}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 md:px-3 md:py-2">
              <p className="text-[9px] md:text-[11px] font-bold text-emerald-700 uppercase tracking-wide">Net</p>
              <p className="text-sm md:text-lg font-extrabold text-emerald-800 whitespace-nowrap">
                {rupiah(saklarOnlineAktif ? totalNet : totalNet + totalFeeOnline)}
              </p>
            </div>
          </div>
        </div>

        {/* MENU GRID
            Urutan 9 kartu TIDAK diubah supaya Admin Utama tetap hafal posisinya.
            Akun asisten TIDAK lagi punya kartu sendiri di sini: pengelolaannya
            digabung ke dalam kartu "Manajemen Petugas" (isinya 3 jenis akun:
            petugas keberangkatan, petugas kolektor, dan asisten admin). */}
        <div className="bg-white p-2.5 md:p-6 rounded shadow flex flex-col">
          <div className="grid grid-cols-3 gap-1 md:gap-3 content-start">
            {kartuMenu('/kapal', teks.menu_kapal, 'border border-teal-200 bg-teal-50 hover:bg-teal-100', 'text-teal-800')}
            {kartuMenu('/template-jadwal', teks.menu_jadwal, 'border border-orange-200 bg-orange-50 hover:bg-orange-100', 'text-orange-800')}
            {kartuMenu('/superadmin/pusat-kontrol/admin/petugas', teks.menu_petugas, 'border border-rose-200 bg-rose-50 hover:bg-rose-100', 'text-rose-800')}
            {kartuMenu('/agen-tenant', teks.menu_agen, 'border border-purple-200 bg-purple-50 hover:bg-purple-100', 'text-purple-800')}
            {kartuMenu('/pengaturan', teks.menu_pengaturan, 'border border-gray-200 bg-gray-50 hover:bg-gray-100', 'text-gray-800')}
            {kartuMenu('/laporan-penjualan-admin', teks.menu_laporan, 'border border-blue-200 bg-blue-50 hover:bg-blue-100', 'text-blue-800')}
            {kartuMenu('/laporan-analisa', teks.menu_analisa || 'Laporan Analisa Penjualan', 'border border-cyan-200 bg-cyan-50 hover:bg-cyan-100', 'text-cyan-800')}
            {kartuMenu('/audit', teks.menu_audit, 'border border-yellow-200 bg-yellow-50 hover:bg-yellow-100', 'text-yellow-800')}
            {kartuMenu('/backup-data', teks.menu_backup || 'Backup Data (Excel)', 'border border-emerald-200 bg-emerald-50 hover:bg-emerald-100', 'text-emerald-800')}
            {/* Kartu ke-10 (ditambah 25 Des 2026): arsip PDF manifest bertanda
                tangan Syahbandar untuk kapal milik operator ini. */}
            {kartuMenu('/approval-manifest', 'Approval Manifest', 'border border-indigo-200 bg-indigo-50 hover:bg-indigo-100', 'text-indigo-800')}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function DashboardAdminPage() {
  return (
    <Suspense fallback={<MemuatPenuh teks="Memuat dashboard..." />}>
      <DashboardAdminContent />
    </Suspense>
  )
}