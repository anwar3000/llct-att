// LLCT Supplier Portal — for labour suppliers (e.g. RANA): only his own workers' attendance and his own account.
// Firestore rules allow a supplier login to read nothing else (workers / attendance of his company, accounts entries
// and pending payments with his "Paid to" name, and his workers' daily rates one by one).
import {
  auth, db, onAuthStateChanged, login, logout, getMe, watch, mapWorker, mapWorkerEntry, mapAcct, mapPending, entryMinutes,
} from './fb.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { esc, icon, avatar, toast, friendlyError, fmtTime, fmtMoney, fmtMonth as fmtMonthD, fmtMins, monthKey, parseKey } from './util.js';

/** 'YYYY-MM' → 'December 2026'. */
const fmtMonth = (k) => fmtMonthD(parseKey(`${k}-01`));

window.__appStarted = true;
const app = document.getElementById('app');
const BUILD = (new URL(import.meta.url).searchParams.get('v') || 'dev').slice(0, 10);
let me = null;
let subs = [];
let tab = 'att';
let month = monthKey(new Date());
const S = { workers: [], entries: [], paid: [], due: [], rates: {}, loaded: { w: false, e: false, p: false, d: false } };

// ------------------------------------------------------------------ login
function renderLogin(error = '') {
  subs.forEach((u) => u()); subs = [];
  app.innerHTML = `
  <div class="login-wrap">
    <form class="login-card" id="lf">
      <img class="logo" src="img/logo.png" alt="LLCT">
      <h1>Supplier Portal</h1>
      <p class="muted">Attendance of your workers at LLCT sites, and your account with LLCT.</p>
      <label class="f"><span>Login ID</span><input name="id" autocomplete="username" required></label>
      <label class="f"><span>Password</span><input name="pw" type="password" autocomplete="current-password" required></label>
      <div class="error">${esc(error)}</div>
      <button class="btn block" type="submit">Sign in</button>
      <div class="small muted" style="text-align:center;margin-top:10px">Version ${esc(BUILD)}</div>
    </form>
  </div>`;
  const f = document.getElementById('lf');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector('button'); b.disabled = true; b.textContent = 'Signing in…';
    try { await login(f.id.value, f.pw.value); } catch (err) { renderLogin(friendlyError(err)); }
  };
}

let loginError = '';
onAuthStateChanged(auth, async (user) => {
  if (!user) { me = null; renderLogin(loginError); loginError = ''; return; }
  try {
    const m = await getMe(user.uid);
    if (!m || !m.active || m.role !== 'supplier' || !m.supplierCompany) {
      loginError = 'This login cannot use the Supplier Portal. Please contact LLCT.';
      await logout(); return;
    }
    me = m;
    start();
  } catch (e) { loginError = friendlyError(e); await logout().catch(() => {}); }
});

// ------------------------------------------------------------------ data
function start() {
  subs.forEach((u) => u()); subs = [];
  const co = me.supplierCompany, payee = me.supplierPayee || me.supplierCompany;
  const err = (e) => toast(friendlyError(e), true);
  subs.push(watch('extWorkers', mapWorker, (l, e) => {
    if (e) return err(e);
    S.workers = l.sort((a, b) => a.name.localeCompare(b.name)); S.loaded.w = true;
    loadRates(); draw();
  }, [['company', '==', co]]));
  subs.push(watch('workerAttendance', mapWorkerEntry, (l, e) => {
    if (e) return err(e);
    S.entries = l.sort((a, b) => b.checkIn - a.checkIn); S.loaded.e = true;
    loadRates(); draw();
  }, [['company', '==', co]]));
  subs.push(watch('acctEntries', mapAcct, (l, e) => {
    if (e) { S.loaded.p = true; return draw(); }
    S.paid = l.filter((x) => x.type === 'expense').sort((a, b) => b.date.localeCompare(a.date)); S.loaded.p = true; draw();
  }, [['party', '==', payee]]));
  subs.push(watch('acctPending', mapPending, (l, e) => {
    if (e) { S.loaded.d = true; return draw(); }
    S.due = l.filter((x) => x.type === 'pay' && x.status === 'open' && x.remaining > 0); S.loaded.d = true; draw();
  }, [['party', '==', payee]]));
  shell();
}

/** Daily rate of each of his workers (read one by one; missing = not set). */
async function loadRates() {
  const ids = new Set([...S.workers.map((w) => w.id), ...S.entries.map((e) => e.workerId)].filter(Boolean));
  const todo = [...ids].filter((id) => !(id in S.rates));
  if (!todo.length) return;
  todo.forEach((id) => { S.rates[id] = null; });
  await Promise.all(todo.map(async (id) => {
    try {
      const d = await getDoc(doc(db, 'workerRates', id));
      S.rates[id] = d.exists() ? Number(d.data().dailyRate) || 0 : 0;
    } catch { S.rates[id] = 0; }
  }));
  draw();
}

const r2 = (v) => Math.round(v * 100) / 100;
const money = (v) => fmtMoney(r2(v));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Minutes of an entry; an entry left open from an earlier day (no check-out) counts 0 until LLCT closes it. */
const mins = (e) => (e.open && e.date !== today() ? 0 : entryMinutes(e));
const outText = (e) => (e.checkOut ? fmtTime(e.outLocal || e.checkOut) : e.date === today() ? '<b style="color:#1FA463">on site</b>' : '<span style="color:#b23535">no check-out</span>');
const workerName = (id, e) => S.workers.find((w) => w.id === id)?.name || e?.workerName || 'Worker';

/** Per worker per day: minutes and sites, for a list of entries. */
function dayRows(list) {
  const m = new Map();
  for (const e of list) {
    const k = `${e.workerId}|${e.date}`;
    const x = m.get(k) || { workerId: e.workerId, date: e.date, mins: 0, sites: new Set(), open: false, entries: [] };
    x.mins += mins(e); x.sites.add(e.siteName); if (e.open) x.open = true; x.entries.push(e);
    m.set(k, x);
  }
  return [...m.values()];
}

// ------------------------------------------------------------------ shell
function shell() {
  app.innerHTML = `
  <div class="portal">
    <header class="ptop">
      <img src="img/icon-192.png" alt="LLCT" class="pmark">
      <div class="grow"><b>LLCT Supplier Portal</b><div class="small" style="color:#cfcfd1">${esc(me.supplierCompany)}</div></div>
      <div class="pme">${avatar(me.name, 30)}<div class="hide-sm"><b>${esc(me.name)}</b><div class="small" style="color:#cfcfd1">Supplier</div></div>
        <button class="btn sm ghost" id="p-out" title="Sign out">${icon('logout', 16)}</button></div>
    </header>
    <nav class="ptabs"><a data-tab="att">Attendance</a><a data-tab="acct">My account</a></nav>
    <main class="pmain" id="pmain"></main>
    <div class="small muted" style="text-align:center;padding:0 0 24px">LLCT Supplier Portal · version ${esc(BUILD)}</div>
  </div>`;
  document.getElementById('p-out').onclick = () => logout();
  app.querySelectorAll('[data-tab]').forEach((a) => { a.onclick = () => { tab = a.dataset.tab; draw(); }; });
  draw();
}

function draw() {
  const main = document.getElementById('pmain');
  if (!main) return;
  app.querySelectorAll('[data-tab]').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  if (!S.loaded.w || !S.loaded.e) { main.innerHTML = '<div class="muted" style="padding:30px;text-align:center">Loading…</div>'; return; }
  if (tab === 'att') drawAttendance(main); else drawAccount(main);
}

const tile = (label, value, sub = '', color = '#2E6BE6') => `
  <div class="card" style="padding:14px 16px;border-top:4px solid ${color}">
    <div class="small muted" style="font-weight:700;text-transform:uppercase;letter-spacing:.05em">${esc(label)}</div>
    <div style="font-size:24px;font-weight:800;margin-top:4px;color:${color}">${value}</div>
    ${sub ? `<div class="small muted">${sub}</div>` : ''}
  </div>`;

// ------------------------------------------------------------------ attendance
function drawAttendance(main) {
  const list = S.entries.filter((e) => e.month === month || (!e.month && monthKey(parseKey(e.date)) === month));
  const days = dayRows(list).sort((a, b) => b.date.localeCompare(a.date) || workerName(a.workerId).localeCompare(workerName(b.workerId)));
  const per = new Map();
  for (const d of days) {
    const x = per.get(d.workerId) || { id: d.workerId, days: 0, mins: 0 };
    x.days++; x.mins += d.mins; per.set(d.workerId, x);
  }
  const rows = [...per.values()].sort((a, b) => workerName(a.id).localeCompare(workerName(b.id)));
  const tMins = rows.reduce((a, x) => a + x.mins, 0);
  const onSite = S.entries.filter((e) => e.open && e.date === today());
  const shift = (n) => { const d = parseKey(`${month}-01`); month = monthKey(new Date(d.getFullYear(), d.getMonth() + n, 1)); draw(); };
  main.innerHTML = `
    <div class="row" style="gap:8px;margin-bottom:14px;flex-wrap:wrap">
      <button class="btn ghost sm" id="m-prev">‹</button><b style="font-size:17px;min-width:150px;text-align:center">${esc(fmtMonth(month))}</b>
      <button class="btn ghost sm" id="m-next" ${month >= monthKey(new Date()) ? 'disabled' : ''}>›</button>
      <span class="grow"></span>
      <button class="btn sm" id="m-pdf">${icon('download', 15)} PDF</button>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px">
      ${tile('On site now', String(onSite.length), onSite.length ? esc([...new Set(onSite.map((e) => e.siteName))].join(', ')) : 'nobody', '#1FA463')}
      ${tile('Workers this month', String(rows.length), `${S.workers.filter((w) => w.active).length} on your list`, '#7B4FC9')}
      ${tile('Worker-days', String(days.length), '', '#2E6BE6')}
      ${tile('Hours', fmtMins(tMins), '', '#F08C1A')}
    </div>
    <div class="card" style="margin-bottom:14px"><h3 style="margin:0 0 8px">By worker</h3><div class="table-wrap"><table class="t">
      <tr><th>Worker</th><th>Trade</th><th class="num">Days</th><th class="num">Hours</th></tr>
      ${rows.length ? rows.map((x) => { const w = S.workers.find((v) => v.id === x.id); return `<tr><td><b>${esc(workerName(x.id))}</b></td><td>${esc(w?.trade || '')}</td>
        <td class="num">${x.days}</td><td class="num">${fmtMins(x.mins)}</td></tr>`; }).join('')
        : '<tr><td colspan="4" class="muted" style="text-align:center;padding:18px">No attendance this month</td></tr>'}
      ${rows.length ? `<tr style="font-weight:800"><td>TOTAL</td><td></td><td class="num">${days.length}</td><td class="num">${fmtMins(tMins)}</td></tr>` : ''}
    </table></div></div>
    <div class="card"><h3 style="margin:0 0 8px">Day by day</h3><div class="table-wrap"><table class="t">
      <tr><th>Date</th><th>Worker</th><th>Site</th><th>In – out</th><th class="num">Hours</th></tr>
      ${days.map((d) => `<tr><td class="nowrap">${esc(fmtDayShort(d.date))}</td><td>${esc(workerName(d.workerId))}</td><td>${esc([...d.sites].filter(Boolean).join(', '))}</td>
        <td class="nowrap">${d.entries.slice().sort((a, b) => a.checkIn - b.checkIn).map((e) => `${fmtTime(e.inLocal || e.checkIn)} – ${outText(e)}`).join('<br>')}</td>
        <td class="num">${fmtMins(d.mins)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted" style="text-align:center;padding:18px">—</td></tr>'}
    </table></div></div>`;
  main.querySelector('#m-prev').onclick = () => shift(-1);
  main.querySelector('#m-next').onclick = () => shift(1);
  main.querySelector('#m-pdf').onclick = () => attendancePdf(rows, days, tMins);
}

function fmtDayShort(k) {
  const d = parseKey(k);
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

// ------------------------------------------------------------------ account
function drawAccount(main) {
  const rated = (id) => S.rates[id] || 0;
  const days = dayRows(S.entries);
  const months = new Map();
  const m = (k) => { if (!months.has(k)) months.set(k, { days: 0, amount: 0, paid: 0, unrated: 0 }); return months.get(k); };
  for (const d of days) { const x = m(d.date.slice(0, 7)); x.days++; x.amount += rated(d.workerId); if (!rated(d.workerId)) x.unrated++; }
  for (const p of S.paid) m(p.date.slice(0, 7)).paid += p.amount;
  const keys = [...months.keys()].sort();
  let bal = 0;
  const lines = keys.map((k) => { const x = months.get(k); bal += x.amount - x.paid; return { k, ...x, bal }; }).reverse();
  const tAmt = lines.reduce((a, x) => a + x.amount, 0), tPaid = lines.reduce((a, x) => a + x.paid, 0);
  const tDue = S.due.reduce((a, x) => a + x.remaining, 0);
  const unrated = [...new Set(days.filter((d) => !rated(d.workerId)).map((d) => d.workerId))];
  main.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:14px">
      ${tile('Work done', money(tAmt), 'worker-days × daily rate', '#2E6BE6')}
      ${tile('Paid to you', money(tPaid), `${S.paid.length} payment${S.paid.length === 1 ? '' : 's'}`, '#1FA463')}
      ${tile('Balance', money(tAmt - tPaid), tAmt - tPaid >= 0 ? 'still to be paid to you' : 'paid in advance', tAmt - tPaid >= 0 ? '#D6457F' : '#1FA463')}
      ${S.due.length ? tile('Payments scheduled', money(tDue), S.due.map((x) => x.dueDate ? `due ${esc(x.dueDate)}` : 'no date').join(' · '), '#F08C1A') : ''}
    </div>
    ${unrated.length ? `<div class="card" style="background:#fff7e6;margin-bottom:14px">Daily rate not set yet for ${unrated.map((id) => `<b>${esc(workerName(id))}</b>`).join(', ')} — their days are not in the amounts. LLCT will update it.</div>` : ''}
    <div class="row" style="margin-bottom:8px"><h3 style="margin:0" class="grow">Running account by month</h3><button class="btn sm" id="a-pdf">${icon('download', 15)} PDF</button></div>
    <div class="card" style="margin-bottom:14px"><div class="table-wrap"><table class="t">
      <tr><th>Month</th><th class="num">Worker-days</th><th class="num">Work done</th><th class="num">Paid</th><th class="num">Balance</th></tr>
      ${lines.map((x) => `<tr><td class="nowrap"><b>${esc(fmtMonth(x.k))}</b></td><td class="num">${x.days}${x.unrated ? ` <span class="small muted">(${x.unrated} no rate)</span>` : ''}</td>
        <td class="num">${money(x.amount)}</td><td class="num">${money(x.paid)}</td><td class="num"><b>${money(x.bal)}</b></td></tr>`).join('')
        || '<tr><td colspan="5" class="muted" style="text-align:center;padding:18px">Nothing yet</td></tr>'}
    </table></div></div>
    <div class="card" style="margin-bottom:14px"><h3 style="margin:0 0 8px">Payments received</h3><div class="table-wrap"><table class="t">
      <tr><th>Date</th><th>Method</th><th>Reference</th><th>Note</th><th class="num">Amount</th></tr>
      ${S.paid.map((p) => `<tr><td class="nowrap">${esc(fmtDayShort(p.date))} ${esc(p.date.slice(0, 4))}</td><td>${esc(p.method)}</td><td>${esc(p.reference)}</td><td>${esc(p.note)}</td><td class="num">${money(p.amount)}</td></tr>`).join('')
        || '<tr><td colspan="5" class="muted" style="text-align:center;padding:18px">No payments recorded yet</td></tr>'}
    </table></div></div>
    ${S.due.length ? `<div class="card"><h3 style="margin:0 0 8px">Payments scheduled</h3><div class="table-wrap"><table class="t">
      <tr><th>Due date</th><th>For</th><th class="num">Amount</th></tr>
      ${S.due.map((x) => `<tr><td>${esc(x.dueDate || '—')}</td><td>${esc(x.note || x.category)}</td><td class="num">${money(x.remaining)}</td></tr>`).join('')}
    </table></div></div>` : ''}`;
  main.querySelector('#a-pdf').onclick = () => accountPdf(lines, tAmt, tPaid);
}

// ------------------------------------------------------------------ PDFs
function pdfDoc(title) {
  const { jsPDF } = window.jspdf;
  const d = new jsPDF({ unit: 'pt', format: 'a4' });
  d.setFontSize(15); d.text('Leaders Line Trading LLC', 40, 46);
  d.setFontSize(11); d.text(`${title} — ${me.supplierCompany}`, 40, 66);
  d.setFontSize(9); d.text(`Printed ${new Date().toLocaleString('en-GB')}`, 40, 80);
  return d;
}
function attendancePdf(rows, days, tMins) {
  try {
    const d = pdfDoc(`Workers' attendance ${fmtMonth(month)}`);
    d.autoTable({ startY: 94, head: [['Worker', 'Days', 'Hours']], body: [...rows.map((x) => [workerName(x.id), x.days, fmtMins(x.mins)]), ['TOTAL', days.length, fmtMins(tMins)]], styles: { fontSize: 9 } });
    d.autoTable({ startY: d.lastAutoTable.finalY + 16, head: [['Date', 'Worker', 'Site', 'In – out', 'Hours']],
      body: days.map((x) => [x.date, workerName(x.workerId), [...x.sites].join(', '),
        x.entries.map((e) => `${fmtTime(e.inLocal || e.checkIn)} – ${e.checkOut ? fmtTime(e.outLocal || e.checkOut) : e.date === today() ? 'on site' : 'no check-out'}`).join('\n'), fmtMins(x.mins)]), styles: { fontSize: 8 } });
    d.save(`Attendance ${me.supplierCompany} ${month}.pdf`);
  } catch (e) { toast(`Could not make the PDF: ${e.message || e}`, true); }
}
function accountPdf(lines, tAmt, tPaid) {
  try {
    const d = pdfDoc('Account statement');
    d.autoTable({ startY: 94, head: [['Month', 'Worker-days', 'Work done', 'Paid', 'Balance']],
      body: [...lines.slice().reverse().map((x) => [fmtMonth(x.k), x.days, money(x.amount), money(x.paid), money(x.bal)]), ['TOTAL', '', money(tAmt), money(tPaid), money(tAmt - tPaid)]], styles: { fontSize: 9 } });
    if (S.paid.length) d.autoTable({ startY: d.lastAutoTable.finalY + 16, head: [['Payment date', 'Method', 'Reference', 'Amount']], body: S.paid.map((p) => [p.date, p.method, p.reference, money(p.amount)]), styles: { fontSize: 9 } });
    d.save(`Account ${me.supplierCompany}.pdf`);
  } catch (e) { toast(`Could not make the PDF: ${e.message || e}`, true); }
}
