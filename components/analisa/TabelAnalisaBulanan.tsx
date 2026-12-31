'use client'

// components/analisa/TabelAnalisaBulanan.tsx
// Tabel analisa BULANAN bentuk baru (permintaan pemilik, 31 Des 2026):
//
//        TGL |            SELLER
//            | PETUGAS | % | AGEN | % | ONLINE | %
//   29/12/2026  4.625.000 54,3%  3.900.000 45,7%  0  0%
//
// Satu baris = satu TANGGAL. Baris bisa diklik (atau klik tanggalnya) untuk
// langsung membuka tampilan HARIAN tanggal tersebut.
//
// Kolom memakai table-fixed + <colgroup> supaya lebar tiap kolom tetap dan
// seimbang (tidak ada kolom yang kelewat lebar atau kelewat sempit).
import { Fragment } from 'react'
import { formatAngka, formatTanggalPendek } from '@/lib/periode'
import { formatPersen, labelTanggal, type HasilBulananAnalisa } from '@/lib/analisaPenjualan'
import { KELAS_BARIS_KLIK } from '@/components/TotalKlik'

export default function TabelAnalisaBulanan({
  hasil,
  onBukaHarian
}: {
  hasil: HasilBulananAnalisa
  onBukaHarian: (tanggal: string) => void
}) {
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto print:shadow-none">
      <table className="w-full min-w-[560px] table-fixed border-collapse text-gray-900">
        <colgroup>
          <col className="w-[96px]" />
          {hasil.kolom.map((kolom) => (
            <Fragment key={kolom.key}>
              <col />
              <col className="w-[58px]" />
            </Fragment>
          ))}
        </colgroup>
        <thead className="bg-gray-100">
          <tr>
            <th rowSpan={2} className="border p-2 text-[10px] md:text-xs text-left align-middle font-bold">TGL</th>
            <th colSpan={hasil.kolom.length * 2} className="border p-1.5 text-[10px] md:text-xs text-center font-bold uppercase tracking-wide">
              Seller
            </th>
          </tr>
          <tr>
            {hasil.kolom.map((kolom) => (
              <Fragment key={kolom.key}>
                <th className="border p-2 text-[10px] md:text-xs text-right font-bold">{kolom.label}</th>
                <th className="border p-2 text-[10px] md:text-xs text-right font-bold">%</th>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-200">
          {hasil.baris.map((row) => (
            <tr key={row.tanggal} className={KELAS_BARIS_KLIK} onClick={() => onBukaHarian(row.tanggal)}>
              <td className="border p-2 text-[11px] md:text-xs font-bold whitespace-nowrap tabular-nums">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onBukaHarian(row.tanggal) }}
                  title={`Buka laporan harian ${labelTanggal(row.tanggal)}`}
                  aria-label={`Buka laporan harian ${labelTanggal(row.tanggal)}`}
                  className="font-bold text-blue-700 underline decoration-dotted underline-offset-2 hover:decoration-solid print:text-gray-900 print:no-underline"
                >
                  {formatTanggalPendek(row.tanggal)}
                </button>
              </td>
              {hasil.kolom.map((kolom) => {
                const nilai = row.nilai[kolom.key] || 0
                return (
                  <Fragment key={kolom.key}>
                    <td className={`border p-2 text-[11px] md:text-xs text-right whitespace-nowrap tabular-nums ${nilai === 0 ? 'text-gray-400' : 'font-bold'}`}>
                      {formatAngka(nilai)}
                    </td>
                    <td className="border p-2 text-[11px] md:text-xs text-right whitespace-nowrap tabular-nums text-gray-600">
                      {row.total > 0 ? formatPersen((nilai / row.total) * 100) : '0%'}
                    </td>
                  </Fragment>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
