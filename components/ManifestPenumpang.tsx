'use client'

// components/ManifestPenumpang.tsx
// Tampilan manifest penumpang yang dipakai bersama oleh:
//   - /syahbandar (portal syahbandar)
//   - /superadmin/pusat-kontrol/syahbandar
//   - /superadmin/pusat-kontrol/admin/manifest
//   - /pusat-laporan-keberangkatan & /superadmin/pusat-kontrol/petugas/laporan
//     (lewat components/ManifestKeberangkatan.tsx)
//
// Format baru (permintaan Syahbandar + admin):
//   No | Nama | L/P/B | No Tiket | No Telp | Scan Tiket
// dengan kepala manifest: tanggal, pelabuhan asal/tujuan, kapal, nomor voy,
// operator, kapten, ABK, dan rekap Dewasa/Balita.
//
// Tanda tangan (Dibuat di / Kapten Kapal / Diperiksa-Diketahui Oleh) dicetak
// menempel di DASAR lembar halaman terakhir, dengan garis pendek (sepanjang
// teks jabatan) supaya formulirnya rapi.

import { formatNomorHalaman } from '@/lib/laporanCetak'
import { maskNikLayar, maskNikCetak } from '@/lib/nik'
import TombolNikAsli from '@/components/TombolNikAsli'

/** Teks jabatan di bawah garis tanda tangan; juga jadi patokan panjang garis. */
const JABATAN_TTD = 'Petugas Syahbandar / KSOP'

export type BarisManifest = {
  id: string
  nama: string
  jenis_kelamin: string | null
  kode_tiket: string
  /** Kode tiket orang tua untuk baris balita (balita memakai tiket induknya). */
  kode_induk: string | null
  nomor_hp: string | null
  is_balita: boolean
  /** true = ANAK (> 3 th): bayar penuh, duduk di kursi sendiri (kode ANK-). */
  is_anak?: boolean
  induk_id: string | null
  grup_transaksi_id: string | null
  waktu_boarding: string | null
  /**
   * NIK versi TERSAMAR LAYAR (1234XXXXXXXX9012) dari RPC manifest.
   * NIK mentah tidak pernah sampai ke browser — lihat supabase/nik-aman.sql.
   */
  nik: string | null
  /** NIK versi TERSAMAR CETAK (1234XXXX9012XXXX) untuk laporan Syahbandar. */
  nik_cetak: string | null
}


export type KepalaManifest = {
  jam: string
  tanggal: string
  nama_kapal: string
  nomor_voy: string
  operator: string
  pelabuhan_asal: string
  pelabuhan_tujuan: string
  nama_kapten: string
  nama_abk: string[]
  /** Daerah asal keberangkatan (dipakai untuk "Dibuat di" pada tanda tangan). */
  daerah: string
}

/** L = laki-laki, P = perempuan, B = balita (sesuai kolom manifest). */
export function labelKelamin(baris: BarisManifest): string {
  if (baris.is_balita) return 'B'
  const jk = String(baris.jenis_kelamin || '').toUpperCase()
  return jk === 'L' || jk === 'P' ? jk : '-'
}

/** Balita memakai nomor tiket orang tuanya; data lama memakai kodenya sendiri. */
export function nomorTiketManifest(baris: BarisManifest): string {
  if (baris.is_balita && baris.kode_induk) return baris.kode_induk
  return baris.kode_tiket || '-'
}

export function nomorTeleponManifest(baris: BarisManifest): string {
  const hp = String(baris.nomor_hp || '').trim()
  return hp || '-'
}

/**
 * NIK untuk kolom CETAK laporan manifest Syahbandar: 1234XXXX9012XXXX.
 * Nilai `nik_cetak` dari RPC sudah tersamar di database (aman); kalau database
 * lama belum mengirimnya, disamarkan di sini dari `nik` yang tersedia.
 */
export function nikCetakManifest(baris: BarisManifest): string {
  const dariRpc = String(baris.nik_cetak || '').trim()
  if (dariRpc) return dariRpc
  return maskNikCetak(baris.nik) || '-'
}

/**
 * Jam penumpang scan tiket (boarding), mis. "07:42".
 * Kosong kalau belum scan -> "-" supaya kolom tetap rapi.
 * Format dibuat manual (bukan toLocaleTimeString) agar pemisahnya selalu ":"
 * dan memakai jam lokal perangkat (WITA di Tarakan).
 */
export function jamScanManifest(baris: BarisManifest): string {
  const waktu = String(baris.waktu_boarding || '').trim()
  if (!waktu) return '-'
  const t = new Date(waktu)
  if (Number.isNaN(t.getTime())) return '-'
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
}

/** ABK dicetak berurutan supaya mudah dibaca: "1. Udin  2. Fadil". */
export function formatDaftarAbk(abk: (string | null | undefined)[] | null | undefined): string {
  const nama = (abk || []).map((n) => String(n || '').trim()).filter(Boolean)
  if (nama.length === 0) return '-'
  return nama.map((n, i) => `${i + 1}. ${n}`).join('  ')
}

/** Rekap penumpang: dewasa perempuan, dewasa laki-laki, anak, dan bayi. */
export type RekapManifest = {
  total: number
  dewasaP: number
  dewasaL: number
  /** ANAK (> 3 th): bayar penuh, punya kursi sendiri. Dihitung terpisah. */
  anak: number
  /** BAYI (< 3 th): gratis, dipangku (data lama memakai sebutan "balita"). */
  balita: number
  /** Dewasa yang jenis kelaminnya belum diisi (data lama) agar angka tetap cocok. */
  belumDiisi: number
}

export function rekapManifest(baris: BarisManifest[]): RekapManifest {
  const balita = baris.filter((b) => b.is_balita).length
  const anak = baris.filter((b) => !b.is_balita && b.is_anak).length
  // DEWASA = penumpang bayar penuh yang bukan anak (bayi sudah dipisah).
  const dewasa = baris.filter((b) => !b.is_balita && !b.is_anak)
  const dewasaP = dewasa.filter((b) => String(b.jenis_kelamin || '').toUpperCase() === 'P').length
  const dewasaL = dewasa.filter((b) => String(b.jenis_kelamin || '').toUpperCase() === 'L').length
  return {
    total: baris.length,
    dewasaP,
    dewasaL,
    anak,
    balita,
    belumDiisi: Math.max(dewasa.length - dewasaP - dewasaL, 0),
  }
}

/** Isi kode_induk tiap balita dari daftar baris (induk_id -> kode_tiket). */
export function lengkapiKodeInduk(baris: BarisManifest[]): BarisManifest[] {
  const petaKode = new Map(baris.map((b) => [b.id, b.kode_tiket]))
  return baris.map((b) => ({
    ...b,
    kode_induk: b.is_balita && b.induk_id ? petaKode.get(b.induk_id) || null : null,
  }))
}

/**
 * Urutkan per grup transaksi: dewasa (yang sudah scan lebih dulu), lalu balita
 * menempel di bawah orang tuanya. Grup yang belum scan tampil paling bawah.
 */
export function urutkanManifest(baris: BarisManifest[]): BarisManifest[] {
  const grupMap = new Map<string, BarisManifest[]>()
  baris.forEach((p) => {
    const key = p.grup_transaksi_id || p.id
    if (!grupMap.has(key)) grupMap.set(key, [])
    grupMap.get(key)!.push(p)
  })

  const grupArray = Array.from(grupMap.values()).map((grup) => {
    const dewasa = grup.filter((p) => !p.is_balita).sort((a, b) => {
      if (!a.waktu_boarding && !b.waktu_boarding) return 0
      if (!a.waktu_boarding) return 1
      if (!b.waktu_boarding) return -1
      return new Date(a.waktu_boarding).getTime() - new Date(b.waktu_boarding).getTime()
    })
    const balita = grup.filter((p) => p.is_balita)
    return [...dewasa, ...balita]
  })

  grupArray.sort((grupA, grupB) => {
    const waktuA = grupA[0]?.waktu_boarding
    const waktuB = grupB[0]?.waktu_boarding
    if (!waktuA && !waktuB) return 0
    if (!waktuA) return 1
    if (!waktuB) return -1
    return new Date(waktuA).getTime() - new Date(waktuB).getTime()
  })

  return grupArray.flat()
}

/**
 * Tabel manifest untuk layar HP (7 kolom, termasuk jam scan tiket).
 * Kolom NIK SELALU tersamar. Tombol "Lihat NIK Asli" hanya dirender untuk
 * Superadmin (`bolehLihatNik`), dan server tetap memeriksa ulang izinnya.
 */
export function TabelManifestLayar({
  baris,
  bolehLihatNik = false,
}: {
  baris: BarisManifest[]
  bolehLihatNik?: boolean
}) {
  // Nomor tiket tampil utuh (mis. TKT-1796014938212-L0-77); kalau layar
  // terlalu sempit tabel bisa digeser mendatar, bukan dipotong.
  return (
    <div className="w-full overflow-x-auto">
      <table className="min-w-full divide-y divide-gray-200">
        <thead className="bg-gray-100 border-b text-center text-gray-700 sticky top-0 z-10">
          <tr>
            <th className="px-1 py-3 text-[10px] font-bold" style={{ width: '28px' }}>No</th>
            <th className="px-1 py-3 text-[10px] font-bold text-left">Nama</th>
            <th className="px-1 py-3 text-[10px] font-bold" style={{ width: '34px' }}>L/P/B</th>
            <th className="px-1 py-3 text-[10px] font-bold">NIK</th>
            <th className="px-1 py-3 text-[10px] font-bold">No Tiket</th>
            <th className="px-1 py-3 text-[10px] font-bold">No Telp</th>
            <th className="px-1 py-3 text-[10px] font-bold" style={{ width: '44px' }}>Scan</th>
          </tr>
        </thead>
        <tbody className="bg-white divide-y divide-gray-100">
          {baris.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-6 text-center text-gray-400 italic text-xs">
                Belum ada penumpang.
              </td>
            </tr>
          ) : (
            baris.map((p, idx) => (
              <tr key={p.id} className="hover:bg-gray-50 text-center text-gray-900">
                <td className="px-1 py-3 text-[11px]">{idx + 1}</td>
                <td className="px-1 py-3 text-[11px] font-bold text-left break-words">{p.nama}</td>
                <td className="px-1 py-3 text-[11px] font-bold">{labelKelamin(p)}</td>
                <td className="px-1 py-3 text-[10px] whitespace-nowrap font-mono">
                  {maskNikLayar(p.nik) || '-'}
                  {bolehLihatNik && p.nik && <TombolNikAsli pesananId={p.id} nama={p.nama} />}
                </td>
                <td className="px-1 py-3 text-[9px] whitespace-nowrap">{nomorTiketManifest(p)}</td>
                <td className="px-1 py-3 text-[10px] whitespace-nowrap">{nomorTeleponManifest(p)}</td>
                <td className="px-1 py-3 text-[10px] whitespace-nowrap">{jamScanManifest(p)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}


/** Satu halaman manifest versi cetak (A4). Dipakai di dalam `.page-break`. */
export function BlokCetakManifest({
  kepala,
  halaman,
  total,
  totalDewasa,
  totalDewasaP,
  totalDewasaL,
  totalAnak = 0,
  totalBalita,
  nomorHalaman,
  jumlahHalaman,
  mulaiNo,
  tampilkanNik = false,
  ttd = null,
}: {
  kepala: KepalaManifest
  halaman: BarisManifest[]
  total: number
  totalDewasa: number
  totalDewasaP: number
  totalDewasaL: number
  /** ANAK (> 3 th): bayar penuh & punya kursi sendiri. */
  totalAnak?: number
  totalBalita: number
  nomorHalaman: number
  jumlahHalaman: number
  mulaiNo: number
  /**
   * Cetak kolom NIK (tersamar 1234XXXX9012XXXX). Sejak 5 Des 2026 dipakai
   * SEMUA laporan manifest (Syahbandar, Petugas, dan Admin Utama) — permintaan
   * pemilik. Yang dicetak selalu versi tersamar dari database, bukan NIK utuh.
   */
  tampilkanNik?: boolean
  /**
   * Tanda tangan digital petugas Syahbandar (PNG data URL dari
   * components/TandaTanganPad.tsx). Dicetak di atas garis
   * "Diperiksa / Diketahui Oleh" halaman terakhir; kosong = garis kosong
   * seperti sebelumnya.
   */
  ttd?: { gambar: string; nama?: string | null; jabatan?: string | null } | null
}) {
  const jumlahKolom = tampilkanNik ? 7 : 6
  const barisTerakhir = nomorHalaman === jumlahHalaman
  const abk = formatDaftarAbk(kepala.nama_abk)
  const belumDiisi = Math.max(totalDewasa - totalDewasaP - totalDewasaL, 0)
  const daerah = String(kepala.daerah || '').trim() || kepala.pelabuhan_asal || '-'
  const namaKapten = String(kepala.nama_kapten || '').trim()
  const kaptenTampil = namaKapten && namaKapten !== '-' ? namaKapten : '................................'
  // Tanda tangan digital (bila petugas sudah menandatangani manifest ini).
  const gambarTtd = String(ttd?.gambar || '').trim()
  const namaTtd = String(ttd?.nama || '').trim()
  const jabatanTtd = String(ttd?.jabatan || '').trim() || JABATAN_TTD

  return (
    <>
      <div className="text-center mb-4">
        <h1 className="text-xl font-bold text-gray-900">
          LAPORAN MANIFEST PENUMPANG JAM {kepala.jam || '-'}
        </h1>
      </div>

      {/* Kepala manifest: dua kolom sejajar (kiri data keberangkatan,
          kanan data kapal) supaya tidak berantakan saat dicetak. */}
      <div className="mb-4 text-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '130px 12px 1fr', rowGap: '2px' }}>
          <span>Tanggal</span><span>:</span><span>{kepala.tanggal}</span>
          <span>Operator</span><span>:</span><span>{kepala.operator || '-'}</span>
          <span>Nama Kapten</span><span>:</span><span>{kepala.nama_kapten || '-'}</span>
          <span>ABK</span><span>:</span><span className="break-words">{abk}</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '130px 12px 1fr', rowGap: '2px' }}>
          <span>Pelabuhan Asal</span><span>:</span><span>{kepala.pelabuhan_asal || '-'}</span>
          <span>Pelabuhan Tujuan</span><span>:</span><span>{kepala.pelabuhan_tujuan || '-'}</span>
          <span>Nama Kapal</span><span>:</span><span>{kepala.nama_kapal || '-'}</span>
          <span>Nomor Voy</span><span>:</span><span>{kepala.nomor_voy || '-'}</span>
        </div>
        <div
          style={{
            gridColumn: '1 / -1',
            display: 'grid',
            gridTemplateColumns: '130px 12px 1fr',
            rowGap: '2px',
            marginTop: '2px',
          }}
        >
          <span className="font-bold">Total Penumpang</span><span className="font-bold">:</span>
          <span className="font-bold">{total} Orang</span>
          <span /><span />
          <span style={{ fontSize: '11px' }}>
            Dewasa (P) = {totalDewasaP} / Dewasa (L) = {totalDewasaL} / Anak = {totalAnak} / Bayi = {totalBalita}
            {belumDiisi > 0 ? ` / Belum diisi = ${belumDiisi}` : ''}
          </span>
        </div>
      </div>

      <table className="w-full text-sm border-collapse border border-gray-400">
        <thead>
          <tr className="bg-gray-200 text-center text-gray-900">
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '40px' }}>NO</th>
            <th className="border border-gray-400 px-2 py-2 text-center">NAMA</th>
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '50px' }}>L/P/B</th>
            {tampilkanNik && (
              <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '110px' }}>NIK</th>
            )}
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '32%' }}>NO TIKET</th>
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '105px' }}>NO TELP</th>
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '70px' }}>SCAN TIKET</th>
          </tr>
        </thead>
        <tbody>
          {halaman.length === 0 && (
            <tr>
              <td colSpan={jumlahKolom} className="border border-gray-400 px-2 py-2 text-center text-gray-600">
                Belum ada penumpang pada jam ini.
              </td>
            </tr>
          )}
          {halaman.map((p, idx) => (
            <tr key={p.id} className="text-gray-900 text-center">
              <td className="border border-gray-400 px-2 py-1 text-center">{mulaiNo + idx}</td>
              <td className="border border-gray-400 px-2 py-1 font-bold text-left">{p.nama}</td>
              <td className="border border-gray-400 px-2 py-1 text-center">{labelKelamin(p)}</td>
              {tampilkanNik && (
                <td className="border border-gray-400 px-2 py-1 text-center" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>
                  {nikCetakManifest(p)}
                </td>
              )}
              <td className="border border-gray-400 px-2 py-1 text-center" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>{nomorTiketManifest(p)}</td>
              <td className="border border-gray-400 px-2 py-1 text-center" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>{nomorTeleponManifest(p)}</td>
              <td className="border border-gray-400 px-2 py-1 text-center" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>{jamScanManifest(p)}</td>
            </tr>
          ))}

          {barisTerakhir && halaman.length > 0 && (
            <tr className="font-bold bg-gray-300 text-center text-gray-900">
              <td colSpan={2} className="border border-gray-400 px-2 py-1 text-center">TOTAL PENUMPANG</td>
              <td className="border border-gray-400 px-2 py-1 text-center">{total}</td>
              <td colSpan={jumlahKolom - 3} className="border border-gray-400 px-2 py-1 text-center">
                Dewasa {totalDewasa} + Anak {totalAnak} + Bayi {totalBalita}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {barisTerakhir && (
        /* Tanda tangan 2 kolom yang SEJAJAR (dipakai Syahbandar, Petugas, dan
           Admin Utama karena semuanya memakai blok ini).
           - Ditempel di DASAR lembar (absolute bottom) supaya tidak
             menggantung tepat di bawah tabel; nomor halaman tetap di bawahnya.
           - Grid 2 kolom x 3 baris dipakai supaya garis tanda tangan Kapten
             (kiri) dan garis "Diperiksa / Diketahui Oleh" (kanan) berada pada
             satu baris grid, jadi otomatis sama tinggi/sejajar.
           - Garis dibuat PENDEK (selebar teks jabatan, bukan selebar kolom)
             dan "Petugas Syahbandar / KSOP" dicetak RATA KIRI tepat di bawah
             garis kanan. */
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: '24px',
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            columnGap: '32px',
            rowGap: 0,
            fontSize: '11px',
            color: '#111827',
          }}
        >
          {/* Baris 1: hanya kolom kiri. */}
          <div>Dibuat di&nbsp;&nbsp;&nbsp;: {daerah}</div>
          <div />

          {/* Baris 2: nama kapten sebaris dengan label pemeriksa. */}
          <div>Kapten Kapal : {kaptenTampil}</div>
          <div>Diperiksa / Diketahui Oleh :</div>

          {/* Baris 3: ruang tanda tangan + garis pendek.
              Garis dibuat dari inline-block yang lebarnya ditentukan teks
              jabatan (bukan angka px), jadi panjangnya selalu sama dengan
              tulisan "Petugas Syahbandar / KSOP" di font apa pun. Kolom kiri
              memakai teks jabatan yang sama tetapi disembunyikan supaya kedua
              garis persis sama panjang. */}
          <div style={{ paddingTop: '34px' }}>
            <div style={{ display: 'inline-block' }}>
              <div style={{ borderTop: '1px solid #111827' }} />
              <div style={{ paddingTop: '2px', whiteSpace: 'nowrap', visibility: 'hidden' }}>{JABATAN_TTD}</div>
            </div>
          </div>
          <div style={{ paddingTop: '34px' }}>
            <div style={{ display: 'inline-block', position: 'relative' }}>
              {/* Tanda tangan digital (bila ada) menempel di atas garis. */}
              {gambarTtd && (
                <img
                  src={gambarTtd}
                  alt=""
                  style={{
                    position: 'absolute',
                    left: 0,
                    // Tepat di atas garis; tingginya ≤ ruang 34 px di atas garis
                    // supaya tidak menimpa teks "Diperiksa / Diketahui Oleh".
                    bottom: '100%',
                    height: '32px',
                    width: 'auto',
                    objectFit: 'contain',
                  }}
                />
              )}
              <div style={{ borderTop: '1px solid #111827' }} />
              {namaTtd ? (
                <>
                  <div style={{ paddingTop: '2px', whiteSpace: 'nowrap' }}>{namaTtd}</div>
                  <div style={{ paddingTop: '1px', whiteSpace: 'nowrap', fontSize: '10px' }}>{jabatanTtd}</div>
                </>
              ) : (
                <div style={{ paddingTop: '2px', whiteSpace: 'nowrap' }}>{jabatanTtd}</div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="nomor-halaman">
        {formatNomorHalaman(nomorHalaman)}
      </div>
    </>
  )
}
