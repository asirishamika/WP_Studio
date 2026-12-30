// Public, read-only maintenance report viewer.
// The report id is sent to the server; the AES key stays in the URL fragment.

import * as api from './api.js';
import * as cryptoLib from './crypto.js';
import { h } from './ui.js';

export async function bootPublicReport(reportId, encodedKey) {
  const gate = document.getElementById('gate');
  const app = document.getElementById('app');
  gate.style.display = 'none';
  app.className = 'app show report-mode';
  // The app shell locks page scrolling (body{overflow:hidden}); the report is a normal scrolling page.
  document.documentElement.classList.add('report-page');
  document.body.classList.add('report-page');
  app.innerHTML = loading();

  try {
    const bytes = await api.fetchSharedReport(reportId);
    if (!bytes) throw new Error('REPORT_NOT_FOUND');
    // Two share formats: new keyless shares store plaintext JSON directly;
    // legacy shares (any URL with #<key>) are AES-encrypted with the key.
    let payload;
    if (encodedKey) {
      payload = await cryptoLib.decryptSharePayload(bytes, encodedKey);
    } else {
      try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
      catch { throw new Error('INVALID_REPORT'); }
    }
    if (!payload || payload.kind !== 'maintenance-report') throw new Error('INVALID_REPORT');
    app.innerHTML = reportPage(payload);
    wire(app, payload, reportId);
    fireAndForgetOpen(reportId);
  } catch (e) {
    app.innerHTML = errorPage(e.message || 'REPORT_FAILED');
  }
}

function loading() {
  return `<main class="public-report"><div class="public-report-card report-loading"><div class="report-mark">WP</div><div class="report-loading-text">Opening your maintenance report…</div></div></main>`;
}

function errorPage(code) {
  const message = code === 'REPORT_EXPIRED'
    ? 'This report link has expired. Ask your developer for a fresh link.'
    : code === 'REPORT_NOT_FOUND'
      ? 'This report link is no longer available. It may have been revoked.'
      : 'This report could not be opened. The link may be incomplete or damaged.';
  return `<main class="public-report"><div class="public-report-card report-error"><div class="report-mark">WP</div><h1>Report unavailable</h1><p>${h(message)}</p></div></main>`;
}

function reportPage(p, withToolbar = true) {
  const client = p.client || {};
  const biz = p.business || {};
  // One-off reports read oldest → newest; live reports show the newest work first.
  const entries = Array.isArray(p.entries) ? p.entries.slice().sort((a, b) => (p.live ? -1 : 1) * String(a.date || '').localeCompare(String(b.date || ''))) : [];
  const hours = entries.reduce((sum, e) => sum + (parseFloat(e.hoursSpent) || 0), 0);
  const issued = formatDate(p.issuedAt || Date.now());
  const range = p.rangeLabel || 'Recent maintenance work';
  const expires = p.expiresAt ? formatDate(p.expiresAt) : '';
  const attention = Array.isArray(p.attention) ? p.attention : [];
  const next = p.nextPeriodNote || '';
  return `
    <main class="public-report">
      ${withToolbar ? `<div class="public-report-toolbar">
        <div class="public-report-brand"><span class="report-mark small">WP</span><span>WP Studio</span></div>
        <div class="public-report-actions">
          <button class="report-btn report-btn-light" data-report-action="download-html">Download report</button>
          <button class="report-btn report-btn-dark" data-report-action="print">Save as PDF</button>
        </div>
      </div>` : ''}
      <article class="public-report-card">
        <header class="report-header">
          <div>
            <div class="report-kicker">Website update</div>
            <h1>${h(client.name || 'Website maintenance')}</h1>
            <div class="report-client-meta">${client.niche ? h(client.niche) : ''}${client.contactName ? `${client.niche ? ' · ' : ''}${h(client.contactName)}` : ''}</div>
          </div>
          <div class="report-issue-meta"><strong>${h(range)}</strong>${p.live ? `<span>Last updated ${h(issued)}</span>` : `<span>Issued ${h(issued)}</span>${expires ? `<span>Link expires ${h(expires)}</span>` : ''}`}</div>
        </header>

        <section class="report-intro">
          Hi ${h(client.contactName || 'there')}, ${p.live ? `this page always shows the latest work on <strong>${h(client.name || 'your website')}</strong>. Bookmark it and check back any time.` : `here is your website update for <strong>${h(client.name || 'your website')}</strong>.`}
        </section>

        <section class="report-summary">
          <div><strong>${entries.length}</strong><span>work items</span></div>
          <div><strong>${hours ? hours.toFixed(1) : '—'}</strong><span>hours logged</span></div>
          <div><strong>${p.planLabel ? h(p.planLabel) : 'Active'}</strong><span>maintenance plan</span></div>
        </section>

        ${entries.length ? `
        <div class="report-section-h">${p.live ? 'Recent work' : 'Completed this period'}</div>
        <div class="report-table-wrap"><table class="report-table"><thead><tr><th>Date</th><th>Work completed</th><th>Hours</th></tr></thead><tbody>${entries.map(entryRow).join('')}</tbody></table></div>` : '<div class="report-empty">No maintenance work was logged for this report.</div>'}

        ${attention.length ? `
        <div class="report-section-h report-section-h-attention">Please review</div>
        <div class="report-attention-list">${attention.map(attentionRow).join('')}</div>` : ''}

        ${next ? `<div class="report-next"><div class="report-section-h">Next planned update</div><p>${h(next)}</p></div>` : ''}

        <div class="report-ack" data-ack-box>
          <div class="report-ack-text">
            <strong>Review this update</strong>
            <span>Let your developer know you've seen it. No account needed.</span>
          </div>
          <div class="report-ack-acts">
            <button class="report-btn report-btn-dark" data-report-action="ack-seen">I've seen this update</button>
            <button class="report-btn report-btn-light" data-report-action="ack-follow-up">Ask about an item</button>
          </div>
          <div class="report-ack-done" hidden>
            <strong>✓ Noted</strong>
            <span>Your developer can see that you reviewed this update.</span>
          </div>
        </div>

        <footer class="report-footer">
          <div><strong>${h(biz.name || 'Your web developer')}</strong><span>${[biz.email, biz.phone, biz.website].filter(Boolean).map(h).join(' · ')}</span></div>
          <div>Prepared with WP Studio</div>
        </footer>
      </article>
    </main>
  `;
}

function entryRow(e) {
  return `<tr><td class="report-date">${h(formatDate(e.date))}</td><td><strong>${h(e.task || 'Maintenance work')}</strong>${e.notes ? `<div class="report-notes">${h(e.notes)}</div>` : ''}</td><td class="report-hours">${e.hoursSpent ? h(e.hoursSpent) + ' h' : '—'}</td></tr>`;
}

function attentionRow(item) {
  return `<div class="report-attention-row"><span class="report-attention-icon">⚠</span><div><strong>${h(item.title || 'Needs attention')}</strong>${item.detail ? `<div class="report-attention-detail">${h(item.detail)}</div>` : ''}</div></div>`;
}

function documentHtml(payload) {
  const content = reportPage(payload, false);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Website update — ${escapeHtml(payload.client?.name || '')}</title><style>${printStyles()}</style></head><body>${content}</body></html>`;
}

function wire(root, payload, reportId) {
  root.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-report-action]');
    if (!button) return;
    if (button.dataset.reportAction === 'print') {
      window.print();
      return;
    }
    if (button.dataset.reportAction === 'download-html') {
      const blob = new Blob([documentHtml(payload)], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `website-update-${slug(payload.client?.name || 'client')}.html`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      return;
    }
    if (button.dataset.reportAction === 'ack-seen' || button.dataset.reportAction === 'ack-follow-up') {
      const followUp = button.dataset.reportAction === 'ack-follow-up';
      let message = '';
      if (followUp) message = (prompt('What would you like to ask about?') || '').trim();
      if (followUp && !message) return;
      button.disabled = true;
      try {
        await api.postReportEvent(reportId, followUp ? 'follow_up_requested' : 'acknowledged', message);
        const box = root.querySelector('[data-ack-box]');
        if (box) {
          box.classList.add('done');
          box.querySelector('.report-ack-acts')?.setAttribute('hidden', '');
          box.querySelector('.report-ack-done')?.removeAttribute('hidden');
        }
      } catch {
        button.disabled = false;
        alert('Could not send. Check your connection and try again.');
      }
    }
  });
}

function fireAndForgetOpen(reportId) {
  try {
    api.postReportEvent(reportId, 'opened').catch(() => {});
  } catch {}
}

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function slug(value) {
  return String(value || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'report';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function printStyles() {
  return `
    @page{size:A4;margin:16mm 15mm 20mm}*{box-sizing:border-box}body{margin:0;background:#f8f7f4;color:#1a1814;font-family:Arial,sans-serif;line-height:1.5}.public-report{max-width:900px;margin:0 auto;padding:28px}.public-report-toolbar,.report-ack{display:none}.public-report-card{background:#fff;border:1px solid #e1ded6;border-radius:16px;padding:38px;box-shadow:none}.report-header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #1a1814;padding-bottom:22px}.report-kicker{font-size:11px;text-transform:uppercase;letter-spacing:.12em;color:#6b6760;margin-bottom:7px}.report-header h1{font-family:Georgia,serif;font-size:30px;line-height:1.1;margin:0 0 7px}.report-client-meta,.report-issue-meta{font-size:12px;color:#6b6760}.report-issue-meta{text-align:right;display:flex;flex-direction:column;gap:3px}.report-issue-meta strong{color:#1a1814}.report-intro{margin:24px 0;color:#3d3a34;font-size:14px}.report-summary{display:flex;gap:0;margin-bottom:24px;background:#f2f1ed;border-radius:10px;padding:15px}.report-summary>div{flex:1;border-right:1px solid #d9d6ce;padding:0 16px}.report-summary>div:first-child{padding-left:4px}.report-summary>div:last-child{border:0}.report-summary strong{display:block;font-family:Georgia,serif;font-size:22px}.report-summary span{font-size:10px;color:#6b6760;text-transform:uppercase;letter-spacing:.08em}.report-section-h{font-size:11px;text-transform:uppercase;letter-spacing:.12em;color:#6b6760;margin:26px 0 10px}.report-section-h-attention{color:#b45309}.report-table{width:100%;border-collapse:collapse}.report-table th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#6b6760;border-bottom:1.5px solid #1a1814;padding:9px 8px}.report-table td{padding:11px 8px;border-bottom:1px solid #e4e2da;vertical-align:top;font-size:13px}.report-date{width:120px;white-space:nowrap}.report-hours{text-align:right;width:70px;white-space:nowrap}.report-notes{font-size:12px;color:#6b6760;margin-top:4px;white-space:pre-wrap}.report-attention-list{display:flex;flex-direction:column;gap:8px}.report-attention-row{display:flex;gap:10px;align-items:flex-start;background:#fef3c7;border:1px solid rgba(180,83,9,.25);border-radius:8px;padding:11px 13px;font-size:13px}.report-attention-icon{color:#b45309}.report-attention-detail{font-size:12px;color:#6b6760;margin-top:2px}.report-next p{font-size:13px;color:#3d3a34;margin:0}.report-footer{display:flex;justify-content:space-between;gap:20px;border-top:1px solid #c7c3bb;margin-top:26px;padding-top:12px;font-size:10px;color:#6b6760}.report-footer strong,.report-footer span{display:block}.report-footer strong{color:#1a1814}.report-empty{text-align:center;color:#6b6760;padding:30px}.report-ack{display:flex;flex-wrap:wrap;gap:14px;align-items:center;justify-content:space-between;background:#f2f1ed;border:1px solid #d9d6ce;border-radius:12px;padding:16px 18px;margin-top:28px}.report-ack-text strong{display:block;font-size:14px}.report-ack-text span{font-size:12px;color:#6b6760}.report-ack-acts{display:flex;gap:8px}.report-btn{padding:9px 15px;border-radius:8px;font-family:inherit;font-size:12px;font-weight:600;cursor:pointer}.report-btn-light{background:#fff;border:1px solid #d9d6ce;color:#3d3a34}.report-btn-dark{background:#1a1814;border:1px solid #1a1814;color:#fff}.report-ack.done .report-ack-done strong{color:#065f46}.report-ack-done span{font-size:12px;color:#6b6760}@media(max-width:650px){.public-report{padding:12px}.public-report-card{padding:22px 16px}.report-header{flex-direction:column}.report-issue-meta{text-align:left}.report-summary{overflow-x:auto}.report-summary>div{min-width:110px}.report-table th,.report-table td{padding:9px 5px}.report-date{width:auto}.report-footer{flex-direction:column}.report-ack{flex-direction:column;align-items:stretch}.report-ack-acts{flex-direction:column}.report-ack-acts .report-btn{width:100%}}
  `;
}
