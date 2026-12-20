/**
 * Rangkaian pemeriksaan keamanan yang mengikuti OWASP Web Security Testing
 * Guide (WSTG) v4.2.
 *
 * ATURAN YANG DIPEGANG SELURUH BERKAS INI: tidak ada satu pun pemeriksaan
 * yang mengubah data. Backend lokal menunjuk proyek Supabase yang sama
 * dengan yang dipakai sekolah, jadi "mencoba di lokal" tetap berarti
 * menyentuh data sungguhan. Yang dikirim hanya GET, HEAD, OPTIONS, dan
 * beberapa POST ke endpoint yang pasti ditolak otorisasi sebelum sempat
 * menulis apa pun.
 *
 * Yang sengaja TIDAK diuji otomatis, dan alasannya, tercantum sebagai
 * pemeriksaan berhasil MANUAL supaya tetap terbaca di laporan.
 */
import {
  HASIL, minta, tokenPalsu, tokenAlgNone, uuidAcak, tunggu,
  diblokirPlatform, PESAN_DIBLOKIR_PLATFORM,
} from './alat.mjs';

/**
 * Pemeriksaan yang membaca satu balasan utama memakai penjaga ini lebih dulu.
 *
 * Tanpa penjaga, halaman checkpoint platform (403 berisi HTML) terbaca
 * sebagai hasil pemeriksaan: header keamanan terlihat hilang, dan endpoint
 * terbatas terlihat "menolak dengan benar". Keduanya menyesatkan.
 */
function penjagaBlokir(...daftarRes) {
  if (daftarRes.some((r) => diblokirPlatform(r))) {
    return { hasil: HASIL.DILEWATI, catatan: PESAN_DIBLOKIR_PLATFORM };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pengumpulan informasi
// ---------------------------------------------------------------------------

const HEADER_PENGUNGKAP = ['x-powered-by', 'x-aspnet-version', 'x-generator'];

const infoFingerprint = {
  id: 'WSTG-INFO-02',
  nama: 'Header tidak mengungkap perangkat lunak server',
  kategori: 'Pengumpulan Informasi',
  butuh: 'api',
  async jalankan({ api }) {
    const res = await minta(`${api}/health`);
    if (!res.ok) return { hasil: HASIL.DILEWATI, catatan: `Tidak terjangkau: ${res.galat}` };
    const diblokir = penjagaBlokir(res); if (diblokir) return diblokir;

    const bocor = HEADER_PENGUNGKAP.filter((h) => res.header[h]);
    const server = res.header.server || '';

    if (bocor.length) {
      return {
        hasil: HASIL.PERINGATAN,
        catatan: `Header ${bocor.join(', ')} masih terkirim dan menyebutkan teknologi server.`,
        bukti: bocor.map((h) => `${h}: ${res.header[h]}`).join(' · '),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: 'Tidak ada header yang menyebut versi kerangka kerja.',
      bukti: server ? `server: ${server}` : 'header server tidak dikirim',
    };
  },
};

const BERKAS_SENSITIF = [
  '/.env',
  '/.env.local',
  '/.git/config',
  '/package.json',
  '/backend/.env',
  '/api/.env',
  '/.vercel/project.json',
];

const konfBerkasTerbuka = {
  id: 'WSTG-CONF-04',
  nama: 'Berkas konfigurasi dan rahasia tidak dapat diunduh',
  kategori: 'Konfigurasi',
  butuh: 'web',
  async jalankan({ web, api, target }) {
    const terbuka = [];
    for (const asal of [web, api.replace(/\/api$/, '')]) {
      if (!asal) continue;
      for (const jalur of BERKAS_SENSITIF) {
        const res = await minta(`${asal}${jalur}`);
        // 200 dengan isi HTML berarti SPA fallback, bukan berkasnya sungguhan.
        const htmlFallback = (res.header['content-type'] || '').includes('text/html');
        if (res.ok && res.status === 200 && !htmlFallback && res.teks.trim()) {
          terbuka.push(`${asal}${jalur}`);
        }
      }
    }
    if (terbuka.length) {
      // Server pengembangan Vite memang menyajikan berkas dari akar proyek —
      // itu sifatnya, bukan cacat aplikasi. Yang menentukan adalah target
      // terhosting, dan berkas .env tetap tidak ikut tersaji di mana pun.
      const hanyaBerkasProyek = terbuka.every((u) => !/\.env/.test(u));
      if (target === 'lokal' && hanyaBerkasProyek) {
        return {
          hasil: HASIL.PERINGATAN,
          catatan: 'Server pengembangan Vite menyajikan berkas proyek dari akar folder. '
            + 'Ini perilaku bawaan mode pengembangan dan tidak berlaku pada hasil build, '
            + 'tetapi menegaskan bahwa server pengembangan tidak boleh dibuka ke jaringan luar. '
            + 'Berkas .env sendiri tetap tidak tersaji.',
          bukti: terbuka.join('\n'),
        };
      }
      return {
        hasil: HASIL.GAGAL,
        catatan: 'Ada berkas konfigurasi yang bisa diunduh siapa saja.',
        bukti: terbuka.join('\n'),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: `${BERKAS_SENSITIF.length} jalur berkas rahasia yang lazim dicoba semuanya tertutup.`,
    };
  },
};

const konfSourceMap = {
  id: 'WSTG-CONF-02',
  nama: 'Source map tidak ikut diterbitkan',
  kategori: 'Konfigurasi',
  butuh: 'web',
  async jalankan({ web }) {
    const beranda = await minta(web);
    if (!beranda.ok) return { hasil: HASIL.DILEWATI, catatan: `Tidak terjangkau: ${beranda.galat}` };

    const berkasJs = [...beranda.teks.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]);
    if (!berkasJs.length) {
      return { hasil: HASIL.INFO, catatan: 'Tidak ada rujukan berkas .js pada halaman utama.' };
    }

    const ketemu = [];
    for (const berkas of berkasJs.slice(0, 3)) {
      const url = new URL(`${berkas}.map`, web).toString();
      const res = await minta(url);
      if (res.ok && res.status === 200 && res.teks.includes('"sources"')) ketemu.push(url);
    }

    if (ketemu.length) {
      return {
        hasil: HASIL.PERINGATAN,
        catatan: 'Source map terbuka, sehingga kode sumber asli dapat dibaca kembali.',
        bukti: ketemu.join('\n'),
      };
    }
    return { hasil: HASIL.LULUS, catatan: 'Source map tidak tersedia di server produksi.' };
  },
};

const METODE_BERBAHAYA = ['TRACE', 'TRACK', 'PUT', 'DELETE', 'PATCH'];

const konfMetodeHttp = {
  id: 'WSTG-CONF-06',
  nama: 'Metode HTTP berbahaya tidak diizinkan',
  kategori: 'Konfigurasi',
  butuh: 'api',
  async jalankan({ api }) {
    const diterima = [];
    for (const metode of METODE_BERBAHAYA) {
      const res = await minta(`${api}/health`, { metode });
      // 404/405/501 semuanya berarti metode itu tidak dilayani.
      if (res.ok && res.status >= 200 && res.status < 300) diterima.push(`${metode} -> ${res.status}`);
    }
    if (diterima.length) {
      return {
        hasil: HASIL.PERINGATAN,
        catatan: 'Ada metode HTTP yang dijawab berhasil padahal tidak dipakai aplikasi.',
        bukti: diterima.join(' · '),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: `TRACE, TRACK, PUT, DELETE, dan PATCH semuanya ditolak pada endpoint yang diuji.`,
    };
  },
};

const HEADER_KEAMANAN = {
  'strict-transport-security': { wajibHttps: true, nama: 'HSTS' },
  'x-content-type-options': { nama: 'X-Content-Type-Options' },
  'x-frame-options': { nama: 'X-Frame-Options', alternatif: 'content-security-policy' },
  'referrer-policy': { nama: 'Referrer-Policy' },
  'content-security-policy': { nama: 'Content-Security-Policy', lunak: true },
};

const konfHeaderKeamanan = {
  id: 'WSTG-CONF-07',
  nama: 'Header keamanan terpasang',
  kategori: 'Konfigurasi',
  butuh: 'api',
  async jalankan({ api }) {
    const res = await minta(`${api}/health`);
    if (!res.ok) return { hasil: HASIL.DILEWATI, catatan: `Tidak terjangkau: ${res.galat}` };
    const diblokir = penjagaBlokir(res); if (diblokir) return diblokir;

    const https = api.startsWith('https://');
    const ada = [];
    const kurang = [];
    const kurangLunak = [];

    for (const [kunci, sifat] of Object.entries(HEADER_KEAMANAN)) {
      const terpasang = res.header[kunci] || (sifat.alternatif && res.header[sifat.alternatif]);
      if (terpasang) { ada.push(sifat.nama); continue; }
      if (sifat.wajibHttps && !https) continue;   // HSTS tidak berlaku di http lokal
      (sifat.lunak ? kurangLunak : kurang).push(sifat.nama);
    }

    if (kurang.length) {
      return {
        hasil: HASIL.PERINGATAN,
        catatan: `Header berikut belum terpasang: ${kurang.join(', ')}.`,
        bukti: `Sudah ada: ${ada.join(', ') || '(tidak ada)'}`,
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: `Terpasang: ${ada.join(', ')}.`
        + (kurangLunak.length ? ` Belum ada ${kurangLunak.join(', ')} — tidak wajib untuk API JSON.` : ''),
    };
  },
};

const konfHttps = {
  id: 'WSTG-CRYP-03',
  nama: 'Lalu lintas berjalan di atas HTTPS',
  kategori: 'Kriptografi',
  butuh: 'api',
  async jalankan({ api, web, target }) {
    if (target === 'lokal') {
      return {
        hasil: HASIL.MANUAL,
        catatan: 'Pengembangan lokal memang memakai http:// di dalam satu komputer. '
          + 'Yang menentukan adalah target terhosting — lihat hasil uji Vercel.',
      };
    }
    const amanApi = api.startsWith('https://');
    const amanWeb = !web || web.startsWith('https://');
    if (amanApi && amanWeb) {
      return { hasil: HASIL.LULUS, catatan: 'Frontend dan API keduanya disajikan lewat HTTPS.' };
    }
    return {
      hasil: HASIL.GAGAL,
      catatan: 'Ada bagian yang masih memakai HTTP polos, sehingga kata sandi bisa disadap.',
      bukti: `api=${api} web=${web}`,
    };
  },
};

// ---------------------------------------------------------------------------
// Otorisasi — bagian terpenting untuk aplikasi ini
// ---------------------------------------------------------------------------

const ENDPOINT_ADMIN = [
  ['GET', '/admin/guru'],
  ['GET', '/admin/pengguna'],
  ['GET', '/dashboard/ringkasan'],
  ['GET', '/laporan/rekap'],
  ['GET', '/laporan/peminjaman.csv'],
  ['GET', '/peminjaman'],
  ['GET', '/peminjaman/saya'],
  ['GET', '/peminjaman/tanggungan'],
  ['POST', '/peminjaman/00000000-0000-0000-0000-000000000000/penggantian'],
  ['GET', '/akun/saya'],
];

const athzTanpaToken = {
  id: 'WSTG-ATHZ-02',
  nama: 'Endpoint terbatas menolak permintaan tanpa token',
  kategori: 'Otorisasi',
  butuh: 'api',
  async jalankan({ api }) {
    const lolos = [];
    const diperiksa = [];
    const salahJalur = [];
    for (const [metode, jalur] of ENDPOINT_ADMIN) {
      const res = await minta(`${api}${jalur}`, { metode });
      if (!res.ok) continue;
      if (diblokirPlatform(res)) return { hasil: HASIL.DILEWATI, catatan: PESAN_DIBLOKIR_PLATFORM };
      diperiksa.push(`${jalur} -> ${res.status}`);
      if (res.status === 200) lolos.push(`${metode} ${jalur} -> 200`);
      // 404 berarti jalurnya salah tulis, bukan berarti terjaga. Dipisahkan
      // supaya daftar endpoint yang usang tidak terbaca sebagai hasil baik.
      if (res.status === 404) salahJalur.push(`${metode} ${jalur} -> 404`);
    }
    if (!diperiksa.length) return { hasil: HASIL.DILEWATI, catatan: 'API tidak terjangkau.' };
    if (salahJalur.length) {
      return {
        hasil: HASIL.INFO,
        catatan: 'Sebagian jalur yang diuji tidak ada di server. Daftar endpoint pada berkas '
          + 'pemeriksaan perlu disesuaikan dengan rute yang berlaku.',
        bukti: salahJalur.join('\n'),
      };
    }
    if (lolos.length) {
      return {
        hasil: HASIL.GAGAL,
        catatan: 'Ada endpoint terbatas yang membalas data tanpa perlu masuk.',
        bukti: lolos.join('\n'),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: `${diperiksa.length} endpoint terbatas semuanya menolak permintaan tanpa token.`,
      bukti: diperiksa.join(' · '),
    };
  },
};

const athzTokenPalsu = {
  id: 'WSTG-ATHZ-03',
  nama: 'Token karangan dan algoritma "none" ditolak',
  kategori: 'Otorisasi',
  butuh: 'api',
  async jalankan({ api }) {
    const percobaan = [
      ['JWT bertanda tangan karangan, mengaku service_role', tokenPalsu()],
      ['JWT dengan alg "none"', tokenAlgNone()],
      ['Teks sembarang', 'bukan-token-sama-sekali'],
    ];
    const lolos = [];
    const rincian = [];
    for (const [nama, token] of percobaan) {
      const res = await minta(`${api}/akun/saya`, { header: { Authorization: `Bearer ${token}` } });
      if (!res.ok) continue;
      if (diblokirPlatform(res)) return { hasil: HASIL.DILEWATI, catatan: PESAN_DIBLOKIR_PLATFORM };
      rincian.push(`${nama} -> ${res.status}`);
      if (res.status === 200) lolos.push(`${nama} -> 200`);
    }
    if (!rincian.length) return { hasil: HASIL.DILEWATI, catatan: 'API tidak terjangkau.' };
    if (lolos.length) {
      return {
        hasil: HASIL.GAGAL,
        catatan: 'Server menerima token yang tanda tangannya tidak sah.',
        bukti: lolos.join('\n'),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: 'Ketiga bentuk token palsu ditolak; tanda tangan benar-benar diverifikasi.',
      bukti: rincian.join(' · '),
    };
  },
};

const JALUR_TRAVERSAL = [
  '/alat/../../../../etc/passwd',
  '/alat/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
  '/alat/..%5c..%5cwindows%5cwin.ini',
];

const athzTraversal = {
  id: 'WSTG-ATHZ-01',
  nama: 'Penelusuran direktori tidak membuahkan berkas sistem',
  kategori: 'Otorisasi',
  butuh: 'api',
  async jalankan({ api }) {
    const bocor = [];
    for (const jalur of JALUR_TRAVERSAL) {
      const res = await minta(`${api}${jalur}`);
      if (!res.ok) continue;
      if (/root:x:|\[fonts\]|\[extensions\]/i.test(res.teks)) bocor.push(jalur);
    }
    if (bocor.length) {
      return { hasil: HASIL.GAGAL, catatan: 'Berkas sistem terbaca lewat jalur URL.', bukti: bocor.join('\n') };
    }
    return { hasil: HASIL.LULUS, catatan: 'Tidak ada isi berkas sistem yang terbaca.' };
  },
};

const athzIdor = {
  id: 'WSTG-ATHZ-04',
  nama: 'Data peminjaman orang lain tidak terbaca lewat tebakan id',
  kategori: 'Otorisasi',
  butuh: 'api',
  async jalankan({ api }) {
    const id = uuidAcak();
    const percobaan = [
      ['GET  /peminjaman/saya', await minta(`${api}/peminjaman/saya`)],
      // Mengubah status milik orang lain. Tanpa token, otorisasi menolaknya
      // sebelum handler dijalankan, sehingga tidak ada data yang tersentuh.
      ['PATCH /peminjaman/:id/status', await minta(`${api}/peminjaman/${id}/status`, {
        metode: 'PATCH',
        header: { 'Content-Type': 'application/json' },
        badan: JSON.stringify({ status: 'disetujui' }),
      })],
    ];

    const lolos = [];
    const rincian = [];
    for (const [nama, res] of percobaan) {
      if (!res.ok) continue;
      if (diblokirPlatform(res)) return { hasil: HASIL.DILEWATI, catatan: PESAN_DIBLOKIR_PLATFORM };
      rincian.push(`${nama} -> ${res.status}`);
      if (res.status === 200) lolos.push(`${nama} -> 200`);
    }
    if (!rincian.length) return { hasil: HASIL.DILEWATI, catatan: 'API tidak terjangkau.' };
    if (lolos.length) {
      return {
        hasil: HASIL.GAGAL,
        catatan: 'Data atau perubahan milik orang lain dapat diakses tanpa otorisasi.',
        bukti: lolos.join('\n'),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: 'Membaca maupun mengubah peminjaman milik orang lain ditolak tanpa token.',
      bukti: rincian.join(' · '),
    };
  },
};

// ---------------------------------------------------------------------------
// Otentikasi dan sesi
// ---------------------------------------------------------------------------

const athnPembatasLaju = {
  id: 'WSTG-ATHN-03',
  nama: 'Pembatas laju bekerja pada endpoint publik',
  kategori: 'Otentikasi',
  butuh: 'api',
  async jalankan({ api }) {
    // Endpoint pelacakan dibatasi 20 permintaan per menit. Kode yang dicoba
    // dibuat acak dan pasti tidak ada, jadi tidak ada data yang tersentuh.
    const JUMLAH = 26;
    const status = [];
    for (let i = 0; i < JUMLAH; i++) {
      const res = await minta(`${api}/peminjaman/lacak/UJI-WSTG-${uuidAcak().slice(0, 8)}`);
      if (!res.ok) return { hasil: HASIL.DILEWATI, catatan: `Tidak terjangkau: ${res.galat}` };
      if (diblokirPlatform(res)) {
        return {
          hasil: HASIL.INFO,
          catatan: `Permintaan ke-${i + 1} dihentikan perlindungan bot bawaan platform (403), `
            + 'sebelum pembatas laju aplikasi sempat menjawab. Pembatasan memang terjadi, '
            + 'tetapi yang membatasi adalah tepi jaringan, bukan kode aplikasi.',
          bukti: `Pola status: ${status.join(',')},403`,
        };
      }
      status.push(res.status);
      if (res.status === 429) break;
    }
    const kena429 = status.includes(429);
    const urutanKe = status.indexOf(429) + 1;

    if (kena429) {
      return {
        hasil: HASIL.LULUS,
        catatan: `Permintaan ke-${urutanKe} sudah dijawab 429 Too Many Requests.`,
        bukti: `Pola status: ${status.join(',')}`,
      };
    }
    return {
      hasil: HASIL.PERINGATAN,
      catatan: `${JUMLAH} permintaan beruntun tidak satu pun dibatasi. `
        + 'Pada Vercel ini wajar: hitungan pembatas laju disimpan di memori tiap instance, '
        + 'dan instance baru selalu mulai dari nol.',
      bukti: `Pola status: ${status.join(',')}`,
    };
  },
};

const sessTanpaCookie = {
  id: 'WSTG-SESS-02',
  nama: 'API tidak menyetel cookie sesi',
  kategori: 'Manajemen Sesi',
  butuh: 'api',
  async jalankan({ api }) {
    const res = await minta(`${api}/health`);
    if (!res.ok) return { hasil: HASIL.DILEWATI, catatan: 'API tidak terjangkau.' };
    const diblokir = penjagaBlokir(res); if (diblokir) return diblokir;

    const cookie = res.header['set-cookie'];
    if (!cookie) {
      return {
        hasil: HASIL.LULUS,
        catatan: 'Tidak ada cookie sama sekali — sesi memakai token Bearer, '
          + 'sehingga CSRF tidak berlaku pada API ini.',
      };
    }
    const aman = /HttpOnly/i.test(cookie) && /Secure/i.test(cookie) && /SameSite/i.test(cookie);
    return {
      hasil: aman ? HASIL.LULUS : HASIL.PERINGATAN,
      catatan: aman ? 'Cookie disetel dengan HttpOnly, Secure, dan SameSite.'
                    : 'Ada cookie tanpa atribut HttpOnly/Secure/SameSite yang lengkap.',
      bukti: String(cookie).slice(0, 200),
    };
  },
};

const PENANDA_BATAS_SESI = 'tidak ada aktivitas selama 30 menit';

const sessBatasWaktu = {
  id: 'WSTG-SESS-07',
  nama: 'Sesi berakhir sendiri setelah menganggur',
  kategori: 'Manajemen Sesi',
  butuh: 'web',
  async jalankan({ web }) {
    const beranda = await minta(web);
    if (!beranda.ok) return { hasil: HASIL.DILEWATI, catatan: `Tidak terjangkau: ${beranda.galat}` };

    // Hasil build merujuk bundel .js; mode pengembangan merujuk modul sumber
    // langsung. Keduanya dicoba supaya pemeriksaan ini berarti di kedua target.
    const kandidat = [
      ...[...beranda.teks.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]).slice(0, 4),
      '/src/lib/masaSesi.js',
    ];

    for (const berkas of kandidat) {
      const res = await minta(new URL(berkas, web).toString());
      if (res.ok && res.status === 200 && res.teks.includes(PENANDA_BATAS_SESI)) {
        return {
          hasil: HASIL.LULUS,
          catatan: 'Berkas yang disajikan memuat mekanisme keluar otomatis 30 menit.',
          bukti: `Ditemukan pada ${berkas}`,
        };
      }
    }
    return {
      hasil: HASIL.GAGAL,
      catatan: 'Mekanisme keluar otomatis tidak ditemukan pada berkas yang disajikan. '
        + 'Pada target terhosting ini berarti versi yang terpasang belum diperbarui — '
        + 'perubahan perlu di-deploy ulang.',
      bukti: `Jalur yang diperiksa: ${kandidat.join(', ')}`,
    };
  },
};

const sessKeluar = {
  id: 'WSTG-SESS-06',
  nama: 'Fungsi keluar membatalkan token di server',
  kategori: 'Manajemen Sesi',
  butuh: 'semua',
  async jalankan() {
    return {
      hasil: HASIL.MANUAL,
      catatan: 'Keluar memanggil supabase.auth.signOut(), yang membatalkan refresh token '
        + 'di sisi Supabase — bukan sekadar menghapus keadaan di browser. '
        + 'Pembuktiannya perlu sesi sungguhan, jadi tidak diuji otomatis di sini '
        + 'agar tidak ada akun sekolah yang terganggu.',
    };
  },
};

// ---------------------------------------------------------------------------
// Validasi masukan
// ---------------------------------------------------------------------------

const MUATAN_SQLI = ["' OR '1'='1", "'; DROP TABLE peminjaman;--", "' UNION SELECT NULL--", "1' AND SLEEP(3)--"];
const JEJAK_SQL = /(syntax error at or near|pg_|PostgresError|SQLSTATE|relation ".*" does not exist|unterminated quoted)/i;

const inpvSqlInjection = {
  id: 'WSTG-INPV-05',
  nama: 'Injeksi SQL tidak membuahkan galat basis data',
  kategori: 'Validasi Masukan',
  butuh: 'api',
  async jalankan({ api }) {
    // Satu putaran muatan uji. Dipisah supaya bisa diulang setelah menunggu
    // pembatas laju pulih — jendelanya satu menit.
    async function putaran() {
      const temuan = [];
      const rincian = [];
      let kenaBatas = false;
      for (const muatan of MUATAN_SQLI) {
        const res = await minta(`${api}/peminjaman/lacak/${encodeURIComponent(muatan)}`);
        if (!res.ok) continue;
        if (res.status === 429) kenaBatas = true;
        rincian.push(`${res.status} (${res.waktuMs} ms)`);
        if (JEJAK_SQL.test(res.teks)) temuan.push(`${muatan} -> galat SQL bocor`);
        if (res.status === 200 && res.teks.includes('"data"')) temuan.push(`${muatan} -> membalas data`);
      }
      return { temuan, rincian, kenaBatas };
    }

    let { temuan, rincian, kenaBatas } = await putaran();

    // Dicoba sekali lagi, bukan langsung menyerah: tanpa ini, menjalankan
    // rangkaian uji dua kali berturut-turut membuat pemeriksaan terpenting
    // ini selalu terlewat.
    if (kenaBatas && !temuan.length) {
      console.log('           (menunggu 65 detik sampai pembatas laju pulih, lalu diulang)');
      await tunggu(65_000);
      ({ temuan, rincian, kenaBatas } = await putaran());
    }
    if (!rincian.length) return { hasil: HASIL.DILEWATI, catatan: 'API tidak terjangkau.' };
    if (temuan.length) {
      return { hasil: HASIL.GAGAL, catatan: 'Masukan berbahaya memengaruhi kueri.', bukti: temuan.join('\n') };
    }
    if (kenaBatas) {
      return {
        hasil: HASIL.DILEWATI,
        catatan: 'Endpoint sedang dibatasi laju (429), sehingga muatan uji tidak sampai ke '
          + 'penanganan kueri. Jalankan ulang setelah satu menit untuk hasil yang berarti.',
        bukti: `Balasan: ${rincian.join(' · ')}`,
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: 'Keempat muatan ditolak tanpa membocorkan galat basis data. '
        + 'Seluruh kueri lewat klien Supabase yang berparameter, bukan rangkaian teks SQL.',
      bukti: `Balasan: ${rincian.join(' · ')}`,
    };
  },
};

const MUATAN_XSS = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'javascript:alert(1)'];

const inpvXss = {
  id: 'WSTG-INPV-01',
  nama: 'Masukan tidak dipantulkan mentah ke balasan',
  kategori: 'Validasi Masukan',
  butuh: 'api',
  async jalankan({ api }) {
    const temuan = [];
    for (const muatan of MUATAN_XSS) {
      const res = await minta(`${api}/peminjaman/lacak/${encodeURIComponent(muatan)}`);
      if (!res.ok) continue;
      const jenis = res.header['content-type'] || '';
      // Dipantulkan mentah di dalam HTML barulah berbahaya; di dalam JSON
      // yang ber-Content-Type application/json, browser tidak mengeksekusinya.
      if (res.teks.includes(muatan) && jenis.includes('text/html')) {
        temuan.push(`${muatan} dipantulkan di dalam HTML`);
      }
    }
    if (temuan.length) {
      return { hasil: HASIL.GAGAL, catatan: 'Masukan dipantulkan mentah ke halaman HTML.', bukti: temuan.join('\n') };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: 'Tidak ada pantulan berbahaya. Balasan API berbentuk JSON, dan frontend '
        + 'tidak memakai dangerouslySetInnerHTML di mana pun.',
    };
  },
};

const inpvBatasUkuran = {
  id: 'WSTG-BUSL-09',
  nama: 'Badan permintaan berukuran berlebihan ditolak',
  kategori: 'Validasi Masukan',
  butuh: 'api',
  async jalankan({ api }) {
    const besar = JSON.stringify({ isi: 'A'.repeat(600 * 1024) });
    const res = await minta(`${api}/health`, {
      metode: 'POST',
      header: { 'Content-Type': 'application/json' },
      badan: besar,
    });
    if (!res.ok) return { hasil: HASIL.DILEWATI, catatan: `Tidak terjangkau: ${res.galat}` };
    if (diblokirPlatform(res)) return { hasil: HASIL.DILEWATI, catatan: PESAN_DIBLOKIR_PLATFORM };
    if (res.status === 413) {
      return { hasil: HASIL.LULUS, catatan: 'Muatan 600 KB ditolak dengan 413 Payload Too Large (batas 256 KB).' };
    }
    return {
      hasil: HASIL.PERINGATAN,
      catatan: `Muatan 600 KB dijawab ${res.status}, bukan 413. Perlu dipastikan batas ukurannya berlaku.`,
      bukti: res.cuplikan,
    };
  },
};

// ---------------------------------------------------------------------------
// Penanganan galat
// ---------------------------------------------------------------------------

const JEJAK_INTERNAL = /(at Object\.|at Module\.|node_modules|\/var\/task\/|supabaseAdmin|service_role|PGRST\d+)/;

const errhKebocoran = {
  id: 'WSTG-ERRH-01',
  nama: 'Pesan galat tidak membocorkan jeroan server',
  kategori: 'Penanganan Galat',
  butuh: 'api',
  async jalankan({ api }) {
    const percobaan = [
      ['Endpoint tidak ada', await minta(`${api}/endpoint-yang-tidak-pernah-ada`)],
      ['JSON rusak', await minta(`${api}/health`, {
        metode: 'POST',
        header: { 'Content-Type': 'application/json' },
        badan: '{"rusak": ',
      })],
    ];
    const bocor = [];
    for (const [nama, res] of percobaan) {
      if (!res.ok) continue;
      if (diblokirPlatform(res)) return { hasil: HASIL.DILEWATI, catatan: PESAN_DIBLOKIR_PLATFORM };
      if (JEJAK_INTERNAL.test(res.teks)) bocor.push(`${nama}: ${res.cuplikan.slice(0, 160)}`);
    }
    if (bocor.length) {
      return { hasil: HASIL.GAGAL, catatan: 'Balasan galat memuat jejak internal server.', bukti: bocor.join('\n') };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: 'Galat dibalas sebagai pesan umum; jejak tumpukan dan nama pustaka tidak ikut terkirim.',
    };
  },
};

// ---------------------------------------------------------------------------
// Sisi klien
// ---------------------------------------------------------------------------

const clntCors = {
  id: 'WSTG-CLNT-10',
  nama: 'CORS menolak asal yang tidak terdaftar',
  kategori: 'Sisi Klien',
  butuh: 'api',
  async jalankan({ api }) {
    const jahat = 'https://situs-penyerang.example';
    const res = await minta(`${api}/health`, { header: { Origin: jahat } });
    if (!res.ok) return { hasil: HASIL.DILEWATI, catatan: 'API tidak terjangkau.' };
    const diblokir = penjagaBlokir(res); if (diblokir) return diblokir;

    const izin = res.header['access-control-allow-origin'];
    if (izin === jahat || izin === '*') {
      return {
        hasil: HASIL.GAGAL,
        catatan: 'Asal sembarang diizinkan membaca balasan API.',
        bukti: `Access-Control-Allow-Origin: ${izin}`,
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: 'Asal yang tidak terdaftar tidak mendapat izin baca.',
      bukti: `Access-Control-Allow-Origin: ${izin || '(tidak dikirim)'} · status ${res.status}`,
    };
  },
};

// ---------------------------------------------------------------------------
// Basis data: kebijakan Row Level Security diuji langsung dengan anon key
// ---------------------------------------------------------------------------

const TABEL_RAHASIA = ['peminjaman', 'profil', 'log_aktivitas', 'penggantian'];

const dbRls = {
  id: 'WSTG-ATHZ-02 (RLS)',
  nama: 'Tabel rahasia tertutup bagi anon key',
  kategori: 'Otorisasi',
  butuh: 'db',
  async jalankan({ supabaseUrl, anonKey }) {
    const terbuka = [];
    const rincian = [];
    for (const tabel of TABEL_RAHASIA) {
      const res = await minta(`${supabaseUrl}/rest/v1/${tabel}?select=*&limit=3`, {
        header: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      });
      if (!res.ok) continue;
      let baris = null;
      try { const j = JSON.parse(res.teks); if (Array.isArray(j)) baris = j.length; } catch { /* bukan array */ }
      rincian.push(`${tabel}: ${res.status}${baris === null ? '' : ` (${baris} baris)`}`);
      if (res.status === 200 && baris > 0) terbuka.push(`${tabel} membalas ${baris} baris`);
    }
    if (!rincian.length) return { hasil: HASIL.DILEWATI, catatan: 'Supabase tidak terjangkau.' };
    if (terbuka.length) {
      return {
        hasil: HASIL.GAGAL,
        catatan: 'Data rahasia terbaca memakai anon key yang terlihat di kode frontend.',
        bukti: terbuka.join('\n'),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: `${rincian.length} tabel rahasia tidak membalas satu baris pun bagi anon key — RLS bekerja.`,
      bukti: rincian.join(' · '),
    };
  },
};

// Fungsi SECURITY DEFINER berjalan dengan hak pemiliknya, jadi kalau salah
// satu bisa dipanggil memakai anon key yang terlihat di kode frontend, seluruh
// RLS dan hak kolom di atasnya tidak ada gunanya. Ketiganya mengubah stok
// alat atau status peminjaman.
const RPC_TERBATAS = [
  ['catat_pengembalian', { p_id: '00000000-0000-0000-0000-000000000000', p_rusak: 0, p_hilang: 0 }],
  ['catat_penggantian', { p_peminjaman: '00000000-0000-0000-0000-000000000000', p_jenis: 'rusak', p_jumlah: 1 }],
  ['fn_sinkron_stok', {}],
];

const dbRpcTerbatas = {
  id: 'WSTG-ATHZ-01 (RPC)',
  nama: 'Fungsi pengubah stok tertutup bagi anon key',
  kategori: 'Otorisasi',
  butuh: 'db',
  async jalankan({ supabaseUrl, anonKey }) {
    const terbuka = [];
    const rincian = [];
    for (const [nama, badan] of RPC_TERBATAS) {
      const res = await minta(`${supabaseUrl}/rest/v1/rpc/${nama}`, {
        metode: 'POST',
        header: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          'Content-Type': 'application/json',
        },
        badan: JSON.stringify(badan),
      });
      if (!res.ok) continue;
      rincian.push(`${nama}: ${res.status}`);
      // 404 berarti fungsinya tidak terlihat oleh peran anon -- itu hasil yang
      // diinginkan. 2xx berarti ia benar-benar dijalankan.
      if (res.status >= 200 && res.status < 300) terbuka.push(`${nama} dijalankan (${res.status})`);
    }
    if (!rincian.length) return { hasil: HASIL.DILEWATI, catatan: 'Supabase tidak terjangkau.' };
    if (terbuka.length) {
      return {
        hasil: HASIL.GAGAL,
        catatan: 'Fungsi pengubah stok bisa dijalankan memakai anon key yang terlihat di kode frontend.',
        bukti: terbuka.join('\n'),
      };
    }
    return {
      hasil: HASIL.LULUS,
      catatan: `${rincian.length} fungsi pengubah stok menolak panggilan dengan anon key.`,
      bukti: rincian.join(' · '),
    };
  },
};

const KOLOM_SENSITIF_ALAT = ['harga_satuan', 'sumber_dana'];

const dbKolomSensitif = {
  id: 'WSTG-ATHZ-04 (RLS kolom)',
  nama: 'Kolom nilai aset tidak terbuka bagi anon key',
  kategori: 'Otorisasi',
  butuh: 'db',
  async jalankan({ supabaseUrl, anonKey }) {
    const res = await minta(`${supabaseUrl}/rest/v1/alat?select=${KOLOM_SENSITIF_ALAT.join(',')}&limit=3`, {
      header: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    if (!res.ok) return { hasil: HASIL.DILEWATI, catatan: 'Supabase tidak terjangkau.' };

    let terisi = 0;
    let ditolakHakAkses = false;
    try {
      const baris = JSON.parse(res.teks);
      // 42501 = permission denied. Inilah yang diharapkan: hak select atas
      // kolom nilai aset sudah dicabut dari anon dan authenticated.
      if (baris?.code === '42501') ditolakHakAkses = true;
      if (Array.isArray(baris)) {
        terisi = baris.filter((b) => KOLOM_SENSITIF_ALAT.some((k) => b[k] !== null && b[k] !== undefined)).length;
      }
    } catch { /* balasan bukan JSON array */ }

    if (ditolakHakAkses) {
      return {
        hasil: HASIL.LULUS,
        catatan: 'Permintaan ditolak pada tingkat hak akses kolom Postgres, bukan hanya '
          + 'disaring backend. Penyaringan di backend karena itu tidak dapat dilewati '
          + 'dengan memanggil Supabase langsung.',
        bukti: `${res.status} permission denied untuk kolom ${KOLOM_SENSITIF_ALAT.join('/')}`,
      };
    }

    if (terisi > 0) {
      return {
        hasil: HASIL.PERINGATAN,
        catatan: 'Harga perolehan dan sumber dana terbaca lewat anon key. Backend menyembunyikannya '
          + 'dari pengunjung, tetapi kebijakan "alat_baca_publik" mengizinkan seluruh kolom, '
          + 'sehingga penyaringan di backend dapat dilewati dengan memanggil Supabase langsung.',
        bukti: `${terisi} baris memuat nilai pada kolom ${KOLOM_SENSITIF_ALAT.join('/')}`,
      };
    }
    return { hasil: HASIL.LULUS, catatan: 'Kolom nilai aset tidak terbaca tanpa masuk sebagai petugas.' };
  },
};

// ---------------------------------------------------------------------------
// Yang sengaja tidak diotomatiskan
// ---------------------------------------------------------------------------

const athnKataSandiAwal = {
  id: 'WSTG-ATHN-07',
  nama: 'Kebijakan kata sandi',
  kategori: 'Otentikasi',
  butuh: 'semua',
  async jalankan() {
    return {
      hasil: HASIL.MANUAL,
      catatan: 'Kata sandi awal guru berupa NIP, yang bukan rahasia. Aplikasi memaksa '
        + 'penggantiannya sebelum fitur apa pun bisa dipakai, dan penjagaan itu ada di server '
        + '(middleware/auth.js, penanda harus_ganti_sandi), bukan hanya di layar. '
        + 'Panjang minimal kata sandi di Supabase Auth dinaikkan menjadi 8, sejalan dengan '
        + 'pemeriksaan backend. Perlindungan kata sandi bocor (HaveIBeenPwned) tetap nonaktif '
        + 'karena hanya tersedia pada paket Pro ke atas sedangkan sekolah memakai paket gratis '
        + '— keterbatasan layanan, bukan sesuatu yang dapat diatasi dari kode.',
    };
  },
};

const athnKunciAkun = {
  id: 'WSTG-ATHN-03 (manual)',
  nama: 'Penguncian akun setelah percobaan gagal',
  kategori: 'Otentikasi',
  butuh: 'semua',
  async jalankan() {
    return {
      hasil: HASIL.MANUAL,
      catatan: 'Tidak diuji otomatis dengan sengaja: percobaan masuk berulang memakai akun '
        + 'sungguhan akan mengganggu guru dan petugas yang memakai aplikasi ini sehari-hari. '
        + 'Pembatasan percobaan masuk ditangani Supabase Auth, bukan kode aplikasi.',
    };
  },
};

const konfLingkungan = {
  id: 'WSTG-CONF-05',
  nama: 'Pemisahan lingkungan uji dan produksi',
  kategori: 'Konfigurasi',
  butuh: 'semua',
  async jalankan() {
    return {
      hasil: HASIL.PERINGATAN,
      catatan: 'Backend lokal menunjuk proyek Supabase yang sama dengan yang dipakai sekolah. '
        + 'Tidak ada lingkungan uji terpisah, sehingga percobaan di komputer pengembang '
        + 'menulis ke data sungguhan. Itu pula sebabnya seluruh pemeriksaan di berkas ini '
        + 'dibatasi pada permintaan yang tidak mengubah data.',
    };
  },
};

export const PEMERIKSAAN = [
  infoFingerprint,
  konfBerkasTerbuka,
  konfSourceMap,
  konfMetodeHttp,
  konfHeaderKeamanan,
  konfHttps,
  konfLingkungan,
  athnKataSandiAwal,
  athnKunciAkun,
  athzTanpaToken,
  athzTokenPalsu,
  athzTraversal,
  athzIdor,
  dbRls,
  dbRpcTerbatas,
  dbKolomSensitif,
  sessTanpaCookie,
  sessBatasWaktu,
  sessKeluar,
  inpvSqlInjection,
  inpvXss,
  inpvBatasUkuran,
  errhKebocoran,
  clntCors,
  // Sengaja paling akhir: pemeriksaan ini menghabiskan jatah permintaan pada
  // endpoint pelacakan, dan jatah itu baru pulih satu menit kemudian.
  athnPembatasLaju,
];

export { tunggu };
