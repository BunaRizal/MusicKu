// Mengenkripsi playlist pribadi Anda dengan kata sandi, supaya yang ikut dikirim ke GitHub dan ke
// pengunjung situs hanya data acak. Hanya Anda, dengan kata sandi itu, yang bisa membukanya di aplikasi.
//
// Langkah:
//   1. (opsional) Ambil daftar lagu:   YT_API_KEY=... npm run sync:playlist -- --id=PLxxxx
//      atau buat data/playlist.json sendiri: { "id": "PLxxxx", "title": "Nama", "owner": "Anda", "tracks": [] }
//   2. Enkripsi:                       npm run lock:playlist
//      (atau langsung dari ID saja:    npm run lock:playlist -- --id=PLxxxx --title="Nama" --owner="Anda")
//   3. Commit data/playlist.enc.json. Berkas data/playlist.json (isi asli) masuk .gitignore dan tidak ikut.
import { readFile, writeFile } from 'node:fs/promises';
import { webcrypto as crypto, randomBytes } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ITERATIONS = 600_000;
const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const root = fileURLToPath(new URL('..', import.meta.url));
const inPath = resolve(root, arg('in') || 'data/playlist.json');
const outPath = resolve(root, arg('out') || 'data/playlist.enc.json');

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (process.env.MUSICKU_PASSPHRASE) return resolve(process.env.MUSICKU_PASSPHRASE);
    if (!process.stdin.isTTY) return reject(new Error('Tidak ada terminal interaktif. Isi variabel MUSICKU_PASSPHRASE.'));
    process.stdout.write(question);
    let value = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); process.stdout.write('\n'); return resolve(value); }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1); else value += c;
      }
    };
    process.stdin.on('data', onData);
  });
}

let data;
try { data = JSON.parse(await readFile(inPath, 'utf8')); }
catch {
  const id = arg('id');
  if (!id) { console.error('data/playlist.json tidak ditemukan. Buat dulu, atau jalankan dengan --id=PLxxxx.'); process.exit(1); }
  data = { id, title: arg('title') || 'Playlist pribadi', owner: arg('owner') || '', tracks: [] };
}
if (!data.id) { console.error('Isi playlist tidak punya "id".'); process.exit(1); }

let pass1;
try { pass1 = await askHidden('Kata sandi baru (minimal 8 karakter, makin panjang makin aman): '); }
catch (err) { console.error(err.message); process.exit(1); }
if (pass1.length < 8) { console.error('Kata sandi terlalu pendek.'); process.exit(1); }
if (!process.env.MUSICKU_PASSPHRASE) {
  const pass2 = await askHidden('Ulangi kata sandi: ');
  if (pass1 !== pass2) { console.error('Kedua kata sandi tidak sama.'); process.exit(1); }
}

const salt = randomBytes(16);
const iv = randomBytes(12);
const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass1), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const cipher = Buffer.from(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data))));

const file = { v: 1, kdf: 'PBKDF2-SHA256', iter: ITERATIONS, salt: salt.toString('base64'), iv: iv.toString('base64'), data: cipher.toString('base64') };
await writeFile(outPath, `${JSON.stringify(file)}\n`);
console.log(`Selesai: ${data.tracks ? data.tracks.length : 0} lagu terenkripsi ke ${basename(outPath)}.`);
console.log('Simpan kata sandi Anda. Bila hilang, berkas ini tidak bisa dipulihkan.');
console.log('Pastikan data/playlist.json (isi asli) tidak di-commit. Berkas itu sudah ada di .gitignore.');
