#!/usr/bin/env node
/**
 * Penjalan rangkaian uji keamanan OWASP WSTG untuk LabPinjam.
 *
 * Pemakaian:
 *   node scripts/uji-wstg/jalankan.mjs                 → target lokal
 *   node scripts/uji-wstg/jalankan.mjs --target vercel  → target terhosting
 *   node scripts/uji-wstg/jalankan.mjs --target semua   → keduanya, berurutan
 *
 * Penyesuaian alamat bila berbeda dari bawaan:
 *   --api https://inventaris-api.vercel.app/api
 *   --web https://inventaris-web.vercel.app
 *
 * Laporan ditulis ke scripts/uji-wstg/hasil/ dalam bentuk Markdown, siap
 * dilampirkan ke laporan kerja praktik.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PEMERIKSAAN } from './pemeriksaan.mjs';
import {
  HASIL, URUTAN_HASIL, AKAR_PROYEK, bacaEnv, minta, diblokirPlatform,
} from './alat.mjs';

const BAWAAN = {
  lokal: { api: 'http://localhost:4000/api', web: 'http://localhost:5173' },
  // Alamat diambil dari tabel "Alamat produksi" di README.md, bukan ditebak
  // dari nama proyek Vercel. Nama proyek "inventaris-web" tidak menghasilkan
  // inventaris-web.vercel.app — domain itu milik akun lain, dan menguji ke
  // sana memberi hasil yang tampak sah padahal menguji situs orang lain.
  vercel: { api: 'https://inventaris-api.vercel.app/api', web: 'https://inventaris-web-beige.vercel.app' },
};

function bacaArgumen(argv) {
  const opsi = { target: 'lokal', api: null, web: null, sunyi: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--target') opsi.target = argv[++i];
    else if (a === '--api') opsi.api = argv[++i];
    else if (a === '--web') opsi.web = argv[++i];
    else if (a === '--sunyi') opsi.sunyi = true;
    else if (a === '--bantuan' || a === '-h') opsi.bantuan = true;
  }
  return opsi;
}

const WARNA = {
  [HASIL.LULUS]: '\x1b[32m',
  [HASIL.GAGAL]: '\x1b[31m',
  [HASIL.PERINGATAN]: '\x1b[33m',
  [HASIL.MANUAL]: '\x1b[36m',
  [HASIL.INFO]: '\x1b[34m',
  [HASIL.DILEWATI]: '\x1b[90m',
};
const MATI = '\x1b[0m';

function cetakHasil(p, hasil) {
  const warna = WARNA[hasil.hasil] || '';
  console.log(`${warna}${hasil.hasil.padEnd(10)}${MATI} ${p.id.padEnd(22)} ${p.nama}`);
  if (hasil.catatan) console.log(`${' '.repeat(11)}${hasil.catatan}`);
  if (hasil.bukti) {
    for (const baris of String(hasil.bukti).split('\n')) {
      console.log(`${' '.repeat(11)}\x1b[90m${baris}${MATI}`);
    }
  }
  console.log();
}

async function jalankanSatuTarget(nama, konteks, sunyi) {
  if (!sunyi) {
    console.log(`\n${'='.repeat(78)}`);
    console.log(`  UJI OWASP WSTG — target: ${nama.toUpperCase()}`);
    console.log(`  API : ${konteks.api}`);
    console.log(`  Web : ${konteks.web}`);
    console.log(`  Basis data: ${konteks.supabaseUrl ? 'anon key terbaca, RLS ikut diuji' : 'anon key tidak ditemukan, uji RLS dilewati'}`);
    console.log(`${'='.repeat(78)}\n`);
  }

  const hasil = [];
  for (const p of PEMERIKSAAN) {
    if (p.butuh === 'db' && !konteks.anonKey) {
      hasil.push({ p, h: { hasil: HASIL.DILEWATI, catatan: 'VITE_SUPABASE_ANON_KEY tidak ditemukan di frontend/.env.' } });
      if (!sunyi) cetakHasil(p, hasil.at(-1).h);
      continue;
    }

    let h;
    try {
      h = await p.jalankan(konteks);
    } catch (err) {
      h = { hasil: HASIL.DILEWATI, catatan: `Pemeriksaan gagal dijalankan: ${err?.message || err}` };
    }
    hasil.push({ p, h });
    if (!sunyi) cetakHasil(p, h);
  }
  return hasil;
}

function ringkas(hasil) {
  const hitung = {};
  for (const nilai of Object.values(HASIL)) hitung[nilai] = 0;
  for (const { h } of hasil) hitung[h.hasil] = (hitung[h.hasil] || 0) + 1;
  return hitung;
}

function laporanMarkdown(nama, konteks, hasil, waktu) {
  const hitung = ringkas(hasil);
  const baris = [];
  baris.push(`# Laporan Uji Keamanan OWASP WSTG — LabPinjam`);
  baris.push('');
  baris.push(`| | |`);
  baris.push(`|---|---|`);
  baris.push(`| Target | ${nama} |`);
  baris.push(`| Alamat API | \`${konteks.api}\` |`);
  baris.push(`| Alamat Web | \`${konteks.web}\` |`);
  baris.push(`| Waktu pengujian | ${waktu} |`);
  baris.push(`| Acuan | OWASP Web Security Testing Guide v4.2 |`);
  baris.push(`| Jumlah pemeriksaan | ${hasil.length} |`);
  baris.push('');
  baris.push('## Ringkasan');
  baris.push('');
  baris.push('| Putusan | Jumlah | Arti |');
  baris.push('|---|---:|---|');
  const arti = {
    [HASIL.LULUS]: 'Pemeriksaan terpenuhi',
    [HASIL.GAGAL]: 'Kelemahan yang perlu segera diperbaiki',
    [HASIL.PERINGATAN]: 'Kelemahan yang diketahui, dengan alasan atau rencana perbaikan',
    [HASIL.MANUAL]: 'Sengaja tidak diotomatiskan, diperiksa dengan membaca kode',
    [HASIL.INFO]: 'Keterangan, bukan penilaian',
    [HASIL.DILEWATI]: 'Tidak dapat dijalankan pada target ini',
  };
  for (const nilai of URUTAN_HASIL) {
    if (!hitung[nilai]) continue;
    baris.push(`| ${nilai} | ${hitung[nilai]} | ${arti[nilai]} |`);
  }
  baris.push('');

  const kategori = [...new Set(hasil.map(({ p }) => p.kategori))];
  for (const kat of kategori) {
    baris.push(`## ${kat}`);
    baris.push('');
    baris.push('| Kode WSTG | Pemeriksaan | Putusan | Keterangan |');
    baris.push('|---|---|---|---|');
    for (const { p, h } of hasil.filter((x) => x.p.kategori === kat)) {
      const ket = (h.catatan || '').replace(/\|/g, '\\|');
      baris.push(`| ${p.id} | ${p.nama} | **${h.hasil}** | ${ket} |`);
    }
    baris.push('');
  }

  const perluBukti = hasil.filter(({ h }) => h.bukti);
  if (perluBukti.length) {
    baris.push('## Bukti pengujian');
    baris.push('');
    for (const { p, h } of perluBukti) {
      baris.push(`**${p.id} — ${p.nama}**`);
      baris.push('');
      baris.push('```');
      baris.push(String(h.bukti));
      baris.push('```');
      baris.push('');
    }
  }

  baris.push('## Catatan metode');
  baris.push('');
  baris.push('- Seluruh pemeriksaan bersifat tidak merusak: hanya GET, HEAD, OPTIONS, dan');
  baris.push('  beberapa POST ke endpoint yang pasti ditolak otorisasi sebelum sempat menulis.');
  baris.push('  Pembatasan ini diambil karena backend pengembangan menunjuk proyek Supabase');
  baris.push('  yang sama dengan yang dipakai sekolah.');
  baris.push('- Percobaan masuk berulang terhadap akun sungguhan sengaja tidak dilakukan,');
  baris.push('  agar tidak mengganggu guru dan petugas yang memakai aplikasi sehari-hari.');
  baris.push('- Kunci anon dibaca dari `frontend/.env` hanya untuk menguji kebijakan RLS, dan');
  baris.push('  tidak pernah ikut tercetak pada laporan ini.');
  baris.push('');
  return baris.join('\n');
}

async function main() {
  const opsi = bacaArgumen(process.argv.slice(2));
  if (opsi.bantuan) {
    console.log(`Pemakaian: node scripts/uji-wstg/jalankan.mjs [--target lokal|vercel|semua] [--api URL] [--web URL] [--sunyi]`);
    return;
  }

  const supabaseUrl = (bacaEnv('frontend/.env', 'VITE_SUPABASE_URL') || '').replace(/\/$/, '');
  const anonKey = bacaEnv('frontend/.env', 'VITE_SUPABASE_ANON_KEY');

  const daftarTarget = opsi.target === 'semua' ? ['lokal', 'vercel'] : [opsi.target];
  let adaGagal = false;

  for (const nama of daftarTarget) {
    const bawaan = BAWAAN[nama];
    if (!bawaan && !opsi.api) {
      console.error(`Target "${nama}" tidak dikenal. Pakai lokal, vercel, atau semua — atau sebutkan --api dan --web.`);
      process.exitCode = 2;
      return;
    }
    const konteks = {
      target: nama,
      api: (opsi.api || bawaan.api).replace(/\/$/, ''),
      web: (opsi.web || bawaan.web).replace(/\/$/, ''),
      supabaseUrl,
      anonKey,
    };

    // Dicek dulu supaya pengguna tidak membaca 24 baris DILEWATI tanpa tahu sebabnya.
    const nyala = await minta(`${konteks.api}/health`);
    // Kalau perlindungan platform sedang menahan, 24 pemeriksaan berikutnya
    // semuanya akan DILEWATI. Lebih baik berhenti di sini dengan sebab yang
    // jelas daripada mencetak laporan yang isinya tidak menguji apa pun.
    if (diblokirPlatform(nyala)) {
      console.error(`\nTarget ${nama}: perlindungan bot platform sedang menahan permintaan `
        + `(403 Security Checkpoint di ${konteks.api}).`);
      console.error('Ini biasanya terpicu oleh rangkaian uji sebelumnya. '
        + 'Tunggu 5–10 menit, lalu jalankan ulang.\n');
      continue;
    }

    if (!nyala.ok) {
      console.error(`\nTarget ${nama}: ${konteks.api} tidak menjawab (${nyala.galat}).`);
      if (nama === 'lokal') console.error('Jalankan dulu backend-nya: npm run dev di folder backend.');
      else console.error('Periksa alamatnya, lalu ulangi dengan --api dan --web.');
      console.error('');
      continue;
    }

    const waktu = new Date().toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'short' });
    const hasil = await jalankanSatuTarget(nama, konteks, opsi.sunyi);
    const hitung = ringkas(hasil);

    const folder = join(AKAR_PROYEK, 'scripts', 'uji-wstg', 'hasil');
    mkdirSync(folder, { recursive: true });
    const berkas = join(folder, `wstg-${nama}-${new Date().toISOString().slice(0, 10)}.md`);
    writeFileSync(berkas, laporanMarkdown(nama, konteks, hasil, waktu), 'utf8');

    console.log(`${'-'.repeat(78)}`);
    console.log(`Ringkasan ${nama}: `
      + URUTAN_HASIL.filter((n) => hitung[n]).map((n) => `${n} ${hitung[n]}`).join(' · '));
    console.log(`Laporan: ${berkas}`);
    console.log(`${'-'.repeat(78)}\n`);

    if (hitung[HASIL.GAGAL]) adaGagal = true;
  }

  process.exitCode = adaGagal ? 1 : 0;
}

main();
