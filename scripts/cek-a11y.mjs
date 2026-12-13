// Cek cepat aksesibilitas kolom form (penyebab peringatan Chrome DevTools →
// tab "Issues"). Tiga pemeriksaan, meniru tiga issue Chrome:
//   (1) FormLabelHasNeitherForNorNestedInput → <label> tanpa htmlFor dan tanpa
//       kolom di dalamnya,
//   (2) "kolom tanpa nama aksesibel" → <input>/<select>/<textarea> tanpa
//       id/name/aria-label/label-pembungkus,
//   (3) FormEmptyIdAndNameAttributesForInput → kolom tanpa `id` DAN tanpa
//       `name`. PENTING: aria-label TIDAK menutup temuan ini (audit Autofill),
//       sudah diuji langsung ke Chrome 159 lewat CDP domain `Audits` — input
//       yang hanya punya aria-label tetap dilaporkan Chrome.
//
//   npm run uji:a11y
//   node scripts/cek-a11y.mjs
//
// Pemeriksaan ini hanya membaca kode (bukan DOM). Untuk bukti di browser,
// jalankan Chrome headless lalu periksa panel Issues — lihat PROJECT-NOTES
// entri V-A11YLABEL. Keluar dengan kode 1 bila masih ada temuan, supaya bisa
// dipakai sebagai penjaga sebelum deploy.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const DIRS = ['app', 'components']

function berkasTsx(d) {
  const hasil = []
  let isi
  try {
    isi = readdirSync(d)
  } catch {
    return hasil
  }
  for (const nama of isi) {
    if (nama === 'node_modules' || nama === '.next') continue
    const path = join(d, nama)
    if (statSync(path).isDirectory()) hasil.push(...berkasTsx(path))
    else if (nama.endsWith('.tsx')) hasil.push(path)
  }
  return hasil
}

// Kumpulkan setiap tag pembuka (mis. <label ...>), tahan terhadap kurung kurawal
// di dalam atribut seperti className={`...`} atau onChange={(e) => ...}.
function* tagIter(teks, nama) {
  const pola = new RegExp('<' + nama + '\\b', 'gi')
  let m
  while ((m = pola.exec(teks)) !== null) {
    let j = m.index + m[0].length
    let kurung = 0
    while (j < teks.length) {
      const c = teks[j]
      if (c === '{') kurung += 1
      else if (c === '}') kurung -= 1
      else if (c === '>' && kurung <= 0) break
      j += 1
    }
    yield { mulai: m.index, tag: teks.slice(m.index, j + 1) }
  }
}

function isiLabel(teks, mulai) {
  const sisa = teks.slice(mulai)
  const tutup = sisa.search(/<\/label>/i)
  return tutup === -1 ? sisa.slice(0, 400) : sisa.slice(0, tutup + 8)
}

// Kontrol yang dibungkus <label> (teks label jadi <span> di dalamnya) sudah
// punya nama aksesibel walau tanpa id/name — jangan dilaporkan.
function diDalamLabel(teks, mulai) {
  const sebelum = teks.slice(0, mulai).toLowerCase()
  return sebelum.lastIndexOf('<label') > sebelum.lastIndexOf('</label>')
}

// Tag yang muncul di dalam komentar baris (// ...) bukan JSX — abaikan.
function diKomentarBaris(teks, mulai) {
  const awal = teks.lastIndexOf('\n', mulai) + 1
  return teks.slice(awal, mulai).includes('//')
}

const labelBuruk = new Map()
const fieldBuruk = new Map()
const autofillBuruk = new Map()

for (const d of DIRS) {
  for (const path of berkasTsx(join(ROOT, d))) {
    let teks = readFileSync(path, 'utf8')
    // Buang komentar JSX {/* ... */} supaya teks penjelasan tidak ikut dinilai.
    teks = teks.replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    const rel = relative(ROOT, path)
    const baris = (posisi) => teks.slice(0, posisi).split('\n').length

    for (const { mulai, tag } of tagIter(teks, 'label')) {
      if (/htmlFor/.test(tag)) continue
      const isi = isiLabel(teks, mulai)
      if (/<(input|select|textarea)\b/i.test(isi)) continue // label membungkus kontrol → sah
      const teksLabel = isi
        .replace(/<[^>]+>/g, ' ')
        .replace(/\{[^}]*\}/g, '…')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 50)
      if (!labelBuruk.has(rel)) labelBuruk.set(rel, [])
      labelBuruk.get(rel).push({ baris: baris(mulai), teks: teksLabel })
    }

    for (const nama of ['input', 'select', 'textarea']) {
      for (const { mulai, tag } of tagIter(teks, nama)) {
        const adaId = /\bid=/.test(tag)
        const adaName = /\bname=/.test(tag)
        const adaAria = /aria-label/.test(tag)
        const sebar = /\{\.\.\./.test(tag)

        // (3) audit Autofill Chrome: butuh id ATAU name, walau sudah ada aria-label.
        if (!adaId && !adaName && !sebar && !diKomentarBaris(teks, mulai)) {
          const jenis = tag.match(/type="([^"]+)"/)
          if (!/type="hidden"/.test(tag)) {
            if (!autofillBuruk.has(rel)) autofillBuruk.set(rel, [])
            autofillBuruk.get(rel).push({ baris: baris(mulai), jenis: jenis ? jenis[1] : nama })
          }
        }

        // (2) nama aksesibel (id/name/aria-label/label pembungkus)
        if (adaId || adaName || adaAria || sebar) continue
        if (diDalamLabel(teks, mulai)) continue
        if (diKomentarBaris(teks, mulai)) continue
        if (!fieldBuruk.has(rel)) fieldBuruk.set(rel, [])
        fieldBuruk.get(rel).push({ baris: baris(mulai), jenis: nama })
      }
    }
  }
}

function urut(peta) {
  return [...peta.keys()].sort((a, b) => peta.get(b).length - peta.get(a).length)
}

console.log('=== <label> TANPA htmlFor & TANPA kolom di dalamnya ===')
let totalLabel = 0
for (const rel of urut(labelBuruk)) {
  const daftar = labelBuruk.get(rel)
  totalLabel += daftar.length
  const contoh = daftar
    .slice(0, 4)
    .map((x) => `baris ${x.baris} "${x.teks}"`)
    .join('; ')
  console.log(`${rel.padEnd(58)} ${String(daftar.length).padStart(2)}  ${contoh}`)
}
console.log('TOTAL label bermasalah:', totalLabel)

console.log('')
console.log('=== input/select/textarea TANPA id/name/aria-label ===')
let totalField = 0
for (const rel of urut(fieldBuruk)) {
  const daftar = fieldBuruk.get(rel)
  totalField += daftar.length
  const baris = daftar
    .slice(0, 8)
    .map((x) => x.baris)
    .join(', ')
  console.log(`${rel.padEnd(58)} ${String(daftar.length).padStart(2)}  baris ${baris}`)
}
console.log('TOTAL field bermasalah:', totalField)

console.log('')
console.log('=== kolom TANPA id DAN TANPA name (audit Autofill Chrome) ===')
let totalAutofill = 0
for (const rel of urut(autofillBuruk)) {
  const daftar = autofillBuruk.get(rel)
  totalAutofill += daftar.length
  const baris = daftar
    .slice(0, 8)
    .map((x) => x.baris)
    .join(', ')
  console.log(`${rel.padEnd(58)} ${String(daftar.length).padStart(2)}  baris ${baris}`)
}
console.log('TOTAL kolom tanpa id/name:', totalAutofill)

console.log('')
if (totalLabel === 0 && totalField === 0 && totalAutofill === 0) {
  console.log('HASIL: BERSIH (tidak ada label/kolom bermasalah)')
} else {
  console.log(`HASIL: ${totalLabel} label + ${totalField} kolom tanpa nama + ${totalAutofill} kolom tanpa id/name perlu dirapikan`)
  process.exitCode = 1
}
