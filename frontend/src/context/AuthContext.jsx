import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { api } from '../lib/api';
import { keEmailMasuk } from '../lib/akunGuru';
import {
  JEDA_PERIKSA_MS,
  PERISTIWA_AKTIVITAS,
  PESAN_SESI_HABIS,
  catatAktivitas,
  lupakanAktivitas,
  sudahLewatBatas,
} from '../lib/masaSesi';

const AuthContext = createContext(null);

/**
 * Status sesi, untuk kedua peran: admin/petugas lab dan guru.
 *
 * Punya sesi Supabase saja belum berarti berhak — backend yang memutuskan,
 * lewat GET /api/akun/saya. Frontend tidak membaca tabel profil langsung
 * supaya aturan "siapa boleh apa" hanya ada di satu tempat.
 *
 * Catatan penting soal urutan: `memuat` baru menjadi false setelah profil
 * selesai diambil. Versi sebelumnya menandai selesai sebelum profil tiba,
 * sehingga admin yang membuka /admin sempat terbaca sebagai bukan-admin dan
 * langsung dilempar ke beranda.
 */
export function AuthProvider({ children }) {
  const [pengguna, setPengguna] = useState(null);
  const [memuat, setMemuat] = useState(true);

  // Alasan sesi yang sedang berjalan tiba-tiba berakhir.
  //
  // Hak akses diperiksa di setiap permintaan, bukan hanya saat masuk. Jadi
  // ketika petugas menonaktifkan akun seorang guru, guru yang sedang membuka
  // aplikasi langsung dilempar ke halaman masuk. Tanpa ini ia dilempar tanpa
  // sepatah kata pun dan akan mengira aplikasinya rusak.
  const [alasanKeluar, setAlasanKeluar] = useState('');

  // Menandai permintaan profil terakhir. Kalau pengguna cepat keluar-masuk,
  // balasan yang datang terlambat tidak boleh menimpa keadaan terbaru.
  const permintaanTerakhir = useRef(0);

  const segarkanProfil = useCallback(async (adaSesi) => {
    const nomor = ++permintaanTerakhir.current;

    if (!adaSesi) {
      if (nomor === permintaanTerakhir.current) {
        setPengguna(null);
        setMemuat(false);
      }
      return { profil: null, galat: null };
    }

    try {
      const res = await api.get('/akun/saya');
      // Hasilnya selalu dikembalikan ke pemanggil; yang dijaga penanda
      // hanya penulisan state. Kalau nilai baliknya ikut dibuang saat
      // penanda kedaluwarsa, masuk() bisa salah menyimpulkan bahwa akun
      // yang sah tidak berhak — padahal permintaannya cuma didahului
      // pendengar onAuthStateChange yang menanyakan orang yang sama.
      if (nomor === permintaanTerakhir.current) setPengguna(res.data);
      return { profil: res.data, galat: null };
    } catch (err) {
      if (nomor === permintaanTerakhir.current) {
        setPengguna(null);
        // Hanya 401/403 yang berarti haknya dicabut. Gangguan jaringan
        // atau server jangan dijelaskan seolah-olah akunnya bermasalah.
        if (err?.status === 401 || err?.status === 403) setAlasanKeluar(err.message || '');
      }
      return { profil: null, galat: err };
    } finally {
      if (nomor === permintaanTerakhir.current) setMemuat(false);
    }
  }, []);

  /**
   * Menutup sesi karena batas menganggur terlampaui.
   *
   * signOut() dipanggil, bukan sekadar membersihkan state React, karena
   * yang perlu dibatalkan adalah refresh token-nya di server. Membersihkan
   * state saja akan menyisakan token yang masih sah — dan token itulah
   * yang berharga bagi siapa pun yang sempat menyalinnya.
   */
  const akhiriKarenaMenganggur = useCallback(async () => {
    lupakanAktivitas();
    try {
      await supabase.auth.signOut();
    } catch {
      // Gagal menghubungi server tidak boleh membuat sesi tetap terbuka di
      // layar. Tokennya memang belum tentu batal, tapi akun tidak lagi
      // terpampang bagi orang berikutnya yang memakai komputer ini.
    }
    setPengguna(null);
    setMemuat(false);
    setAlasanKeluar(PESAN_SESI_HABIS);
  }, []);

  useEffect(() => {
    let aktif = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!aktif) return;

      // Diperiksa sebelum profil diambil, supaya sesi yang sudah
      // kedaluwarsa semalaman tidak sempat menampilkan isi halaman
      // sekejap sebelum pengguna dilempar keluar.
      if (data.session && sudahLewatBatas()) {
        akhiriKarenaMenganggur();
        return;
      }

      if (data.session) catatAktivitas();
      segarkanProfil(!!data.session);
    });

    const { data: pendengar } = supabase.auth.onAuthStateChange((peristiwa, sesi) => {
      // INITIAL_SESSION sudah ditangani getSession() di atas, dan
      // TOKEN_REFRESHED hanya memperbarui token tanpa mengubah profil.
      // Keduanya dilewati agar tidak ada permintaan API yang mubazir.
      if (peristiwa === 'INITIAL_SESSION' || peristiwa === 'TOKEN_REFRESHED') return;
      segarkanProfil(!!sesi);
    });

    return () => {
      aktif = false;
      pendengar.subscription.unsubscribe();
    };
  }, [segarkanProfil, akhiriKarenaMenganggur]);

  /**
   * Penjaga masa menganggur. Hanya berjalan selama ada yang masuk.
   *
   * Pemeriksaannya berkala, bukan satu setTimeout panjang, karena timer
   * panjang tidak dapat dipercaya: browser memperlambatnya pada tab yang
   * tersembunyi, dan laptop yang ditutup menghentikannya sama sekali.
   * Membandingkan selisih waktu tiap setengah menit membuat laptop yang
   * tidur tiga jam tetap terhitung menganggur tiga jam.
   */
  useEffect(() => {
    if (!pengguna) return undefined;

    catatAktivitas();

    const tandai = () => catatAktivitas();
    for (const nama of PERISTIWA_AKTIVITAS) {
      window.addEventListener(nama, tandai, { passive: true });
    }

    // Kembali ke tab ini bukan tanda aktivitas, melainkan saat paling tepat
    // untuk memeriksa: di sinilah ketahuan bahwa halamannya ditinggal lama.
    const saatTampilBerubah = () => {
      if (document.visibilityState === 'visible' && sudahLewatBatas()) {
        akhiriKarenaMenganggur();
      }
    };
    document.addEventListener('visibilitychange', saatTampilBerubah);

    const pengatur = setInterval(() => {
      if (sudahLewatBatas()) akhiriKarenaMenganggur();
    }, JEDA_PERIKSA_MS);

    return () => {
      for (const nama of PERISTIWA_AKTIVITAS) window.removeEventListener(nama, tandai);
      document.removeEventListener('visibilitychange', saatTampilBerubah);
      clearInterval(pengatur);
    };
  }, [pengguna, akhiriKarenaMenganggur]);

  /**
   * Masuk dengan NIP (guru) atau email (petugas lab).
   *
   * Satu kotak isian untuk keduanya; yang mengandung "@" dianggap email,
   * sisanya diperlakukan sebagai NIP dan diubah menjadi alamat internal.
   */
  const masuk = useCallback(async (identitas, password) => {
    setMemuat(true);
    const email = keEmailMasuk(identitas);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      setMemuat(false);
      throw new Error(
        error.message === 'Invalid login credentials'
          ? 'NIP/email atau kata sandi salah.'
          : error.message
      );
    }

    // Hitungan menganggur dimulai dari detik ini, bukan dari sisa penanda
    // pemakaian sebelumnya di komputer yang sama.
    catatAktivitas();

    const { profil, galat } = await segarkanProfil(!!data.session);

    if (!profil) {
      // Sesinya langsung ditutup agar tidak menggantung.
      await supabase.auth.signOut();
      setPengguna(null);
      setMemuat(false);

      // Bedakan "tidak berhak" dari "server bermasalah". Keduanya sama-sama
      // membuat pengambilan profil gagal, tapi hanya 401/403 yang benar-benar
      // berarti akunnya tidak berhak. Menyamakan keduanya bikin gangguan
      // server atau skema database yang belum dimigrasi terbaca seolah-olah
      // kata sandinya yang salah.
      //
      // Pesan dari server diteruskan apa adanya, tidak diganti kalimat
      // seragam. Backend sudah membedakan tiga keadaan yang terlihat sama di
      // layar tapi butuh penanganan berbeda: belum punya baris profil, akun
      // dinonaktifkan, dan sesi tidak sah. Menyeragamkannya pernah membuat
      // akun yang gagal didaftarkan terbaca sama persis dengan akun yang
      // sengaja dinonaktifkan — dan itu menyesatkan yang mencari sebabnya.
      const tidakBerhak = galat?.status === 401 || galat?.status === 403;
      throw new Error(
        tidakBerhak
          ? galat.message || 'Akun ini tidak berhak masuk. Hubungi petugas lab.'
          : `Kata sandi benar, tapi data akun gagal dimuat. ${galat?.message || ''}`.trim()
      );
    }

    return profil;
  }, [segarkanProfil]);

  const keluar = useCallback(async () => {
    lupakanAktivitas();
    await supabase.auth.signOut();
    setPengguna(null);
    // Keluar atas kemauan sendiri tidak butuh penjelasan apa pun.
    setAlasanKeluar('');
  }, []);

  /** Dipanggil halaman masuk setelah alasannya ditampilkan. */
  const lupakanAlasanKeluar = useCallback(() => setAlasanKeluar(''), []);

  const nilai = useMemo(
    () => ({
      pengguna,
      peran: pengguna?.peran ?? null,
      memuat,
      sudahMasuk: !!pengguna,
      adalahAdmin: pengguna?.peran === 'admin',
      adalahGuru: pengguna?.peran === 'guru',
      harusGantiSandi: !!pengguna?.harus_ganti_sandi,
      // Nama lama. Sengaja hanya terisi untuk peran admin supaya komponen
      // panel admin yang memakainya tidak pernah menerima akun guru.
      admin: pengguna?.peran === 'admin' ? pengguna : null,
      masuk,
      keluar,
      segarkanProfil,
      alasanKeluar,
      lupakanAlasanKeluar,
    }),
    [pengguna, memuat, masuk, keluar, segarkanProfil, alasanKeluar, lupakanAlasanKeluar]
  );

  return <AuthContext.Provider value={nilai}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const konteks = useContext(AuthContext);
  if (!konteks) throw new Error('useAuth harus dipakai di dalam <AuthProvider>.');
  return konteks;
}
