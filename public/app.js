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

// ---- category icons: picked by the user, or guessed from the category name ----
// order matters: the first matching rule wins (e.g. "น้ำมันรถ" must hit ⛽ before 🚗)
const ICON_RULES = [
  [/น้ำมัน|fuel|gas/i, '⛽'],
  [/กาแฟ|coffee|คาเฟ่/i, '☕'],
  [/อาหาร|ข้าว|food|กับข้าว|ร้านอาหาร/i, '🍜'],
  [/ชานม|เครื่องดื่ม|น้ำหวาน|drink/i, '🧋'],
  [/7-?11|เซเว่น|สะดวกซื้อ|มินิมาร์ท/i, '🏪'],
  [/เช่า|ที่พัก|คอนโด|หอพัก|rent/i, '🏠'],
  [/ของใช้|ของใช้บ้าน|household/i, '🧺'],
  [/พ่อ|แม่|ครอบครัว|family/i, '👪'],
  [/กระปุก|ออม|saving/i, '🐷'],
  [/เที่ยว|travel|ทริป/i, '✈️'],
  [/เสื้อผ้า|แฟชั่น|รองเท้า|clothes/i, '👕'],
  [/ทำบุญ|บริจาค|วัด|donat/i, '🙏'],
  [/หมอ|สุขภาพ|ยา|โรงพยาบาล|คลินิก|health/i, '🩺'],
  [/หวย|ลอตเตอรี่|lotto/i, '🎟️'],
  [/เครื่องสำอาง|cosmetic|makeup/i, '💄'],
  [/ความงาม|เสริมสวย|ทำผม|ทำเล็บ|สปา|beauty/i, '💅'],
  [/ผ่อนรถ|รถ|car/i, '🚗'],
  [/ประกัน|insurance/i, '🛡️'],
  [/ช้อปออนไลน์|ออนไลน์|shopee|lazada/i, '📦', 'expense'],
  [/ช้อป|shopping/i, '🛍️'],
  [/ผ่อน|บัตรเครดิต|หนี้|installment|debt/i, '💳'],
  [/การศึกษา|เรียน|หนังสือ|คอร์ส|education/i, '📚'],
  [/น้ำไฟ|ค่าไฟ|ค่าน้ำ|สาธารณูปโภค|utilit/i, '💡'],
  [/โทรศัพท์|มือถือ|อินเทอร์เน็ต|เน็ต|phone|internet/i, '📱'],
  [/สังสรรค์|ปาร์ตี้|เลี้ยง|party/i, '🍻'],
  [/เดินทาง|แท็กซี่|รถเมล์|bts|mrt|grab|taxi|transport/i, '🚌'],
  [/\bai\b|ซอฟต์แวร์|subscription|สมาชิก|แอป/i, '🤖'],
  [/ภาษี|tax/i, '🧾'],
  [/สัตว์|แมว|หมา|pet/i, '🐾'],
  [/ลูก|เด็ก|kid/i, '🧸'],
  [/บันเทิง|หนัง|เกม|ดนตรี|movie|game/i, '🎬'],
  [/ของขวัญ|gift|อั่งเปา/i, '🎁'],
  [/กีฬา|ฟิตเนส|ยิม|gym|sport/i, '🏋️'],
  [/เงินเดือน|salary/i, '💼'],
  [/โบนัส|bonus/i, '🎉'],
  [/ล่วงเวลา|\bot\b|overtime/i, '⏰'],
  [/งานเสริม|รายได้เสริม|ฟรีแลนซ์|freelance|สอนพิเศษ/i, '💻'],
  [/ของเก่า|รีไซเคิล/i, '♻️'],
  [/ขาย|sale/i, '🛒'],
  [/ดอกเบี้ย|ปันผล|interest|dividend/i, '🏦'],
  [/ลงทุน|หุ้น|กองทุน|invest|crypto/i, '📈'],
  [/คืนเงิน|refund|cashback/i, '↩️'],
];
const ICON_CHOICES = ['🍜', '🍔', '🍱', '☕', '🧋', '🍻', '🏪', '🛒', '🛍️', '📦', '👕', '💄', '💅', '🏠', '🧺', '💡', '📱',
  '⛽', '🚗', '🚌', '✈️', '🩺', '💊', '🛡️', '📚', '🎬', '🎟️', '🎁', '🙏', '👪', '🧸', '🐾', '🏋️', '🤖', '🧾',
  '💳', '🐷', '💼', '🎉', '⏰', '💻', '♻️', '🏦', '📈', '↩️', '💰', '💸', '⭐'];

function guessIcon(name, type) {
  for (const [re, icon, scope] of ICON_RULES) {
    if (scope && scope !== type) continue; // rule limited to income or expense
    if (re.test(name || '')) return icon;
  }
  return type === 'income' ? '💰' : '💸';
}
const catIcon = (c) => (c && c.icon) || guessIcon(c?.name, c?.type);
// small round badge: the emoji on a soft tint of the category colour
const iconBadge = (icon, color, size = '') =>
  `<span class="cat-icon ${size}" style="--c:${esc(color || '#94a3b8')}" aria-hidden="true">${esc(icon)}</span>`;

function categoryOptions(type, selected, { includeAll = false } = {}) {
  let html = includeAll ? '<option value="">ทั้งหมด</option><option value="none">ไม่ระบุหมวดหมู่</option>' : '<option value="">— ไม่ระบุ —</option>';
  const groups = type ? [type] : ['income', 'expense'];
  for (const g of groups) {
    const cats = state.categories.filter((c) => c.type === g);
    if (!type) html += `<optgroup label="${g === 'income' ? 'รายรับ' : 'รายจ่าย'}">`;
    html += cats.map((c) => `<option value="${c.id}" ${String(c.id) === String(selected) ? 'selected' : ''}>${esc(catIcon(c))} ${esc(c.name)}</option>`).join('');
    if (!type) html += '</optgroup>';
  }
  return html;
}

function renderCategories() {
  for (const type of ['income', 'expense']) {
    const list = state.categories.filter((c) => c.type === type);
    $(`#cat-${type}`).innerHTML = list.length
      ? list.map((c) => `<div class="cat-row" data-id="${c.id}">${iconBadge(catIcon(c), c.color)}<span class="name">${esc(c.name)}</span><span class="muted">${c.count} รายการ</span></div>`).join('')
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
  f.icon.value = cat?.icon || '';
  renderIconPicker();
  $('#cat-delete').classList.toggle('hidden', !cat);
  $('#cat-error').textContent = '';
  catDialog.showModal();
}
// icon picker in the category dialog; the first button means "automatic" and previews the guess
function renderIconPicker() {
  const f = $('#cat-form');
  const auto = guessIcon(f.name.value, f.type.value);
  const chosen = f.icon.value;
  $('#cat-icons').innerHTML =
    `<button type="button" class="icon-btn auto" data-icon="" aria-pressed="${!chosen}" title="เลือกให้อัตโนมัติจากชื่อ">${esc(auto)}<small>อัตโนมัติ</small></button>` +
    ICON_CHOICES.map((i) => `<button type="button" class="icon-btn" data-icon="${esc(i)}" aria-pressed="${i === chosen}" aria-label="ไอคอน ${esc(i)}">${esc(i)}</button>`).join('');
}
$('#cat-icons').addEventListener('click', (e) => {
  const b = e.target.closest('[data-icon]');
  if (!b) return;
  $('#cat-form').icon.value = b.dataset.icon;
  renderIconPicker();
});
['input', 'change'].forEach((ev) => $('#cat-form').addEventListener(ev, (e) => {
  if (e.target.name === 'name' || e.target.name === 'type') {
    const autoBtn = $('#cat-icons .auto');
    if (autoBtn) autoBtn.firstChild.textContent = guessIcon($('#cat-form').name.value, $('#cat-form').type.value);
  }
}));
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
  renderCatChips(type, txn?.category_id);
  f.method.value = txn?.method || defaultMethod(type);
  f.description.value = txn?.description || '';
  $('#txn-delete').classList.toggle('hidden', !txn);
  $('#txn-error').textContent = '';
  txnDialog.showModal();
  f.amount.focus();
}
// expenses are usually paid by transfer; income keeps cash as before
const defaultMethod = (type) => (type === 'expense' ? 'transfer' : 'cash');

// category picker: tap-friendly chips, most-used first
function renderCatChips(type, selected) {
  const f = $('#txn-form');
  const cats = state.categories
    .filter((c) => c.type === type)
    .sort((a, b) => (b.count || 0) - (a.count || 0) || a.name.localeCompare(b.name, 'th'));
  f.category_id.value = selected ? String(selected) : '';
  $('#txn-cats').innerHTML = cats.length
    ? cats.map((c) => `<button type="button" class="chip" data-cat="${c.id}" aria-pressed="${String(c.id) === String(selected)}">
        ${iconBadge(catIcon(c), c.color, 'sm')}${esc(c.name)}</button>`).join('')
    : '<span class="muted">ยังไม่มีหมวดหมู่ เพิ่มได้ที่เมนูหมวดหมู่</span>';
}
$('#txn-cats').addEventListener('click', (e) => {
  const chip = e.target.closest('[data-cat]');
  if (!chip) return;
  const turnOn = chip.getAttribute('aria-pressed') !== 'true'; // tapping the selected chip clears it
  $$('#txn-cats .chip').forEach((x) => x.setAttribute('aria-pressed', 'false'));
  chip.setAttribute('aria-pressed', String(turnOn));
  $('#txn-form').category_id.value = turnOn ? chip.dataset.cat : '';
});
$$('#txn-form input[name=type]').forEach((r) =>
  r.addEventListener('change', () => {
    renderCatChips(r.value);
    if (!editingTxn) $('#txn-form').method.value = defaultMethod(r.value);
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
      ? `<span class="pill">${iconBadge(t.category_icon || guessIcon(t.category_name, t.type), t.category_color, 'xs')}${esc(t.category_name)}</span>`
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
      labels: expCats.length ? expCats.map((c) => `${c.category_id ? c.icon || guessIcon(c.name, c.type) : '❔'} ${c.name}`) : ['ไม่มีข้อมูล'],
      datasets: [{ data: expCats.length ? expCats.map((c) => c.total) : [1], backgroundColor: expCats.length ? expCats.map((c) => c.color) : ['#e2e8f0'] }],
    },
    options: { maintainAspectRatio: false, plugins: { legend: { position: expCats.length > 8 ? 'bottom' : 'right' }, tooltip: { enabled: !!expCats.length } } },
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
    const icon = r.category_id ? r.icon || guessIcon(r.name, r.type) : '❔';
    return `<tr><td><span class="cat-cell">${iconBadge(icon, r.color, 'sm')}${esc(r.name)}</span></td>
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
    type: 'bar',
    data: {
      labels: series.map((x) => (useMonthly ? thMonth(x.period) : thDate(x.period))),
      datasets: [
        { label: 'รายรับ', data: series.map((x) => x.income), backgroundColor: '#059669', borderRadius: 4 },
        { label: 'รายจ่าย', data: series.map((x) => x.expense), backgroundColor: '#e11d48', borderRadius: 4 },
      ],
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
  });
  drawChart('#chart-rep-cat', {
    type: 'pie',
    data: {
      labels: expCats.length ? expCats.map((c) => `${c.category_id ? c.icon || guessIcon(c.name, c.type) : '❔'} ${c.name}`) : ['ไม่มีข้อมูล'],
      datasets: [{ data: expCats.length ? expCats.map((c) => c.total) : [1], backgroundColor: expCats.length ? expCats.map((c) => c.color) : ['#e2e8f0'] }],
    },
    options: { maintainAspectRatio: false, plugins: { legend: { position: expCats.length > 8 ? 'bottom' : 'right' }, tooltip: { enabled: !!expCats.length } } },
  });
}

// ================= import =================
const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
let pendingImport = null;

function loadSheetJS() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SHEETJS_URL;
    s.onload = resolve;
    s.onerror = () => reject(new Error('โหลดตัวอ่านไฟล์ Excel ไม่สำเร็จ ลองใหม่อีกครั้ง'));
    document.head.appendChild(s);
  });
}

async function readWorkbook(file) {
  await loadSheetJS();
  if (/\.csv$/i.test(file.name)) {
    const text = (await file.text()).replace(/^﻿/, '');
    return XLSX.read(text, { type: 'string', raw: true });
  }
  return XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
}

const sheetRows = (wb, name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '', raw: true });
const cellText = (v) => String(v ?? '').trim();

function toYmd(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return ymd(v);
  const s = cellText(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // d/m/yyyy, Buddhist year allowed
  if (m) {
    const y = Number(m[3]) > 2400 ? Number(m[3]) - 543 : Number(m[3]);
    return `${y}-${pad(m[2])}-${pad(m[1])}`;
  }
  return null;
}
const toAmount = (v) => (typeof v === 'number' ? v : Number(cellText(v).replace(/[,\s฿]/g, '')));

const TYPE_WORDS = { 'รายจ่าย': 'expense', 'รายรับ': 'income', expense: 'expense', income: 'income' };
function methodFromWallet(w) {
  const s = cellText(w);
  if (!s || /เงินสด|cash/i.test(s)) return 'cash';
  if (/บัตร|เครดิต|card|credit/i.test(s)) return 'card';
  return 'transfer';
}

// Each row gets a stable key so re-importing the same file skips what is already there.
// Identical rows inside one file stay distinct through the occurrence counter.
function makeKeyer(prefix) {
  const seen = {};
  return (parts) => {
    const base = `${prefix}|${parts.join('|')}`;
    seen[base] = (seen[base] || 0) + 1;
    return `${base}|${seen[base]}`;
  };
}

function parseMoneypod(wb) {
  const key = makeKeyer('moneypod');
  const items = [], skipped = {};
  for (const r of sheetRows(wb, 'รายการธุรกรรม')) {
    const typeWord = cellText(r['ประเภทรายการ']);
    const type = TYPE_WORDS[typeWord];
    const date = toYmd(r['วันที่ทำรายการ']);
    const amount = Math.abs(toAmount(r['จำนวนเงิน']));
    if (!type) { const why = `${typeWord || 'ไม่ระบุประเภท'} (ยังไม่รองรับ)`; skipped[why] = (skipped[why] || 0) + 1; continue; }
    if (!date || !(amount > 0)) { skipped['วันที่หรือจำนวนเงินไม่ครบ'] = (skipped['วันที่หรือจำนวนเงินไม่ครบ'] || 0) + 1; continue; }
    const name = cellText(r['ชื่อรายการ']);
    const memo = cellText(r['บันทึกช่วยจำ']);
    const cat = cellText(r['หมวดหมู่']);
    items.push({
      type, amount, txn_date: date,
      description: [name, memo && memo !== '-' ? memo : ''].filter(Boolean).join(' — '),
      method: methodFromWallet(r['กระเป๋า']),
      category_name: cat === '-' ? '' : cat,
      import_key: key([cellText(r['วันที่ทำรายการ']), type, amount, name]),
    });
  }
  return { source: 'Moneypod', items, skipped };
}

function parseBalancCsv(wb) {
  const key = makeKeyer('balanc');
  const methodCode = Object.fromEntries(Object.entries(METHOD_TH).map(([k, v]) => [v, k]));
  const unprotect = (s) => cellText(s).replace(/^'([=+\-@])/, '$1');
  const items = [], skipped = {};
  for (const r of sheetRows(wb, wb.SheetNames[0])) {
    const date = toYmd(r['วันที่']);
    if (!date) continue; // total rows at the end have no date
    const inc = toAmount(r['รายรับ']), exp = toAmount(r['รายจ่าย']);
    const type = inc > 0 ? 'income' : exp > 0 ? 'expense' : TYPE_WORDS[cellText(r['ประเภท'])];
    const amount = type === 'income' ? inc : exp;
    if (!type || !(amount > 0)) { skipped['จำนวนเงินไม่ครบ'] = (skipped['จำนวนเงินไม่ครบ'] || 0) + 1; continue; }
    const cat = unprotect(r['หมวดหมู่']);
    const description = unprotect(r['รายละเอียด']);
    items.push({
      type, amount, txn_date: date, description,
      method: methodCode[cellText(r['ช่องทาง'])] || 'cash',
      category_name: cat === 'ไม่ระบุ' ? '' : cat,
      import_key: key([date, type, amount, description]),
    });
  }
  return { source: 'Balanc CSV', items, skipped };
}

function parseImport(wb) {
  if (wb.SheetNames.includes('รายการธุรกรรม')) return parseMoneypod(wb);
  const first = sheetRows(wb, wb.SheetNames[0])[0] || {};
  if ('วันที่' in first && 'รายรับ' in first && 'รายจ่าย' in first) return parseBalancCsv(wb);
  throw new Error('ไม่รู้จักรูปแบบไฟล์นี้ รองรับไฟล์สำรองข้อมูลจาก Moneypod (.xlsx) และ CSV ที่ส่งออกจาก Balanc');
}

function renderImportPreview(p) {
  const { items } = p;
  const dates = items.map((i) => i.txn_date).sort();
  const inc = items.filter((i) => i.type === 'income').reduce((s, i) => s + i.amount, 0);
  const exp = items.filter((i) => i.type === 'expense').reduce((s, i) => s + i.amount, 0);
  const known = new Set(state.categories.map((c) => `${c.type}|${c.name.toLowerCase()}`));
  const cats = {};
  for (const i of items) {
    const name = i.category_name || 'ไม่ระบุหมวดหมู่';
    const k = `${i.type}|${name}`;
    cats[k] = cats[k] || { name, type: i.type, count: 0, total: 0, isNew: !!i.category_name && !known.has(`${i.type}|${i.category_name.toLowerCase()}`) };
    cats[k].count++; cats[k].total += i.amount;
  }
  const catRows = Object.values(cats).sort((a, b) => b.total - a.total).map((c) => `<tr>
      <td>${esc(c.name)} ${c.isNew ? '<span class="pill">สร้างใหม่</span>' : ''}</td>
      <td>${c.type === 'income' ? 'รายรับ' : 'รายจ่าย'}</td>
      <td class="num">${c.count}</td><td class="num amt-${c.type}">${money(c.total)}</td></tr>`).join('');
  const skippedList = Object.entries(p.skipped);
  const sample = items.slice(0, 15).map((i) => `<tr><td>${thDate(i.txn_date)}</td><td>${esc(i.category_name || '-')}</td>
      <td>${esc(i.description) || '<span class="muted">-</span>'}</td><td>${METHOD_TH[i.method]}</td>
      <td class="num amt-${i.type}">${i.type === 'income' ? '+' : '−'}${money(i.amount)}</td></tr>`).join('');

  $('#import-preview').innerHTML = `
    <div class="stats">
      ${statCard('', 'ไฟล์จาก', esc(p.source), esc(p.fileName))}
      ${statCard('net', 'รายการที่จะนำเข้า', items.length.toLocaleString('th-TH'), dates.length ? `${thDate(dates[0])} – ${thDate(dates[dates.length - 1])}` : '')}
      ${statCard('income', 'รายรับรวม', money(inc))}
      ${statCard('expense', 'รายจ่ายรวม', money(exp))}
    </div>
    ${p.source === 'Balanc CSV' ? `<div class="card notice">ไฟล์ CSV ของ Balanc ใช้สำหรับกู้คืนข้อมูลเข้าบัญชีใหม่หรือบัญชีที่ยังไม่มีรายการเหล่านี้ ถ้านำเข้าบัญชีที่มีรายการเดียวกันอยู่แล้ว จะเกิดรายการซ้ำ</div>` : ''}
    ${skippedList.length ? `<div class="card notice">ข้ามรายการที่นำเข้าไม่ได้: ${skippedList.map(([k, v]) => `${esc(k)} ${v} รายการ`).join(', ')}</div>` : ''}
    <div class="grid-2">
      <div class="card"><h3>หมวดหมู่</h3><div class="table-wrap"><table>
        <thead><tr><th>หมวดหมู่</th><th>ประเภท</th><th class="num">รายการ</th><th class="num">จำนวนเงิน</th></tr></thead>
        <tbody>${catRows}</tbody></table></div></div>
      <div class="card"><h3>ยืนยันการนำเข้า</h3>
        <p>จะเพิ่ม <b>${items.length.toLocaleString('th-TH')}</b> รายการเข้าบัญชีของคุณ
          ${Object.values(cats).some((c) => c.isNew) ? 'และสร้างหมวดหมู่ที่ยังไม่มีให้อัตโนมัติ' : ''}</p>
        <p class="muted">รายการที่เคยนำเข้าจากไฟล์นี้แล้วจะถูกข้าม ไม่เกิดรายการซ้ำ</p>
        <div class="error" id="import-run-error"></div>
        <button class="btn primary" id="import-run" ${items.length ? '' : 'disabled'}>นำเข้า ${items.length.toLocaleString('th-TH')} รายการ</button>
      </div>
    </div>
    <div class="card"><h3>ตัวอย่าง ${Math.min(15, items.length)} รายการแรก</h3><div class="table-wrap"><table>
      <thead><tr><th>วันที่</th><th>หมวดหมู่</th><th>รายละเอียด</th><th>ช่องทาง</th><th class="num">จำนวนเงิน</th></tr></thead>
      <tbody>${sample}</tbody></table></div></div>`;
}

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  $('#import-error').textContent = '';
  $('#import-preview').innerHTML = '';
  pendingImport = null;
  if (!file) return;
  try {
    $('#import-preview').innerHTML = '<div class="card empty">กำลังอ่านไฟล์...</div>';
    const parsed = parseImport(await readWorkbook(file));
    if (!parsed.items.length) throw new Error('ไม่พบรายการรายรับ-รายจ่ายในไฟล์นี้');
    pendingImport = { ...parsed, fileName: file.name };
    renderImportPreview(pendingImport);
  } catch (err) {
    $('#import-preview').innerHTML = '';
    $('#import-error').textContent = err.message;
  }
});

$('#import-preview').addEventListener('click', async (e) => {
  if (e.target.id !== 'import-run' || !pendingImport) return;
  const btn = e.target;
  btn.disabled = true;
  btn.textContent = 'กำลังนำเข้า...';
  try {
    const r = await api('/api/import', { method: 'POST', body: { source: pendingImport.source, items: pendingImport.items } });
    await loadCategories();
    pendingImport = null;
    $('#import-file').value = '';
    $('#import-preview').innerHTML = `<div class="card">
      <h3 class="t-income">นำเข้าเรียบร้อย</h3>
      <p>เพิ่มใหม่ <b>${r.imported.toLocaleString('th-TH')}</b> รายการ
        ${r.skipped ? ` · ข้าม ${r.skipped.toLocaleString('th-TH')} รายการที่มีอยู่แล้ว` : ''}
        ${r.created_categories.length ? ` · สร้างหมวดหมู่ใหม่ ${r.created_categories.length} หมวด (${r.created_categories.map(esc).join(', ')})` : ''}</p>
      <div class="actions"><a class="btn primary" href="#/transactions">ดูรายการ</a><a class="btn" href="#/reports">ดูรายงาน</a></div></div>`;
    toast('นำเข้าข้อมูลเรียบร้อย');
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'ลองอีกครั้ง';
    $('#import-run-error').textContent = err.message;
  }
});

// ================= router =================
const routes = {
  dashboard: renderDashboard,
  transactions: renderTransactions,
  reports: renderReports,
  categories: async () => { await loadCategories(); renderCategories(); },
  account: async () => {},
  import: async () => {},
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
