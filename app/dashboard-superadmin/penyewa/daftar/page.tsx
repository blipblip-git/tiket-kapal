'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import { keJudul } from '@/lib/teks'

type Penyewa = {
  id: string
  nama: string
  email: string
  nomor_hp: string
  nama_perusahaan: string
  aktif: boolean
  created_at: string
  /** Biaya admin online per penyewa (ditambahkan ke harga tiket online). */
  fee: number | null
  /** Fee online per tiket dewasa (kolom baru; 0/undefined = tanpa biaya). */
  fee_online?: number | null
  /** Fee offline per tiket dewasa (potongan penjualan offline pemilik). */
  fee_offline?: number | null
}

/** Ambil pesan dari nilai error yang tidak selalu bertipe `Error`. */
function pesanError(err: unknown, cadangan: string): string {
  return err instanceof Error && err.message ? err.message : cadangan
}

export default function DaftarPenyewaPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [penyewaList, setPenyewaList] = useState<Penyewa[]>([])
  
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formData, setFormData] = useState({
    nama: '',
    email: '',
    password: '',
    nama_perusahaan: '',
    nomor_hp: '',
    // string kosong = 0 rupiah; dikonversi ke angka saat disimpan
    fee: '',
    fee_online: '',
    fee_offline: ''
  })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [pesan, setPesan] = useState('')

  // Hapus permanen
  const [hapusTarget, setHapusTarget] = useState<Penyewa | null>(null)
  const [hapusKetik, setHapusKetik] = useState('')
  const [hapusLoading, setHapusLoading] = useState(false)

  useEffect(() => {
    async function cekSesi() {
      // HANYA Superadmin. Akun penyewa/Admin Utama dibuat lewat API
      // /api/superadmin/tambah-penyewa yang juga memeriksa token Superadmin,
      // jadi halaman ini tidak boleh dibuka role lain.
      const p = await getProfile({ utamakanAuth: true })
      if (!p || p.role !== 'superadmin') { router.push('/superadmin'); return }
      fetchPenyewa()
    }
    cekSesi()
  }, [router])

  async function fetchPenyewa() {
    setLoading(true)
    const kolomDasar = 'id, nama, email, nomor_hp, nama_perusahaan, aktif, created_at'

    const ambil = (kolom: string) =>
      supabase
        .from('profiles')
        .select(kolom)
        .eq('role', 'admin_utama')
        .neq('email', 'superadmin@gmail.com')
        .order('created_at', { ascending: false })

    let data: unknown[] | null = null
    let pesanError = ''

    const percobaan = await ambil(`${kolomDasar}, fee, fee_online, fee_offline`)
    data = percobaan.data as unknown[] | null
    pesanError = percobaan.error?.message || ''

    // Database lama tanpa kolom fee baru: coba `fee` dulu, lalu tanpa fee sama
    // sekali supaya daftar penyewa tetap tampil.
    if (pesanError && /fee_online|fee_offline/i.test(pesanError)) {
      const ulang = await ambil(`${kolomDasar}, fee`)
      data = ulang.data as unknown[] | null
      pesanError = ulang.error?.message || ''
    }
    if (pesanError && /\bfee\b/i.test(pesanError)) {
      const ulang = await ambil(kolomDasar)
      data = ulang.data as unknown[] | null
      pesanError = ulang.error?.message || ''
    }

    if (!pesanError && data) setPenyewaList(data as Penyewa[])
    setLoading(false)
  }

  function handleBukaTambah() {
    setEditingId(null)
    setFormData({ nama: '', email: '', password: '', nama_perusahaan: '', nomor_hp: '', fee: '', fee_online: '', fee_offline: '' })
    setPesan('')
    setIsModalOpen(true)
  }

  function handleBukaEdit(p: Penyewa) {
    setEditingId(p.id)
    setFormData({
      nama: p.nama,
      email: p.email,
      password: '',
      nama_perusahaan: p.nama_perusahaan || '',
      nomor_hp: p.nomor_hp || '',
      fee: p.fee ? String(p.fee) : '',
      // Fee online/offline: pakai kolom baru; kalau kosong turunkan dari `fee`
      // lama (dulu satu-satunya biaya admin online).
      fee_online: p.fee_online ? String(p.fee_online) : p.fee ? String(p.fee) : '',
      fee_offline: p.fee_offline ? String(p.fee_offline) : ''
    })
    setPesan('')
    setIsModalOpen(true)
  }

  async function headerSuperadmin() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.access_token) {
      throw new Error('Sesi Superadmin tidak ditemukan. Login ulang di /superadmin.')
    }
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`
    }
  }

  async function handleSimpan(e: React.FormEvent) {
    e.preventDefault()
    setIsSubmitting(true)
    setPesan('')

    try {
      const feeOnline = Math.max(0, Math.round(Number(formData.fee_online) || 0))
      const feeOffline = Math.max(0, Math.round(Number(formData.fee_offline) || 0))

      if (editingId) {
        const { error } = await supabase
          .from('profiles')
          .update({
            nama: formData.nama,
            nama_perusahaan: formData.nama_perusahaan,
            nomor_hp: formData.nomor_hp,
            fee: feeOnline,
            fee_online: feeOnline,
            fee_offline: feeOffline
          })
          .eq('id', editingId)

        if (error) {
          // Database lama tanpa kolom fee baru: simpan sisanya, lalu beri tahu
          // Superadmin bahwa SQL migrasi `supabase/fee-penyewa.sql` belum jalan.
          if (/fee/i.test(error.message || '')) {
            const dasar = {
              nama: formData.nama,
              nama_perusahaan: formData.nama_perusahaan,
              nomor_hp: formData.nomor_hp
            }
            let errSisa = (await supabase
              .from('profiles')
              .update({ ...dasar, fee: feeOnline })
              .eq('id', editingId)
            ).error
            if (errSisa && /\bfee\b/i.test(errSisa.message || '')) {
              errSisa = (await supabase.from('profiles').update(dasar).eq('id', editingId)).error
            }
            if (errSisa) throw new Error(errSisa.message)
            // Modal dibiarkan terbuka supaya pesan peringatan terbaca.
            setPesan('Data lain tersimpan, TAPI fee belum tersimpan (kolom `fee_online`/`fee_offline` belum ada di database).')
            fetchPenyewa()
            return
          }
          throw new Error(error.message)
        }
        setPesan('Berhasil update data penyewa!')
      } else {
        const response = await fetch('/api/superadmin/tambah-penyewa', {
          method: 'POST',
          headers: await headerSuperadmin(),
          body: JSON.stringify({
            ...formData,
            fee: feeOnline,
            fee_online: feeOnline,
            fee_offline: feeOffline
          })
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Gagal menambahkan')
        setPesan('Berhasil menambahkan penyewa!')
      }

      setIsModalOpen(false)
      fetchPenyewa()
    } catch (err) {
      setPesan('Error: ' + pesanError(err, 'Gagal menyimpan data penyewa'))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleUbahStatus(p: Penyewa) {
    const akanAktifkan = !p.aktif
    const pesanKonfirmasi = akanAktifkan
      ? `Aktifkan kembali penyewa ${p.nama}? Mereka bisa login lagi.`
      : `Nonaktifkan akses login ${p.nama}?\n\nData kapal, jadwal, dan laporan TETAP TERSIMPAN dan bisa diaktifkan kembali.`

    if (!confirm(pesanKonfirmasi)) return

    try {
      const response = await fetch('/api/superadmin/status-penyewa', {
        method: 'POST',
        headers: await headerSuperadmin(),
        body: JSON.stringify({ id: p.id, aktif: akanAktifkan })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Gagal mengubah status')
      alert(result.message || 'Status penyewa berhasil diubah.')
      fetchPenyewa()
    } catch (err) {
      alert('Gagal mengubah status: ' + pesanError(err, 'Terjadi kesalahan'))
    }
  }

  function bukaHapus(p: Penyewa) {
    setHapusTarget(p)
    setHapusKetik('')
  }

  async function handleHapusPermanen(e: React.FormEvent) {
    e.preventDefault()
    if (!hapusTarget) return

    setHapusLoading(true)
    try {
      const response = await fetch('/api/superadmin/hapus-penyewa', {
        method: 'POST',
        headers: await headerSuperadmin(),
        body: JSON.stringify({ id: hapusTarget.id, konfirmasi: hapusKetik }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Gagal menghapus penyewa')

      alert(result.message || 'Penyewa dihapus permanen.')
      setHapusTarget(null)
      setHapusKetik('')
      fetchPenyewa()
    } catch (err) {
      alert('Gagal menghapus: ' + pesanError(err, 'Terjadi kesalahan'))
    } finally {
      setHapusLoading(false)
    }
  }

  if (loading) return <MemuatPenuh gelap teks="Memuat data..." />

  return (
    <div className="min-h-screen bg-gray-900 p-6 text-white">
      <div className="max-w-6xl mx-auto">
        
        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">Daftar Penyewa</h1>
            <p className="text-sm text-gray-400">Pemilik Kapal yang terdaftar di platform.</p>
          </div>
          <button onClick={() => router.push('/dashboard-superadmin/penyewa')} className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium">
            &larr; Kembali
          </button>
        </div>

        <div className="flex justify-end mb-4">
          <button onClick={handleBukaTambah} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-lg transition">
            + Tambah Penyewa Baru
          </button>
        </div>

        <div className="bg-gray-800 rounded-xl shadow-lg border border-gray-700 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-300">
              <thead className="bg-gray-900 text-xs uppercase text-gray-400 border-b border-gray-700">
                <tr>
                  <th className="px-6 py-4">Nama Pemilik / PT</th>
                  <th className="px-6 py-4">Kontak</th>
                  <th className="px-6 py-4">Fee Online</th>
                  <th className="px-6 py-4">Fee Offline</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4">Terdaftar</th>
                  <th className="px-6 py-4 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-700">
                {penyewaList.length === 0 ? (
                  <tr><td colSpan={7} className="px-6 py-8 text-center text-gray-500 italic">Belum ada penyewa terdaftar.</td></tr>
                ) : (
                  penyewaList.map((p) => (
                    <tr key={p.id} className="hover:bg-gray-750 transition">
                      <td className="px-6 py-4">
                        <p className="font-bold text-white">{p.nama}</p>
                        <p className="text-xs text-gray-400">{p.nama_perusahaan || '-'}</p>
                      </td>
                      <td className="px-6 py-4">
                        <p>{p.email}</p>
                        <p className="text-xs text-green-400">{p.nomor_hp || 'Belum ada WA'}</p>
                      </td>
                      <td className="px-6 py-4">
                        {Number(p.fee_online ?? p.fee) > 0 ? (
                          <span className="text-white font-medium">
                            Rp {new Intl.NumberFormat('id-ID').format(Number(p.fee_online ?? p.fee))}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-500 italic">0</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        {Number(p.fee_offline) > 0 ? (
                          <span className="text-white font-medium">
                            Rp {new Intl.NumberFormat('id-ID').format(Number(p.fee_offline))}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-500 italic">0</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`px-2 py-1 rounded text-xs font-bold ${p.aktif ? 'bg-green-900 text-green-300' : 'bg-red-900 text-red-300'}`}>
                          {p.aktif ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-6 py-4">{new Date(p.created_at).toLocaleDateString('id-ID')}</td>
                      <td className="px-6 py-4 text-center">
                        <button onClick={() => handleBukaEdit(p)} className="text-blue-400 hover:text-blue-300 text-xs font-medium mr-3">Edit</button>
                        <button onClick={() => handleUbahStatus(p)} className={p.aktif ? 'text-red-400 hover:text-red-300 text-xs font-medium mr-3' : 'text-green-400 hover:text-green-300 text-xs font-medium mr-3'}>
                          {p.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        <button onClick={() => bukaHapus(p)} className="text-red-500 hover:text-red-400 text-xs font-bold">Hapus</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-800 rounded-xl shadow-2xl w-full max-w-md border border-gray-700 overflow-hidden">
            <div className="flex justify-between items-center p-4 border-b border-gray-700">
              <h3 className="font-bold text-lg text-white">{editingId ? 'Edit Penyewa' : 'Tambah Penyewa Baru'}</h3>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-white">&times;</button>
            </div>
            
            <form onSubmit={handleSimpan} className="p-4 space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1">Nama Pemilik</label>
                <input type="text" required value={formData.nama} onChange={(e) => setFormData({...formData, nama: keJudul(e.target.value)})} className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-blue-500 outline-none" />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1">Nama Perusahaan (Opsional)</label>
                <input type="text" value={formData.nama_perusahaan} onChange={(e) => setFormData({...formData, nama_perusahaan: keJudul(e.target.value)})} className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-blue-500 outline-none" />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1">No. HP (WhatsApp)</label>
                <input type="text" value={formData.nomor_hp} onChange={(e) => setFormData({...formData, nomor_hp: e.target.value})} placeholder="0812xxxx" className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-blue-500 outline-none" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-400 mb-1">Fee Online (Rp / tiket dewasa)</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={formData.fee_online}
                    onChange={(e) => setFormData({...formData, fee_online: e.target.value})}
                    placeholder="0"
                    className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-blue-500 outline-none"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    Ditambahkan ke harga tiket yang dibeli online. 0 / kosong = tanpa biaya.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-400 mb-1">Fee Offline (Rp / tiket dewasa)</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={formData.fee_offline}
                    onChange={(e) => setFormData({...formData, fee_offline: e.target.value})}
                    placeholder="0"
                    className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-blue-500 outline-none"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    Potongan penjualan offline pemilik (net = penjualan - fee). 0 / kosong = tanpa potongan.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1">Email (Kunci Login)</label>
                <input type="email" required value={formData.email} onChange={(e) => setFormData({...formData, email: e.target.value})} disabled={editingId !== null} className={`w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-blue-500 outline-none ${editingId ? 'opacity-50 cursor-not-allowed' : ''}`} />
              </div>

              {!editingId && (
                <div>
                  <label className="block text-xs font-bold text-gray-400 mb-1">Password Sementara</label>
                  <input type="text" required value={formData.password} onChange={(e) => setFormData({...formData, password: e.target.value})} className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-blue-500 outline-none" />
                </div>
              )}

              {pesan && (
                <div className={`p-3 rounded text-sm ${pesan.includes('Berhasil') ? 'bg-green-900/50 text-green-300 border border-green-800' : 'bg-red-900/50 text-red-300 border border-red-800'}`}>
                  {pesan}
                </div>
              )}

              <div className="flex justify-end gap-2 mt-4 pt-2">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 rounded text-gray-300 hover:bg-gray-700 text-sm font-medium">Batal</button>
                <button type="submit" disabled={isSubmitting} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded font-bold text-sm disabled:opacity-50">{isSubmitting ? <SpinTombol teks="Menyimpan..." /> : 'Simpan'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {hapusTarget && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-800 rounded-xl shadow-2xl w-full max-w-md border border-red-700 overflow-hidden">
            <div className="flex justify-between items-center p-4 border-b border-gray-700">
              <h3 className="font-bold text-lg text-red-400">Hapus Permanen Penyewa</h3>
              <button onClick={() => setHapusTarget(null)} className="text-gray-400 hover:text-white">&times;</button>
            </div>

            <form onSubmit={handleHapusPermanen} className="p-4 space-y-4">
              <p className="text-sm text-gray-300">
                <span className="font-bold text-white">{hapusTarget.nama_perusahaan || hapusTarget.nama}</span> ({hapusTarget.email})
              </p>

              <ul className="text-xs text-red-300 bg-red-950/40 border border-red-900 rounded p-3 space-y-1">
                <li>• Semua kapal, jadwal, kursi, tiket, pembayaran, refund dihapus.</li>
                <li>• Semua staf &amp; agen penyewa ini dihapus.</li>
                <li>• Akun Admin Utama penyewa ini dihapus permanen.</li>
                <li>• Hanya catatan: nama pemilik, nama perusahaan, email, no HP.</li>
                <li className="font-bold">Tindakan ini TIDAK bisa dibatalkan.</li>
              </ul>

              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1">
                  Ketik <span className="text-white">{hapusTarget.nama_perusahaan || hapusTarget.nama}</span> untuk konfirmasi
                </label>
                <input
                  type="text"
                  value={hapusKetik}
                  onChange={(e) => setHapusKetik(e.target.value)}
                  className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-white text-sm focus:border-red-500 outline-none"
                  autoFocus
                />
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setHapusTarget(null)} className="px-4 py-2 rounded text-gray-300 hover:bg-gray-700 text-sm font-medium">Batal</button>
                <button
                  type="submit"
                  disabled={hapusLoading || hapusKetik.trim().toLowerCase() !== (hapusTarget.nama_perusahaan || hapusTarget.nama).trim().toLowerCase()}
                  className="bg-red-700 hover:bg-red-600 text-white px-4 py-2 rounded font-bold text-sm disabled:bg-gray-600 disabled:cursor-not-allowed"
                >
                  {hapusLoading ? <SpinTombol teks="Menghapus..." /> : 'Hapus Permanen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}