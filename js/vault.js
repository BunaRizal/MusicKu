// Membuka berkas pribadi yang dienkripsi dengan kata sandi pemilik (AES-GCM, kunci dari PBKDF2-SHA256).
// Berkas terenkripsi dibuat oleh scripts/lock-playlist.mjs. Tanpa kata sandi, isinya hanya data acak.

const enc = new TextEncoder();
const dec = new TextDecoder();
const MAX_ITERATIONS = 5_000_000;

const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function vaultAvailable() {
  return Boolean(globalThis.crypto && crypto.subtle);
}

export async function decryptVault(file, passphrase) {
  if (!vaultAvailable()) throw new Error('Membuka playlist pribadi butuh alamat HTTPS atau localhost.');
  if (!file || file.v !== 1 || !file.salt || !file.iv || !file.data || !Number.isInteger(file.iter) || file.iter < 1 || file.iter > MAX_ITERATIONS) {
    throw new Error('Format berkas pribadi tidak dikenali.');
  }
  const material = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: unb64(file.salt), iterations: file.iter },
    material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data)); }
  catch { throw new Error('Kata sandi salah.'); }
  return JSON.parse(dec.decode(plain));
}
