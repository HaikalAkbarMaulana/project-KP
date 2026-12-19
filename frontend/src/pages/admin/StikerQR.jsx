import { useEffect, useState } from 'react';
import { Printer, QrCode } from 'lucide-react';

import { api } from '../../lib/api';
import { Memuat, PesanGalat, Kosong } from '../../components/Keadaan';

/**
 * Lembar stiker QR untuk ditempel pada alat.
 *
 * Tanpa halaman ini, verifikasi pengembalian lewat QR hanya teori: stikernya
 * tidak ada yang membuat. Isi QR-nya sengaja kode alat apa adanya, bukan
 * tautan — supaya tetap terbaca meski alamat sistemnya suatu saat berubah,
 * dan supaya petugas bisa mengetik ulang kode yang sama bila stikernya
 * sudah pudar.
 */
export default function StikerQR() {
  const [daftar, setDaftar] = useState(null);
  const [galat, setGalat] = useState('');

  useEffect(() => {
    const kontrol = new AbortController();

    async function muat() {
      try {
        // Daftar alat dibatasi 200 baris per permintaan, jadi diambil
        // bertahap: sekolah yang menambah aset tidak boleh diam-diam
        // kehilangan stiker untuk baris ke-201 dan seterusnya.
        const kumpulan = [];
        let halaman = 1;
        let total = 0;

        do {
          const res = await api.get(
            `/alat?halaman=${halaman}&per_halaman=200`,
            { signal: kontrol.signal }
          );
          kumpulan.push(...(res.data ?? []));
          total = res.halaman?.total ?? kumpulan.length;
          halaman += 1;
        } while (kumpulan.length < total && halaman <= 50);

        const QRCode = (await import('qrcode')).default;
        const dengan = await Promise.all(
          kumpulan
            .filter((a) => a.kode_alat)
            .map(async (a) => ({
              ...a,
              // PNG lewat toDataURL, bukan SVG lewat toString. Menyisipkan SVG
              // menuntut dangerouslySetInnerHTML, dan tidak adanya innerHTML di
              // seluruh frontend inilah yang menutup jalur pencurian token lewat
              // XSS. Satu gambar tidak sepadan dengan melepas sifat itu.
              gambar: await QRCode.toDataURL(a.kode_alat, {
                margin: 0, errorCorrectionLevel: 'M', width: 256,
              }),
            }))
        );

        if (!kontrol.signal.aborted) setDaftar(dengan);
      } catch (err) {
        if (err.name !== 'AbortError') setGalat(err.message);
      }
    }

    muat();
    return () => kontrol.abort();
  }, []);

  return (
    <div className="space-y-5">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          #lembar-stiker, #lembar-stiker * { visibility: visible; }
          #lembar-stiker { position: absolute; inset: 0; margin: 0; }
          .stiker { break-inside: avoid; }
        }
      `}</style>

      <header className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Stiker QR Alat</h1>
          <p className="mt-1 text-sm text-slate-600">
            Cetak, gunting, lalu tempel pada alat yang bersangkutan. QR ini dipindai
            petugas saat mencatat pengembalian untuk memastikan barangnya benar.
          </p>
        </div>
        <button
          type="button" onClick={() => window.print()}
          disabled={!daftar?.length}
          className="flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          <Printer className="h-4 w-4" /> Cetak
        </button>
      </header>

      <PesanGalat pesan={galat} />

      {!daftar && !galat && <Memuat pesan="Menyiapkan stiker..." />}

      {daftar?.length === 0 && (
        <Kosong
          judul="Belum ada alat berkode"
          keterangan="Stiker hanya dibuat untuk alat yang sudah punya kode alat."
        />
      )}

      {daftar?.length > 0 && (
        <>
          <p className="text-sm text-slate-600 print:hidden">
            {daftar.length} stiker siap dicetak.
          </p>
          <div
            id="lembar-stiker"
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-4 print:gap-2"
          >
            {daftar.map((a) => (
              <div
                key={a.id}
                className="stiker flex items-center gap-3 rounded-xl border border-slate-300 bg-white p-3"
              >
                <img
                  src={a.gambar} alt={`QR ${a.kode_alat}`}
                  className="h-16 w-16 shrink-0"
                />
                <div className="min-w-0">
                  <p className="font-mono text-sm font-bold text-slate-900">{a.kode_alat}</p>
                  <p className="truncate text-xs text-slate-600" title={a.nama_alat}>
                    {a.nama_alat}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <p className="flex gap-2 text-xs text-slate-500 print:hidden">
            <QrCode className="mt-0.5 h-4 w-4 shrink-0" />
            Kode alat ikut dicetak dalam huruf biasa di samping QR, supaya tetap bisa
            diketik manual bila stikernya nanti pudar atau tergores.
          </p>
        </>
      )}
    </div>
  );
}
