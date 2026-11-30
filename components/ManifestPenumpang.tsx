'use client'

// components/ManifestPenumpang.tsx
// Tampilan manifest penumpang yang dipakai bersama oleh:
//   - /syahbandar (portal syahbandar)
//   - /superadmin/pusat-kontrol/syahbandar
//   - /superadmin/pusat-kontrol/admin/manifest
//
// Format baru (permintaan Syahbandar + admin):
//   No | Nama | L/P/B | No Tiket | No Telp
// dengan kepala manifest: tanggal, pelabuhan asal/tujuan, kapal, nomor voy,
// operator, kapten, ABK, dan rekap Dewasa/Balita.

export type BarisManifest = {
  id: string
  nama: string
  jenis_kelamin: string | null
  kode_tiket: string
  /** Kode tiket orang tua untuk baris balita (balita memakai tiket induknya). */
  kode_induk: string | null
  nomor_hp: string | null
  is_balita: boolean
  induk_id: string | null
  grup_transaksi_id: string | null
  waktu_boarding: string | null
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

/** Tabel manifest untuk layar HP (5 kolom). */
export function TabelManifestLayar({ baris }: { baris: BarisManifest[] }) {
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
            <th className="px-1 py-3 text-[10px] font-bold">No Tiket</th>
            <th className="px-1 py-3 text-[10px] font-bold">No Telp</th>
          </tr>
        </thead>
        <tbody className="bg-white divide-y divide-gray-100">
          {baris.length === 0 ? (
            <tr>
              <td colSpan={5} className="px-4 py-6 text-center text-gray-400 italic text-xs">
                Belum ada penumpang.
              </td>
            </tr>
          ) : (
            baris.map((p, idx) => (
              <tr key={p.id} className="hover:bg-gray-50 text-center text-gray-900">
                <td className="px-1 py-3 text-[11px]">{idx + 1}</td>
                <td className="px-1 py-3 text-[11px] font-bold text-left break-words">{p.nama}</td>
                <td className="px-1 py-3 text-[11px] font-bold">{labelKelamin(p)}</td>
                <td className="px-1 py-3 text-[9px] whitespace-nowrap">{nomorTiketManifest(p)}</td>
                <td className="px-1 py-3 text-[10px] whitespace-nowrap">{nomorTeleponManifest(p)}</td>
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
  totalBalita,
  nomorHalaman,
  jumlahHalaman,
  mulaiNo,
}: {
  kepala: KepalaManifest
  halaman: BarisManifest[]
  total: number
  totalDewasa: number
  totalBalita: number
  nomorHalaman: number
  jumlahHalaman: number
  mulaiNo: number
}) {
  const barisTerakhir = nomorHalaman === jumlahHalaman
  const abk = kepala.nama_abk.filter(Boolean).join(', ') || '-'
  const daerah = String(kepala.daerah || '').trim() || kepala.pelabuhan_asal || '-'
  const namaKapten = String(kepala.nama_kapten || '').trim()
  const kaptenTampil = namaKapten && namaKapten !== '-' ? namaKapten : '................................'

  return (
    <>
      <div className="text-center mb-4">
        <h1 className="text-xl font-bold text-gray-900">
          LAPORAN MANIFEST PENUMPANG JAM {kepala.jam || '-'}
        </h1>
      </div>

      <div className="mb-4 text-sm grid grid-cols-[170px_10px_1fr] gap-y-1">
        <span>Tanggal</span><span>:</span><span>{kepala.tanggal}</span>
        <span>Pelabuhan Asal</span><span>:</span><span>{kepala.pelabuhan_asal || '-'}</span>
        <span>Pelabuhan Tujuan</span><span>:</span><span>{kepala.pelabuhan_tujuan || '-'}</span>
        <span>Kapal</span><span>:</span><span>{kepala.nama_kapal || '-'}</span>
        <span>Nomor Voy</span><span>:</span><span>{kepala.nomor_voy || '-'}</span>
        <span>Operator</span><span>:</span><span>{kepala.operator || '-'}</span>
        <span>Nama Kapten</span><span>:</span><span>{kepala.nama_kapten || '-'}</span>
        <span>ABK</span><span>:</span><span className="break-words">{abk}</span>
        <span className="font-bold">Total Penumpang</span><span className="font-bold">:</span>
        <span className="font-bold">
          {total} Orang / Dewasa {totalDewasa} Orang + Balita {totalBalita} Orang
        </span>
      </div>

      <table className="w-full text-sm border-collapse border border-gray-400">
        <thead>
          <tr className="bg-gray-200 text-center text-gray-900">
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '40px' }}>NO</th>
            <th className="border border-gray-400 px-2 py-2 text-center">NAMA</th>
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '50px' }}>L/P/B</th>
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '32%' }}>NO TIKET</th>
            <th className="border border-gray-400 px-2 py-2 text-center" style={{ width: '105px' }}>NO TELP</th>
          </tr>
        </thead>
        <tbody>
          {halaman.length === 0 && (
            <tr>
              <td colSpan={5} className="border border-gray-400 px-2 py-2 text-center text-gray-600">
                Belum ada penumpang pada jam ini.
              </td>
            </tr>
          )}
          {halaman.map((p, idx) => (
            <tr key={p.id} className="text-gray-900 text-center">
              <td className="border border-gray-400 px-2 py-1 text-center">{mulaiNo + idx}</td>
              <td className="border border-gray-400 px-2 py-1 font-bold text-left">{p.nama}</td>
              <td className="border border-gray-400 px-2 py-1 text-center">{labelKelamin(p)}</td>
              <td className="border border-gray-400 px-2 py-1 text-center" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>{nomorTiketManifest(p)}</td>
              <td className="border border-gray-400 px-2 py-1 text-center" style={{ whiteSpace: 'nowrap', fontSize: '10px' }}>{nomorTeleponManifest(p)}</td>
            </tr>
          ))}

          {barisTerakhir && halaman.length > 0 && (
            <tr className="font-bold bg-gray-300 text-center text-gray-900">
              <td colSpan={2} className="border border-gray-400 px-2 py-1 text-center">TOTAL PENUMPANG</td>
              <td className="border border-gray-400 px-2 py-1 text-center">{total}</td>
              <td colSpan={2} className="border border-gray-400 px-2 py-1 text-center">
                Dewasa {totalDewasa} + Balita {totalBalita}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {barisTerakhir && (
        <div
          style={{
            marginTop: '14px',
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '11px',
            color: '#111827',
          }}
        >
          <div style={{ width: '48%', height: '104px', display: 'flex', flexDirection: 'column' }}>
            <div>
              <div>Dibuat di&nbsp;&nbsp;&nbsp;: {daerah}</div>
              <div>Kapten Kapal : {kaptenTampil}</div>
            </div>
            <div style={{ marginTop: 'auto', width: '180px', textAlign: 'center' }}>
              <div style={{ borderTop: '1px solid #111827', paddingTop: '2px' }}>
                ( ................................ )
              </div>
              <div>( tanda tangan kapten )</div>
            </div>
          </div>
          <div style={{ width: '48%', height: '104px', display: 'flex', flexDirection: 'column' }}>
            <div>Diperiksa / Diketahui Oleh :</div>
            <div style={{ marginTop: 'auto', width: '210px', marginLeft: 'auto', textAlign: 'center' }}>
              <div style={{ borderTop: '1px solid #111827', paddingTop: '2px' }}>
                ( ................................ )
              </div>
              <div>Petugas Syahbandar / KSOP</div>
            </div>
          </div>
        </div>
      )}

      <div className="nomor-halaman">
        Halaman {nomorHalaman} dari {jumlahHalaman}
      </div>
    </>
  )
}
