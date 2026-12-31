// Pengaturan yang boleh Anda ubah tanpa menyentuh kode lain.
export const CONFIG = {
  // Playlist pribadi terenkripsi, dibuat oleh `npm run lock:playlist`. Bila berkasnya tidak ada, fitur ini tidak tampil.
  playlistFile: './data/playlist.enc.json',

  // Bila daftar lagu belum disinkronkan, judul lagu diambil satu per satu dari
  // oEmbed YouTube. Jika itu gagal, noembed.com dipakai sebagai cadangan.
  // Setel false untuk tidak menghubungi layanan pihak ketiga itu.
  useNoembedFallback: true,

  // Lompat otomatis ke lagu berikutnya saat satu lagu YouTube tidak bisa diputar.
  skipUnplayable: true,
};
