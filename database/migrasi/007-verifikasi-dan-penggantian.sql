-- ============================================================
--  Migrasi: verifikasi pengembalian + penggantian barang rusak
-- ============================================================
--
--  Hasil revisi sidang Kerja Praktik:
--
--  1. Pengembalian harus diverifikasi -- petugas memasukkan kode alat,
--     dipindai dari QR atau diketik, dan sistem menolak bila kodenya
--     bukan kode alat yang dipinjam. Sebelumnya pengembalian cukup
--     ditekan tombolnya, jadi salah pilih baris tidak pernah ketahuan.
--
--  2. Unit yang rusak atau hilang bisa ditandai sebagai tanggungan
--     penggantian. Petugas yang menentukan: kerusakan karena alat sudah
--     tua -- komputer lawas misalnya -- ditandai bebas ganti beserta
--     alasannya, supaya peminjam tidak dibebani kerusakan yang bukan
--     salahnya.
--
--  Aman dijalankan berulang.
-- ============================================================

-- ---------- 1. Kolom tambahan pada peminjaman ----------

alter table public.peminjaman
  add column if not exists tanggungan_rusak  smallint not null default 0,
  add column if not exists tanggungan_hilang smallint not null default 0,
  add column if not exists alasan_bebas_ganti text,
  add column if not exists verifikasi_kembali text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cek_tanggungan_wajar') then
    alter table public.peminjaman add constraint cek_tanggungan_wajar
      check (tanggungan_rusak  >= 0 and tanggungan_rusak  <= jumlah_kembali_rusak
         and tanggungan_hilang >= 0 and tanggungan_hilang <= jumlah_hilang);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cek_verifikasi_kembali') then
    alter table public.peminjaman add constraint cek_verifikasi_kembali
      check (verifikasi_kembali is null or verifikasi_kembali in ('pindai', 'ketik'));
  end if;
end $$;

comment on column public.peminjaman.tanggungan_rusak is
  'Dari unit yang kembali rusak, berapa yang wajib diganti peminjam.';
comment on column public.peminjaman.tanggungan_hilang is
  'Dari unit yang hilang, berapa yang wajib diganti peminjam.';
comment on column public.peminjaman.alasan_bebas_ganti is
  'Alasan unit rusak/hilang tidak dibebankan, mis. "komputer sudah uzur".';
comment on column public.peminjaman.verifikasi_kembali is
  'Cara kode alat diverifikasi saat pengembalian: pindai QR atau ketik manual.';

-- ---------- 2. Tabel penggantian ----------

create table if not exists public.penggantian (
  id            uuid primary key default gen_random_uuid(),
  peminjaman_id uuid not null references public.peminjaman(id) on delete cascade,
  jenis         text not null check (jenis in ('rusak', 'hilang')),
  jumlah        smallint not null check (jumlah > 0),
  keterangan    text not null check (length(btrim(keterangan)) > 0),
  dicatat_oleh  uuid references public.profil(id) on delete set null,
  dibuat_pada   timestamptz not null default now()
);

create index if not exists idx_penggantian_peminjaman
  on public.penggantian (peminjaman_id);

comment on table public.penggantian is
  'Pencatatan barang pengganti yang diserahkan peminjam atas unit rusak/hilang.';
comment on column public.penggantian.keterangan is
  'Keterangan barang penggantinya, mis. "diganti mikroskop merk Olympus baru".';

alter table public.penggantian enable row level security;

drop policy if exists "penggantian_baca_admin" on public.penggantian;
create policy "penggantian_baca_admin" on public.penggantian for select to authenticated
  using (public.adalah_admin());

drop policy if exists "penggantian_baca_sendiri" on public.penggantian;
create policy "penggantian_baca_sendiri" on public.penggantian for select to authenticated
  using (exists (
    select 1 from public.peminjaman p
     where p.id = penggantian.peminjaman_id and p.guru_id = auth.uid()
  ));

-- Tidak ada kebijakan tulis: penyisipan hanya lewat fungsi security definer
-- di bawah, yang dipanggil backend memakai service role.

-- ---------- 3. catat_pengembalian versi baru ----------
--
-- Tanda tangan lama dibuang lalu dibuat ulang dengan parameter tambahan
-- yang punya nilai bawaan, sehingga pemanggilan lama tetap jalan selama
-- backend belum ikut diperbarui.

drop function if exists public.catat_pengembalian(uuid, integer, integer, uuid, text);

create or replace function public.catat_pengembalian(
  p_id          uuid,
  p_rusak       integer,
  p_hilang      integer,
  p_admin       uuid,
  p_catatan     text,
  p_tanggungan_rusak  integer default null,
  p_tanggungan_hilang integer default null,
  p_alasan_bebas      text    default null,
  p_verifikasi        text    default null
)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v public.peminjaman%rowtype;
  tgl_kembali date;
  n_rusak  integer := coalesce(p_rusak, 0);
  n_hilang integer := coalesce(p_hilang, 0);
  t_rusak  integer;
  t_hilang integer;
begin
  select * into v from public.peminjaman where id = p_id for update;

  if not found then
    raise exception 'TIDAK_DITEMUKAN';
  end if;
  if v.status <> 'dipinjam' then
    raise exception 'BUKAN_DIPINJAM';
  end if;
  if n_rusak + n_hilang > v.jumlah then
    raise exception 'RINCIAN_MELEBIHI';
  end if;

  -- Tanpa penyebutan, seluruh unit rusak/hilang dianggap tanggungan
  -- peminjam. Petugas yang membebaskan harus menyebutkannya, bukan
  -- sebaliknya -- supaya kelalaian mengisi tidak diam-diam menghapus
  -- tanggungan.
  t_rusak  := coalesce(p_tanggungan_rusak,  n_rusak);
  t_hilang := coalesce(p_tanggungan_hilang, n_hilang);

  if t_rusak > n_rusak or t_hilang > n_hilang or t_rusak < 0 or t_hilang < 0 then
    raise exception 'TANGGUNGAN_TIDAK_WAJAR';
  end if;

  tgl_kembali := greatest((now() at time zone 'Asia/Jakarta')::date, v.tanggal_pinjam);

  -- URUTAN INI PENTING. Status diubah lebih dulu supaya trigger
  -- trg_sinkron_stok melepas jumlah_dipinjam. Kalau stok alat yang
  -- disesuaikan duluan, jumlah_baik bisa turun di bawah jumlah_dipinjam
  -- yang belum dilepas, dan constraint cek_dipinjam_wajar menolaknya.
  update public.peminjaman
     set status                 = 'dikembalikan',
         tanggal_kembali_aktual = coalesce(tanggal_kembali_aktual, tgl_kembali),
         jumlah_kembali_rusak   = n_rusak,
         jumlah_hilang          = n_hilang,
         tanggungan_rusak       = t_rusak,
         tanggungan_hilang      = t_hilang,
         alasan_bebas_ganti     = nullif(btrim(coalesce(p_alasan_bebas, '')), ''),
         verifikasi_kembali     = coalesce(p_verifikasi, verifikasi_kembali),
         diproses_oleh          = coalesce(p_admin, diproses_oleh),
         catatan_admin          = coalesce(nullif(p_catatan, ''), catatan_admin)
   where id = p_id;

  update public.alat
     set jumlah_baik  = jumlah_baik - (n_rusak + n_hilang),
         jumlah_rusak = jumlah_rusak + n_rusak
   where id = v.alat_id;
end;
$fn$;

revoke all on function public.catat_pengembalian(uuid, integer, integer, uuid, text,
                                                 integer, integer, text, text)
  from public, anon, authenticated;

-- ---------- 4. catat_penggantian ----------

create or replace function public.catat_penggantian(
  p_peminjaman uuid,
  p_jenis      text,
  p_jumlah     integer,
  p_keterangan text,
  p_admin      uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v        public.peminjaman%rowtype;
  wajib    integer;
  sudah    integer;
  a_rusak  integer;
begin
  if p_jenis not in ('rusak', 'hilang') then
    raise exception 'JENIS_TIDAK_DIKENAL';
  end if;
  if coalesce(p_jumlah, 0) <= 0 then
    raise exception 'JUMLAH_TIDAK_WAJAR';
  end if;
  if length(btrim(coalesce(p_keterangan, ''))) = 0 then
    raise exception 'KETERANGAN_KOSONG';
  end if;

  select * into v from public.peminjaman where id = p_peminjaman for update;
  if not found then
    raise exception 'TIDAK_DITEMUKAN';
  end if;
  if v.status <> 'dikembalikan' then
    raise exception 'BELUM_DIKEMBALIKAN';
  end if;

  wajib := case when p_jenis = 'rusak' then v.tanggungan_rusak else v.tanggungan_hilang end;

  select coalesce(sum(jumlah), 0) into sudah
    from public.penggantian
   where peminjaman_id = p_peminjaman and jenis = p_jenis;

  if sudah + p_jumlah > wajib then
    raise exception 'MELEBIHI_TANGGUNGAN';
  end if;

  insert into public.penggantian (peminjaman_id, jenis, jumlah, keterangan, dicatat_oleh)
  values (p_peminjaman, p_jenis, p_jumlah, btrim(p_keterangan), p_admin);

  -- Unit rusak yang diganti: barang rusaknya diserahkan kembali ke peminjam
  -- dan penggantinya masuk sebagai unit layak pakai, jadi total tetap.
  -- Unit hilang yang diganti: penggantinya menambah inventaris yang
  -- sebelumnya berkurang.
  if p_jenis = 'rusak' then
    select jumlah_rusak into a_rusak from public.alat where id = v.alat_id for update;
    if a_rusak < p_jumlah then
      raise exception 'STOK_RUSAK_KURANG';
    end if;
    update public.alat
       set jumlah_rusak = jumlah_rusak - p_jumlah,
           jumlah_baik  = jumlah_baik  + p_jumlah
     where id = v.alat_id;
  else
    update public.alat set jumlah_baik = jumlah_baik + p_jumlah where id = v.alat_id;
  end if;
end;
$fn$;

revoke all on function public.catat_penggantian(uuid, text, integer, text, uuid)
  from public, anon, authenticated;
