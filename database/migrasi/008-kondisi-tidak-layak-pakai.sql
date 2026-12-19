-- ===========================================================================
-- Migrasi 008 — Kondisi ketiga: tidak layak pakai
-- ---------------------------------------------------------------------------
-- Sebelumnya alat hanya punya dua kondisi, baik dan rusak. Keduanya digabung
-- membuat daftar perbaikan sekolah keliru: komputer yang spesifikasinya sudah
-- ketinggalan tidak rusak sama sekali — ia menyala, hanya tidak sanggup lagi
-- dipakai praktikum. Tidak ada yang perlu diperbaiki dan tidak ada yang perlu
-- menggantinya.
--
-- Batas ketiganya ditentukan oleh tindak lanjutnya, bukan oleh rasa:
--   baik             -> boleh dipinjamkan
--   rusak            -> diperbaiki, atau diganti peminjam
--   tidak layak pakai -> tidak diperbaiki, tidak ditagihkan, diusulkan
--                        penghapusan aset
--
-- Pembatalan migrasi ini ada di 008-batalkan.sql.
-- ===========================================================================

alter table public.alat
  add column if not exists jumlah_tidak_layak integer not null default 0
    check (jumlah_tidak_layak >= 0);

comment on column public.alat.jumlah_tidak_layak is
  'Unit yang masih ada tetapi tidak lagi memenuhi kebutuhan laboratorium. '
  'Tidak dipinjamkan, tidak diperbaiki, dan tidak ditagihkan ke peminjam.';

-- Unit tidak layak pakai masih berada di ruangan dan masih tercatat pada
-- Kartu Inventaris Barang, jadi ia harus tetap dihitung sebagai aset. Kalau
-- rumus jumlah_total tidak ikut diubah, jumlah aset sekolah akan menyusut
-- sendiri setiap kali unit dipindahkan ke kondisi ini, dan rekapitulasi tidak
-- lagi cocok dengan buku inventaris.
--
-- jumlah_tersedia sengaja TIDAK diubah: hanya unit baik yang boleh dipinjam.
alter table public.alat drop column if exists jumlah_total;

alter table public.alat
  add column jumlah_total integer
    generated always as (jumlah_baik + jumlah_rusak + jumlah_tidak_layak) stored;

-- Kolom terhitung yang dibuat ulang kehilangan hak akses kolomnya. Tanpa
-- baris ini katalog publik akan membalas "permission denied for column
-- jumlah_total" begitu versi barunya terbit.
grant select (jumlah_total, jumlah_tidak_layak)
  on public.alat to anon, authenticated;
