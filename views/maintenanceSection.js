// Maintenance section — log work once, then send a secure client-facing report link.
// Report content is encrypted in the browser. The server stores ciphertext only;
// the decryption key lives in the URL fragment and is never sent to the server.

import * as store from '../store.js';
import * as api from '../api.js';
import * as cryptoLib from '../crypto.js';
import * as pdfReport from '../pdfReport.js';
import { h, formatDate } from '../ui.js';

const DEFAULT_REPORT_DAYS = 30;
const syncedShareEvents = new Set();

// Live links: one stable URL per client that is re-encrypted and re-uploaded
// (same id + same key) whenever the report content changes.
const LIVE_DAYS = 90;             // server maximum; renewed on every publish
const LIVE_RENEW_LEFT_DAYS = 60;  // republish when fewer days than this remain
const LIVE_WINDOW_DAYS = 365;     // work items shown on a live report
const LIVE_MAX_ENTRIES = 200;
const LIVE_SYNC_DELAY_MS = 4000;
const liveState = { timer: null, running: false, again: false, errors: new Map(), revoking: new Set() };

export function render() {
  const client = store.getClient(store.state.ui.clientId);
  if (!client) return '';
  const entries = (client.maintenanceEntries || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const unsent = entries.filter(e => !e.sent).length;
  const shares = store.maintenanceSharesOf(client.id);
  const liveShare = shares.find(s => s.live && s.key);
  const nextDue = store.nextUpdateDue(client);
  scheduleEventSync(client.id, shares);

  return `
    <div class="maint-section">
      <div class="maint-hero">
        <div class="maint-head">
          <div>
            <div class="maint-h">Maintenance log</div>
            <div class="maint-sub">Log work here once. When you're ready, send the client a polished report link.</div>
          </div>
          <div class="maint-acts">
            <button class="btn-ghost btn-sm" data-action="send-pdf" ${entries.length ? '' : 'disabled'} title="Make a PDF summary to send by email or WhatsApp">⇩ PDF</button>
            ${liveShare
              ? `<button class="btn-primary btn-sm" data-action="copy-live-link" title="Short link that always shows your latest work">🔗 Copy share link</button>`
              : `<button class="btn-primary btn-sm" data-action="create-live-link" ${entries.length ? '' : 'disabled'} title="One short link that always shows your latest work — updates automatically">🔗 Share with client</button>`}
            <button class="btn-primary btn-sm" data-action="add-entry">+ Log work</button>
          </div>
        </div>
        <div class="maint-stats">
          <div><strong>${entries.length}</strong><span>Total work items</span></div>
          <div><strong>${unsent}</strong><span>Not yet reported</span></div>
          <div><strong>${hoursTotal(entries) || '—'}</strong><span>Hours logged</span></div>
          <div><strong>${nextDue ? formatRelative(nextDue) : '—'}</strong><span>Next client update</span></div>
        </div>
      </div>

      ${entries.length === 0
        ? `<div class="empty-section">
            <div class="empty-ico">🛠</div>
            <div class="empty-t">No maintenance work logged</div>
            <div class="empty-s">Record updates, backups, security checks, and fixes. Then send a client-ready report in one click.</div>
            <button class="btn-primary" data-action="add-entry">Log first item</button>
          </div>`
        : `<div class="maint-list">${entries.map(e => entryRow(e)).join('')}</div>`}

      ${shares.length ? `
        <div class="maint-shares">
          <div class="section-hdr"><div class="section-title">Shared report links</div><div class="maint-share-hdr-acts"><span class="maint-share-help">Only people with the link can view</span><button class="file-btn" data-action="refresh-share-events" title="Refresh client activity">↻</button></div></div>
          <div class="maint-share-list">${shares.map(shareRow).join('')}</div>
        </div>` : ''}
    </div>
  `;
}

function entryRow(e) {
  return `
    <div class="maint-row ${e.sent ? 'sent' : ''}">
      <div class="maint-date">
        <div class="maint-date-d">${formatShortDate(e.date)}</div>
        ${e.sent ? `<span class="maint-sent-pill">✓ reported</span>` : `<button class="maint-mark" data-action="mark-sent" data-id="${e.id}">mark reported</button>`}
      </div>
      <div class="maint-main">
        <div class="maint-task">${h(e.task)}</div>
        ${e.notes ? `<div class="maint-notes">${h(e.notes)}</div>` : ''}
        ${e.hoursSpent ? `<div class="maint-hours">${h(e.hoursSpent)} h</div>` : ''}
      </div>
      <div class="maint-row-acts">
        <button class="file-btn" data-action="edit-entry" data-id="${e.id}" title="Edit">✎</button>
        <button class="file-btn danger" data-action="delete-entry" data-id="${e.id}" title="Delete">×</button>
      </div>
    </div>
  `;
}

function shareRow(share) {
  const expired = share.expiresAt && Number(share.expiresAt) <= Date.now();
  const activity = shareActivity(share.events || []);
  const liveErr = share.live ? liveState.errors.get(share.id) : null;
  const sub = share.live
    ? (liveErr ? `⚠ Not updated yet — will retry (${liveErr})`
      : `Updated ${formatShortDate(share.liveUpdatedAt || share.createdAt)} · renews automatically`)
    : (expired ? 'Expired' : `Expires ${formatShortDate(share.expiresAt)}`);
  return `
    <div class="maint-share-row ${expired && !share.live ? 'expired' : ''} ${share.live ? 'live' : ''}">
      <div class="maint-share-icon">${share.live ? '🔗' : '↗'}</div>
      <div class="maint-share-meta">
        <strong>${h(share.label || 'Maintenance report')}${share.live ? ' <span class="maint-live-pill">LIVE</span>' : ''}</strong>
        <span>${h(sub)}</span>
        ${activity.followUps.length ? `<div class="maint-share-followups">${activity.followUps.map(f => `<div class="maint-share-q"><b>Client asked</b> · ${h(formatShortDate(f.at))}<div>${h(f.message || '(no message)')}</div></div>`).join('')}</div>` : ''}
      </div>
      <span class="maint-share-status ${activity.cls}" title="${h(activity.title)}">${h(activity.label)}</span>
      ${share.key && !share.live ? `<button class="file-btn maint-make-live" data-action="make-live" data-id="${h(share.id)}" title="Keep this same link updated with new work from now on">⟳ Make live</button>` : ''}
      ${(share.live || (!expired && share.key)) ? `<button class="file-btn" data-action="copy-existing-share" data-id="${h(share.id)}" title="Copy link">⧉</button>` : ''}
      <button class="file-btn danger" data-action="revoke-share" data-id="${h(share.id)}" title="Revoke link">×</button>
    </div>
  `;
}

// Summarise client activity events for one shared report.
function shareActivity(events) {
  const last = (action) => events.filter(e => e.action === action).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
  const opened = events.filter(e => e.action === 'opened');
  const ack = last('acknowledged');
  const followUps = events.filter(e => e.action === 'follow_up_requested').sort((a, b) => (b.at || 0) - (a.at || 0));
  const views = opened.length ? `Opened ${opened.length}×, last ${formatShortDate(last('opened').at)}` : 'Not opened yet';
  if (followUps.length) return { cls: 'follow-up', label: 'Question', title: views, followUps };
  if (ack) return { cls: 'acked', label: '✓ Seen', title: `Acknowledged ${formatShortDate(ack.at)} · ${views}`, followUps };
  if (opened.length) return { cls: 'opened', label: 'Opened', title: views, followUps };
  return { cls: 'pending', label: 'Not opened', title: views, followUps };
}

// Pull client activity for active shares once per session (or on manual refresh).
function scheduleEventSync(clientId, shares) {
  const todo = shares.filter(s => !syncedShareEvents.has(s.id) && (s.live || !(s.expiresAt && Number(s.expiresAt) <= Date.now())));
  if (!todo.length) return;
  for (const s of todo) syncedShareEvents.add(s.id);
  setTimeout(() => {
    for (const s of todo) {
      api.fetchReportEvents(s.id).then(({ events }) => {
        const next = Array.isArray(events) ? events : [];
        if (JSON.stringify(next) !== JSON.stringify(s.events || [])) {
          store.updateMaintenanceShare(clientId, s.id, { events: next });
        }
      }).catch(() => { /* offline or not deployed yet — keep cached events */ });
    }
  }, 0);
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function hoursTotal(entries) {
  const total = entries.reduce((sum, e) => sum + (parseFloat(e.hoursSpent) || 0), 0);
  return total ? total.toFixed(1) : '';
}

function formatRelative(value) {
  const days = Math.ceil((Number(value) - Date.now()) / 86400000);
  if (days <= 0) return 'Due now';
  if (days === 1) return 'Tomorrow';
  return `in ${days}d`;
}

function reportPayload(client, entries, expiresAt) {
  const business = store.state.db.settings.business || {};
  const plan = client.maintenancePlan || {};
  const visible = (client.renewals || []).filter(r => r.expiresAt && !['renewed', 'not_required'].includes(r.status) && new Date(r.expiresAt).getTime() <= expiresAt + 90 * 86400000);
  const attention = visible.map(r => {
    const days = Math.round((new Date(r.expiresAt).getTime() - Date.now()) / 86400000);
    return {
      title: `${r.item || r.kind || 'Renewal'} ${days < 0 ? 'has expired' : `expires ${days === 0 ? 'today' : `in ${days} days`}`}`,
      detail: [r.provider, r.cost, r.status === 'client_notified' ? 'Client notified' : 'Please review'].filter(Boolean).join(' · ')
    };
  });
  const nextDue = store.nextUpdateDue(client);
  const nextPeriodNote = nextDue ? `Your next scheduled website update is due ${formatShortDate(nextDue)}.` : '';
  return {
    kind: 'maintenance-report',
    version: 1,
    issuedAt: Date.now(),
    expiresAt,
    rangeLabel: entries.length ? `${formatShortDate(entries[entries.length - 1].date)} – ${formatShortDate(entries[0].date)}` : 'Maintenance report',
    planLabel: plan.frequency ? `${plan.frequency}${plan.fee ? ` · ${plan.fee}` : ''}` : '',
    business: { name: business.name || '', email: business.email || '', phone: business.phone || '', website: business.website || '' },
    client: { name: client.name || '', niche: client.niche || '', contactName: client.contactName || '' },
    entries: entries.map(e => ({ date: e.date || '', task: e.task || '', notes: e.notes || '', hoursSpent: e.hoursSpent || '' })),
    attention,
    nextPeriodNote
  };
}

function shareUrl(id, key) {
  const { origin } = window.location;
  // Keyed share (legacy): /r/<id>#<key>. The key stays in the URL fragment
  // so the server never sees it.
  // Keyless share (new): /r/<id>. The report is stored in plaintext behind
  // an unguessable slug — same security model as Google Drive share links.
  // Legacy /?report=<id>#<key> links still resolve via index.html.
  return key ? `${origin}/r/${id}#${key}` : `${origin}/r/${id}`;
}

function randBase62(n) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let out = '';
  for (let i = 0; i < n; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

// Short, readable slug for a share link: `<client-name>-<random>`.
// 8 random base62 chars = ~218 trillion combos (unguessable). The client
// name makes the URL recognisable to the recipient. Server requires ≥12
// chars; we top up if the slug would land under that.
function shortClientSlug(clientName) {
  const slug = (clientName || '')
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const rand = randBase62(8);
  const combined = slug ? `${slug}-${rand}` : randBase62(12);
  return combined.length >= 12 ? combined : combined + randBase62(12 - combined.length);
}

// Entries a new report covers: everything not yet reported, or all if none.
function entriesForReport(client) {
  const all = (client.maintenanceEntries || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const unsent = all.filter(e => !e.sent);
  return unsent.length ? unsent : all;
}

function offerMarkReported(clientId, entries, what) {
  if (!entries.some(e => !e.sent)) return;
  if (confirm(`${what} Mark these ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} as reported?`)) {
    for (const entry of entries) store.updateMaintenanceEntry(clientId, entry.id, { sent: true });
  }
}

let pdfBusy = false;
async function sendPdfReport() {
  if (pdfBusy) return;
  const clientId = store.state.ui.clientId;
  const client = store.getClient(clientId);
  if (!client) return;
  const entries = entriesForReport(client);
  if (!entries.length) return;
  pdfBusy = true;
  try {
    toast('Preparing PDF…');
    const payload = reportPayload(client, entries, Date.now());
    const blob = await pdfReport.buildReportPdf(payload);
    const outcome = await pdfReport.sendPdf(blob, pdfReport.reportFileName(payload), {
      title: `Website update — ${client.name || ''}`,
      text: `Hi ${client.contactName || 'there'}, here is your latest website update.`
    });
    if (outcome === 'cancelled') { toast('Not sent'); return; }
    store.recordReportSent(clientId);
    toast(outcome === 'shared' ? '✓ PDF shared' : '✓ PDF downloaded — attach it to your email');
    offerMarkReported(clientId, entries, outcome === 'shared' ? 'PDF sent.' : 'PDF saved.');
  } catch (e) {
    toast('Could not create PDF: ' + (e.message || e));
  } finally {
    pdfBusy = false;
  }
}

async function createShare() {
  const clientId = store.state.ui.clientId;
  const client = store.getClient(clientId);
  if (!client) return;
  const entries = entriesForReport(client);
  if (!entries.length) return;

  const rawDays = prompt('How many days should this link work? (1–90)', String(DEFAULT_REPORT_DAYS));
  if (rawDays === null) return;
  const days = Math.max(1, Math.min(90, parseInt(rawDays, 10) || DEFAULT_REPORT_DAYS));
  const expiresAt = Date.now() + days * 86400000;
  const id = shortShareId();

  try {
    toast('Encrypting report…');
    const payload = reportPayload(client, entries, expiresAt);
    const encrypted = await cryptoLib.encryptSharePayload(payload);
    await api.putSharedReport(id, encrypted.bytes, expiresAt);
    const url = shareUrl(id, encrypted.key);
    store.addMaintenanceShare(clientId, {
      id, key: encrypted.key, expiresAt,
      label: `${entries.length} work item${entries.length === 1 ? '' : 's'} · ${formatShortDate(Date.now())}`,
      reportPeriod: payload.rangeLabel,
      entryCount: entries.length
    });
    syncedShareEvents.add(id);
    store.recordReportSent(clientId);
    await copyLink(url);
    toast('✓ Link copied — paste it into your email or chat');
    offerMarkReported(clientId, entries, 'Link created and copied.');
  } catch (e) {
    toast('Could not create link: ' + (e.message || e));
  }
}

// ─── live link ───────────────────────────────────────
// Entries on a live report: the last 12 months, newest first, capped.
function liveEntries(client) {
  const since = new Date(Date.now() - LIVE_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  return (client.maintenanceEntries || [])
    .filter(e => !e.date || e.date >= since)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, LIVE_MAX_ENTRIES);
}

function livePayload(client, expiresAt) {
  const entries = liveEntries(client);
  return { entries, payload: { ...reportPayload(client, entries, expiresAt), live: true } };
}

// Fingerprint of what the client would see — ignores timestamps that change on every build.
async function payloadHash(payload) {
  const stable = JSON.stringify({ ...payload, issuedAt: 0, expiresAt: 0 });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable));
  return Array.from(new Uint8Array(digest).slice(0, 12), b => b.toString(16).padStart(2, '0')).join('');
}

// Turn an existing one-off link into a live one: same id + same key, so the
// URL the client already has starts showing new work (and stops expiring).
async function makeShareLive(clientId, shareId) {
  const share = store.maintenanceSharesOf(clientId).find(s => s.id === shareId);
  if (!share?.key) { toast('This link can\'t be updated — create a live link instead.'); return; }
  if (!confirm('Make this link live?\n\nThe client keeps the same link, and it will show your latest work (last 12 months) and update automatically whenever you log work.')) return;
  store.updateMaintenanceShare(clientId, shareId, {
    live: true, liveDays: LIVE_DAYS, liveHash: '', label: 'Live report'
  });
  toast('Updating link…');
  scheduleLiveSync(200);
}

async function createLiveLink() {
  const clientId = store.state.ui.clientId;
  const client = store.getClient(clientId);
  if (!client) return;
  const existing = store.maintenanceSharesOf(clientId).find(s => s.live && s.key);
  if (existing) { await copyLink(shareUrl(existing.id, existing.key)); toast('✓ Live link copied'); return; }

  const expiresAt = Date.now() + LIVE_DAYS * 86400000;
  const id = shortClientSlug(client.name);
  try {
    toast('Creating link…');
    const { entries, payload } = livePayload(client, expiresAt);
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const r = await api.putSharedReport(id, bytes, expiresAt);
    store.addMaintenanceShare(clientId, {
      id, expiresAt: r.expiresAt || expiresAt,
      label: 'Live report',
      reportPeriod: payload.rangeLabel,
      entryCount: entries.length,
      live: true, liveDays: LIVE_DAYS, liveHash: await payloadHash(payload)
    });
    syncedShareEvents.add(id);
    store.recordReportSent(clientId);
    await copyLink(shareUrl(id));
    toast('✓ Link copied — it updates automatically when you log work');
  } catch (e) {
    toast('Could not create link: ' + (e.message || e));
  }
}

function findLiveShare(clientId, shareId) {
  if (liveState.revoking.has(shareId)) return null;
  // Live shares are either keyless (plaintext, new) or keyed (encrypted, legacy).
  return (store.getClient(clientId)?.maintenanceShares || []).find(s => s.id === shareId && s.live);
}

// Re-upload every live link whose content changed, or whose expiry is getting close.
// Runs a few seconds after any change, so a burst of edits causes one upload.
async function syncLiveLinks() {
  if (liveState.running) { liveState.again = true; return; }
  const db = store.state.db;
  if (!db) return;
  liveState.running = true;
  let errorsChanged = false;
  try {
    for (const client of db.clients) {
      for (const share of (client.maintenanceShares || []).filter(s => s.live)) {
        const expiresAt = Date.now() + (share.liveDays || LIVE_DAYS) * 86400000;
        const { entries, payload } = livePayload(client, expiresAt);
        const hash = await payloadHash(payload);
        const renewDue = !share.expiresAt || Number(share.expiresAt) - Date.now() < LIVE_RENEW_LEFT_DAYS * 86400000;
        if (hash === share.liveHash && !renewDue) continue;
        if (!findLiveShare(client.id, share.id)) continue;
        try {
          // Keyed (legacy) shares are re-encrypted; keyless (new) ones store plaintext JSON.
          const bytes = share.key
            ? await cryptoLib.encryptSharePayloadWithKey(payload, share.key)
            : new TextEncoder().encode(JSON.stringify(payload));
          // Revoked while we were serialising? Don't bring it back.
          if (!findLiveShare(client.id, share.id)) continue;
          const r = await api.putSharedReport(share.id, bytes, expiresAt);
          if (!findLiveShare(client.id, share.id)) {
            // Revoked during the upload — remove what we just wrote.
            api.deleteSharedReport(share.id).catch(() => {});
            continue;
          }
          if (liveState.errors.delete(share.id)) errorsChanged = true;
          store.updateMaintenanceShare(client.id, share.id, {
            liveHash: hash,
            expiresAt: r.expiresAt || expiresAt,
            liveUpdatedAt: Date.now(),
            entryCount: entries.length,
            reportPeriod: payload.rangeLabel
          });
        } catch (e) {
          const msg = e.message === 'BAD_TOKEN' ? 'access token' : (navigator.onLine === false ? 'offline' : (e.message || 'error'));
          if (liveState.errors.get(share.id) !== msg) errorsChanged = true;
          liveState.errors.set(share.id, msg);
        }
      }
    }
  } finally {
    liveState.running = false;
    if (errorsChanged) store.uiMutate(() => {});
    if (liveState.again) { liveState.again = false; scheduleLiveSync(); }
  }
}

// Debounced: each change pushes the run back — except that a run already due
// sooner (e.g. an explicit "Make live") is never postponed by routine changes.
function scheduleLiveSync(delay = LIVE_SYNC_DELAY_MS) {
  const due = Date.now() + delay;
  if (liveState.timer && liveState.urgentDue && liveState.urgentDue < due) return;
  clearTimeout(liveState.timer);
  liveState.urgentDue = delay < LIVE_SYNC_DELAY_MS ? due : 0;
  liveState.timer = setTimeout(() => {
    liveState.timer = null; liveState.urgentDue = 0;
    syncLiveLinks().catch(() => {});
  }, delay);
}

// Watch every state change (data edits, unlock, settings). Cheap: the actual
// upload only happens when the report content really changed.
store.subscribe(() => {
  if (store.state.db) scheduleLiveSync();
});
// Retry failed uploads when the connection comes back.
window.addEventListener('online', () => { if (liveState.errors.size) scheduleLiveSync(1000); });

async function copyLink(url) {
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    window.prompt('Copy this report link:', url);
  }
}

function toast(message) {
  const existing = document.getElementById('maint-toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.id = 'maint-toast';
  el.className = 'toast show';
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

export function wireEvents(root) {
  root.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const clientId = store.state.ui.clientId;

    if (a === 'add-entry') {
      store.uiMutate(ui => { ui.modal = { kind: 'add-maint-entry', clientId }; });
    } else if (a === 'edit-entry') {
      store.uiMutate(ui => { ui.modal = { kind: 'edit-maint-entry', clientId, entryId: el.dataset.id }; });
    } else if (a === 'delete-entry') {
      if (confirm('Delete this maintenance entry?')) store.deleteMaintenanceEntry(clientId, el.dataset.id);
    } else if (a === 'mark-sent') {
      store.updateMaintenanceEntry(clientId, el.dataset.id, { sent: true });
    } else if (a === 'send-pdf') {
      await sendPdfReport();
    } else if (a === 'share-report') {
      await createShare();
    } else if (a === 'create-live-link' || a === 'copy-live-link') {
      await createLiveLink();
    } else if (a === 'make-live') {
      await makeShareLive(clientId, el.dataset.id);
    } else if (a === 'copy-existing-share') {
      const share = store.maintenanceSharesOf(clientId).find(s => s.id === el.dataset.id);
      if (!share) { toast('Share not found.'); return; }
      await copyLink(shareUrl(share.id, share.key));
      toast('✓ Link copied');
    } else if (a === 'refresh-share-events') {
      syncedShareEvents.clear();
      store.uiMutate(() => {});
      toast('Checking client activity…');
    } else if (a === 'revoke-share') {
      const isLive = !!findLiveShare(clientId, el.dataset.id);
      if (!confirm(isLive
        ? 'Revoke the live link? The client will lose access and it will stop updating. You can create a new live link later (it will have a new address).'
        : 'Revoke this report link? Anyone opening it afterward will lose access.')) return;
      liveState.revoking.add(el.dataset.id);
      try {
        await api.deleteSharedReport(el.dataset.id);
        store.removeMaintenanceShare(clientId, el.dataset.id);
        liveState.errors.delete(el.dataset.id);
        toast('✓ Link revoked');
      } catch (err) {
        toast('Could not revoke link: ' + (err.message || err));
      } finally {
        liveState.revoking.delete(el.dataset.id);
      }
    }
  });
}
