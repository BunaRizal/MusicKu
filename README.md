# MusicKu

Aplikasi web untuk memutar musik dari tiga sumber dalam satu antrean: playlist YouTube Music Anda, hasil pencarian YouTube, dan berkas musik di perangkat Anda. Pindah dari lagu YouTube ke berkas MP3 tidak perlu ganti aplikasi, pemutar, atau tab.

Tidak ada langkah build, tidak ada framework, dan tidak ada dependensi npm. Isinya HTML, CSS, dan JavaScript biasa (ES modules), jadi bisa dibuka dan diubah siapa saja.

## Yang bisa dilakukan

- **Musik bebas iklan, tanpa kunci apa pun:** pencarian dan pemutaran dari katalog Audius (artis independen), plus bagian Populer minggu ini di Beranda. Siapa pun yang membuka situs Anda bisa langsung mencari dan memutar.
- **Playlist pribadi yang terkunci:** playlist Anda terenkripsi dengan kata sandi. Pengunjung lain tidak melihat isinya, bahkan namanya. Lihat bagian "Playlist pribadi".
- **Katalog lengkap (opsional):** pencarian lagu populer lewat pemutar video. Butuh kunci milik Anda sendiri dan pemutarnya bisa menampilkan iklan dari pihak penyedia. Lihat bagian "Katalog lengkap".
- **Berkas saya:** berkas musik dari perangkat Anda, lewat Tambah musik atau tarik dan lepas. Disimpan di browser dan tidak diunggah ke server mana pun.
- **Lirik:** tab Lirik di panel pemutar, bergulir mengikuti lagu bila tersedia. Lihat bagian "Lirik".
- **Lagu Disukai, playlist sendiri, riwayat, antrean yang bisa diatur**, serta cadangan ke berkas JSON.
- **Bisa dipasang sebagai aplikasi** dan tetap terbuka tanpa internet. Lihat bagian "Dijadikan aplikasi".
- **Tampilan** mengikuti gambar acuan pemilik: sidebar dengan koleksi, bilah atas dengan pencarian, hero besar, kartu suasana, dan bar pemutar di bawah. Di layar sempit navigasi menjadi tab bawah dan pemutar menjadi bar mini yang membuka lembar penuh.

## Tanpa iklan: yang bisa dan tidak bisa dijanjikan

- **MusicKu sendiri tidak memasang iklan, pelacak, atau analitik.** Font disimpan di situs sendiri, dan satu-satunya permintaan ke luar adalah ke layanan musik, lirik, dan (bila dipakai) pemutar video.
- **Musik bebas iklan (Audius) dan berkas lokal tidak menampilkan iklan.** Audio dialirkan langsung ke pemutar MusicKu. Artis selalu ditampilkan.
- **Pemutar video bisa menampilkan iklan dari penyedianya.** Playlist pribadi dan Katalog lengkap diputar lewat pemutar tersemat milik YouTube, dan iklan di dalamnya ditentukan YouTube. MusicKu tidak menghilangkannya, dan tidak akan: memblokir atau menyembunyikan iklan di pemutar itu melanggar ketentuan YouTube.
- **Ada batas katalognya.** Katalog bebas iklan berisi musik yang diunggah artis ke Audius, jadi lagu populer arus utama banyak yang tidak ada di sana. Untuk lagu-lagu itu pilihannya Katalog lengkap (dengan kemungkinan iklan) atau berkas musik milik Anda sendiri.

## Playlist pribadi

Situs statis tidak bisa menyembunyikan data yang ikut dikirim ke browser. Karena itu playlist Anda dienkripsi (AES-256-GCM, kunci dari kata sandi lewat PBKDF2 dengan 600.000 putaran) sebelum masuk ke repositori. Yang tersimpan di GitHub dan dikirim ke pengunjung hanya data acak di `data/playlist.enc.json`. Judul, nama pemilik, ID, dan daftar lagunya ada di dalam data terenkripsi itu. Tanpa kata sandi Anda, isinya tidak bisa dibuka.

**Membuatnya** (butuh Node.js 18 atau lebih baru):

```bash
# 1. Siapkan isi playlist. Pilih salah satu:
#    a) Ambil daftar lagunya (butuh kunci katalog lengkap, lihat bagian di bawah):
YT_API_KEY=kunci_anda npm run sync:playlist -- --id=ID_PLAYLIST_ANDA
#    b) Atau cukup dari ID saja (daftar lagu dibaca saat dibuka):
#       lewati langkah ini dan pakai --id di langkah 2.

# 2. Enkripsi dengan kata sandi Anda (akan ditanya, dua kali):
npm run lock:playlist
#    atau dari ID saja:
npm run lock:playlist -- --id=ID_PLAYLIST_ANDA --title="Nama Playlist" --owner="Nama Anda"
```

Lalu commit `data/playlist.enc.json`. Berkas `data/playlist.json` (isi asli yang tidak terenkripsi) sudah ada di `.gitignore` dan tidak ikut. Buka halaman **Pengaturan > Playlist pribadi**, masukkan kata sandi, dan playlist muncul di Beranda, sidebar, dan halaman Playlist. Centang **Ingat di perangkat ini** bila perangkat itu milik Anda sendiri. Tombol **Kunci kembali** menghapus salinan di perangkat itu.

Yang perlu Anda tahu:

- **Kata sandi yang hilang tidak bisa dipulihkan.** Pilih yang panjang (frasa beberapa kata) dan simpan di pengelola kata sandi.
- **Pengunjung lain tidak mendapat apa pun** selain bagian "Playlist pribadi" di Pengaturan yang meminta kata sandi. Mereka tetap bebas mencari dan memutar musik.
- **Playlist asal di layanan musiknya** tidak ikut tersembunyi. Setelah daftar lagu diambil dan dienkripsi, Anda bisa mengubah playlist asal menjadi privat di sana. Playlist privat tidak bisa dibaca ulang lewat kunci, jadi simpan daftar lagu lebih dulu (opsi a).
- **Isinya terlihat di perangkat Anda sendiri** saat terbuka: siapa pun yang memakai browser yang sama bisa melihatnya selama playlist terbuka atau diingat.
- Buka lewat HTTPS atau `localhost`. Pembukaan butuh fitur enkripsi browser yang hanya aktif di sana.

## Katalog lengkap

Pencarian katalog lengkap dan impor playlist lewat tautan memakai layanan katalog yang butuh kunci milik Anda (gratis). Kunci ini tidak diperlukan untuk memakai MusicKu. Cara membuatnya:

1. Buka [Google Cloud Console](https://console.cloud.google.com/) dan buat proyek.
2. Di **APIs & Services > Library**, aktifkan **YouTube Data API v3**.
3. Di **Credentials > Create credentials > API key**, salin key-nya.
4. Disarankan: batasi key ke **Websites** dengan alamat situs Anda (misalnya `http://localhost:5173/*` dan domain deployment Anda) dan ke **YouTube Data API v3**.
5. Di MusicKu buka **Pengaturan > Lanjutan**, tempel kunci, tekan **Simpan**, lalu **Uji**.

Kunci disimpan di localStorage browser Anda dan hanya dikirim ke `googleapis.com`. Karena situs ini statis, siapa pun yang memakai browser itu bisa membacanya, jadi batasan di langkah 4 penting. **Jangan menaruh kunci di kode atau repositori:** pengunjung situs Anda tidak otomatis mendapat Katalog lengkap, dan itu disengaja supaya kuota Anda tidak habis dipakai orang lain.

Menurut [dokumentasi kuota Google](https://developers.google.com/youtube/v3/determine_quota_cost) (dibaca saat aplikasi ini dibuat), batas bawaan adalah 100 pencarian per hari, ditambah 10.000 poin per hari untuk permintaan lain. Kuota direset tengah malam waktu Pasifik. Kebijakan bisa berubah, jadi cek halaman itu bila kuota terasa berbeda.

## Lirik

Lirik tidak disimpan atau disertakan di dalam MusicKu. Saat sebuah lagu diputar dan tab Lirik dibuka, browser Anda meminta lirik ke [LRCLIB](https://lrclib.net), layanan lirik komunitas yang gratis dan tanpa API key. Hak cipta lirik tetap milik pencipta dan penerbit lagunya, dan MusicKu mencantumkan LRCLIB sebagai sumber di bawah lirik.

Yang perlu Anda ketahui:

- **Pencocokan bersifat tebakan.** Judul video YouTube berantakan ("Artis - Judul (Official Video)"). MusicKu membersihkannya, mencari di LRCLIB, lalu hanya menerima hasil yang durasinya selisih paling banyak 8 detik dari lagunya. Bila tidak ada yang cocok, Anda bisa mencari manual dengan format "Artis - Judul" atau memilih versi terdekat.
- **Katalog LRCLIB tidak lengkap** dan dikelola komunitas, jadi sebagian lagu (terutama lagu daerah dan lagu baru) tidak punya lirik, dan sebagian lirik mungkin keliru.
- **Berkas lokal** dicocokkan dari nama berkasnya. Nama seperti `Artis - Judul.mp3` paling mudah ditemukan.
- Bila lirik tidak bertanda waktu, ia tampil statis dan tidak bergulir.
- Layanan ini pihak ketiga, jadi ia bisa lambat atau tidak tersedia sewaktu-waktu. MusicKu menampilkan pesan dan tombol coba lagi.

## Menjalankan di komputer

Butuh Node.js 18 atau lebih baru (hanya untuk server statis kecil; aplikasinya sendiri tidak memakai Node).

```bash
git clone https://github.com/USERNAME/musicku.git
cd musicku
npm start
```

Buka http://localhost:5173. Port bisa diganti dengan `PORT=8080 npm start`.

Tanpa Node, server statis apa pun bisa dipakai, misalnya `python3 -m http.server 5173` dari folder proyek.

**Jangan membuka `index.html` dengan klik ganda (alamat `file://`).** Browser memblokir pembacaan `data/playlist.json` dari alamat itu, dan YouTube menolak pemutaran tanpa asal `http`. Aplikasi akan menampilkan pesan yang menjelaskan hal ini.

## Dijadikan aplikasi

MusicKu adalah PWA (aplikasi web progresif), jadi bisa dipasang seperti aplikasi biasa tanpa toko aplikasi.

**Cara memasang** (butuh alamat HTTPS atau `localhost`, jadi deploy dulu lewat bagian "Deployment" di bawah, atau coba di `http://localhost:5173`):

- **Android (Chrome):** buka situsnya, menu titik tiga, lalu **Pasang aplikasi** atau **Tambahkan ke layar utama**.
- **iPhone dan iPad (Safari):** tombol **Bagikan**, lalu **Tambahkan ke Layar Utama**.
- **Windows, macOS, Linux (Chrome atau Edge):** klik ikon pasang di ujung kolom alamat.
- Halaman **Pengaturan > Pasang sebagai aplikasi** menampilkan tombol **Pasang MusicKu** saat browser Anda siap, atau petunjuk yang sesuai bila belum.

**Yang terjadi saat offline** (dikelola `sw.js`): tampilan aplikasi, pengaturan, dan berkas musik lokal tetap bisa dipakai tanpa internet. Lagu YouTube, pencarian, dan lirik tetap butuh internet. Strategi penyimpanannya jaringan dulu, simpanan sebagai cadangan, jadi saat online Anda selalu mendapat versi terbaru. Bila Anda menambah atau mengganti nama berkas aplikasi, naikkan `VERSION` dan daftar `SHELL` di `sw.js`. Permintaan ke YouTube, googleapis.com, dan LRCLIB tidak pernah disimpan.

Ikon ada di folder `icons/` (dibuat dari logo sementara; ganti keempat berkas PNG bila Anda punya logo asli, termasuk versi `maskable` yang menyisakan ruang aman di tepinya). Pintasan di ikon aplikasi (Cari musik, Lagu Disukai, Berkas saya) diatur di `manifest.webmanifest`.

**Bungkus lain yang mungkin, belum saya coba:**

- **APK Android untuk dibagikan:** setelah situs Anda online dengan HTTPS, [PWABuilder](https://www.pwabuilder.com) bisa membungkusnya menjadi APK (Trusted Web Activity). Cara ini memakai Chrome di dalamnya, jadi pemutar YouTube semestinya berjalan seperti di browser. Distribusi ke Google Play butuh akun pengembang berbayar.
- **Aplikasi desktop mandiri (Electron atau Tauri):** muat MusicKu dari alamat `http://localhost` atau URL HTTPS Anda, bukan dari berkas `file://`, karena YouTube menolak pemutaran dari asal `file://` (kode galat 153). Untuk kebutuhan sehari-hari, memasang lewat Chrome atau Edge sudah memberi jendela aplikasi sendiri.
- **Aplikasi iOS dari toko:** butuh Mac dan akun Apple Developer berbayar. Untuk iPhone, Tambahkan ke Layar Utama adalah jalan yang praktis.
- **WebView biasa (misalnya Capacitor):** asal halamannya bukan `http` atau `https` biasa, sehingga pemutar YouTube bisa menolak. Jangan dipilih kecuali Anda siap mengujinya.

## Mengunggah ke GitHub

```bash
cd musicku
git init
git add .
git commit -m "MusicKu: versi awal"
git branch -M main
git remote add origin https://github.com/BunaRizal/musicku.git
git push -u origin main
```

Buat repositori kosong bernama `musicku` di github.com lebih dulu (tanpa README, tanpa .gitignore, supaya tidak bentrok). Ganti `USERNAME` dengan nama pengguna GitHub Anda.

Proyek ini belum memiliki berkas lisensi, sebab pilihan lisensi ada di tangan pemilik repositori. Tambahkan `LICENSE` sebelum repositori dibuat publik jika Anda ingin orang lain boleh memakai kodenya. Font di folder `fonts/` memakai SIL Open Font License; salinan lisensinya ada di folder yang sama.

## Deployment

Semua jalur berkas bersifat relatif dan navigasi memakai `#`, jadi situs jalan di domain sendiri maupun di sub-folder seperti `username.github.io/musicku/`. Tidak ada perintah build di semua opsi di bawah, dan folder yang diterbitkan adalah akar proyek.

### GitHub Pages (disiapkan lewat workflow)

1. Push proyek ke GitHub seperti di atas.
2. Di repositori, buka **Settings > Pages > Build and deployment > Source** dan pilih **GitHub Actions**.
3. Buka tab **Actions**. Workflow "Terbitkan ke GitHub Pages" berjalan otomatis pada setiap push ke `main`. Alamat situs muncul di ringkasan job, bentuknya `https://USERNAME.github.io/musicku/`.

Workflow ada di `.github/workflows/pages.yml`. Ia menjalankan `npm run check` (pemeriksaan sintaks) lalu menerbitkan `index.html`, `favicon.svg`, `manifest.webmanifest`, `sw.js`, dan folder `css`, `js`, `data`, `fonts`, `icons`.

### Netlify

1. Di Netlify pilih **Add new site > Import an existing project**, lalu hubungkan repositori GitHub.
2. Build command: kosongkan. Publish directory: `.`
3. Deploy. Setiap push ke `main` menerbitkan ulang situs.

### Vercel

1. Di Vercel pilih **Add New > Project** dan impor repositori.
2. Framework Preset: **Other**. Build Command dan Output Directory dibiarkan kosong.
3. Deploy.

### Cloudflare Pages

1. Di dashboard Cloudflare buka **Workers & Pages > Create > Pages > Connect to Git**.
2. Framework preset: **None**. Build command: kosong. Build output directory: `/`.
3. Save and Deploy.

Semua layanan di atas menyajikan situs lewat HTTPS, yang dibutuhkan pemutar YouTube.

## Struktur proyek

```
musicku/
  index.html              Kerangka halaman dan sprite ikon
  favicon.svg             Penanda sementara (headphone di kotak hijau), ganti dengan logo Anda
  manifest.webmanifest    Identitas aplikasi untuk pemasangan (nama, ikon, pintasan)
  sw.js                   Service worker: mode offline
  icons/                  Ikon aplikasi 192, 512, maskable, dan ikon iOS
  css/styles.css          Seluruh gaya; token warna dan ukuran di bagian atas
  js/app.js               Antrean, kontrol pemutar, semua halaman, dialog, navigasi
  js/api.js               Klien katalog lengkap (cari, impor playlist, uji kunci)
  js/audius.js            Klien musik bebas iklan (cari, populer, alamat aliran)
  js/vault.js             Pembuka playlist pribadi terenkripsi (WebCrypto)
  js/library.js           Playlist saya, lagu disukai, dan riwayat putar (localStorage)
  js/lyrics.js            Pengambil lirik dari LRCLIB, penebak judul, dan pembaca format LRC
  js/youtube.js           Pembungkus pemutar video tersemat dan pengambil judul (oEmbed)
  js/local-files.js       Penyimpanan berkas musik di IndexedDB
  js/config.js            Pengaturan yang boleh diubah
  js/util.js              Fungsi bantu kecil
  data/playlist.enc.json  Playlist pribadi terenkripsi (dibuat oleh `npm run lock:playlist`; aman di-commit)
  data/playlist.json      Isi asli playlist, tidak terenkripsi. Ada di .gitignore, JANGAN di-commit
  scripts/serve.mjs       Server statis untuk `npm start`
  scripts/sync-playlist.mjs  Penyalin daftar lagu playlist ke data/playlist.json (butuh kunci)
  scripts/lock-playlist.mjs  Pengenkripsi playlist dengan kata sandi Anda
  fonts/                  Plus Jakarta Sans (dihosting sendiri) beserta lisensinya
  .github/workflows/pages.yml  Penerbitan otomatis ke GitHub Pages
```

## Mengubah tampilan

- Warna, jarak, dan radius ada sebagai variabel CSS di awal `css/styles.css` (`--bg`, `--ink`, `--accent`, dan seterusnya). Alasan tiap keputusan desain (tema, warna, huruf, gerak) ditulis di komentar paling atas berkas itu. Kontras pasangan warna bawaan sudah diperiksa terhadap WCAG AA (4,5:1 untuk teks); jika Anda mengganti warna, periksa lagi.
- Tema hanya gelap, sesuai gambar acuan. Tidak ada tombol tema terang. Warna aksen hijau limau ada di `--accent`; ganti satu nilai itu untuk mengubah warna tombol utama, kata kunci di hero, lagu aktif, dan penggeser.
- Hero memakai gradien ungu lembut dan empat kartu suasana punya tint masing-masing, sesuai gambar acuan. Tint kartu ada di `--tint-*`.
- Tidak ada akun pengguna di MusicKu, jadi tidak ada nama pengguna atau status akun di sidebar. Sebagai gantinya ada kartu "Bebas iklan" yang menunjuk ke pencarian, dan tautan Pengaturan.
- Latar ambient (sampul yang diburamkan di belakang panel "Sedang diputar") dibatasi opasitas 0,16 di `.ambient-layer.on` supaya teks tetap terbaca. Jangan naikkan angka itu tanpa memeriksa kontras lagi.
- Gerakan otomatis mati bila sistem operasi Anda diatur ke "kurangi gerakan".
- Nama playlist pribadi diambil dari `title` di dalam berkas terenkripsi. Untuk mengubahnya, ubah `data/playlist.json` lalu jalankan `npm run lock:playlist` lagi.
- Logo: wordmark teks "MusicKu" dan `favicon.svg` adalah penanda sementara. Beri tahu bentuk logo yang Anda mau, atau timpa berkasnya.
- `js/config.js` mengatur: lokasi berkas playlist pribadi, apakah noembed.com dipakai sebagai cadangan pengambil judul (layanan pihak ketiga, bisa dimatikan), dan apakah lagu yang tidak bisa diputar dilompati otomatis.

## Batasan yang perlu Anda tahu

- **Pemutar video harus tetap terlihat.** Ketentuan penyedianya tidak mengizinkan menyembunyikan video untuk memutar audionya saja, atau menutupi merek di dalam pemutarnya. Karena itu video tampil di panel pemutar apa adanya, termasuk logonya. Di ponsel panelnya terbuka saat lagu video diputar; menutupnya adalah pilihan Anda, tetapi itu menyembunyikan videonya. Kalimat "Tentang" di Pengaturan menyebut sumber pemutar dan memuat tautan ke ketentuannya karena kebijakan layanan itu mewajibkannya.
- **Pemutaran di latar belakang** (layar terkunci atau pindah aplikasi) tidak bisa dijamin untuk lagu dari pemutar video, terutama di iOS. Musik bebas iklan dan berkas lokal tidak punya batasan ini.
- **Beberapa video tidak bisa disematkan.** Pemiliknya bisa melarangnya. MusicKu menampilkan pesan dan melompat ke lagu berikutnya.
- **iOS dan beberapa browser** menahan pemutaran otomatis. Lagu pertama harus dimulai dengan ketukan Anda sendiri.
- **Playlist saya, lagu disukai, dan riwayat tersimpan di browser ini saja** (localStorage). Pindahkan lewat Pengaturan > Cadangan. MusicKu tidak punya akun dan tidak meminta login.
- **Katalog bebas iklan terbatas pada apa yang diunggah artis ke Audius.** Hasil pencarian bergantung pada layanan itu, yang bisa lambat atau berubah. MusicKu mencoba server cadangan bila server utamanya gagal.
- **Katalog lengkap dibatasi kuota harian kunci Anda** dan hanya menampilkan video musik yang pemiliknya mengizinkan penyematan.
- **MusicKu tidak mengunduh atau mengekstrak audio dari pemutar video**, dan tidak ada rencana menambahkannya karena bertentangan dengan ketentuan penyedianya.
- **Spotify tidak didukung.** Memutar lagu utuh di web mewajibkan login dan akun Premium lewat SDK mereka, dan katalognya tidak bisa dicampur ke pemutar ini tanpa server.
- **Berkas lokal hanya ada di browser tempat Anda menambahkannya.** Tidak ada sinkronisasi antarperangkat, dan menghapus data situs di browser menghapus berkasnya. Berkas asli di perangkat tidak pernah diubah.

## Status pengujian

Diuji di Chromium dengan layanan tiruan (pemutar video, katalog lengkap, Audius, dan LRCLIB), karena lingkungan pengujian tidak punya akses ke layanan-layanan itu. Yang diuji: beranda, bilah atas, lirik beserta penyorotan dan pencarian manualnya, lagu disukai, antrean, pencarian dua sumber dengan server cadangan dan galat, playlist saya, riwayat, impor dan ekspor, berkas lokal, mode offline, tampilan ponsel, dan privasi playlist: berkas terenkripsi dibuat dengan skrip aslinya, lalu dibuka di browser dengan kata sandi benar dan salah, dan dipastikan tidak ada respons jaringan yang memuat teks aslinya. Seluruh teks antarmuka dipindai agar tidak menyebut layanan lain di luar kalimat "Tentang".

**Belum diuji pada layanan sungguhan:** pemutaran, pencarian, dan aliran Audius, lirik LRCLIB (termasuk apakah ia mengizinkan permintaan dari browser), pemutar video, dialog pemasangan di Android dan iOS. Setelah menjalankan aplikasi dengan internet biasa, coba cari satu lagu di Bebas iklan, putar, dan laporkan jika ada yang tidak sesuai.
