-- ===========================================================================
-- Migrasi 010 — Keterangan barang pengganti menjadi opsional
-- ---------------------------------------------------------------------------
-- Petugas sering mencatat penggantian di meja laboratorium sambil melayani
-- guru lain, dan memaksa mengetik keterangan membuat pencatatan tertunda --
-- atau diisi seadanya, yang sama tidak bergunanya dengan kosong.
--
-- Teks kosong disimpan sebagai null supaya hanya ada satu bentuk
-- "tidak diisi"; tanpa itu, '' dan '   ' dan null semuanya berarti sama
-- tetapi harus diperiksa satu per satu di setiap tempat yang menampilkannya.
-- ===========================================================================

alter table public.penggantian alter column keterangan drop not null;

do $$
begin
  if exists (select 1 from pg_constraint
              where conrelid = 'public.penggantian'::regclass
                and conname = 'penggantian_keterangan_check') then
    alter table public.penggantian drop constraint penggantian_keterangan_check;
  end if;
end $$;

comment on column public.penggantian.keterangan is
  'Keterangan barang pengganti, boleh dikosongkan. Teks kosong disimpan '
  'sebagai null supaya hanya ada satu bentuk "tidak diisi".';

-- Fungsi catat_penggantian tidak lagi menolak keterangan kosong; selebihnya
-- sama persis. Isi lengkapnya ada di schema.sql.
