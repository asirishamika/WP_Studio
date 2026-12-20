// PDF version of the client maintenance report.
// Built entirely in the browser with jsPDF (lazy-loaded the first time it's
// needed), so report contents never leave the device. Takes the same payload
// object as the public report link (see views/maintenanceSection.js).

const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';

let loader = null;
function loadJsPdf() {
  if (window.jspdf?.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = JSPDF_URL;
      s.crossOrigin = 'anonymous';
      s.referrerPolicy = 'no-referrer';
      s.onload = () => window.jspdf?.jsPDF ? resolve(window.jspdf.jsPDF) : reject(new Error('PDF_LIBRARY_MISSING'));
      s.onerror = () => { loader = null; reject(new Error('PDF library could not load — check your connection')); };
      document.head.appendChild(s);
    });
  }
  return loader;
}

// The built-in PDF fonts only cover Western European characters. Map the
// common typographic ones and replace anything else so the PDF never shows
// garbage glyphs.
const CHAR_MAP = { '✓': '', '✔': '', '⚠': '!', '→': '->', '←': '<-', '≈': '~', '×': 'x', '\u00a0': ' ' };
function clean(value) {
  return String(value ?? '')
    .replace(/[✓✔⚠→←≈×\u00a0]/g, ch => CHAR_MAP[ch])
    .replace(/[^\x09\x0a\x0d\x20-\x7e\u00a1-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]/g, '?')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Palette (matches the public report page).
const INK = [26, 24, 20];
const INK2 = [61, 58, 52];
const MUTED = [107, 103, 96];
const RULE = [217, 214, 206];
const SOFT = [242, 241, 237];
const AMBER = [180, 83, 9];
const AMBER_BG = [254, 243, 199];

export async function buildReportPdf(p) {
  const JsPDF = await loadJsPdf();
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 18;               // side margin
  const BOTTOM = H - 22;      // leave room for footer
  const CW = W - M * 2;       // content width
  let y = 20;

  const client = p.client || {};
  const biz = p.business || {};
  const entries = Array.isArray(p.entries) ? p.entries : [];
  const attention = Array.isArray(p.attention) ? p.attention : [];

  const color = (c) => doc.setTextColor(c[0], c[1], c[2]);
  const font = (family, style, size) => { doc.setFont(family, style); doc.setFontSize(size); };
  const lineH = (size) => size * 0.42;
  const ensure = (needed) => { if (y + needed > BOTTOM) { doc.addPage(); y = 20; return true; } return false; };

  // ── Header ──────────────────────────────────────────
  font('helvetica', 'bold', 8); color(MUTED);
  doc.text('WEBSITE UPDATE', M, y, { charSpace: 0.6 });
  font('helvetica', 'normal', 9); color(MUTED);
  doc.text(clean(`Issued ${fmtDate(p.issuedAt || Date.now())}`), W - M, y, { align: 'right' });
  y += 9;

  font('times', 'bold', 24); color(INK);
  const titleLines = doc.splitTextToSize(clean(client.name || 'Website maintenance'), CW - 60);
  doc.text(titleLines, M, y);
  font('helvetica', 'normal', 9); color(INK2);
  doc.text(clean(p.rangeLabel || 'Recent maintenance work'), W - M, y - 2, { align: 'right' });
  y += lineH(24) * titleLines.length + 1;

  const meta = [client.niche, client.contactName].filter(Boolean).join(' · ');
  if (meta) { font('helvetica', 'normal', 9.5); color(MUTED); doc.text(clean(meta), M, y); y += 5; }
  y += 2;
  doc.setDrawColor(INK[0], INK[1], INK[2]); doc.setLineWidth(0.6);
  doc.line(M, y, W - M, y);
  y += 9;

  // ── Intro ───────────────────────────────────────────
  font('helvetica', 'normal', 10.5); color(INK2);
  const intro = doc.splitTextToSize(clean(`Hi ${client.contactName || 'there'}, here is your website update for ${client.name || 'your website'}.`), CW);
  doc.text(intro, M, y);
  y += lineH(10.5) * intro.length + 6;

  // ── Summary strip ───────────────────────────────────
  const hours = entries.reduce((s, e) => s + (parseFloat(e.hoursSpent) || 0), 0);
  const stats = [
    [String(entries.length), entries.length === 1 ? 'work item' : 'work items'],
    [hours ? hours.toFixed(1) : '—', 'hours logged'],
    [p.planLabel || 'Active', 'maintenance plan']
  ];
  doc.setFillColor(SOFT[0], SOFT[1], SOFT[2]);
  doc.roundedRect(M, y, CW, 20, 2.5, 2.5, 'F');
  const colW = CW / stats.length;
  stats.forEach(([value, label], i) => {
    const x = M + 7 + colW * i;
    // Shrink long values (e.g. "Monthly · LKR 15,000") to fit the column.
    const text = clean(value);
    let size = 15;
    font('times', 'bold', size);
    while (size > 9 && doc.getTextWidth(text) > colW - 12) { size -= 0.5; doc.setFontSize(size); }
    color(INK);
    doc.text(doc.getTextWidth(text) > colW - 12 ? doc.splitTextToSize(text, colW - 12)[0] : text, x, y + 9.5);
    font('helvetica', 'normal', 7); color(MUTED);
    doc.text(label.toUpperCase(), x, y + 15, { charSpace: 0.3 });
    if (i > 0) { doc.setDrawColor(RULE[0], RULE[1], RULE[2]); doc.setLineWidth(0.3); doc.line(M + colW * i, y + 4, M + colW * i, y + 16); }
  });
  y += 30;

  // ── Completed work table ────────────────────────────
  const sectionHeading = (text, c = MUTED) => {
    ensure(14);
    font('helvetica', 'bold', 8); color(c);
    doc.text(text.toUpperCase(), M, y, { charSpace: 0.6 });
    y += 6;
  };

  const DATE_W = 30, HOURS_W = 16;
  const TASK_W = CW - DATE_W - HOURS_W;
  const tableHeader = () => {
    font('helvetica', 'bold', 7.5); color(MUTED);
    doc.text('DATE', M + 1, y, { charSpace: 0.3 });
    doc.text('WORK COMPLETED', M + DATE_W, y, { charSpace: 0.3 });
    doc.text('HOURS', W - M - 1, y, { align: 'right', charSpace: 0.3 });
    y += 2.5;
    doc.setDrawColor(INK[0], INK[1], INK[2]); doc.setLineWidth(0.4);
    doc.line(M, y, W - M, y);
    y += 5.5;
  };

  if (entries.length) {
    sectionHeading('Completed this period');
    tableHeader();
    for (const e of entries) {
      font('helvetica', 'bold', 10);
      const task = doc.splitTextToSize(clean(e.task || 'Maintenance work'), TASK_W - 4);
      font('helvetica', 'normal', 9);
      const notes = e.notes ? doc.splitTextToSize(clean(e.notes), TASK_W - 4) : [];
      const rowH = lineH(10) * task.length + (notes.length ? lineH(9) * notes.length + 1.5 : 0) + 4;
      if (ensure(rowH + 2)) tableHeader();

      font('helvetica', 'normal', 9); color(INK2);
      doc.text(clean(fmtDate(e.date)), M + 1, y);
      font('helvetica', 'bold', 10); color(INK);
      doc.text(task, M + DATE_W, y);
      let ty = y + lineH(10) * task.length;
      if (notes.length) {
        font('helvetica', 'normal', 9); color(MUTED);
        doc.text(notes, M + DATE_W, ty + 0.5);
        ty += lineH(9) * notes.length + 1.5;
      }
      font('helvetica', 'normal', 9); color(INK2);
      doc.text(e.hoursSpent ? clean(`${e.hoursSpent} h`) : '—', W - M - 1, y, { align: 'right' });
      y = ty + 1;
      doc.setDrawColor(RULE[0], RULE[1], RULE[2]); doc.setLineWidth(0.2);
      doc.line(M, y, W - M, y);
      y += 5;
    }
  } else {
    font('helvetica', 'italic', 10); color(MUTED);
    doc.text('No maintenance work was logged for this report.', M, y);
    y += 8;
  }

  // ── Please review (renewals etc.) ───────────────────
  if (attention.length) {
    y += 4;
    sectionHeading('Please review', AMBER);
    for (const item of attention) {
      font('helvetica', 'bold', 10);
      const title = doc.splitTextToSize(clean(item.title || 'Needs attention'), CW - 14);
      font('helvetica', 'normal', 9);
      const detail = item.detail ? doc.splitTextToSize(clean(item.detail), CW - 14) : [];
      const boxH = lineH(10) * title.length + (detail.length ? lineH(9) * detail.length + 1 : 0) + 7;
      ensure(boxH + 3);
      doc.setFillColor(AMBER_BG[0], AMBER_BG[1], AMBER_BG[2]);
      doc.roundedRect(M, y, CW, boxH, 2, 2, 'F');
      font('helvetica', 'bold', 11); color(AMBER);
      doc.text('!', M + 5, y + 6.5);
      font('helvetica', 'bold', 10); color(INK);
      doc.text(title, M + 11, y + 6);
      if (detail.length) {
        font('helvetica', 'normal', 9); color(MUTED);
        doc.text(detail, M + 11, y + 6 + lineH(10) * title.length + 0.5);
      }
      y += boxH + 3;
    }
  }

  // ── Next update ─────────────────────────────────────
  if (p.nextPeriodNote) {
    y += 4;
    sectionHeading('Next planned update');
    font('helvetica', 'normal', 10); color(INK2);
    const next = doc.splitTextToSize(clean(p.nextPeriodNote), CW);
    ensure(lineH(10) * next.length);
    doc.text(next, M, y);
    y += lineH(10) * next.length + 4;
  }

  // ── Footer on every page ────────────────────────────
  const pages = doc.getNumberOfPages();
  const contact = [biz.email, biz.phone, biz.website].filter(Boolean).join('  ·  ');
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(RULE[0], RULE[1], RULE[2]); doc.setLineWidth(0.3);
    doc.line(M, H - 16, W - M, H - 16);
    font('helvetica', 'bold', 8.5); color(INK);
    doc.text(clean(biz.name || 'Your web developer'), M, H - 11);
    if (contact) { font('helvetica', 'normal', 8); color(MUTED); doc.text(clean(contact), M, H - 7); }
    font('helvetica', 'normal', 8); color(MUTED);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 11, { align: 'right' });
  }

  doc.setProperties({ title: clean(`Website update — ${client.name || ''}`), creator: clean(biz.name || 'WP Studio') });
  return doc.output('blob');
}

export function reportFileName(p) {
  const slug = String(p.client?.name || 'client').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client';
  return `website-update-${slug}-${new Date(p.issuedAt || Date.now()).toISOString().slice(0, 10)}.pdf`;
}

// Phones/tablets: open the share sheet (WhatsApp, Gmail…). Desktop, or if
// sharing isn't available: download the file so it can be attached anywhere.
// Returns 'shared' | 'downloaded' | 'cancelled'.
export async function sendPdf(blob, fileName, { title = '', text = '' } = {}) {
  const file = new File([blob], fileName, { type: 'application/pdf' });
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // Any other share failure: fall back to a download.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return 'downloaded';
}
