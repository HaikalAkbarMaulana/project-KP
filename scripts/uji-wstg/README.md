# Uji Keamanan OWASP WSTG — LabPinjam

Rangkaian pengujian keamanan yang mengikuti **OWASP Web Security Testing Guide
(WSTG) v4.2**, dapat dijalankan terhadap aplikasi yang berjalan di komputer
sendiri maupun yang sudah terhosting di Vercel.

## Menjalankan

```bash
# Aplikasi di komputer sendiri (backend :4000, frontend :5173 harus hidup)
node scripts/uji-wstg/jalankan.mjs --target lokal

# Aplikasi yang sudah terhosting
node scripts/uji-wstg/jalankan.mjs --target vercel

# Keduanya, berurutan
node scripts/uji-wstg/jalankan.mjs --target semua
```

Bila alamatnya berbeda dari bawaan:

```bash
node scripts/uji-wstg/jalankan.mjs --api https://contoh.vercel.app/api --web https://contoh.vercel.app
```

Laporan Markdown otomatis tersimpan di `scripts/uji-wstg/hasil/`.

Kode keluar: `0` bila tidak ada putusan GAGAL, `1` bila ada — sehingga bisa
dipasang pada alur integrasi berkelanjutan bila suatu saat diperlukan.

## Arti putusan

| Putusan | Arti |
|---|---|
| `LULUS` | Pemeriksaan terpenuhi |
| `GAGAL` | Kelemahan yang perlu segera diperbaiki |
| `PERINGATAN` | Kelemahan yang sudah diketahui, dengan alasan atau rencana perbaikan |
| `MANUAL` | Sengaja tidak diotomatiskan; diperiksa dengan membaca kode, alasannya tertulis |
| `INFO` | Keterangan keadaan, bukan penilaian |
| `DILEWATI` | Tidak dapat dijalankan pada target ini |

## Cakupan

| Kode WSTG | Yang diperiksa |
|---|---|
| WSTG-INFO-02 | Header tidak mengungkap perangkat lunak server |
| WSTG-CONF-02 | Source map tidak ikut diterbitkan |
| WSTG-CONF-04 | Berkas `.env`, `.git/config`, dan sejenisnya tidak dapat diunduh |
| WSTG-CONF-05 | Pemisahan lingkungan uji dan produksi |
| WSTG-CONF-06 | TRACE, TRACK, PUT, DELETE, PATCH ditolak |
| WSTG-CONF-07 | HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, CSP |
| WSTG-CRYP-03 | Lalu lintas berjalan di atas HTTPS |
| WSTG-ATHN-03 | Pembatas laju pada endpoint publik |
| WSTG-ATHN-07 | Kebijakan kata sandi |
| WSTG-ATHZ-01 | Penelusuran direktori |
| WSTG-ATHZ-02 | Endpoint terbatas menolak permintaan tanpa token |
| WSTG-ATHZ-02 (RLS) | Tabel rahasia tertutup bagi anon key |
| WSTG-ATHZ-03 | JWT karangan dan algoritma `none` ditolak |
| WSTG-ATHZ-04 | Data milik orang lain tidak terbaca lewat tebakan id |
| WSTG-ATHZ-04 (RLS kolom) | Kolom nilai aset tidak terbuka bagi anon key |
| WSTG-SESS-02 | Cookie sesi dan atributnya |
| WSTG-SESS-06 | Keluar membatalkan token di server |
| WSTG-SESS-07 | Sesi berakhir sendiri setelah 30 menit menganggur |
| WSTG-INPV-01 | Masukan tidak dipantulkan mentah (XSS) |
| WSTG-INPV-05 | Injeksi SQL |
| WSTG-BUSL-09 | Badan permintaan berukuran berlebihan ditolak |
| WSTG-ERRH-01 | Pesan galat tidak membocorkan jeroan server |
| WSTG-CLNT-10 | CORS menolak asal yang tidak terdaftar |

## Batasan yang disengaja

**Tidak ada satu pun pemeriksaan yang mengubah data.** Backend pengembangan
menunjuk proyek Supabase yang sama dengan yang dipakai sekolah, sehingga
"mencoba di lokal" tetap berarti menyentuh data sungguhan. Yang dikirim hanya
GET, HEAD, OPTIONS, dan beberapa POST/PATCH ke endpoint yang pasti ditolak
otorisasi sebelum sempat menulis apa pun.

**Percobaan masuk berulang tidak dilakukan.** Menguji penguncian akun dengan
akun sungguhan akan mengganggu guru dan petugas yang memakai aplikasi ini
sehari-hari. Pembatasan percobaan masuk ditangani Supabase Auth, bukan kode
aplikasi, dan diperiksa dengan membaca konfigurasi.

**Kunci anon tidak pernah tercetak.** Kunci dibaca dari `frontend/.env` hanya
untuk menguji kebijakan RLS; nilainya tidak ikut masuk ke laporan.

## Hal yang perlu diketahui saat membaca hasil

- **Perlindungan bot Vercel.** Uji pembatas laju mengirim permintaan beruntun,
  dan itu dapat memicu "Vercel Security Checkpoint" di tepi jaringan. Balasan
  403 berisi halaman HTML tersebut dikenali dan dilaporkan sebagai `INFO`,
  bukan sebagai penolakan oleh aplikasi. Bila banyak pemeriksaan terlewat,
  tunggu beberapa menit lalu jalankan ulang.
- **Mode pengembangan Vite menyajikan berkas proyek** dari akar folder, termasuk
  `package.json`. Itu sifat bawaan mode pengembangan, bukan cacat aplikasi, dan
  tidak berlaku pada hasil build — karena itu dilaporkan sebagai `PERINGATAN`
  pada target lokal dan `GAGAL` pada target terhosting.
- **WSTG-SESS-07 pada target terhosting** menguji berkas yang benar-benar
  disajikan. Bila hasilnya `GAGAL` sementara target lokal `LULUS`, artinya
  perubahannya belum di-deploy ulang.

## Membuktikan batas sesi 30 menit tanpa menunggu 30 menit

Masuk ke aplikasi, lalu jalankan di konsol peramban:

```javascript
localStorage.setItem('labpinjam:terakhir-aktif', Date.now() - 31 * 60 * 1000);
location.reload();
```

Halaman akan langsung kembali ke layar masuk dengan keterangan keluar otomatis.
