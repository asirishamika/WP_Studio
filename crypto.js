// WebCrypto AES-GCM + PBKDF2-SHA256 (300k iterations).
// Blob layout: [16 bytes salt][12 bytes IV][ciphertext]
// Session key is held in memory only; never persisted.
//
// Plaintext inside the ciphertext is either:
//   • gzip-compressed JSON (new saves; starts with bytes 1f 8b), or
//   • raw UTF-8 JSON (older saves; starts with "{").
// JSON can never begin with byte 0x1f, so the two are unambiguous and every
// older save / .wps backup stays readable.

const ITERS = 300000;
const SALT_LEN = 16;
const IV_LEN = 12;

let sKey = null;
let sSalt = null;

const canGzip = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

async function pipeBytes(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function isGzip(bytes) {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

// JSON → (gzip) bytes. Verifies the compressed copy decompresses back to the
// exact same text before it is ever used, so a broken compressor can't lose data.
async function packJson(data) {
  const text = JSON.stringify(data);
  const raw = new TextEncoder().encode(text);
  if (!canGzip) return raw;
  try {
    const gz = await pipeBytes(raw, new CompressionStream('gzip'));
    const back = new TextDecoder().decode(await pipeBytes(gz, new DecompressionStream('gzip')));
    if (back === text) return gz;
  } catch { /* fall through to uncompressed */ }
  return raw;
}

async function unpackJson(buf) {
  let bytes = new Uint8Array(buf);
  if (isGzip(bytes)) {
    if (!canGzip) throw new Error('BROWSER_TOO_OLD_FOR_COMPRESSED_DATA');
    bytes = await pipeBytes(bytes, new DecompressionStream('gzip'));
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function derive(password, salt) {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function setup(password) {
  sSalt = crypto.getRandomValues(new Uint8Array(SALT_LEN));
  sKey = await derive(password, sSalt);
}

export async function unlock(password, blobBytes) {
  if (blobBytes.length < SALT_LEN + IV_LEN + 16) {
    throw new Error('CORRUPT_BLOB');
  }
  const salt = blobBytes.slice(0, SALT_LEN);
  const iv = blobBytes.slice(SALT_LEN, SALT_LEN + IV_LEN);
  const ct = blobBytes.slice(SALT_LEN + IV_LEN);
  const key = await derive(password, salt);
  let pt;
  try {
    pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  } catch {
    throw new Error('WRONG_PASSWORD');
  }
  const db = await unpackJson(pt);
  sKey = key;
  sSalt = salt;
  return db;
}

export function lock() {
  sKey = null;
  sSalt = null;
}

export function isUnlocked() {
  return sKey !== null;
}

export async function encrypt(data) {
  if (!sKey || !sSalt) throw new Error('LOCKED');
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  const pt = await packJson(data);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sKey, pt);
  const out = new Uint8Array(SALT_LEN + IV_LEN + ct.byteLength);
  out.set(sSalt, 0);
  out.set(iv, SALT_LEN);
  out.set(new Uint8Array(ct), SALT_LEN + IV_LEN);
  return out;
}

// Encrypt raw bytes (for file vault). Same session key, no JSON step.
export async function encryptBytes(bytes) {
  if (!sKey || !sSalt) throw new Error('LOCKED');
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sKey, bytes);
  const out = new Uint8Array(SALT_LEN + IV_LEN + ct.byteLength);
  out.set(sSalt, 0);
  out.set(iv, SALT_LEN);
  out.set(new Uint8Array(ct), SALT_LEN + IV_LEN);
  return out;
}

// Decrypt bytes previously produced by encryptBytes. Returns a Uint8Array.
export async function decryptBytes(blobBytes) {
  if (!sKey) throw new Error('LOCKED');
  if (blobBytes.length < SALT_LEN + IV_LEN + 16) throw new Error('CORRUPT_BLOB');
  const iv = blobBytes.slice(SALT_LEN, SALT_LEN + IV_LEN);
  const ct = blobBytes.slice(SALT_LEN + IV_LEN);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, sKey, ct);
  return new Uint8Array(pt);
}

// Decrypt a full main-DB blob using the already-unlocked session key.
// Used by the conflict-reload path, which refetches a newer server copy
// without re-prompting for the password.
export async function decryptDbBlob(blobBytes) {
  if (!sKey) throw new Error('LOCKED');
  if (blobBytes.length < SALT_LEN + IV_LEN + 16) throw new Error('CORRUPT_BLOB');
  const iv = blobBytes.slice(SALT_LEN, SALT_LEN + IV_LEN);
  const ct = blobBytes.slice(SALT_LEN + IV_LEN);
  let pt;
  try {
    pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, sKey, ct);
  } catch {
    // Vault was likely re-keyed elsewhere — caller needs to re-unlock.
    throw new Error('WRONG_KEY');
  }
  return unpackJson(pt);
}

// ─── shareable reports ─────────────────────────────────
// A report uses a fresh, extractable AES-GCM key. The ciphertext is uploaded
// to the server, while the key lives in the URL fragment (#key), which browsers
// do not send in HTTP requests. This keeps shared report contents zero-knowledge.
function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value) {
  const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}

export async function encryptSharePayload(payload) {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const rawKey = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return { bytes: await encryptShareWithKey(payload, key), key: bytesToBase64Url(rawKey) };
}

// Re-encrypt a report with an existing link key (live links keep the same URL).
// A fresh random IV is used every time, so reusing the key is safe.
export async function encryptSharePayloadWithKey(payload, encodedKey) {
  const key = await crypto.subtle.importKey(
    'raw', base64UrlToBytes(encodedKey), { name: 'AES-GCM' }, false, ['encrypt']
  );
  return encryptShareWithKey(payload, key);
}

async function encryptShareWithKey(payload, key) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(IV_LEN + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_LEN);
  return out;
}

export async function decryptSharePayload(blobBytes, encodedKey) {
  if (!blobBytes || blobBytes.length < IV_LEN + 16) throw new Error('CORRUPT_REPORT');
  const rawKey = base64UrlToBytes(encodedKey);
  const key = await crypto.subtle.importKey(
    'raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']
  );
  const iv = blobBytes.slice(0, IV_LEN);
  const ct = blobBytes.slice(IV_LEN);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return JSON.parse(new TextDecoder().decode(plain));
}
