// Thin proxy to Vercel Blob. The blob is ciphertext — the server never sees
// plaintext. One shared access token (env var) gates reads and writes.

import { put, head, list, copy } from '@vercel/blob';

const DB_KEY = 'db/main.enc';
const MAX_BODY = 8 * 1024 * 1024; // 8 MB cap for Phase 1
const BACKUP_PREFIX = 'backups/';
const BACKUP_RE = /^backups\/[A-Za-z0-9_.-]{1,80}\.enc$/;
const CONFLICT_SLACK_MS = 2000; // ignore tiny clock/metadata drift in the storage layer

function isMissing(e) {
  const msg = (e && e.message) || '';
  return e && (e.status === 404 || e.name === 'BlobNotFoundError' || /not found|does not exist/i.test(msg));
}

async function headOrNull(key) {
  try { return await head(key); } catch (e) { if (isMissing(e)) return null; throw e; }
}

export const config = { api: { bodyParser: false } };

function unauthorized(req) {
  const token = req.headers['x-access-token'];
  return !token || token !== process.env.WP_ACCESS_TOKEN;
}

async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (!process.env.WP_ACCESS_TOKEN) {
    return res.status(500).json({ error: 'server_misconfigured_WP_ACCESS_TOKEN_missing' });
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({ error: 'server_misconfigured_BLOB_READ_WRITE_TOKEN_missing' });
  }
  if (unauthorized(req)) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  // Normalize Vercel Blob's uploadedAt (Date or string) to a canonical ISO string.
  const toIso = (v) => {
    if (!v) return '';
    if (v instanceof Date) return v.toISOString();
    const d = new Date(v);
    return isNaN(d.getTime()) ? String(v) : d.toISOString();
  };

  try {
    // Server-side daily backups (written by api/cron/ping.js).
    if (req.method === 'GET' && req.query?.backups) {
      const { blobs } = await list({ prefix: BACKUP_PREFIX, limit: 100 });
      const backups = blobs
        .map(b => ({ pathname: b.pathname, size: b.size, uploadedAt: toIso(b.uploadedAt) }))
        .sort((a, b) => (b.uploadedAt || '').localeCompare(a.uploadedAt || ''));
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ backups });
    }
    if (req.method === 'GET' && req.query?.backup) {
      const key = String(req.query.backup);
      if (!BACKUP_RE.test(key)) return res.status(400).json({ error: 'bad_backup_name' });
      const info = await headOrNull(key);
      if (!info) return res.status(404).json({ error: 'not_found' });
      const r = await fetch(info.downloadUrl || info.url, { cache: 'no-store' });
      if (!r.ok) return res.status(502).json({ error: 'blob_fetch_failed' });
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(Buffer.from(await r.arrayBuffer()));
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      let info;
      try {
        info = await head(DB_KEY);
      } catch (e) {
        const msg = (e && e.message) || '';
        if (
          e &&
          (e.status === 404 ||
            e.name === 'BlobNotFoundError' ||
            /not found|does not exist/i.test(msg))
        ) {
          return res.status(404).json({ error: 'not_found' });
        }
        throw e;
      }
      res.setHeader('X-Blob-Updated-At', toIso(info.uploadedAt));
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'HEAD') {
        return res.status(200).end();
      }
      const downloadUrl = info.downloadUrl || info.url;
      const r = await fetch(downloadUrl, { cache: 'no-store' });
      if (!r.ok) return res.status(502).json({ error: 'blob_fetch_failed' });
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', 'application/octet-stream');
      return res.send(buf);
    }

    if (req.method === 'PUT') {
      const body = await readRawBody(req);
      if (body.length < 28) return res.status(400).json({ error: 'blob_too_small' });

      const current = await headOrNull(DB_KEY);

      // Conflict check: reject if a strictly newer version was saved since the
      // client loaded (client sends the updatedAt it last saw).
      const base = req.headers['x-base-updated-at'];
      if (base && current) {
        const theirMs = new Date(current.uploadedAt).getTime();
        const ourMs = new Date(base).getTime();
        if (!isNaN(theirMs) && !isNaN(ourMs) && theirMs - ourMs > CONFLICT_SLACK_MS) {
          return res.status(409).json({ error: 'conflict', updatedAt: toIso(current.uploadedAt) });
        }
      }

      // Before a restore, keep a copy of what's being replaced.
      if (req.headers['x-snapshot'] === '1' && current) {
        await copy(current.url, BACKUP_PREFIX + 'pre-restore-' + Date.now() + '.enc', {
          access: 'public', addRandomSuffix: false, contentType: 'application/octet-stream'
        });
      }

      const blob = await put(DB_KEY, body, {
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/octet-stream'
      });
      return res.status(200).json({ ok: true, uploadedAt: toIso(blob.uploadedAt), size: body.length });
    }

    res.setHeader('Allow', 'GET, HEAD, PUT');
    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    const msg = (e && e.message) || 'unknown';
    const status = msg === 'BODY_TOO_LARGE' ? 413 : 500;
    return res.status(status).json({ error: msg });
  }
}
