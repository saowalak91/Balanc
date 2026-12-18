'use strict';

// ================= utilities =================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const lastDayOfMonth = (y, m) => new Date(y, m + 1, 0); // m: 0-based
const thDate = (s) => new Date(s + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const thMonth = (s) => new Date(s + '-01T00:00:00').toLocaleDateString('th-TH', { month: 'short', year: '2-digit' });
const METHOD_TH = { cash: 'เงินสด', transfer: 'โอน', card: 'บัตร', other: 'อื่น ๆ' };
const ALL_TIME = { from: '1900-01-01', to: '9999-12-31' };

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth/')) { showAuth(); throw new Error(data.error || 'กรุณาเข้าสู่ระบบ'); }
  if (!res.ok) throw new Error(data.error || `เกิดข้อผิดพลาด (${res.status})`);
  return data;
}
const qs = (obj) => new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== '' && v != null)).toString();

let toastTimer;
function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 2500);
}

const charts = {};
function drawChart(id, config) {
  if (!window.Chart) return;
  charts[id]?.destroy();
  charts[id] = new Chart($(id), config);
}
if (window.Chart) Chart.defaults.font.family = "'IBM Plex Sans Thai', 'Sarabun', system-ui, sans-serif";

// ================= state =================
const state = { user: null, categories: [], txnPage: 1, lastReportQuery: null };

// ================= auth =================
let authMode = 'login';
function showAuth() {
  $('#app-view').classList.add('hidden');
  $('#auth-view').classList.remove('hidden');
}
function showApp() {
  $('#auth-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('#me-name').textContent = state.user.display_name || state.user.username;
}

$('#auth-tabs').addEventListener('click', (e) => {
  const mode = e.target.dataset.mode;
  if (!mode) return;
  authMode = mode;
  $$('#auth-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  $$('.reg-only').forEach((el) => el.classList.toggle('hidden', mode !== 'register'));
  $('#auth-submit').textContent = mode === 'login' ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก';
  $('#auth-form [name=password]').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('#auth-error').textContent = '';
});

$('#auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    state.user = await api(`/api/auth/${authMode}`, { method: 'POST', body });
    e.target.reset();
    await startApp();
  } catch (err) {
    $('#auth-error').textContent = err.message;
  }
});

$('#logout-btn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  showAuth();
});

$('#pw-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/auth/password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
    e.target.reset();
    $('#pw-error').textContent = '';
    toast('เปลี่ยนรหัสผ่านเรียบร้อย');
  } catch (err) { $('#pw-error').textContent = err.message; }
});

// ================= categories =================
async function loadCategories() {
  state.categories = await api('/api/categories');
}

function categoryOptions(type, selected, { includeAll = false } = {}) {
  let html = includeAll ? '<option value="">ทั้งหมด</option><option value="none">ไม่ระบุหมวดหมู่</option>' : '<option value="">— ไม่ระบุ —</option>';
  const groups = type ? [type] : ['income', 'expense'];
  for (const g of groups) {
    const cats = state.categories.filter((c) => c.type === g);
    if (!type) html += `<optgroup label="${g === 'income' ? 'รายรับ' : 'รายจ่าย'}">`;
    html += cats.map((c) => `<option value="${c.id}" ${String(c.id) === String(selected) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    if (!type) html += '</optgroup>';
  }
  return html;
}

function renderCategories() {
  for (const type of ['income', 'expense']) {
    const list = state.categories.filter((c) => c.type === type);
    $(`#cat-${type}`).innerHTML = list.length
      ? list.map((c) => `<div class="cat-row" data-id="${c.id}"><span class="dot" style="background:${esc(c.color)}"></span><span class="name">${esc(c.name)}</span><span class="muted">${c.count} รายการ</span></div>`).join('')
      : '<div class="empty">ยังไม่มีหมวดหมู่</div>';
  }
}

const catDialog = $('#cat-dialog');
let editingCat = null;
function openCategory(cat) {
  editingCat = cat || null;
  const f = $('#cat-form');
  f.reset();
  $('#cat-title').textContent = cat ? 'แก้ไขหมวดหมู่' : 'เพิ่มหมวดหมู่';
  f.name.value = cat?.name || '';
  f.type.value = cat?.type || 'expense';
  f.color.value = cat?.color || '#64748b';
  $('#cat-delete').classList.toggle('hidden', !cat);
  $('#cat-error').textContent = '';
  catDialog.showModal();
}
$('#cat-add').addEventListener('click', () => openCategory());
document.addEventListener('click', (e) => {
  const row = e.target.closest('.cat-row');
  if (row) openCategory(state.categories.find((c) => c.id === Number(row.dataset.id)));
});
$('#cat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    if (editingCat) await api(`/api/categories/${editingCat.id}`, { method: 'PUT', body });
    else await api('/api/categories', { method: 'POST', body });
    catDialog.close();
    await loadCategories();
    renderCategories();
    toast('บันทึกหมวดหมู่แล้ว');
  } catch (err) { $('#cat-error').textContent = err.message; }
});
$('#cat-delete').addEventListener('click', async () => {
  if (!editingCat || !confirm(`ลบหมวดหมู่ "${editingCat.name}"?\nรายการที่ใช้หมวดนี้จะกลายเป็น "ไม่ระบุหมวดหมู่"`)) return;
  try {
    await api(`/api/categories/${editingCat.id}`, { method: 'DELETE' });
    catDialog.close();
    await loadCategories();
    renderCategories();
    toast('ลบหมวดหมู่แล้ว');
  } catch (err) { $('#cat-error').textContent = err.message; }
});

// ================= transaction dialog =================
const txnDialog = $('#txn-dialog');
let editingTxn = null;
function openTxn(txn, presetType) {
  editingTxn = txn || null;
  const f = $('#txn-form');
  f.reset();
  const type = txn?.type || presetType || 'expense';
  $('#txn-title').textContent = txn ? 'แก้ไขรายการ' : type === 'income' ? 'เพิ่มรายรับ' : 'เพิ่มรายจ่าย';
  f.querySelector(`input[name=type][value=${type}]`).checked = true;
  f.amount.value = txn?.amount ?? '';
  f.txn_date.value = txn?.txn_date || today();
  f.category_id.innerHTML = categoryOptions(type, txn?.category_id);
  f.method.value = txn?.method || 'cash';
  f.description.value = txn?.description || '';
  $('#txn-delete').classList.toggle('hidden', !txn);
  $('#txn-error').textContent = '';
  txnDialog.showModal();
  f.amount.focus();
}
$$('#txn-form input[name=type]').forEach((r) =>
  r.addEventListener('change', () => {
    $('#txn-form').category_id.innerHTML = categoryOptions(r.value);
  })
);
document.addEventListener('click', (e) => {
  const q = e.target.closest('[data-quick]');
  if (q) openTxn(null, q.dataset.quick);
  if (e.target.closest('[data-close]')) e.target.closest('dialog').close();
  const row = e.target.closest('tr[data-txn]');
  if (row) openTxn(JSON.parse(row.dataset.txn));
});
$('#txn-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    if (editingTxn) await api(`/api/transactions/${editingTxn.id}`, { method: 'PUT', body });
    else await api('/api/transactions', { method: 'POST', body });
    txnDialog.close();
    toast('บันทึกรายการแล้ว');
    refreshCurrent();
  } catch (err) { $('#txn-error').textContent = err.message; }
});
$('#txn-delete').addEventListener('click', async () => {
  if (!editingTxn || !confirm('ต้องการลบรายการนี้?')) return;
  try {
    await api(`/api/transactions/${editingTxn.id}`, { method: 'DELETE' });
    txnDialog.close();
    toast('ลบรายการแล้ว');
    refreshCurrent();
  } catch (err) { $('#txn-error').textContent = err.message; }
});

function txnTable(items, { showFoot = false } = {}) {
  if (!items.length) return '<div class="empty">ไม่มีรายการ</div>';
  let inc = 0, exp = 0;
  const rows = items.map((t) => {
    if (t.type === 'income') inc += t.amount; else exp += t.amount;
    const cat = t.category_name
      ? `<span class="pill"><span class="dot" style="background:${esc(t.category_color)}"></span>${esc(t.category_name)}</span>`
      : '<span class="pill">ไม่ระบุ</span>';
    return `<tr class="clickable" data-txn="${esc(JSON.stringify(t))}">
      <td>${thDate(t.txn_date)}</td><td>${cat}</td><td>${esc(t.description) || '<span class="muted">-</span>'}</td>
      <td>${METHOD_TH[t.method] || ''}</td>
      <td class="num amt-${t.type}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</td></tr>`;
  }).join('');
  const foot = showFoot
    ? `<tfoot><tr><td colspan="4">รวมหน้านี้ (รับ ${money(inc)} / จ่าย ${money(exp)})</td><td class="num">${money(inc - exp)}</td></tr></tfoot>`
    : '';
  return `<div class="table-wrap"><table><thead><tr><th>วันที่</th><th>หมวดหมู่</th><th>รายละเอียด</th><th>ช่องทาง</th><th class="num">จำนวนเงิน</th></tr></thead><tbody>${rows}</tbody>${foot}</table></div>`;
}

function statCard(cls, label, value, sub = '') {
  return `<div class="stat ${cls}"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
}

// ================= dashboard =================
async function renderDashboard() {
  const monthInput = $('#dash-month');
  if (!monthInput.value) monthInput.value = today().slice(0, 7);
  const [y, m] = monthInput.value.split('-').map(Number);
  const from = `${y}-${pad(m)}-01`;
  const to = ymd(lastDayOfMonth(y, m - 1));
  const trendFrom = ymd(new Date(y, m - 12, 1));

  const [month, trend, recent] = await Promise.all([
    api(`/api/reports/summary?${qs({ from, to })}`),
    api(`/api/reports/summary?${qs({ from: trendFrom, to })}`),
    api(`/api/transactions?${qs({ ...ALL_TIME, limit: 8 })}`),
  ]);

  const t = month.totals;
  $('#dash-stats').innerHTML =
    statCard('income', 'รายรับเดือนนี้', money(t.income), `${month.byCategory.filter((c) => c.type === 'income').length} หมวด`) +
    statCard('expense', 'รายจ่ายเดือนนี้', money(t.expense), `เฉลี่ย ${money(month.avg_daily_expense)} / วัน`) +
    statCard('net', 'คงเหลือสุทธิเดือนนี้', `<span class="${t.net >= 0 ? 't-income' : 't-expense'}">${money(t.net)}</span>`, `${t.count} รายการ`) +
    statCard('', 'ยอดเงินคงเหลือสะสม', money(month.closing_balance), `ณ ${thDate(to)}`);

  // 12-month trend: fill missing months
  const map = Object.fromEntries(trend.byMonth.map((r) => [r.period, r]));
  const labels = [], inc = [], exp = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    labels.push(thMonth(key));
    inc.push(map[key]?.income || 0);
    exp.push(map[key]?.expense || 0);
  }
  drawChart('#chart-trend', {
    type: 'bar',
    data: { labels, datasets: [
      { label: 'รายรับ', data: inc, backgroundColor: '#059669', borderRadius: 4 },
      { label: 'รายจ่าย', data: exp, backgroundColor: '#e11d48', borderRadius: 4 },
    ] },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
  });

  const expCats = month.byCategory.filter((c) => c.type === 'expense');
  drawChart('#chart-cat', {
    type: 'doughnut',
    data: {
      labels: expCats.length ? expCats.map((c) => c.name) : ['ไม่มีข้อมูล'],
      datasets: [{ data: expCats.length ? expCats.map((c) => c.total) : [1], backgroundColor: expCats.length ? expCats.map((c) => c.color) : ['#e2e8f0'] }],
    },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'right' }, tooltip: { enabled: !!expCats.length } } },
  });

  $('#dash-recent').innerHTML = txnTable(recent.items);
}
$('#dash-month').addEventListener('change', () => renderDashboard().catch((e) => toast(e.message, true)));

// ================= transactions page =================
function initTxnFilters() {
  const f = $('#txn-filters');
  if (!f.from.value) {
    const d = new Date();
    f.from.value = ymd(new Date(d.getFullYear(), d.getMonth(), 1));
    f.to.value = ymd(lastDayOfMonth(d.getFullYear(), d.getMonth()));
  }
  const sel = f.category_id.value;
  f.category_id.innerHTML = categoryOptions(null, sel, { includeAll: true });
  f.category_id.value = sel;
}
$('#txn-filters').addEventListener('submit', (e) => {
  e.preventDefault();
  state.txnPage = 1;
  renderTransactions().catch((err) => toast(err.message, true));
});

async function renderTransactions() {
  initTxnFilters();
  const params = Object.fromEntries(new FormData($('#txn-filters')));
  const data = await api(`/api/transactions?${qs({ ...params, page: state.txnPage, limit: 50 })}`);
  $('#txn-totals').innerHTML =
    statCard('income', 'รายรับรวม', money(data.income)) +
    statCard('expense', 'รายจ่ายรวม', money(data.expense)) +
    statCard('net', 'คงเหลือสุทธิ', money(data.income - data.expense)) +
    statCard('', 'จำนวนรายการ', data.total.toLocaleString('th-TH'));
  $('#txn-table').innerHTML = txnTable(data.items, { showFoot: true });
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  $('#txn-pager').innerHTML = pages > 1
    ? `<button class="btn small" data-page="${state.txnPage - 1}" ${state.txnPage <= 1 ? 'disabled' : ''}>‹ ก่อนหน้า</button>
       <span class="muted">หน้า ${state.txnPage} / ${pages}</span>
       <button class="btn small" data-page="${state.txnPage + 1}" ${state.txnPage >= pages ? 'disabled' : ''}>ถัดไป ›</button>`
    : '';
}
$('#txn-pager').addEventListener('click', (e) => {
  const p = e.target.dataset.page;
  if (!p) return;
  state.txnPage = Number(p);
  renderTransactions().catch((err) => toast(err.message, true));
});

// ================= reports =================
function presetRange(preset) {
  const d = new Date();
  const y = d.getFullYear(), m = d.getMonth();
  switch (preset) {
    case 'last-month': return [new Date(y, m - 1, 1), lastDayOfMonth(y, m - 1)];
    case 'this-quarter': { const q = Math.floor(m / 3) * 3; return [new Date(y, q, 1), lastDayOfMonth(y, q + 2)]; }
    case 'this-year': return [new Date(y, 0, 1), new Date(y, 11, 31)];
    case 'last-year': return [new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)];
    default: return [new Date(y, m, 1), lastDayOfMonth(y, m)];
  }
}
const repForm = $('#rep-filters');
repForm.preset.addEventListener('change', () => {
  if (repForm.preset.value === 'custom') return;
  const [a, b] = presetRange(repForm.preset.value);
  repForm.from.value = ymd(a);
  repForm.to.value = ymd(b);
});
[repForm.from, repForm.to].forEach((el) => el.addEventListener('change', () => (repForm.preset.value = 'custom')));
repForm.addEventListener('submit', (e) => {
  e.preventDefault();
  renderReports().catch((err) => toast(err.message, true));
});
$('#rep-csv').addEventListener('click', () => {
  const p = Object.fromEntries(new FormData(repForm));
  delete p.preset;
  window.location.href = `/api/reports/export.csv?${qs(p)}`;
});

function categoryTable(rows, total, type) {
  if (!rows.length) return '<div class="empty">ไม่มีข้อมูล</div>';
  const body = rows.map((r) => {
    const pct = total ? (r.total / total) * 100 : 0;
    return `<tr><td><span class="dot" style="background:${esc(r.color)}"></span> ${esc(r.name)}</td>
      <td class="num">${r.count}</td><td class="num">${money(r.total)}</td>
      <td style="width:30%"><div class="bar"><span style="width:${pct.toFixed(1)}%;background:${esc(r.color)}"></span></div></td>
      <td class="num">${pct.toFixed(1)}%</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table><thead><tr><th>หมวดหมู่</th><th class="num">รายการ</th><th class="num">จำนวนเงิน</th><th></th><th class="num">%</th></tr></thead>
    <tbody>${body}</tbody><tfoot><tr><td>รวม</td><td class="num">${rows.reduce((s, r) => s + r.count, 0)}</td><td class="num amt-${type}">${money(total)}</td><td></td><td class="num">100%</td></tr></tfoot></table></div>`;
}

function periodTable(rows, label, fmt) {
  if (!rows.length) return '<div class="empty">ไม่มีข้อมูล</div>';
  let ti = 0, te = 0;
  const body = rows.map((r) => {
    ti += r.income; te += r.expense;
    const net = r.income - r.expense;
    return `<tr><td>${fmt(r.period)}</td><td class="num">${r.count}</td><td class="num amt-income">${money(r.income)}</td><td class="num amt-expense">${money(r.expense)}</td><td class="num ${net >= 0 ? 't-income' : 't-expense'}">${money(net)}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table><thead><tr><th>${label}</th><th class="num">รายการ</th><th class="num">รายรับ</th><th class="num">รายจ่าย</th><th class="num">สุทธิ</th></tr></thead>
    <tbody>${body}</tbody><tfoot><tr><td>รวม</td><td class="num">${rows.reduce((s, r) => s + r.count, 0)}</td><td class="num">${money(ti)}</td><td class="num">${money(te)}</td><td class="num">${money(ti - te)}</td></tr></tfoot></table></div>`;
}

async function renderReports() {
  if (!repForm.from.value) repForm.preset.dispatchEvent(new Event('change'));
  const p = Object.fromEntries(new FormData(repForm));
  delete p.preset;
  const r = await api(`/api/reports/summary?${qs(p)}`);
  const t = r.totals;
  const incCats = r.byCategory.filter((c) => c.type === 'income');
  const expCats = r.byCategory.filter((c) => c.type === 'expense');
  const useMonthly = r.range.days > 62;

  $('#rep-body').innerHTML = `
    <div class="report-title"><h2>รายงานสรุปรายรับ-รายจ่าย</h2><p>ช่วงวันที่ ${thDate(r.range.from)} – ${thDate(r.range.to)} · ${esc(state.user.display_name || state.user.username)}</p></div>
    <p class="muted no-print">ช่วงวันที่ ${thDate(r.range.from)} – ${thDate(r.range.to)} (${r.range.days} วัน)</p>
    <div class="stats">
      ${statCard('', 'ยอดยกมา', money(r.opening_balance), `ก่อน ${thDate(r.range.from)}`)}
      ${statCard('income', 'รายรับรวม', money(t.income), `${incCats.reduce((s, c) => s + c.count, 0)} รายการ`)}
      ${statCard('expense', 'รายจ่ายรวม', money(t.expense), `เฉลี่ย ${money(r.avg_daily_expense)} / วัน`)}
      ${statCard('net', 'คงเหลือสุทธิช่วงนี้', `<span class="${t.net >= 0 ? 't-income' : 't-expense'}">${money(t.net)}</span>`, t.income ? `อัตราการออม ${((t.net / t.income) * 100).toFixed(1)}%` : '')}
      ${statCard('', 'ยอดคงเหลือยกไป', money(r.closing_balance), `ณ ${thDate(r.range.to)}`)}
    </div>
    <div class="card"><h3>แนวโน้ม${useMonthly ? 'รายเดือน' : 'รายวัน'}</h3><div class="chart-box"><canvas id="chart-rep-trend"></canvas></div></div>
    <div class="grid-2">
      <div class="card"><h3 class="t-income">รายรับตามหมวดหมู่</h3>${categoryTable(incCats, t.income, 'income')}</div>
      <div class="card"><h3 class="t-expense">รายจ่ายตามหมวดหมู่</h3>${categoryTable(expCats, t.expense, 'expense')}</div>
    </div>
    <div class="grid-2">
      <div class="card"><h3>สัดส่วนรายจ่าย</h3><div class="chart-box"><canvas id="chart-rep-cat"></canvas></div></div>
      <div class="card"><h3>สรุปตามช่องทางการชำระ</h3>${periodTable(r.byMethod.map((x) => ({ ...x, period: x.method })), 'ช่องทาง', (m) => METHOD_TH[m] || m)}</div>
    </div>
    <div class="card"><h3>สรุปรายเดือน</h3>${periodTable(r.byMonth, 'เดือน', thMonth)}</div>
    ${!useMonthly ? `<div class="card"><h3>สรุปรายวัน</h3>${periodTable(r.byDay, 'วันที่', thDate)}</div>` : ''}
    <div class="card"><h3>รายจ่ายสูงสุด 10 อันดับ</h3>${txnTable(r.topExpenses)}</div>`;

  const series = useMonthly ? r.byMonth : r.byDay;
  drawChart('#chart-rep-trend', {
    type: useMonthly ? 'bar' : 'line',
    data: {
      labels: series.map((x) => (useMonthly ? thMonth(x.period) : thDate(x.period))),
      datasets: [
        { label: 'รายรับ', data: series.map((x) => x.income), backgroundColor: '#059669', borderColor: '#059669', tension: .3 },
        { label: 'รายจ่าย', data: series.map((x) => x.expense), backgroundColor: '#e11d48', borderColor: '#e11d48', tension: .3 },
      ],
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
  });
  drawChart('#chart-rep-cat', {
    type: 'pie',
    data: {
      labels: expCats.length ? expCats.map((c) => c.name) : ['ไม่มีข้อมูล'],
      datasets: [{ data: expCats.length ? expCats.map((c) => c.total) : [1], backgroundColor: expCats.length ? expCats.map((c) => c.color) : ['#e2e8f0'] }],
    },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'right' }, tooltip: { enabled: !!expCats.length } } },
  });
}

// ================= router =================
const routes = {
  dashboard: renderDashboard,
  transactions: renderTransactions,
  reports: renderReports,
  categories: async () => { await loadCategories(); renderCategories(); },
  account: async () => {},
};
function currentRoute() {
  const r = location.hash.replace(/^#\/?/, '');
  return routes[r] ? r : 'dashboard';
}
async function refreshCurrent() {
  const r = currentRoute();
  $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === r));
  $$('.sidebar nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === r));
  try { await routes[r](); } catch (err) { toast(err.message, true); }
}
window.addEventListener('hashchange', () => state.user && refreshCurrent());

async function startApp() {
  await loadCategories();
  showApp();
  await refreshCurrent();
}

(async function boot() {
  try {
    state.user = await api('/api/auth/me');
    await startApp();
  } catch {
    const cfg = await api('/api/auth/config').catch(() => ({ allowRegister: true }));
    if (!cfg.allowRegister) $('#auth-tabs').classList.add('hidden');
    showAuth();
  }
})();
