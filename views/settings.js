// Settings — daily budget, pomodoro, idle lock, full data export, danger zone.

import * as store from '../store.js';
import * as cryptoLib from '../crypto.js';
import * as api from '../api.js';
import { h, formatDate } from '../ui.js';

// Server backup list is fetched on demand and kept here between re-renders.
let serverBackups = null;   // null = not loaded, [] = none
let backupsLoading = false;
let backupsError = '';

export function render() {
  const s = store.state.db.settings || {};
  const db = store.state.db;

  const sizes = {
    clients: db.clients.length,
    projects: db.projects.length,
    tasks: db.tasks.length,
    sites: db.sites.length,
    files: db.clients.reduce((a, c) => a + (c.files?.length || 0), 0),
    logs: db.timeLogs.length,
    creds: db.clients.reduce((a, c) => a + (c.credentials?.length || 0), 0)
  };

  return `
    <div class="settings-view">
      <div class="pv-hdr">
        <div class="pv-crumbs"><span>Settings</span></div>
      </div>

      <div class="settings-grid">
        <div class="settings-card">
          <div class="settings-card-h">🧾 Your business</div>
          <div class="settings-text">Used as the footer on every maintenance report PDF. Leave blank to omit.</div>
          <div class="settings-row">
            <div><div class="settings-row-l">Business name</div></div>
            <input class="settings-input" value="${h(s.business?.name || '')}" placeholder="Your Studio Ltd." data-setting-biz="name">
          </div>
          <div class="settings-row">
            <div><div class="settings-row-l">Email</div></div>
            <input class="settings-input" value="${h(s.business?.email || '')}" placeholder="hello@yourstudio.com" data-setting-biz="email">
          </div>
          <div class="settings-row">
            <div><div class="settings-row-l">Phone</div></div>
            <input class="settings-input" value="${h(s.business?.phone || '')}" placeholder="+94 ..." data-setting-biz="phone">
          </div>
          <div class="settings-row">
            <div><div class="settings-row-l">Website</div></div>
            <input class="settings-input" value="${h(s.business?.website || '')}" placeholder="yourstudio.com" data-setting-biz="website">
          </div>
          <div class="settings-row">
            <div><div class="settings-row-l">Address</div></div>
            <input class="settings-input" value="${h(s.business?.address || '')}" placeholder="Colombo, Sri Lanka" data-setting-biz="address">
          </div>
        </div>

        <div class="settings-card">
          <div class="settings-card-h">⏱ Time</div>

          <div class="settings-row">
            <div>
              <div class="settings-row-l">Daily time budget</div>
              <div class="settings-row-s">Shows a progress bar on Today. Blank = no budget.</div>
            </div>
            <input class="settings-input" type="text" value="${h(fmtBudget(s.dailyBudgetMinutes))}"
              placeholder="e.g. 5h" data-setting="dailyBudgetMinutes" data-parse="duration">
          </div>

          <div class="settings-row">
            <div>
              <div class="settings-row-l">Pomodoro mode</div>
              <div class="settings-row-s">Auto-stop timers after a focus period and prompt a break.</div>
            </div>
            <label class="switch">
              <input type="checkbox" ${s.pomodoroEnabled ? 'checked' : ''} data-setting="pomodoroEnabled" data-parse="bool">
              <span class="switch-slider"></span>
            </label>
          </div>

          ${s.pomodoroEnabled ? `
            <div class="settings-row">
              <div>
                <div class="settings-row-l">Focus length</div>
                <div class="settings-row-s">Default 25 min.</div>
              </div>
              <input class="settings-input settings-input-sm" type="number" min="1" max="180" value="${s.pomodoroFocusMinutes || 25}" data-setting="pomodoroFocusMinutes" data-parse="int">
            </div>
            <div class="settings-row">
              <div>
                <div class="settings-row-l">Break length</div>
                <div class="settings-row-s">Default 5 min.</div>
              </div>
              <input class="settings-input settings-input-sm" type="number" min="1" max="60" value="${s.pomodoroBreakMinutes || 5}" data-setting="pomodoroBreakMinutes" data-parse="int">
            </div>
          ` : ''}
        </div>

        <div class="settings-card">
          <div class="settings-card-h">🔒 Security</div>

          <div class="settings-row">
            <div>
              <div class="settings-row-l">Idle auto-lock</div>
              <div class="settings-row-s">Minutes of inactivity before vault re-locks.</div>
            </div>
            <input class="settings-input settings-input-sm" type="number" min="1" max="240" value="${s.idleLockMinutes || 30}" data-setting="idleLockMinutes" data-parse="int">
          </div>
        </div>

        <div class="settings-card">
          <div class="settings-card-h">📦 Backup</div>
          <div class="settings-text">
            Download an encrypted copy of your vault (same ciphertext stored on Vercel).
            Keep it on an external drive — restore it any time with “Restore from file” below.
          </div>
          <div class="settings-stats">
            ${sizes.clients} clients · ${sizes.projects} projects · ${sizes.tasks} tasks ·
            ${sizes.sites} sites · ${sizes.creds} credentials · ${sizes.files} files · ${sizes.logs} time logs
          </div>
          <button class="btn-primary btn-sm" data-action="export-encrypted">⇩ Download encrypted backup (.wps)</button>
          <button class="btn-ghost btn-sm" data-action="export-plain">⇩ Download unencrypted JSON (plaintext)</button>
          <div class="settings-text" style="margin-top:10px;color:var(--rose)">
            Plaintext export contains every credential, note, and file metadata readable. Only use for migrating.
          </div>
        </div>

        <div class="settings-card">
          <div class="settings-card-h">🛟 Restore</div>
          <div class="settings-text">
            The server keeps an encrypted copy of your vault every day for the last 14 days.
            Restoring replaces your current data — a copy of the current version is kept first, so a restore can be undone here too.
          </div>
          <div class="restore-acts">
            <button class="btn-ghost btn-sm" data-action="load-server-backups" ${backupsLoading ? 'disabled' : ''}>${backupsLoading ? 'Loading…' : (serverBackups ? '↻ Refresh list' : 'Show server backups')}</button>
            <label class="btn-ghost btn-sm restore-file-btn">⇧ Restore from file (.wps)<input type="file" accept=".wps,application/octet-stream" data-action="restore-file" hidden></label>
          </div>
          ${backupsError ? `<div class="settings-text" style="color:var(--rose);margin-top:10px">${h(backupsError)}</div>` : ''}
          ${serverBackups ? (serverBackups.length
            ? `<div class="restore-list">${serverBackups.map(backupRow).join('')}</div>`
            : `<div class="settings-text" style="margin-top:10px">No server backups yet. The first one is made on the next daily run.</div>`) : ''}
        </div>

        <div class="settings-card settings-card-danger">
          <div class="settings-card-h">⚠ Danger zone</div>
          <div class="settings-text">Delete everything in your vault. Cannot be undone. Encrypted backup is strongly recommended first.</div>
          <button class="btn-del" data-action="wipe-all">Delete all data</button>
        </div>

        <div class="settings-card">
          <div class="settings-card-h">📲 Install this app</div>
          ${installCard()}
        </div>

        <div class="settings-card">
          <div class="settings-card-h">About</div>
          <div class="settings-text">
            WP Studio — zero-knowledge client tracker for solo web developers.
            Your data is AES-256-GCM encrypted in your browser; the server stores ciphertext only.
          </div>
          <div class="settings-text" style="font-family:var(--ff-mono);font-size:10.5px;color:var(--ink4)">
            Last saved: ${store.state.lastSavedAt ? formatDate(store.state.lastSavedAt) + ' ' + new Date(store.state.lastSavedAt).toLocaleTimeString() : 'never'}
          </div>
        </div>
      </div>
    </div>
  `;
}

function installCard() {
  const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
  if (standalone) {
    return `
      <div class="settings-text">
        <span style="color:var(--em);font-weight:600">✓ Running as an installed app</span>
      </div>
      <div class="settings-text" style="font-size:11.5px;color:var(--ink4)">
        You're inside the standalone WP Studio window — no browser chrome, taskbar/dock icon, dedicated windowing. Install it on any other device you use.
      </div>
    `;
  }

  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
  const isAndroid = /Android/i.test(ua);
  const isDesktop = !isIOS && !isAndroid;

  return `
    <div class="settings-text">Install WP Studio for a native-feeling app window with its own icon, no address bar, and offline access.</div>
    <button class="btn-primary btn-sm" data-action="trigger-install" id="btn-install">⇩ Install on this device</button>
    <div class="settings-text" style="font-size:11.5px;color:var(--ink4);margin-top:12px">
      If the button is grayed, your browser didn't fire the install event — use the manual steps below.
    </div>
    <div class="install-steps">
      <div class="install-plat ${isDesktop ? 'active' : ''}">
        <div class="install-plat-h">💻 Desktop (Chrome / Edge / Brave)</div>
        <ol>
          <li>Click the <strong>install icon ⊕</strong> on the right of the address bar <em>or</em> the three-dot menu → <strong>Install WP Studio…</strong></li>
          <li>Confirm. The app opens in its own window with a dedicated icon.</li>
        </ol>
      </div>
      <div class="install-plat ${isAndroid ? 'active' : ''}">
        <div class="install-plat-h">🤖 Android (Chrome)</div>
        <ol>
          <li>Tap the three-dot menu → <strong>Install app</strong> (or "Add to Home Screen").</li>
          <li>Confirm. The app lands on your home screen like any native app.</li>
        </ol>
      </div>
      <div class="install-plat ${isIOS ? 'active' : ''}">
        <div class="install-plat-h">🍎 iPhone / iPad (Safari)</div>
        <ol>
          <li>Tap the <strong>Share button</strong> ⤴ at the bottom of Safari.</li>
          <li>Scroll down → <strong>Add to Home Screen</strong>.</li>
          <li>Confirm. Opens full-screen without the browser bar.</li>
        </ol>
        <div class="settings-text" style="font-size:11px;color:var(--ink4);margin-top:6px">Chrome on iOS does not support install — you need Safari for this one time.</div>
      </div>
    </div>
  `;
}

function fmtBudget(mins) {
  if (!mins) return '';
  if (mins < 60) return mins + 'm';
  const h = Math.floor(mins / 60), r = mins % 60;
  return r ? `${h}h${r}m` : `${h}h`;
}

function parseDuration(s) {
  if (!s) return 0;
  s = String(s).trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return 0;
  let total = 0;
  const h = s.match(/(\d+)h/);
  const m = s.match(/(\d+)m/);
  if (h) total += parseInt(h[1], 10) * 60;
  if (m) total += parseInt(m[1], 10);
  if (!h && !m) {
    const n = parseInt(s, 10);
    if (!isNaN(n)) total = n;
  }
  return Math.max(0, total);
}

async function exportEncrypted() {
  const bytes = await cryptoLib.encrypt(store.state.db);
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `wp-studio-${new Date().toISOString().slice(0, 10)}.wps`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  store.updateSettings({ lastBackupAt: Date.now(), backupNagSnoozedUntil: 0 });
}

function exportPlain() {
  if (!confirm('This downloads your data as PLAINTEXT JSON — credentials and notes will be readable by anyone who opens the file. Continue?')) return;
  const json = JSON.stringify(store.state.db, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `wp-studio-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function wipeAll() {
  if (!confirm('This DELETES EVERYTHING — all clients, projects, tasks, credentials, time logs, and the local metadata for your vault files. The vault files themselves stay on the server until you remove them manually. Type DELETE in the next prompt to confirm.')) return;
  const ans = prompt('Type DELETE to confirm:');
  if (ans !== 'DELETE') return;
  store.mutate(db => {
    db.clients = [];
    db.projects = [];
    db.tasks = [];
    db.sites = [];
    db.timeLogs = [];
    // Keep templates and settings.
  });
  alert('Done. Vault emptied.');
  store.uiMutate(ui => { ui.view = 'today'; });
}

function backupRow(b) {
  const name = b.pathname.replace(/^backups\//, '').replace(/\.enc$/, '');
  const label = name.startsWith('pre-restore-')
    ? `Before restore · ${new Date(Number(name.slice(12))).toLocaleString()}`
    : `Daily · ${name.replace(/^db-/, '')}`;
  return `
    <div class="restore-row">
      <div><strong>${h(label)}</strong><span>${h(formatBytes(b.size))}</span></div>
      <button class="btn-ghost btn-sm" data-action="restore-server-backup" data-path="${h(b.pathname)}">Restore</button>
    </div>`;
}

function formatBytes(n) {
  if (!n) return '—';
  return n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
}

async function loadServerBackups() {
  backupsLoading = true; backupsError = '';
  store.uiMutate(() => {});
  try {
    serverBackups = await api.listServerBackups();
  } catch (e) {
    backupsError = 'Could not load backups: ' + (e.message || e);
  } finally {
    backupsLoading = false;
    store.uiMutate(() => {});
  }
}

async function restoreBytes(bytes, label) {
  if (!confirm(`Restore ${label}?\n\nThis replaces ALL current data with that backup. A copy of the current version is kept on the server first.`)) return;
  try {
    await store.restoreFromBackup(bytes);
    serverBackups = null;
    alert('Restored. Your vault now matches the backup.');
  } catch (e) {
    const m = e.message || String(e);
    alert(m === 'WRONG_KEY'
      ? 'This backup was made with a different vault password, so it cannot be opened in this session.'
      : 'Restore failed — nothing was changed. (' + m + ')');
  }
}

export function wireEvents(root) {
  root.addEventListener('change', async (e) => {
    const input = e.target.closest('[data-action="restore-file"]');
    if (!input || !input.files?.[0]) return;
    const file = input.files[0];
    input.value = '';
    await restoreBytes(new Uint8Array(await file.arrayBuffer()), `“${file.name}”`);
  });

  root.addEventListener('change', (e) => {
    const el = e.target.closest('[data-setting], [data-setting-biz]');
    if (!el) return;
    if (el.dataset.settingBiz) {
      const key = el.dataset.settingBiz;
      const biz = { ...(store.state.db.settings.business || {}), [key]: el.value };
      store.updateSettings({ business: biz });
      return;
    }
    const key = el.dataset.setting;
    const parse = el.dataset.parse;
    let value;
    if (parse === 'bool') value = el.checked;
    else if (parse === 'int') value = parseInt(el.value, 10) || 0;
    else if (parse === 'duration') value = parseDuration(el.value);
    else value = el.value;
    store.updateSettings({ [key]: value });
  });

  // Business fields save on blur (change event above). Autosaving mid-type
  // would re-render the view and drop the mobile keyboard, so we don't.

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'export-encrypted') exportEncrypted();
    else if (a === 'export-plain') exportPlain();
    else if (a === 'wipe-all') wipeAll();
    else if (a === 'trigger-install') triggerInstall();
    else if (a === 'load-server-backups') loadServerBackups();
    else if (a === 'restore-server-backup') {
      const path = el.dataset.path;
      el.disabled = true;
      api.fetchServerBackup(path)
        .then(bytes => restoreBytes(bytes, 'this server backup'))
        .catch(err => alert('Could not download backup: ' + (err.message || err)))
        .finally(() => { el.disabled = false; });
    }
  });

  // Grey out the install button if no prompt event is available.
  const btn = document.getElementById('btn-install');
  if (btn && !window.installPromptEvent) {
    btn.disabled = true;
    btn.textContent = '⇩ Use manual steps below';
  }
}

async function triggerInstall() {
  const evt = window.installPromptEvent;
  if (!evt) {
    alert('Your browser did not expose the install prompt. Use the manual steps shown below for your device.');
    return;
  }
  try {
    evt.prompt();
    const choice = await evt.userChoice;
    if (choice && choice.outcome === 'accepted') {
      window.installPromptEvent = null;
      store.uiMutate(() => {});
    }
  } catch (e) {
    alert('Install failed: ' + (e.message || e));
  }
}
