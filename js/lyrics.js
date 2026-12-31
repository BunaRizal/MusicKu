// Pencari lirik lewat LRCLIB (https://lrclib.net), layanan lirik terbuka dan gratis.
// MusicKu tidak menyimpan atau menyertakan lirik apa pun. Lirik diambil dari LRCLIB di browser Anda
// saat lagu diputar, dan hak ciptanya tetap milik pencipta dan penerbit lagu.

const API = 'https://lrclib.net/api';
const cache = new Map();

// Judul video YouTube biasanya berisi derau: "(Official Video)", "[Lyrics]", nama kanal, dan seterusnya.
const NOISE = /\s*[([][^)\]]*(official|video|audio|lyrics?|lirik|mv|m\/v|hd|hq|4k|visuali[sz]er|clip|remaster(ed)?|karaoke)[^)\]]*[)\]]/gi;

export function guessQuery(track) {
  let title = String(track.title || '').replace(NOISE, '').replace(/\s*[|｜]\s*/g, ' - ').replace(/\s+/g, ' ').trim();
  let artist = String(track.artist || '').replace(/\s+-\s+Topic$/i, '').replace(/\s*(VEVO|Official)\s*$/i, '').trim();
  const parts = title.split(/\s+[-\u2013\u2014]\s+/);
  if (parts.length >= 2) {
    artist = parts[0].trim();
    title = parts.slice(1).join(' - ').trim();
  }
  title = title.replace(/\s*\((feat|ft)\.?[^)]*\)/i, '').trim();
  return { title: title || String(track.title || ''), artist };
}

// "[01:23.45] teks" menjadi { t: 83.45, text }. Satu baris boleh punya beberapa penanda waktu.
export function parseLrc(lrc) {
  const lines = [];
  for (const raw of String(lrc || '').split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) {
      const frac = m[3] ? Number(`0.${m[3]}`) : 0;
      lines.push({ t: Number(m[1]) * 60 + Number(m[2]) + frac, text });
    }
  }
  return lines.sort((a, b) => a.t - b.t);
}

async function getJson(url) {
  let res;
  try { res = await fetch(url); }
  catch { throw new Error('Layanan lirik tidak bisa dihubungi. Periksa koneksi internet Anda.'); }
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Layanan lirik menolak permintaan (status ${res.status}).`);
  return res.json();
}

function toResult(item) {
  const synced = item.syncedLyrics ? parseLrc(item.syncedLyrics) : [];
  return {
    id: item.id,
    title: item.trackName || '',
    artist: item.artistName || '',
    duration: Number(item.duration) || 0,
    instrumental: Boolean(item.instrumental),
    synced,
    plain: item.plainLyrics || '',
  };
}

const hasLyrics = (r) => r.instrumental || r.synced.length > 0 || r.plain.trim().length > 0;

// Mengembalikan { best, candidates }. best bisa null bila tidak ada yang cocok durasinya.
export async function findLyrics(track, override) {
  const q = override || guessQuery(track);
  const key = `${track.key || track.videoId}|${q.artist}|${q.title}`;
  if (cache.has(key)) return cache.get(key);

  const params = new URLSearchParams({ track_name: q.title });
  if (q.artist) params.set('artist_name', q.artist);
  let items = await getJson(`${API}/search?${params}`);
  if (!Array.isArray(items) || !items.length) {
    items = await getJson(`${API}/search?${new URLSearchParams({ q: `${q.artist} ${q.title}`.trim() })}`);
  }
  const results = (Array.isArray(items) ? items : []).map(toResult).filter(hasLyrics);
  const dur = Number(track.duration) || 0;
  const diff = (r) => (dur && r.duration ? Math.abs(r.duration - dur) : 0);
  const ranked = results.slice().sort((a, b) => (diff(a) - diff(b)) || ((b.synced.length > 0) - (a.synced.length > 0)));
  // Hanya yang durasinya wajar (selisih sampai 8 detik) dianggap cocok otomatis, supaya tidak menampilkan lirik lagu lain.
  const best = ranked.find((r) => !dur || !r.duration || diff(r) <= 8) || null;
  const out = { best, candidates: ranked.slice(0, 6), query: q };
  cache.set(key, out);
  return out;
}

// Indeks baris yang sedang dinyanyikan pada detik tertentu (-1 sebelum baris pertama).
export function activeIndex(lines, time) {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= time + 0.05) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
