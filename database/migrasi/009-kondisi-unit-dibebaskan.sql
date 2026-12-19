-- ===========================================================================
-- Migrasi 009 — Kondisi unit yang dibebaskan dari tanggungan
-- ---------------------------------------------------------------------------
-- Pembebasan tanggungan dan "tidak layak pakai" bukan hal yang sama, jadi
-- petugas yang menentukan. Unit yang rusak karena pemakaian wajar tetap masuk
-- rusak meski tidak ditagihkan — ia masih pantas diperbaiki. Unit yang
-- dibebaskan karena alatnya memang sudah uzur masuk tidak layak pakai.
--
-- Bawaannya 'rusak', bukan 'tidak_layak': tanpa penyebutan, perilakunya sama
-- persis seperti sebelum migrasi ini.
-- ===========================================================================

drop function if exists public.catat_pengembalian(uuid, integer, integer, uuid, text,
                                                  integer, integer, text, text);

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

  t_rusak  := coalesce(p_tanggungan_rusak, n_rusak);
  t_hilang := coalesce(p_tanggungan_hilang, n_hilang);

  if t_rusak > n_rusak or t_hilang > n_hilang or t_rusak < 0 or t_hilang < 0 then
    raise exception 'TANGGUNGAN_TIDAK_WAJAR';
  end if;

  kondisi := coalesce(nullif(btrim(coalesce(p_kondisi_bebas, '')), ''), 'rusak');
  if kondisi not in ('rusak', 'tidak_layak') then
    raise exception 'KONDISI_TIDAK_DIKENAL';
  end if;

  -- Hanya unit yang DIBEBASKAN yang boleh pindah ke tidak layak pakai. Unit
  -- yang tetap ditagihkan harus berada di jumlah_rusak, karena di sanalah
  -- catat_penggantian mengambilnya saat barang pengganti datang.
  ke_tidak_layak := case when kondisi = 'tidak_layak' then n_rusak - t_rusak else 0 end;

  tgl_kembali := greatest((now() at time zone 'Asia/Jakarta')::date, v.tanggal_pinjam);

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
     set jumlah_baik        = jumlah_baik - (n_rusak + n_hilang),
         jumlah_rusak       = jumlah_rusak + (n_rusak - ke_tidak_layak),
         jumlah_tidak_layak = jumlah_tidak_layak + ke_tidak_layak
   where id = v.alat_id;
end;
$fn$;

revoke all on function public.catat_pengembalian(uuid, integer, integer, uuid, text,
                                                 integer, integer, text, text, text)
  from public, anon, authenticated;
