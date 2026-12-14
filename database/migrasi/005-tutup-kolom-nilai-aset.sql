-- 005 — Menutup kolom nilai aset dari anon key dan guru
--
-- Latar belakangnya: pengujian OWASP WSTG (WSTG-ATHZ-04) menemukan bahwa
-- harga perolehan, sumber dana, nomor seri, dan tahun perolehan masih dapat
-- dibaca dengan memanggil Supabase secara langsung memakai anon key — kunci
-- yang memang terlihat di kode frontend.
--
-- Backend sudah menyembunyikan kolom-kolom itu dari pengunjung lewat
-- KOLOM_PUBLIK di backend/src/routes/alat.js. Masalahnya, penyaringan di
-- backend dapat dilewati: kebijakan "alat_baca_publik" mengizinkan select
-- atas SELURUH kolom, sehingga siapa pun yang menyalin anon key dari berkas
-- JavaScript bisa menanyakan kolom-kolom tersebut langsung ke Supabase.
--
-- Row Level Security bekerja pada tingkat baris, bukan kolom, jadi kebijakan
-- RLS tidak bisa menyelesaikan ini. Yang tepat adalah mengatur hak akses
-- kolom — PostgREST menghormati hak akses kolom Postgres.
--
-- PENTING soal urutannya: mencabut hak kolom satu per satu TIDAK berpengaruh
-- selama peran masih memegang hak select tingkat tabel, karena keduanya hak
-- yang terpisah dan yang lebih luas menang. Percobaan pertama migrasi ini
-- hanya menjalankan "revoke select (kolom...)" dan harga tetap terbaca.
-- Maka hak tingkat tabel harus dicabut lebih dulu, baru kolom yang memang
-- publik diberikan kembali satu per satu.
--
-- Petugas lab tetap melihat seluruh kolom sebagaimana biasa: backend memakai
-- service_role key, yang tidak terpengaruh pencabutan di bawah. Peran
-- "authenticated" ikut dicabut karena guru yang sudah masuk pun memegang
-- token dengan peran itu, dan guru memang tidak perlu melihat nilai aset.
--
-- Catatan pemakaian: sesudah migrasi ini, permintaan `select=*` atas tabel
-- alat memakai anon key akan ditolak, bukan dikembalikan sebagian. Itu tidak
-- memengaruhi aplikasi, karena frontend tidak pernah menanyakan tabel apa pun
-- langsung ke Supabase — hanya Auth dan Storage.
--
-- Membatalkan migrasi ini, bila suatu saat diperlukan:
--   grant select on public.alat to anon, authenticated;

revoke select on public.alat from anon, authenticated;

-- Kolom yang boleh dilihat umum. Daftarnya sengaja dibuat sama persis dengan
-- KOLOM_PUBLIK di backend, supaya hanya ada satu pengertian "kolom publik"
-- dan keduanya tidak bisa berbeda diam-diam.
grant select (
  id, kode_alat, nama_alat, kategori_id, ruangan_id,
  jumlah_baik, jumlah_rusak, jumlah_total, jumlah_tersedia,
  merk_tipe, boleh_dipinjam, foto_url, deskripsi
) on public.alat to anon, authenticated;
