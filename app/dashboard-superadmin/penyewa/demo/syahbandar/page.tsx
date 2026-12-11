'use client'

// app/dashboard-superadmin/penyewa/demo/syahbandar/page.tsx
// Kelola AKUN SYAHBANDAR di database DEMO dari Superadmin REAL.
//
// Kenapa halaman ini ada: demo tidak punya Superadmin sendiri, sedangkan akun
// syahbandar dibutuhkan untuk menguji alur manifest di environment demo. Akun
// ditulis ke database demo lewat server (service key demo tidak pernah dikirim
// ke browser), database REAL tidak disentuh.
//
// Halaman kembarannya di REAL: /superadmin/pusat-kontrol/admin/syahbandar.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { pilihanLokasi, useLokasiOperasional } from '@/lib/lokasi'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import { keJudul } from '@/lib/teks'

type AkunSyahbandarDemo = {
  id: string
  nama: string
  lokasi: string | null
  unit: string | null
  nomor_hp: string | null
  aktif: boolean | null
  created_at: string | null
}

export default function SyahbandarDemoPage() {
  const router = useRouter()

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [akunList, setAkunList] = useState<AkunSyahbandarDemo[]>([])
  const [token, setToken] = useState('')

  // Daftar daerah/pos diambil dari Master Rute REAL (sumber tunggal yang sama
  // dengan form Agen/Syahbandar). Nama daerah platform memang sama di demo.
  const { lokasiList, memuatLokasi } = useLokasiOperasional()

  const [pesanSukses, setPesanSukses] = useState('')
  const [judulSukses, setJudulSukses] = useState('Akun syahbandar demo disimpan')

  // Form tambah (terbuka di atas tabel, sama seperti Daftar Penyewa Demo).
  const [formTerbuka, setFormTerbuka] = useState(false)
  const [simpan, setSimpan] = useState(false)
  const [pesanGagal, setPesanGagal] = useState('')
  const [form, setForm] = useState({
    nama: '',
    lokasi: '',
    unit: '',
    nomor_hp: '',
    password: ''
  })

  // Edit satu akun (password dikosongkan = tidak direset).
  const [editTarget, setEditTarget] = useState<AkunSyahbandarDemo | null>(null)
  const [editForm, setEditForm] = useState({
    nama: '',
    lokasi: '',
    unit: '',
    nomor_hp: '',
    password: '',
    aktif: true
  })
  const [editSimpan, setEditSimpan] = useState(false)
  const [editGagal, setEditGagal] = useState('')

  // Hapus permanen (wajib mengetik nama akun).
  const [hapusTarget, setHapusTarget] = useState<AkunSyahbandarDemo | null>(null)
  const [hapusKetik, setHapusKetik] = useState('')
  const [hapusLoading, setHapusLoading] = useState(false)
  const [hapusGagal, setHapusGagal] = useState('')

  const demoUrl = String(process.env.NEXT_PUBLIC_DEMO_URL || '').replace(/\/+$/, '')

  async function muatAkun(tokenSesi: string) {
    const response = await fetch('/api/superadmin/demo/syahbandar', {
      headers: { Authorization: `Bearer ${tokenSesi}` },
      cache: 'no-store'
    })
    const hasil = await response.json()
    if (!response.ok) throw new Error(hasil.error || 'Gagal memuat akun syahbandar demo.')
    setAkunList((hasil.akun || []) as AkunSyahbandarDemo[])
  }

  useEffect(() => {
    async function loadData() {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        router.push('/superadmin')
        return
      }

      const { data: profil } = await supabase
        .from('profiles')
        .select('id, role')
        .eq('id', session.user.id)
        .maybeSingle()

      if (!profil || (profil.role || '').trim().toLowerCase() !== 'superadmin') {
        router.push('/superadmin')
        return
      }

      try {
        setToken(session.access_token)
        await muatAkun(session.access_token)
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Gagal memuat akun syahbandar demo.')
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [router])

  async function handleTambah(e: React.FormEvent) {
    e.preventDefault()
    if (simpan) return

    if (!form.lokasi.trim()) {
      setPesanGagal('Daerah/pos wajib dipilih. Satu akun hanya membuka manifest daerah itu.')
      return
    }
    if (!form.nama.trim() || !form.unit.trim() || !form.password) {
      setPesanGagal('Nama akun, instansi, dan password wajib diisi. Nomor HP boleh dikosongkan.')
      return
    }
    if (form.password.length < 8) {
      setPesanGagal('Password minimal 8 karakter.')
      return
    }

    setSimpan(true)
    setPesanSukses('')
    setPesanGagal('')

    try {
      const response = await fetch('/api/superadmin/demo/syahbandar', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(form)
      })
      const hasil = await response.json()
      if (!response.ok) throw new Error(hasil.error || 'Gagal membuat akun syahbandar demo.')

      setJudulSukses('Akun syahbandar demo dibuat')
      setPesanSukses(
        `Akun ${form.nama} (${form.lokasi}) dibuat di database demo. Petugas login di ` +
        `${demoUrl || 'deployment demo'}/login (tab Syahbandar) hanya dengan password yang tadi diisi.`
      )
      setForm({ nama: '', lokasi: '', unit: '', nomor_hp: '', password: '' })
      setFormTerbuka(false)
      await muatAkun(token)
    } catch (err: unknown) {
      setPesanGagal(err instanceof Error ? err.message : 'Gagal membuat akun syahbandar demo.')
    } finally {
      setSimpan(false)
    }
  }

  function bukaEdit(a: AkunSyahbandarDemo) {
    setPesanSukses('')
    setPesanGagal('')
    setEditGagal('')
    setEditTarget(a)
    setEditForm({
      nama: a.nama || '',
      lokasi: a.lokasi || '',
      unit: a.unit || '',
      nomor_hp: a.nomor_hp || '',
      password: '',
      aktif: a.aktif !== false
    })
  }

  async function handleSimpanEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editTarget || editSimpan) return

    if (!editForm.lokasi.trim()) {
      setEditGagal('Daerah/pos wajib dipilih supaya akun ini punya daerah tugas.')
      return
    }
    if (!editForm.nama.trim() || !editForm.unit.trim()) {
      setEditGagal('Nama akun dan instansi wajib diisi. Nomor HP boleh dikosongkan.')
      return
    }
    if (editForm.password && editForm.password.length < 8) {
      setEditGagal('Password minimal 8 karakter.')
      return
    }

    setEditSimpan(true)
    setEditGagal('')

    try {
      const response = await fetch(`/api/superadmin/demo/syahbandar/${editTarget.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(editForm)
      })
      const hasil = await response.json()
      if (!response.ok) throw new Error(hasil.error || 'Gagal menyimpan perubahan.')

      setJudulSukses('Akun syahbandar demo diperbarui')
      setPesanSukses(
        `Data ${editForm.nama} (${editForm.lokasi}) tersimpan.` +
        (editForm.password ? ' Password baru sudah aktif.' : ' Password tidak diubah.') +
        (editForm.aktif ? '' : ' Akun nonaktif: tidak bisa login sampai diaktifkan lagi.')
      )
      setEditTarget(null)
      await muatAkun(token)
    } catch (err: unknown) {
      setEditGagal(err instanceof Error ? err.message : 'Gagal menyimpan perubahan.')
    } finally {
      setEditSimpan(false)
    }
  }

  async function toggleAktif(a: AkunSyahbandarDemo) {
    const aksiBaru = a.aktif === false
    const konfirmasi = aksiBaru
      ? `Aktifkan kembali akun syahbandar ${a.nama}?`
      : `Nonaktifkan akun syahbandar ${a.nama}?\n\nAkun ini tidak akan bisa login lagi.`
    if (!confirm(konfirmasi)) return

    setPesanSukses('')
    setPesanGagal('')

    try {
      const response = await fetch(`/api/superadmin/demo/syahbandar/${a.id}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ aktif: aksiBaru })
      })
      const hasil = await response.json()
      if (!response.ok) throw new Error(hasil.error || 'Gagal mengubah status akun.')

      setJudulSukses(aksiBaru ? 'Akun diaktifkan' : 'Akun dinonaktifkan')
      setPesanSukses(`Akun ${a.nama} (${a.lokasi || '-'}) berhasil di${aksiBaru ? 'aktifkan' : 'nonaktifkan'}.`)
      await muatAkun(token)
    } catch (err: unknown) {
      setPesanGagal(err instanceof Error ? err.message : 'Gagal mengubah status akun.')
    }
  }

  function bukaHapus(a: AkunSyahbandarDemo) {
    setPesanSukses('')
    setPesanGagal('')
    setHapusGagal('')
    setHapusKetik('')
    setHapusTarget(a)
  }

  async function handleHapus(e: React.FormEvent) {
    e.preventDefault()
    if (!hapusTarget || hapusLoading) return
    if (hapusKetik.trim().toLowerCase() !== (hapusTarget.nama || '').trim().toLowerCase()) return

    setHapusLoading(true)
    setHapusGagal('')

    try {
      const response = await fetch(`/api/superadmin/demo/syahbandar/${hapusTarget.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      const hasil = await response.json()
      if (!response.ok) throw new Error(hasil.error || 'Gagal menghapus akun syahbandar demo.')

      setJudulSukses('Akun syahbandar demo dihapus')
      setPesanSukses(hasil.message || `${hapusTarget.nama} dihapus dari database demo.`)
      setHapusTarget(null)
      setHapusKetik('')
      await muatAkun(token)
    } catch (err: unknown) {
      setHapusGagal(err instanceof Error ? err.message : 'Gagal menghapus akun syahbandar demo.')
    } finally {
      setHapusLoading(false)
    }
  }


  if (loading) {
    return <MemuatPenuh gelap teks="Memuat akun syahbandar demo..." />
  }

  return (
    <div className="min-h-screen bg-gray-900 p-6 text-white">
      <div className="max-w-6xl mx-auto">

        <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">Akun Syahbandar Demo</h1>
            <p className="text-sm text-gray-400">Dibaca langsung dari database demo. Database REAL tidak disentuh.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => {
                setPesanSukses('')
                setPesanGagal('')
                setFormTerbuka((buka) => !buka)
              }}
              className="bg-green-700 hover:bg-green-600 text-white px-4 py-2 rounded text-sm font-bold"
            >
              + Tambah Akun
            </button>
            <button
              onClick={() => router.push('/dashboard-superadmin/penyewa/demo')}
              className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium"
            >
              &larr; Kembali
            </button>
          </div>
        </div>

        <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 mb-6">
          <p className="text-sm font-bold text-white">Satu akun = satu daerah / pos</p>
          <p className="text-xs text-gray-400 mt-1">
            Akun syahbandar demo hanya membuka manifest daerahnya sendiri dan login lewat halaman Login
            (tab Syahbandar) memakai password — tanpa nomor HP/email. Akun dibuat dari REAL lalu ditulis ke
            database demo lewat server; service key demo tidak pernah dikirim ke browser.
          </p>
        </div>

        {pesanSukses && (
          <div className="bg-green-950 border border-green-800 rounded-xl p-4 mb-4">
            <p className="text-sm font-bold text-green-200">{judulSukses}</p>
            <p className="text-xs text-green-100 mt-1 break-words">{pesanSukses}</p>
          </div>
        )}

        {formTerbuka && (
          <form onSubmit={handleTambah} className="bg-gray-800 border border-gray-700 rounded-xl p-5 mb-6">
            <p className="text-sm font-bold text-white">Tambah Akun Syahbandar Demo</p>
            <p className="text-xs text-gray-400 mt-1 mb-4">
              Petugas memakai password di bawah untuk login di {demoUrl || 'deployment demo'}/login (tab
              Syahbandar). Catat dan serahkan langsung — password tidak dikirim lewat email/WA.
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-xs font-bold text-gray-300">Daerah / Pos *</span>
                <select
                  value={form.lokasi}
                  onChange={(e) => {
                    const daerah = e.target.value
                    setForm((lama) => {
                      const baru = { ...lama, lokasi: daerah }
                      // Nama & instansi diisi otomatis mengikuti pola pemilik
                      // (Syahbandar Tarakan, KSOP Tarakan) tetapi tetap bisa diubah.
                      if (daerah) {
                        if (!lama.nama.trim() || lama.nama.trim().toLowerCase().startsWith('syahbandar')) {
                          baru.nama = `Syahbandar ${daerah}`
                        }
                        if (!lama.unit.trim() || lama.unit.trim().toLowerCase().startsWith('ksop')) {
                          baru.unit = `KSOP ${daerah}`
                        }
                      }
                      return baru
                    })
                  }}
                  required
                  className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white focus:border-green-600 focus:outline-none"
                >
                  <option value="">{memuatLokasi ? 'Memuat daftar daerah…' : '— Pilih daerah —'}</option>
                  {pilihanLokasi(lokasiList, form.lokasi).map((d) => (
                    <option key={`tambah-${d}`} value={d}>{d}</option>
                  ))}
                </select>
                <span className="mt-1 block text-xs text-gray-500">
                  Daftar daerah diambil dari Master Rute (Daerah) di database REAL.
                </span>
              </label>

              <label className="block">
                <span className="text-xs font-bold text-gray-300">Nama Akun *</span>
                <input
                  type="text"
                  value={form.nama}
                  onChange={(e) => setForm({ ...form, nama: keJudul(e.target.value) })}
                  required
                  placeholder="Syahbandar Tarakan"
                  className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-green-600 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-xs font-bold text-gray-300">Instansi *</span>
                <input
                  type="text"
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: keJudul(e.target.value) })}
                  required
                  placeholder="Contoh: KSOP Tarakan"
                  className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-green-600 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-xs font-bold text-gray-300">Nomor HP (opsional)</span>
                <input
                  type="tel"
                  value={form.nomor_hp}
                  onChange={(e) => setForm({ ...form, nomor_hp: e.target.value })}
                  placeholder="08xxxxxxxxxx (boleh dikosongkan)"
                  className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-green-600 focus:outline-none"
                />
                <span className="mt-1 block text-xs text-gray-500">Hanya untuk kontak/WA, bukan untuk login.</span>
              </label>

              <label className="block sm:col-span-2">
                <span className="text-xs font-bold text-gray-300">Password *</span>
                <input
                  type="text"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  required
                  minLength={8}
                  placeholder="Minimal 8 karakter"
                  autoComplete="new-password"
                  className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-green-600 focus:outline-none"
                />
                <span className="mt-1 block text-xs text-gray-500">
                  Login Syahbandar hanya memakai password. Kalau dua akun memakai password sama, saat login
                  akan diminta memilih nama — pastikan tiap akun beda password.
                </span>
              </label>
            </div>

            {pesanGagal && (
              <p className="mt-3 whitespace-pre-wrap rounded border border-red-800 bg-red-950 p-2 text-xs text-red-300">
                {pesanGagal}
              </p>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={simpan}
                className="rounded bg-green-700 px-4 py-2 text-sm font-bold text-white hover:bg-green-600 disabled:bg-gray-600"
              >
                {simpan ? <SpinTombol teks="Menyimpan..." /> : 'Simpan Akun'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormTerbuka(false)
                  setPesanGagal('')
                }}
                className="rounded bg-gray-700 px-4 py-2 text-sm font-medium text-white hover:bg-gray-600"
              >
                Batal
              </button>
            </div>
          </form>
        )}

        {error ? (
          <div className="bg-red-950 border border-red-800 rounded-xl p-5">
            <p className="text-sm font-bold text-red-200">Demo belum bisa dibaca</p>
            <p className="text-xs text-red-100 mt-2 whitespace-pre-wrap">{error}</p>
          </div>
        ) : (
          <div className="bg-gray-800 rounded-xl shadow-lg border border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-gray-300">
                <thead className="bg-gray-900 text-xs uppercase text-gray-400 border-b border-gray-700">
                  <tr>
                    <th className="px-6 py-4">Nama Akun</th>
                    <th className="px-6 py-4">Daerah / Pos</th>
                    <th className="px-6 py-4">Instansi</th>
                    <th className="px-6 py-4">Kontak</th>
                    <th className="px-6 py-4">Status</th>
                    <th className="px-6 py-4">Dibuat</th>
                    <th className="px-6 py-4 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-700">
                  {akunList.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-10 text-center text-gray-500 italic">
                        Belum ada akun syahbandar demo.
                      </td>
                    </tr>
                  ) : (
                    akunList.map((a) => (
                      <tr key={a.id} className="hover:bg-gray-750 transition">
                        <td className="px-6 py-4">
                          <p className="font-bold text-white">{a.nama}</p>
                        </td>
                        <td className="px-6 py-4">
                          {a.lokasi ? (
                            <span className="rounded border border-blue-800 bg-blue-950 px-2 py-1 text-xs font-bold text-blue-300">
                              {a.lokasi}
                            </span>
                          ) : (
                            <span className="text-xs italic text-red-400">Belum diisi — semua daerah</span>
                          )}
                        </td>
                        <td className="px-6 py-4">{a.unit || '-'}</td>
                        <td className="px-6 py-4">
                          {a.nomor_hp ? (
                            <span className="text-green-400">{a.nomor_hp}</span>
                          ) : (
                            <span className="text-xs italic text-gray-500">Tanpa No HP</span>
                          )}
                        </td>
                        <td className="px-6 py-4">
                          <span className={`rounded px-2 py-1 text-xs font-bold ${a.aktif === false ? 'bg-red-900 text-red-300' : 'bg-green-900 text-green-300'}`}>
                            {a.aktif === false ? 'Nonaktif' : 'Aktif'}
                          </span>
                        </td>
                        <td className="px-6 py-4">
                          {a.created_at ? new Date(a.created_at).toLocaleDateString('id-ID') : '-'}
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
                            <button
                              onClick={() => bukaEdit(a)}
                              className="text-xs font-bold text-blue-400 hover:text-blue-300"
                            >
                              Edit
                            </button>
                            <button
                              onClick={() => toggleAktif(a)}
                              className={`text-xs font-bold ${a.aktif === false ? 'text-green-400 hover:text-green-300' : 'text-orange-400 hover:text-orange-300'}`}
                            >
                              {a.aktif === false ? 'Aktifkan' : 'Nonaktifkan'}
                            </button>
                            <button
                              onClick={() => bukaHapus(a)}
                              className="text-xs font-bold text-red-500 hover:text-red-400"
                            >
                              Hapus
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <p className="mt-4 text-xs text-gray-500">
          Kirim link <span className="font-mono">{demoUrl || 'deployment demo'}/login</span> (tab Syahbandar)
          dan sampaikan password secara langsung — bukan lewat WA/chat. Tombol{' '}
          <span className="font-semibold text-red-400">Hapus</span> permanen; pakai{' '}
          <span className="font-semibold">Nonaktifkan</span> kalau hanya ingin menutup akses sementara.
        </p>
      </div>

      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-xl border border-gray-700 bg-gray-800 shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-700 p-4">
              <h3 className="text-lg font-bold text-white">Edit Akun Syahbandar Demo</h3>
              <button
                onClick={() => setEditTarget(null)}
                className="text-xl leading-none text-gray-400 hover:text-white"
                aria-label="Tutup"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSimpanEdit} className="space-y-4 p-4">
              <p className="text-xs text-gray-400">
                Perubahan langsung ditulis ke database demo. Password hanya diganti kalau kolomnya diisi.
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-bold text-gray-300">Nama Akun *</span>
                  <input
                    type="text"
                    required
                    value={editForm.nama}
                    onChange={(e) => setEditForm({ ...editForm, nama: keJudul(e.target.value) })}
                    className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-gray-300">Daerah / Pos *</span>
                  <select
                    value={editForm.lokasi}
                    onChange={(e) => setEditForm({ ...editForm, lokasi: e.target.value })}
                    required
                    className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                  >
                    <option value="">{memuatLokasi ? 'Memuat…' : '— Pilih daerah —'}</option>
                    {pilihanLokasi(lokasiList, editForm.lokasi).map((d) => (
                      <option key={`edit-${d}`} value={d}>{d}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-gray-300">Instansi *</span>
                  <input
                    type="text"
                    required
                    value={editForm.unit}
                    onChange={(e) => setEditForm({ ...editForm, unit: keJudul(e.target.value) })}
                    className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-gray-300">Nomor HP (opsional)</span>
                  <input
                    type="tel"
                    value={editForm.nomor_hp}
                    onChange={(e) => setEditForm({ ...editForm, nomor_hp: e.target.value })}
                    placeholder="08xxxxxxxxxx"
                    className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-gray-300">Password Baru (opsional)</span>
                  <input
                    type="text"
                    value={editForm.password}
                    onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                    placeholder="Kosongkan bila tidak diganti"
                    autoComplete="new-password"
                    className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-blue-500 focus:outline-none"
                  />
                  <span className="mt-1 block text-xs text-gray-500">Minimal 8 karakter.</span>
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-gray-300">Status Akun</span>
                  <select
                    value={editForm.aktif ? 'aktif' : 'nonaktif'}
                    onChange={(e) => setEditForm({ ...editForm, aktif: e.target.value === 'aktif' })}
                    className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                  >
                    <option value="aktif">Aktif (bisa login)</option>
                    <option value="nonaktif">Nonaktif (tidak bisa login)</option>
                  </select>
                </label>
              </div>

              {editGagal && (
                <p className="whitespace-pre-wrap rounded border border-red-800 bg-red-950 p-2 text-xs text-red-300">
                  {editGagal}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="rounded px-4 py-2 text-sm font-medium text-gray-300 hover:bg-gray-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={editSimpan}
                  className="rounded bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:bg-gray-600"
                >
                  {editSimpan ? <SpinTombol teks="Menyimpan..." /> : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {hapusTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-red-700 bg-gray-800 shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-700 p-4">
              <h3 className="text-lg font-bold text-red-400">Hapus Akun Syahbandar Demo</h3>
              <button
                onClick={() => setHapusTarget(null)}
                className="text-xl leading-none text-gray-400 hover:text-white"
                aria-label="Tutup"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleHapus} className="space-y-4 p-4">
              <p className="text-sm text-gray-300">
                <span className="font-bold text-white">{hapusTarget.nama}</span>
                {hapusTarget.lokasi ? ` (${hapusTarget.lokasi})` : ''}
              </p>

              <ul className="space-y-1 rounded border border-red-900 bg-red-950/40 p-3 text-xs text-red-300">
                <li>&bull; Akun profil syahbandar dihapus dari database demo.</li>
                <li>&bull; Kalau akun ini pernah login, akun login demo-nya ikut dihapus.</li>
                <li className="font-bold">Tindakan ini TIDAK bisa dibatalkan.</li>
              </ul>

              <label className="block">
                <span className="text-xs font-bold text-gray-400">
                  Ketik <span className="text-white">{hapusTarget.nama}</span> untuk konfirmasi
                </span>
                <input
                  type="text"
                  value={hapusKetik}
                  onChange={(e) => setHapusKetik(e.target.value)}
                  autoFocus
                  className="mt-1 w-full rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white focus:border-red-500 focus:outline-none"
                />
              </label>

              {hapusGagal && (
                <p className="whitespace-pre-wrap rounded border border-red-800 bg-red-950 p-2 text-xs text-red-300">
                  {hapusGagal}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setHapusTarget(null)}
                  className="rounded px-4 py-2 text-sm font-medium text-gray-300 hover:bg-gray-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={
                    hapusLoading ||
                    hapusKetik.trim().toLowerCase() !== (hapusTarget.nama || '').trim().toLowerCase()
                  }
                  className="rounded bg-red-700 px-4 py-2 text-sm font-bold text-white hover:bg-red-600 disabled:cursor-not-allowed disabled:bg-gray-600"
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


