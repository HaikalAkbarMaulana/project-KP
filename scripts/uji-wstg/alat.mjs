/**
 * Perkakas bersama untuk rangkaian uji OWASP WSTG.
 *
 * Seluruh isi berkas ini sengaja tanpa dependensi luar: fetch sudah ada di
 * Node 18+, dan satu-satunya yang dibaca dari luar adalah berkas .env milik
 * proyek sendiri. Dengan begitu pengujian bisa dijalankan di komputer mana
 * pun yang sudah bisa menjalankan aplikasinya.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DI_SINI = dirname(fileURLToPath(import.meta.url));
export const AKAR_PROYEK = join(DI_SINI, '..', '..');

/** Putusan satu pemeriksaan. */
export const HASIL = {
  LULUS: 'LULUS',
  PERINGATAN: 'PERINGATAN',
  GAGAL: 'GAGAL',
  INFO: 'INFO',
  MANUAL: 'MANUAL',
  DILEWATI: 'DILEWATI',
};

/** Bobot keparahan, dipakai untuk mengurutkan ringkasan. */
export const URUTAN_HASIL = [
  HASIL.GAGAL,
  HASIL.PERINGATAN,
  HASIL.MANUAL,
  HASIL.INFO,
  HASIL.LULUS,
  HASIL.DILEWATI,
];

const BATAS_WAKTU_MS = 15_000;

/**
 * Permintaan HTTP yang tidak pernah melempar.
 *
 * Kegagalan jaringan dikembalikan sebagai objek biasa supaya satu target
 * yang mati tidak menghentikan seluruh rangkaian uji.
 */
export async function minta(url, { metode = 'GET', header = {}, badan, ikutiAlihan = true } = {}) {
  const mulai = Date.now();
  const pembatal = AbortSignal.timeout(BATAS_WAKTU_MS);

  try {
    const res = await fetch(url, {
      method: metode,
      headers: header,
      body: badan,
      redirect: ikutiAlihan ? 'follow' : 'manual',
      signal: pembatal,
    });

    // Badan dibaca sebagian saja. Beberapa endpoint membalas berkas Excel
    // atau bundel JavaScript yang besar, dan untuk pemeriksaan keamanan
    // potongan awalnya sudah cukup.
    const teksPenuh = await res.text();

    return {
      ok: true,
      status: res.status,
      header: Object.fromEntries(res.headers.entries()),
      teks: teksPenuh,
      cuplikan: teksPenuh.slice(0, 400),
      waktuMs: Date.now() - mulai,
      url: res.url || url,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      header: {},
      teks: '',
      cuplikan: '',
      waktuMs: Date.now() - mulai,
      galat: err?.message || String(err),
      url,
    };
  }
}

/** Nilai satu variabel dari berkas .env, tanpa menulisnya ke mana pun. */
export function bacaEnv(jalurRelatif, nama) {
  try {
    const isi = readFileSync(join(AKAR_PROYEK, jalurRelatif), 'utf8');
    for (const baris of isi.split(/\r?\n/)) {
      const cocok = baris.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/i);
      if (cocok && cocok[1] === nama) return cocok[2].trim().replace(/^["']|["']$/g, '');
    }
  } catch {
    /* berkasnya memang boleh tidak ada */
  }
  return null;
}

/** Menyamarkan rahasia supaya tidak ikut tercetak di laporan. */
export function samarkan(nilai) {
  if (!nilai) return '(kosong)';
  return `${nilai.slice(0, 6)}…${nilai.slice(-4)} (${nilai.length} karakter)`;
}

/**
 * Token JWT yang bentuknya benar tetapi tanda tangannya karangan.
 *
 * Dipakai menguji apakah server benar-benar memverifikasi tanda tangan,
 * bukan sekadar memeriksa ada-tidaknya header Authorization.
 */
export function tokenPalsu() {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const kepala = b64({ alg: 'HS256', typ: 'JWT' });
  const isi = b64({
    sub: '00000000-0000-4000-8000-000000000000',
    role: 'service_role',          // sengaja: mengaku peran tertinggi
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  return `${kepala}.${isi}.tanda-tangan-karangan`;
}

/** Token dengan algoritma "none" — serangan klasik terhadap pustaka JWT lama. */
export function tokenAlgNone() {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'admin', role: 'service_role' })}.`;
}

export function uuidAcak() {
  return crypto.randomUUID();
}

/** Jeda, dipakai agar pengujian pembatas laju tidak mengganggu uji berikutnya. */
export function tunggu(ms) {
  return new Promise((selesai) => setTimeout(selesai, ms));
}

/**
 * Apakah balasan ini berasal dari perlindungan platform, bukan dari aplikasi.
 *
 * Vercel memasang "Security Checkpoint" sendiri di tepi jaringan, dan
 * Cloudflare punya halaman serupa. Keduanya menjawab 403 dengan halaman HTML.
 * Tanpa pengenal ini, balasan tersebut terbaca seolah-olah aplikasinya yang
 * menolak — padahal permintaannya bahkan tidak pernah sampai ke kode.
 *
 * Perlindungan ini muncul setelah beberapa permintaan beruntun, jadi wajar
 * terpicu oleh rangkaian uji keamanan itu sendiri.
 */
export function diblokirPlatform(res) {
  if (!res?.ok || res.status !== 403) return false;
  return /Vercel Security Checkpoint|Attention Required|cf-browser-verification|Just a moment/i.test(res.teks);
}

export const PESAN_DIBLOKIR_PLATFORM =
  'Permintaan dihentikan perlindungan bot bawaan platform (403 Security Checkpoint) sebelum '
  + 'sampai ke aplikasi, sehingga pemeriksaan ini tidak menguji apa pun. Tunggu beberapa menit '
  + 'lalu jalankan ulang. Terpicunya perlindungan ini sendiri menunjukkan ada lapisan '
  + 'pertahanan di tepi jaringan, di luar kode aplikasi.';
