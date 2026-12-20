import { useState } from 'react';
import { PackagePlus, AlertTriangle, CheckCircle2, Phone } from 'lucide-react';

import { api } from '../../lib/api';
import { useAmbilData } from '../../hooks/useAmbilData';
import { tautanWhatsApp } from '../../lib/whatsapp';
import Modal from '../../components/Modal';
import { Memuat, PesanGalat, PesanSukses, Kosong } from '../../components/Keadaan';

/**
 * Daftar unit rusak atau hilang yang masih menunggu barang pengganti.
 *
 * Halaman tersendiri karena penggantian hampir tidak pernah terjadi di hari
 * yang sama dengan pengembaliannya: guru pulang dulu, membeli penggantinya,
 * lalu kembali beberapa hari kemudian. Tanpa daftar seperti ini, tanggungan
 * yang belum dilunasi hanya tersimpan sebagai angka di dalam riwayat dan
 * tidak pernah ditagih.
 */
export default function Tanggungan() {
  const { data, memuat, galat, muatUlang } = useAmbilData('/peminjaman/tanggungan');
  const [sukses, setSukses] = useState('');
  const [sasaran, setSasaran] = useState(null);

  const daftar = data?.data ?? [];

  function selesai(pesan) {
    setSasaran(null);
    setSukses(pesan);
    muatUlang();
  }

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-bold text-slate-800">Tanggungan Penggantian</h1>
        <p className="mt-1 text-sm text-slate-600">
          Unit rusak atau hilang yang dibebankan kepada peminjam dan belum diganti.
          Kerusakan yang dibebaskan petugas tidak muncul di sini.
        </p>
      </header>

      <PesanSukses pesan={sukses} />
      <PesanGalat pesan={galat} onCobaLagi={muatUlang} />

      {memuat ? (
        <Memuat />
      ) : daftar.length === 0 ? (
        <Kosong
          judul="Tidak ada tanggungan"
          keterangan="Semua unit rusak dan hilang sudah diganti, atau dibebaskan petugas."
        />
      ) : (
        <ul className="space-y-3">
          {daftar.map((b) => (
            <KartuTanggungan key={b.id} item={b} onCatat={() => setSasaran(b)} />
          ))}
        </ul>
      )}

      <DialogPenggantian item={sasaran} onTutup={() => setSasaran(null)} onSelesai={selesai} />
    </div>
  );
}

function KartuTanggungan({ item, onCatat }) {
  const wa = tautanWhatsApp(
    item.no_hp,
    `Assalamualaikum Bapak/Ibu ${item.nama_peminjam}, mohon izin mengingatkan penggantian ` +
    `alat "${item.alat?.nama_alat}" pada peminjaman ${item.kode_peminjaman}.`
  );

  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-800">{item.alat?.nama_alat}</p>
          <p className="text-sm text-slate-600">
            {item.nama_peminjam} · {item.kode_peminjaman}
            {item.tanggal_kembali_aktual && <> · dikembalikan {item.tanggal_kembali_aktual}</>}
          </p>
        </div>
        <div className="flex gap-2">
          {wa && (
            <a
              href={wa} target="_blank" rel="noreferrer"
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Phone className="h-4 w-4" /> Ingatkan
            </a>
          )}
          <button
            type="button" onClick={onCatat}
            className="flex items-center gap-1.5 rounded-xl bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600"
          >
            <PackagePlus className="h-4 w-4" /> Catat pengganti
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        {item.sisa.rusak > 0 && (
          <span className="flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5" /> {item.sisa.rusak} unit rusak belum diganti
          </span>
        )}
        {item.sisa.hilang > 0 && (
          <span className="flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1 font-semibold text-rose-700">
            <AlertTriangle className="h-3.5 w-3.5" /> {item.sisa.hilang} unit hilang belum diganti
          </span>
        )}
      </div>

      {(item.penggantian ?? []).length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3">
          {item.penggantian.map((g) => (
            <li key={g.id} className="flex gap-2 text-xs text-slate-600">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>
                {g.jumlah} unit pengganti ({g.jenis})
                {g.keterangan ? ` — ${g.keterangan}` : ''}
                <span className="text-slate-400"> · {g.dibuat_pada?.slice(0, 10)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function DialogPenggantian({ item, onTutup, onSelesai }) {
  const [jenis, setJenis] = useState('rusak');
  const [jumlah, setJumlah] = useState(1);
  const [keterangan, setKeterangan] = useState('');
  const [galat, setGalat] = useState('');
  const [menyimpan, setMenyimpan] = useState(false);
  const [idTerakhir, setIdTerakhir] = useState(null);

  const penanda = item?.id ?? null;
  if (penanda !== idTerakhir) {
    setIdTerakhir(penanda);
    // Jenis dipilihkan yang memang punya sisa, supaya petugas tidak membuka
    // dialog lalu langsung ditolak karena pilihan bawaannya sudah lunas.
    setJenis(item && item.sisa.rusak > 0 ? 'rusak' : 'hilang');
    setJumlah(1); setKeterangan(''); setGalat('');
  }

  if (!item) return <Modal terbuka={false} judul="" onTutup={onTutup} />;

  const sisa = item.sisa[jenis] ?? 0;
  const angka = Number(jumlah) || 0;
  const berlebih = angka > sisa;

  async function simpan(e) {
    e.preventDefault();
    setGalat('');
    setMenyimpan(true);
    try {
      const res = await api.post(`/peminjaman/${item.id}/penggantian`, {
        jenis, jumlah: angka,
        ...(keterangan.trim() ? { keterangan: keterangan.trim() } : {}),
      });
      onSelesai(res.pesan || 'Penggantian tercatat.');
    } catch (err) {
      setGalat(err.message);
    } finally {
      setMenyimpan(false);
    }
  }

  return (
    <Modal terbuka judul="Catat barang pengganti" onTutup={onTutup} lebar="max-w-md">
      <form onSubmit={simpan} className="space-y-4">
        <p className="text-sm text-slate-600">
          <strong>{item.alat?.nama_alat}</strong>, tanggungan {item.nama_peminjam}.
        </p>

        <PesanGalat pesan={galat} />

        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">Tanggungan</span>
            <select
              value={jenis} onChange={(e) => setJenis(e.target.value)} className="input"
            >
              {item.sisa.rusak > 0 && <option value="rusak">Rusak ({item.sisa.rusak} unit)</option>}
              {item.sisa.hilang > 0 && <option value="hilang">Hilang ({item.sisa.hilang} unit)</option>}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">
              Jumlah pengganti
            </span>
            <input
              type="number" min={1} max={sisa} value={jumlah}
              onChange={(e) => setJumlah(e.target.value)} className="input"
            />
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">
            Keterangan barang pengganti{' '}
            <span className="font-normal text-slate-400">(opsional)</span>
          </span>
          <textarea
            rows={2} maxLength={300} value={keterangan}
            onChange={(e) => setKeterangan(e.target.value)} className="input"
            placeholder="Contoh: diganti mikroskop merk Olympus CX23 baru, kondisi baik"
          />
        </label>

        <div className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
          {berlebih ? (
            <span className="text-rose-700">
              Sisa tanggungan {jenis} tinggal {sisa} unit.
            </span>
          ) : jenis === 'rusak' ? (
            <>Unit rusak yang diganti kembali dihitung sebagai unit layak pakai.</>
          ) : (
            <>Unit pengganti menambah jumlah layak pakai yang sebelumnya berkurang.</>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button" onClick={onTutup}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={menyimpan || berlebih || angka < 1}
            className="rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            {menyimpan ? 'Menyimpan...' : 'Simpan penggantian'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
