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

export function render() {
  const client = store.getClient(store.state.ui.clientId);
  if (!client) return '';
  const entries = (client.maintenanceEntries || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const unsent = entries.filter(e => !e.sent).length;
  const shares = store.maintenanceSharesOf(client.id);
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
            <button class="btn-ghost btn-sm" data-action="send-pdf" ${entries.length ? '' : 'disabled'} title="Make a PDF summary to send by email or WhatsApp">⇩ Send PDF report</button>
            <button class="btn-ghost btn-sm" data-action="share-report" ${entries.length ? '' : 'disabled'} title="Create a private web link the client can open">↗ Create public link</button>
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
  return `
    <div class="maint-share-row ${expired ? 'expired' : ''}">
      <div class="maint-share-icon">↗</div>
      <div class="maint-share-meta">
        <strong>${h(share.label || 'Maintenance report')}</strong>
        <span>${expired ? 'Expired' : `Expires ${formatShortDate(share.expiresAt)}`}</span>
        ${activity.followUps.length ? `<div class="maint-share-followups">${activity.followUps.map(f => `<div class="maint-share-q"><b>Client asked</b> · ${h(formatShortDate(f.at))}<div>${h(f.message || '(no message)')}</div></div>`).join('')}</div>` : ''}
      </div>
      <span class="maint-share-status ${activity.cls}" title="${h(activity.title)}">${h(activity.label)}</span>
      ${share.key && !expired ? `<button class="file-btn" data-action="copy-existing-share" data-id="${h(share.id)}" title="Copy link">⧉</button>` : ''}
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
  const todo = shares.filter(s => !syncedShareEvents.has(s.id) && !(s.expiresAt && Number(s.expiresAt) <= Date.now()));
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
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('report', id);
  url.hash = key;
  return url.toString();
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
  const id = store.uid('rp') + Math.random().toString(36).slice(2, 8);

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
    } else if (a === 'copy-existing-share') {
      const share = store.maintenanceSharesOf(clientId).find(s => s.id === el.dataset.id);
      if (!share?.key) {
        toast('Create a new link to share this report.');
        return;
      }
      await copyLink(shareUrl(share.id, share.key));
      toast('✓ Link copied');
    } else if (a === 'refresh-share-events') {
      syncedShareEvents.clear();
      store.uiMutate(() => {});
      toast('Checking client activity…');
    } else if (a === 'revoke-share') {
      if (!confirm('Revoke this report link? Anyone opening it afterward will lose access.')) return;
      try {
        await api.deleteSharedReport(el.dataset.id);
        store.removeMaintenanceShare(clientId, el.dataset.id);
        toast('✓ Link revoked');
      } catch (err) {
        toast('Could not revoke link: ' + (err.message || err));
      }
    }
  });
}
