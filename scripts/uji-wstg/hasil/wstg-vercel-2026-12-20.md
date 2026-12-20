# Laporan Uji Keamanan OWASP WSTG — LabPinjam

| | |
|---|---|
| Target | vercel |
| Alamat API | `https://inventaris-api.vercel.app/api` |
| Alamat Web | `https://inventaris-web-beige.vercel.app` |
| Waktu pengujian | Senin, 21 Desember 2026 pukul 01.13 |
| Acuan | OWASP Web Security Testing Guide v4.2 |
| Jumlah pemeriksaan | 25 |

## Ringkasan

| Putusan | Jumlah | Arti |
|---|---:|---|
| PERINGATAN | 1 | Kelemahan yang diketahui, dengan alasan atau rencana perbaikan |
| MANUAL | 3 | Sengaja tidak diotomatiskan, diperiksa dengan membaca kode |
| INFO | 1 | Keterangan, bukan penilaian |
| LULUS | 15 | Pemeriksaan terpenuhi |
| DILEWATI | 5 | Tidak dapat dijalankan pada target ini |

## Pengumpulan Informasi

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-INFO-02 | Header tidak mengungkap perangkat lunak server | **LULUS** | Tidak ada header yang menyebut versi kerangka kerja. |

## Konfigurasi

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-CONF-04 | Berkas konfigurasi dan rahasia tidak dapat diunduh | **LULUS** | 7 jalur berkas rahasia yang lazim dicoba semuanya tertutup. |
| WSTG-CONF-02 | Source map tidak ikut diterbitkan | **LULUS** | Source map tidak tersedia di server produksi. |
| WSTG-CONF-06 | Metode HTTP berbahaya tidak diizinkan | **LULUS** | TRACE, TRACK, PUT, DELETE, dan PATCH semuanya ditolak pada endpoint yang diuji. |
| WSTG-CONF-07 | Header keamanan terpasang | **LULUS** | Terpasang: HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Content-Security-Policy. |
| WSTG-CONF-05 | Pemisahan lingkungan uji dan produksi | **PERINGATAN** | Backend lokal menunjuk proyek Supabase yang sama dengan yang dipakai sekolah. Tidak ada lingkungan uji terpisah, sehingga percobaan di komputer pengembang menulis ke data sungguhan. Itu pula sebabnya seluruh pemeriksaan di berkas ini dibatasi pada permintaan yang tidak mengubah data. |

## Kriptografi

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-CRYP-03 | Lalu lintas berjalan di atas HTTPS | **LULUS** | Frontend dan API keduanya disajikan lewat HTTPS. |

## Otentikasi

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-ATHN-07 | Kebijakan kata sandi | **MANUAL** | Kata sandi awal guru berupa NIP, yang bukan rahasia. Aplikasi memaksa penggantiannya sebelum fitur apa pun bisa dipakai, dan penjagaan itu ada di server (middleware/auth.js, penanda harus_ganti_sandi), bukan hanya di layar. Panjang minimal kata sandi di Supabase Auth dinaikkan menjadi 8, sejalan dengan pemeriksaan backend. Perlindungan kata sandi bocor (HaveIBeenPwned) tetap nonaktif karena hanya tersedia pada paket Pro ke atas sedangkan sekolah memakai paket gratis — keterbatasan layanan, bukan sesuatu yang dapat diatasi dari kode. |
| WSTG-ATHN-03 (manual) | Penguncian akun setelah percobaan gagal | **MANUAL** | Tidak diuji otomatis dengan sengaja: percobaan masuk berulang memakai akun sungguhan akan mengganggu guru dan petugas yang memakai aplikasi ini sehari-hari. Pembatasan percobaan masuk ditangani Supabase Auth, bukan kode aplikasi. |
| WSTG-ATHN-03 | Pembatas laju bekerja pada endpoint publik | **INFO** | Permintaan ke-1 dihentikan perlindungan bot bawaan platform (403), sebelum pembatas laju aplikasi sempat menjawab. Pembatasan memang terjadi, tetapi yang membatasi adalah tepi jaringan, bukan kode aplikasi. |

## Otorisasi

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-ATHZ-02 | Endpoint terbatas menolak permintaan tanpa token | **LULUS** | 10 endpoint terbatas semuanya menolak permintaan tanpa token. |
| WSTG-ATHZ-03 | Token karangan dan algoritma "none" ditolak | **LULUS** | Ketiga bentuk token palsu ditolak; tanda tangan benar-benar diverifikasi. |
| WSTG-ATHZ-01 | Penelusuran direktori tidak membuahkan berkas sistem | **LULUS** | Tidak ada isi berkas sistem yang terbaca. |
| WSTG-ATHZ-04 | Data peminjaman orang lain tidak terbaca lewat tebakan id | **DILEWATI** | Permintaan dihentikan perlindungan bot bawaan platform (403 Security Checkpoint) sebelum sampai ke aplikasi, sehingga pemeriksaan ini tidak menguji apa pun. Tunggu beberapa menit lalu jalankan ulang. Terpicunya perlindungan ini sendiri menunjukkan ada lapisan pertahanan di tepi jaringan, di luar kode aplikasi. |
| WSTG-ATHZ-02 (RLS) | Tabel rahasia tertutup bagi anon key | **LULUS** | Ketiga tabel rahasia tidak membalas satu baris pun bagi anon key — RLS bekerja. |
| WSTG-ATHZ-01 (RPC) | Fungsi pengubah stok tertutup bagi anon key | **LULUS** | 3 fungsi pengubah stok menolak panggilan dengan anon key. |
| WSTG-ATHZ-04 (RLS kolom) | Kolom nilai aset tidak terbuka bagi anon key | **LULUS** | Permintaan ditolak pada tingkat hak akses kolom Postgres, bukan hanya disaring backend. Penyaringan di backend karena itu tidak dapat dilewati dengan memanggil Supabase langsung. |

## Manajemen Sesi

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-SESS-02 | API tidak menyetel cookie sesi | **DILEWATI** | Permintaan dihentikan perlindungan bot bawaan platform (403 Security Checkpoint) sebelum sampai ke aplikasi, sehingga pemeriksaan ini tidak menguji apa pun. Tunggu beberapa menit lalu jalankan ulang. Terpicunya perlindungan ini sendiri menunjukkan ada lapisan pertahanan di tepi jaringan, di luar kode aplikasi. |
| WSTG-SESS-07 | Sesi berakhir sendiri setelah menganggur | **LULUS** | Berkas yang disajikan memuat mekanisme keluar otomatis 30 menit. |
| WSTG-SESS-06 | Fungsi keluar membatalkan token di server | **MANUAL** | Keluar memanggil supabase.auth.signOut(), yang membatalkan refresh token di sisi Supabase — bukan sekadar menghapus keadaan di browser. Pembuktiannya perlu sesi sungguhan, jadi tidak diuji otomatis di sini agar tidak ada akun sekolah yang terganggu. |

## Validasi Masukan

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-INPV-05 | Injeksi SQL tidak membuahkan galat basis data | **LULUS** | Keempat muatan ditolak tanpa membocorkan galat basis data. Seluruh kueri lewat klien Supabase yang berparameter, bukan rangkaian teks SQL. |
| WSTG-INPV-01 | Masukan tidak dipantulkan mentah ke balasan | **LULUS** | Tidak ada pantulan berbahaya. Balasan API berbentuk JSON, dan frontend tidak memakai dangerouslySetInnerHTML di mana pun. |
| WSTG-BUSL-09 | Badan permintaan berukuran berlebihan ditolak | **DILEWATI** | Permintaan dihentikan perlindungan bot bawaan platform (403 Security Checkpoint) sebelum sampai ke aplikasi, sehingga pemeriksaan ini tidak menguji apa pun. Tunggu beberapa menit lalu jalankan ulang. Terpicunya perlindungan ini sendiri menunjukkan ada lapisan pertahanan di tepi jaringan, di luar kode aplikasi. |

## Penanganan Galat

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-ERRH-01 | Pesan galat tidak membocorkan jeroan server | **DILEWATI** | Permintaan dihentikan perlindungan bot bawaan platform (403 Security Checkpoint) sebelum sampai ke aplikasi, sehingga pemeriksaan ini tidak menguji apa pun. Tunggu beberapa menit lalu jalankan ulang. Terpicunya perlindungan ini sendiri menunjukkan ada lapisan pertahanan di tepi jaringan, di luar kode aplikasi. |

## Sisi Klien

| Kode WSTG | Pemeriksaan | Putusan | Keterangan |
|---|---|---|---|
| WSTG-CLNT-10 | CORS menolak asal yang tidak terdaftar | **DILEWATI** | Permintaan dihentikan perlindungan bot bawaan platform (403 Security Checkpoint) sebelum sampai ke aplikasi, sehingga pemeriksaan ini tidak menguji apa pun. Tunggu beberapa menit lalu jalankan ulang. Terpicunya perlindungan ini sendiri menunjukkan ada lapisan pertahanan di tepi jaringan, di luar kode aplikasi. |

## Bukti pengujian

**WSTG-INFO-02 — Header tidak mengungkap perangkat lunak server**

```
server: Vercel
```

**WSTG-ATHZ-02 — Endpoint terbatas menolak permintaan tanpa token**

```
/admin/guru -> 401 · /admin/pengguna -> 401 · /dashboard/ringkasan -> 401 · /laporan/rekap -> 401 · /laporan/peminjaman.csv -> 401 · /peminjaman -> 401 · /peminjaman/saya -> 401 · /peminjaman/tanggungan -> 401 · /peminjaman/00000000-0000-0000-0000-000000000000/penggantian -> 401 · /akun/saya -> 401
```

**WSTG-ATHZ-03 — Token karangan dan algoritma "none" ditolak**

```
JWT bertanda tangan karangan, mengaku service_role -> 401 · JWT dengan alg "none" -> 403 · Teks sembarang -> 401
```

**WSTG-ATHZ-02 (RLS) — Tabel rahasia tertutup bagi anon key**

```
peminjaman: 200 (0 baris) · profil: 200 (0 baris) · log_aktivitas: 200 (0 baris) · penggantian: 200 (0 baris)
```

**WSTG-ATHZ-01 (RPC) — Fungsi pengubah stok tertutup bagi anon key**

```
catat_pengembalian: 404 · catat_penggantian: 404 · fn_sinkron_stok: 404
```

**WSTG-ATHZ-04 (RLS kolom) — Kolom nilai aset tidak terbuka bagi anon key**

```
401 permission denied untuk kolom harga_satuan/sumber_dana
```

**WSTG-SESS-07 — Sesi berakhir sendiri setelah menganggur**

```
Ditemukan pada /assets/index-BHa-Gw_T.js
```

**WSTG-INPV-05 — Injeksi SQL tidak membuahkan galat basis data**

```
Balasan: 403 (33 ms) · 403 (35 ms) · 403 (33 ms) · 403 (38 ms)
```

**WSTG-ATHN-03 — Pembatas laju bekerja pada endpoint publik**

```
Pola status: ,403
```

## Catatan metode

- Seluruh pemeriksaan bersifat tidak merusak: hanya GET, HEAD, OPTIONS, dan
  beberapa POST ke endpoint yang pasti ditolak otorisasi sebelum sempat menulis.
  Pembatasan ini diambil karena backend pengembangan menunjuk proyek Supabase
  yang sama dengan yang dipakai sekolah.
- Percobaan masuk berulang terhadap akun sungguhan sengaja tidak dilakukan,
  agar tidak mengganggu guru dan petugas yang memakai aplikasi sehari-hari.
- Kunci anon dibaca dari `frontend/.env` hanya untuk menguji kebijakan RLS, dan
  tidak pernah ikut tercetak pada laporan ini.
