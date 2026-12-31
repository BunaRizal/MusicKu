import { CONFIG } from './config.js';

let apiPromise = null;

// Memuat YouTube IFrame API sekali saja, secara async supaya tidak menahan render halaman.
export function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (previous) previous(); resolve(); };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error('Pemutar tidak bisa dimuat. Periksa koneksi internet atau pemblokir iklan.'));
    };
    document.head.append(script);
    setTimeout(() => reject(new Error('Pemutar terlalu lama merespons.')), 15000);
  });
  return apiPromise;
}

const ERRORS = {
  2: 'ID video tidak valid.',
  5: 'Pemutar mengalami masalah.',
  100: 'Video ini sudah dihapus atau bersifat privat.',
  101: 'Pemilik video melarang pemutaran di situs lain.',
  150: 'Pemilik video melarang pemutaran di situs lain.',
  153: 'Pemutar menolak permintaan karena situs dibuka tanpa server. Jalankan lewat http://localhost, bukan file://.',
};

/**
 * Pemutar YouTube yang dibungkus dengan antarmuka yang sama seperti pemutar berkas lokal.
 * handlers: onPlaying(bool), onEnded(), onError(pesan), onTime(posisi, durasi)
 * options.listId: bila diisi, playlist di-cue supaya daftar ID videonya bisa dibaca (discover).
 */
export function createYouTubeEngine(slot, handlers, options = {}) {
  let player = null;
  let timer = null;
  let volume = 80;
  let muted = false;

  const ready = loadYouTubeApi().then(() => new Promise((resolve) => {
    const playerVars = { playsinline: 1, rel: 0, modestbranding: 1 };
    if (location.protocol.startsWith('http')) playerVars.origin = location.origin;
    if (options.listId) Object.assign(playerVars, { listType: 'playlist', list: options.listId });
    player = new window.YT.Player(slot, {
      width: '100%',
      height: '100%',
      playerVars,
      events: {
        onReady: () => {
          player.setVolume(volume); if (muted) player.mute();
          // Label aksesibilitas berbahasa Indonesia untuk pembaca layar. Tampilan pemutar sendiri tidak diubah.
          const frame = player.getIframe && player.getIframe();
          if (frame) frame.setAttribute('title', 'Pemutar video');
          resolve();
        },
        onStateChange: onState,
        onError: (e) => handlers.onError(ERRORS[e.data] || `Pemutar melaporkan kode galat ${e.data}.`, e.data),
      },
    });
  }));
  ready.catch(() => {}); // galat ditangani oleh pemanggil lewat engine.ready

  function tick() {
    if (!player || typeof player.getCurrentTime !== 'function') return;
    handlers.onTime(player.getCurrentTime(), player.getDuration());
  }
  function startTimer() { if (!timer) timer = setInterval(tick, 400); }
  function stopTimer() { clearInterval(timer); timer = null; }

  function onState(e) {
    const S = window.YT.PlayerState;
    if (e.data === S.PLAYING || e.data === S.BUFFERING) { handlers.onPlaying(true); startTimer(); }
    else if (e.data === S.PAUSED) { handlers.onPlaying(false); tick(); stopTimer(); }
    else if (e.data === S.ENDED) { handlers.onPlaying(false); stopTimer(); handlers.onEnded(); }
  }

  return {
    ready,
    load(track, autoplay) {
      return ready.then(() => (autoplay ? player.loadVideoById(track.videoId) : player.cueVideoById(track.videoId)));
    },
    play() { ready.then(() => player.playVideo()); },
    pause() { ready.then(() => player.pauseVideo()); },
    seek(sec) { ready.then(() => { player.seekTo(sec, true); tick(); }); },
    setVolume(v) { volume = Math.round(v * 100); if (player && player.setVolume) player.setVolume(volume); },
    setMuted(m) { muted = m; if (player && player.mute) (m ? player.mute() : player.unMute()); },
    stop() { stopTimer(); if (player && player.stopVideo) player.stopVideo(); },
    // Membaca daftar ID video dari playlist yang di-cue. Menunggu sampai iframe selesai memuatnya.
    async discover(timeoutMs = 12000) {
      await ready;
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        const ids = typeof player.getPlaylist === 'function' ? player.getPlaylist() : null;
        if (ids && ids.length) return ids;
        await new Promise((r) => setTimeout(r, 500));
      }
      return [];
    },
  };
}

// Judul dan nama channel satu video lewat oEmbed. Mengembalikan null bila semua sumber gagal.
export async function fetchMeta(videoId) {
  const watch = `https://www.youtube.com/watch?v=${videoId}`;
  const sources = [`https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`];
  if (CONFIG.useNoembedFallback) sources.push(`https://noembed.com/embed?url=${encodeURIComponent(watch)}`);
  for (const url of sources) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      if (data && data.title) return { title: data.title, artist: (data.author_name || '').replace(/ - Topic$/, '') };
    } catch { /* coba sumber berikutnya */ }
  }
  return null;
}
