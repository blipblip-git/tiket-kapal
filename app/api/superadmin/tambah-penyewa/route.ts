import { NextResponse } from 'next/server'
import { wajibSuperadmin } from '@/lib/serverAuth'
import { hashPasswordServer, kolomPasswordHashBelumAda } from '@/lib/passwordServer'
import { normalisasiNomorHp, nomorHpValid } from '@/lib/nomorHp'
import { cariPemilikNomorHp, pesanNomorHpTerpakai } from '@/lib/validasiNomorHpServer'
import { rapikanBiayaAdmin } from '@/lib/payment/biayaAdmin'
import { keJudul } from '@/lib/teks'


export async function POST(request: Request) {
  try {
    // WAJIB: hanya Superadmin yang login lewat /superadmin yang boleh tambah penyewa.
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response
    const { admin } = auth

    const body = await request.json()
    const { email, password, nama, nama_perusahaan, nomor_hp, fee, fee_online, fee_offline } = body

    if (!email || !password || !nama) {
      return NextResponse.json({ error: 'Data tidak lengkap' }, { status: 400 })
    }

    const emailBersih = String(email).trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailBersih)) {
      return NextResponse.json({ error: 'Format email tidak valid' }, { status: 400 })
    }

    // Aturan password sengaja sederhana: minimal 8 karakter, tanpa syarat lain.
    if (String(password).length < 8) {
      return NextResponse.json({ error: 'Password minimal 8 karakter' }, { status: 400 })
    }

    // Satu nomor HP = satu login, termasuk lintas penyewa.
    const nomorHpBersih = nomor_hp ? normalisasiNomorHp(nomor_hp) : null
    if (nomor_hp && !nomorHpValid(nomor_hp)) {
      return NextResponse.json({
        error: 'Nomor HP tidak valid. Gunakan format 08xxxxxxxxxx.'
      }, { status: 400 })
    }

    if (nomorHpBersih) {
      const pemilik = await cariPemilikNomorHp(admin, nomorHpBersih)
      if (pemilik) {
        return NextResponse.json({
          error: pesanNomorHpTerpakai(nomorHpBersih, pemilik)
        }, { status: 409 })
      }
    }

    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email: emailBersih,
      password: String(password),
      email_confirm: true,
    })

    if (authError) {
      return NextResponse.json({ error: 'Auth Error: ' + authError.message }, { status: 400 })
    }

    const profilDasar = {
      id: authData.user.id,
      email: emailBersih,
      // Nama pemilik & perusahaan disimpan rapi walau klien mengirim huruf
      // besar semua ("WAWAN" -> "Wawan").
      nama: keJudul(String(nama).trim()),
      nama_perusahaan: nama_perusahaan ? keJudul(String(nama_perusahaan).trim()) : null,
      nomor_hp: nomorHpBersih,
      role: 'admin_utama',
      aktif: true,
    }

    // Password TIDAK disimpan sebagai teks biasa.
    let profileError = (await admin
      .from('profiles')
      .insert({ ...profilDasar, password_hash: hashPasswordServer(String(password)) })
    ).error

    if (!profileError) {
      // Best-effort: bersihkan plaintext lama kalau kolomnya masih ada.
      await admin.from('profiles').update({ password_plain: null }).eq('id', authData.user.id)
    }

    // Kalau SQL migrasi belum dijalankan, tetap jalan dengan cara lama.
    if (profileError && kolomPasswordHashBelumAda(profileError)) {
      console.warn('tambah-penyewa: kolom password_hash belum ada, fallback sementara ke password_plain')
      profileError = (await admin
        .from('profiles')
        .insert({ ...profilDasar, password_plain: String(password) })
      ).error
    }

    if (profileError) {
      await admin.auth.admin.deleteUser(authData.user.id)
      return NextResponse.json({ error: 'Profile Error: ' + profileError.message }, { status: 500 })
    }

    // Fee penyewa: `fee_online` = biaya admin online per tiket dewasa
    // (ditambahkan ke harga tiket web) dan `fee_offline` = potongan penjualan
    // offline pemilik. `fee` lama tetap ditulis sebagai cermin fee_online supaya
    // akun/DB versi lama membaca angka yang sama.
    // Ditulis terpisah supaya database lama yang belum punya kolom fee baru
    // tetap bisa menambah penyewa (kolom itu yang gagal, bukan pembuatan akun).
    const feeOnline = rapikanBiayaAdmin(fee_online === undefined || fee_online === null || fee_online === '' ? fee : fee_online)
    const feeOffline = rapikanBiayaAdmin(fee_offline)

    let errFee = (await admin
      .from('profiles')
      .update({ fee: feeOnline, fee_online: feeOnline, fee_offline: feeOffline })
      .eq('id', authData.user.id)
    ).error

    // DB lama: kolom fee_online/fee_offline belum ada -> tulis kolom `fee` saja.
    if (errFee && /fee_online|fee_offline/i.test(errFee.message || '')) {
      const cadangan = await admin
        .from('profiles')
        .update({ fee: feeOnline })
        .eq('id', authData.user.id)
      errFee = cadangan.error
    }

    if (errFee) {
      console.warn('tambah-penyewa: biaya admin tidak tersimpan —', errFee.message)
    }

    return NextResponse.json({
      success: true,
      message: 'Penyewa berhasil dibuat',
      fee: errFee ? null : feeOnline,
      fee_online: errFee ? null : feeOnline,
      fee_offline: errFee ? null : feeOffline
    })

  } catch (error) {
    console.error('Error tambah penyewa:', error)
    const pesan = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: 'Server Error: ' + pesan }, { status: 500 })
  }
}
