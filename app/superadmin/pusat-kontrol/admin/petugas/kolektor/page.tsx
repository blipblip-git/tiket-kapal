'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import { fieldPasswordBaru } from '@/lib/password'
import { validasiNomorHpUnik, pesanGagalSimpanAkun } from '@/lib/validasiAkun'
import { normalisasiNomorHp } from '@/lib/nomorHp'
import { UNIT_KOLEKTOR, adalahKolektor } from '@/lib/kolektor'
import { useLokasiOperasional, pilihanLokasi, singkatLokasi } from '@/lib/lokasi'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import BarisAkunHp, { KepalaDaftarHp } from '@/components/DaftarAkunHp'
import { keJudul } from '@/lib/teks'

// Kolektor = akun penagih uang cash dari agen & petugas DI LOKASI YANG SAMA.
// Akun ini hanya bisa membuka Laporan Penjualan Harian (read-only) dan cetak.
export default function AdminPetugasKolektorPage() {
  const router = useRouter()
  const [me, setMe] = useState<Profile | null>(null)
  const [kolektor, setKolektor] = useState<Profile[]>([])
  const [loading, setLoading] = useState(true)
  const [aksesDitolak, setAksesDitolak] = useState(false)
  const [aksiLoading, setAksiLoading] = useState<string | null>(null)
  const [pesan, setPesan] = useState<{ tipe: 'ok' | 'err'; teks: string } | null>(null)

  // Form tambah
  const [modalTambah, setModalTambah] = useState(false)
  const [inputNama, setInputNama] = useState('')
  const [inputHp, setInputHp] = useState('')
  const [inputPass, setInputPass] = useState('')
  const [inputLokasi, setInputLokasi] = useState('Tarakan')
  const [modalLoading, setModalLoading] = useState(false)
  const [modalPesan, setModalPesan] = useState<string | null>(null)

  // Edit inline
  const [editId, setEditId] = useState<string | null>(null)
  const [editNama, setEditNama] = useState('')
  const [editHp, setEditHp] = useState('')
  const [editPass, setEditPass] = useState('')
  const [editLokasi, setEditLokasi] = useState('Tarakan')
  const [editLoading, setEditLoading] = useState(false)

  // Lokasi dari Master Rute (master_kota + master_rute).
  const { lokasiList } = useLokasiOperasional()

  // Form tambah: pakai lokasi pertama Master Rute kalau default tidak ada di sana
  // (nilai turunan, bukan setState di dalam effect).
  const inputLokasiForm = lokasiList.length === 0 || lokasiList.includes(inputLokasi)
    ? inputLokasi
    : lokasiList[0]

  useEffect(() => {
    async function init() {
      let profile = await getProfile()
      if (!profile) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) profile = sesiLokal as unknown as Profile
      }
      if (!profile) {
        router.push('/superadmin')
        return
      }

      // Halaman ini hanya untuk Admin Utama penyewa (akun petugas = akun tenant).
      // Kolektor, petugas, agen, dan Superadmin tidak boleh membuka manajemen akun.
      const role = (profile.role || '').trim().toLowerCase()
      if (role !== 'admin_utama') {
        setAksesDitolak(true)
        setPesan({ tipe: 'err', teks: 'Akses ditolak. Halaman ini hanya untuk Admin Utama penyewa.' })
        setLoading(false)
        return
      }

      const targetOperatorId = profile.operator_id || profile.id

      setMe({ ...profile, operator_id: targetOperatorId, id: targetOperatorId } as Profile)
      await loadKolektor(targetOperatorId)
      setLoading(false)
    }
    init()
  }, [router])

  async function loadKolektor(operatorId: string) {
    // Akun kolektor bisa tersimpan dengan role 'kolektor' (database sudah
    // di-update) atau role 'petugas_loket' + unit "Kolektor" (database lama).
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .or(`role.eq.kolektor,and(role.eq.petugas_loket,unit.eq.${UNIT_KOLEKTOR})`)
      .eq('operator_id', operatorId)
      .order('nama', { ascending: true })

    if (error) {
      setPesan({ tipe: 'err', teks: 'Gagal load data: ' + error.message })
      return
    }
    setKolektor(((data || []) as Profile[]).filter((p) => adalahKolektor(p)))
  }

  async function toggleAktif(target: Profile) {
    const aksiBaru = !target.aktif
    const konfirmasi = aksiBaru
      ? `Aktifkan kembali kolektor ${target.nama}?`
      : `Nonaktifkan kolektor ${target.nama}?\n\nAkun ini tidak akan bisa login lagi.`

    if (!confirm(konfirmasi)) return

    setAksiLoading(target.id)
    setPesan(null)

    const update: Record<string, unknown> = { aktif: aksiBaru }
    if (aksiBaru) {
      update.dinonaktifkan_oleh = null
      update.waktu_dinonaktifkan = null
    } else {
      update.dinonaktifkan_oleh = me?.nama || 'Admin'
      update.waktu_dinonaktifkan = new Date().toISOString()
      // 1 akun = 1 gadget: sesi_aktif menyimpan token perangkat, jadi pakai
      // NULL (bukan false) supaya semua perangkat yang login langsung keluar.
      update.sesi_aktif = null
    }

    const { error } = await supabase.from('profiles').update(update).eq('id', target.id)

    if (error) {
      setPesan({ tipe: 'err', teks: 'Gagal update: ' + error.message })
      setAksiLoading(null)
      return
    }

    setPesan({ tipe: 'ok', teks: `Akun ${target.nama} berhasil di${aksiBaru ? 'aktifkan' : 'nonaktifkan'}.` })
    if (me) await loadKolektor(me.id)
    setAksiLoading(null)
  }

  async function handleTambah(e: React.FormEvent) {
    e.preventDefault()
    if (!me) return
    setPesan(null)
    if (!inputNama.trim() || !inputHp.trim() || !inputPass.trim()) {
      setPesan({ tipe: 'err', teks: 'Nama, No HP, dan Password wajib diisi.' })
      return
    }
    if (inputPass.length < 8) {
      setPesan({ tipe: 'err', teks: 'Password minimal 8 karakter.' })
      return
    }

    setModalLoading(true)
    setModalPesan(null)

    const cekNomor = await validasiNomorHpUnik(inputHp)
    if (!cekNomor.ok) {
      setModalLoading(false)
      setModalPesan(cekNomor.pesan)
      return
    }

    const dasar = {
      id: crypto.randomUUID(),
      email: null,
      nomor_hp: normalisasiNomorHp(inputHp),
      nama: inputNama.trim(),
      lokasi: inputLokasiForm,
      aktif: true,
      ...(await fieldPasswordBaru(inputPass)),
      operator_id: me.id
    }

    // 1) Coba pakai role khusus 'kolektor' (butuh supabase/role-kolektor.sql).
    let { error } = await supabase
      .from('profiles')
      .insert({ ...dasar, role: 'kolektor', unit: UNIT_KOLEKTOR })

    // 2) Database lama menolak role 'kolektor' (check constraint profiles_role_check).
    //    Simpan sebagai petugas_loket + unit "Kolektor" — aplikasi tetap
    //    mengenalinya sebagai kolektor lewat adalahKolektor().
    if (error && /check constraint|profiles_role_check/i.test(error.message)) {
      const hasil = await supabase
        .from('profiles')
        .insert({ ...dasar, role: 'petugas_loket', unit: UNIT_KOLEKTOR })
      error = hasil.error
    }

    setModalLoading(false)
    if (error) {
      const teks = /check constraint|profiles_role_check/i.test(error.message)
        ? 'Database masih menolak akun baru (check constraint profiles.role). Jalankan SQL di supabase/role-kolektor.sql lalu coba lagi.'
        : pesanGagalSimpanAkun(error)
      setModalPesan(teks)
      return
    }

    setPesan({ tipe: 'ok', teks: `Kolektor ${inputNama.trim()} (${inputLokasiForm}) berhasil dibuat.` })
    setModalTambah(false)
    setInputNama(''); setInputHp(''); setInputPass(''); setInputLokasi('Tarakan')
    await loadKolektor(me.id)
  }

  function mulaiEdit(p: Profile) {
    setEditId(p.id)
    setEditNama(p.nama)
    setEditHp(p.nomor_hp || '')
    setEditPass('') // password lama tidak bisa ditampilkan (sudah di-hash)
    setEditLokasi(p.lokasi || 'Tarakan')
    setPesan(null)
  }

  function batalEdit() {
    setEditId(null)
  }

  async function handleSimpanEdit(id: string) {
    if (!editNama.trim() || !editHp.trim()) {
      setPesan({ tipe: 'err', teks: 'Nama dan No HP wajib diisi.' })
      return
    }

    setEditLoading(true)

    if (editPass) {
      if (editPass.length < 8) {
        setEditLoading(false)
        setPesan({ tipe: 'err', teks: 'Password minimal 8 karakter.' })
        return
      }
    }

    const cekNomor = await validasiNomorHpUnik(editHp, id)
    if (!cekNomor.ok) {
      setEditLoading(false)
      setPesan({ tipe: 'err', teks: cekNomor.pesan })
      return
    }

    const updateData: Record<string, unknown> = {
      nama: editNama.trim(),
      nomor_hp: normalisasiNomorHp(editHp),
      email: null,
      lokasi: editLokasi
    }

    if (editPass) {
      Object.assign(updateData, await fieldPasswordBaru(editPass))
    }

    const { error } = await supabase.from('profiles').update(updateData).eq('id', id)

    setEditLoading(false)
    if (error) {
      setPesan({ tipe: 'err', teks: pesanGagalSimpanAkun(error) })
      return
    }

    setPesan({ tipe: 'ok', teks: `Data ${editNama.trim()} berhasil diupdate.` })
    setEditId(null)
    if (me) await loadKolektor(me.id)
  }

  function kirimWA(p: Profile) {
    let noHpMurni = p.nomor_hp ? p.nomor_hp.replace(/\D/g, '') : ''
    if (noHpMurni.startsWith('0')) noHpMurni = '62' + noHpMurni.slice(1)

    const pesan = `Halo ${p.nama}, ini pesan dari Admin. Berikut informasi akun Kolektor Anda:\n\nNo HP: ${p.nomor_hp || noHpMurni}\nRole: Petugas Kolektor\nLokasi: ${p.lokasi || '-'}\n\nPassword TIDAK dikirim lewat chat demi keamanan. Minta Admin mereset password bila lupa.`
    window.open(`https://wa.me/${noHpMurni}?text=${encodeURIComponent(pesan)}`, '_blank')
  }

  if (loading) return <MemuatPenuh teks="Memuat data kolektor…" />
  if (aksesDitolak) return <p className="p-6 text-center text-red-600 mt-10">Akses ditolak. Halaman ini hanya untuk Admin Utama atau Superadmin aktif.</p>

  // Urut seperti Manajemen Petugas: per lokasi lalu per nama.
  const kolektorUrut = [...kolektor].sort((a, b) => {
    const lokA = String(a.lokasi || 'Tarakan').trim()
    const lokB = String(b.lokasi || 'Tarakan').trim()
    if (lokA !== lokB) return lokA.localeCompare(lokB, 'id')
    return a.nama.localeCompare(b.nama, 'id')
  })

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-6xl mx-auto">

        {/* HEADER */}
        <div className="mb-6 flex flex-col md:flex-row md:items-start md:justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl md:text-2xl font-bold text-gray-800">
              Manajemen Petugas Kolektor
            </h1>
          </div>
          <div className="flex gap-2 w-full md:w-auto">
            <button onClick={() => { setModalPesan(null); setModalTambah(true) }} className="flex-1 md:flex-none whitespace-nowrap bg-green-600 text-white px-4 py-2 rounded shadow hover:bg-green-700 text-sm font-medium">
              + Tambah Kolektor
            </button>
            <button onClick={() => router.push('/superadmin/pusat-kontrol/admin/petugas')} className="flex-1 md:flex-none whitespace-nowrap text-sm bg-white border border-gray-300 text-gray-700 hover:bg-gray-100 px-3 py-2 rounded shadow-sm font-medium">
              ← Kembali
            </button>
          </div>
        </div>

        {pesan && (
          <div className={`mb-4 px-4 py-3 rounded-lg text-sm ${pesan.tipe === 'ok' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
            {pesan.teks}
          </div>
        )}

        {/* DAFTAR KOLEKTOR (satu tabel ringkas seperti Manajemen Petugas) */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          {/* HP & tablet: daftar ringkas No | Nama | Lokasi/Hp | Aksi | Status */}
          <div className="lg:hidden">
            <KepalaDaftarHp labelNama="Nama" />
            {kolektorUrut.map((p, idx) => {
              if (editId === p.id) {
                return (
                  <div key={p.id} className="px-2.5 py-3 border-b border-yellow-200 bg-yellow-50">
                    <p className="text-[11px] font-bold text-gray-700 mb-1">
                      Edit kolektor {idx + 1}. {p.nama}
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input name="edit-nama" aria-label="Nama petugas"
                        type="text"
                        value={editNama}
                        onChange={(e) => setEditNama(e.target.value)}
                        placeholder="Nama"
                        className="col-span-2 border rounded px-2 py-1 text-[12px] text-gray-900"
                      />
                      <select name="edit-lokasi" aria-label="Lokasi tugas"
                        value={editLokasi}
                        onChange={(e) => setEditLokasi(e.target.value)}
                        className="border rounded px-1 py-1 text-[12px] text-gray-900"
                      >
                        {pilihanLokasi(lokasiList, editLokasi).map((lok) => (
                          <option key={lok} value={lok}>{lok}</option>
                        ))}
                      </select>
                      <input name="edit-hp" aria-label="Nomor HP"
                        type="tel"
                        value={editHp}
                        onChange={(e) => setEditHp(e.target.value)}
                        placeholder="No HP"
                        className="border rounded px-2 py-1 text-[12px] text-gray-900"
                      />
                      <input name="edit-pass" aria-label="Password baru (opsional)"
                        type="text"
                        value={editPass}
                        onChange={(e) => setEditPass(e.target.value)}
                        placeholder="Pass baru (opsional)"
                        className="col-span-2 border rounded px-2 py-1 text-[12px] text-gray-900"
                      />
                    </div>
                    <div className="mt-2 flex gap-1.5">
                      <button
                        onClick={() => handleSimpanEdit(p.id)}
                        disabled={editLoading}
                        className="bg-blue-600 text-white px-3 py-1 rounded text-[11px] font-bold disabled:opacity-50"
                      >
                        {editLoading ? '...' : 'Simpan'}
                      </button>
                      <button
                        onClick={batalEdit}
                        disabled={editLoading}
                        className="bg-gray-400 text-white px-3 py-1 rounded text-[11px] disabled:opacity-50"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                )
              }

              return (
                <BarisAkunHp
                  key={p.id}
                  nomor={idx + 1}
                  nama={p.nama}
                  lokasi={String(p.lokasi || 'Tarakan').trim()}
                  hp={p.nomor_hp}
                  aktif={!!p.aktif}
                  memproses={aksiLoading === p.id}
                  onWA={() => kirimWA(p)}
                  onEdit={() => mulaiEdit(p)}
                  onToggle={() => toggleAktif(p)}
                />
              )
            })}
            {kolektorUrut.length === 0 && (
              <div className="text-center py-8">
                <p className="text-sm text-gray-500">Belum ada data kolektor.</p>
              </div>
            )}
          </div>

          {/* Desktop: tabel lengkap */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b">
                  <tr>
                    <th className="text-left px-4 py-3 w-12">No</th>
                    <th className="text-left px-4 py-3">Nama</th>
                    <th className="text-left px-4 py-3">Lokasi Tugas</th>
                    <th className="text-left px-4 py-3">No. HP</th>
                    <th className="text-center px-4 py-3">Status</th>
                    <th className="text-center px-4 py-3">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {kolektorUrut.map((p, idx) => {
                    if (editId === p.id) {
                      return (
                        <tr key={p.id} className="bg-yellow-50 border-t border-yellow-200">
                          <td className="px-4 py-2 text-center font-bold">{idx + 1}</td>
                          <td className="px-4 py-2"><input name="edit-nama" aria-label="Nama petugas" type="text" value={editNama} onChange={(e) => setEditNama(e.target.value)} className="border rounded px-2 py-1 w-full text-gray-900" /></td>
                          <td className="px-4 py-2">
                            <select name="edit-lokasi" aria-label="Lokasi tugas" value={editLokasi} onChange={(e) => setEditLokasi(e.target.value)} className="border rounded px-2 py-1 text-gray-900 w-full">
                              {pilihanLokasi(lokasiList, editLokasi).map((lok) => <option key={lok} value={lok}>{lok}</option>)}
                            </select>
                          </td>
                          <td className="px-4 py-2 space-y-1">
                            <input name="edit-hp" aria-label="Nomor HP" type="tel" value={editHp} onChange={(e) => setEditHp(e.target.value)} className="border rounded px-2 py-1 w-full text-gray-900" />
                            <input name="edit-pass" aria-label="Password baru (opsional)" type="text" value={editPass} onChange={(e) => setEditPass(e.target.value)} className="border rounded px-2 py-1 w-full text-gray-900" placeholder="Kosongkan jika tidak ganti password" />
                          </td>
                          <td className="px-4 py-2 text-center text-gray-400">—</td>
                          <td className="px-4 py-2 text-center space-x-1 whitespace-nowrap">
                            <button onClick={() => handleSimpanEdit(p.id)} disabled={editLoading} className="bg-blue-600 text-white px-3 py-1 rounded text-xs hover:bg-blue-700 font-bold">
                              {editLoading ? '...' : 'Simpan'}
                            </button>
                            <button onClick={batalEdit} disabled={editLoading} className="bg-gray-400 text-white px-3 py-1 rounded text-xs hover:bg-gray-500">
                              Batal
                            </button>
                          </td>
                        </tr>
                      )
                    }

                    return (
                      <tr key={p.id} className="border-t border-gray-100 hover:bg-gray-50">
                        <td className="px-4 py-3 text-center font-bold text-gray-500">{idx + 1}</td>
                        <td className="px-4 py-3 font-medium text-gray-900">{p.nama}</td>
                        <td className="px-4 py-3 font-bold text-emerald-700">{singkatLokasi(p.lokasi) || '-'}</td>
                        <td className="px-4 py-3 text-gray-600">{p.nomor_hp || '-'}</td>
                        <td className="px-4 py-3 text-center">
                          {p.aktif ? (
                            <span className="inline-block px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700">Aktif</span>
                          ) : (
                            <span className="inline-block px-2 py-1 rounded-full text-xs font-medium bg-red-100 text-red-700">Nonaktif</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center space-x-1 whitespace-nowrap">
                          <button onClick={() => kirimWA(p)} className="bg-green-100 text-green-700 px-2 py-1 rounded text-xs hover:bg-green-200 font-medium" title="Kirim WA">WA</button>
                          <button onClick={() => mulaiEdit(p)} className="bg-blue-100 text-blue-700 px-2 py-1 rounded text-xs hover:bg-blue-200">Edit</button>
                          <button onClick={() => toggleAktif(p)} disabled={aksiLoading === p.id} className={`px-2 py-1 rounded text-xs ${p.aktif ? 'bg-orange-100 text-orange-700 hover:bg-orange-200' : 'bg-green-100 text-green-700 hover:bg-green-200'}`}>
                            {aksiLoading === p.id ? '...' : p.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
          </div>
        </div>
      </div>

      {modalTambah && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-sm w-full p-6">
            <h3 className="text-lg font-bold mb-4 text-gray-800">Tambah Kolektor</h3>
            {modalPesan && (
              <div className="mb-4 px-3 py-2 rounded bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {modalPesan}
              </div>
            )}
            <form onSubmit={handleTambah}>
              <label htmlFor="input-nama" className="block text-sm font-medium text-gray-700 mb-1">Nama Lengkap</label>
              <input id="input-nama" type="text" value={inputNama} onChange={(e) => setInputNama(keJudul(e.target.value))} className="w-full border rounded px-3 py-2 mb-3 text-gray-900" required />

              <label htmlFor="input-hp" className="block text-sm font-medium text-gray-700 mb-1">Nomor HP (untuk login)</label>
              <input id="input-hp" type="tel" value={inputHp} onChange={(e) => setInputHp(e.target.value)} className="w-full border rounded px-3 py-2 mb-3 text-gray-900" placeholder="0823..." required />

              <label htmlFor="input-lokasi-form" className="block text-sm font-medium text-gray-700 mb-1">Lokasi Tugas</label>
              <select id="input-lokasi-form" value={inputLokasiForm} onChange={(e) => setInputLokasi(e.target.value)} className="w-full border rounded px-3 py-2 mb-3 text-gray-900" required>
                {pilihanLokasi(lokasiList, inputLokasiForm).map((lok) => <option key={lok} value={lok}>{lok}</option>)}
              </select>

              <label htmlFor="input-pass" className="block text-sm font-medium text-gray-700 mb-1">Password</label>
              <input id="input-pass" type="text" value={inputPass} onChange={(e) => setInputPass(e.target.value)} className="w-full border rounded px-3 py-2 mb-4 text-gray-900" required />

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setModalTambah(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded">Batal</button>
                <button type="submit" disabled={modalLoading} className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:bg-gray-400">
                  {modalLoading ? <SpinTombol teks="Menyimpan..." /> : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

