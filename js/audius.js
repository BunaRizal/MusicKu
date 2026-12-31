// Sumber musik gratis, tanpa iklan, dan tanpa API key: API publik Audius (https://docs.audius.org).
// Audius meminta aplikasi mencantumkan nama (app_name) dan selalu menyebut nama artis.

const APP_NAME = 'MusicKu';
const DEFAULT_HOST = 'https://api.audius.co';
let host = DEFAULT_HOST;

async function rawFetch(base, path, params) {
  const url = new URL(`${base}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('app_name', APP_NAME);
  return fetch(url);
}

async function call(path, params) {
  let res;
  try { res = await rawFetch(host, path, params); }
  catch { res = null; }
  // Bila alamat bawaan gagal, minta daftar server dan coba satu per satu.
  if (!res || res.status >= 500) {
    try {
      const list = await (await fetch(DEFAULT_HOST)).json();
      for (const candidate of (list.data || []).slice(0, 3)) {
        try {
          const retry = await rawFetch(candidate, path, params);
          if (retry.ok) { host = candidate; res = retry; break; }
        } catch { /* coba server berikutnya */ }
      }
    } catch { /* daftar server tidak tersedia */ }
  }
  if (!res) throw new Error('Layanan musik tidak bisa dihubungi. Periksa koneksi internet Anda.');
  if (!res.ok) throw new Error(`Layanan musik menolak permintaan (status ${res.status}).`);
  return res.json();
}

function toRaw(t) {
  const art = t.artwork || {};
  return {
    source: 'audius',
    audiusId: String(t.id),
    title: t.title || 'Tanpa judul',
    artist: (t.user && t.user.name) || '',
    duration: Number(t.duration) || 0,
    artwork: art['480x480'] || art['1000x1000'] || art['150x150'] || '',
  };
}

const playable = (t) => t && t.id && t.is_streamable !== false;

export async function searchTracks(query, offset = 0, limit = 20) {
  const r = await call('/v1/tracks/search', { query, limit, offset });
  const data = Array.isArray(r.data) ? r.data : [];
  return { tracks: data.filter(playable).map(toRaw), next: data.length >= limit ? offset + limit : null };
}

export async function trendingTracks(limit = 12) {
  const r = await call('/v1/tracks/trending', { time: 'week', limit });
  return (Array.isArray(r.data) ? r.data : []).filter(playable).map(toRaw);
}

export const streamUrl = (id) => `${host}/v1/tracks/${encodeURIComponent(id)}/stream?app_name=${APP_NAME}`;
