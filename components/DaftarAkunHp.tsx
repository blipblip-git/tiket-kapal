'use client'

import { singkatLokasi } from '@/lib/lokasi'

// Daftar akun versi layar HP/tablet: No | Nama/Unit | Lokasi/Hp | Aksi | Status.
// Dipakai Manajemen Petugas, Petugas Kolektor, dan Manajemen Agen supaya
// tampilannya seragam dan tidak ada tabel yang harus digeser ke kanan.

// Template kolom dipakai bersama baris judul & baris data (juga form edit)
// supaya posisinya selalu lurus.
export const KOLOM_DAFTAR_HP =
  'grid grid-cols-[15px_minmax(0,1fr)_70px_auto_46px] items-start gap-x-1.5'

export function KepalaDaftarHp({ labelNama = 'Nama/Unit' }: { labelNama?: string }) {
  return (
    <div
      className={`${KOLOM_DAFTAR_HP} px-2.5 py-2 bg-gray-50 border-b border-gray-200 text-[9px] font-bold uppercase tracking-wide text-gray-600`}
    >
      <span>No</span>
      <span>{labelNama}</span>
      <span>Lokasi/Hp</span>
      <span>Aksi</span>
      <span className="text-center">Status</span>
    </div>
  )
}

// Lampu status: hijau menyala = aktif, abu-abu = nonaktif.
function LampuStatus({ aktif }: { aktif: boolean }) {
  return (
    <div
      className="flex flex-col items-center gap-1 pt-0.5"
      title={aktif ? 'Aktif' : 'Nonaktif'}
    >
      <span
        aria-hidden="true"
        className={`w-2.5 h-2.5 rounded-full ${
          aktif
            ? 'bg-green-500 shadow-[0_0_0_3px_rgba(34,197,94,0.25)]'
            : 'bg-gray-400 shadow-[0_0_0_3px_rgba(156,163,175,0.25)]'
        }`}
      />
      <span
        className={`text-[9px] font-bold leading-none ${
          aktif ? 'text-green-700' : 'text-gray-500'
        }`}
      >
        {aktif ? 'Aktif' : 'Nonaktif'}
      </span>
    </div>
  )
}

type Props = {
  nomor: number
  nama: string
  unit?: string | null
  lokasi?: string | null
  hp?: string | null
  aktif: boolean
  memproses?: boolean
  onWA?: () => void
  onEdit?: () => void
  onHapus?: () => void
  onToggle?: () => void
}

export default function BarisAkunHp({
  nomor,
  nama,
  unit,
  lokasi,
  hp,
  aktif,
  memproses,
  onWA,
  onEdit,
  onHapus,
  onToggle,
}: Props) {
  const gayaTombol =
    'px-1.5 py-[3px] rounded border text-[9px] font-bold leading-none whitespace-nowrap'

  return (
    <div className={`${KOLOM_DAFTAR_HP} px-2.5 py-2 border-b border-gray-100`}>
      <span className="text-[11px] font-bold text-gray-500 leading-tight pt-[1px]">
        {nomor}.
      </span>

      <div className="min-w-0">
        <p className="text-[12px] font-bold text-gray-900 leading-tight break-words">{nama}</p>
        {unit ? (
          <p className="text-[10px] font-semibold text-blue-700 leading-tight break-words">{unit}</p>
        ) : null}
      </div>

      <div className="min-w-0">
        <p className="text-[10px] font-medium text-gray-900 leading-tight break-words">
          {singkatLokasi(lokasi) || '-'}
        </p>
        {hp ? <p className="text-[10px] text-gray-600 leading-tight break-all">{hp}</p> : null}
      </div>

      <div className="flex flex-col items-start gap-1">
        <div className="flex flex-wrap gap-1">
          {onWA ? (
            <button
              type="button"
              onClick={onWA}
              className={`${gayaTombol} bg-green-50 border-green-200 text-green-700`}
            >
              WA
            </button>
          ) : null}
          {onEdit ? (
            <button
              type="button"
              onClick={onEdit}
              className={`${gayaTombol} bg-blue-50 border-blue-200 text-blue-700`}
            >
              Edit
            </button>
          ) : null}
          {onHapus ? (
            <button
              type="button"
              onClick={onHapus}
              className={`${gayaTombol} bg-red-50 border-red-200 text-red-700`}
            >
              Hapus
            </button>
          ) : null}
        </div>
        {onToggle ? (
          <button
            type="button"
            onClick={onToggle}
            disabled={memproses}
            className={`${gayaTombol} disabled:opacity-50 ${
              aktif
                ? 'bg-orange-50 border-orange-200 text-orange-700'
                : 'bg-green-50 border-green-200 text-green-700'
            }`}
          >
            {memproses ? '...' : aktif ? 'Nonaktifkan' : 'Aktifkan'}
          </button>
        ) : null}
      </div>

      <LampuStatus aktif={aktif} />
    </div>
  )
}
