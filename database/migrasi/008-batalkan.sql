-- ===========================================================================
-- Pembatalan migrasi 008 — kembali ke dua kondisi
-- ---------------------------------------------------------------------------
-- Unit yang sudah terlanjur ditandai tidak layak pakai dikembalikan ke
-- hitungan rusak, bukan dibuang, supaya jumlah total aset tetap cocok dengan
-- buku inventaris. Pembedaannya hilang; unitnya tidak.
-- ===========================================================================

update public.alat
   set jumlah_rusak = jumlah_rusak + jumlah_tidak_layak
 where jumlah_tidak_layak > 0;

alter table public.alat drop column if exists jumlah_total;
alter table public.alat drop column if exists jumlah_tidak_layak;

alter table public.alat
  add column jumlah_total integer
    generated always as (jumlah_baik + jumlah_rusak) stored;

grant select (jumlah_total) on public.alat to anon, authenticated;
