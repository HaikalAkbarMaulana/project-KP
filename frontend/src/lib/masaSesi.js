/**
 * Batas masa sesi: pengguna dikeluarkan sendiri setelah 30 menit menganggur.
 *
 * Latar belakangnya: Supabase memperbarui token secara otomatis, sehingga
 * tanpa penjagaan ini sebuah sesi tidak pernah berakhir — akun tetap
 * tersangkut di perangkat berhari-hari sampai ada yang menekan Keluar.
 * Untuk komputer laboratorium dan ruang guru yang dipakai bergantian, itu
 * berarti orang berikutnya yang memakai komputer langsung masuk sebagai
 * petugas lab.
 *
 * Supabase sendiri menyediakan Session Timebox dan Inactivity Timeout di
 * dashboard, tetapi keduanya hanya ada pada paket berbayar. Proyek ini
 * memakai paket gratis, jadi batasnya dibuat di sisi aplikasi.
 *
 * Penanda waktu disimpan di localStorage, bukan di memori, supaya:
 *   1. beberapa tab berbagi satu hitungan yang sama, dan
 *   2. menutup browser lalu membukanya lagi besok tetap terhitung
 *      menganggur — ini justru keadaan yang paling sering terjadi.
 */

export const MASA_MENGANGGUR_MS = 30 * 60 * 1000;

/** Seberapa sering keadaan menganggur diperiksa. */
export const JEDA_PERIKSA_MS = 30 * 1000;

export const PESAN_SESI_HABIS =
  'Anda keluar otomatis karena tidak ada aktivitas selama 30 menit. Silakan masuk lagi.';

const KUNCI = 'labpinjam:terakhir-aktif';

/**
 * Peristiwa yang dihitung sebagai tanda pengguna masih di depan layar.
 *
 * 'scroll' dan 'touchstart' dipasang karena sebagian petugas memakai
 * ponsel, dan di sana bisa saja tidak ada satu pun klik tetikus selama
 * pemakaian.
 */
export const PERISTIWA_AKTIVITAS = [
  'mousedown',
  'keydown',
  'touchstart',
  'scroll',
  'wheel',
];

// localStorage bisa tidak tersedia (mode penyamaran, penyimpanan penuh).
// Dalam keadaan itu hitungannya mundur ke memori: batasnya tetap berlaku
// selama tab terbuka, hanya tidak lagi dibagi antartab.
let cadanganMemori = 0;

export function catatAktivitas(waktu = Date.now()) {
  cadanganMemori = waktu;
  try {
    localStorage.setItem(KUNCI, String(waktu));
  } catch {
    /* diabaikan: cadanganMemori sudah menampung nilainya */
  }
}

export function bacaTerakhirAktif() {
  try {
    const nilai = Number(localStorage.getItem(KUNCI));
    if (Number.isFinite(nilai) && nilai > 0) return nilai;
  } catch {
    /* jatuh ke cadangan di bawah */
  }
  return cadanganMemori;
}

export function lupakanAktivitas() {
  cadanganMemori = 0;
  try {
    localStorage.removeItem(KUNCI);
  } catch {
    /* diabaikan */
  }
}

/**
 * Apakah batas menganggur sudah terlampaui.
 *
 * Tanpa penanda sama sekali dianggap BELUM lewat. Itu keadaan sesi yang
 * baru dimulai, atau penyimpanan yang terhapus — mengeluarkan pengguna
 * dalam keadaan itu hanya akan terasa seperti kerusakan.
 */
export function sudahLewatBatas(sekarang = Date.now()) {
  const terakhir = bacaTerakhirAktif();
  if (!terakhir) return false;

  // Jam perangkat yang mundur (atau penanda dari masa depan) jangan
  // sampai membuat sesi berakhir seketika.
  if (terakhir > sekarang) return false;

  return sekarang - terakhir > MASA_MENGANGGUR_MS;
}
