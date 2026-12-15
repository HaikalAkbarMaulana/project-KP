-- Membatasi tebakan 4 digit pada pembatalan lewat jalur publik.
--
-- Sebelum ini satu-satunya penahan adalah pembatas laju per alamat IP yang
-- hitungannya disimpan di memori proses. Di Vercel, setiap permintaan bisa
-- dilayani proses baru, sehingga hitungan itu terlupakan dan batas 10
-- percobaan per jam tidak benar-benar berlaku. Dengan 10.000 kemungkinan,
-- 4 digit terakhir nomor HP jadi bisa ditebak habis.
--
-- Hitungannya sekarang menempel pada baris peminjaman di basis data, yang
-- dilihat sama oleh semua proses. Tidak perlu layanan tambahan.
--
-- Pengembalian: alter table public.peminjaman drop column percobaan_batal;

alter table public.peminjaman
  add column if not exists percobaan_batal smallint not null default 0;

comment on column public.peminjaman.percobaan_batal is
  'Jumlah tebakan 4 digit yang salah pada pembatalan lewat kode. Dikunci setelah 5.';
