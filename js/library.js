// Pustaka pengguna: playlist buatan sendiri, lagu disukai, dan riwayat putar. Disimpan di localStorage browser ini.
// Satu lagu dikenali lewat "ref": yt:ID untuk lagu katalog lengkap, au:ID untuk lagu musik bebas iklan.
import { prefs } from './util.js';

const HISTORY_MAX = 30;

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const validTrack = (t) => t && typeof t.title === 'string' && (typeof t.videoId === 'string' && t.videoId || typeof t.audiusId === 'string' && t.audiusId);

export const refOf = (t) => (t.audiusId ? `au:${t.audiusId}` : `yt:${t.videoId}`);

function slim(t) {
  if (t.audiusId) {
    return { source: 'audius', audiusId: t.audiusId, title: t.title, artist: t.artist || '', duration: t.duration || 0, artwork: t.artwork || '' };
  }
  return { source: 'youtube', videoId: t.videoId, title: t.title, artist: t.artist || '', duration: t.duration || 0, embeddable: t.embeddable };
}

function sanitize(raw) {
  const out = { playlists: [], history: [], favorites: [] };
  if (!raw || typeof raw !== 'object') return out;
  const tracks = (list) => (Array.isArray(list) ? list : []).filter(validTrack).map(slim);
  for (const p of Array.isArray(raw.playlists) ? raw.playlists : []) {
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string') continue;
    out.playlists.push({ id: p.id, name: p.name, createdAt: Number(p.createdAt) || Date.now(), tracks: tracks(p.tracks) });
  }
  out.history = tracks(raw.history).slice(0, HISTORY_MAX);
  out.favorites = tracks(raw.favorites);
  return out;
}

let data = sanitize(prefs.get('library', null));
let persistent = true;
const save = () => { persistent = prefs.set('library', data); return persistent; };

export const lib = {
  get persistent() { return persistent; },
  playlists: () => data.playlists,
  get: (id) => data.playlists.find((p) => p.id === id) || null,

  create(name, tracks = []) {
    const p = { id: uid(), name: String(name).trim() || 'Playlist tanpa nama', createdAt: Date.now(), tracks: tracks.filter(validTrack).map(slim) };
    data.playlists.unshift(p);
    save();
    return p;
  },
  rename(id, name) {
    const p = lib.get(id);
    if (p) { p.name = String(name).trim() || p.name; save(); }
  },
  remove(id) {
    data.playlists = data.playlists.filter((p) => p.id !== id);
    save();
  },
  // false bila lagu sudah ada di playlist itu.
  addTrack(id, track) {
    const p = lib.get(id);
    if (!p || !validTrack(track) || p.tracks.some((t) => refOf(t) === refOf(track))) return false;
    p.tracks.push(slim(track));
    save();
    return true;
  },
  removeTrack(id, track) {
    const p = lib.get(id);
    if (p) { p.tracks = p.tracks.filter((t) => refOf(t) !== refOf(track)); save(); }
  },

  favorites: () => data.favorites,
  isFavorite: (track) => validTrack(track) && data.favorites.some((t) => refOf(t) === refOf(track)),
  // Menyukai atau membatalkan suka. Mengembalikan true bila lagunya sekarang disukai. Yang terbaru di depan.
  toggleFavorite(track) {
    if (!validTrack(track)) return false;
    if (lib.isFavorite(track)) {
      data.favorites = data.favorites.filter((t) => refOf(t) !== refOf(track));
      save();
      return false;
    }
    data.favorites = [slim(track), ...data.favorites];
    save();
    return true;
  },

  history: () => data.history,
  pushHistory(track) {
    if (!validTrack(track)) return;
    data.history = [slim(track), ...data.history.filter((t) => refOf(t) !== refOf(track))].slice(0, HISTORY_MAX);
    save();
  },
  clearHistory() { data.history = []; save(); },

  exportJson: () => JSON.stringify({ app: 'MusicKu', version: 2, exportedAt: new Date().toISOString(), ...data }, null, 2),
  importJson(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error('Berkas ini bukan JSON yang valid.'); }
    if (!parsed || parsed.app !== 'MusicKu') throw new Error('Berkas ini bukan ekspor pustaka MusicKu.');
    const incoming = sanitize(parsed);
    let added = 0;
    let skipped = 0;
    for (const f of incoming.favorites) {
      if (!data.favorites.some((t) => refOf(t) === refOf(f))) data.favorites.push(f);
    }
    for (const p of incoming.playlists) {
      if (data.playlists.some((x) => x.id === p.id)) { skipped += 1; continue; }
      data.playlists.push(p);
      added += 1;
    }
    save();
    return { added, skipped };
  },
};
