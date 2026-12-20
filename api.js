// Thin fetch wrapper around /api/db — reads and writes one encrypted blob.
// The access token is a per-device string stored in localStorage.

const TOKEN_KEY = 'wp-studio-access-token';
const API_URL = '/api/db';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(t) {
  localStorage.setItem(TOKEN_KEY, t.trim());
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export async function fetchBlob() {
  const r = await fetch(API_URL, {
    headers: { 'x-access-token': getToken() }
  });
  if (r.status === 404) return null;
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('FETCH_FAILED_' + r.status);
  const buf = await r.arrayBuffer();
  return new Uint8Array(buf);
}

// Same as fetchBlob but also returns the server's updatedAt header so the
// caller can track it for conflict detection.
export async function fetchBlobWithMeta() {
  const r = await fetch(API_URL, {
    headers: { 'x-access-token': getToken() }
  });
  if (r.status === 404) return null;
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('FETCH_FAILED_' + r.status);
  const buf = await r.arrayBuffer();
  return { bytes: new Uint8Array(buf), updatedAt: r.headers.get('X-Blob-Updated-At') || '' };
}

// Lightweight HEAD request to check the server's current updatedAt
// without downloading the ciphertext.
export async function headBlob() {
  const r = await fetch(API_URL, {
    method: 'HEAD',
    headers: { 'x-access-token': getToken() }
  });
  if (r.status === 404) return { updatedAt: '' };
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('HEAD_FAILED_' + r.status);
  return { updatedAt: r.headers.get('X-Blob-Updated-At') || '' };
}

export async function putBlob(bytes) {
  const r = await fetch(API_URL, {
    method: 'PUT',
    headers: {
      'x-access-token': getToken(),
      'content-type': 'application/octet-stream'
    },
    body: bytes
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('PUT_FAILED_' + r.status);
  return r.json();
}

// ─── vault files (one ciphertext blob per file) ─────────────────────
const VAULT_URL = '/api/vault/';

export async function fetchVaultFile(id) {
  const r = await fetch(VAULT_URL + encodeURIComponent(id), {
    headers: { 'x-access-token': getToken() }
  });
  if (r.status === 404) return null;
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('FETCH_FILE_FAILED_' + r.status);
  const buf = await r.arrayBuffer();
  return new Uint8Array(buf);
}

export async function putVaultFile(id, bytes) {
  const r = await fetch(VAULT_URL + encodeURIComponent(id), {
    method: 'PUT',
    headers: {
      'x-access-token': getToken(),
      'content-type': 'application/octet-stream'
    },
    body: bytes
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (r.status === 413) throw new Error('FILE_TOO_LARGE');
  if (!r.ok) throw new Error('PUT_FILE_FAILED_' + r.status);
  return r.json();
}

export async function deleteVaultFile(id) {
  const r = await fetch(VAULT_URL + encodeURIComponent(id), {
    method: 'DELETE',
    headers: { 'x-access-token': getToken() }
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('DEL_FILE_FAILED_' + r.status);
  return r.json();
}

// ─── site monitor ───────────────────────────────────
export async function pingSite(url) {
  const r = await fetch('/api/ping', {
    method: 'POST',
    headers: {
      'x-access-token': getToken(),
      'content-type': 'application/json'
    },
    body: JSON.stringify({ url })
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (r.status === 400) throw new Error('BAD_URL');
  if (!r.ok) throw new Error('PING_FAILED_' + r.status);
  return r.json();
}

// ─── background monitor (opt-in site list + cron results) ──────────
export async function fetchMonitorSites() {
  const r = await fetch('/api/monitor/sites', { headers: { 'x-access-token': getToken() }});
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('MON_SITES_FAILED_' + r.status);
  return r.json();  // { sites: [{id,url}], updatedAt }
}

export async function putMonitorSites(sites) {
  const r = await fetch('/api/monitor/sites', {
    method: 'PUT',
    headers: {
      'x-access-token': getToken(),
      'content-type': 'application/json'
    },
    body: JSON.stringify({ sites })
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('MON_SITES_PUT_FAILED_' + r.status);
  return r.json();
}

export async function fetchMonitorResults() {
  const r = await fetch('/api/monitor/results', { headers: { 'x-access-token': getToken() }});
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('MON_RESULTS_FAILED_' + r.status);
  return r.json();  // { results: [...], ranAt }
}

export async function triggerCronNow() {
  const r = await fetch('/api/cron/ping', {
    headers: { 'x-access-token': getToken() }
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('CRON_FAILED_' + r.status);
  return r.json();
}

// ─── public encrypted maintenance reports ─────────────────────────────
export async function putSharedReport(id, bytes, expiresAt) {
  const r = await fetch('/api/reports/' + encodeURIComponent(id), {
    method: 'PUT',
    headers: {
      'x-access-token': getToken(),
      'content-type': 'application/octet-stream',
      'x-report-expires-at': String(expiresAt || '')
    },
    body: bytes
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (r.status === 413) throw new Error('REPORT_TOO_LARGE');
  if (!r.ok) throw new Error('PUT_REPORT_FAILED_' + r.status);
  return r.json();
}

export async function deleteSharedReport(id) {
  const r = await fetch('/api/reports/' + encodeURIComponent(id), {
    method: 'DELETE',
    headers: { 'x-access-token': getToken() }
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('DELETE_REPORT_FAILED_' + r.status);
  return r.json();
}

export async function fetchSharedReport(id) {
  const r = await fetch('/api/reports/' + encodeURIComponent(id), { cache: 'no-store' });
  if (r.status === 404) return null;
  if (r.status === 410) throw new Error('REPORT_EXPIRED');
  if (!r.ok) throw new Error('FETCH_REPORT_FAILED_' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}

export async function fetchReportEvents(id) {
  const r = await fetch('/api/reports/' + encodeURIComponent(id) + '/events', {
    headers: { 'x-access-token': getToken() }, cache: 'no-store'
  });
  if (r.status === 401) throw new Error('BAD_TOKEN');
  if (!r.ok) throw new Error('FETCH_REPORT_EVENTS_FAILED_' + r.status);
  return r.json();
}

export async function postReportEvent(id, action, message = '') {
  const r = await fetch('/api/reports/' + encodeURIComponent(id) + '/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, message })
  });
  if (r.status === 404) throw new Error('REPORT_NOT_FOUND');
  if (!r.ok) throw new Error('POST_REPORT_EVENT_FAILED_' + r.status);
  return r.json();
}
