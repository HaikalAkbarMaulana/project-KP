import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check, X, PackageCheck, PackageOpen, Search, Download, Phone, AlertTriangle, Trash2,
  MessageCircle, Plus, Pencil, QrCode,
} from 'lucide-react';

import { api, keQuery } from '../../lib/api';
import { useAmbilData } from '../../hooks/useAmbilData';
import { useTundaNilai } from '../../hooks/useTundaNilai';
import {
  STATUS_LABEL, STATUS_WARNA, angka, tanggalSingkat, sisaHari, tanggalHariIni,
} from '../../lib/format';
import { tautanWhatsApp } from '../../lib/whatsapp';
import Modal from '../../components/Modal';
import KonfirmasiHapus from '../../components/KonfirmasiHapus';
import PemindaiQR from '../../components/PemindaiQR';
import { Memuat, PesanGalat, PesanSukses, Kosong } from '../../components/Keadaan';
import { ISIAN_ANGKA } from '../../lib/isianAngka';

const PER_HALAMAN = 25;

const SARINGAN = [
  { nilai: '', label: 'Semua' },
  { nilai: 'pending', label: 'Menunggu' },
  { nilai: 'disetujui', label: 'Disetujui' },
  { nilai: 'dipinjam', label: 'Sedang Dipinjam' },
  { nilai: 'dikembalikan', label: 'Sudah Kembali' },
  { nilai: 'ditolak', label: 'Ditolak' },
];

/** Aksi yang tersedia untuk tiap status, sejalan dengan aturan di backend. */
const AKSI_PER_STATUS = {
  pending: [
    { status: 'disetujui', label: 'Setujui', ikon: Check, gaya: 'hover:bg-brand-50 hover:text-brand-700' },
    { status: 'ditolak', label: 'Tolak', ikon: X, gaya: 'hover:bg-rose-50 hover:text-rose-600', mintaCatatan: true },
  ],
  disetujui: [
    { status: 'dipinjam', label: 'Tandai diambil', ikon: PackageOpen, gaya: 'hover:bg-sky-50 hover:text-sky-700' },
    { status: 'dibatalkan', label: 'Batalkan', ikon: X, gaya: 'hover:bg-rose-50 hover:text-rose-600', mintaCatatan: true },
  ],
  dipinjam: [
    {
      status: 'dikembalikan', label: 'Catat pengembalian', ikon: PackageCheck,
      gaya: 'hover:bg-slate-100 hover:text-ink-900', mintaRincian: true,
    },
  ],
};

export default function DataPeminjaman() {
  const [paramUrl, setParamUrl] = useSearchParams();
  const status = paramUrl.get('status') || '';
  const hanyaTerlambat = paramUrl.get('terlambat') === '1';

  const [pencarian, setPencarian] = useState('');
  const [halaman, setHalaman] = useState(1);
  const [aksiTertunda, setAksiTertunda] = useState(null);
  const [akanDihapus, setAkanDihapus] = useState(null);
  const [formCatat, setFormCatat] = useState(false);
  const [pengembalian, setPengembalian] = useState(null);
  const [sedangDibetulkan, setSedangDibetulkan] = useState(null);
  const [dari, setDari] = useState('');
  const [sampai, setSampai] = useState('');
  const [pesanSukses, setPesanSukses] = useState('');
  const [pesanUnduh, setPesanUnduh] = useState('');
  const [galatAksi, setGalatAksi] = useState('');

  const kataKunci = useTundaNilai(pencarian);

  const path = useMemo(
    () => `/peminjaman${keQuery({
      status,
      terlambat: hanyaTerlambat ? '1' : '',
      q: kataKunci,
      dari,
      sampai,
      halaman,
      per_halaman: PER_HALAMAN,
    })}`,
    [status, hanyaTerlambat, kataKunci, dari, sampai, halaman]
  );

  const { data, memuat, galat, muatUlang } = useAmbilData(path);
  const daftar = data?.data ?? [];
  const total = data?.halaman?.total ?? 0;
  const totalHalaman = Math.max(Math.ceil(total / PER_HALAMAN), 1);

  function pilihSaringan(nilai) {
    setParamUrl(nilai ? { status: nilai } : {});
    setHalaman(1);
  }

  /**
   * Menyalurkan satu aksi ke tempat yang tepat: sebagian perlu dialog dulu
   * (alasan penolakan, rincian pengembalian), sisanya langsung dikirim.
   * Dipakai bersama oleh tampilan kartu dan tampilan tabel.
   */
  function bukaAksi(item, aksi) {
    if (aksi.mintaRincian) setPengembalian(item);
    else if (aksi.mintaCatatan) setAksiTertunda({ item, aksi });
    else jalankanAksi(item, aksi);
  }

  async function jalankanAksi(item, aksi, catatan) {
    setGalatAksi('');
    try {
      await api.patch(`/peminjaman/${item.id}/status`, {
        status: aksi.status,
        ...(catatan ? { catatan_admin: catatan } : {}),
      });
      muatUlang();
    } catch (err) {
      setGalatAksi(err.message);
    }
  }

  async function unduhLaporan() {
    setPesanUnduh('');
    try {
      await api.unduh(`/laporan/peminjaman.csv${keQuery({ status })}`, 'riwayat-peminjaman.csv');
    } catch (err) {
      setPesanUnduh(err.message);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-bold text-ink-900">Peminjaman</h1>
          <p className="text-sm text-slate-500">
            {angka(total)} pengajuan{hanyaTerlambat ? ' yang terlambat dikembalikan' : ''}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 self-start">
          <button
            type="button" onClick={unduhLaporan}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download size={16} /> Unduh CSV
          </button>
          <button
            type="button" onClick={() => setFormCatat(true)}
            className="flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-600"
          >
            <Plus size={18} /> Catat Peminjaman
          </button>
        </div>
      </div>

      <PesanGalat pesan={pesanUnduh} />
      <PesanGalat pesan={galatAksi} />
      <PesanSukses pesan={pesanSukses} />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {SARINGAN.map((s) => (
            <button
              key={s.nilai || 'semua'}
              type="button"
              onClick={() => pilihSaringan(s.nilai)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                status === s.nilai && !hanyaTerlambat
                  ? 'bg-ink-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {s.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { setParamUrl({ terlambat: '1' }); setHalaman(1); }}
            className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              hanyaTerlambat
                ? 'bg-rose-600 text-white'
                : 'border border-rose-200 bg-white text-rose-600 hover:bg-rose-50'
            }`}
          >
            <AlertTriangle size={14} /> Terlambat
          </button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row lg:w-auto">
          <div className="relative lg:w-64">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={pencarian}
              onChange={(e) => { setPencarian(e.target.value); setHalaman(1); }}
              placeholder="Cari guru, alat, atau kode..."
              aria-label="Cari peminjaman"
              className="input pl-9"
            />
          </div>

          <div className="flex items-center gap-1">
            <input
              type="date" value={dari} aria-label="Dipinjam dari tanggal"
              onChange={(e) => { setDari(e.target.value); setHalaman(1); }}
              className="input w-auto" title="Tanggal pinjam dari"
            />
            <span className="text-slate-400">–</span>
            <input
              type="date" value={sampai} min={dari} aria-label="Dipinjam sampai tanggal"
              onChange={(e) => { setSampai(e.target.value); setHalaman(1); }}
              className="input w-auto" title="Tanggal pinjam sampai"
            />
            {(dari || sampai) && (
              <button
                type="button"
                onClick={() => { setDari(''); setSampai(''); setHalaman(1); }}
                title="Kosongkan rentang tanggal"
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-ink-900"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>
      </div>

      <PesanGalat pesan={galat} onCobaLagi={muatUlang} />

      {galat ? null : memuat ? (
        <Memuat />
      ) : daftar.length === 0 ? (
        <Kosong
          judul="Tidak ada pengajuan"
          keterangan="Pengajuan dari guru akan muncul di sini begitu dikirim lewat halaman publik."
        />
      ) : (
        <>
          {/* Tujuh kolom tidak muat di layar HP. Dulu tabelnya dipaksa selebar
              900px di dalam kotak yang bisa digeser, akibatnya di HP kolom
              Alat sampai Aksi terpotong dan petugas harus menggeser ke samping
              untuk sekadar menyetujui satu pengajuan. Sekarang data yang sama
              disusun sebagai kartu di layar sempit, dan tabel hanya dipakai
              mulai lebar lg ke atas. Keduanya memanggil komponen isi yang
              sama, jadi tidak ada tampilan yang ketinggalan saat diubah. */}
          <div className="grid gap-3 lg:hidden">
            {daftar.map((item) => (
              <KartuPeminjaman
                key={item.id}
                item={item}
                onAksi={(aksi) => bukaAksi(item, aksi)}
                onHapus={() => setAkanDihapus(item)}
                onBetulkan={() => setSedangDibetulkan(item)}
              />
            ))}
          </div>

          {/* min-w tetap dipertahankan: di laptop 1024px sidebar admin
              memakan ~256px, dan tujuh kolom yang dipaksa muat di sisanya
              akan berdesakan. Di lebar itu menggeser tabel ke samping masih
              wajar — yang tidak wajar adalah melakukannya di layar HP, dan
              layar HP kini memakai kartu. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm lg:block">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-5 py-3">Kode</th>
                  <th className="px-5 py-3">Peminjam</th>
                  <th className="px-5 py-3">Alat</th>
                  <th className="px-5 py-3 text-center">Jumlah</th>
                  <th className="px-5 py-3">Jadwal</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {daftar.map((item) => (
                  <BarisPeminjaman
                    key={item.id}
                    item={item}
                    onAksi={(aksi) => bukaAksi(item, aksi)}
                    onHapus={() => setAkanDihapus(item)}
                    onBetulkan={() => setSedangDibetulkan(item)}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {totalHalaman > 1 && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-slate-500">Halaman {halaman} dari {totalHalaman}</p>
              <div className="flex gap-2">
                <button
                  type="button" onClick={() => setHalaman((h) => h - 1)} disabled={halaman <= 1}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <button
                  type="button" onClick={() => setHalaman((h) => h + 1)} disabled={halaman >= totalHalaman}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <FormBetulkan
        item={sedangDibetulkan}
        onTutup={() => setSedangDibetulkan(null)}
        onSimpan={(pesan) => {
          setSedangDibetulkan(null);
          setPesanSukses(pesan);
          muatUlang();
        }}
      />

      <DialogPengembalian
        item={pengembalian}
        onTutup={() => setPengembalian(null)}
        onSelesai={(pesan) => {
          setPengembalian(null);
          setPesanSukses(pesan);
          muatUlang();
        }}
      />

      <FormCatatPeminjaman
        terbuka={formCatat}
        onTutup={() => setFormCatat(false)}
        onSimpan={(pesan) => {
          setFormCatat(false);
          setPesanSukses(pesan);
          muatUlang();
        }}
      />

      <KonfirmasiHapus
        terbuka={!!akanDihapus}
        judul="Hapus data peminjaman"
        keterangan={
          akanDihapus
            ? `Pengajuan ${akanDihapus.kode_peminjaman} atas nama ${akanDihapus.nama_peminjam} ` +
              `untuk "${akanDihapus.alat?.nama_alat}" akan dihapus permanen, berikut identitas ` +
              'peminjamnya. Baris ini juga akan hilang dari laporan CSV dan grafik dashboard.'
            : ''
        }
        onTutup={() => setAkanDihapus(null)}
        onKonfirmasi={async () => {
          await api.delete(`/peminjaman/${akanDihapus.id}`);
          muatUlang();
        }}
      />

      <DialogCatatan
        tertunda={aksiTertunda}
        onTutup={() => setAksiTertunda(null)}
        onKirim={async (catatan) => {
          await jalankanAksi(aksiTertunda.item, aksiTertunda.aksi, catatan);
          setAksiTertunda(null);
        }}
      />
    </div>
  );
}

/** Keadaan turunan satu pengajuan. Dihitung sekali, dipakai kartu dan tabel. */
function keadaanPengajuan(item) {
  const sisa = sisaHari(item.tanggal_rencana_kembali);
  return {
    sisa,
    terlambat: item.status === 'dipinjam' && sisa < 0,
    aksi: AKSI_PER_STATUS[item.status] ?? [],
    // Harus sama dengan aturan di backend dan di trigger database.
    menahanStok: ['disetujui', 'dipinjam'].includes(item.status),
    tautanWa: tautanWhatsApp(item),
  };
}

function IdentitasPeminjam({ item, tautanWa }) {
  return (
    <>
      <p className="break-words font-medium text-ink-900">{item.nama_peminjam}</p>
      <p className="break-words text-xs text-slate-400">
        {[item.mapel, item.nip_peminjam].filter(Boolean).join(' · ') || '—'}
      </p>
      {item.no_hp && (
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <a
            href={`tel:${item.no_hp.replace(/[^0-9+]/g, '')}`}
            className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline"
          >
            <Phone size={11} /> {item.no_hp}
          </a>

          {/* Membuka WhatsApp dengan pesan sudah terisi sesuai statusnya.
              Nomor HP-nya memang sudah terkumpul saat pengajuan, jadi
              tidak perlu layanan pengirim pesan berbayar — petugas
              tinggal menekan kirim. */}
          {tautanWa && (
            <a
              href={tautanWa}
              target="_blank"
              rel="noreferrer"
              title="Kirim pesan WhatsApp sesuai status pengajuan"
              className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-xs font-semibold text-brand-700 hover:bg-brand-100"
            >
              <MessageCircle size={11} /> WhatsApp
            </a>
          )}
        </div>
      )}
    </>
  );
}

function LencanaStatus({ item }) {
  return (
    <span
      className={`inline-block shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${STATUS_WARNA[item.status]}`}
    >
      {STATUS_LABEL[item.status]}
    </span>
  );
}

function CatatanSelisih({ item }) {
  const adaSelisih = item.jumlah_kembali_rusak > 0 || item.jumlah_hilang > 0;

  // Sisa tanggungan dihitung dari baris penggantian yang sudah tercatat,
  // bukan disimpan sebagai angka tersendiri — angka turunan yang disimpan
  // cepat atau lambat menyimpang dari sumbernya.
  const sudah = { rusak: 0, hilang: 0 };
  for (const g of item.penggantian ?? []) sudah[g.jenis] += g.jumlah;
  const sisaGanti =
    Math.max(0, (item.tanggungan_rusak ?? 0) - sudah.rusak) +
    Math.max(0, (item.tanggungan_hilang ?? 0) - sudah.hilang);

  if (!adaSelisih && item.status !== 'dikembalikan') return null;

  return (
    <div className="mt-1 space-y-0.5">
      {adaSelisih && (
        <p className="text-xs font-medium text-amber-600">
          {[
            item.jumlah_kembali_rusak > 0 ? `${item.jumlah_kembali_rusak} rusak` : null,
            item.jumlah_hilang > 0 ? `${item.jumlah_hilang} hilang` : null,
          ].filter(Boolean).join(', ')}
          {sisaGanti > 0 && (
            <span className="text-slate-500"> · {sisaGanti} menunggu pengganti</span>
          )}
        </p>
      )}
      {item.status === 'dikembalikan' && (
        <p className="text-xs text-slate-400">
          {item.verifikasi_kembali === 'pindai'
            ? 'Alat diverifikasi lewat pindaian QR'
            : item.verifikasi_kembali === 'ketik'
              ? 'Alat diverifikasi lewat kode yang diketik'
              : 'Tanpa verifikasi alat'}
        </p>
      )}
    </div>
  );
}

function Jadwal({ item, terlambat, sisa }) {
  return (
    <>
      <p>{tanggalSingkat(item.tanggal_pinjam)} → {tanggalSingkat(item.tanggal_rencana_kembali)}</p>
      {terlambat && (
        <p className="text-xs font-semibold text-rose-600">Telat {Math.abs(sisa)} hari</p>
      )}
      {item.tanggal_kembali_aktual && (
        <p className="text-xs text-slate-400">Kembali {tanggalSingkat(item.tanggal_kembali_aktual)}</p>
      )}
    </>
  );
}

/**
 * Tombol aksi satu pengajuan.
 *
 * Di tabel tombolnya cukup ikon karena kolomnya sempit dan ada tooltip.
 * Di kartu HP tidak ada tooltip dan jari butuh sasaran yang lebih besar,
 * jadi `berlabel` menampilkan teksnya sekalian.
 */
function TombolAksi({ aksi, menahanStok, onAksi, onHapus, onBetulkan, berlabel = false }) {
  const kelasIkon = berlabel ? 'rounded-lg p-3' : 'rounded-lg p-2';

  return (
    <div className={`flex flex-wrap items-center gap-1 ${berlabel ? '' : 'justify-end'}`}>
      {aksi.map((a) => (
        <button
          key={a.status}
          type="button"
          title={a.label}
          onClick={() => onAksi(a)}
          className={
            berlabel
              ? `inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-600 ${a.gaya}`
              : `rounded-lg p-2 text-slate-500 ${a.gaya}`
          }
        >
          <a.ikon size={16} />
          {berlabel ? a.label : <span className="sr-only">{a.label}</span>}
        </button>
      ))}

      <div className={`flex gap-1 ${berlabel ? 'ml-auto' : ''}`}>
        <button
          type="button"
          onClick={onBetulkan}
          title="Betulkan data pengajuan"
          className={`${kelasIkon} text-slate-400 hover:bg-slate-100 hover:text-brand-700`}
        >
          <Pencil size={16} />
          <span className="sr-only">Betulkan data pengajuan</span>
        </button>

        {/* Baris yang sedang menahan stok tidak boleh dihapus: alatnya
            masih di tangan guru, dan menghapusnya akan membuat catatan
            stok menyatakan tersedia padahal tidak. */}
        <button
          type="button"
          onClick={onHapus}
          disabled={menahanStok}
          title={
            menahanStok
              ? 'Catat pengembalian atau batalkan dulu sebelum menghapus'
              : 'Hapus data peminjaman'
          }
          className={`${kelasIkon} text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30`}
        >
          <Trash2 size={16} />
          <span className="sr-only">Hapus data peminjaman</span>
        </button>
      </div>
    </div>
  );
}

/** Satu pengajuan sebagai kartu — dipakai di layar HP dan tablet sempit. */
function KartuPeminjaman({ item, onAksi, onHapus, onBetulkan }) {
  const { sisa, terlambat, aksi, menahanStok, tautanWa } = keadaanPengajuan(item);

  return (
    <article
      className={`rounded-2xl border p-4 shadow-sm ${
        terlambat ? 'border-rose-200 bg-rose-50/60' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="break-all font-mono text-xs text-slate-500">{item.kode_peminjaman}</p>
        <LencanaStatus item={item} />
      </div>

      <div className="mt-2">
        <IdentitasPeminjam item={item} tautanWa={tautanWa} />
      </div>

      <dl className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-sm">
        <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-xs uppercase tracking-wide text-slate-400">Alat</dt>
          <dd className="min-w-0 flex-1">
            <p className="break-words text-slate-700">
              {item.alat?.nama_alat}
              <span className="font-semibold text-ink-900"> · {item.jumlah} unit</span>
            </p>
            {item.keperluan && (
              <p className="break-words text-xs text-slate-400">{item.keperluan}</p>
            )}
          </dd>
        </div>

        <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-xs uppercase tracking-wide text-slate-400">Jadwal</dt>
          <dd className="min-w-0 flex-1 text-slate-600">
            <Jadwal item={item} terlambat={terlambat} sisa={sisa} />
            <CatatanSelisih item={item} />
          </dd>
        </div>

        {item.catatan_admin && (
          <div className="flex gap-3">
            <dt className="w-14 shrink-0 text-xs uppercase tracking-wide text-slate-400">Catatan</dt>
            <dd className="min-w-0 flex-1 break-words text-xs text-slate-500">{item.catatan_admin}</dd>
          </div>
        )}
      </dl>

      <div className="mt-3 border-t border-slate-100 pt-3">
        <TombolAksi
          aksi={aksi}
          menahanStok={menahanStok}
          onAksi={onAksi}
          onHapus={onHapus}
          onBetulkan={onBetulkan}
          berlabel
        />
      </div>
    </article>
  );
}

/** Satu pengajuan sebagai baris tabel — dipakai mulai lebar lg ke atas. */
function BarisPeminjaman({ item, onAksi, onHapus, onBetulkan }) {
  const { sisa, terlambat, aksi, menahanStok, tautanWa } = keadaanPengajuan(item);

  return (
    <tr className={terlambat ? 'bg-rose-50/50' : 'hover:bg-slate-50'}>
      <td className="px-5 py-3 font-mono text-xs text-slate-500">{item.kode_peminjaman}</td>

      <td className="px-5 py-3">
        <IdentitasPeminjam item={item} tautanWa={tautanWa} />
      </td>

      <td className="px-5 py-3">
        <p className="text-slate-700">{item.alat?.nama_alat}</p>
        <p className="text-xs text-slate-400">{item.keperluan}</p>
      </td>

      <td className="px-5 py-3 text-center text-slate-600">{item.jumlah}</td>

      <td className="px-5 py-3 text-slate-600">
        <Jadwal item={item} terlambat={terlambat} sisa={sisa} />
      </td>

      <td className="px-5 py-3">
        <LencanaStatus item={item} />
        <CatatanSelisih item={item} />

        {item.catatan_admin && (
          <p className="mt-1 max-w-[180px] truncate text-xs text-slate-400" title={item.catatan_admin}>
            {item.catatan_admin}
          </p>
        )}
      </td>

      <td className="px-5 py-3">
        <TombolAksi
          aksi={aksi}
          menahanStok={menahanStok}
          onAksi={onAksi}
          onHapus={onHapus}
          onBetulkan={onBetulkan}
        />
      </td>
    </tr>
  );
}

/**
 * Membetulkan data pengajuan yang salah ketik.
 *
 * Jumlah dan tanggal hanya bisa diubah selama peminjamannya masih
 * berjalan — setelah dikembalikan, angkanya sudah terikat dengan catatan
 * rusak/hilang. Alat yang dipinjam tidak bisa diganti sama sekali:
 * menukar alat sama saja peminjaman yang berbeda.
 */
function FormBetulkan({ item, onTutup, onSimpan }) {
  const [form, setForm] = useState({});
  const [galat, setGalat] = useState('');
  const [menyimpan, setMenyimpan] = useState(false);
  const [idTerakhir, setIdTerakhir] = useState(null);

  const penanda = item?.id ?? null;
  if (penanda !== idTerakhir) {
    setIdTerakhir(penanda);
    setGalat('');
    setForm(item ? {
      nama_peminjam: item.nama_peminjam ?? '',
      nip_peminjam: item.nip_peminjam ?? '',
      mapel: item.mapel ?? '',
      no_hp: item.no_hp ?? '',
      keperluan: item.keperluan ?? '',
      jumlah: item.jumlah ?? 1,
      tanggal_pinjam: item.tanggal_pinjam ?? '',
      tanggal_rencana_kembali: item.tanggal_rencana_kembali ?? '',
    } : {});
  }

  if (!item) return <Modal terbuka={false} judul="" onTutup={onTutup} />;

  const masihBerjalan = ['pending', 'disetujui', 'dipinjam'].includes(item.status);

  function ubah(kunci) {
    return (e) => setForm((f) => ({ ...f, [kunci]: e.target.value }));
  }

  async function simpan(e) {
    e.preventDefault();
    setGalat('');
    setMenyimpan(true);

    // Jumlah dan tanggal hanya dikirim bila memang masih boleh diubah,
    // supaya backend tidak menolak permintaan yang sebenarnya cuma
    // membetulkan nama.
    const kirim = masihBerjalan ? { ...form, jumlah: Number(form.jumlah) } : {
      nama_peminjam: form.nama_peminjam,
      nip_peminjam: form.nip_peminjam,
      mapel: form.mapel,
      no_hp: form.no_hp,
      keperluan: form.keperluan,
    };

    try {
      const res = await api.put(`/peminjaman/${item.id}`, kirim);
      onSimpan(res.pesan || 'Data diperbarui.');
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMenyimpan(false);
    }
  }

  return (
    <Modal terbuka judul="Betulkan data pengajuan" onTutup={onTutup} lebar="max-w-2xl">
      <form onSubmit={simpan} className="space-y-4">
        <p className="text-sm text-slate-600">
          <span className="font-mono text-xs">{item.kode_peminjaman}</span> ·{' '}
          {item.alat?.nama_alat}
        </p>

        <PesanGalat pesan={galat} />

        <div className="grid gap-4 sm:grid-cols-2">
          <IsianCatat label="Nama peminjam" wajib>
            <input required maxLength={120} value={form.nama_peminjam}
              onChange={ubah('nama_peminjam')} className="input" />
          </IsianCatat>
          <IsianCatat label="Nomor HP" wajib>
            <input required type="tel" maxLength={20} value={form.no_hp}
              onChange={ubah('no_hp')} className="input" />
          </IsianCatat>
          <IsianCatat label="NIP / NUPTK">
            <input maxLength={30} value={form.nip_peminjam}
              onChange={ubah('nip_peminjam')} className="input" />
          </IsianCatat>
          <IsianCatat label="Mata pelajaran">
            <input maxLength={80} value={form.mapel} onChange={ubah('mapel')} className="input" />
          </IsianCatat>
        </div>

        <IsianCatat label="Keperluan" wajib>
          <textarea required rows={2} maxLength={500} value={form.keperluan}
            onChange={ubah('keperluan')} className="input" />
        </IsianCatat>

        {masihBerjalan ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <IsianCatat label="Jumlah" wajib>
              <input required type="number" {...ISIAN_ANGKA} min={1} value={form.jumlah}
                onChange={ubah('jumlah')} className="input" />
            </IsianCatat>
            <IsianCatat label="Tanggal pinjam" wajib>
              <input required type="date" value={form.tanggal_pinjam}
                onChange={ubah('tanggal_pinjam')} className="input" />
            </IsianCatat>
            <IsianCatat label="Rencana kembali" wajib>
              <input required type="date" min={form.tanggal_pinjam}
                value={form.tanggal_rencana_kembali}
                onChange={ubah('tanggal_rencana_kembali')} className="input" />
            </IsianCatat>
          </div>
        ) : (
          <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
            Pengajuan ini sudah selesai, jadi jumlah dan tanggalnya terkunci —
            keduanya sudah terikat dengan catatan pengembalian. Yang masih bisa
            dibetulkan hanya identitas dan keperluan.
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onTutup}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
            Batal
          </button>
          <button type="submit" disabled={menyimpan}
            className="rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
            {menyimpan ? 'Menyimpan...' : 'Simpan perbaikan'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Pencatatan pengembalian beserta rinciannya.
 *
 * Bawaannya menganggap semua kembali utuh, karena itu memang yang paling
 * sering terjadi — petugas cukup menekan Simpan. Kolom rusak dan hilang
 * baru diisi bila kenyataannya berbeda.
 */
function DialogPengembalian({ item, onTutup, onSelesai }) {
  const [kode, setKode] = useState('');
  const [metode, setMetode] = useState('ketik');
  const [pindai, setPindai] = useState(false);
  const [rusak, setRusak] = useState(0);
  const [hilang, setHilang] = useState(0);
  const [bebasRusak, setBebasRusak] = useState(0);
  const [bebasHilang, setBebasHilang] = useState(0);
  const [alasanBebas, setAlasanBebas] = useState('');
  const [kondisiBebas, setKondisiBebas] = useState('rusak');
  const [catatan, setCatatan] = useState('');
  const [galat, setGalat] = useState('');
  const [menyimpan, setMenyimpan] = useState(false);
  const [idTerakhir, setIdTerakhir] = useState(null);

  const penanda = item?.id ?? null;
  if (penanda !== idTerakhir) {
    setIdTerakhir(penanda);
    setKode(''); setMetode('ketik'); setPindai(false);
    setRusak(0); setHilang(0);
    setBebasRusak(0); setBebasHilang(0); setAlasanBebas('');
    setCatatan(''); setGalat('');
  }

  if (!item) return <Modal terbuka={false} judul="" onTutup={onTutup} />;

  const angkaRusak = Number(rusak) || 0;
  const angkaHilang = Number(hilang) || 0;
  const kembaliBaik = item.jumlah - angkaRusak - angkaHilang;
  const berlebih = kembaliBaik < 0;

  // Dibatasi di sini juga, bukan hanya di peladen: mengurangi jumlah rusak
  // setelah membebaskan sebagiannya bisa menyisakan angka pembebasan yang
  // lebih besar daripada unit rusaknya sendiri.
  const lepasRusak = Math.min(Number(bebasRusak) || 0, angkaRusak);
  const lepasHilang = Math.min(Number(bebasHilang) || 0, angkaHilang);
  const adaSelisih = angkaRusak > 0 || angkaHilang > 0;
  const adaPembebasan = lepasRusak > 0 || lepasHilang > 0;
  const tanggungan = (angkaRusak - lepasRusak) + (angkaHilang - lepasHilang);

  const alasanKurang = adaPembebasan && !alasanBebas.trim();

  function terimaPindaian(hasil) {
    setKode(hasil);
    setMetode('pindai');
    setPindai(false);
  }

  function ketikKode(e) {
    setKode(e.target.value);
    setMetode('ketik');   // diubah manual sesudah dipindai: bukan pindaian lagi
  }

  async function simpan(e) {
    e.preventDefault();
    setGalat('');
    setMenyimpan(true);
    try {
      const res = await api.patch(`/peminjaman/${item.id}/status`, {
        status: 'dikembalikan',
        ...(kode.trim()
          ? { kode_verifikasi: kode.trim(), metode_verifikasi: metode }
          : {}),
        jumlah_kembali_rusak: angkaRusak,
        jumlah_hilang: angkaHilang,
        tanggungan_rusak: angkaRusak - lepasRusak,
        tanggungan_hilang: angkaHilang - lepasHilang,
        ...(adaPembebasan
          ? { alasan_bebas_ganti: alasanBebas.trim(), kondisi_bebas: kondisiBebas }
          : {}),
        ...(catatan.trim() ? { catatan_admin: catatan.trim() } : {}),
      });
      onSelesai(res.pesan || 'Pengembalian tercatat.');
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMenyimpan(false);
    }
  }

  return (
    <>
      <Modal terbuka judul="Catat pengembalian" onTutup={onTutup} lebar="max-w-md">
        <form onSubmit={simpan} className="space-y-4">
          <p className="text-sm text-slate-600">
            <strong>{item.alat?.nama_alat}</strong> sebanyak <strong>{item.jumlah} unit</strong>,
            dipinjam {item.nama_peminjam}.
          </p>

          <PesanGalat pesan={galat} />

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="mb-1 block text-xs font-medium text-slate-600">
              Verifikasi alat <span className="font-normal text-slate-400">(opsional)</span>
            </span>
            <div className="flex gap-2">
              <input
                value={kode} onChange={ketikKode} className="input flex-1"
                placeholder="Kode alat, mis. LAB-012" maxLength={50} autoComplete="off"
              />
              <button
                type="button" onClick={() => setPindai(true)}
                className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                <QrCode className="h-4 w-4" /> Pindai
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              {kode.trim()
                ? metode === 'pindai'
                  ? 'Kode terbaca dari pindaian QR dan akan dicocokkan dengan alat yang dipinjam.'
                  : 'Kode akan dicocokkan dengan alat yang dipinjam.'
                : 'Boleh dikosongkan. Bila diisi, kode yang tidak cocok ditolak dan pengembalian ini tercatat sudah diverifikasi.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">Kembali rusak</span>
              <input
                type="number" {...ISIAN_ANGKA} min={0} max={item.jumlah} value={rusak}
                onChange={(e) => setRusak(e.target.value)} className="input"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">Tidak kembali / hilang</span>
              <input
                type="number" {...ISIAN_ANGKA} min={0} max={item.jumlah} value={hilang}
                onChange={(e) => setHilang(e.target.value)} className="input"
              />
            </label>
          </div>

          {adaSelisih && !berlebih && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-semibold text-amber-900">
                Tidak dibebankan kepada peminjam
              </p>
              <p className="mt-0.5 text-xs text-amber-800">
                Isi hanya bila kerusakan bukan akibat pemakaian peminjam — misalnya
                komputer yang memang sudah uzur. Sisanya menjadi tanggungan penggantian.
              </p>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs text-amber-900">
                    Dari {angkaRusak} rusak
                  </span>
                  <input
                    type="number" {...ISIAN_ANGKA} min={0} max={angkaRusak}
                    value={bebasRusak} disabled={angkaRusak === 0}
                    onChange={(e) => setBebasRusak(e.target.value)}
                    className="input disabled:bg-slate-100"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-amber-900">
                    Dari {angkaHilang} hilang
                  </span>
                  <input
                    type="number" {...ISIAN_ANGKA} min={0} max={angkaHilang}
                    value={bebasHilang} disabled={angkaHilang === 0}
                    onChange={(e) => setBebasHilang(e.target.value)}
                    className="input disabled:bg-slate-100"
                  />
                </label>
              </div>
              {adaPembebasan && (
                <>
                  <label className="mt-2 block">
                    <span className="mb-1 block text-xs text-amber-900">
                      Alasan <span className="text-rose-500">*</span>
                    </span>
                    <input
                      value={alasanBebas} maxLength={300}
                      onChange={(e) => setAlasanBebas(e.target.value)}
                      className="input" placeholder="Contoh: komputer sudah uzur, rusak karena usia"
                    />
                  </label>
                  {lepasRusak > 0 && (
                    <label className="mt-2 block">
                      <span className="mb-1 block text-xs text-amber-900">
                        {lepasRusak} unit rusak yang dibebaskan dicatat sebagai
                      </span>
                      <select
                        value={kondisiBebas}
                        onChange={(e) => setKondisiBebas(e.target.value)}
                        className="input"
                      >
                        <option value="rusak">Rusak — masih pantas diperbaiki</option>
                        <option value="tidak_layak">
                          Tidak layak pakai — diusulkan penghapusan
                        </option>
                      </select>
                    </label>
                  )}
                </>
              )}
            </div>
          )}

          <div
            className={`rounded-xl px-4 py-3 text-sm ${
              berlebih ? 'bg-rose-50 text-rose-700' : 'bg-slate-50 text-slate-700'
            }`}
          >
            {berlebih ? (
              <>Rincian melebihi jumlah pinjaman ({item.jumlah} unit). Periksa lagi angkanya.</>
            ) : (
              <>
                Kembali dalam keadaan baik: <strong>{kembaliBaik} unit</strong>
                {angkaRusak > 0 && <> · {angkaRusak} rusak akan masuk hitungan alat rusak</>}
                {angkaHilang > 0 && <> · {angkaHilang} hilang akan mengurangi total inventaris</>}
                {tanggungan > 0 && (
                  <>
                    {' '}· <strong>{tanggungan} unit</strong> menjadi tanggungan penggantian
                  </>
                )}
              </>
            )}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">Catatan (opsional)</span>
            <textarea
              rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)}
              className="input" placeholder="Contoh: satu gelas ukur pecah saat praktikum"
            />
          </label>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button" onClick={onTutup}
              className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="submit" disabled={menyimpan || berlebih || alasanKurang}
              className="rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
            >
              {menyimpan ? 'Menyimpan...' : 'Simpan pengembalian'}
            </button>
          </div>
        </form>
      </Modal>

      <PemindaiQR
        terbuka={pindai} onTerbaca={terimaPindaian} onTutup={() => setPindai(false)}
      />
    </>
  );
}

const FORM_CATAT_KOSONG = {
  nama_peminjam: '', nip_peminjam: '', mapel: '', no_hp: '',
  alat_id: '', jumlah: 1, keperluan: '',
  tanggal_pinjam: tanggalHariIni(), tanggal_rencana_kembali: '',
  status: 'dipinjam',
};

/**
 * Pencatatan peminjaman oleh petugas lab untuk guru yang datang langsung.
 *
 * Bedanya dengan form publik: statusnya bisa langsung "dipinjam" karena
 * alatnya diserahkan saat itu juga, dan tanggal pinjam boleh mundur karena
 * petugas kadang baru sempat mencatat kejadian kemarin.
 */
function FormCatatPeminjaman({ terbuka, onTutup, onSimpan }) {
  // Seluruh alat diambil, bukan hanya yang tersedia, supaya penelusuran
  // kode bisa membedakan "kode tidak ada" dari "kodenya benar tetapi
  // stoknya habis". Daftar pilihan di bawahnya tetap hanya yang tersedia.
  //
  // Batas per_halaman di API adalah 200, sedangkan inventaris sekolah saat
  // ini 107 alat. Kalau kelak melewati 200, penelusuran kode di sini tidak
  // lagi menjangkau semuanya dan perlu diubah menjadi pencarian ke server.
  const { data: dataAlat, memuat: memuatAlat } = useAmbilData('/alat?per_halaman=200', {
    aktif: terbuka,
  });
  const semuaAlat = dataAlat?.data ?? [];
  const daftarAlat = semuaAlat.filter((a) => a.boleh_dipinjam && a.jumlah_tersedia > 0);
  const alatTerpotong = (dataAlat?.halaman?.total ?? 0) > semuaAlat.length;

  // Nama guru dipilih dari akun yang terdaftar supaya ejaannya seragam,
  // tetapi tetap boleh diketik sendiri: guru yang belum punya akun pun
  // harus bisa dicatat, dan itu memang tujuan form ini sejak awal.
  const { data: dataGuru } = useAmbilData('/admin/guru', { aktif: terbuka });
  const daftarGuru = (dataGuru?.data ?? []).filter((g) => g.aktif);

  const [form, setForm] = useState(FORM_CATAT_KOSONG);
  const [kode, setKode] = useState('');
  const [idDariDaftar, setIdDariDaftar] = useState('');
  const [menyimpan, setMenyimpan] = useState(false);
  const [galat, setGalat] = useState('');
  const [pernahTerbuka, setPernahTerbuka] = useState(false);

  if (terbuka !== pernahTerbuka) {
    setPernahTerbuka(terbuka);
    if (terbuka) {
      setForm(FORM_CATAT_KOSONG); setKode(''); setIdDariDaftar(''); setGalat('');
    }
  }

  // Pencocokan kode dihitung ulang pada setiap render, bukan sekali saja di
  // dalam penangan ketikan. Kalau dihitung di penangan, kode yang ditempel
  // sebelum daftar alat selesai diambil akan dinyatakan tidak ditemukan dan
  // tidak pernah diperiksa lagi walaupun datanya sudah tiba sesaat kemudian.
  // Kotak kode mendapat fokus begitu dialog terbuka, jadi tempel-secepatnya
  // justru keadaan yang paling lazim.
  const kodeBersih = kode.trim().toLowerCase();
  const alatDariKode = kodeBersih
    ? semuaAlat.find((a) => (a.kode_alat ?? '').trim().toLowerCase() === kodeBersih) ?? null
    : null;
  const alatDipilih =
    alatDariKode ?? semuaAlat.find((a) => a.id === idDariDaftar) ?? null;

  const kodeTidakKetemu = kodeBersih !== '' && !alatDariKode && !memuatAlat;
  const siapDipinjam = Boolean(
    alatDipilih && alatDipilih.boleh_dipinjam && alatDipilih.jumlah_tersedia > 0
  );

  function ubah(kunci) {
    return (e) => setForm((f) => ({ ...f, [kunci]: e.target.value }));
  }

  /** Kode ditempel atau diketik; alatnya dikenali tanpa menekan apa pun. */
  function ubahKode(e) {
    setKode(e.target.value);
    setIdDariDaftar('');
  }

  /** Alat dipilih lewat daftar nama; kotak kode ikut menyesuaikan. */
  function ubahAlatDariDaftar(e) {
    const id = e.target.value;
    setIdDariDaftar(id);
    setKode(semuaAlat.find((a) => a.id === id)?.kode_alat ?? '');
  }

  /**
   * Nama diketik atau dipilih dari daftar. Kalau persis sama dengan nama
   * guru yang terdaftar, NIP, mata pelajaran, dan nomor HP-nya ikut terisi
   * supaya petugas tidak perlu mengetik ulang dan tidak salah ketik.
   */
  function ubahNama(e) {
    const nilai = e.target.value;
    const guru = daftarGuru.find((g) => g.nama === nilai);
    setForm((f) => ({
      ...f,
      nama_peminjam: nilai,
      ...(guru
        ? {
            nip_peminjam: guru.nip ?? '',
            mapel: guru.mapel ?? '',
            no_hp: guru.no_hp ?? f.no_hp,
          }
        : {}),
    }));
  }

  // Memilih dari daftar memakai jalur yang sama dengan mengetik nama persis,
  // jadi hanya ada satu tempat yang mengisi NIP, mapel, dan nomor HP.
  function pilihGuru(e) {
    if (!e.target.value) return;
    ubahNama(e);
  }

  async function simpan(e) {
    e.preventDefault();
    // Kode boleh menunjuk alat yang stoknya habis atau yang memang tidak
    // dipinjamkan. Server menolaknya, tetapi ditahan di sini supaya
    // petugas tahu sebabnya tanpa menunggu balasan.
    if (!siapDipinjam) {
      setGalat(
        alatDipilih
          ? `"${alatDipilih.nama_alat}" tidak bisa dipinjamkan saat ini. Pilih alat lain.`
          : 'Alat belum dipilih. Isi kode alat atau pilih dari daftar nama.'
      );
      return;
    }
    setGalat('');
    setMenyimpan(true);
    try {
      const res = await api.post('/peminjaman/catat', {
        ...form,
        alat_id: alatDipilih.id,
        jumlah: Number(form.jumlah),
      });
      onSimpan(res.pesan || 'Peminjaman tercatat.');
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMenyimpan(false);
    }
  }

  return (
    <Modal terbuka={terbuka} judul="Catat Peminjaman" onTutup={onTutup} lebar="max-w-2xl">
      <form onSubmit={simpan} className="space-y-4">
        <p className="rounded-xl bg-sky-50 px-4 py-3 text-sm text-sky-900">
          Untuk guru yang datang langsung ke lab. Pengajuan ini tidak perlu
          ditinjau lagi — langsung tercatat atas nama Anda.
        </p>

        <PesanGalat pesan={galat} />

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <IsianCatat label="Kode alat" wajib>
              <input autoFocus value={kode} onChange={ubahKode} maxLength={50}
                className="input font-mono" placeholder="Tempel atau ketik kode alat" />
            </IsianCatat>
            {alatDipilih ? (
              <p className={`mt-1.5 text-xs font-medium ${
                siapDipinjam ? 'text-emerald-700' : 'text-rose-600'}`}>
                {alatDipilih.nama_alat}
                {!alatDipilih.boleh_dipinjam
                  ? ' — alat ini tidak dipinjamkan'
                  : alatDipilih.jumlah_tersedia > 0
                    ? ` — tersedia ${alatDipilih.jumlah_tersedia} unit`
                    : ' — stoknya sedang habis'}
              </p>
            ) : memuatAlat ? (
              <p className="mt-1.5 text-xs text-slate-400">Memuat daftar alat…</p>
            ) : kodeTidakKetemu ? (
              <p className="mt-1.5 text-xs text-rose-600">
                Kode tidak ditemukan. Pilih lewat daftar nama di bawah.
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-slate-400">
                Nama alat muncul sendiri setelah kodenya diisi.
              </p>
            )}
          </div>
          <IsianCatat label="Jumlah" wajib>
            <input required type="number" {...ISIAN_ANGKA} min={1}
              max={alatDipilih?.jumlah_tersedia || undefined}
              value={form.jumlah} onChange={ubah('jumlah')} className="input" />
          </IsianCatat>
        </div>

        {/*
          Daftar ini sengaja tidak ditandai required. Kalau ditandai, peramban
          akan menuntut isiannya lebih dulu dan menempelkan pesan bawaannya di
          sini — padahal petugas yang memakai kode alat tidak pernah menyentuh
          daftar ini, dan alat yang stoknya habis pun tidak ada pilihannya di
          sini. Pemeriksaannya ditangani simpan(), yang pesannya menyebut sebab
          sebenarnya.
        */}
        <IsianCatat label="Atau pilih dari daftar nama">
          <select value={alatDipilih?.id ?? ''} onChange={ubahAlatDariDaftar} className="input">
            <option value="">Pilih alat</option>
            {daftarAlat.map((a) => (
              <option key={a.id} value={a.id}>
                {a.kode_alat} — {a.nama_alat} (tersedia {a.jumlah_tersedia})
              </option>
            ))}
          </select>
          {alatTerpotong && (
            <p className="mt-1.5 text-xs text-amber-700">
              Daftar alat terlalu panjang untuk ditampilkan seluruhnya. Pakai kode alat.
            </p>
          )}
        </IsianCatat>

        <div className="grid gap-4 sm:grid-cols-2">
          {/*
            Dulu di sini <datalist>. Di peramban ponsel dukungannya buruk --
            di iOS sering tidak muncul sama sekali, dan di Android baru
            tampil setelah mengetik, bukan saat kolomnya ditekan. Petugas
            yang mencatat dari ponsel jadi tidak punya pilihan sama sekali.
            Diganti <select> biasa, pola yang sama dengan pemilih alat di
            atas, yang bekerja di semua peramban.

            Kolom teksnya tetap ada karena guru yang belum punya akun pun
            harus bisa dicatat, dan itu memang tujuan form ini sejak awal.
          */}
          <IsianCatat label="Nama peminjam" wajib>
            <input required maxLength={120} value={form.nama_peminjam}
              onChange={ubahNama} className="input"
              placeholder="Ketik nama guru" />
            {daftarGuru.length > 0 && (
              <select
                value={daftarGuru.some((g) => g.nama === form.nama_peminjam)
                  ? form.nama_peminjam : ''}
                onChange={pilihGuru}
                aria-label="Pilih dari guru terdaftar"
                className="input mt-2"
              >
                <option value="">Atau pilih dari guru terdaftar</option>
                {daftarGuru.map((g) => (
                  <option key={g.id} value={g.nama}>
                    {g.nama}{g.mapel ? ` — ${g.mapel}` : ''}
                  </option>
                ))}
              </select>
            )}
          </IsianCatat>
          <IsianCatat label="Nomor HP" wajib>
            <input required type="tel" maxLength={20} value={form.no_hp}
              onChange={ubah('no_hp')} className="input" placeholder="08xxxxxxxxxx" />
          </IsianCatat>
          <IsianCatat label="NIP / NUPTK">
            <input maxLength={30} value={form.nip_peminjam} onChange={ubah('nip_peminjam')} className="input" />
          </IsianCatat>
          <IsianCatat label="Mata pelajaran">
            <input maxLength={80} value={form.mapel} onChange={ubah('mapel')} className="input" placeholder="IPA" />
          </IsianCatat>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <IsianCatat label="Tanggal pinjam" wajib>
            <input required type="date" value={form.tanggal_pinjam}
              onChange={ubah('tanggal_pinjam')} className="input" />
          </IsianCatat>
          <IsianCatat label="Rencana kembali" wajib>
            <input required type="date" min={form.tanggal_pinjam}
              value={form.tanggal_rencana_kembali} onChange={ubah('tanggal_rencana_kembali')} className="input" />
          </IsianCatat>
        </div>

        <IsianCatat label="Keperluan (boleh dikosongkan)">
          <textarea rows={2} maxLength={500} value={form.keperluan}
            onChange={ubah('keperluan')} className="input"
            placeholder="Praktikum kelas VIII A, materi rangkaian listrik" />
        </IsianCatat>

        <fieldset className="rounded-xl border border-slate-200 p-4">
          <legend className="px-1 text-xs font-semibold text-slate-600">Keadaan alat sekarang</legend>
          <div className="space-y-2">
            <label className="flex items-start gap-3 text-sm">
              <input type="radio" name="status" value="dipinjam" checked={form.status === 'dipinjam'}
                onChange={ubah('status')} className="mt-0.5 h-4 w-4 text-brand-600 focus:ring-brand-500" />
              <span>
                Alatnya sudah dibawa guru
                <span className="block text-xs text-slate-500">Langsung tercatat sedang dipinjam.</span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm">
              <input type="radio" name="status" value="disetujui" checked={form.status === 'disetujui'}
                onChange={ubah('status')} className="mt-0.5 h-4 w-4 text-brand-600 focus:ring-brand-500" />
              <span>
                Disetujui, diambil menyusul
                <span className="block text-xs text-slate-500">
                  Stok tetap ditahan. Tandai diambil nanti lewat tombol di tabel.
                </span>
              </span>
            </label>
          </div>
        </fieldset>

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onTutup}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
            Batal
          </button>
          <button type="submit" disabled={menyimpan}
            className="rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
            {menyimpan ? 'Menyimpan...' : 'Catat Peminjaman'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function IsianCatat({ label, wajib, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600">
        {label} {wajib && <span className="text-rose-500">*</span>}
      </span>
      {children}
    </label>
  );
}

function DialogCatatan({ tertunda, onTutup, onKirim }) {
  const [catatan, setCatatan] = useState('');
  const [mengirim, setMengirim] = useState(false);
  const [idTerakhir, setIdTerakhir] = useState(null);

  const penanda = tertunda ? `${tertunda.item.id}-${tertunda.aksi.status}` : null;
  if (penanda !== idTerakhir) {
    setIdTerakhir(penanda);
    setCatatan('');
  }

  async function kirim(e) {
    e.preventDefault();
    setMengirim(true);
    try {
      await onKirim(catatan.trim());
    } finally {
      setMengirim(false);
    }
  }

  return (
    <Modal
      terbuka={!!tertunda}
      judul={tertunda ? `${tertunda.aksi.label} pengajuan` : ''}
      onTutup={onTutup}
      lebar="max-w-md"
    >
      {tertunda && (
        <form onSubmit={kirim} className="space-y-4">
          <p className="text-sm text-slate-600">
            Pengajuan <span className="font-mono text-xs">{tertunda.item.kode_peminjaman}</span> atas
            nama <strong>{tertunda.item.nama_peminjam}</strong> untuk{' '}
            <strong>{tertunda.item.alat?.nama_alat}</strong>.
          </p>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">
              Alasan / catatan untuk guru
            </span>
            <textarea
              rows={3} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)}
              className="input"
              placeholder="Contoh: Alat sedang diperbaiki, silakan ajukan minggu depan."
            />
            <span className="mt-1 block text-xs text-slate-400">
              Catatan ini akan terlihat oleh guru saat melacak pengajuannya.
            </span>
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button" onClick={onTutup}
              className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="submit" disabled={mengirim}
              className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {mengirim ? 'Memproses...' : tertunda.aksi.label}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
