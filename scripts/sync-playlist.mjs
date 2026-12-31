// Menyalin daftar lagu playlist YouTube ke data/playlist.json lewat YouTube Data API v3.
// Pemakaian:  YT_API_KEY=kunci_anda npm run sync:playlist
//             YT_API_KEY=kunci_anda node scripts/sync-playlist.mjs --id=PLxxxx
import { readFile, writeFile } from 'node:fs/promises';

const API = process.env.YT_API_BASE || 'https://www.googleapis.com/youtube/v3';
const key = process.env.YT_API_KEY;
const target = new URL('../data/playlist.json', import.meta.url);

if (!key) {
  console.error('YT_API_KEY belum diisi. Buat kunci API di Google Cloud Console (YouTube Data API v3), lalu jalankan:\n  YT_API_KEY=kunci_anda npm run sync:playlist');
  process.exit(1);
}

const current = JSON.parse(await readFile(target, 'utf8'));
const idArg = process.argv.find((a) => a.startsWith('--id='));
const playlistId = idArg ? idArg.slice(5) : current.id;
if (!playlistId) { console.error('ID playlist tidak ditemukan di data/playlist.json. Gunakan --id=PL...'); process.exit(1); }

async function call(path, params) {
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries({ ...params, key })) url.searchParams.set(k, v);
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = body.error && body.error.message ? body.error.message : `status ${res.status}`;
    throw new Error(`Permintaan ${path} gagal: ${reason}`);
  }
  return body;
}

function seconds(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  return m ? (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0)) : 0;
}

async function main() {
const info = await call('playlists', { part: 'snippet', id: playlistId });
if (!info.items || !info.items.length) {
  console.error('Playlist tidak ditemukan. Pastikan ID benar dan status playlist publik atau tidak publik (bukan privat).');
  process.exit(1);
}

const items = [];
let pageToken;
do {
  const page = await call('playlistItems', { part: 'snippet,status', playlistId, maxResults: 50, ...(pageToken ? { pageToken } : {}) });
  items.push(...page.items);
  pageToken = page.nextPageToken;
} while (pageToken);

const usable = items.filter((it) => {
  const t = it.snippet && it.snippet.title;
  return it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId && t !== 'Private video' && t !== 'Deleted video';
});

const details = new Map();
for (let i = 0; i < usable.length; i += 50) {
  const ids = usable.slice(i, i + 50).map((it) => it.snippet.resourceId.videoId).join(',');
  const page = await call('videos', { part: 'contentDetails,status', id: ids, maxResults: 50 });
  for (const v of page.items) details.set(v.id, { duration: seconds(v.contentDetails.duration), embeddable: v.status.embeddable !== false });
}

const tracks = usable
  .map((it) => {
    const videoId = it.snippet.resourceId.videoId;
    const d = details.get(videoId);
    if (!d) return null; // video yang tidak lagi tersedia
    return {
      videoId,
      title: it.snippet.title,
      artist: (it.snippet.videoOwnerChannelTitle || '').replace(/ - Topic$/, ''),
      duration: d.duration,
      embeddable: d.embeddable,
    };
  })
  .filter(Boolean);

const out = {
  id: playlistId,
  title: info.items[0].snippet.title,
  owner: info.items[0].snippet.channelTitle || current.owner || '',
  syncedAt: new Date().toISOString(),
  tracks,
};

await writeFile(target, `${JSON.stringify(out, null, 2)}\n`);
console.log(`Selesai: ${tracks.length} lagu disimpan ke data/playlist.json (${items.length - tracks.length} dilewati karena privat, dihapus, atau tidak tersedia).`);
console.log('Berkas ini berisi daftar lagu Anda apa adanya dan TIDAK di-commit (ada di .gitignore). Langkah berikutnya: npm run lock:playlist, untuk membuat versi terenkripsi yang aman di-commit.');
}

main().catch((err) => {
  console.error(`Gagal: ${err.message}`);
  process.exit(1);
});
