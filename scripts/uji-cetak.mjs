// scripts/uji-cetak.mjs
// Uji nyata aturan cetak di app/globals.css memakai Chrome headless (CDP),
// tanpa library tambahan: Node 22+ sudah punya WebSocket global.
//
//   cd ~/projects/tiket-kapal && npx next build && node scripts/uji-cetak.mjs
//
// Yang diuji (semua harus LULUS):
//   1. .print-hidden tampil di layar, hilang saat cetak
//   2. teks putih di kartu gelap jadi #111 saat cetak (tidak hilang di kertas)
//   3. latar kartu gelap dipaksa putih saat cetak
//   4. thead jadi table-header-group (kepala tabel berulang tiap halaman)
//   5. baris TOTAL gelap: latar putih + angka terbaca
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'

const AKAR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const PORT = Number(process.env.CDP_PORT || 9333)
const FIXTURE = pathToFileURL(resolve(AKAR, 'scripts/uji-cetak-fixture.html')).href

function cariCss() {
  const dir = resolve(AKAR, '.next/static/chunks')
  if (!existsSync(dir)) throw new Error('Folder .next/static/chunks tidak ada — jalankan `npx next build` dulu')
  const css = readdirSync(dir).filter((f) => f.endsWith('.css'))
  if (!css.length) throw new Error('Tidak ada file .css hasil build')
  return css.map((f) => `${dir}/${f}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function targetWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page.webSocketDebuggerUrl
    } catch {}
    await sleep(250)
  }
  throw new Error('Chrome DevTools tidak merespons')
}

function buatKlien(ws) {
  let id = 0
  const tunggu = new Map()
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && tunggu.has(msg.id)) {
      const { resolve: ok, reject } = tunggu.get(msg.id)
      tunggu.delete(msg.id)
      if (msg.error) reject(new Error(JSON.stringify(msg.error)))
      else ok(msg.result)
    }
  })
  return (method, params = {}) =>
    new Promise((ok, reject) => {
      const myId = ++id
      tunggu.set(myId, { resolve: ok, reject })
      ws.send(JSON.stringify({ id: myId, method, params }))
    })
}

const cssFiles = cariCss()
console.log('CSS build:', cssFiles.map((f) => f.split('/').pop()).join(', '))

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  '--no-sandbox',
  '--disable-gpu',
  '--no-first-run',
  '--user-data-dir=/tmp/chrome-uji-cetak',
  'about:blank',
], { stdio: 'ignore' })

let keluar = 1
try {
  const ws = new WebSocket(await targetWs())
  await new Promise((ok, gagal) => { ws.addEventListener('open', ok); ws.addEventListener('error', gagal) })
  const kirim = buatKlien(ws)
  await kirim('Page.enable')
  await kirim('Runtime.enable')
  await kirim('Page.navigate', { url: FIXTURE })
  await sleep(800)

  // Suntikkan seluruh CSS hasil build + definisi .print-hidden seperti di halaman.
  const cssGabung = cssFiles.map((f) => readFileSync(f, 'utf8')).join('\n')
    + '\n@media print { .print-hidden { display: none !important; } }'
  await kirim('Runtime.evaluate', {
    expression: `(() => {
      const s = document.createElement('style')
      s.textContent = ${JSON.stringify(cssGabung)}
      document.head.appendChild(s)
      return s.textContent.length
    })()`,
    returnByValue: true,
  })
  await sleep(200)

  // Pastikan CSS hasil build benar-benar termuat dan memuat aturan cetak kita.
  const info = await kirim('Runtime.evaluate', {
    expression: `JSON.stringify({ jumlahAturan: [...document.styleSheets].reduce((n, s) => n + (s.cssRules ? s.cssRules.length : 0), 0), adaHeaderGroup: [...document.styleSheets].some(s => { try { return [...s.cssRules].some(r => (r.cssText || '').includes('table-header-group')) } catch { return false } }) })`,
    returnByValue: true,
  })
  console.log('CSS hasil build:', info.result.value)

  const ambil = async (media) => {
    await kirim('Emulation.setEmulatedMedia', { media })
    await sleep(150)
    const r = await kirim('Runtime.evaluate', {
      expression: `(() => {
        const g = (id) => { const s = getComputedStyle(document.getElementById(id)); return { display: s.display, color: s.color, bg: s.backgroundColor } }
        return JSON.stringify({ kontrol: g('kontrol'), kartu: g('kartu'), nilai: g('nilai'), kepala: g('kepala'), kaki: g('kaki'), total: g('total') })
      })()`,
      returnByValue: true,
    })
    return JSON.parse(r.result.value)
  }

  const layar = await ambil('screen')
  const cetak = await ambil('print')

  const cek = []
  const cekSama = (nama, aktual, harap) => cek.push({ nama, aktual, harap, lulus: aktual === harap })

  cekSama('kontrol tampil di layar', layar.kontrol.display !== 'none', true)
  cekSama('kontrol hilang saat cetak', cetak.kontrol.display, 'none')
  cekSama('teks kartu putih di layar', layar.nilai.color, 'rgb(255, 255, 255)')
  cekSama('teks kartu gelap saat cetak', cetak.nilai.color, 'rgb(17, 17, 17)')
  cekSama('latar kartu putih saat cetak', cetak.kartu.bg, 'rgb(255, 255, 255)')
  cekSama('thead jadi table-header-group', cetak.kepala.display, 'table-header-group')
  cekSama('baris TOTAL gelap saat cetak', cetak.kaki.bg, 'rgb(255, 255, 255)')
  cekSama('angka TOTAL terbaca saat cetak', cetak.total.color, 'rgb(17, 17, 17)')

  console.log('\n== HASIL ==')
  for (const c of cek) console.log(`${c.lulus ? 'LULUS' : 'GAGAL'}  ${c.nama}  (aktual: ${c.aktual})`)
  const gagal = cek.filter((c) => !c.lulus)
  console.log(gagal.length ? `\n${gagal.length} GAGAL` : '\nSEMUA LULUS')
  keluar = gagal.length ? 1 : 0
} catch (e) {
  console.error('ERROR:', e.message)
} finally {
  chrome.kill('SIGKILL')
  process.exit(keluar)
}
