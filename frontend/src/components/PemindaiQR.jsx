import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Keyboard } from 'lucide-react';

import Modal from './Modal.jsx';

/**
 * Pemindai QR lewat kamera peramban.
 *
 * Sengaja dibuat sebagai jalur tambahan, bukan satu-satunya cara memasukkan
 * kode. Komputer meja di laboratorium sering tanpa webcam, stiker QR pada
 * alat bisa terkelupas atau pudar kena bahan kimia, dan kamera peramban
 * hanya hidup pada laman HTTPS. Kalau pengembalian hanya bisa dicatat lewat
 * pindaian yang berhasil, satu kamera rusak membuat pencatatan berhenti
 * sama sekali — lebih buruk daripada buku catatan yang digantikan.
 *
 * Maka yang diperiksa sistem adalah kodenya, bukan cara kode itu masuk.
 */
export default function PemindaiQR({ terbuka, onTerbaca, onTutup }) {
  const videoRef = useRef(null);
  const kanvasRef = useRef(null);
  const [galat, setGalat] = useState('');
  const [siap, setSiap] = useState(false);

  // Disimpan di ref supaya gelung pemindaian tidak perlu dijalankan ulang
  // setiap kali komponen induknya dirender.
  const terbacaRef = useRef(onTerbaca);
  terbacaRef.current = onTerbaca;

  useEffect(() => {
    if (!terbuka) return undefined;

    let aliran = null;
    let bingkai = 0;
    let berhenti = false;
    let jsQR = null;

    async function mulai() {
      // getUserMedia hanya ada pada konteks aman. Saat menguji dari telepon
      // genggam ke alamat IP jaringan lokal lewat http, objeknya tidak ada
      // sama sekali — pesan di bawah menghemat waktu menebak sebabnya.
      if (!navigator.mediaDevices?.getUserMedia) {
        setGalat(
          'Kamera tidak tersedia di halaman ini. Kamera peramban hanya bisa dipakai ' +
          'pada alamat HTTPS atau localhost. Ketik kodenya saja.'
        );
        return;
      }

      try {
        ({ default: jsQR } = await import('jsqr'));
        aliran = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
        });
      } catch (err) {
        const nama = err?.name || '';
        setGalat(
          nama === 'NotAllowedError'
            ? 'Izin kamera ditolak. Berikan izin lewat ikon gembok di bilah alamat, atau ketik kodenya saja.'
            : nama === 'NotFoundError' || nama === 'OverconstrainedError'
              ? 'Tidak ada kamera yang terbaca pada perangkat ini. Ketik kodenya saja.'
              : 'Kamera gagal dinyalakan. Ketik kodenya saja.'
        );
        return;
      }

      if (berhenti) {
        aliran.getTracks().forEach((t) => t.stop());
        return;
      }

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = aliran;
      video.setAttribute('playsinline', 'true');   // iOS: jangan buka pemutar layar penuh
      await video.play().catch(() => {});
      setSiap(true);
      periksa();
    }

    function periksa() {
      if (berhenti) return;
      bingkai = requestAnimationFrame(periksa);

      const video = videoRef.current;
      const kanvas = kanvasRef.current;
      if (!video || !kanvas || video.readyState !== video.HAVE_ENOUGH_DATA) return;

      const l = video.videoWidth;
      const t = video.videoHeight;
      if (!l || !t) return;

      kanvas.width = l;
      kanvas.height = t;
      const ctx = kanvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, l, t);

      const hasil = jsQR(ctx.getImageData(0, 0, l, t).data, l, t, {
        inversionAttempts: 'dontInvert',
      });

      if (hasil?.data) {
        berhenti = true;
        cancelAnimationFrame(bingkai);
        terbacaRef.current(hasil.data.trim());
      }
    }

    mulai();

    return () => {
      berhenti = true;
      cancelAnimationFrame(bingkai);
      aliran?.getTracks().forEach((t) => t.stop());
      setSiap(false);
      setGalat('');
    };
  }, [terbuka]);

  return (
    <Modal terbuka={terbuka} judul="Pindai QR alat" onTutup={onTutup} lebar="max-w-sm">
      <div className="space-y-4">
        {galat ? (
          <div className="flex gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <CameraOff className="mt-0.5 h-5 w-5 shrink-0" />
            <p>{galat}</p>
          </div>
        ) : (
          <div className="relative overflow-hidden rounded-xl bg-slate-900">
            <video ref={videoRef} muted playsInline className="block w-full" />
            <div className="pointer-events-none absolute inset-8 rounded-lg border-2 border-white/80" />
            {!siap && (
              <p className="absolute inset-0 flex items-center justify-center text-sm text-white/80">
                <Camera className="mr-2 h-4 w-4" /> Menyalakan kamera...
              </p>
            )}
          </div>
        )}

        <canvas ref={kanvasRef} className="hidden" />

        <p className="flex gap-2 text-xs text-slate-500">
          <Keyboard className="mt-0.5 h-4 w-4 shrink-0" />
          Arahkan kamera ke stiker QR pada alat. Kalau stikernya sudah tidak terbaca,
          tutup jendela ini dan ketik kodenya langsung.
        </p>

        <div className="flex justify-end">
          <button
            type="button" onClick={onTutup}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
          >
            Tutup
          </button>
        </div>
      </div>
    </Modal>
  );
}
