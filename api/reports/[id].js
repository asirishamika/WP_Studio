// Public encrypted maintenance report blobs.
// The report key is never sent to this endpoint: it stays in the URL fragment.

import { put, head, del } from '@vercel/blob';

const PREFIX = 'reports/';
const MAX_BODY = 512 * 1024;
const MAX_DAYS = 90;

function authorized(req) {
  return !!process.env.WP_ACCESS_TOKEN && req.headers['x-access-token'] === process.env.WP_ACCESS_TOKEN;
}

function safeId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{12,80}$/.test(id);
}

function isMissing(e) {
  const msg = (e && e.message) || '';
  return e && (e.status === 404 || e.name === 'BlobNotFoundError' || /not found|does not exist/i.test(msg));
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

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (!process.env.WP_ACCESS_TOKEN || !process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({ error: 'server_misconfigured' });
  }

  const id = req.query?.id;
  if (!safeId(id)) return res.status(400).json({ error: 'bad_id' });
  const key = PREFIX + id;

  try {
    if (req.method === 'GET') {
      let info;
      try { info = await head(key); } catch (e) {
        if (isMissing(e)) return res.status(404).json({ error: 'not_found' });
        throw e;
      }
      const url = info.downloadUrl || info.url;
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) return res.status(502).json({ error: 'blob_fetch_failed' });
      const stored = Buffer.from(await r.arrayBuffer());
      if (stored.length < 8 + 28) return res.status(410).json({ error: 'expired' });
      const expiresAt = Number(stored.readBigUInt64BE(0));
      if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
        try { await del(info.url); } catch {}
        return res.status(410).json({ error: 'expired' });
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      return res.send(stored.subarray(8));
    }

    if (!authorized(req)) return res.status(401).json({ error: 'unauthorized' });

    if (req.method === 'PUT') {
      const body = await readRawBody(req);
      if (body.length < 28) return res.status(400).json({ error: 'report_too_small' });
      const requested = Number(req.headers['x-report-expires-at']);
      const expiresAt = Math.min(
        Number.isFinite(requested) && requested > Date.now() ? requested : Date.now() + 30 * 86400000,
        Date.now() + MAX_DAYS * 86400000
      );
      const stored = Buffer.allocUnsafe(8 + body.length);
      stored.writeBigUInt64BE(BigInt(expiresAt), 0);
      body.copy(stored, 8);
      const blob = await put(key, stored, {
        access: 'public', addRandomSuffix: false, allowOverwrite: true,
        // Live links overwrite this blob; keep CDN caching short so clients see updates quickly.
        cacheControlMaxAge: 60,
        contentType: 'application/octet-stream'
      });
      return res.status(200).json({ ok: true, id, expiresAt, uploadedAt: blob.uploadedAt });
    }

    if (req.method === 'DELETE') {
      try {
        const info = await head(key);
        await del(info.url);
      } catch (e) {
        if (!isMissing(e)) throw e;
      }
      // Drop the client-activity log too, so a revoked report leaves nothing behind.
      try {
        const ev = await head('report-events/' + id + '.json');
        await del(ev.url);
      } catch (e) {
        if (!isMissing(e)) throw e;
      }
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, PUT, DELETE');
    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    const msg = (e && e.message) || 'unknown';
    return res.status(msg === 'BODY_TOO_LARGE' ? 413 : 500).json({ error: msg });
  }
}
