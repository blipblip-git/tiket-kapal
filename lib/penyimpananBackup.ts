// lib/penyimpananBackup.ts
//
// Menyimpan file backup Excel LANGSUNG ke folder laptop/PC (mis. Desktop),
// plus setelan "simpan otomatis setiap hari pada jam tertentu".
//
// Kenapa harus pilih folder sekali: browser tidak mengizinkan situs web menulis
// ke folder komputer tanpa persetujuan pemiliknya. Setelah folder dipilih satu
// kali, izinnya disimpan (IndexedDB) sehingga backup berikutnya — termasuk yang
// otomatis — langsung masuk ke folder itu tanpa dialog lagi.
//
// Batasan yang TIDAK bisa dilanggar aplikasi web mana pun:
//   1. Hanya Chrome/Edge di laptop/PC yang punya fitur ini (Firefox, Safari,
//      dan browser HP tidak) → di sana dipakai cara "Unduh Biasa".
//   2. Tab Backup Data harus tetap TERBUKA (boleh diminimize) dan laptop
//      menyala. Browser tidak bisa menjalankan tugas setelah tabnya ditutup.

/** Folder tujuan yang sudah dipilih pemilik (handle File System Access API). */
export type FolderBackup = {
  name: string
  kind: 'directory'
  queryPermission?: (opsi: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (opsi: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>
  getFileHandle: (
    nama: string,
    opsi?: { create?: boolean }
  ) => Promise<{
    createWritable: (opsi?: { keepExistingData?: boolean }) => Promise<{
      write: (data: Blob | BufferSource | string) => Promise<void>
      close: () => Promise<void>
      abort?: () => Promise<void>
    }>
  }>
}

/** Setelan backup otomatis (disimpan di laptop ini, bukan di database). */
export type SetelanOtomatisBackup = {
  aktif: boolean
  /** Format 24 jam "HH:MM", contoh "23:00". */
  jam: string
  /** Waktu backup otomatis terakhir berhasil (ISO), '' bila belum pernah. */
  terakhir: string
}

const DB_NAMA = 'tiket-kapal-backup'
const DB_TOKO = 'folder'
const KUNCI_FOLDER = 'folder-tujuan'
const KUNCI_SETELAN = 'backup-otomatis-v1'

/** Apakah browser ini mendukung "pilih folder" (Chrome/Edge di laptop/PC). */
export function browserBisaPilihFolder(): boolean {
  if (typeof window === 'undefined') return false
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
}

/** Buka (atau buat) database kecil untuk menyimpan handle folder. */
function bukaDb(): Promise<IDBDatabase> {
  return new Promise((selesai, gagal) => {
    const permintaan = indexedDB.open(DB_NAMA, 1)
    permintaan.onupgradeneeded = () => {
      const db = permintaan.result
      if (!db.objectStoreNames.contains(DB_TOKO)) db.createObjectStore(DB_TOKO)
    }
    permintaan.onsuccess = () => selesai(permintaan.result)
    permintaan.onerror = () => gagal(permintaan.error)
  })
}

async function tulisDb(aksi: (toko: IDBObjectStore) => void): Promise<void> {
  const db = await bukaDb()
  await new Promise<void>((selesai, gagal) => {
    const transaksi = db.transaction(DB_TOKO, 'readwrite')
    aksi(transaksi.objectStore(DB_TOKO))
    transaksi.oncomplete = () => selesai()
    transaksi.onerror = () => gagal(transaksi.error)
    transaksi.onabort = () => gagal(transaksi.error)
  })
  db.close()
}

/** Minta pemilik memilih folder tujuan (biasanya Desktop). */
export async function pilihFolderBackup(): Promise<FolderBackup> {
  const pemilih = (window as unknown as {
    showDirectoryPicker?: (opsi?: Record<string, unknown>) => Promise<FolderBackup>
  }).showDirectoryPicker
  if (!pemilih) {
    throw new Error(
      'Browser ini belum mendukung simpan langsung ke folder. Pakai Chrome/Edge di laptop, atau tombol "Unduh Biasa".'
    )
  }
  const folder = await pemilih({
    id: 'backup-tiket-kapal',
    mode: 'readwrite',
    startIn: 'desktop' // langsung menawarkan folder Desktop
  })
  await tulisDb((toko) => toko.put(folder, KUNCI_FOLDER))
  return folder
}

/** Ambil folder yang pernah dipilih (null bila belum pernah). */
export async function ambilFolderBackup(): Promise<FolderBackup | null> {
  try {
    const db = await bukaDb()
    const hasil = await new Promise<FolderBackup | null>((selesai, gagal) => {
      const transaksi = db.transaction(DB_TOKO, 'readonly')
      const permintaan = transaksi.objectStore(DB_TOKO).get(KUNCI_FOLDER)
      permintaan.onsuccess = () => selesai((permintaan.result as FolderBackup) || null)
      permintaan.onerror = () => gagal(permintaan.error)
    })
    db.close()
    return hasil
  } catch {
    return null
  }
}

/** Lupakan folder (mis. laptop dipakai orang lain / mau ganti folder). */
export async function lupakanFolderBackup(): Promise<void> {
  try {
    await tulisDb((toko) => toko.delete(KUNCI_FOLDER))
  } catch {
    /* abaikan: bukan hal fatal */
  }
}

/**
 * Pastikan izin tulis masih berlaku.
 * `minta` = false → hanya memeriksa (tidak memunculkan dialog); dipakai saat
 * halaman dibuka ulang supaya tidak mengganggu. `minta` = true harus dipanggil
 * dari klik pengguna.
 */
export async function pastikanIzinFolder(folder: FolderBackup, minta: boolean): Promise<boolean> {
  try {
    const sekarang = await folder.queryPermission?.({ mode: 'readwrite' })
    if (sekarang === 'granted') return true
    if (!minta) return false
    const hasil = await folder.requestPermission?.({ mode: 'readwrite' })
    return hasil === 'granted'
  } catch {
    return false
  }
}

/** Tulis satu file ke folder pilihan (menimpa file bernama sama). */
export async function tulisFileKeFolder(
  folder: FolderBackup,
  namaFile: string,
  isi: Blob
): Promise<string> {
  const berkas = await folder.getFileHandle(namaFile, { create: true })
  const penulis = await berkas.createWritable()
  try {
    await penulis.write(isi)
  } finally {
    await penulis.close()
  }
  return `${folder.name}/${namaFile}`
}

/** Baca setelan backup otomatis di laptop ini. */
export function bacaSetelanOtomatis(): SetelanOtomatisBackup {
  const kosong: SetelanOtomatisBackup = { aktif: false, jam: '23:00', terakhir: '' }
  if (typeof window === 'undefined') return kosong
  try {
    const mentah = window.localStorage.getItem(KUNCI_SETELAN)
    if (!mentah) return kosong
    const data = JSON.parse(mentah) as Partial<SetelanOtomatisBackup>
    return {
      aktif: data.aktif === true,
      jam: /^\d{2}:\d{2}$/.test(String(data.jam)) ? String(data.jam) : '23:00',
      terakhir: typeof data.terakhir === 'string' ? data.terakhir : ''
    }
  } catch {
    return kosong
  }
}

/** Simpan setelan backup otomatis di laptop ini. */
export function simpanSetelanOtomatis(setelan: SetelanOtomatisBackup): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(KUNCI_SETELAN, JSON.stringify(setelan))
  } catch {
    /* localStorage penuh/diblokir: setelan tidak tersimpan */
  }
}

/** Ubah "23:00" menjadi Date berikutnya (hari ini bila belum lewat, besok bila sudah). */
export function waktuBerikutnya(jam: string, sekarang: Date = new Date()): Date {
  const [j, m] = jam.split(':').map((n) => parseInt(n, 10))
  const target = new Date(sekarang)
  target.setHours(Number.isFinite(j) ? j : 23, Number.isFinite(m) ? m : 0, 0, 0)
  if (target.getTime() <= sekarang.getTime()) target.setDate(target.getDate() + 1)
  return target
}

/** Label ramah: "hari ini 23:00" / "besok 23:00" / "04/12/2026 23:00". */
export function labelWaktu(target: Date, sekarang: Date = new Date()): string {
  const jam = target
    .toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
    .replace('.', ':')
  const hariIni = new Date(sekarang)
  hariIni.setHours(0, 0, 0, 0)
  const hariTarget = new Date(target)
  hariTarget.setHours(0, 0, 0, 0)
  const beda = Math.round((hariTarget.getTime() - hariIni.getTime()) / 86400000)
  if (beda === 0) return `hari ini ${jam}`
  if (beda === 1) return `besok ${jam}`
  return `${target.toLocaleDateString('id-ID')} ${jam}`
}
