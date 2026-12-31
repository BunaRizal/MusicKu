// Klien kecil untuk katalog lengkap (YouTube Data API v3). Kuncinya milik pengguna, disimpan di browser ini saja.
import { prefs } from './util.js';

const BASE = 'https://www.googleapis.com/youtube/v3';

export const getKey = () => String(prefs.get('ytkey', '') || '').trim();
export const setKey = (key) => prefs.set('ytkey', String(key).trim());
export const clearKey = () => prefs.set('ytkey', '');

export class ApiError extends Error {
  constructor(message, reason = '') { super(message); this.reason = reason; }
}

const quotaMessage = 'Kuota harian katalog lengkap untuk kunci ini sudah habis. Coba lagi besok, atau pakai kunci lain.';

function reasonMessage(reason) {
  return {
    quotaExceeded: quotaMessage,
    dailyLimitExceeded: quotaMessage,
    rateLimitExceeded: 'Terlalu banyak permintaan dalam waktu singkat. Tunggu sebentar lalu coba lagi.',
    keyInvalid: 'Kunci ditolak. Periksa lagi kunci yang Anda tempel di Pengaturan.',
    accessNotConfigured: 'Layanan katalog belum diaktifkan untuk kunci ini. Lihat panduan di README, tunggu satu dua menit, lalu coba lagi.',
    ipRefererBlocked: `Kunci dibatasi ke alamat situs lain. Tambahkan ${location.origin}/* ke daftar situs yang diizinkan.`,
    playlistNotFound: 'Playlist tidak ditemukan. Periksa tautannya dan pastikan playlist itu tidak privat.',
    playlistItemsNotAccessible: 'Isi playlist ini tidak bisa dibaca. Pastikan playlist itu tidak privat.',
  }[reason];
}

async function call(path, params) {
  const key = getKey();
  if (!key) throw new ApiError('Belum ada kunci. Tambahkan di Pengaturan, bagian Lanjutan.', 'noKey');
  const url = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', key);
  let res;
  try { res = await fetch(url); }
  catch { throw new ApiError('Tidak bisa menghubungi layanan katalog. Periksa koneksi internet Anda.', 'network'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body.error || {};
    const reason = (e.errors && e.errors[0] && e.errors[0].reason) || '';
    let message = reasonMessage(reason);
    if (!message && /API key not valid/i.test(e.message || '')) message = reasonMessage('keyInvalid');
    throw new ApiError(message || `Layanan katalog menolak permintaan (status ${res.status}${e.message ? `: ${e.message}` : ''}).`, reason || String(res.status));
  }
  return body;
}

// Judul dari API memuat entitas HTML seperti &amp; dan &#39;. DOMParser tidak menjalankan skrip.
export function decodeEntities(text) {
  return new DOMParser().parseFromString(String(text), 'text/html').documentElement.textContent;
}

const cleanChannel = (name) => decodeEntities(name || '').replace(/ - Topic$/, '');

function seconds(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
}

async function videoDetails(ids) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const page = await call('videos', { part: 'contentDetails,status', id: ids.slice(i, i + 50).join(','), maxResults: 50 });
    for (const v of page.items || []) map.set(v.id, { duration: seconds(v.contentDetails.duration), embeddable: v.status.embeddable !== false });
  }
  return map;
}

export async function searchVideos(q, pageToken) {
  const page = await call('search', {
    part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', maxResults: 20, q,
    ...(pageToken ? { pageToken } : {}),
  });
  const items = (page.items || []).filter((i) => i.id && i.id.videoId);
  const details = await videoDetails(items.map((i) => i.id.videoId));
  const tracks = items.filter((i) => details.has(i.id.videoId)).map((i) => ({
    videoId: i.id.videoId,
    title: decodeEntities(i.snippet.title),
    artist: cleanChannel(i.snippet.channelTitle),
    duration: details.get(i.id.videoId).duration,
    embeddable: details.get(i.id.videoId).embeddable,
  }));
  return { tracks, next: page.nextPageToken || null };
}

export function parsePlaylistId(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { const id = new URL(t).searchParams.get('list'); if (id) return id; } catch { /* bukan URL */ }
  return /^[\w-]{10,}$/.test(t) ? t : null;
}

export async function fetchPlaylist(id) {
  const info = await call('playlists', { part: 'snippet', id });
  if (!info.items || !info.items.length) throw new ApiError(reasonMessage('playlistNotFound'), 'playlistNotFound');
  const items = [];
  let token;
  for (let page = 0; page < 20; page++) {
    const r = await call('playlistItems', { part: 'snippet', playlistId: id, maxResults: 50, ...(token ? { pageToken: token } : {}) });
    items.push(...(r.items || []));
    token = r.nextPageToken;
    if (!token) break;
  }
  const usable = items.filter((it) => it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId && !['Private video', 'Deleted video'].includes(it.snippet.title));
  const details = await videoDetails(usable.map((it) => it.snippet.resourceId.videoId));
  const tracks = usable.filter((it) => details.has(it.snippet.resourceId.videoId)).map((it) => ({
    videoId: it.snippet.resourceId.videoId,
    title: decodeEntities(it.snippet.title),
    artist: cleanChannel(it.snippet.videoOwnerChannelTitle),
    duration: details.get(it.snippet.resourceId.videoId).duration,
    embeddable: details.get(it.snippet.resourceId.videoId).embeddable,
  }));
  return { title: decodeEntities(info.items[0].snippet.title), owner: info.items[0].snippet.channelTitle || '', tracks };
}

// Panggilan termurah (1 poin) untuk memastikan key diterima.
export async function testKey() {
  await call('videoCategories', { part: 'snippet', regionCode: 'ID' });
}
