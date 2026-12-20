// Lightweight communication events for a shared maintenance report.
// Report contents remain encrypted; this endpoint stores only minimal status events.

import { put, head } from '@vercel/blob';

const PREFIX = 'report-events/';
const MAX_BODY = 4096;
const ALLOWED = new Set(['opened', 'acknowledged', 'follow_up_requested']);

function safeId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{12,80}$/.test(id);
}

function missing(e) {
  const msg = (e && e.message) || '';
  return e && (e.status === 404 || e.name === 'BlobNotFoundError' || /not found|does not exist/i.test(msg));
}

function authorized(req) {
  return !!process.env.WP_ACCESS_TOKEN && req.headers['x-access-token'] === process.env.WP_ACCESS_TOKEN;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readEvents(key) {
  try {
    const info = await head(key);
    const r = await fetch(info.downloadUrl || info.url, { cache: 'no-store' });
    if (!r.ok) throw new Error('blob_fetch_failed');
    const parsed = await r.json();
    return Array.isArray(parsed?.events) ? parsed.events : [];
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (!process.env.WP_ACCESS_TOKEN || !process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(500).json({ error: 'server_misconfigured' });
  }
  const id = req.query?.id;
  if (!safeId(id)) return res.status(400).json({ error: 'bad_id' });
  const reportKey = 'reports/' + id;
  const eventsKey = PREFIX + id + '.json';

  try {
    if (req.method === 'GET') {
      if (!authorized(req)) return res.status(401).json({ error: 'unauthorized' });
      const events = await readEvents(eventsKey);
      return res.status(200).json({ events });
    }

    if (req.method === 'POST') {
      let body;
      try { body = JSON.parse(await readBody(req) || '{}'); } catch { return res.status(400).json({ error: 'bad_json' }); }
      if (!ALLOWED.has(body.action)) return res.status(400).json({ error: 'bad_action' });
      // Do not create events for a deleted/unknown report.
      try { await head(reportKey); } catch (e) {
        if (missing(e)) return res.status(404).json({ error: 'report_not_found' });
        throw e;
      }
      const events = await readEvents(eventsKey);
      const event = {
        action: body.action,
        at: Date.now(),
        message: typeof body.message === 'string' ? body.message.trim().slice(0, 500) : ''
      };
      events.push(event);
      const trimmed = events.slice(-100);
      await put(eventsKey, Buffer.from(JSON.stringify({ events: trimmed }), 'utf8'), {
        access: 'public', addRandomSuffix: false, allowOverwrite: true,
        contentType: 'application/json'
      });
      return res.status(200).json({ ok: true, event });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    const msg = (e && e.message) || 'unknown';
    return res.status(msg === 'BODY_TOO_LARGE' ? 413 : 500).json({ error: msg });
  }
}
