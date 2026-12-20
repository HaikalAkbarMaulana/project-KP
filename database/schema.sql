-- ============================================================
-- Skema Database: Sistem Inventaris & Peminjaman Alat Lab
-- SMPN 3 Kedungreja
-- Database: Supabase (PostgreSQL)
--
-- Versi 2 — login HANYA untuk admin/petugas lab.
-- Guru mengajukan peminjaman lewat form publik tanpa akun.
--
-- Jalankan seluruh isi berkas ini di Supabase SQL Editor.
-- Untuk instalasi yang sudah berisi data, jalankan
-- database/migrasi/001-admin-saja.sql terlebih dahulu.
-- ============================================================

create extension if not exists "pgcrypto";

-- ------------------------------------------------------------
-- 1. PROFIL — akun pengelola (admin/petugas lab) SAJA.
--    Tidak ada akun guru/siswa. Satu baris di sini = satu orang
--    yang boleh masuk ke panel admin.
-- ------------------------------------------------------------
create table if not exists public.profil (
  id uuid primary key references auth.users(id) on delete cascade,
  nama text not null,
  email text not null unique,
  no_hp text,
  jabatan text,                              -- contoh: 'Kepala Lab IPA', 'Petugas Lab Komputer'
  aktif boolean not null default true,       -- nonaktifkan tanpa menghapus riwayat
  dibuat_pada timestamptz not null default now(),

  -- Bawaannya 'guru' dengan sengaja: kelalaian menyetel peran saat
  -- menyisipkan baris tidak boleh berakhir sebagai admin baru.
  peran text not null default 'guru',

  -- NIP sekaligus nama pengguna bagi guru; admin masuk memakai email,
  -- jadi kolom ini kosong untuk mereka. Supabase Auth mewajibkan email,
  -- maka backend menyusun email internal <nip>@guru.lokal yang tidak
  -- pernah ditampilkan dan tidak pernah dikirimi surat.
  nip text,
  mapel text,

  -- Kata sandi awal guru adalah NIP-nya sendiri supaya gampang dibagikan
  -- tanpa email. NIP bukan rahasia — ia tercetak di dokumen kepegawaian
  -- dan ikut tampil di daftar peminjaman — jadi akun dipaksa berganti
  -- sandi saat pertama kali masuk.
  harus_ganti_sandi boolean not null default false,

  constraint cek_peran check (peran in ('admin', 'guru')),
  constraint cek_nip_guru check (peran <> 'guru' or nip is not null)
);

-- NIP wajib unik bila diisi, tapi banyak admin boleh sama-sama kosong.
create unique index if not exists idx_profil_nip on public.profil(nip) where nip is not null;

comment on table public.profil is
  'Akun aplikasi. peran = admin (petugas lab, masuk dengan email) atau guru (masuk dengan NIP).';
comment on column public.profil.aktif is
  'Set false untuk mencabut akses tanpa menghapus jejak aktivitasnya.';
comment on column public.profil.nip is
  'Nama pengguna guru. Untuk guru tanpa NIP, isi NUPTK atau nomor lain yang ditetapkan sekolah.';

-- ------------------------------------------------------------
-- 1b. IDENTITAS SEKOLAH — isi kop surat laporan
--
-- Satu baris untuk seluruh sekolah, dikunci lewat kolom "tunggal" yang
-- menjadi primary key dan hanya boleh bernilai true.
--
-- Disimpan di database, bukan di kode maupun di localStorage peramban:
-- di kode berarti setiap perubahan nama atau alamat menuntut deploy
-- ulang, sedangkan di localStorage setiap komputer harus mengetik ulang
-- karena isinya tidak dibagi antarperangkat. Identitas sekolah milik
-- sekolah, bukan milik satu petugas.
--
-- Nilai bawaannya disalin dari kop surat resmi sekolah.
-- ------------------------------------------------------------
create table if not exists public.identitas_sekolah (
  tunggal boolean primary key default true,
  pemerintah   text not null default 'PEMERINTAH KABUPATEN CILACAP',
  dinas        text not null default 'DINAS PENDIDIKAN DAN KEBUDAYAAN',
  nama_sekolah text not null default 'SMP NEGERI 3 KEDUNGREJA',
  alamat       text not null default 'Jalan Bendung Manganti, Bojongsari, Kedungreja, Cilacap 53263',
  telepon      text not null default 'Telepon 08112610181, 081391424525',
  laman        text not null default 'smpn3kedungreja.sch.id',
  posel        text not null default 'smpn3kedungreja@gmail.com',
  kota         text not null default 'Kedungreja',
  diperbarui_pada timestamptz not null default now(),
  constraint cek_satu_baris check (tunggal)
);

-- ------------------------------------------------------------
-- 2. RUANGAN — lokasi penyimpanan alat
-- ------------------------------------------------------------
create table if not exists public.ruangan (
  id uuid primary key default gen_random_uuid(),
  nama_ruangan text not null unique,
  keterangan text,
  penanggung_jawab text,
  dibuat_pada timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 3. KATEGORI ALAT
-- ------------------------------------------------------------
create table if not exists public.kategori (
  id uuid primary key default gen_random_uuid(),
  nama_kategori text not null unique,
  dibuat_pada timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 4. ALAT — inventaris lab
--
-- Pembagian jumlah dibuat eksplisit dan sebagian DIHITUNG OTOMATIS
-- oleh PostgreSQL supaya stok tidak pernah melenceng:
--
--   jumlah_baik      : unit layak pakai       (diisi admin)
--   jumlah_rusak     : unit tidak layak pakai (diisi admin)
--   jumlah_dipinjam  : unit sedang keluar     (dijaga trigger, jangan diisi manual)
--   jumlah_total     = jumlah_baik + jumlah_rusak     (dihitung otomatis)
--   jumlah_tersedia  = jumlah_baik - jumlah_dipinjam  (dihitung otomatis)
-- ------------------------------------------------------------
create table if not exists public.alat (
  id uuid primary key default gen_random_uuid(),
  kode_alat text unique not null,
  nama_alat text not null,
  kategori_id uuid references public.kategori(id) on delete set null,
  ruangan_id uuid references public.ruangan(id) on delete set null,

  -- Tiga kondisi alat, dibedakan oleh tindak lanjutnya, bukan oleh rasa:
  --   baik             -> boleh dipinjamkan
  --   rusak            -> diperbaiki, atau diganti peminjam
  --   tidak layak pakai -> tidak diperbaiki, tidak ditagihkan, diusulkan
  --                        penghapusan aset. Komputer yang spesifikasinya
  --                        sudah ketinggalan masuk sini: ia menyala, hanya
  --                        tidak sanggup lagi dipakai praktikum.
  jumlah_baik integer not null default 1 check (jumlah_baik >= 0),
  jumlah_rusak integer not null default 0 check (jumlah_rusak >= 0),
  jumlah_tidak_layak integer not null default 0 check (jumlah_tidak_layak >= 0),
  jumlah_dipinjam integer not null default 0 check (jumlah_dipinjam >= 0),

  -- Unit tidak layak pakai masih ada di ruangan dan masih tercatat pada Kartu
  -- Inventaris Barang, jadi ia tetap dihitung sebagai aset — kalau tidak,
  -- rekapitulasi tidak lagi cocok dengan buku inventaris. Sebaliknya ia tidak
  -- pernah masuk jumlah_tersedia: hanya unit baik yang boleh dipinjam.
  jumlah_total integer
    generated always as (jumlah_baik + jumlah_rusak + jumlah_tidak_layak) stored,
  jumlah_tersedia integer generated always as (jumlah_baik - jumlah_dipinjam) stored,

  -- Kolom administrasi inventaris sekolah (Buku Inventaris Barang)
  merk_tipe text,
  nomor_seri text,
  tahun_perolehan integer check (tahun_perolehan is null or (tahun_perolehan between 1950 and 2100)),
  sumber_dana text check (sumber_dana is null or sumber_dana in ('BOS', 'APBD', 'APBN', 'Hibah', 'Komite', 'Lainnya')),
  harga_satuan numeric(14, 2) check (harga_satuan is null or harga_satuan >= 0),

  boleh_dipinjam boolean not null default true,   -- alat tertentu (mis. bahan kimia) tidak dipinjamkan
  foto_url text,
  deskripsi text,
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now(),

  -- Pengaman utama: unit yang sedang dipinjam tidak boleh melebihi unit layak
  -- pakai. Ini yang mencegah persetujuan berlebih membuat stok jadi minus.
  constraint cek_dipinjam_wajar check (jumlah_dipinjam <= jumlah_baik)
);

create index if not exists idx_alat_kategori on public.alat(kategori_id);
create index if not exists idx_alat_ruangan on public.alat(ruangan_id);
create index if not exists idx_alat_nama on public.alat(lower(nama_alat));

comment on column public.alat.jumlah_dipinjam is
  'Dijaga otomatis oleh trigger trg_sinkron_stok. Jangan diubah manual.';

-- ------------------------------------------------------------
-- 5. PEMINJAMAN — diajukan guru lewat form publik (tanpa akun).
--    Identitas peminjam disimpan sebagai teks, bukan relasi ke user.
-- ------------------------------------------------------------
create table if not exists public.peminjaman (
  id uuid primary key default gen_random_uuid(),
  kode_peminjaman text unique not null,      -- sekaligus kode untuk melacak status

  -- Identitas peminjam disalin ke sini saat pengajuan dibuat, bukan cuma
  -- diacu lewat guru_id. Dengan begitu riwayat tetap utuh walau akunnya
  -- kelak dihapus, dan peminjaman yang dicatat petugas lab atas nama guru
  -- tanpa akun tetap punya identitas lengkap.
  nama_peminjam text not null,
  nip_peminjam text,
  mapel text,
  no_hp text not null,

  -- Kosong bila dicatat petugas lab atas nama guru yang tidak punya akun.
  -- 'on delete set null', bukan cascade: menghapus akun guru tidak boleh
  -- ikut menyeret riwayat peminjamannya (lihat catatan di migrasi 001).
  guru_id uuid references public.profil(id) on delete set null,

  alat_id uuid not null references public.alat(id) on delete restrict,
  jumlah integer not null check (jumlah > 0),
  keperluan text not null,
  tanggal_pinjam date not null,
  tanggal_rencana_kembali date not null,
  tanggal_kembali_aktual date,

  -- Rincian keadaan alat saat dikembalikan. Jumlah yang kembali dalam
  -- keadaan baik tidak disimpan tersendiri karena bisa dihitung:
  -- jumlah - jumlah_kembali_rusak - jumlah_hilang.
  jumlah_kembali_rusak integer not null default 0,
  jumlah_hilang integer not null default 0,

  -- Dari unit yang rusak/hilang itu, berapa yang wajib diganti peminjam.
  -- Petugas yang menentukan: kerusakan karena alat sudah uzur -- komputer
  -- lawas misalnya -- dibebaskan beserta alasannya, supaya peminjam tidak
  -- menanggung kerusakan yang bukan akibat pemakaiannya.
  tanggungan_rusak smallint not null default 0,
  tanggungan_hilang smallint not null default 0,
  alasan_bebas_ganti text,

  -- Cara kode alat diverifikasi saat pengembalian: dipindai dari QR atau
  -- diketik manual. Disimpan supaya terlihat mana pengembalian yang benar
  -- benar dicocokkan dengan barangnya.
  verifikasi_kembali text check (verifikasi_kembali is null
    or verifikasi_kembali in ('pindai', 'ketik')),

  status text not null default 'pending'
    check (status in ('pending', 'disetujui', 'ditolak', 'dipinjam', 'dikembalikan', 'dibatalkan')),
  catatan_admin text,
  diproses_oleh uuid references public.profil(id) on delete set null,

  -- Tebakan 4 digit yang salah pada pembatalan lewat jalur publik. Dihitung
  -- di sini, bukan di memori proses, karena di lingkungan serverless setiap
  -- permintaan bisa dilayani proses baru yang hitungannya masih nol.
  percobaan_batal smallint not null default 0,

  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now(),

  constraint cek_urutan_tanggal check (tanggal_rencana_kembali >= tanggal_pinjam),
  constraint cek_rincian_pengembalian check (
    jumlah_kembali_rusak >= 0
    and jumlah_hilang >= 0
    and jumlah_kembali_rusak + jumlah_hilang <= jumlah
  ),
  constraint cek_tanggal_kembali_aktual check (
    tanggal_kembali_aktual is null or tanggal_kembali_aktual >= tanggal_pinjam
  ),
  constraint cek_tanggungan_wajar check (
    tanggungan_rusak >= 0 and tanggungan_rusak <= jumlah_kembali_rusak
    and tanggungan_hilang >= 0 and tanggungan_hilang <= jumlah_hilang
  )
);

create index if not exists idx_peminjaman_alat on public.peminjaman(alat_id);
create index if not exists idx_peminjaman_status on public.peminjaman(status);
create index if not exists idx_peminjaman_dibuat on public.peminjaman(dibuat_pada desc);
create index if not exists idx_peminjaman_nama on public.peminjaman(lower(nama_peminjam));

-- ------------------------------------------------------------
-- 6. LOG AKTIVITAS
-- ------------------------------------------------------------
create table if not exists public.log_aktivitas (
  id uuid primary key default gen_random_uuid(),
  aktor_id uuid references public.profil(id) on delete set null,
  aktor_nama text,                 -- disalin agar riwayat tetap terbaca bila akun dihapus
  aksi text not null,
  keterangan text,
  dibuat_pada timestamptz not null default now()
);

create index if not exists idx_log_dibuat on public.log_aktivitas(dibuat_pada desc);

-- ------------------------------------------------------------
-- 7. PENGGANTIAN
-- ------------------------------------------------------------
-- Barang pengganti yang diserahkan peminjam atas unit rusak atau hilang.
--
-- Tabel tersendiri, bukan kolom pada peminjaman, karena penggantian
-- hampir tidak pernah terjadi di hari yang sama: guru pulang dulu,
-- membeli penggantinya, lalu kembali beberapa hari kemudian -- kadang
-- dicicil beberapa unit. Satu peminjaman karena itu bisa punya banyak
-- baris penggantian dengan tanggal yang berbeda.
create table if not exists public.penggantian (
  id uuid primary key default gen_random_uuid(),
  peminjaman_id uuid not null references public.peminjaman(id) on delete cascade,
  jenis text not null check (jenis in ('rusak', 'hilang')),
  jumlah smallint not null check (jumlah > 0),

  -- Boleh dikosongkan. Teks kosong disimpan sebagai null supaya hanya ada
  -- satu bentuk "tidak diisi" -- tanpa itu, '' dan '   ' dan null semuanya
  -- berarti sama tetapi harus diperiksa satu per satu di setiap tempat yang
  -- menampilkannya.
  keterangan text,

  dicatat_oleh uuid references public.profil(id) on delete set null,
  dibuat_pada timestamptz not null default now()
);

create index if not exists idx_penggantian_peminjaman
  on public.penggantian(peminjaman_id);

-- ============================================================
-- TRIGGER
-- ============================================================

-- Semua fungsi di bawah memakai "set search_path = public" agar nama tabel
-- di dalamnya selalu merujuk skema yang benar, tidak bisa dibelokkan lewat
-- search_path pemanggilnya.

-- Menjaga kolom diperbarui_pada
create or replace function public.fn_sentuh_diperbarui()
returns trigger language plpgsql
set search_path = public
as $fn$
begin
  new.diperbarui_pada = now();
  return new;
end;
$fn$;

drop trigger if exists trg_sentuh_alat on public.alat;
create trigger trg_sentuh_alat
  before update on public.alat
  for each row execute function public.fn_sentuh_diperbarui();

drop trigger if exists trg_sentuh_peminjaman on public.peminjaman;
create trigger trg_sentuh_peminjaman
  before update on public.peminjaman
  for each row execute function public.fn_sentuh_diperbarui();

-- ------------------------------------------------------------
-- Sinkronisasi jumlah_dipinjam pada tabel alat.
--
-- Aturannya satu kalimat: status 'disetujui' dan 'dipinjam' berarti unitnya
-- sedang ditahan; status lain berarti tidak. Trigger ini membandingkan
-- kondisi SEBELUM dan SESUDAH, jadi semua perpindahan status (termasuk
-- pembatalan setelah disetujui, atau perubahan jumlah/alat di tengah jalan)
-- tertangani tanpa kasus khusus.
-- ------------------------------------------------------------
create or replace function public.fn_sinkron_stok()
returns trigger language plpgsql
security definer
set search_path = public
as $fn$
declare
  ditahan_sebelum boolean := false;
  ditahan_sesudah boolean := false;
begin
  if (tg_op <> 'INSERT') then
    ditahan_sebelum := old.status in ('disetujui', 'dipinjam');
  end if;
  if (tg_op <> 'DELETE') then
    ditahan_sesudah := new.status in ('disetujui', 'dipinjam');
  end if;

  -- Keluar lebih awal bila perubahannya tidak menyangkut stok sama sekali.
  --
  -- Tanpa ini, mengubah kolom apa pun pada baris peminjaman tetap menulis
  -- ke tabel alat walau hasilnya nol. Itu pernah membuat penghapusan akun
  -- admin gagal: penghapusan mengosongkan kolom diproses_oleh, trigger ini
  -- ikut terbangun, lalu menyentuh tabel alat — padahal layanan Auth
  -- Supabase tidak punya izin ke sana. Fungsi ini juga SECURITY DEFINER
  -- agar tetap berjalan apa pun peran yang memicunya.
  if (tg_op = 'UPDATE'
      and ditahan_sebelum = ditahan_sesudah
      and new.jumlah = old.jumlah
      and new.alat_id = old.alat_id) then
    return new;
  end if;

  -- Lepaskan tahanan lama
  if ditahan_sebelum then
    update public.alat
       set jumlah_dipinjam = jumlah_dipinjam - old.jumlah
     where id = old.alat_id;
  end if;

  -- Tahan sesuai kondisi baru
  if ditahan_sesudah then
    update public.alat
       set jumlah_dipinjam = jumlah_dipinjam + new.jumlah
     where id = new.alat_id;
  end if;

  if (tg_op = 'DELETE') then
    return old;
  end if;
  return new;
end;
$fn$;

-- Trigger stok versi lama harus dibuang lebih dulu. Isinya menulis langsung
-- ke jumlah_tersedia, yang di skema ini dihitung PostgreSQL dan tidak bisa
-- ditulis siapa pun — dibiarkan hidup berdampingan, tiap persetujuan
-- peminjaman akan gagal.
drop trigger if exists trg_update_stok_alat on public.peminjaman;
drop function if exists public.fn_update_stok_alat();

drop trigger if exists trg_sinkron_stok on public.peminjaman;
create trigger trg_sinkron_stok
  after insert or update or delete on public.peminjaman
  for each row execute function public.fn_sinkron_stok();

-- Ketiga fungsi di atas hanya dipakai trigger dan pemeliharaan, jadi tidak
-- perlu terbuka sebagai endpoint RPC. Mencabut izin ini tidak mengganggu
-- trigger, karena trigger berjalan atas nama pemilik tabel — bukan atas
-- nama peran yang kebetulan menulis datanya.
revoke all on function public.fn_sinkron_stok() from public, anon, authenticated;
revoke all on function public.fn_sentuh_diperbarui() from public, anon, authenticated;

-- ------------------------------------------------------------
-- Hitung ulang jumlah_dipinjam dari nol.
-- Jalankan lewat SQL Editor bila stok pernah diutak-atik manual:
--   select public.hitung_ulang_stok();
-- ------------------------------------------------------------
create or replace function public.hitung_ulang_stok()
returns void language sql
set search_path = public
as $fn$
  update public.alat a
     set jumlah_dipinjam = coalesce((
       select sum(p.jumlah)
         from public.peminjaman p
        where p.alat_id = a.id
          and p.status in ('disetujui', 'dipinjam')
     ), 0);
$fn$;

-- Pencabutan izin harus SETELAH fungsinya dibuat. Sebelumnya baris ini
-- berada di atas bersama kedua fungsi lain, sehingga di database yang
-- benar-benar kosong perintahnya gagal dengan "function does not exist" —
-- dan seluruh pemasangan skema ikut berhenti di situ.
revoke all on function public.hitung_ulang_stok() from public, anon, authenticated;

-- ------------------------------------------------------------
-- Mencatat pengembalian beserta rincian unit rusak dan hilang.
--
-- Dibungkus satu fungsi karena menyentuh DUA tabel sekaligus: status
-- peminjaman dan stok alat. Kalau dikerjakan terpisah dari aplikasi,
-- kegagalan di tengah meninggalkan peminjaman yang sudah "dikembalikan"
-- padahal stoknya belum disesuaikan.
-- ------------------------------------------------------------
create or replace function public.catat_pengembalian(
  p_id uuid,
  p_rusak integer,
  p_hilang integer,
  p_admin uuid,
  p_catatan text,
  p_tanggungan_rusak integer default null,
  p_tanggungan_hilang integer default null,
  p_alasan_bebas text default null,
  p_verifikasi text default null,
  p_kondisi_bebas text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v public.peminjaman%rowtype;
  tgl_kembali date;
  n_rusak integer := coalesce(p_rusak, 0);
  n_hilang integer := coalesce(p_hilang, 0);
  t_rusak integer;
  t_hilang integer;
  kondisi text;
  ke_tidak_layak integer;
begin
  -- Dikunci agar dua petugas yang menekan tombol bersamaan tidak
  -- mengurangi stok dua kali untuk pengembalian yang sama.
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
  -- peminjam. Pembebasan harus disebutkan petugas, bukan sebaliknya --
  -- supaya kelalaian mengisi tidak diam-diam menghapus tanggungan.
  t_rusak  := coalesce(p_tanggungan_rusak, n_rusak);
  t_hilang := coalesce(p_tanggungan_hilang, n_hilang);

  if t_rusak > n_rusak or t_hilang > n_hilang or t_rusak < 0 or t_hilang < 0 then
    raise exception 'TANGGUNGAN_TIDAK_WAJAR';
  end if;

  -- Pembebasan tanggungan dan "tidak layak pakai" bukan hal yang sama, jadi
  -- petugas yang menentukan. Unit yang rusak karena pemakaian wajar tetap
  -- masuk rusak meski tidak ditagihkan -- ia masih pantas diperbaiki. Unit
  -- yang dibebaskan karena alatnya memang sudah uzur masuk tidak layak pakai.
  kondisi := coalesce(nullif(btrim(coalesce(p_kondisi_bebas, '')), ''), 'rusak');
  if kondisi not in ('rusak', 'tidak_layak') then
    raise exception 'KONDISI_TIDAK_DIKENAL';
  end if;

  -- Hanya unit yang DIBEBASKAN yang boleh pindah ke tidak layak pakai. Unit
  -- yang tetap ditagihkan harus berada di jumlah_rusak, karena di sanalah
  -- catat_penggantian mengambilnya saat barang pengganti datang.
  ke_tidak_layak := case when kondisi = 'tidak_layak' then n_rusak - t_rusak else 0 end;

  -- Tanggal setempat (WIB), bukan UTC: antara 00:00-07:00 WIB, UTC masih
  -- menyebut tanggal kemarin.
  --
  -- greatest() menjaga constraint cek_tanggal_kembali_aktual. Alat yang
  -- diambil lebih awal dari jadwal lalu dikembalikan hari ini bisa punya
  -- tanggal_pinjam di masa depan; tanpa ini, pencatatannya ditolak.
  tgl_kembali := greatest((now() at time zone 'Asia/Jakarta')::date, v.tanggal_pinjam);

  -- URUTAN INI PENTING. Status diubah lebih dulu supaya trigger
  -- trg_sinkron_stok melepas jumlah_dipinjam. Kalau stok alat yang
  -- disesuaikan duluan, jumlah_baik bisa turun di bawah jumlah_dipinjam
  -- yang belum dilepas, dan constraint cek_dipinjam_wajar menolaknya --
  -- terjadi persis ketika seluruh unit dipinjam lalu dikembalikan rusak.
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

  -- Unit rusak pindah dari layak pakai ke rusak atau tidak layak pakai; unit
  -- hilang keluar dari inventaris sepenuhnya, jadi keduanya mengurangi
  -- jumlah_baik.
  update public.alat
     set jumlah_baik        = jumlah_baik - (n_rusak + n_hilang),
         jumlah_rusak       = jumlah_rusak + (n_rusak - ke_tidak_layak),
         jumlah_tidak_layak = jumlah_tidak_layak + ke_tidak_layak
   where id = v.alat_id;
end;
$fn$;

-- Hanya dipanggil backend lewat service_role, yang melewati pemeriksaan
-- izin ini. Ditutup untuk peran lain supaya tidak terbuka sebagai endpoint
-- RPC yang bisa dipanggil siapa pun yang sudah masuk.
revoke all on function public.catat_pengembalian(uuid, integer, integer, uuid, text,
                                                 integer, integer, text, text, text)
  from public, anon, authenticated;

-- ------------------------------------------------------------
-- Mencatat barang pengganti atas unit rusak atau hilang.
--
-- Satu fungsi karena menyentuh dua tabel: baris penggantian dan stok
-- alat. Unit rusak yang diganti berpindah dari hitungan rusak ke layak
-- pakai -- barang rusaknya diserahkan kembali kepada peminjam dan
-- penggantinya masuk menggantikan tempatnya, jadi total tidak berubah.
-- Unit hilang yang diganti menambah layak pakai, memulihkan inventaris
-- yang sebelumnya berkurang.
-- ------------------------------------------------------------
create or replace function public.catat_penggantian(
  p_peminjaman uuid,
  p_jenis text,
  p_jumlah integer,
  p_keterangan text,
  p_admin uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v public.peminjaman%rowtype;
  wajib integer;
  sudah integer;
  a_rusak integer;
begin
  if p_jenis not in ('rusak', 'hilang') then
    raise exception 'JENIS_TIDAK_DIKENAL';
  end if;
  if coalesce(p_jumlah, 0) <= 0 then
    raise exception 'JUMLAH_TIDAK_WAJAR';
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
  values (p_peminjaman, p_jenis, p_jumlah,
          nullif(btrim(coalesce(p_keterangan, '')), ''), p_admin);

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

-- ============================================================
-- ROW LEVEL SECURITY
--
-- Backend memakai service_role key sehingga melewati RLS; kebijakan di
-- bawah ini yang melindungi bila ada yang memakai anon key langsung dari
-- browser (anon key selalu terlihat di kode frontend).
-- ============================================================

-- Pengecekan admin dibungkus SECURITY DEFINER. Tanpa ini, kebijakan pada
-- tabel profil yang menyeleksi tabel profil sendiri akan gagal dengan
-- "infinite recursion detected in policy for relation profil".
create or replace function public.adalah_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $fn$
  select exists (
    select 1 from public.profil p
     where p.id = auth.uid() and p.aktif and p.peran = 'admin'
  );
$fn$;

-- Hanya pengguna yang sudah masuk yang perlu memanggil fungsi ini. Peran
-- anon sengaja tidak diberi izin: kebijakan tulis di bawah dibatasi ke
-- peran authenticated, jadi anon tidak pernah ikut mengevaluasinya.
--
-- Database linter Supabase akan tetap menandai fungsi ini sebagai
-- "SECURITY DEFINER dapat dijalankan pengguna yang masuk". Itu memang
-- disengaja dan tidak bisa dihindari: kebijakan RLS dievaluasi sebagai
-- peran pemanggil, jadi authenticated wajib punya izin menjalankannya.
-- Aman, karena fungsi ini hanya menjawab tentang pemanggilnya sendiri
-- (lewat auth.uid()) dan tidak membocorkan apa pun tentang orang lain.
revoke all on function public.adalah_admin() from public, anon;
grant execute on function public.adalah_admin() to authenticated;

alter table public.profil enable row level security;
alter table public.identitas_sekolah enable row level security;
alter table public.ruangan enable row level security;
alter table public.kategori enable row level security;
alter table public.alat enable row level security;
alter table public.peminjaman enable row level security;
alter table public.log_aktivitas enable row level security;
alter table public.penggantian enable row level security;

drop policy if exists "alat_select_public" on public.alat;
drop policy if exists "alat_admin_write" on public.alat;
drop policy if exists "ruangan_select_public" on public.ruangan;
drop policy if exists "ruangan_admin_write" on public.ruangan;
drop policy if exists "kategori_select_public" on public.kategori;
drop policy if exists "kategori_admin_write" on public.kategori;
drop policy if exists "profil_select_own_or_admin" on public.profil;
drop policy if exists "profil_update_own" on public.profil;
drop policy if exists "peminjaman_select_own_or_admin" on public.peminjaman;
drop policy if exists "peminjaman_insert_guru" on public.peminjaman;
drop policy if exists "peminjaman_update_admin_or_owner_cancel" on public.peminjaman;
drop policy if exists "log_select_admin" on public.log_aktivitas;
drop policy if exists "log_insert_authenticated" on public.log_aktivitas;

drop policy if exists "alat_baca_publik" on public.alat;
drop policy if exists "alat_tulis_admin" on public.alat;
drop policy if exists "ruangan_baca_publik" on public.ruangan;
drop policy if exists "ruangan_tulis_admin" on public.ruangan;
drop policy if exists "kategori_baca_publik" on public.kategori;
drop policy if exists "kategori_tulis_admin" on public.kategori;
drop policy if exists "profil_baca_admin" on public.profil;
drop policy if exists "peminjaman_baca_admin" on public.peminjaman;
drop policy if exists "log_baca_admin" on public.log_aktivitas;

-- Katalog inventaris boleh dibaca siapa saja, ditulis hanya admin.
--
-- Kebijakan tulis dibatasi "to authenticated" bukan sekadar demi kerapian:
-- tanpa itu, permintaan anon ikut mengevaluasi adalah_admin() sehingga
-- peran anon terpaksa diberi izin menjalankannya.
create policy "alat_baca_publik" on public.alat for select using (true);

-- Kebijakan di atas membuka seluruh BARIS alat untuk umum, dan itu memang
-- disengaja: katalog alat adalah halaman publik. Tetapi RLS bekerja pada
-- tingkat baris, bukan kolom, sehingga tanpa pengaturan di bawah harga
-- perolehan, sumber dana, nomor seri, dan tahun perolehan ikut terbaca oleh
-- siapa pun yang memakai anon key langsung — melewati penyaringan kolom yang
-- sudah ada di backend. Temuan ini berasal dari pengujian OWASP WSTG.
--
-- Hak tingkat tabel harus dicabut LEBIH DULU: mencabut hak kolom satu per
-- satu tidak berpengaruh selama hak select tingkat tabel masih dipegang,
-- karena hak yang lebih luas menang.
--
-- Petugas lab tetap melihat seluruh kolom: backend memakai service_role key,
-- yang tidak terpengaruh pencabutan ini.
revoke select on public.alat from anon, authenticated;

-- Daftar ini sengaja sama persis dengan KOLOM_PUBLIK di
-- backend/src/routes/alat.js, supaya hanya ada satu pengertian
-- "kolom publik" dan keduanya tidak bisa berbeda diam-diam.
grant select (
  id, kode_alat, nama_alat, kategori_id, ruangan_id,
  jumlah_baik, jumlah_rusak, jumlah_tidak_layak, jumlah_total, jumlah_tersedia,
  merk_tipe, boleh_dipinjam, foto_url, deskripsi
) on public.alat to anon, authenticated;
create policy "alat_tulis_admin" on public.alat for all to authenticated
  using (public.adalah_admin()) with check (public.adalah_admin());

create policy "identitas_baca_publik" on public.identitas_sekolah for select using (true);
create policy "identitas_tulis_admin" on public.identitas_sekolah for all to authenticated
  using (public.adalah_admin()) with check (public.adalah_admin());

create policy "ruangan_baca_publik" on public.ruangan for select using (true);
create policy "ruangan_tulis_admin" on public.ruangan for all to authenticated
  using (public.adalah_admin()) with check (public.adalah_admin());

create policy "kategori_baca_publik" on public.kategori for select using (true);
create policy "kategori_tulis_admin" on public.kategori for all to authenticated
  using (public.adalah_admin()) with check (public.adalah_admin());

-- Profil: admin boleh membaca daftar admin; perubahan hanya lewat backend.
create policy "profil_baca_admin" on public.profil for select to authenticated
  using (id = auth.uid() or public.adalah_admin());

-- Peminjaman & log: hanya bisa dibaca admin, dan tidak ada kebijakan tulis
-- sama sekali — semua penulisan harus lewat backend yang sudah memvalidasi.
-- Data peminjaman memuat nama dan nomor HP guru, jadi jangan dibuka publik.
-- Guru hanya boleh melihat riwayat peminjamannya sendiri, bukan milik
-- orang lain. Dua kebijakan select pada satu tabel bersifat ATAU, jadi
-- admin tetap melihat semuanya lewat kebijakan di atas.
create policy "peminjaman_baca_admin" on public.peminjaman for select to authenticated
  using (public.adalah_admin());
create policy "peminjaman_baca_sendiri" on public.peminjaman for select to authenticated
  using (guru_id = auth.uid());
create policy "log_baca_admin" on public.log_aktivitas for select to authenticated
  using (public.adalah_admin());
create policy "penggantian_baca_admin" on public.penggantian for select to authenticated
  using (public.adalah_admin());
-- Guru boleh melihat penggantian atas peminjamannya sendiri, supaya tahu
-- tanggungannya sudah tercatat lunas.
create policy "penggantian_baca_sendiri" on public.penggantian for select to authenticated
  using (exists (
    select 1 from public.peminjaman p
     where p.id = penggantian.peminjaman_id and p.guru_id = auth.uid()
  ));

-- ============================================================
-- PENYIMPANAN FOTO ALAT (Supabase Storage)
--
-- Batas ukuran dan jenis berkas sengaja dipasang di tingkat bucket agar
-- dipaksakan Supabase sendiri. Pemeriksaan di browser tetap ada, tapi itu
-- hanya demi pesan yang ramah — bukan pengaman.
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'foto-alat',
  'foto-alat',
  true,
  2097152,  -- 2 MB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "foto_alat_baca_publik" on storage.objects;
drop policy if exists "foto_alat_unggah_admin" on storage.objects;
drop policy if exists "foto_alat_ubah_admin" on storage.objects;
drop policy if exists "foto_alat_hapus_admin" on storage.objects;

-- Foto tampil di katalog publik, jadi boleh dibaca siapa saja.
create policy "foto_alat_baca_publik" on storage.objects for select
  using (bucket_id = 'foto-alat');

-- Hanya admin aktif yang boleh mengunggah, mengganti, dan menghapus.
create policy "foto_alat_unggah_admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'foto-alat' and public.adalah_admin());

create policy "foto_alat_ubah_admin" on storage.objects for update to authenticated
  using (bucket_id = 'foto-alat' and public.adalah_admin())
  with check (bucket_id = 'foto-alat' and public.adalah_admin());

create policy "foto_alat_hapus_admin" on storage.objects for delete to authenticated
  using (bucket_id = 'foto-alat' and public.adalah_admin());

-- ============================================================
-- DATA AWAL
--
-- Memakai "where not exists", bukan "on conflict". Berkas ini juga
-- dijalankan ulang di atas database hasil migrasi, dan di sana tabel
-- ruangan/kategori mungkin belum punya batasan unik yang dibutuhkan
-- "on conflict" — perintahnya akan gagal, bukan sekadar dilewati.
-- ============================================================
insert into public.identitas_sekolah (tunggal)
select true
 where not exists (select 1 from public.identitas_sekolah);

insert into public.ruangan (nama_ruangan, keterangan)
select v.nama, v.ket
  from (values
    ('Lab Komputer', 'Ruang laboratorium komputer'),
    ('Lab IPA', 'Ruang laboratorium IPA'),
    ('Gudang Inventaris', 'Penyimpanan alat cadangan')
  ) as v(nama, ket)
 where not exists (select 1 from public.ruangan r where r.nama_ruangan = v.nama);

insert into public.kategori (nama_kategori)
select v.nama
  from (values
    ('Perangkat Komputer'),
    ('Jaringan & Multimedia'),
    ('Alat Peraga IPA'),
    ('Alat Ukur'),
    ('Alat Gelas & Bahan'),
    ('Mebelair Lab')
  ) as v(nama)
 where not exists (select 1 from public.kategori k where k.nama_kategori = v.nama);
