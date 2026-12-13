'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, ROLE_ASISTEN, type Profile } from '@/lib/supabase'
import { fieldPasswordBaru } from '@/lib/password'
import { validasiNomorHpUnik, pesanGagalSimpanAkun } from '@/lib/validasiAkun'
import { normalisasiNomorHp } from '@/lib/nomorHp'
import { keJudul } from '@/lib/teks'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import BarisAkunHp, { KepalaDaftarHp } from '@/components/DaftarAkunHp'

// app/manajemen-asisten/page.tsx
// MANAJEMEN ASISTEN (bagian dari menu "Manajemen Petugas").
//
// Asisten = akun pendamping Admin Utama yang HANYA BISA MELIHAT dashboard.
// Saat asisten login, ia langsung masuk /dashboard dalam mode hanya lihat:
// angka penjualan/fee/net tampil sama, tetapi semua kartu menu, (Rincian),
// dan Ganti Password dikunci.
//
// Halaman ini DIBUKA DARI: Dashboard -> Manajemen Petugas -> Asisten Admin
// (dulu punya kartu sendiri di dashboard; sekarang digabung supaya semua akun
// staf penyewa ada di satu pintu).
//
// Batas "hanya lihat" dijaga 3 lapis:
//   1. Database — supabase/role-asisten.sql: policy RESTRICTIVE menolak semua
//      INSERT/UPDATE/DELETE dari role 'asisten' pada seluruh tabel.
//   2. Dashboard — app/dashboard/page.tsx tidak merender tombol aksi apa pun.
//   3. Browser — components/PenandaHanyaLihat.tsx memblokir salin & cetak.
//
// PENTING (muncul sebagai error 400 "profiles_role_check"): file SQL di atas
// WAJIB dijalankan SEKALI di Supabase > SQL Editor project yang dipakai
// aplikasi. Tanpa itu, tabel profiles masih menolak role 'asisten' sehingga
// akun asisten tidak bisa dibuat. Pesan errornya sudah diterjemahkan di
// lib/validasiAkun.ts supaya admin tahu langkah yang harus dilakukan.
//
// Halaman ini SENGAJA tidak diletakkan di /superadmin supaya tetap bisa dibuka
// di deployment demo (area /superadmin ditutup proxy.ts) dan supaya jelas
// bahwa pemiliknya adalah Admin Utama, bukan Superadmin.
//
// Tampilan dibuat berbeda dari Manajemen Petugas (aksen indigo + kotak
// penjelasan wewenang) sesuai permintaan pemilik: "beda tampilan".

export default function ManajemenAsistenPage() {
  const router = useRouter()
  const [me, setMe] = useState<Profile | null>(null)
  const [daftar, setDaftar] = useState<Profile[]>([])
  const [loading, setLoading] = useState(true)
  const [aksesDitolak, setAksesDitolak] = useState(false)
  const [aksiLoading, setAksiLoading] = useState<string | null>(null)
  const [pesan, setPesan] = useState<{ tipe: 'ok' | 'err'; teks: string } | null>(null)

  // Tulisan kepala halaman diambil dari pengaturan_teks role 'petugas'
  // (kunci menu_akun_asisten / ket_akun_asisten) yang diatur Superadmin di
  // Pusat Kontrol > Teks: Akun Petugas. Kalau belum pernah diatur, dipakai
  // teks bawaan di bawah — halaman tetap tampil normal.
  const [judulAsisten, setJudulAsisten] = useState('Asisten Admin')
  const [ketAsisten, setKetAsisten] = useState('Kelola akun pendamping yang hanya bisa melihat dashboard Anda.')

  // Form tambah
  const [modalTambah, setModalTambah] = useState(false)
  const [inputNama, setInputNama] = useState('')
  const [inputHp, setInputHp] = useState('')
  const [inputPass, setInputPass] = useState('')
  const [modalLoading, setModalLoading] = useState(false)

  // Form edit (inline, tanpa pindah halaman)
  const [editId, setEditId] = useState<string | null>(null)
  const [editNama, setEditNama] = useState('')
  const [editHp, setEditHp] = useState('')
  const [editPass, setEditPass] = useState('')
  const [editLoading, setEditLoading] = useState(false)

  useEffect(() => {
    let masihAktif = true

    async function init() {
      let profile = await getProfile()
      if (!profile) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) profile = sesiLokal as unknown as Profile
      }
      if (!profile) {
        router.push('/login')
        return
      }

      // Hanya Admin Utama penyewa. Asisten sendiri TIDAK boleh membuka halaman
      // ini (kalau bisa, ia bisa membuat akun baru = mengubah data).
      const role = (profile.role || '').trim().toLowerCase()
      if (role !== 'admin_utama') {
        if (masihAktif) {
          setAksesDitolak(true)
          setLoading(false)
        }
        return
      }

      // Tulisan kepala halaman (diatur Superadmin di Pusat Kontrol).
      // Kalau query gagal / belum diatur, teks bawaan tetap dipakai —
      // membaca teks tidak boleh menghalangi pengelolaan akun.
      const { data: teksData } = await supabase
        .from('pengaturan_teks')
        .select('data_teks')
        .eq('role', 'petugas')
        .maybeSingle()
      if (!masihAktif) return
      const semuaTeks = (teksData?.data_teks || {}) as Record<string, unknown>
      const judulDariDb = String(semuaTeks.menu_akun_asisten || '').trim()
      const ketDariDb = String(semuaTeks.ket_akun_asisten || '').trim()
      if (judulDariDb) setJudulAsisten(judulDariDb)
      if (ketDariDb) setKetAsisten(ketDariDb)

      const operatorId = profile.operator_id || profile.id
      if (!masihAktif) return
      setMe({ ...profile, operator_id: operatorId, id: operatorId } as Profile)
      await muatDaftar(operatorId)
      if (masihAktif) setLoading(false)
    }

    init()

    return () => {
      masihAktif = false
    }
  }, [router])

  async function muatDaftar(operatorId: string) {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('role', ROLE_ASISTEN)
      .eq('operator_id', operatorId)
      .order('nama', { ascending: true })

    if (error) {
      setPesan({ tipe: 'err', teks: 'Gagal memuat data asisten: ' + error.message })
      return
    }

    setDaftar((data || []) as Profile[])
  }

  async function toggleAktif(target: Profile) {
    if (!me) return
    const aktifBaru = !target.aktif
    const konfirmasi = aktifBaru
      ? `Aktifkan kembali akun asisten ${target.nama}?`
      : `Nonaktifkan akun asisten ${target.nama}?\n\nAkun ini tidak akan bisa login lagi.`
    if (!confirm(konfirmasi)) return

    setAksiLoading(target.id)
    setPesan(null)

    const perubahan: Record<string, unknown> = { aktif: aktifBaru }
    if (aktifBaru) {
      perubahan.dinonaktifkan_oleh = null
      perubahan.waktu_dinonaktifkan = null
    } else {
      perubahan.dinonaktifkan_oleh = me.nama
      perubahan.waktu_dinonaktifkan = new Date().toISOString()
    }

    const { error } = await supabase.from('profiles').update(perubahan).eq('id', target.id)

    if (error) {
      setPesan({ tipe: 'err', teks: 'Gagal mengubah status: ' + error.message })
      setAksiLoading(null)
      return
    }

    setPesan({
      tipe: 'ok',
      teks: `Akun asisten ${target.nama} berhasil di${aktifBaru ? 'aktifkan' : 'nonaktifkan'}.`
    })
    await muatDaftar(me.id)
    setAksiLoading(null)
  }


  async function handleTambah(e: React.FormEvent) {
    e.preventDefault()
    if (!me) return
    setPesan(null)

    if (!inputNama.trim() || !inputHp.trim() || !inputPass) {
      setPesan({ tipe: 'err', teks: 'Nama, No HP, dan Password wajib diisi.' })
      return
    }
    if (inputPass.length < 8) {
      setPesan({ tipe: 'err', teks: 'Password minimal 8 karakter.' })
      return
    }

    setModalLoading(true)

    const cekNomor = await validasiNomorHpUnik(inputHp)
    if (!cekNomor.ok) {
      setModalLoading(false)
      setPesan({ tipe: 'err', teks: cekNomor.pesan })
      return
    }

    const { error } = await supabase.from('profiles').insert({
      id: crypto.randomUUID(),
      email: null,
      nomor_hp: normalisasiNomorHp(inputHp),
      nama: inputNama.trim(),
      role: ROLE_ASISTEN,
      unit: null,
      aktif: true,
      ...(await fieldPasswordBaru(inputPass)),
      operator_id: me.id
    })

    setModalLoading(false)
    if (error) {
      setPesan({ tipe: 'err', teks: pesanGagalSimpanAkun(error) })
      return
    }

    setPesan({ tipe: 'ok', teks: `Akun asisten ${inputNama.trim()} berhasil dibuat (hanya bisa melihat).` })
    setModalTambah(false)
    setInputNama('')
    setInputHp('')
    setInputPass('')
    await muatDaftar(me.id)
  }

  function mulaiEdit(p: Profile) {
    setEditId(p.id)
    setEditNama(p.nama)
    setEditHp(p.nomor_hp || '')
    setEditPass('') // password lama tidak bisa ditampilkan (sudah di-hash)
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
    if (editPass && editPass.length < 8) {
      setPesan({ tipe: 'err', teks: 'Password minimal 8 karakter.' })
      return
    }

    setEditLoading(true)

    const cekNomor = await validasiNomorHpUnik(editHp, id)
    if (!cekNomor.ok) {
      setEditLoading(false)
      setPesan({ tipe: 'err', teks: cekNomor.pesan })
      return
    }

    const perubahan: Record<string, unknown> = {
      nama: editNama.trim(),
      nomor_hp: normalisasiNomorHp(editHp),
      email: null
    }

    // Password hanya diganti kalau kolomnya diisi.
    if (editPass) {
      Object.assign(perubahan, await fieldPasswordBaru(editPass))
    }

    const { error } = await supabase.from('profiles').update(perubahan).eq('id', id)

    setEditLoading(false)
    if (error) {
      setPesan({ tipe: 'err', teks: pesanGagalSimpanAkun(error) })
      return
    }

    setPesan({ tipe: 'ok', teks: `Data asisten ${editNama.trim()} berhasil diubah.` })
    setEditId(null)
    if (me) await muatDaftar(me.id)
  }

  function kirimWA(p: Profile) {
    let noHpMurni = (p.nomor_hp || '').replace(/\D/g, '')
    if (noHpMurni.startsWith('0')) noHpMurni = '62' + noHpMurni.slice(1)

    const pesanWA = `Halo ${p.nama}, ini pesan dari Admin. Berikut informasi akun Asisten Anda:\n\nNo HP: ${p.nomor_hp || noHpMurni}\nWewenang: HANYA MELIHAT dashboard Admin Utama (tidak bisa menambah/mengubah/menghapus data).\n\nPassword TIDAK dikirim lewat chat demi keamanan. Minta Admin mereset password bila lupa.`
    window.open(`https://wa.me/${noHpMurni}?text=${encodeURIComponent(pesanWA)}`, '_blank')
  }

  if (loading) return <MemuatPenuh teks="Memuat data asisten…" />

  if (aksesDitolak) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="max-w-md text-center">
          <h1 className="text-xl font-bold text-gray-800 mb-2">Akses ditolak</h1>
          <p className="text-sm text-gray-600 mb-4">
            Halaman ini hanya untuk Admin Utama penyewa. Akun asisten dikelola oleh admin masing-masing penyewa.
          </p>
          <button onClick={() => router.push('/dashboard')} className="text-sm text-blue-600 hover:underline">
            &larr; Kembali
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 py-5 px-3 md:px-6">
      <div className="max-w-5xl mx-auto">

        {/* KEPALA: judul + tombol Tambah/Kembali. Halaman ini adalah bagian
            dari menu "Manajemen Petugas", jadi tombol Kembali menuju halaman
            pemilih akun (bukan langsung dashboard). */}
        <div className="mb-4 rounded-2xl border border-indigo-200 bg-white p-4 md:p-5 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-widest text-indigo-600">Manajemen Petugas &rsaquo; Asisten</p>
              <h1 className="text-xl md:text-2xl font-bold text-gray-900 leading-tight">{judulAsisten}</h1>
              <p className="mt-1 text-xs md:text-sm text-gray-600 leading-snug">
                {ketAsisten}
              </p>
            </div>
            <div className="flex gap-2 w-full md:w-auto shrink-0">
              <button
                onClick={() => { setPesan(null); setModalTambah(true) }}
                className="flex-1 md:flex-none whitespace-nowrap bg-green-600 text-white px-4 py-2 rounded-lg shadow-sm hover:bg-green-700 text-sm font-bold"
              >
                + Tambah Asisten
              </button>
              <button
                onClick={() => router.push('/superadmin/pusat-kontrol/admin/petugas')}
                className="flex-1 md:flex-none whitespace-nowrap text-sm bg-white border border-gray-300 text-gray-700 hover:bg-gray-100 px-3 py-2 rounded-lg shadow-sm font-bold"
              >
                ← Kembali
              </button>
            </div>
          </div>
        </div>

        {/* KOTAK WEWENANG: pembeda tampilan + penjelasan batas akun asisten. */}
        <div className="mb-4 rounded-xl border border-indigo-100 bg-indigo-50 px-3 py-3 md:px-4">
          <p className="text-[11px] md:text-xs font-bold uppercase tracking-wide text-indigo-800 mb-1">
            Wewenang akun asisten
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 text-[11px] md:text-xs text-indigo-900 leading-snug">
            <p>✅ Bisa melihat dashboard Admin Utama: Sales, Fee Agen, Fee Pltfrm, Fee Online, Net, jumlah tiket &amp; balita.</p>
            <p>✅ Bisa melihat daftar menu dan membuka tanggal lain di dashboard.</p>
            <p>❌ Tidak bisa membuka menu apa pun (tombol menu dikunci).</p>
            <p>❌ Tidak bisa menambah, mengubah, menghapus, mengirim, menyimpan, menyalin, atau mencetak data.</p>
          </div>
          <p className="mt-1 text-[10px] md:text-[11px] text-indigo-700 leading-snug">
            Kunci ini dipasang di database, bukan hanya di layar — jadi tetap berlaku walau aplikasinya diakali.
            Catatan: tangkapan layar dari tombol HP/kamera perangkat lain tidak bisa dicegah oleh aplikasi web mana pun.
          </p>
        </div>

        {pesan && (
          <div className={`mb-4 px-4 py-3 rounded-lg text-sm ${pesan.tipe === 'ok' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
            {pesan.teks}
          </div>
        )}

        {/* Jalan keluar kalau database belum dijalankan role-asisten.sql:
            tampilkan langkahnya, jangan biarkan admin menebak arti error 400. */}
        {pesan?.tipe === 'err' && pesan.teks.includes('role-asisten.sql') && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 md:px-4">
            <p className="text-[11px] md:text-xs font-bold uppercase tracking-wide text-amber-900 mb-1">
              Satu langkah sekali jalan (Superadmin)
            </p>
            <ol className="list-decimal ml-4 space-y-0.5 text-[11px] md:text-xs text-amber-900 leading-snug">
              <li>Buka <strong>supabase.com/dashboard</strong> &rarr; project yang dipakai aplikasi ini.</li>
              <li>Pilih <strong>SQL Editor</strong> &rarr; <strong>New query</strong>.</li>
              <li>Buka file <code>supabase/role-asisten.sql</code> di folder aplikasi, salin seluruh isinya, tempel di SQL Editor.</li>
              <li>Klik <strong>Run</strong>, lalu kembali ke halaman ini dan tekan &quot;+ Tambah Asisten&quot; lagi.</li>
            </ol>
            <p className="mt-1 text-[10px] md:text-[11px] text-amber-800 leading-snug">
              File itu juga yang memasang kunci &quot;hanya lihat&quot; di database, jadi jangan dilewati.
            </p>
          </div>
        )}


        {/* DAFTAR ASISTEN */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          {/* HP & tablet: daftar ringkas No | Nama | Lokasi/Hp | Aksi | Status */}
          <div className="lg:hidden">
            <KepalaDaftarHp labelNama="Nama" />
            {daftar.map((p, idx) => {
              if (editId === p.id) {
                return (
                  <div key={p.id} className="px-2.5 py-3 border-b border-indigo-200 bg-indigo-50">
                    <p className="text-[11px] font-bold text-gray-700 mb-1">
                      Edit asisten {idx + 1}. {p.nama}
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input name="edit-nama"
                        type="text"
                        aria-label="Nama asisten"
                        value={editNama}
                        onChange={(e) => setEditNama(keJudul(e.target.value))}
                        placeholder="Nama"
                        className="col-span-2 border rounded px-2 py-1 text-[12px] text-gray-900"
                      />
                      <input name="edit-hp"
                        type="tel"
                        aria-label="Nomor HP asisten"
                        value={editHp}
                        onChange={(e) => setEditHp(e.target.value)}
                        placeholder="No HP"
                        className="border rounded px-2 py-1 text-[12px] text-gray-900"
                      />
                      <input name="edit-pass"
                        type="text"
                        aria-label="Password baru (opsional)"
                        value={editPass}
                        onChange={(e) => setEditPass(e.target.value)}
                        placeholder="Pass baru (opsional)"
                        className="border rounded px-2 py-1 text-[12px] text-gray-900"
                      />
                    </div>
                    <div className="mt-2 flex gap-1.5">
                      <button
                        onClick={() => handleSimpanEdit(p.id)}
                        disabled={editLoading}
                        className="bg-indigo-600 text-white px-3 py-1 rounded text-[11px] font-bold disabled:opacity-50"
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
                  unit="Hanya lihat"
                  lokasi={null}
                  hp={p.nomor_hp}
                  aktif={!!p.aktif}
                  memproses={aksiLoading === p.id}
                  onWA={() => kirimWA(p)}
                  onEdit={() => mulaiEdit(p)}
                  onToggle={() => toggleAktif(p)}
                />
              )
            })}
            {daftar.length === 0 && (
              <div className="text-center py-8">
                <p className="text-sm text-gray-500">Belum ada akun asisten.</p>
                <p className="text-[11px] text-gray-400 mt-1">Tekan &quot;+ Tambah Asisten&quot; untuk membuat akun hanya-lihat.</p>
              </div>
            )}
          </div>


          {/* Desktop: tabel lengkap */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm text-left">
              <thead className="bg-indigo-50 text-indigo-900 border-b border-indigo-100">
                <tr>
                  <th className="px-4 py-3 w-12">No</th>
                  <th className="px-4 py-3">Nama</th>
                  <th className="px-4 py-3">No. HP</th>
                  <th className="px-4 py-3">Wewenang</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {daftar.map((p, idx) => {
                  if (editId === p.id) {
                    return (
                      <tr key={p.id} className="bg-indigo-50">
                        <td className="px-4 py-2 text-center font-bold text-gray-500">{idx + 1}</td>
                        <td className="px-4 py-2">
                          <input name="edit-nama" type="text" aria-label="Nama asisten" value={editNama} onChange={(e) => setEditNama(keJudul(e.target.value))} className="w-full border rounded px-2 py-1 text-gray-900" />
                        </td>
                        <td className="px-4 py-2 space-y-1">
                          <input name="edit-hp" type="tel" aria-label="Nomor HP asisten" value={editHp} onChange={(e) => setEditHp(e.target.value)} className="w-full border rounded px-2 py-1 text-gray-900" />
                          <input name="edit-pass" type="text" aria-label="Password baru (opsional)" value={editPass} onChange={(e) => setEditPass(e.target.value)} className="w-full border rounded px-2 py-1 text-gray-900" placeholder="Kosongkan jika tidak ganti password" />
                        </td>
                        <td className="px-4 py-2 text-xs font-bold text-indigo-700">Hanya lihat</td>
                        <td className="px-4 py-2 text-center text-gray-400">—</td>
                        <td className="px-4 py-2 text-center space-x-1 whitespace-nowrap">
                          <button onClick={() => handleSimpanEdit(p.id)} disabled={editLoading} className="bg-indigo-600 text-white px-3 py-1 rounded text-xs hover:bg-indigo-700 font-bold disabled:opacity-50">
                            {editLoading ? '...' : 'Simpan'}
                          </button>
                          <button onClick={batalEdit} disabled={editLoading} className="bg-gray-400 text-white px-3 py-1 rounded text-xs hover:bg-gray-500 disabled:opacity-50">
                            Batal
                          </button>
                        </td>
                      </tr>
                    )
                  }

                  return (
                    <tr key={p.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-center font-bold text-gray-500">{idx + 1}</td>
                      <td className="px-4 py-3 font-bold text-gray-900">{p.nama}</td>
                      <td className="px-4 py-3 text-gray-600">{p.nomor_hp || '-'}</td>
                      <td className="px-4 py-3">
                        <span className="text-[10px] px-2 py-1 rounded-full font-bold bg-indigo-100 text-indigo-800">
                          HANYA LIHAT
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className={`text-[10px] px-2 py-1 rounded-full font-bold ${p.aktif ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                          {p.aktif ? 'AKTIF' : 'NONAKTIF'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <button onClick={() => kirimWA(p)} className="text-green-600 hover:underline font-medium" title="Kirim WA">WA</button>
                        <span className="text-gray-300 mx-2">|</span>
                        <button onClick={() => mulaiEdit(p)} className="text-blue-600 hover:underline font-medium">Edit</button>
                        <span className="text-gray-300 mx-2">|</span>
                        <button onClick={() => toggleAktif(p)} disabled={aksiLoading === p.id} className={p.aktif ? 'text-orange-600 hover:underline font-medium disabled:opacity-50' : 'text-green-600 hover:underline font-medium disabled:opacity-50'}>
                          {aksiLoading === p.id ? '...' : p.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {daftar.length === 0 && (
              <div className="text-center py-10">
                <p className="text-gray-500">Belum ada akun asisten.</p>
              </div>
            )}
          </div>
        </div>
      </div>


      {/* MODAL TAMBAH */}
      {modalTambah && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-sm w-full p-6 max-h-[90dvh] overflow-y-auto">
            <h3 className="text-lg font-bold mb-1 text-gray-800">Tambah Asisten</h3>
            <p className="text-[11px] text-gray-500 mb-4 leading-snug">
              Akun ini hanya bisa melihat dashboard. Login lewat halaman Login memakai No HP + Password.
            </p>
            <form onSubmit={handleTambah}>
              <label htmlFor="asisten-nama" className="block text-sm font-medium text-gray-700 mb-1">Nama Lengkap</label>
              <input id="asisten-nama" type="text" value={inputNama} onChange={(e) => setInputNama(keJudul(e.target.value))} className="w-full border rounded px-3 py-2 mb-3 text-gray-900" required />

              <label htmlFor="asisten-hp" className="block text-sm font-medium text-gray-700 mb-1">Nomor HP</label>
              <input id="asisten-hp" type="tel" value={inputHp} onChange={(e) => setInputHp(e.target.value)} className="w-full border rounded px-3 py-2 mb-3 text-gray-900" placeholder="0823..." required />

              <label htmlFor="asisten-pass" className="block text-sm font-medium text-gray-700 mb-1">Password (min. 8 karakter)</label>
              <input id="asisten-pass" type="text" value={inputPass} onChange={(e) => setInputPass(e.target.value)} className="w-full border rounded px-3 py-2 mb-4 text-gray-900" required />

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

