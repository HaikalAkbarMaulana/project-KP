import { Router } from 'express';
import { randomInt } from 'node:crypto';

import { supabaseAdmin } from '../supabaseClient.js';
import { wajibAdmin, wajibGuru } from '../middleware/auth.js';
import { pembatasLaju } from '../middleware/pembatasLaju.js';
import { catatAktivitas } from '../lib/log.js';
import {
  GalatAplikasi,
  galatTidakDitemukan,
  galatValidasi,
  galatKonflik,
  karenaHalamanDiLuarJangkauan,
  totalDariGalatJangkauan,
} from '../lib/galat.js';
import * as v from '../lib/validasi.js';
import { tanggalLokal, tanggalLokalGeser } from '../lib/waktu.js';

const router = Router();

export const SEMUA_STATUS = ['pending', 'disetujui', 'ditolak', 'dipinjam', 'dikembalikan', 'dibatalkan'];

// Status yang menahan stok. Harus sama dengan yang dipakai trigger
// fn_sinkron_stok() di database.
const STATUS_MENAHAN_STOK = ['disetujui', 'dipinjam'];

// Perpindahan status yang diizinkan. Tanpa aturan ini, pengajuan yang
// sudah dikembalikan masih bisa "disetujui" lagi dan stok jadi kacau.
const TRANSISI_SAH = {
  pending: ['disetujui', 'ditolak', 'dibatalkan'],
  disetujui: ['dipinjam', 'dibatalkan', 'ditolak'],
  dipinjam: ['dikembalikan'],
  ditolak: [],
  dibatalkan: [],
  dikembalikan: [],
};

const LABEL_AKSI = {
  disetujui: 'Menyetujui peminjaman',
  ditolak: 'Menolak peminjaman',
  dipinjam: 'Menandai alat diambil',
  dikembalikan: 'Mencatat pengembalian alat',
  dibatalkan: 'Membatalkan peminjaman',
};

// Pengajuan dikunci setelah lima tebakan 4 digit yang salah. Lima cukup
// longgar bagi guru yang lupa nomor HP mana yang dipakai, tetapi membuat
// 10.000 kemungkinan tidak lagi bisa disisir habis.
const MAKS_PERCOBAAN_BATAL = 5;

const RELASI_ALAT = 'alat:alat_id(id, nama_alat, kode_alat, foto_url)';
const RELASI_ADMIN = 'petugas:diproses_oleh(id, nama)';

/** Kode acak yang tidak berurutan, supaya tidak mudah ditebak orang lain. */
function buatKodePeminjaman() {
  const huruf = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa I, O, 0, 1 agar tidak salah baca
  const tanggal = tanggalLokal().replace(/-/g, '');
  let acak = '';
  for (let i = 0; i < 6; i += 1) acak += huruf[randomInt(huruf.length)];
  return `PJM-${tanggal}-${acak}`;
}

function hariIni() {
  return tanggalLokal();
}

// ------------------------------------------------------------
// PENGAJUAN OLEH GURU
// ------------------------------------------------------------

// Pengajuan sekarang menuntut akun guru, jadi pembanjiran dari orang luar
// tidak mungkin lagi. Batas ini tinggal menahan penyalahgunaan oleh akun
// yang sah — baik karena iseng maupun karena tombol tertekan berulang —
// sehingga bisa jauh lebih longgar daripada saat formulirnya terbuka.
const batasPengajuan = pembatasLaju({
  jendelaMs: 60 * 60 * 1000,
  maks: 30,
  pesan: 'Terlalu banyak pengajuan dalam satu jam. Coba lagi nanti, atau hubungi petugas lab.',
});

/**
 * Bagian isian yang sama untuk pengajuan guru maupun catatan petugas lab.
 *
 * Keperluan wajib diisi pada pengajuan guru, karena petugas perlu tahu
 * alasannya sebelum menyetujui. Pada catatan petugas lab keperluan boleh
 * kosong: gurunya sudah berdiri di depan petugas dan alasannya biasanya
 * sudah disampaikan lisan, jadi mewajibkannya hanya memperlambat antrean.
 *
 * Kolom keperluan di basis data bersifat NOT NULL, sedangkan v.teks()
 * mengembalikan null untuk isian kosong. Karena itu hasilnya dijadikan
 * teks kosong, bukan null.
 */
function bacaRincianPinjam(body, { keperluanWajib = true } = {}) {
  const rincian = {
    alat_id: v.uuid(body.alat_id, 'Alat', { wajib: true }),
    jumlah: v.bilangan(body.jumlah, 'Jumlah', { wajib: true, min: 1, maks: 1000 }),
    keperluan: v.teks(body.keperluan, 'Keperluan', { wajib: keperluanWajib, maks: 500 }) ?? '',
    tanggal_pinjam: v.tanggal(body.tanggal_pinjam, 'Tanggal pinjam', { wajib: true }),
    tanggal_rencana_kembali: v.tanggal(body.tanggal_rencana_kembali, 'Rencana kembali', { wajib: true }),
  };

  if (rincian.tanggal_rencana_kembali < rincian.tanggal_pinjam) {
    throw galatValidasi('Tanggal rencana kembali tidak boleh lebih awal dari tanggal pinjam.');
  }
  return rincian;
}

/**
 * Isian lengkap untuk catatan petugas lab, termasuk identitas peminjam.
 *
 * Hanya dipakai endpoint /catat: di sanalah petugas mencatat atas nama
 * guru yang datang langsung, termasuk guru yang belum punya akun.
 */
function bacaIsianPeminjaman(body) {
  return {
    nama_peminjam: v.teks(body.nama_peminjam, 'Nama peminjam', { wajib: true, maks: 120 }),
    nip_peminjam: v.teks(body.nip_peminjam, 'NIP / NUPTK', { maks: 30 }),
    mapel: v.teks(body.mapel, 'Mata pelajaran', { maks: 80 }),
    no_hp: v.nomorHp(body.no_hp, 'Nomor HP', { wajib: true }),
    ...bacaRincianPinjam(body, { keperluanWajib: false }),
  };
}

/**
 * Isian pengajuan guru. Identitasnya diambil dari sesi, BUKAN dari badan
 * permintaan — itu yang membuat satu guru tidak bisa mengajukan atas nama
 * guru lain sekalipun ia menyusun permintaannya sendiri. Nomor HP boleh
 * ditimpa karena guru kadang memakai nomor lain untuk dihubungi.
 */
function bacaPengajuanGuru(body, guru) {
  // Nomor HP wajib ada di database. Kalau profil guru belum memuatnya dan
  // isiannya juga kosong, tolak di sini — kalau diteruskan, yang muncul
  // adalah galat database yang tidak memberi tahu apa yang harus dilakukan.
  const noHp = v.nomorHp(body.no_hp, 'Nomor HP') ?? guru.no_hp;
  if (!noHp) {
    throw galatValidasi('Nomor HP belum terisi. Isi nomor HP yang bisa dihubungi petugas lab.');
  }

  return {
    nama_peminjam: guru.nama,
    nip_peminjam: guru.nip,
    mapel: v.teks(body.mapel, 'Mata pelajaran', { maks: 80 }) ?? guru.mapel,
    no_hp: noHp,
    guru_id: guru.id,
    ...bacaRincianPinjam(body),
  };
}

/** Mengambil alat sekaligus memastikan ia memang boleh dan cukup untuk dipinjam. */
async function ambilAlatSiapPinjam(alatId, jumlah) {
  const { data: alat, error } = await supabaseAdmin
    .from('alat')
    .select('id, nama_alat, jumlah_tersedia, boleh_dipinjam')
    .eq('id', alatId)
    .maybeSingle();

  if (error) throw error;
  if (!alat) throw galatTidakDitemukan('Alat yang dipilih tidak ditemukan.');
  if (!alat.boleh_dipinjam) {
    throw galatValidasi(`"${alat.nama_alat}" tidak dipinjamkan keluar. Silakan hubungi petugas lab.`);
  }
  if (alat.jumlah_tersedia < jumlah) {
    throw galatValidasi(`Stok tidak mencukupi. Saat ini tersedia ${alat.jumlah_tersedia} unit.`);
  }
  return alat;
}

// POST /api/peminjaman — pengajuan oleh guru yang sudah masuk (GURU)
router.post('/', wajibGuru, batasPengajuan, async (req, res, next) => {
  try {
    const pengajuan = bacaPengajuanGuru(req.body, req.pengguna);

    // Toleransi satu hari ke belakang supaya guru yang mengisi form
    // di malam hari untuk praktikum hari itu tidak tertolak.
    const kemarin = tanggalLokalGeser(-1);
    if (pengajuan.tanggal_pinjam < kemarin) {
      throw galatValidasi('Tanggal pinjam sudah lewat. Pilih tanggal hari ini atau setelahnya.');
    }

    const alat = await ambilAlatSiapPinjam(pengajuan.alat_id, pengajuan.jumlah);

    // Pengecekan stok di atas hanya penyaring awal supaya pesannya ramah.
    // Stok baru benar-benar ditahan saat admin menyetujui, dan di sanalah
    // ketersediaan dipastikan lagi.
    const { data, error } = await sisipkanDenganKodeUnik(pengajuan);
    if (error) throw error;

    await catatAktivitas({
      admin: null,
      aksi: 'Pengajuan peminjaman baru',
      keterangan: `${pengajuan.nama_peminjam} mengajukan pinjam "${alat.nama_alat}" (${pengajuan.jumlah} unit)`,
    });

    res.status(201).json({
      data: { kode_peminjaman: data.kode_peminjaman, status: data.status },
      pesan: 'Pengajuan terkirim. Statusnya bisa dipantau di halaman Peminjaman Saya.',
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/peminjaman/saya — riwayat peminjaman guru yang sedang masuk (GURU)
//
// Harus didaftarkan sebelum rute ber-parameter mana pun, kalau tidak
// "saya" akan tertangkap sebagai :id dan gagal sebagai UUID tak sah.
router.get('/saya', wajibGuru, async (req, res, next) => {
  try {
    const status = v.pilihan(req.query.status, 'Status', SEMUA_STATUS);

    let query = supabaseAdmin
      .from('peminjaman')
      .select(`
        id, kode_peminjaman, jumlah, keperluan, status, catatan_admin,
        tanggal_pinjam, tanggal_rencana_kembali, tanggal_kembali_aktual,
        jumlah_kembali_rusak, jumlah_hilang, dibuat_pada,
        tanggungan_rusak, tanggungan_hilang, alasan_bebas_ganti,
        ${RELASI_ALAT}, ${RELASI_PENGGANTIAN}
      `)
      .eq('guru_id', req.pengguna.id)
      .order('dibuat_pada', { ascending: false })
      .limit(100);

    if (status) query = query.eq('status', status);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ data });
  } catch (err) {
    next(err);
  }
});

// POST /api/peminjaman/saya/:id/batal — guru membatalkan pengajuannya sendiri (GURU)
//
// Tidak perlu 4 digit nomor HP seperti pembatalan lewat kode: kepemilikan
// sudah dibuktikan sesi, dan syarat guru_id di bawah memastikan satu guru
// tidak bisa membatalkan milik guru lain sekalipun id-nya ditebak.
router.post('/saya/:id/batal', wajibGuru, async (req, res, next) => {
  try {
    const id = v.uuid(req.params.id, 'ID pengajuan', { wajib: true });

    const { data: pengajuan, error: errAmbil } = await supabaseAdmin
      .from('peminjaman')
      .select('id, status, kode_peminjaman, alat:alat_id(nama_alat)')
      .eq('id', id)
      .eq('guru_id', req.pengguna.id)
      .maybeSingle();

    if (errAmbil) throw errAmbil;
    if (!pengajuan) throw galatTidakDitemukan('Pengajuan tidak ditemukan.');

    // Setelah disetujui, stoknya sudah ditahan dan alatnya mungkin sudah
    // disiapkan petugas. Pembatalan di tahap itu harus lewat petugas lab
    // supaya mereka tahu dan bisa mengembalikan alatnya ke rak.
    if (pengajuan.status !== 'pending') {
      throw galatKonflik(
        `Pengajuan ini sudah berstatus "${pengajuan.status}" sehingga tidak bisa ` +
        'dibatalkan sendiri. Hubungi petugas lab.'
      );
    }

    const { error } = await supabaseAdmin
      .from('peminjaman')
      .update({ status: 'dibatalkan' })
      .eq('id', id)
      .eq('guru_id', req.pengguna.id)
      .eq('status', 'pending');
    if (error) throw error;

    await catatAktivitas({
      admin: null,
      aksi: 'Pembatalan oleh guru',
      keterangan: `${req.pengguna.nama} membatalkan ${pengajuan.kode_peminjaman}`,
    });

    res.json({ pesan: 'Pengajuan berhasil dibatalkan.' });
  } catch (err) {
    next(err);
  }
});

/** Menyisipkan pengajuan, mengulang bila kode acaknya kebetulan bentrok. */
async function sisipkanDenganKodeUnik(pengajuan, sisaPercobaan = 5) {
  const { data, error } = await supabaseAdmin
    .from('peminjaman')
    .insert({ status: 'pending', ...pengajuan, kode_peminjaman: buatKodePeminjaman() })
    .select('kode_peminjaman, status')
    .single();

  if (error?.code === '23505' && sisaPercobaan > 0) {
    return sisipkanDenganKodeUnik(pengajuan, sisaPercobaan - 1);
  }
  return { data, error };
}

// GET /api/peminjaman/lacak/:kode — guru memeriksa status pengajuannya (PUBLIK)
const batasPelacakan = pembatasLaju({
  jendelaMs: 60_000,
  maks: 20,
  pesan: 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.',
});

router.get('/lacak/:kode', batasPelacakan, async (req, res, next) => {
  try {
    const kode = v.teks(req.params.kode, 'Kode peminjaman', { wajib: true, maks: 40 }).toUpperCase();

    const { data, error } = await supabaseAdmin
      .from('peminjaman')
      .select(`
        kode_peminjaman, nama_peminjam, jumlah, keperluan,
        tanggal_pinjam, tanggal_rencana_kembali, tanggal_kembali_aktual,
        status, catatan_admin, dibuat_pada,
        ${RELASI_ALAT}
      `)
      .eq('kode_peminjaman', kode)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      throw galatTidakDitemukan('Kode peminjaman tidak ditemukan. Periksa lagi penulisannya.');
    }

    // Nama peminjam ditampilkan sebagian saja. Kode bisa saja dicoba-coba
    // orang lain, dan nomor HP tidak pernah dikirim ke endpoint publik ini.
    res.json({ data: { ...data, nama_peminjam: samarkanNama(data.nama_peminjam) } });
  } catch (err) {
    next(err);
  }
});

// POST /api/peminjaman/lacak/:kode/batal — guru membatalkan sendiri (PUBLIK)
//
// Pembuktiannya 4 digit terakhir nomor HP: 10.000 kemungkinan. Angka itu
// kecil, jadi yang menahan tebakan harus benar-benar bekerja.
//
// Pembatas laju per alamat IP di bawah TIDAK cukup sendirian. Hitungannya
// disimpan di memori proses, sedangkan Vercel bebas melayani permintaan
// berikutnya dengan proses baru yang hitungannya masih nol — terbukti saat
// uji WSTG, ketika 26 permintaan beruntun lolos seluruhnya. Alamat IP juga
// bukan pegangan yang kokoh.
//
// Karena itu penahan sebenarnya ada di basis data: kolom percobaan_batal
// pada baris peminjaman yang bersangkutan. Hitungan itu dilihat sama oleh
// semua proses, tidak bergantung alamat IP, dan mengunci pengajuan setelah
// lima tebakan salah. Pembatas laju tetap dipertahankan sebagai lapis
// pertama supaya tebakan beruntun melambat sejak awal.
const batasPembatalan = pembatasLaju({
  jendelaMs: 60 * 60 * 1000,
  maks: 10,
  pesan: 'Terlalu banyak percobaan pembatalan dari perangkat ini. Coba lagi satu jam berikutnya, atau hubungi petugas lab.',
});

router.post('/lacak/:kode/batal', batasPembatalan, async (req, res, next) => {
  try {
    const kode = v.teks(req.params.kode, 'Kode peminjaman', { wajib: true, maks: 40 }).toUpperCase();
    const empatDigit = v.teks(req.body.empat_digit_hp, '4 digit terakhir nomor HP', {
      wajib: true, maks: 4,
    });

    if (!/^\d{4}$/.test(empatDigit)) {
      throw galatValidasi('Masukkan tepat 4 angka terakhir nomor HP yang dipakai saat mengajukan.');
    }

    const { data: pengajuan, error: errAmbil } = await supabaseAdmin
      .from('peminjaman')
      .select('id, status, no_hp, nama_peminjam, percobaan_batal, alat:alat_id(nama_alat)')
      .eq('kode_peminjaman', kode)
      .maybeSingle();

    if (errAmbil) throw errAmbil;
    if (!pengajuan) {
      throw galatTidakDitemukan('Kode peminjaman tidak ditemukan. Periksa lagi penulisannya.');
    }

    if (pengajuan.status !== 'pending') {
      throw galatKonflik(
        `Pengajuan ini sudah berstatus "${pengajuan.status}" sehingga tidak bisa dibatalkan sendiri. ` +
        'Hubungi petugas lab bila perlu diubah.'
      );
    }

    // Pengunci tebakan. Diperiksa sebelum digitnya dicocokkan, supaya
    // pengajuan yang sudah terkunci tidak bisa ditebak lagi sama sekali.
    if ((pengajuan.percobaan_batal ?? 0) >= MAKS_PERCOBAAN_BATAL) {
      throw new GalatAplikasi(
        'Pembatalan mandiri untuk pengajuan ini dikunci karena terlalu banyak percobaan yang salah. ' +
        'Hubungi petugas lab untuk membatalkannya.',
        403
      );
    }

    const digitAsli = (pengajuan.no_hp || '').replace(/\D/g, '').slice(-4);
    if (digitAsli !== empatDigit) {
      // Naikkan hitungan di basis data, bukan di memori proses, supaya
      // tebakan berikutnya tetap terhitung walau dilayani proses lain.
      const sisa = MAKS_PERCOBAAN_BATAL - ((pengajuan.percobaan_batal ?? 0) + 1);
      await supabaseAdmin
        .from('peminjaman')
        .update({ percobaan_batal: (pengajuan.percobaan_batal ?? 0) + 1 })
        .eq('id', pengajuan.id);

      throw new GalatAplikasi(
        sisa > 0
          ? `4 digit terakhir nomor HP tidak cocok dengan yang dipakai saat mengajukan. Sisa ${sisa} percobaan.`
          : 'Pembatalan mandiri untuk pengajuan ini dikunci karena terlalu banyak percobaan yang salah. ' +
            'Hubungi petugas lab untuk membatalkannya.',
        403
      );
    }

    const { data, error } = await supabaseAdmin
      .from('peminjaman')
      .update({ status: 'dibatalkan', catatan_admin: 'Dibatalkan sendiri oleh pengaju.' })
      .eq('id', pengajuan.id)
      // Pengaman bila petugas lab kebetulan memproses di saat bersamaan.
      .eq('status', 'pending')
      .select('kode_peminjaman, status')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      throw galatKonflik('Pengajuan ini baru saja diproses petugas lab. Segarkan halaman lalu periksa lagi.');
    }

    await catatAktivitas({
      admin: { id: null, nama: `${pengajuan.nama_peminjam} (pengaju)` },
      aksi: LABEL_AKSI.dibatalkan,
      keterangan: `${pengajuan.nama_peminjam} membatalkan sendiri pengajuan "${pengajuan.alat?.nama_alat}"`,
    });

    res.json({ data, pesan: 'Pengajuan berhasil dibatalkan.' });
  } catch (err) {
    next(err);
  }
});

function samarkanNama(nama) {
  return nama
    .split(' ')
    .map((kata, i) => (i === 0 ? kata : `${kata[0]}${'*'.repeat(Math.max(kata.length - 1, 1))}`))
    .join(' ');
}

// ------------------------------------------------------------
// ENDPOINT ADMIN
// ------------------------------------------------------------

// POST /api/peminjaman/catat — petugas lab mencatat peminjaman di tempat (ADMIN)
//
// Untuk guru yang datang langsung ke lab. Tanpa ini petugas harus menyuruh
// guru yang sudah berdiri di depannya membuka HP dan mengisi form publik.
//
// Berbeda dari form publik dalam dua hal: statusnya boleh langsung
// "dipinjam" karena alatnya memang diserahkan saat itu juga, dan tanggal
// pinjam boleh mundur ke belakang karena petugas kadang baru sempat
// mencatat kejadian kemarin.
router.post('/catat', wajibAdmin, async (req, res, next) => {
  try {
    const pengajuan = bacaIsianPeminjaman(req.body);
    const status = v.pilihan(req.body.status, 'Status', ['disetujui', 'dipinjam'], {
      bawaan: 'dipinjam',
    });

    const alat = await ambilAlatSiapPinjam(pengajuan.alat_id, pengajuan.jumlah);

    const { data, error } = await sisipkanDenganKodeUnik({
      ...pengajuan,
      status,
      diproses_oleh: req.admin.id,
    });

    if (error) {
      if (error.code === '23514') {
        throw galatKonflik(
          `Stok "${alat.nama_alat}" tidak mencukupi. Segarkan halaman lalu periksa lagi.`
        );
      }
      throw error;
    }

    await catatAktivitas({
      admin: req.admin,
      aksi: 'Mencatat peminjaman di tempat',
      keterangan:
        `Mencatat ${pengajuan.nama_peminjam} meminjam "${alat.nama_alat}" ` +
        `(${pengajuan.jumlah} unit) dengan status ${status}`,
    });

    res.status(201).json({
      data,
      pesan: `Peminjaman tercatat dengan kode ${data.kode_peminjaman}.`,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/peminjaman — daftar seluruh pengajuan (ADMIN)
router.get('/', wajibAdmin, async (req, res, next) => {
  try {
    const halaman = v.bilangan(req.query.halaman, 'Halaman', { min: 1, maks: 10_000, bawaan: 1 });
    const perHalaman = v.bilangan(req.query.per_halaman, 'Jumlah per halaman', {
      min: 1, maks: 200, bawaan: 50,
    });
    const dari = (halaman - 1) * perHalaman;

    let query = supabaseAdmin
      .from('peminjaman')
      .select(`*, ${RELASI_ALAT}, ${RELASI_ADMIN}, ${RELASI_PENGGANTIAN}`, { count: 'exact' })
      .order('dibuat_pada', { ascending: false })
      .range(dari, dari + perHalaman - 1);

    const status = v.pilihan(req.query.status, 'Status', SEMUA_STATUS);
    if (status) query = query.eq('status', status);

    const pola = v.polaPencarian(req.query.q);
    if (pola) {
      // Nama alat ada di tabel lain, jadi dicari lebih dulu lalu hasilnya
      // dipakai sebagai daftar id. Cara ini lebih dapat diandalkan daripada
      // menyaring lewat tabel tertanam, yang punya aturan tersendiri.
      const { data: alatCocok, error: errCari } = await supabaseAdmin
        .from('alat')
        .select('id')
        .or(`nama_alat.ilike.${pola},kode_alat.ilike.${pola}`)
        .limit(100);

      if (errCari) throw errCari;

      const bagian = [`nama_peminjam.ilike.${pola}`, `kode_peminjaman.ilike.${pola}`];
      const idAlat = (alatCocok ?? []).map((a) => a.id);
      if (idAlat.length) bagian.push(`alat_id.in.(${idAlat.join(',')})`);

      query = query.or(bagian.join(','));
    }

    // Rentang tanggal, mengikuti tanggal pinjam.
    const dariTanggal = v.tanggal(req.query.dari, 'Tanggal mulai');
    if (dariTanggal) query = query.gte('tanggal_pinjam', dariTanggal);

    const sampaiTanggal = v.tanggal(req.query.sampai, 'Tanggal akhir');
    if (sampaiTanggal) query = query.lte('tanggal_pinjam', sampaiTanggal);

    // ?terlambat=1 → masih dipinjam padahal rencana kembali sudah lewat
    if (v.boolean(req.query.terlambat, false)) {
      query = query.eq('status', 'dipinjam').lt('tanggal_rencana_kembali', hariIni());
    }

    const { data, error, count } = await query;

    // Lihat catatan serupa di routes/alat.js: halaman di luar jangkauan
    // dijawab daftar kosong, bukan error.
    if (karenaHalamanDiLuarJangkauan(error)) {
      return res.json({
        data: [],
        halaman: { nomor: halaman, per_halaman: perHalaman, total: totalDariGalatJangkauan(error) ?? 0 },
      });
    }
    if (error) throw error;

    res.json({ data, halaman: { nomor: halaman, per_halaman: perHalaman, total: count ?? 0 } });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/peminjaman/:id/status — memproses pengajuan (ADMIN)
router.patch('/:id/status', wajibAdmin, async (req, res, next) => {
  try {
    const id = v.uuid(req.params.id, 'ID peminjaman', { wajib: true });
    const status = v.pilihan(req.body.status, 'Status', SEMUA_STATUS.filter((s) => s !== 'pending'), {
      wajib: true,
    });
    const catatan = v.teks(req.body.catatan_admin, 'Catatan admin', { maks: 500 });

    const { data: sekarang, error: errAmbil } = await supabaseAdmin
      .from('peminjaman')
      .select('id, status, jumlah, alat_id, nama_peminjam, alat:alat_id(nama_alat, kode_alat, jumlah_tersedia)')
      .eq('id', id)
      .maybeSingle();

    if (errAmbil) throw errAmbil;
    if (!sekarang) throw galatTidakDitemukan('Data peminjaman tidak ditemukan.');

    if (sekarang.status === status) {
      throw galatKonflik(`Pengajuan ini sudah berstatus "${status}".`);
    }

    if (!TRANSISI_SAH[sekarang.status]?.includes(status)) {
      throw galatKonflik(
        `Status "${sekarang.status}" tidak bisa langsung diubah menjadi "${status}".`
      );
    }

    // Ketersediaan diperiksa saat menahan stok, bukan saat pengajuan masuk.
    // Beberapa guru bisa mengajukan alat yang sama selagi masih pending,
    // jadi tanpa pemeriksaan di sini persetujuan kedua akan ditolak mentah
    // oleh constraint database dengan pesan yang tidak dimengerti petugas.
    const akanMenahanStok =
      STATUS_MENAHAN_STOK.includes(status) && !STATUS_MENAHAN_STOK.includes(sekarang.status);

    if (akanMenahanStok && sekarang.alat.jumlah_tersedia < sekarang.jumlah) {
      throw galatKonflik(
        `Stok "${sekarang.alat.nama_alat}" tinggal ${sekarang.alat.jumlah_tersedia} unit, ` +
        `sedangkan pengajuan ini ${sekarang.jumlah} unit. Tolak pengajuan atau tunggu pengembalian.`
      );
    }

    // Pengembalian ditangani fungsi database tersendiri karena menyentuh
    // dua tabel sekaligus: status peminjaman dan stok alat.
    if (status === 'dikembalikan') {
      return await catatPengembalian(req, res, sekarang, catatan);
    }

    const payload = {
      status,
      diproses_oleh: req.admin.id,
      ...(catatan !== null ? { catatan_admin: catatan } : {}),
    };

    const { data, error } = await supabaseAdmin
      .from('peminjaman')
      .update(payload)
      .eq('id', id)
      // Pastikan status belum diubah petugas lain sejak dibaca di atas.
      .eq('status', sekarang.status)
      .select(`*, ${RELASI_ALAT}, ${RELASI_ADMIN}`)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      throw galatKonflik('Data ini baru saja diubah petugas lain. Segarkan halaman lalu ulangi.');
    }

    await catatAktivitas({
      admin: req.admin,
      aksi: LABEL_AKSI[status],
      keterangan: `${LABEL_AKSI[status]} "${data.alat?.nama_alat}" atas nama ${data.nama_peminjam}`,
    });

    res.json({ data });
  } catch (err) {
    next(err);
  }
});

/**
 * Memeriksa bahwa barang yang dikembalikan memang barang yang dipinjam.
 *
 * Pemeriksaannya opsional: petugas boleh melewatinya supaya pencatatan di
 * meja laboratorium tetap cepat, terutama saat beberapa guru mengembalikan
 * alat bersamaan. Yang tidak opsional adalah jejaknya — setiap pengembalian
 * menyimpan cara kodenya diverifikasi, atau kosong bila tidak diverifikasi
 * sama sekali, sehingga terlihat mana yang benar-benar dicocokkan dengan
 * barangnya.
 *
 * Kalau kodenya diisi, pencocokannya tetap ketat. Kode yang salah ditolak,
 * bukan sekadar diberi peringatan: verifikasi yang bisa ditembus dengan
 * menekan tombol sekali lagi sama saja dengan tidak ada.
 *
 * @returns 'pindai', 'ketik', atau null bila dilewati.
 */
async function verifikasiAlat(req, sekarang) {
  const kode = v.teks(req.body.kode_verifikasi, 'Kode alat', { maks: 50 });
  if (!kode) return null;

  const metode = v.pilihan(req.body.metode_verifikasi, 'Metode verifikasi',
    ['pindai', 'ketik'], { bawaan: 'ketik' });

  const diketik = kode.trim().toUpperCase();
  const seharusnya = (sekarang.alat?.kode_alat ?? '').trim().toUpperCase();

  if (!seharusnya) {
    throw galatKonflik(
      `Alat "${sekarang.alat?.nama_alat}" belum punya kode, jadi tidak bisa ` +
      'diverifikasi. Lengkapi kode alatnya di menu Data Inventaris, atau ' +
      'kosongkan kolom verifikasi.'
    );
  }

  if (diketik !== seharusnya) {
    // Kode yang terbaca dicari namanya supaya petugas langsung tahu barang
    // apa yang sebenarnya ada di tangannya, bukan sekadar diberi tahu
    // "tidak cocok" lalu menebak-nebak sendiri.
    const { data: lain } = await supabaseAdmin
      .from('alat')
      .select('nama_alat')
      .ilike('kode_alat', diketik)
      .maybeSingle();

    throw galatValidasi(
      `Kode "${kode.trim()}" ${lain ? `milik "${lain.nama_alat}"` : 'tidak terdaftar'}, ` +
      `sedangkan yang dipinjam "${sekarang.alat.nama_alat}" ` +
      `(${sekarang.alat.kode_alat}). Periksa kembali barangnya.`
    );
  }

  return metode;
}

/**
 * Mencatat pengembalian beserta rincian unit yang rusak atau hilang.
 *
 * Tanpa rincian, pengembalian selalu dianggap utuh — petugas terpaksa
 * menandai "dikembalikan" meski ada yang pecah, dan catatan stok pelan-pelan
 * menyimpang dari kenyataan.
 */
async function catatPengembalian(req, res, sekarang, catatan) {
  const metode = await verifikasiAlat(req, sekarang);

  const rusak = v.bilangan(req.body.jumlah_kembali_rusak, 'Jumlah rusak', {
    min: 0, maks: sekarang.jumlah, bawaan: 0,
  });
  const hilang = v.bilangan(req.body.jumlah_hilang, 'Jumlah hilang', {
    min: 0, maks: sekarang.jumlah, bawaan: 0,
  });

  if (rusak + hilang > sekarang.jumlah) {
    throw galatValidasi(
      `Rincian melebihi jumlah pinjaman: ${rusak} rusak + ${hilang} hilang, ` +
      `padahal yang dipinjam ${sekarang.jumlah} unit.`
    );
  }

  // Bawaannya seluruh unit rusak/hilang menjadi tanggungan peminjam.
  // Pembebasan harus disebut petugas secara sadar — kerusakan karena alat
  // sudah uzur, misalnya komputer lawas yang mati sendiri, tidak adil
  // dibebankan kepada guru yang kebetulan memakainya terakhir.
  const tanggunganRusak = v.bilangan(req.body.tanggungan_rusak, 'Tanggungan rusak', {
    min: 0, maks: rusak, bawaan: rusak,
  });
  const tanggunganHilang = v.bilangan(req.body.tanggungan_hilang, 'Tanggungan hilang', {
    min: 0, maks: hilang, bawaan: hilang,
  });
  const alasanBebas = v.teks(req.body.alasan_bebas_ganti, 'Alasan bebas ganti', { maks: 300 });

  // Pembebasan tanggungan dan "tidak layak pakai" bukan hal yang sama.
  // Alat yang rusak karena pemakaian wajar tetap masuk rusak meski tidak
  // ditagihkan — ia masih pantas diperbaiki. Yang dibebaskan karena alatnya
  // memang sudah uzur masuk tidak layak pakai, dan dari sanalah petugas
  // menyusun usulan penghapusan aset.
  const kondisiBebas = v.pilihan(req.body.kondisi_bebas, 'Kondisi unit yang dibebaskan',
    ['rusak', 'tidak_layak'], { bawaan: 'rusak' });

  const adaPembebasan = tanggunganRusak < rusak || tanggunganHilang < hilang;
  if (adaPembebasan && !alasanBebas) {
    throw galatValidasi(
      'Sebutkan alasannya bila ada unit rusak atau hilang yang tidak dibebankan ' +
      'kepada peminjam, misalnya "komputer sudah uzur, rusak karena usia".'
    );
  }

  const { data, error } = await supabaseAdmin.rpc('catat_pengembalian', {
    p_id: sekarang.id,
    p_rusak: rusak,
    p_hilang: hilang,
    p_admin: req.admin.id,
    p_catatan: catatan,
    p_tanggungan_rusak: tanggunganRusak,
    p_tanggungan_hilang: tanggunganHilang,
    p_alasan_bebas: alasanBebas,
    p_verifikasi: metode,
    p_kondisi_bebas: kondisiBebas,
  });

  if (error) {
    const pesan = error.message || '';
    if (pesan.includes('BUKAN_DIPINJAM')) {
      throw galatKonflik('Pengembalian hanya bisa dicatat untuk peminjaman yang sedang dipinjam.');
    }
    if (pesan.includes('RINCIAN_MELEBIHI')) {
      throw galatValidasi('Rincian rusak dan hilang melebihi jumlah yang dipinjam.');
    }
    if (pesan.includes('TANGGUNGAN_TIDAK_WAJAR')) {
      throw galatValidasi('Jumlah tanggungan penggantian melebihi unit yang rusak atau hilang.');
    }
    if (pesan.includes('KONDISI_TIDAK_DIKENAL')) {
      throw galatValidasi('Kondisi unit yang dibebaskan tidak dikenal.');
    }
    if (pesan.includes('TIDAK_DITEMUKAN')) {
      throw galatTidakDitemukan('Data peminjaman tidak ditemukan.');
    }
    throw error;
  }

  const kembaliBaik = sekarang.jumlah - rusak - hilang;
  const rincian = [
    `${kembaliBaik} baik`,
    rusak > 0 ? `${rusak} rusak` : null,
    hilang > 0 ? `${hilang} hilang` : null,
  ].filter(Boolean).join(', ');

  const totalTanggungan = tanggunganRusak + tanggunganHilang;
  const catatanTanggungan = totalTanggungan > 0
    ? ` · ${totalTanggungan} unit menunggu penggantian`
    : '';

  const keTidakLayak = kondisiBebas === 'tidak_layak' ? rusak - tanggunganRusak : 0;
  const catatanKondisi = keTidakLayak > 0
    ? ` · ${keTidakLayak} unit dicatat tidak layak pakai`
    : '';

  await catatAktivitas({
    admin: req.admin,
    aksi: LABEL_AKSI.dikembalikan,
    keterangan:
      `Mencatat pengembalian "${sekarang.alat?.nama_alat}" oleh ${sekarang.nama_peminjam} ` +
      `(${rincian}; ${
        metode === 'pindai' ? 'kode dipindai'
          : metode === 'ketik' ? 'kode diketik'
            : 'tanpa verifikasi kode'
      })` +
      (totalTanggungan > 0 ? `, ${totalTanggungan} unit jadi tanggungan penggantian` : '') +
      (keTidakLayak > 0 ? `, ${keTidakLayak} unit dicatat tidak layak pakai` : ''),
  });

  return res.json({
    data,
    pesan: `Pengembalian tercatat: ${rincian}.${catatanTanggungan}${catatanKondisi}`,
  });
}

// PUT /api/peminjaman/:id — membetulkan data pengajuan (ADMIN)
//
// Untuk salah ketik: nama, nomor HP, keperluan, jumlah, tanggal. Sebelum
// ini satu-satunya jalan adalah menghapus lalu mencatat ulang — dan nomor
// HP yang salah membuat tombol WhatsApp tidak berguna untuk baris itu.
//
// Alat yang dipinjam sengaja tidak bisa diganti: menukar alat sama saja
// peminjaman yang berbeda, dan riwayatnya jadi membingungkan. Untuk kasus
// itu, hapus barisnya lalu catat ulang.
router.put('/:id', wajibAdmin, async (req, res, next) => {
  try {
    const id = v.uuid(req.params.id, 'ID peminjaman', { wajib: true });

    const { data: sekarang, error: errAmbil } = await supabaseAdmin
      .from('peminjaman')
      .select('id, status, jumlah, tanggal_pinjam, tanggal_rencana_kembali, jumlah_kembali_rusak, jumlah_hilang, alat:alat_id(nama_alat, jumlah_tersedia)')
      .eq('id', id)
      .maybeSingle();

    if (errAmbil) throw errAmbil;
    if (!sekarang) throw galatTidakDitemukan('Data peminjaman tidak ditemukan.');

    // Identitas dan keperluan boleh dibetulkan kapan saja.
    const payload = v.tanpaUndefined({
      nama_peminjam: v.teks(req.body.nama_peminjam, 'Nama peminjam', {
        wajib: req.body.nama_peminjam !== undefined, maks: 120,
      }) ?? undefined,
      nip_peminjam: req.body.nip_peminjam === undefined
        ? undefined : v.teks(req.body.nip_peminjam, 'NIP / NUPTK', { maks: 30 }),
      mapel: req.body.mapel === undefined
        ? undefined : v.teks(req.body.mapel, 'Mata pelajaran', { maks: 80 }),
      no_hp: v.nomorHp(req.body.no_hp, 'Nomor HP', {
        wajib: req.body.no_hp !== undefined,
      }) ?? undefined,
      keperluan: v.teks(req.body.keperluan, 'Keperluan', {
        wajib: req.body.keperluan !== undefined, maks: 500,
      }) ?? undefined,
    });

    // Jumlah dan tanggal menyangkut stok, jadi hanya boleh diubah selama
    // peminjamannya masih berjalan. Setelah dikembalikan, mengubahnya akan
    // bertabrakan dengan rincian rusak/hilang yang sudah tercatat.
    const masihBerjalan = ['pending', 'disetujui', 'dipinjam'].includes(sekarang.status);
    const mintaUbahJadwal =
      req.body.jumlah !== undefined ||
      req.body.tanggal_pinjam !== undefined ||
      req.body.tanggal_rencana_kembali !== undefined;

    if (mintaUbahJadwal && !masihBerjalan) {
      throw galatKonflik(
        `Pengajuan berstatus "${sekarang.status}" hanya bisa dibetulkan identitas dan keperluannya. ` +
        'Jumlah dan tanggal sudah terkunci bersama catatan pengembaliannya.'
      );
    }

    if (mintaUbahJadwal) {
      const jumlah = v.bilangan(req.body.jumlah, 'Jumlah', { min: 1, maks: 1000, bawaan: sekarang.jumlah });
      const pinjam = v.tanggal(req.body.tanggal_pinjam, 'Tanggal pinjam') ?? sekarang.tanggal_pinjam;
      const kembali = v.tanggal(req.body.tanggal_rencana_kembali, 'Rencana kembali')
        ?? sekarang.tanggal_rencana_kembali;

      if (kembali < pinjam) {
        throw galatValidasi('Tanggal rencana kembali tidak boleh lebih awal dari tanggal pinjam.');
      }

      // Stok diperiksa di sini, bukan diserahkan ke constraint database.
      //
      // Constraint baru berbunyi kalau barisnya memang sedang menahan stok,
      // yaitu berstatus disetujui atau dipinjam. Pengajuan yang masih
      // menunggu belum menahan apa pun, jadi jumlahnya dulu bisa dinaikkan
      // sampai angka berapa pun dan tetap dijawab "berhasil dibetulkan" --
      // kesalahannya baru ketahuan saat petugas menekan Setujui.
      //
      // Baris yang sudah menahan stok sudah dikurangkan dari jumlah_tersedia,
      // jadi yang diperiksa hanya selisih tambahannya.
      const tersedia = sekarang.alat?.jumlah_tersedia ?? 0;
      const tambahan = ['disetujui', 'dipinjam'].includes(sekarang.status)
        ? jumlah - sekarang.jumlah
        : jumlah;

      if (tambahan > tersedia) {
        throw galatKonflik(
          `Stok "${sekarang.alat?.nama_alat}" tinggal ${tersedia} unit, ` +
          `sedangkan perbaikan ini meminta ${tambahan} unit. Pakai angka yang lebih kecil ` +
          'atau tunggu pengembalian.'
        );
      }

      Object.assign(payload, {
        jumlah,
        tanggal_pinjam: pinjam,
        tanggal_rencana_kembali: kembali,
      });
    }

    if (Object.keys(payload).length === 0) throw galatValidasi('Tidak ada data yang diubah.');

    const { data, error } = await supabaseAdmin
      .from('peminjaman')
      .update(payload)
      .eq('id', id)
      .select(`*, ${RELASI_ALAT}, ${RELASI_ADMIN}`)
      .maybeSingle();

    if (error) {
      // Menaikkan jumlah pada peminjaman yang sedang menahan stok bisa
      // melebihi unit yang tersedia; constraint database yang menahannya.
      if (error.code === '23514') {
        throw galatKonflik(
          `Stok "${sekarang.alat?.nama_alat}" tidak mencukupi untuk jumlah sebanyak itu. ` +
          'Periksa ketersediaannya lalu coba angka yang lebih kecil.'
        );
      }
      throw error;
    }
    if (!data) throw galatTidakDitemukan('Data peminjaman tidak ditemukan.');

    await catatAktivitas({
      admin: req.admin,
      aksi: 'Membetulkan data peminjaman',
      keterangan:
        `Membetulkan pengajuan ${data.kode_peminjaman} atas nama ${data.nama_peminjam} ` +
        `(${Object.keys(payload).join(', ')})`,
    });

    res.json({ data, pesan: 'Data peminjaman berhasil dibetulkan.' });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/peminjaman/:id — menghapus baris peminjaman (ADMIN)
//
// Dipakai membersihkan kiriman iseng, dobel, atau salah isi. Form pengajuan
// terbuka untuk umum, jadi data semacam itu pasti ada.
router.delete('/:id', wajibAdmin, async (req, res, next) => {
  try {
    const id = v.uuid(req.params.id, 'ID peminjaman', { wajib: true });

    const { data: pengajuan, error: errAmbil } = await supabaseAdmin
      .from('peminjaman')
      .select('kode_peminjaman, nama_peminjam, jumlah, status, alat:alat_id(nama_alat)')
      .eq('id', id)
      .maybeSingle();

    if (errAmbil) throw errAmbil;
    if (!pengajuan) throw galatTidakDitemukan('Data peminjaman tidak ditemukan.');

    // Menghapus baris yang sedang menahan stok akan melepas stoknya lewat
    // trigger, padahal alatnya masih berada di tangan guru. Catatan akan
    // mengatakan alat tersedia sementara kenyataannya tidak.
    if (STATUS_MENAHAN_STOK.includes(pengajuan.status)) {
      throw galatKonflik(
        `Pengajuan ini berstatus "${pengajuan.status}" dan sedang menahan ` +
        `${pengajuan.jumlah} unit "${pengajuan.alat?.nama_alat}". Catat pengembaliannya ` +
        'atau batalkan dulu, baru barisnya boleh dihapus.'
      );
    }

    const { error } = await supabaseAdmin.from('peminjaman').delete().eq('id', id);
    if (error) throw error;

    await catatAktivitas({
      admin: req.admin,
      aksi: 'Menghapus data peminjaman',
      keterangan:
        `Menghapus pengajuan ${pengajuan.kode_peminjaman} atas nama ` +
        `${pengajuan.nama_peminjam} untuk "${pengajuan.alat?.nama_alat}"`,
    });

    res.json({ pesan: `Pengajuan ${pengajuan.kode_peminjaman} berhasil dihapus.` });
  } catch (err) {
    next(err);
  }
});

// ============================================================
//  PENGGANTIAN BARANG RUSAK / HILANG
// ============================================================
//
//  Unit yang rusak atau hilang saat pengembalian menjadi tanggungan
//  peminjam, kecuali petugas membebaskannya. Penggantiannya dicatat
//  terpisah karena hampir tidak pernah terjadi di hari yang sama: guru
//  pulang dulu, membeli penggantinya, lalu kembali beberapa hari
//  kemudian — kadang dicicil beberapa unit.

const RELASI_PENGGANTIAN = 'penggantian(id, jenis, jumlah, keterangan, dibuat_pada)';

/** Sisa tanggungan = yang diwajibkan dikurangi yang sudah diganti. */
function hitungSisa(baris) {
  const sudah = { rusak: 0, hilang: 0 };
  for (const g of baris.penggantian ?? []) sudah[g.jenis] += g.jumlah;
  return {
    rusak: Math.max(0, (baris.tanggungan_rusak ?? 0) - sudah.rusak),
    hilang: Math.max(0, (baris.tanggungan_hilang ?? 0) - sudah.hilang),
  };
}

// GET /api/peminjaman/tanggungan — daftar penggantian yang belum lunas (ADMIN)
router.get('/tanggungan', wajibAdmin, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('peminjaman')
      .select(
        `id, kode_peminjaman, nama_peminjam, no_hp, jumlah, tanggal_kembali_aktual,
         jumlah_kembali_rusak, jumlah_hilang, tanggungan_rusak, tanggungan_hilang,
         alasan_bebas_ganti, ${RELASI_ALAT}, ${RELASI_PENGGANTIAN}`
      )
      .eq('status', 'dikembalikan')
      // Hanya yang pernah dibebani tanggungan; sisanya tidak perlu diangkut
      // dari database hanya untuk dibuang saat penyaringan di bawah.
      .or('tanggungan_rusak.gt.0,tanggungan_hilang.gt.0')
      .order('tanggal_kembali_aktual', { ascending: false })
      .limit(200);

    if (error) throw error;

    const daftar = (data ?? [])
      .map((b) => ({ ...b, sisa: hitungSisa(b) }))
      .filter((b) => b.sisa.rusak > 0 || b.sisa.hilang > 0);

    res.json({ data: daftar });
  } catch (err) {
    next(err);
  }
});

// POST /api/peminjaman/:id/penggantian — mencatat barang pengganti (ADMIN)
router.post('/:id/penggantian', wajibAdmin, async (req, res, next) => {
  try {
    const id = v.uuid(req.params.id, 'ID peminjaman', { wajib: true });
    const jenis = v.pilihan(req.body.jenis, 'Jenis tanggungan', ['rusak', 'hilang'], {
      wajib: true,
    });
    const jumlah = v.bilangan(req.body.jumlah, 'Jumlah', { wajib: true, min: 1, maks: 1000 });
    // Opsional. Petugas sering mencatat penggantian sambil melayani guru
    // lain, dan memaksa mengetik keterangan membuat pencatatan tertunda --
    // atau diisi seadanya, yang sama tidak bergunanya dengan kosong.
    const keterangan = v.teks(req.body.keterangan, 'Keterangan barang pengganti', {
      maks: 300,
    });

    const { data: sekarang, error: errAmbil } = await supabaseAdmin
      .from('peminjaman')
      .select(
        `id, status, nama_peminjam, tanggungan_rusak, tanggungan_hilang,
         ${RELASI_ALAT}, ${RELASI_PENGGANTIAN}`
      )
      .eq('id', id)
      .maybeSingle();

    if (errAmbil) throw errAmbil;
    if (!sekarang) throw galatTidakDitemukan('Data peminjaman tidak ditemukan.');
    if (sekarang.status !== 'dikembalikan') {
      throw galatKonflik(
        'Penggantian hanya bisa dicatat setelah alatnya dikembalikan dan ' +
        'kerusakannya tercatat.'
      );
    }

    const sisa = hitungSisa(sekarang);
    if (sisa[jenis] <= 0) {
      throw galatKonflik(
        `Tidak ada tanggungan ${jenis} yang tersisa pada pengajuan ini.`
      );
    }
    if (jumlah > sisa[jenis]) {
      throw galatValidasi(
        `Sisa tanggungan ${jenis} tinggal ${sisa[jenis]} unit, ` +
        `sedangkan yang dicatat ${jumlah} unit.`
      );
    }

    const { error } = await supabaseAdmin.rpc('catat_penggantian', {
      p_peminjaman: id,
      p_jenis: jenis,
      p_jumlah: jumlah,
      p_keterangan: keterangan,
      p_admin: req.admin.id,
    });

    if (error) {
      const pesan = error.message || '';
      if (pesan.includes('MELEBIHI_TANGGUNGAN')) {
        throw galatKonflik(
          'Tanggungan ini baru saja dilunasi petugas lain. Segarkan halaman lalu ulangi.'
        );
      }
      if (pesan.includes('BELUM_DIKEMBALIKAN')) {
        throw galatKonflik('Alatnya belum tercatat dikembalikan.');
      }
      if (pesan.includes('STOK_RUSAK_KURANG')) {
        throw galatKonflik(
          'Hitungan unit rusak pada data alat lebih kecil daripada yang hendak diganti. ' +
          'Periksa data alatnya lebih dulu.'
        );
      }
      if (pesan.includes('TIDAK_DITEMUKAN')) {
        throw galatTidakDitemukan('Data peminjaman tidak ditemukan.');
      }
      throw error;
    }

    await catatAktivitas({
      admin: req.admin,
      aksi: 'Mencatat penggantian barang',
      keterangan:
        `Menerima ${jumlah} unit pengganti "${sekarang.alat?.nama_alat}" ` +
        `(${jenis}) dari ${sekarang.nama_peminjam}` +
        (keterangan ? ` — ${keterangan}` : ''),
    });

    const sisaBaru = sisa[jenis] - jumlah;
    res.status(201).json({
      pesan: sisaBaru > 0
        ? `Penggantian tercatat. Sisa tanggungan ${jenis}: ${sisaBaru} unit.`
        : `Penggantian tercatat. Tanggungan ${jenis} sudah lunas.`,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
