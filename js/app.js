import { CONFIG } from './config.js';
import { $, $$, el, icon, fmtTime, prefs, shuffledOrder } from './util.js';
import { createYouTubeEngine, fetchMeta } from './youtube.js';
import { listFiles, saveFile, removeFile, readDuration, recordFromFile, titleFromName } from './local-files.js';
import * as api from './api.js';
import * as audius from './audius.js';
import { decryptVault, vaultAvailable } from './vault.js';
import { lib, refOf } from './library.js';
import { findLyrics, activeIndex } from './lyrics.js';

/* ------------------------------------------------------------------ *
 * Status aplikasi
 * ------------------------------------------------------------------ */

const VIEWS = ['beranda', 'playlist', 'cari', 'pustaka', 'berkas', 'disukai', 'pengaturan'];

const state = {
  playlist: { id: '', title: 'Playlist pribadi', owner: '', enc: null, tracks: [], status: 'loading', error: '' },
  local: { tracks: [], status: 'loading', error: '', persistent: true },
  search: { source: prefs.get('searchSource', 'audius'), q: '', status: 'idle', results: [], next: null, error: '', loadingMore: false },
  trending: { status: 'idle', tracks: [] },
  route: { name: 'beranda', id: null },
  tab: 'queue',
  query: '',
  // Konteks pemutaran: salinan daftar yang sedang diputar dan urutannya. Antrean = urutan sesudah posisi saat ini.
  list: [],
  order: [],
  pos: -1,
  current: null,
  playing: false,
  shuffle: prefs.get('shuffle', false),
  repeat: prefs.get('repeat', 'off'), // off | all | one
  volume: prefs.get('volume', 80),
  muted: prefs.get('muted', false),
  failures: 0,
  skipTimer: null,
  seeking: false,
};

const dom = {
  player: $('#player'), minibarOpen: $('#minibar-open'), playerClose: $('#player-close'),
  seek: $('#seek'), timeNow: $('#time-now'), timeTotal: $('#time-total'),
  btnPlay: $('#btn-play'), btnPrev: $('#btn-prev'), btnNext: $('#btn-next'),
  btnShuffle: $('#btn-shuffle'), btnRepeat: $('#btn-repeat'),
  btnMute: $('#btn-mute'), volume: $('#volume'),
  pbThumb: $('#pb-thumb'), pbFill: $('#pb-progress-fill'),
  npText: $('#np-text'), ambientA: $('#ambient-a'), ambientB: $('#ambient-b'),
  npTitle: $('#np-title'), npArtist: $('#np-artist'), npStatus: $('#np-status'),
  miniTitle: $('#mini-title'), miniArtist: $('#mini-artist'),
  dialog: $('#menu-dialog'), dialogBody: $('#menu-body'), toast: $('#toast'),
  app: $('#app'), stageArt: $('#stage-art'), btnLike: $('#btn-like'), btnLyrics: $('#btn-lyrics'), btnQueue: $('#btn-queue'),
  tabQueue: $('#tab-queue'), tabLyrics: $('#tab-lyrics'), panelQueue: $('#panel-queue'), panelLyrics: $('#panel-lyrics'),
  lyricsBody: $('#lyrics-body'), lyricsFoot: $('#lyrics-foot'),
};

const isWide = () => matchMedia('(min-width: 1100px)').matches;

/* ------------------------------------------------------------------ *
 * Mesin pemutar: YouTube dan berkas lokal, dengan antarmuka sama
 * ------------------------------------------------------------------ */

const kindOf = (track) => (track.source === 'youtube' ? 'youtube' : 'audio');

const handlers = (source) => ({
  onPlaying(isPlaying) {
    if (!state.current || kindOf(state.current) !== source) return;
    state.playing = isPlaying;
    if (isPlaying) {
      state.failures = 0; clearNotice();
      if (state.current.unplayable) { state.current.unplayable = false; updateRowFlags(state.current); }
    }
    renderTransport();
  },
  onEnded() {
    if (!state.current || kindOf(state.current) !== source) return;
    if (state.repeat === 'one') { engineFor(state.current).seek(0); engineFor(state.current).play(); }
    else advance(true);
  },
  onError(message) {
    if (!state.current || kindOf(state.current) !== source) return;
    handleUnplayable(message);
  },
  onTime(position, duration) {
    if (!state.current || kindOf(state.current) !== source || state.seeking) return;
    updateSeek(position, duration);
  },
});

let ytEngine = null;
let ytFailed = null;
let audioEngine = null;

function createAudioEngine() {
  const h = handlers('audio');
  const audio = new Audio();
  audio.preload = 'metadata';
  let url = null;
  const release = () => { if (url) { URL.revokeObjectURL(url); url = null; } };
  const play = () => audio.play().catch((e) => {
    if (e && e.name === 'NotAllowedError') { h.onPlaying(false); showNotice('Browser menahan pemutaran otomatis. Tekan tombol putar.'); }
    else h.onError(audio.src.startsWith('blob:') ? 'Berkas ini rusak atau formatnya tidak didukung browser.' : 'Lagu ini tidak bisa dimuat. Periksa koneksi internet Anda.');
  });
  audio.addEventListener('play', () => h.onPlaying(true));
  audio.addEventListener('pause', () => h.onPlaying(false));
  audio.addEventListener('ended', () => h.onEnded());
  audio.addEventListener('timeupdate', () => h.onTime(audio.currentTime, audio.duration));
  audio.addEventListener('loadedmetadata', () => h.onTime(audio.currentTime, audio.duration));
  audio.addEventListener('error', () => h.onError(audio.src.startsWith('blob:') ? 'Berkas ini rusak atau formatnya tidak didukung browser.' : 'Lagu ini tidak bisa dimuat. Periksa koneksi internet Anda.'));
  return {
    load(track, autoplay) {
      release();
      if (track.blob) { url = URL.createObjectURL(track.blob); audio.src = url; } else audio.src = audius.streamUrl(track.audiusId);
      audio.volume = state.volume / 100; audio.muted = state.muted; if (autoplay) play(); },
    play, pause: () => audio.pause(), seek: (t) => { audio.currentTime = t; },
    setVolume: (v) => { audio.volume = v; }, setMuted: (m) => { audio.muted = m; },
    stop() { audio.pause(); audio.removeAttribute('src'); audio.load(); release(); },
  };
}

function engineFor(track) {
  if (track.source === 'youtube') return ytEngine;
  if (!audioEngine) audioEngine = createAudioEngine();
  return audioEngine;
}

function startYouTube(listId) {
  try {
    ytEngine = createYouTubeEngine($('#yt-slot'), handlers('youtube'), { listId });
    ytEngine.setVolume(state.volume / 100);
    ytEngine.setMuted(state.muted);
    ytEngine.ready.catch((err) => { ytFailed = err; });
  } catch (err) { ytFailed = err; }
}

// Pemutar YouTube dibutuhkan juga untuk hasil pencarian dan playlist saya, bukan hanya playlist bawaan.
function ensureYouTube() { if (!ytEngine) startYouTube(null); }

/* ------------------------------------------------------------------ *
 * Antrean
 * ------------------------------------------------------------------ */

function buildOrder(first) {
  state.order = state.shuffle ? shuffledOrder(state.list.length, first) : state.list.map((_, i) => i);
  state.pos = state.shuffle ? 0 : first;
}

function playFrom(list, index) {
  if (!list.length || !list[index]) return;
  state.list = list.slice(); // salinan, supaya antrean bisa diubah tanpa merusak daftar asal
  state.failures = 0;
  buildOrder(index);
  startTrack(state.order[state.pos]);
  if (!isWide() && list[index].source === 'youtube') openPlayerSheet();
}

function playShuffled(list) {
  if (!list.length) return;
  state.shuffle = true; prefs.set('shuffle', true);
  playFrom(list, Math.floor(Math.random() * list.length));
  renderTransport();
}

function startTrack(index) {
  clearTimeout(state.skipTimer);
  const track = state.list[index];
  if (!track) return;
  const previous = state.current;
  if (previous && kindOf(previous) !== kindOf(track)) engineFor(previous).stop();
  state.current = track;
  state.playing = false;
  clearNotice();
  renderNowPlaying();
  renderTransport();
  updateSeek(0, track.duration || 0);
  if (track.source !== 'local') lib.pushHistory(track);

  if (track.source === 'youtube') {
    if (track.embeddable === false) return handleUnplayable('Pemilik video melarang pemutaran di situs lain.');
    ensureYouTube();
    if (ytFailed) return handleUnplayable(ytFailed.message);
    ytEngine.load(track, true).catch((err) => handleUnplayable(err && err.message ? err.message : 'Pemutar tidak bisa dimuat.'));
  } else {
    engineFor(track).load(track, true);
  }
}

function handleUnplayable(message) {
  const track = state.current;
  if (!track) return;
  track.unplayable = true;
  state.playing = false;
  state.failures += 1;
  renderTransport();
  updateRowFlags(track);
  const canSkip = CONFIG.skipUnplayable && state.failures < state.list.length && state.list.length > 1;
  const notice = canSkip ? `${message} Melompat ke lagu berikutnya.` : message;
  showNotice(notice);
  if (!isWide() && !dom.player.classList.contains('is-open')) toast(notice);
  if (canSkip) state.skipTimer = setTimeout(() => advance(true), 2500);
}

// auto = true saat lagu selesai sendiri, false saat pengguna menekan tombol berikutnya.
function advance(auto) {
  if (!state.list.length) return;
  clearTimeout(state.skipTimer);
  if (state.pos + 1 >= state.order.length) {
    if (state.repeat === 'all') { buildOrder(state.shuffle ? -1 : 0); state.pos = 0; startTrack(state.order[0]); return; }
    if (auto && state.current) { engineFor(state.current).seek(0); engineFor(state.current).pause(); state.playing = false; renderTransport(); }
    return;
  }
  state.pos += 1;
  startTrack(state.order[state.pos]);
}

function retreat() {
  if (!state.current) return;
  const position = Number(dom.seek.value) || 0;
  if (position > 3) { engineFor(state.current).seek(0); updateSeek(0, Number(dom.seek.max)); return; }
  if (state.pos > 0) { state.pos -= 1; startTrack(state.order[state.pos]); return; }
  if (state.repeat === 'all') { state.pos = state.order.length - 1; startTrack(state.order[state.pos]); return; }
  engineFor(state.current).seek(0);
  updateSeek(0, Number(dom.seek.max));
}

function togglePlay() {
  if (!state.current) return;
  const engine = engineFor(state.current);
  if (state.playing) engine.pause(); else engine.play();
}

// Menambah ke antrean. Bila belum ada yang diputar, lagunya langsung diputar.
function enqueue(track, { next }) {
  if (!state.current) { playFrom([track], 0); toast(`Memutar “${track.title}”.`); return; }
  const index = state.list.push(track) - 1;
  if (next) state.order.splice(state.pos + 1, 0, index); else state.order.push(index);
  renderQueue();
  toast(next ? `“${track.title}” diputar berikutnya.` : `“${track.title}” ditambahkan ke antrean.`);
}

function jumpTo(k) {
  state.pos += 1 + k;
  startTrack(state.order[state.pos]);
}

function moveQueue(k, delta) {
  const a = state.pos + 1 + k;
  const b = a + delta;
  if (b <= state.pos || b >= state.order.length) return;
  [state.order[a], state.order[b]] = [state.order[b], state.order[a]];
  renderQueue();
  const item = $('#queue-list').children[k + delta];
  const btn = item && item.querySelector(delta < 0 ? '[data-act="up"]' : '[data-act="down"]');
  (btn && !btn.disabled ? btn : item && item.querySelector('[data-act="remove"]') || $('#tab-queue')).focus();
}

function removeFromQueue(k) {
  state.order.splice(state.pos + 1 + k, 1);
  renderQueue();
  const next = $('#queue-list').children[k];
  (next ? next.querySelector('.queue-main') : $('#tab-queue')).focus();
}

/* ------------------------------------------------------------------ *
 * Tampilan: pemutar
 * ------------------------------------------------------------------ */

function showNotice(text) { dom.npStatus.textContent = text; }
function clearNotice() { dom.npStatus.textContent = ''; }

let toastTimer = null;
function toast(message) {
  dom.toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { dom.toast.textContent = ''; }, 3800);
}

// Alamat gambar sampul sebuah lagu, atau null bila tidak ada (berkas lokal memakai piringan bawaan).
function coverOf(track) {
  if (!track) return null;
  if (track.audiusId || track.source === 'audius') return track.artwork || null;
  if (track.videoId) return `https://i.ytimg.com/vi/${track.videoId}/mqdefault.jpg`;
  return null;
}

// Latar ambient: dua lapisan bergantian supaya sampul baru muncul perlahan di atas yang lama.
let ambientKey = null;
let ambientFront = false;
function setAmbient(track) {
  const url = coverOf(track);
  const key = url || 'none';
  if (key === ambientKey) return;
  ambientKey = key;
  const next = ambientFront ? dom.ambientA : dom.ambientB;
  const prev = ambientFront ? dom.ambientB : dom.ambientA;
  if (!url) { dom.ambientA.classList.remove('on'); dom.ambientB.classList.remove('on'); return; }
  const img = new Image();
  img.onload = () => {
    if (ambientKey !== key) return; // lagu sudah berganti lagi
    next.style.backgroundImage = `url("${url}")`;
    next.classList.add('on');
    prev.classList.remove('on');
    ambientFront = !ambientFront;
  };
  img.onerror = () => { dom.ambientA.classList.remove('on'); dom.ambientB.classList.remove('on'); };
  img.src = url;
}

let shownKey = null;
function renderNowPlaying() {
  const t = state.current;
  const key = t ? t.key : null;
  if (key && key !== shownKey) {
    dom.npText.classList.remove('rise');
    void dom.npText.offsetWidth; // memulai ulang animasi
    dom.npText.classList.add('rise');
  }
  shownKey = key;
  if (t) dom.app.dataset.now = 'active';
  setAmbient(t);
  dom.player.dataset.mode = t ? t.source : 'idle';
  const art = t && t.source !== 'youtube' ? coverOf(t) : null;
  dom.stageArt.hidden = !art;
  if (art) dom.stageArt.src = art; else dom.stageArt.removeAttribute('src');
  dom.player.dataset.art = art ? 'yes' : 'no';
  dom.npTitle.textContent = t ? t.title : 'Belum ada lagu dipilih';
  dom.npArtist.textContent = t ? (t.artist || (t.source === 'local' ? 'Berkas lokal' : 'Artis tidak diketahui')) : 'Pilih lagu dari daftar, atau tekan Putar musik.';
  dom.miniTitle.textContent = t ? t.title : 'Belum ada lagu dipilih';
  dom.miniArtist.textContent = t ? (t.artist || (t.source === 'local' ? 'Berkas lokal' : 'Artis tidak diketahui')) : 'Ketuk untuk membuka pemutar';
  document.title = t ? `${t.title} | MusicKu` : 'MusicKu: cari dan putar musik tanpa iklan';
  setBarThumb(t);
  renderLike();
  onTrackChangedForLyrics();
  setMediaSession();
  highlightCurrent();
  renderQueue();
}

// Sampul kecil di bar pemutar: gambar YouTube bila ada, selain itu piringan bawaan dari CSS.
function setBarThumb(track) {
  dom.pbThumb.replaceChildren();
  dom.pbThumb.classList.remove('has-img');
  if (coverOf(track)) {
    dom.pbThumb.classList.add('has-img');
    dom.pbThumb.append(el('img', { src: coverOf(track), alt: '', width: 56, height: 56,
      onerror: (e) => { e.target.remove(); dom.pbThumb.classList.remove('has-img'); } }));
  }
}

function setIcon(button, name) { button.querySelector('use').setAttribute('href', `#i-${name}`); }

function renderTransport() {
  const has = Boolean(state.current);
  const label = state.playing ? 'Jeda' : 'Putar';
  for (const b of [dom.btnPlay]) { b.disabled = !has; b.setAttribute('aria-label', label); setIcon(b, state.playing ? 'pause' : 'play'); }
  dom.player.dataset.playing = String(state.playing);
  dom.app.dataset.playing = String(state.playing);
  dom.btnLyrics.disabled = !has;
  dom.btnQueue.disabled = !has;
  $('#sound-text').textContent = state.muted || state.volume === 0 ? 'SUARA MATI' : 'SUARA AKTIF';
  dom.btnPrev.disabled = !has;
  dom.btnNext.disabled = !has;
  dom.seek.disabled = !has;
  dom.btnShuffle.setAttribute('aria-pressed', String(state.shuffle));
  dom.btnRepeat.setAttribute('aria-pressed', String(state.repeat !== 'off'));
  dom.btnRepeat.dataset.mode = state.repeat;
  dom.btnRepeat.setAttribute('aria-label', { off: 'Ulangi: mati', all: 'Ulangi: semua lagu', one: 'Ulangi: satu lagu' }[state.repeat]);
  dom.btnMute.setAttribute('aria-pressed', String(state.muted));
  dom.btnMute.setAttribute('aria-label', state.muted ? 'Nyalakan suara' : 'Bisukan suara');
  setIcon(dom.btnMute, state.muted || state.volume === 0 ? 'mute' : 'volume');
  dom.volume.value = String(state.volume);
  setRangeFill(dom.volume, state.volume, 100);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
}

function setRangeFill(input, value, max) {
  input.style.setProperty('--p', `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`);
}

function updateSeek(position, duration) {
  const d = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const p = Number.isFinite(position) ? position : 0;
  dom.seek.max = String(Math.floor(d));
  dom.seek.value = String(Math.floor(p));
  dom.seek.setAttribute('aria-valuetext', `${fmtTime(p)} dari ${fmtTime(d)}`);
  dom.timeNow.textContent = fmtTime(p);
  dom.timeTotal.textContent = fmtTime(d);
  setRangeFill(dom.seek, p, d);
  dom.pbFill.style.width = `${d > 0 ? Math.min(100, (p / d) * 100) : 0}%`;
  syncLyrics(p);
  if (state.current && d && !state.current.duration) { state.current.duration = d; updateRowFlags(state.current); }
}

function openPlayerSheet() {
  dom.player.classList.add('is-open');
  document.body.classList.add('player-open');
  dom.minibarOpen.setAttribute('aria-expanded', 'true');
  if (!isWide()) dom.playerClose.focus();
}
function closePlayerSheet(returnFocus = true) {
  dom.player.classList.remove('is-open');
  document.body.classList.remove('player-open');
  dom.minibarOpen.setAttribute('aria-expanded', 'false');
  if (returnFocus && !isWide()) dom.minibarOpen.focus();
}

function setMediaSession() {
  if (!('mediaSession' in navigator) || !state.current) return;
  const t = state.current;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist || '', album: state.playlist.title,
      artwork: coverOf(t) ? [{ src: coverOf(t) }] : [],
    });
    navigator.mediaSession.setActionHandler('play', togglePlay);
    navigator.mediaSession.setActionHandler('pause', togglePlay);
    navigator.mediaSession.setActionHandler('previoustrack', retreat);
    navigator.mediaSession.setActionHandler('nexttrack', () => advance(false));
  } catch { /* Media Session tidak didukung penuh */ }
}

// Panel "Berikutnya": lagu setelah posisi sekarang, bisa diurutkan ulang, dihapus, atau dilompati.
function renderQueue() {
  const list = $('#queue-list');
  const upcoming = state.pos >= 0 ? state.order.slice(state.pos + 1) : [];
  list.replaceChildren();
  $('#queue-count').textContent = upcoming.length ? `(${upcoming.length})` : '';
  $('#queue-empty').hidden = upcoming.length > 0;
  upcoming.slice(0, 30).forEach((idx, k) => {
    const t = state.list[idx];
    list.append(el('li', { class: 'queue-item' },
      el('button', { class: 'queue-main', type: 'button', 'aria-label': `Putar sekarang: ${t.title}`, onclick: () => jumpTo(k) },
        el('span', { class: 'queue-name', text: t.title }),
        el('span', { class: 'queue-artist', text: t.artist || (t.source === 'local' ? 'Berkas lokal' : 'Artis tidak diketahui') })),
      el('button', { class: 'icon-btn', type: 'button', 'data-act': 'up', 'aria-label': `Naikkan ${t.title}`, disabled: k === 0, onclick: () => moveQueue(k, -1) }, icon('arrow-up')),
      el('button', { class: 'icon-btn', type: 'button', 'data-act': 'down', 'aria-label': `Turunkan ${t.title}`, disabled: k === upcoming.length - 1, onclick: () => moveQueue(k, 1) }, icon('arrow-down')),
      el('button', { class: 'icon-btn', type: 'button', 'data-act': 'remove', 'aria-label': `Hapus ${t.title} dari antrean`, onclick: () => removeFromQueue(k) }, icon('close'))));
  });
  if (upcoming.length > 30) list.append(el('li', { class: 'queue-more', text: `dan ${upcoming.length - 30} lagu lagi` }));
}

/* ------------------------------------------------------------------ *
 * Tampilan: komponen daftar lagu
 * ------------------------------------------------------------------ */

function trackLabel(track) {
  return `Putar ${track.title}${track.artist ? `, ${track.artist}` : ''}${track.unplayable ? ' (tidak bisa diputar)' : ''}`;
}

function trackRow(track, number, list, ctx = {}) {
  const index = list.indexOf(track);
  const isCurrent = state.current && state.current.key === track.key;
  const thumb = coverOf(track)
    ? el('img', { class: 'track-thumb', src: coverOf(track), width: 48, height: 48, alt: '', loading: 'lazy', decoding: 'async',
        onerror: (e) => { e.target.replaceWith(el('span', { class: 'track-thumb is-disc', 'aria-hidden': 'true' })); } })
    : el('span', { class: 'track-thumb is-disc', 'aria-hidden': 'true' });

  const main = el('button', { class: 'track-play', type: 'button', 'aria-label': trackLabel(track), onclick: () => playFrom(list, index) },
    el('span', { class: 'track-num', 'aria-hidden': 'true' }, el('span', { text: String(number) }), icon('play')),
    el('span', { class: 'track-main' }, thumb,
      el('span', { class: 'track-text' },
        el('span', { class: 'track-title', text: track.title }),
        el('span', { class: 'track-artist', text: track.artist || (track.source === 'local' ? 'Berkas lokal' : '') }))),
    el('span', { class: 'track-dur', text: track.duration ? fmtTime(track.duration) : '' }));

  const menu = el('button', { class: 'track-act', type: 'button', 'aria-label': `Aksi untuk ${track.title}`, 'aria-haspopup': 'dialog', onclick: () => openTrackMenu(track, ctx) }, icon('more'));

  return el('li', { class: `track${track.unplayable ? ' is-unplayable' : ''}`, 'data-key': track.key, ...(isCurrent ? { 'aria-current': 'true' } : {}) }, main, menu);
}

// Memperbarui baris di tempat (tanpa membangun ulang) supaya fokus keyboard dan posisi gulir tidak hilang.
function updateRowFlags(track) {
  for (const li of $$(`.track[data-key="${CSS.escape(track.key)}"]`)) {
    li.classList.toggle('is-unplayable', Boolean(track.unplayable));
    const dur = li.querySelector('.track-dur');
    if (dur) dur.textContent = track.duration ? fmtTime(track.duration) : '';
    li.querySelector('.track-play').setAttribute('aria-label', trackLabel(track));
  }
}

function highlightCurrent() {
  const key = state.current && state.current.key;
  for (const li of $$('.track')) {
    if (li.dataset.key === key) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current');
  }
}

const trackHead = () => el('div', { class: 'track-head', 'aria-hidden': 'true' },
  el('span', { text: '#' }), el('span', { text: 'Judul' }), el('span', { class: 'th-dur' }, icon('clock')));

function skeletonList(n = 7) {
  return el('ul', { class: 'skeleton', 'aria-hidden': 'true' },
    Array.from({ length: n }, () => el('li', {}, el('span', { class: 'sk-thumb' }), el('span', { class: 'sk-lines' }, el('span'), el('span')))));
}

function stateBox({ title, lines, error = false, action }) {
  return el('div', { class: `state-box${error ? ' is-error' : ''}` },
    el('h2', { text: title }),
    ...lines.map((l) => (typeof l === 'string' ? el('p', { text: l }) : l)),
    action || null);
}

const codeP = (before, code, after = '') => el('p', {}, before, el('code', { text: code }), after);
const linkBtn = (href, label, primary = false) => el('a', { class: `btn${primary ? ' btn-primary' : ''}`, href }, el('span', { text: label }));

function toTrack(raw) {
  if (raw.audiusId || raw.source === 'audius') {
    return { key: `au:${raw.audiusId}`, source: 'audius', audiusId: String(raw.audiusId), title: raw.title || 'Tanpa judul', artist: raw.artist || '', duration: raw.duration || 0, artwork: raw.artwork || '' };
  }
  return {
    key: `yt:${raw.videoId}`, source: 'youtube', videoId: raw.videoId,
    title: raw.title || 'Judul belum dimuat', artist: raw.artist || '',
    duration: raw.duration || 0, embeddable: raw.embeddable,
  };
}

/* ------------------------------------------------------------------ *
 * Dialog aksi lagu (menu titik tiga), ganti nama, hapus
 * ------------------------------------------------------------------ */

function showDialog(...nodes) {
  dom.dialogBody.replaceChildren(...nodes);
  if (!dom.dialog.open) dom.dialog.showModal();
}
function closeDialog() { if (dom.dialog.open) dom.dialog.close(); }

const sheetHead = (title, sub) => el('div', { class: 'sheet-head' }, el('h2', { id: 'menu-title', text: title }), sub ? el('p', { text: sub }) : null);
const sheetClose = (label = 'Tutup') => el('button', { class: 'btn sheet-close', type: 'button', onclick: closeDialog }, el('span', { text: label }));
function menuItem(iconName, label, onclick) {
  return el('button', { class: 'menu-item', type: 'button', onclick }, icon(iconName), el('span', { text: label }));
}

function libraryChanged(message) {
  if (message) toast(message);
  if (!lib.persistent) toast('Browser menolak menyimpan data. Perubahan hilang saat tab ditutup.');
  renderSidebar();
  renderLike();
  if (state.route.name === 'pustaka') renderLibrary();
  if (state.route.name === 'beranda') renderHome();
  if (state.route.name === 'disukai') renderFavorites();
}

function openTrackMenu(track, ctx) {
  const items = [
    menuItem('next', 'Putar berikutnya', () => { closeDialog(); enqueue(track, { next: true }); }),
    menuItem('list', 'Tambah ke antrean', () => { closeDialog(); enqueue(track, { next: false }); }),
  ];
  if (track.source !== 'local') {
    const fav = lib.isFavorite(track);
    items.push(menuItem(fav ? 'heart-fill' : 'heart', fav ? 'Hapus dari Lagu Disukai' : 'Sukai lagu', () => { closeDialog(); toggleFavorite(track); }));
    items.push(menuItem('plus', 'Tambah ke playlist saya…', () => renderPlaylistPicker(track)));
    if (ctx.playlistId) {
      items.push(menuItem('trash', 'Hapus dari playlist ini', () => {
        lib.removeTrack(ctx.playlistId, track);
        closeDialog();
        libraryChanged(`“${track.title}” dihapus dari playlist.`);
        const h = $('#pustaka-content h1'); if (h) h.focus();
      }));
    }
  } else {
    items.push(menuItem('trash', 'Hapus dari berkas saya', () => { closeDialog(); deleteLocal(track); }));
  }
  showDialog(sheetHead(track.title, track.artist || (track.source === 'local' ? 'Berkas lokal' : 'Artis tidak diketahui')), el('div', { class: 'menu-list' }, ...items), sheetClose());
}

function renderPlaylistPicker(track) {
  const playlists = lib.playlists();
  const addTo = (pl) => {
    const ok = lib.addTrack(pl.id, track);
    closeDialog();
    libraryChanged(ok ? `Ditambahkan ke “${pl.name}”.` : `Sudah ada di “${pl.name}”.`);
  };
  const input = el('input', { id: 'new-pl-name', type: 'text', maxlength: '80', required: true, autocomplete: 'off', placeholder: 'Misalnya: Santai sore' });
  const form = el('form', { class: 'sheet-form', onsubmit: (e) => {
    e.preventDefault();
    const pl = lib.create(input.value);
    addTo(pl);
  } },
    el('label', { for: 'new-pl-name', text: 'Atau buat playlist baru' }),
    el('div', { class: 'form-row' }, input, el('button', { class: 'btn btn-primary', type: 'submit' }, el('span', { text: 'Buat dan tambahkan' }))));
  showDialog(
    sheetHead('Tambah ke playlist', track.title),
    playlists.length
      ? el('div', { class: 'menu-list' }, ...playlists.map((pl) => menuItem('list', `${pl.name} (${pl.tracks.length} lagu)`, () => addTo(pl))))
      : el('p', { class: 'sheet-empty', text: 'Belum ada playlist. Buat yang pertama di bawah.' }),
    form,
    el('button', { class: 'btn sheet-close', type: 'button', onclick: () => openTrackMenu(track, {}) }, el('span', { text: 'Kembali' })));
}

function renderRenameDialog(pl) {
  const input = el('input', { id: 'rename-input', type: 'text', maxlength: '80', required: true, autocomplete: 'off', value: pl.name });
  showDialog(
    sheetHead('Ganti nama playlist'),
    el('form', { class: 'sheet-form', onsubmit: (e) => { e.preventDefault(); lib.rename(pl.id, input.value); closeDialog(); libraryChanged('Nama playlist diubah.'); const h = $('#pustaka-content h1'); if (h) h.focus(); } },
      el('label', { for: 'rename-input', text: 'Nama baru' }), input,
      el('div', { class: 'form-row form-row-actions' },
        el('button', { class: 'btn btn-primary', type: 'submit' }, el('span', { text: 'Simpan nama' })),
        sheetClose('Batal'))));
}

function renderDeleteDialog(pl) {
  showDialog(
    sheetHead(`Hapus “${pl.name}”?`, `${pl.tracks.length} lagu di playlist ini akan hilang dari browser ini. Lagunya sendiri tidak ikut terhapus dari sumbernya.`),
    el('div', { class: 'form-row form-row-actions' },
      el('button', { class: 'btn btn-danger', type: 'button', onclick: () => { lib.remove(pl.id); closeDialog(); renderSidebar(); location.hash = '#/pustaka'; toast(`Playlist “${pl.name}” dihapus.`); } }, el('span', { text: 'Hapus playlist' })),
      sheetClose('Batal')));
}

/* ------------------------------------------------------------------ *
 * Tampilan: playlist bawaan (data/playlist.json)
 * ------------------------------------------------------------------ */

// Formulir kata sandi untuk membuka playlist pribadi. Dipakai di halaman Playlist dan di Pengaturan.
function unlockForm(idPrefix) {
  const pass = el('input', { id: `${idPrefix}-pass`, type: 'password', autocomplete: 'current-password', required: true, placeholder: 'Kata sandi' });
  const remember = el('input', { id: `${idPrefix}-remember`, type: 'checkbox' });
  const msg = el('p', { class: 'form-error', role: 'alert' });
  const submit = el('button', { class: 'btn btn-primary', type: 'submit' }, el('span', { text: 'Buka' }));
  return el('form', { class: 'unlock-form', onsubmit: async (e) => {
    e.preventDefault();
    msg.textContent = '';
    submit.disabled = true;
    try { await unlockPlaylist(pass.value, remember.checked); }
    catch (err) { msg.textContent = err.message; pass.select(); }
    finally { submit.disabled = false; }
  } },
    el('label', { for: `${idPrefix}-pass`, text: 'Kata sandi' }),
    el('div', { class: 'form-row' }, pass, submit),
    el('label', { class: 'check', for: `${idPrefix}-remember` }, remember, el('span', { text: 'Ingat di perangkat ini (jangan dicentang di perangkat bersama)' })),
    msg);
}

function renderPlaylist() {
  const { status, tracks, error } = state.playlist;
  queueMicrotask(() => { renderSidebar(); if (state.route.name === 'beranda') renderHome(); if (state.route.name === 'pengaturan') renderPrivateSettings(); });
  const status$ = $('#playlist-status');
  const list$ = $('#playlist-tracks');
  status$.replaceChildren();
  list$.replaceChildren();
  const ready = status === 'ready' && tracks.length > 0;
  $('#play-all').disabled = !ready;
  $('#play-shuffle').disabled = !ready;
  $('#playlist-title').textContent = status === 'ready' ? state.playlist.title : 'Playlist pribadi';
  $('#playlist-meta').textContent = ready
    ? `${state.playlist.owner ? `Oleh ${state.playlist.owner}. ` : ''}${tracks.length} lagu.`
    : '';

  if (status === 'loading') {
    status$.append(el('p', { class: 'sr-only', text: 'Memuat playlist.' }), skeletonList());
    return;
  }
  if (status === 'none') {
    status$.append(stateBox({ title: 'Belum ada playlist pribadi', lines: ['Playlist pribadi dibuat lewat berkas terenkripsi. Langkahnya ada di README.'], action: linkBtn('#/cari', 'Cari musik', true) }));
    return;
  }
  if (status === 'locked') {
    status$.append(el('div', { class: 'state-box' },
      el('h2', { text: 'Playlist ini dikunci' }),
      el('p', { text: 'Isinya terenkripsi dan hanya bisa dibuka dengan kata sandi pemilik.' }),
      unlockForm('pl')));
    return;
  }
  if (status === 'error') {
    status$.append(stateBox({
      title: 'Playlist belum bisa dimuat', error: true,
      lines: [error || 'Terjadi kesalahan yang tidak dikenal.'],
      action: el('button', { class: 'btn', type: 'button', onclick: () => initPlaylist() }, el('span', { text: 'Coba lagi' })),
    }));
    return;
  }
  if (!tracks.length) {
    status$.append(stateBox({
      title: 'Playlist ini belum menampilkan lagu',
      lines: ['Tidak ada lagu yang bisa dibaca. Penyebab yang paling sering: playlist asalnya berstatus privat saat diambil, atau pemutar diblokir oleh browser.'],
      action: el('button', { class: 'btn', type: 'button', onclick: () => initPlaylist() }, el('span', { text: 'Coba lagi' })),
    }));
    return;
  }
  const q = state.query.trim().toLowerCase();
  const shown = tracks.filter((t) => !q || `${t.title} ${t.artist || ''}`.toLowerCase().includes(q));
  if (!shown.length) {
    status$.append(stateBox({ title: 'Tidak ada hasil', lines: [`Tidak ada lagu yang cocok dengan “${state.query.trim()}”. Coba kata kunci lain.`] }));
    return;
  }
  const frag = document.createDocumentFragment();
  shown.forEach((t) => frag.append(trackRow(t, tracks.indexOf(t) + 1, tracks)));
  list$.append(frag);
}

// Playlist pribadi: berkas data/playlist.enc.json terenkripsi. Tanpa kata sandi pemilik, isinya tidak terbaca.
async function initPlaylist() {
  const pl = state.playlist;
  pl.status = 'loading'; pl.error = '';
  renderPlaylist();

  let enc = null;
  try {
    const res = await fetch(CONFIG.playlistFile, { cache: 'no-cache' });
    if (res.ok) enc = await res.json();
  } catch { /* offline atau dibuka tanpa server: dianggap belum ada */ }
  pl.enc = enc;

  const kept = prefs.get('private', null);
  if (kept && kept.id) { await applyPrivate(kept); return; }
  pl.status = enc ? 'locked' : 'none';
  renderPlaylist();
}

async function unlockPlaylist(passphrase, remember) {
  const pl = state.playlist;
  if (!pl.enc) throw new Error('Tidak ada playlist pribadi untuk dibuka.');
  if (!vaultAvailable()) throw new Error('Membuka playlist pribadi butuh alamat HTTPS atau localhost.');
  if (!passphrase) throw new Error('Isi kata sandi dulu.');
  const data = await decryptVault(pl.enc, passphrase);
  if (!data || !data.id) throw new Error('Isi berkas pribadi tidak valid.');
  if (remember) prefs.set('private', data);
  await applyPrivate(data);
  toast('Playlist pribadi terbuka.');
}

// Kunci kembali: hapus salinan di perangkat ini dan muat ulang supaya tidak ada sisa di memori.
function lockPlaylist() {
  prefs.remove('private');
  location.reload();
}

async function applyPrivate(data) {
  const pl = state.playlist;
  Object.assign(pl, { id: data.id, title: data.title || 'Playlist pribadi', owner: data.owner || '' });
  const synced = Array.isArray(data.tracks) ? data.tracks.filter((t) => t && t.videoId) : [];
  if (synced.length) {
    pl.tracks = synced.map(toTrack);
    pl.status = 'ready';
    if (!ytEngine) startYouTube(null);
    renderPlaylist();
    return;
  }
  // Daftar lagu belum disimpan: minta pemutar membaca daftar ID videonya dari playlist asal.
  if (ytFailed) { ytEngine = null; ytFailed = null; $('#yt-slot').replaceChildren(); }
  if (!ytEngine) startYouTube(pl.id);
  try {
    await ytEngine.ready;
    const ids = await ytEngine.discover();
    pl.tracks = ids.map((videoId) => toTrack({ videoId }));
    pl.status = 'ready';
    renderPlaylist();
    hydrateTitles(pl.tracks);
  } catch (err) {
    pl.status = 'error';
    pl.error = err && err.message ? err.message : 'Pemutar tidak bisa dimuat.';
    renderPlaylist();
  }
}

// Mengisi judul lagu satu per satu (maksimal 4 permintaan bersamaan) saat daftar belum disinkronkan.
async function hydrateTitles(tracks) {
  const queue = tracks.filter((t) => t.title === 'Judul belum dimuat');
  const worker = async () => {
    while (queue.length) {
      const t = queue.shift();
      const meta = await fetchMeta(t.videoId);
      if (meta) { t.title = meta.title; t.artist = meta.artist; }
      else t.title = 'Lagu tanpa judul';
      for (const row of $$(`.track[data-key="${CSS.escape(t.key)}"]`)) {
        row.querySelector('.track-title').textContent = t.title;
        row.querySelector('.track-artist').textContent = t.artist;
        row.querySelector('.track-play').setAttribute('aria-label', trackLabel(t));
      }
      if (state.current && state.current.key === t.key) renderNowPlaying();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/* ------------------------------------------------------------------ *
 * Tampilan: cari musik
 * ------------------------------------------------------------------ */

const SOURCES = { audius: 'Bebas iklan', youtube: 'Katalog lengkap' };

async function runSearch(q, more = false) {
  const s = state.search;
  if (s.source === 'youtube' && !api.getKey()) { renderSearch(); return; }
  if (more) { s.loadingMore = true; }
  else { s.q = q; s.status = 'loading'; s.results = []; s.next = null; s.error = ''; }
  renderSearch();
  const source = s.source;
  try {
    const r = source === 'youtube'
      ? await api.searchVideos(s.q, more ? s.next : undefined)
      : await audius.searchTracks(s.q, more ? s.next : 0);
    if (s.source !== source) return; // sumber diganti selagi menunggu
    const seen = new Set(s.results.map((t) => t.key));
    s.results = s.results.concat(r.tracks.map(toTrack).filter((t) => !seen.has(t.key)));
    s.next = r.next;
    s.status = s.results.length ? 'ready' : 'empty';
  } catch (err) {
    if (s.source !== source) return;
    if (more) toast(err.message);
    else { s.status = 'error'; s.error = err.message; }
  } finally {
    s.loadingMore = false;
    renderSearch();
  }
}

function setSearchSource(source) {
  const s = state.search;
  if (s.source === source) return;
  s.source = source;
  prefs.set('searchSource', source);
  if (s.q) runSearch(s.q); else { s.status = 'idle'; renderSearch(); }
}

function renderSearch() {
  const s = state.search;
  const status$ = $('#cari-status');
  const list$ = $('#cari-tracks');
  const more$ = $('#cari-more');
  status$.replaceChildren(); list$.replaceChildren(); more$.replaceChildren();
  for (const b of $$('.src-tab')) {
    b.setAttribute('aria-pressed', String(b.dataset.src === s.source));
  }

  if (s.source === 'youtube' && !api.getKey()) {
    status$.append(stateBox({
      title: 'Katalog lengkap butuh kunci pencarian',
      lines: ['Tambahkan kunci di Pengaturan, bagian Lanjutan. Pencarian bebas iklan tetap bisa dipakai tanpa kunci.'],
      action: linkBtn('#/pengaturan', 'Buka Pengaturan', true),
    }));
    return;
  }
  if (s.status === 'idle') {
    status$.append(stateBox({ title: 'Mulai dengan satu kata kunci', lines: [s.source === 'audius'
      ? 'Ketik judul lagu atau nama artis di kolom pencarian. Musik di sini gratis dan tanpa iklan, dari artis independen. Hasilnya bisa langsung diputar, dimasukkan ke antrean, atau disimpan ke playlist.'
      : 'Ketik judul lagu atau nama artis di kolom pencarian. Katalog lengkap mencakup lebih banyak lagu populer, tetapi pemutarnya bisa menampilkan iklan.'] }));
    return;
  }
  if (s.status === 'loading') {
    status$.append(el('p', { class: 'sr-only', text: `Mencari ${s.q}.` }), skeletonList(6));
    return;
  }
  if (s.status === 'error') {
    status$.append(stateBox({
      title: 'Pencarian gagal', error: true, lines: [s.error],
      action: el('button', { class: 'btn', type: 'button', onclick: () => runSearch(s.q) }, el('span', { text: 'Coba lagi' })),
    }));
    return;
  }
  if (s.status === 'empty') {
    status$.append(stateBox({
      title: 'Tidak ada hasil',
      lines: [`Tidak ada lagu yang cocok dengan “${s.q}” di ${SOURCES[s.source].toLowerCase()}. Coba kata kunci yang lebih pendek atau ejaan lain.`],
      action: s.source === 'audius' ? el('button', { class: 'btn', type: 'button', onclick: () => setSearchSource('youtube') }, el('span', { text: 'Coba di Katalog lengkap' })) : null,
    }));
    return;
  }
  status$.append(el('p', { class: 'result-count', text: `${s.results.length} hasil untuk “${s.q}”.${s.source === 'audius' ? ' Musik dari Audius: hargai karya artisnya.' : ''}` }));
  const frag = document.createDocumentFragment();
  s.results.forEach((t, i) => frag.append(trackRow(t, i + 1, s.results)));
  list$.append(frag);
  if (s.next !== null && s.next !== undefined) {
    more$.append(el('button', { class: 'btn', type: 'button', disabled: s.loadingMore, onclick: () => runSearch(s.q, true) },
      el('span', { text: s.loadingMore ? 'Memuat…' : 'Muat hasil berikutnya' })));
  }
}

/* ------------------------------------------------------------------ *
 * Tampilan: pustaka (playlist saya, riwayat, impor)
 * ------------------------------------------------------------------ */

function renderLibrary() {
  const root = $('#pustaka-content');
  const { id } = state.route;
  if (id) {
    const pl = lib.get(id);
    if (!pl) {
      root.replaceChildren(el('header', { class: 'view-head' }, el('h1', { tabindex: '-1', text: 'Playlist tidak ditemukan' })),
        stateBox({ title: 'Playlist ini tidak ada di browser ini', lines: ['Mungkin sudah dihapus, atau dibuat di browser lain.'], action: linkBtn('#/pustaka', 'Kembali ke pustaka', true) }));
      return;
    }
    renderPlaylistDetail(root, pl);
    return;
  }
  renderLibraryHome(root);
}

function playlistCover(pl, cls = 'track-thumb') {
  const first = pl.tracks[0];
  const fallback = () => el('span', { class: `${cls} is-disc`, 'aria-hidden': 'true' });
  return first && coverOf(first)
    ? el('img', { class: cls, src: coverOf(first), width: 160, height: 160, alt: '', loading: 'lazy', decoding: 'async',
        onerror: (e) => { e.target.replaceWith(fallback()); } })
    : fallback();
}

// Sidebar (layar lebar): koleksi Anda, yaitu Lagu Disukai, Berkas saya, playlist bawaan, dan semua playlist buatan sendiri.
function renderSidebar() {
  const ul = $('#side-items');
  if (!ul) return;
  const r = state.route;
  const item = ({ href, cover, name, meta, current }) => el('li', {},
    el('a', { class: 'side-item', href, ...(current ? { 'aria-current': 'page' } : {}) },
      cover, el('span', { class: 'side-text' }, el('span', { class: 'side-name', text: name }), el('span', { class: 'side-meta', text: meta }))));
  const tile = (name) => el('span', { class: 'side-tile' }, icon(name));
  const items = [
    item({ href: '#/disukai', cover: tile('heart-fill'), name: 'Lagu Disukai', meta: `${lib.favorites().length} lagu`, current: r.name === 'disukai' }),
    item({ href: '#/berkas', cover: tile('folder'), name: 'Berkas saya', meta: `${state.local.tracks.length} berkas`, current: r.name === 'berkas' }),
  ];
  if (state.playlist.status === 'ready' && state.playlist.tracks.length) {
    items.push(item({ href: '#/playlist', cover: tile('list'), name: state.playlist.title, meta: `Playlist${state.playlist.owner ? ` \u2022 ${state.playlist.owner}` : ''}`, current: r.name === 'playlist' }));
  }
  for (const pl of lib.playlists()) {
    items.push(item({
      href: `#/pustaka/${encodeURIComponent(pl.id)}`, cover: playlistCover(pl, 'track-thumb'),
      name: pl.name, meta: `Playlist \u2022 ${pl.tracks.length} lagu`, current: r.name === 'pustaka' && r.id === pl.id,
    }));
  }
  ul.replaceChildren(...items);
  renderSideStatus();
}

// Kartu di dasar sidebar: menunjuk ke pencarian musik bebas iklan.
function renderSideStatus() {
  const box = $('#side-status');
  if (!box) return;
  box.replaceChildren(
    el('span', { class: 'side-tile' }, icon('note')),
    el('p', { class: 'side-card-title', text: 'Bebas iklan' }),
    el('p', { class: 'side-card-text', text: 'Cari dan putar musik dari artis independen, gratis dan tanpa iklan.' }),
    el('a', { class: 'side-card-link', href: '#/cari' }, el('span', { text: 'Jelajahi musik' }), icon('arrow-ne')));
}

/* ------------------------------------------------------------------ *
 * Beranda
 * ------------------------------------------------------------------ */

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return 'Selamat pagi,';
  if (h < 15) return 'Selamat siang,';
  if (h < 18) return 'Selamat sore,';
  return 'Selamat malam,';
}

function trackCard(track, list) {
  const cover = coverOf(track)
    ? el('img', { class: 'card-cover', src: coverOf(track), width: 160, height: 160, alt: '', loading: 'lazy', decoding: 'async',
        onerror: (e) => { e.target.replaceWith(el('span', { class: 'card-cover is-disc', 'aria-hidden': 'true' })); } })
    : el('span', { class: 'card-cover is-disc', 'aria-hidden': 'true' });
  return el('button', { class: 'card', type: 'button', 'aria-label': trackLabel(track), onclick: () => playFrom(list, list.indexOf(track)) },
    cover, el('span', { class: 'card-text' }, el('span', { class: 'card-name', text: track.title }), el('span', { class: 'card-meta', text: track.artist || 'Artis tidak diketahui' })));
}

function renderHome() {
  $('#greet').textContent = greeting();
  const extra = $('#home-extra');
  extra.replaceChildren();
  const sectionHead = (id, kicker, title) => el('div', { class: 'sec-head' }, el('div', {}, el('p', { class: 'eyebrow-sm', text: kicker }), el('h2', { id, text: title })));

  if (state.trending.status === 'ready' && state.trending.tracks.length) {
    const list = state.trending.tracks;
    extra.append(el('section', { class: 'home-row', 'aria-labelledby': 'home-trend' },
      sectionHead('home-trend', 'BEBAS IKLAN', 'Populer minggu ini'),
      el('ul', { class: 'card-grid' }, ...list.slice(0, 6).map((t) => el('li', {}, trackCard(t, list))))));
  }

  const hist = lib.history().map(toTrack);
  if (hist.length) {
    extra.append(el('section', { class: 'home-row', 'aria-labelledby': 'home-hist' },
      sectionHead('home-hist', 'TERAKHIR DIPUTAR', 'Lanjutkan mendengarkan'),
      el('ul', { class: 'card-grid' }, ...hist.slice(0, 6).map((t) => el('li', {}, trackCard(t, hist))))));
  }

  const cards = [];
  if (state.playlist.status === 'ready' && state.playlist.tracks.length) {
    cards.push({ href: '#/playlist', pl: { tracks: state.playlist.tracks }, name: state.playlist.title, meta: `Playlist \u2022 ${state.playlist.tracks.length} lagu` });
  }
  for (const pl of lib.playlists()) cards.push({ href: `#/pustaka/${encodeURIComponent(pl.id)}`, pl, name: pl.name, meta: `Playlist \u2022 ${pl.tracks.length} lagu` });
  if (cards.length) {
    extra.append(el('section', { class: 'home-row', 'aria-labelledby': 'home-pl' },
      sectionHead('home-pl', 'PLAYLIST ANDA', 'Koleksi playlist'),
      el('ul', { class: 'card-grid' }, ...cards.map((c) => el('li', {}, el('a', { class: 'card', href: c.href },
        playlistCover(c.pl, 'card-cover'),
        el('span', { class: 'card-text' }, el('span', { class: 'card-name', text: c.name }), el('span', { class: 'card-meta', text: c.meta }))))))));
  }
}

async function loadTrending() {
  const t = state.trending;
  if (t.status === 'loading') return;
  t.status = 'loading';
  try {
    t.tracks = (await audius.trendingTracks(12)).map(toTrack);
    t.status = 'ready';
  } catch {
    t.status = 'error'; // bagian ini tambahan; bila gagal, beranda tetap berfungsi tanpanya
  }
  if (state.route.name === 'beranda') renderHome();
}

function heroPlay() {
  if (state.playlist.status === 'ready' && state.playlist.tracks.length) return playFrom(state.playlist.tracks, 0);
  if (state.trending.status === 'ready' && state.trending.tracks.length && !lib.favorites().length && !lib.playlists().some((p) => p.tracks.length) && !state.local.tracks.length) return playFrom(state.trending.tracks, 0);
  const fav = lib.favorites().map(toTrack);
  if (fav.length) return playFrom(fav, 0);
  const pl = lib.playlists().find((p) => p.tracks.length);
  if (pl) return playFrom(pl.tracks.map(toTrack), 0);
  if (state.local.tracks.length) return playFrom(state.local.tracks, 0);
  toast('Belum ada lagu untuk diputar. Cari lagu atau tambahkan berkas musik.');
  location.hash = '#/cari';
  return undefined;
}

// Mencari dari mana pun (bilah atas, kartu suasana): isi kolom, buka halaman Cari, lalu jalankan.
function startSearch(q) {
  $('#cari-input').value = q;
  $('#top-search').value = q;
  if (location.hash !== '#/cari') { location.hash = '#/cari'; route(); }
  runSearch(q);
}

/* ------------------------------------------------------------------ *
 * Lagu disukai
 * ------------------------------------------------------------------ */

function toggleFavorite(track) {
  const on = lib.toggleFavorite(track);
  libraryChanged(on ? `“${track.title}” ditambahkan ke Lagu Disukai.` : `“${track.title}” dihapus dari Lagu Disukai.`);
}

function renderLike() {
  const t = state.current;
  const ok = Boolean(t && t.source !== 'local');
  const on = ok && lib.isFavorite(t);
  dom.btnLike.disabled = !ok;
  dom.btnLike.setAttribute('aria-pressed', String(on));
  dom.btnLike.setAttribute('aria-label', !t ? 'Sukai lagu' : !ok ? 'Sukai lagu (tidak tersedia untuk berkas lokal)' : on ? 'Batalkan suka' : 'Sukai lagu');
  setIcon(dom.btnLike, on ? 'heart-fill' : 'heart');
}

function renderFavorites() {
  const favs = lib.favorites().map(toTrack);
  const status$ = $('#disukai-status');
  const list$ = $('#fav-tracks');
  status$.replaceChildren(); list$.replaceChildren();
  $('#disukai-meta').textContent = favs.length ? `${favs.length} lagu.` : '';
  $('#play-fav').disabled = !favs.length;
  $('#shuffle-fav').disabled = !favs.length;
  if (!favs.length) {
    status$.append(stateBox({ title: 'Belum ada lagu disukai', lines: ['Tekan ikon hati di bar pemutar saat lagu diputar, atau pilih Sukai lagu dari titik tiga di samping lagu.'] }));
    return;
  }
  favs.forEach((t, i) => list$.append(trackRow(t, i + 1, favs)));
}

/* ------------------------------------------------------------------ *
 * Tab Antrean / Lirik dan pengambil lirik
 * ------------------------------------------------------------------ */

const lyr = { key: null, status: 'idle', result: null, pick: null, lines: [], active: -1, error: '', showCands: false, userScrollUntil: 0 };

function setTab(name, { focus = false } = {}) {
  state.tab = name;
  dom.player.dataset.tab = name;
  const isLy = name === 'lyrics';
  dom.tabQueue.setAttribute('aria-selected', String(!isLy)); dom.tabQueue.tabIndex = isLy ? -1 : 0;
  dom.tabLyrics.setAttribute('aria-selected', String(isLy)); dom.tabLyrics.tabIndex = isLy ? 0 : -1;
  dom.panelQueue.hidden = isLy;
  dom.panelLyrics.hidden = !isLy;
  dom.btnLyrics.setAttribute('aria-pressed', String(isLy));
  dom.btnQueue.setAttribute('aria-pressed', String(!isLy));
  if (isLy) loadLyrics();
  if (focus) (isLy ? dom.tabLyrics : dom.tabQueue).focus();
}

function onTrackChangedForLyrics() {
  const t = state.current;
  const key = t ? t.key : null;
  if (key === lyr.key) return;
  Object.assign(lyr, { key: null, status: 'idle', result: null, pick: null, lines: [], active: -1, error: '', showCands: false });
  if (state.tab === 'lyrics') loadLyrics(); else renderLyrics();
}

async function loadLyrics(override) {
  const t = state.current;
  if (!t) { renderLyrics(); return; }
  if (!override && lyr.key === t.key && lyr.status !== 'error') { renderLyrics(); return; }
  lyr.key = t.key; lyr.status = 'loading'; lyr.error = ''; lyr.showCands = false; lyr.active = -1;
  renderLyrics();
  try {
    const r = await findLyrics(t, override);
    if (lyr.key !== t.key) return;
    lyr.result = r;
    pickLyrics(r.best);
  } catch (err) {
    if (lyr.key !== t.key) return;
    lyr.status = 'error'; lyr.error = err.message;
  }
  renderLyrics();
}

function pickLyrics(item) {
  lyr.pick = item;
  lyr.lines = item ? item.synced : [];
  lyr.status = item ? 'ready' : 'notfound';
  lyr.showCands = false;
  lyr.active = -1;
}

function renderLyrics() {
  const body = dom.lyricsBody;
  const foot = dom.lyricsFoot;
  body.replaceChildren(); foot.replaceChildren();
  const t = state.current;
  if (!t) { body.append(el('p', { class: 'lyrics-msg', text: 'Putar sebuah lagu untuk melihat liriknya.' })); return; }

  if (lyr.status === 'loading' || lyr.status === 'idle') {
    body.append(el('p', { class: 'sr-only', text: 'Mencari lirik.' }), skeletonList(4));
    return;
  }
  if (lyr.status === 'error') {
    body.append(el('p', { class: 'lyrics-msg', text: lyr.error }),
      el('button', { class: 'btn', type: 'button', onclick: () => loadLyrics() }, el('span', { text: 'Coba lagi' })));
    return;
  }

  const cands = (lyr.result && lyr.result.candidates) || [];
  const searchForm = () => {
    const q = lyr.result ? lyr.result.query : { artist: t.artist || '', title: t.title };
    const input = el('input', { id: 'ly-q', type: 'text', autocomplete: 'off', value: `${q.artist ? `${q.artist} - ` : ''}${q.title}` });
    return el('form', { class: 'lyrics-search', onsubmit: (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      const parts = v.split(/\s+-\s+/);
      loadLyrics(parts.length > 1 ? { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() } : { artist: '', title: v });
    } },
      el('label', { for: 'ly-q', text: 'Cari dengan format "Artis - Judul"' }),
      el('div', { class: 'form-row' }, input, el('button', { class: 'btn', type: 'submit' }, el('span', { text: 'Cari lirik' }))));
  };
  const candList = () => el('ul', { class: 'cand-list', 'aria-label': 'Versi lirik lain' }, ...cands.map((c) => el('li', {},
    el('button', { class: 'cand', type: 'button', onclick: () => { pickLyrics(c); renderLyrics(); } },
      el('span', { text: c.title || 'Tanpa judul' }),
      el('span', { class: 'cand-sub', text: `${c.artist || 'Artis tidak diketahui'}${c.duration ? ` \u2022 ${fmtTime(c.duration)}` : ''}${c.synced.length ? ' \u2022 berjalan' : ''}` })))));

  if (lyr.status === 'notfound') {
    body.append(el('p', { class: 'lyrics-msg' }, 'Lirik untuk ', el('strong', { text: `“${t.title}”` }), ' belum ditemukan, atau durasinya tidak cocok. Coba ubah kata kuncinya.'),
      searchForm(), cands.length ? el('p', { class: 'lyrics-note', text: 'Atau pilih versi terdekat:' }) : null, cands.length ? candList() : null);
  } else if (lyr.pick.instrumental) {
    body.append(el('p', { class: 'lyrics-msg', text: 'Lagu ini instrumental, jadi tidak ada lirik.' }));
  } else if (lyr.lines.length) {
    lyr.lines.forEach((l, i) => {
      if (!l.text) { body.append(el('div', { class: 'ly-gap', 'data-i': String(i), 'aria-hidden': 'true' })); return; }
      body.append(el('button', { class: 'ly-line', type: 'button', 'data-i': String(i), onclick: () => seekToLine(l.t) }, l.text));
    });
  } else {
    body.append(el('p', { class: 'lyrics-note', text: 'Lirik ini belum bertanda waktu, jadi tidak ikut bergulir.' }), el('p', { class: 'ly-plain', text: lyr.pick.plain }));
  }
  if (lyr.showCands && cands.length) body.prepend(candList());

  const credit = el('span', {}, 'Lirik dari ', el('a', { href: 'https://lrclib.net', target: '_blank', rel: 'noopener', text: 'LRCLIB' }), '. Hak cipta milik penciptanya.');
  foot.append(credit);
  if (lyr.status === 'ready' && cands.length > 1) {
    foot.append(el('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { lyr.showCands = !lyr.showCands; renderLyrics(); } }, el('span', { text: lyr.showCands ? 'Sembunyikan pilihan' : 'Bukan lagu ini?' })));
  }
  syncLyrics(Number(dom.seek.value) || 0, true);
}

function seekToLine(time) {
  if (!state.current) return;
  engineFor(state.current).seek(time);
  updateSeek(time, Number(dom.seek.max));
}

// Menyorot baris yang sedang dinyanyikan dan menggulirkannya ke tengah, kecuali pengguna sedang menggulir sendiri.
function syncLyrics(position, force = false) {
  if (state.tab !== 'lyrics' || lyr.status !== 'ready' || !lyr.lines.length) return;
  const idx = activeIndex(lyr.lines, position);
  if (idx === lyr.active && !force) return;
  lyr.active = idx;
  for (const node of dom.lyricsBody.querySelectorAll('.ly-line')) {
    const i = Number(node.dataset.i);
    node.classList.toggle('is-active', i === idx);
    node.classList.toggle('is-past', i < idx);
    if (i === idx) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
  }
  const active = dom.lyricsBody.querySelector('.ly-line.is-active');
  if (active && Date.now() > lyr.userScrollUntil) {
    const box = dom.lyricsBody;
    const top = active.offsetTop - box.clientHeight / 2 + active.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, top), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}

function renderLibraryHome(root) {
  const playlists = lib.playlists();
  const history = lib.history().map(toTrack);

  const nameInput = el('input', { id: 'new-playlist-name', type: 'text', maxlength: '80', required: true, autocomplete: 'off', placeholder: 'Misalnya: Santai sore' });
  const createForm = el('form', { class: 'inline-form', onsubmit: (e) => {
    e.preventDefault();
    const pl = lib.create(nameInput.value);
    libraryChanged(`Playlist “${pl.name}” dibuat.`);
    location.hash = `#/pustaka/${encodeURIComponent(pl.id)}`;
  } },
    el('label', { for: 'new-playlist-name', text: 'Nama playlist baru' }),
    el('div', { class: 'form-row' }, nameInput, el('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), el('span', { text: 'Buat playlist' }))));

  const importInput = el('input', { id: 'import-url', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'Tempel tautan playlist' });
  const importStatus = el('p', { class: 'setting-status', role: 'status', 'aria-live': 'polite' });
  const importBtn = el('button', { class: 'btn', type: 'submit' }, el('span', { text: 'Impor playlist' }));
  const importForm = el('form', { class: 'inline-form', onsubmit: async (e) => {
    e.preventDefault();
    const id = api.parsePlaylistId(importInput.value);
    if (!id) { importStatus.textContent = 'Tautan playlist tidak dikenali. Tempel tautan lengkapnya.'; return; }
    if (!api.getKey()) { importStatus.replaceChildren('Impor butuh kunci katalog lengkap. ', el('a', { href: '#/pengaturan', text: 'Buka Pengaturan' }), '.'); return; }
    importBtn.disabled = true;
    importStatus.textContent = 'Mengambil daftar lagu…';
    try {
      const data = await api.fetchPlaylist(id);
      if (!data.tracks.length) { importStatus.textContent = 'Playlist itu tidak berisi lagu yang bisa diimpor.'; return; }
      const pl = lib.create(data.title, data.tracks);
      libraryChanged(`${data.tracks.length} lagu diimpor ke “${pl.name}”.`);
      location.hash = `#/pustaka/${encodeURIComponent(pl.id)}`;
    } catch (err) {
      importStatus.textContent = err.message;
    } finally {
      importBtn.disabled = false;
    }
  } },
    el('label', { for: 'import-url', text: 'Tautan playlist' }),
    el('div', { class: 'form-row' }, importInput, importBtn),
    importStatus);

  const historyBlock = history.length
    ? [trackHead(), el('ol', { class: 'tracks', 'aria-label': 'Terakhir diputar' }, ...history.map((t, i) => trackRow(t, i + 1, history))),
       el('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { lib.clearHistory(); renderLibrary(); toast('Riwayat dihapus.'); const h = $('#pustaka-content h1'); if (h) h.focus(); } }, el('span', { text: 'Hapus riwayat' }))]
    : [el('p', { class: 'section-empty', text: 'Belum ada riwayat. Lagu yang Anda putar akan tercatat di sini.' })];

  root.replaceChildren(
    el('header', { class: 'view-head' },
      el('p', { class: 'view-kicker', text: 'Tersimpan di browser ini' }),
      el('h1', { tabindex: '-1', text: 'Pustaka' }),
      el('p', { class: 'view-meta', text: playlists.length ? `${playlists.length} playlist.` : 'Belum ada playlist.' })),
    lib.persistent ? null : el('div', { class: 'state-box is-error' }, el('p', { text: 'Browser menolak penyimpanan lokal. Playlist hanya bertahan selama tab ini terbuka.' })),
    createForm,
    playlists.length
      ? el('ul', { class: 'card-grid', 'aria-label': 'Playlist saya' }, ...playlists.map((pl) =>
          el('li', {}, el('a', { class: 'card', href: `#/pustaka/${encodeURIComponent(pl.id)}` },
            playlistCover(pl, 'card-cover'),
            el('span', { class: 'card-text' }, el('span', { class: 'card-name', text: pl.name }), el('span', { class: 'card-meta', text: `Playlist \u2022 ${pl.tracks.length} lagu` }))))))
      : stateBox({ title: 'Belum ada playlist', lines: ['Buat satu di atas, lalu isi lewat titik tiga di samping lagu. Atau impor playlist dari tautan di bagian bawah halaman ini.'] }),
    el('section', { class: 'lib-section', 'aria-labelledby': 'hist-title' }, el('h2', { id: 'hist-title', text: 'Terakhir diputar' }), ...historyBlock),
    el('section', { class: 'lib-section', 'aria-labelledby': 'imp-title' },
      el('h2', { id: 'imp-title', text: 'Impor playlist' }),
      el('p', { text: 'Menyalin isi sebuah playlist menjadi playlist di MusicKu, lalu Anda bebas menambah dan menghapus lagu tanpa mengubah aslinya. Butuh kunci katalog lengkap.' }),
      importForm));
}

function renderPlaylistDetail(root, pl) {
  const tracks = pl.tracks.map(toTrack);
  root.replaceChildren(
    el('header', { class: 'view-head' },
      el('p', { class: 'view-kicker' }, el('a', { href: '#/pustaka', text: 'Pustaka' }), ' / Playlist saya'),
      el('h1', { tabindex: '-1', text: pl.name }),
      el('p', { class: 'view-meta', text: `${tracks.length} lagu.` }),
      el('div', { class: 'view-actions' },
        el('button', { class: 'play-fab', type: 'button', disabled: !tracks.length, 'aria-label': 'Putar playlist', title: 'Putar playlist', onclick: () => playFrom(tracks, 0) }, icon('play')),
        el('button', { class: 'icon-btn icon-lg', type: 'button', disabled: !tracks.length, 'aria-label': 'Putar acak', title: 'Putar acak', onclick: () => playShuffled(tracks) }, icon('shuffle')),
        el('button', { class: 'btn btn-quiet', type: 'button', onclick: () => renderRenameDialog(pl) }, el('span', { text: 'Ganti nama' })),
        el('button', { class: 'btn btn-quiet', type: 'button', onclick: () => renderDeleteDialog(pl) }, el('span', { text: 'Hapus playlist' })))),
    tracks.length
      ? el('div', {}, trackHead(), el('ol', { class: 'tracks', 'aria-label': `Lagu di ${pl.name}` }, ...tracks.map((t, i) => trackRow(t, i + 1, tracks, { playlistId: pl.id }))))
      : stateBox({ title: 'Playlist ini masih kosong', lines: ['Cari lagu di halaman Cari, lalu pilih titik tiga di samping lagu dan Tambah ke playlist saya.'], action: linkBtn('#/cari', 'Cari lagu', true) }));
}

/* ------------------------------------------------------------------ *
 * Tampilan: pengaturan
 * ------------------------------------------------------------------ */

function renderSettings() {
  renderPrivateSettings();
  renderInstall();
  const key = api.getKey();
  $('#key-status').textContent = key ? `Kunci tersimpan, berakhiran ${key.slice(-4)}.` : '';
}

// Bagian "Playlist pribadi" di Pengaturan: hanya muncul bila ada berkas terenkripsi di situs ini.
function renderPrivateSettings() {
  const sec = $('#private-section');
  const box = $('#private-box');
  const { status, enc, title } = state.playlist;
  sec.hidden = !enc && status !== 'ready';
  if (sec.hidden) return;
  if (status === 'ready') {
    box.replaceChildren(
      el('p', { text: `“${title}” sedang terbuka di perangkat ini.${prefs.get('private', null) ? ' Salinannya tersimpan di perangkat ini.' : ''}` }),
      el('button', { class: 'btn', type: 'button', onclick: lockPlaylist }, el('span', { text: 'Kunci kembali' })));
  } else if (status === 'locked') {
    box.replaceChildren(el('p', { text: 'Playlist ini terkunci dan hanya bisa dibuka dengan kata sandi pemilik.' }), unlockForm('st'));
  } else {
    box.replaceChildren(el('p', { text: status === 'loading' ? 'Memeriksa playlist pribadi…' : (state.playlist.error || 'Playlist pribadi belum bisa dimuat.') }));
  }
}

/* ------------------------------------------------------------------ *
 * Pasang sebagai aplikasi (PWA) dan mode offline
 * ------------------------------------------------------------------ */

let deferredInstall = null;
let offlineReady = false;

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canInstallHere = () => location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !canInstallHere()) return;
  navigator.serviceWorker.register('sw.js').catch(() => { /* tanpa service worker aplikasi tetap jalan, hanya tidak offline */ });
  navigator.serviceWorker.ready.then(() => { offlineReady = true; renderInstall(); });
}

function renderInstall() {
  const box = $('#install-box');
  if (!box) return;
  const nodes = [];
  if (isStandalone()) {
    nodes.push(el('p', { text: 'MusicKu sedang berjalan sebagai aplikasi.' }));
  } else if (!canInstallHere()) {
    nodes.push(el('p', { text: 'Pemasangan butuh alamat HTTPS. Terbitkan MusicKu lebih dulu, lalu buka alamat HTTPS-nya.' }));
  } else if (deferredInstall) {
    nodes.push(el('p', { text: 'Muncul di layar utama atau menu aplikasi, dan tetap terbuka tanpa internet.' }),
      el('button', { class: 'btn btn-primary', type: 'button', onclick: installApp }, icon('plus'), el('span', { text: 'Pasang MusicKu' })));
  } else if (isIos()) {
    nodes.push(el('p', { text: 'Di Safari: ketuk Bagikan, lalu Tambahkan ke Layar Utama.' }));
  } else {
    nodes.push(el('p', { text: 'Pilih Pasang aplikasi di menu browser Anda, atau klik ikon pasang di kolom alamat.' }));
  }
  if (!offlineReady) nodes.push(el('p', { class: 'setting-note', text: 'Mode offline belum aktif.' }));
  box.replaceChildren(...nodes);
}

async function installApp() {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  const choice = await deferredInstall.userChoice;
  deferredInstall = null;
  renderInstall();
  if (choice.outcome === 'dismissed') toast('Pemasangan dibatalkan. Anda bisa mencobanya lagi kapan saja.');
}

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; renderInstall(); });
window.addEventListener('appinstalled', () => { deferredInstall = null; renderInstall(); toast('MusicKu terpasang.'); });

function bindSettings() {
  const status = $('#key-status');
  $('#key-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#key-input');
    const value = input.value.trim();
    if (!value) { status.textContent = 'Tempel kunci dulu, lalu tekan Simpan.'; input.focus(); return; }
    const ok = api.setKey(value);
    input.value = '';
    status.textContent = ok ? `Kunci disimpan, berakhiran ${value.slice(-4)}. Tekan Uji untuk memastikan kunci diterima.` : 'Browser menolak menyimpan kunci. Penyimpanan lokal mungkin dimatikan.';
    renderSearch();
  });
  $('#key-test').addEventListener('click', async () => {
    if (!api.getKey()) { status.textContent = 'Belum ada kunci untuk diuji.'; return; }
    status.textContent = 'Menguji kunci…';
    try { await api.testKey(); status.textContent = 'Kunci diterima. Katalog lengkap siap dipakai.'; }
    catch (err) { status.textContent = err.message; }
  });
  $('#key-clear').addEventListener('click', () => {
    api.clearKey();
    status.textContent = 'Kunci dihapus dari browser ini.';
    if (state.search.source === 'youtube') state.search = { ...state.search, q: '', status: 'idle', results: [], next: null, error: '', loadingMore: false };
    renderSearch();
  });

  const dataStatus = $('#data-status');
  $('#export-lib').addEventListener('click', () => {
    const blob = new Blob([lib.exportJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'musicku-pustaka.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dataStatus.textContent = `${lib.playlists().length} playlist, ${lib.favorites().length} lagu disukai, dan ${lib.history().length} riwayat diekspor ke musicku-pustaka.json.`;
  });
  $('#import-lib').addEventListener('click', () => $('#import-lib-input').click());
  $('#import-lib-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { added, skipped } = lib.importJson(await file.text());
      renderSidebar();
      dataStatus.textContent = `${added} playlist ditambahkan${skipped ? `, ${skipped} dilewati karena sudah ada` : ''}.`;
    } catch (err) { dataStatus.textContent = err.message; }
  });
}

/* ------------------------------------------------------------------ *
 * Data: berkas lokal
 * ------------------------------------------------------------------ */

function localTrack(rec) {
  return { key: `local:${rec.id}`, id: rec.id, source: 'local', title: titleFromName(rec.name), artist: '', duration: rec.duration || 0, blob: rec.blob };
}

async function initLocal() {
  state.local.status = 'loading';
  renderLocal();
  try {
    state.local.tracks = (await listFiles()).map(localTrack);
    state.local.status = 'ready';
  } catch (err) {
    state.local.persistent = false;
    state.local.status = 'ready';
    state.local.error = err.message;
  }
  renderLocal();
}

function renderLocal() {
  const { status, tracks, error, persistent } = state.local;
  const status$ = $('#berkas-status');
  const list$ = $('#local-tracks');
  status$.replaceChildren();
  list$.replaceChildren();
  $('#play-local').disabled = !tracks.length;
  $('#berkas-meta').textContent = tracks.length
    ? `${tracks.length} berkas. Tidak diunggah ke server mana pun.`
    : 'Berkas yang Anda pilih tetap berada di perangkat ini.';

  if (status === 'loading') {
    status$.append(el('p', { class: 'sr-only', text: 'Memuat berkas tersimpan.' }), skeletonList(3));
    return;
  }
  const notes = [];
  if (status === 'error') notes.push(stateBox({ title: 'Berkas tersimpan tidak bisa dibaca', error: true, lines: [error] }));
  if (!persistent) notes.push(stateBox({ title: 'Berkas tidak akan tersimpan', lines: ['Browser ini menolak penyimpanan lokal. Berkas hanya bertahan selama tab terbuka.'] }));
  if (!tracks.length && status !== 'error') {
    notes.push(stateBox({
      title: 'Belum ada berkas musik',
      lines: ['Tekan Pilih berkas musik di atas, atau tarik berkas MP3, M4A, OGG, atau WAV ke jendela ini. Berkas lalu muncul di sini dan bisa diputar bergantian dengan playlist.'],
    }));
  }
  status$.append(...notes);
  const frag = document.createDocumentFragment();
  tracks.forEach((t, i) => frag.append(trackRow(t, i + 1, tracks)));
  list$.append(frag);
  renderSidebar();
}

async function addLocalFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|weba)$/i.test(f.name));
  const skipped = fileList.length - files.length;
  if (!files.length) { $('#berkas-meta').textContent = 'Tidak ada berkas audio yang dikenali. Pilih MP3, M4A, OGG, WAV, atau FLAC.'; return; }
  for (const file of files) {
    const rec = recordFromFile(file, await readDuration(file));
    if (state.local.persistent) {
      try { await saveFile(rec); } catch { state.local.persistent = false; }
    }
    state.local.tracks.push(localTrack(rec));
  }
  state.local.status = 'ready';
  renderLocal();
  $('#berkas-meta').textContent = `${files.length} berkas ditambahkan${skipped ? `, ${skipped} dilewati karena bukan audio` : ''}. Tidak diunggah ke server mana pun.`;
}

async function deleteLocal(track) {
  if (state.current && state.current.key === track.key) {
    engineFor(track).stop();
    state.current = null; state.playing = false;
    renderNowPlaying(); renderTransport(); updateSeek(0, 0);
  }
  try { await removeFile(track.id); } catch { /* sudah tidak ada */ }
  state.local.tracks = state.local.tracks.filter((t) => t.key !== track.key);
  renderLocal();
  $('#berkas-meta').textContent = `“${track.title}” dihapus dari browser ini. Berkas aslinya di perangkat tidak berubah.`;
}

/* ------------------------------------------------------------------ *
 * Navigasi dan kontrol
 * ------------------------------------------------------------------ */

function parseRoute() {
  const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
  return { name: VIEWS.includes(name) ? name : 'beranda', id: id ? decodeURIComponent(id) : null };
}

let focusNewPlaylist = false;

function route(focus = false) {
  const r = parseRoute();
  state.route = r;
  for (const v of VIEWS) $(`#view-${v}`).hidden = v !== r.name;
  for (const a of $$('[data-view]')) {
    if (a.dataset.view === r.name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  renderSidebar();
  if (r.name === 'beranda') renderHome();
  if (r.name === 'disukai') renderFavorites();
  if (r.name === 'pustaka') renderLibrary();
  if (r.name === 'cari') renderSearch();
  if (r.name === 'pengaturan') renderSettings();
  if (focusNewPlaylist && r.name === 'pustaka' && !r.id) { focusNewPlaylist = false; const i = $('#new-playlist-name'); if (i) i.focus(); }
  else if (focus) { const h1 = $(`#view-${r.name} h1`); if (h1) h1.focus(); }
  return r;
}

function bind() {
  window.addEventListener('hashchange', () => route(true));

  $('#hero-play').addEventListener('click', heroPlay);
  for (const b of $$('.mood-card')) b.addEventListener('click', () => startSearch(b.dataset.q));
  $('#nav-back').addEventListener('click', () => history.back());
  $('#nav-forward').addEventListener('click', () => history.forward());
  $('#top-search-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#top-search').value.trim(); if (q) startSearch(q); });
  $('#add-music').addEventListener('click', () => { location.hash = '#/berkas'; route(); $('#file-input').click(); });
  $('#play-fav').addEventListener('click', () => playFrom(lib.favorites().map(toTrack), 0));
  $('#shuffle-fav').addEventListener('click', () => playShuffled(lib.favorites().map(toTrack)));
  dom.btnLike.addEventListener('click', () => { if (state.current && state.current.source !== 'local') toggleFavorite(state.current); });

  // Tab Antrean / Lirik: panah kiri-kanan memindahkan, sesuai pola tab ARIA.
  dom.tabQueue.addEventListener('click', () => setTab('queue'));
  dom.tabLyrics.addEventListener('click', () => setTab('lyrics'));
  $('[role="tablist"]').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    setTab(e.key === 'ArrowLeft' || e.key === 'Home' ? 'queue' : 'lyrics', { focus: true });
  });
  dom.btnLyrics.addEventListener('click', () => { if (!isWide()) openPlayerSheet(); setTab('lyrics'); });
  dom.btnQueue.addEventListener('click', () => { if (!isWide()) openPlayerSheet(); setTab('queue'); });
  for (const evt of ['wheel', 'touchmove']) dom.lyricsBody.addEventListener(evt, () => { lyr.userScrollUntil = Date.now() + 4000; }, { passive: true });

  $('#play-all').addEventListener('click', () => playFrom(state.playlist.tracks, 0));
  $('#play-shuffle').addEventListener('click', () => playShuffled(state.playlist.tracks));
  $('#play-local').addEventListener('click', () => playFrom(state.local.tracks, 0));

  $('#search').addEventListener('input', (e) => { state.query = e.target.value; renderPlaylist(); highlightCurrent(); });

  for (const b of $$('.src-tab')) b.addEventListener('click', () => setSearchSource(b.dataset.src));
  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#cari-input').value.trim();
    if (q) runSearch(q);
  });

  $('#pick-files').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', async (e) => { await addLocalFiles(e.target.files); e.target.value = ''; });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragDepth++; document.body.classList.add('is-dragging'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('is-dragging'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('is-dragging');
    if (e.dataTransfer && e.dataTransfer.files.length) { location.hash = '#/berkas'; route(); await addLocalFiles(e.dataTransfer.files); }
  });

  dom.btnPlay.addEventListener('click', togglePlay);
  dom.btnNext.addEventListener('click', () => advance(false));
  dom.btnPrev.addEventListener('click', retreat);

  dom.btnShuffle.addEventListener('click', () => {
    state.shuffle = !state.shuffle; prefs.set('shuffle', state.shuffle);
    if (state.list.length && state.current) buildOrder(state.list.indexOf(state.current));
    renderTransport(); renderQueue();
  });
  dom.btnRepeat.addEventListener('click', () => {
    state.repeat = { off: 'all', all: 'one', one: 'off' }[state.repeat]; prefs.set('repeat', state.repeat); renderTransport();
  });

  dom.seek.addEventListener('input', () => {
    state.seeking = true;
    const v = Number(dom.seek.value);
    dom.timeNow.textContent = fmtTime(v); setRangeFill(dom.seek, v, Number(dom.seek.max));
    dom.seek.setAttribute('aria-valuetext', `${fmtTime(v)} dari ${fmtTime(Number(dom.seek.max))}`);
  });
  dom.seek.addEventListener('change', () => {
    if (state.current) engineFor(state.current).seek(Number(dom.seek.value));
    state.seeking = false;
  });

  dom.volume.addEventListener('input', () => {
    state.volume = Number(dom.volume.value); state.muted = state.volume === 0 ? state.muted : false;
    prefs.set('volume', state.volume); prefs.set('muted', state.muted);
    applyVolume(); renderTransport();
  });
  dom.btnMute.addEventListener('click', () => { state.muted = !state.muted; prefs.set('muted', state.muted); applyVolume(); renderTransport(); });

  dom.minibarOpen.addEventListener('click', () => (dom.player.classList.contains('is-open') ? closePlayerSheet() : openPlayerSheet()));
  // Tombol + di sidebar: ke Pustaka dan langsung fokus ke kolom nama playlist baru.
  $('#side-new').addEventListener('click', () => {
    if (state.route.name === 'pustaka' && !state.route.id) { const i = $('#new-playlist-name'); if (i) i.focus(); return; }
    focusNewPlaylist = true;
  });
  dom.playerClose.addEventListener('click', () => closePlayerSheet());

  dom.dialog.addEventListener('click', (e) => { if (e.target === dom.dialog) closeDialog(); }); // klik di luar kotak = tutup

  document.addEventListener('keydown', (e) => {
    if (dom.dialog.open) return; // Escape dan Tab ditangani dialog itu sendiri
    if (e.key === 'Escape' && dom.player.classList.contains('is-open') && !isWide()) { closePlayerSheet(); return; }
    const tag = (e.target.tagName || '').toLowerCase();
    if (e.code === 'Space' && !['input', 'textarea', 'select', 'button', 'a', 'summary'].includes(tag) && state.current) { e.preventDefault(); togglePlay(); }
  });

  const syncBarMode = () => {
    // Di layar lebar info lagu di bar hanya penunjuk; di layar sempit ia tombol pembuka lembar.
    dom.minibarOpen.disabled = isWide();
    if (isWide()) { closePlayerSheet(false); dom.minibarOpen.removeAttribute('aria-expanded'); }
    else dom.minibarOpen.setAttribute('aria-expanded', String(dom.player.classList.contains('is-open')));
  };
  matchMedia('(min-width: 1100px)').addEventListener('change', syncBarMode);
  syncBarMode();
  bindSettings();
}

function applyVolume() {
  const v = state.volume / 100;
  if (ytEngine) { ytEngine.setVolume(v); ytEngine.setMuted(state.muted); }
  if (audioEngine) { audioEngine.setVolume(v); audioEngine.setMuted(state.muted); }
}

/* ------------------------------------------------------------------ *
 * Mulai
 * ------------------------------------------------------------------ */

async function init() {
  route();
  bind();
  renderNowPlaying();
  renderTransport();
  updateSeek(0, 0);
  setTab('queue');
  registerServiceWorker();
  loadTrending();
  await Promise.all([initPlaylist(), initLocal()]);
}

init();
