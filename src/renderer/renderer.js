'use strict';
const $ = (id) => document.getElementById(id);
const LABELS = {
  login: 'ورود به حساب', oauth: 'دریافت توکن (OAuth)', eligible: 'استعلام امکان پرداخت اقساطی', token: 'دریافت توکن پرداخت',
  'payment-page': 'صفحه پرداخت اسنپ‌پی', return: 'بازگشت از درگاه (returnURL)', verify: 'تایید (verify)', settle: 'تسویه (settle)',
  status: 'استعلام وضعیت (status)', revert: 'برگشت (revert)', cancel: 'لغو (cancel)', update: 'بروزرسانی سبد (update)', page: 'صفحه', xhr: 'درخواست Ajax', other: 'سایر'
};
const FLOW = ['login', 'oauth', 'eligible', 'token', 'payment-page', 'return', 'verify', 'settle', 'status', 'revert', 'cancel', 'update'];

const entries = new Map();           // id -> entry
const rows = new Map();              // id -> {el, det, open, tab}
let redact = false, stepFilter = null, tab = 'log';

// ---------- پنهان‌سازی اطلاعات حساس ----------
const SECRET_HDR = /^(authorization|cookie|set-cookie|proxy-authorization)$/i;
const SECRET_KEY = /(password|client_secret|access_token|pwd)/i;
const maskH = (k, v) => {
  if (!redact || !SECRET_HDR.test(k)) return v;
  const m = /^(\w+)\s+/.exec(v); return (m ? m[1] + ' ' : '') + '••••••••';
};
function maskBody(text) {
  if (!redact || !text) return text || '';
  try { return JSON.stringify(walk(JSON.parse(text)), null, 2); } catch {}
  if (/^[^\s{<]+=/.test(text)) { const p = new URLSearchParams(text); for (const [k] of p) if (SECRET_KEY.test(k)) p.set(k, '••••••••'); return p.toString(); }
  return text;
}
function walk(o) {
  if (Array.isArray(o)) return o.map(walk);
  if (o && typeof o === 'object') { const r = {}; for (const k of Object.keys(o)) r[k] = SECRET_KEY.test(k) ? '••••••••' : walk(o[k]); return r; }
  return o;
}
function pretty(text, ctype) {
  if (!text) return '';
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch {}
  if (/urlencoded/i.test(ctype || '') || /^[^\s{<]+=[^\s]*$/.test(text)) {
    try { return [...new URLSearchParams(text)].map(([k, v]) => `${k} = ${v}`).join('\n'); } catch {}
  }
  return text;
}
const ctypeOf = (h) => { for (const k in h || {}) if (k.toLowerCase() === 'content-type') return h[k]; return ''; };

// ---------- وضعیت ----------
function isOk(e) {
  if (e.error) return false;
  if (e.status == null) return null;
  if (e.status >= 400) return false;
  if (e.source === 'api' && e.resBody) { try { const j = JSON.parse(e.resBody); if (j.successful === false) return false; } catch {} }
  return true;
}
const srcOf = (e) => (e.source === 'api' ? (e.via === 'mock' ? 'mock' : e.via === 'proxy' ? 'proxy' : 'api') : 'browser');
const srcLabel = { api: 'وب‌سرویس', proxy: 'وب‌سرویس', mock: 'شبیه‌ساز', browser: 'مرورگر' };
const pathOf = (u) => { try { const x = new URL(u); return x.pathname + x.search; } catch { return u; } };
const time = (ts) => new Date(ts).toLocaleTimeString('en-GB');

// ---------- ساخت ردیف ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function kv(obj) {
  const g = el('div', 'kv');
  for (const [k, v] of Object.entries(obj || {})) { g.append(el('b', null, k), el('span', null, maskH(k, String(v)))); }
  return g;
}
function curl(e) {
  const parts = [`curl -X ${e.method} '${e.url}'`];
  for (const [k, v] of Object.entries(e.reqHeaders || {})) parts.push(`  -H '${k}: ${maskH(k, String(v)).replace(/'/g, "'\\''")}'`);
  if (e.reqBody) parts.push(`  --data-raw '${maskBody(e.reqBody).replace(/'/g, "'\\''")}'`);
  return parts.join(' \\\n');
}

function buildDetails(r, e) {
  const d = r.det; d.textContent = '';
  d.append(el('div', 'url', `${e.method} ${e.url}`));
  if (e.note) d.append(el('div', 'sec', e.note));
  d.append(el('div', 'h', '⬆ درخواست (Request)'), el('div', 'sec', 'Headers'), kv(e.reqHeaders));
  if (e.reqBody) d.append(el('div', 'sec', 'Body'), el('pre', 'body', pretty(maskBody(e.reqBody), ctypeOf(e.reqHeaders))));
  const ok = isOk(e);
  d.append(el('div', 'h ' + (ok === false ? 'err' : ''), '⬇ پاسخ (Response)' + (e.status != null ? ` — HTTP ${e.status}` : '') + (e.ms != null ? ` — ${e.ms} ms` : '')));
  if (e.status == null && !e.error) d.append(el('div', 'sec', 'در انتظار پاسخ…'));
  if (e.error) d.append(el('div', 'err', 'خطا: ' + e.error));
  if (e.redirectTo) d.append(el('div', 'url', 'Redirect → ' + e.redirectTo));
  if (e.resHeaders) d.append(el('div', 'sec', 'Headers'), kv(e.resHeaders));
  if (e.resBody) d.append(el('div', 'sec', 'Body'), el('pre', 'body', pretty(maskBody(e.resBody), ctypeOf(e.resHeaders))));
  else if (e.source === 'browser') d.append(el('div', 'sec', 'بدنه‌ی پاسخ ثبت نشد (پاسخ متنی/JSON نبود یا هنوز کامل دریافت نشده).'));
  const b = el('button', null, 'کپی cURL'); b.onclick = () => navigator.clipboard.writeText(curl(e)); d.append(b);
}

function summarize(r, e) {
  const s = r.sum; s.textContent = '';
  const ok = isOk(e);
  const st = el('span', 'st ' + (ok === null ? 'wait' : ok ? 'ok' : 'bad'), e.error ? 'ERR' : e.status != null ? String(e.status) : '…');
  const src = srcOf(e);
  s.append(el('span', 't', time(e.ts)), el('span', 'm ' + e.method, e.method), el('span', 'src ' + src, srcLabel[src]),
    el('span', 'lbl', LABELS[e.step] || e.step), el('span', 'grow'), st);
  if (e.ms != null) s.append(el('span', 't', e.ms + 'ms'));
  s.append(el('div', 'fullurl', e.url));
  r.el.dataset.step = e.step; r.el.dataset.src = e.source;
}

function addEntry(e) {
  if (entries.has(e.id)) return updateEntry(e);
  entries.set(e.id, e);
  const wrap = el('div', 'entry'); const sum = el('div', 'sum'); const det = el('div', 'det'); det.hidden = true;
  wrap.append(sum, det);
  const r = { el: wrap, sum, det, open: false, tab: 'req' };
  rows.set(e.id, r);
  sum.onclick = () => { r.open = !r.open; det.hidden = !r.open; if (r.open) buildDetails(r, entries.get(e.id)); };
  summarize(r, e);
  const log = $('log'); const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 40;
  log.append(wrap); applyFilter(e.id); if (stick) log.scrollTop = log.scrollHeight;
  renderFlow(); updateCount(); refreshActive();
}
function updateEntry(e) {
  const old = entries.get(e.id); if (!old) return addEntry(e);
  Object.assign(old, e);
  const r = rows.get(e.id); summarize(r, old); if (r.open) buildDetails(r, old);
  applyFilter(e.id); renderFlow(); refreshActive();
}

// ---------- مراحل جریان ----------
function renderFlow() {
  const last = {}; for (const e of entries.values()) last[e.step] = e;
  const box = $('flow'); box.textContent = '';
  FLOW.forEach((k, i) => {
    const e = last[k]; const ok = e ? isOk(e) : null;
    const c = el('span', 'step' + (e ? (ok === false ? ' bad' : ' ok') : '') + (stepFilter === k ? ' sel' : ''), `${i + 1}. ${LABELS[k]}`);
    c.onclick = () => { stepFilter = stepFilter === k ? null : k; renderFlow(); applyFilterAll(); };
    box.append(c);
  });
}

// ---------- فیلتر ----------
function applyFilter(id) {
  const e = entries.get(id), r = rows.get(id); if (!e || !r) return;
  const q = $('fText').value.trim().toLowerCase();
  const srcOk = e.source === 'api' ? $('fApi').checked : $('fBrowser').checked;
  const stepOk = !stepFilter || e.step === stepFilter;
  const textOk = !q || (e.url + ' ' + (e.reqBody || '') + ' ' + (e.resBody || '')).toLowerCase().includes(q);
  r.el.hidden = !(srcOk && stepOk && textOk);
}
function applyFilterAll() { for (const id of entries.keys()) applyFilter(id); updateCount(); }
function updateCount() { const v = [...rows.values()].filter((r) => !r.el.hidden).length; $('count').textContent = `${v}/${entries.size}`; }

// ---------- اکشن‌ها ----------
$('btnUpdate').onclick = async () => { const b = $('btnUpdate'); b.disabled = true; b.textContent = '… در حال بررسی'; try { await window.api.checkUpdate(); } finally { b.disabled = false; b.textContent = '⬆ بروزرسانی'; } };
window.api.info().then((i) => { $('ver').textContent = 'نسخه‌ی برنامه: ' + i.version; });
$('btnClear').onclick = () => window.api.clearLog();
$('btnRedact').onclick = () => { redact = !redact; $('btnRedact').classList.toggle('on', redact); $('btnRedact').textContent = redact ? '🔒 پنهان‌سازی: روشن' : '🔓 پنهان‌سازی: خاموش'; for (const [id, r] of rows) { summarize(r, entries.get(id)); if (r.open) buildDetails(r, entries.get(id)); } renderProcess(); };
$('btnExport').onclick = () => {
  const out = [...entries.values()].map((e) => ({ ...e, reqHeaders: Object.fromEntries(Object.entries(e.reqHeaders || {}).map(([k, v]) => [k, maskH(k, String(v))])), reqBody: maskBody(e.reqBody), resBody: maskBody(e.resBody), resHeaders: Object.fromEntries(Object.entries(e.resHeaders || {}).map(([k, v]) => [k, maskH(k, String(v))])) }));
  window.api.exportLog(JSON.stringify(out, null, 2));
};
for (const id of ['fApi', 'fBrowser']) $(id).onchange = applyFilterAll;
$('fText').oninput = applyFilterAll;
window.api.onLogAdd(addEntry); window.api.onLogUpdate(updateEntry);
window.api.onLogClear(() => { entries.clear(); rows.clear(); $('log').textContent = ''; renderFlow(); updateCount(); });

// ---------- تب‌ها ----------
function showTab(name) {
  tab = name;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('sel', b.dataset.tab === name);
  $('viewLog').hidden = name !== 'log'; $('viewProcess').hidden = name !== 'process'; $('viewCreds').hidden = name !== 'creds';
  refreshActive();
}
function refreshActive() { if (tab === 'process') renderProcess(); else if (tab === 'creds') renderCreds(); }
for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => showTab(b.dataset.tab);

// ---------- فرایند و API ----------
const PROCESS = [
  { step: 'login', m: 'POST', url: '<shop>/login', d: 'ورود مشتری به فروشگاه با موبایل و رمز عبور (فقط فروشگاه، بدون اسنپ‌پی).' },
  { step: 'oauth', m: 'POST', ep: 'api/online/v1/oauth/token', d: 'دریافت access_token. هدر Authorization: Basic base64(client_id:client_secret) و بدنه‌ی grant_type=password, scope=online-merchant, username, password.' },
  { step: 'eligible', m: 'GET', ep: 'api/online/offer/v1/eligible', d: 'استعلام امکان پرداخت اقساطی برای مبلغ سبد (amount به ریال). اگر eligible=true گزینه‌ی اسنپ‌پی نمایش داده می‌شود.' },
  { step: 'token', m: 'POST', ep: 'api/online/payment/v1/token', d: 'ثبت سفارش و دریافت paymentToken و paymentPageUrl (مبلغ، cartList، returnURL، transactionId، موبایل).' },
  { step: 'payment-page', m: 'GET', url: '<paymentPageUrl>', d: 'ریدایرکت مشتری به صفحه‌ی پرداخت واقعی اسنپ‌پی؛ مشتری آنجا پرداخت را انجام می‌دهد.' },
  { step: 'return', m: 'POST', url: '<shop>/snapppay/return?wc_order=ID', d: 'اسنپ‌پی (طبق مستندات) انتهای پرداخت یک فرم POST با سه پارامتر به returnURL می‌فرستد: transactionId (همان که فروشگاه در مرحله‌ی token داده)، state (OK یا FAILED) و amount (ریال).' },
  { step: 'verify', m: 'POST', ep: 'api/online/payment/v1/verify', d: 'تایید پرداخت با paymentToken؛ فقط یک‌بار (حتی اگر returnURL چند بار فراخوانی شد). اگر verify به‌موقع نرسد، مبلغ به کاربر برمی‌گردد.' },
  { step: 'settle', m: 'POST', ep: 'api/online/payment/v1/settle', d: 'تسویه‌ی نهایی تراکنش؛ پس از موفقیت سفارش «در حال پردازش» می‌شود.' },
  { step: 'status', m: 'GET', ep: 'api/online/payment/v1/status', d: 'استعلام وضعیت تراکنش (از صفحه‌ی سفارش قابل تست است).' },
  { step: 'revert', m: 'POST', ep: 'api/online/payment/v1/revert', d: 'برگشت پرداخت قبل از settle. طبق مستندات نیازی به پیاده‌سازی نیست مگر پشتیبانی اسنپ‌پی بخواهد.' },
  { step: 'cancel', m: 'POST', ep: 'api/online/payment/v1/cancel', d: 'لغو تراکنش settle‌شده (غیرقابل برگشت؛ قبل از ارسال تایید ادمین بگیرید).' },
  { step: 'update', m: 'POST', ep: 'api/online/payment/v1/update', d: 'تغییر مبلغ/آیتم‌ها پس از settle؛ مبلغ جدید باید کمتر از مبلغ کل باشد (غیرقابل برگشت).' }
];
const openSteps = new Set();
let procSeq = 0;
async function renderProcess() {
  const seq = ++procSeq;
  const cfg = await window.api.getSettings();
  if (seq !== procSeq) return;
  const base = (cfg.snapppay.baseUrl || '').replace(/\/?$/, '/');
  const box = $('viewProcess'); box.textContent = '';
  box.append(el('p', 'muted', 'مراحل کامل جریان پرداخت اسنپ‌پی به ترتیب. روی هر مرحله بزنید تا آخرین درخواست و پاسخ کامل (با همه‌ی هدرها و رمزها) را ببینید.'));
  PROCESS.forEach((p, i) => {
    const list = [...entries.values()].filter((e) => e.step === p.step);
    const last = list[list.length - 1]; const ok = last ? isOk(last) : null;
    const card = el('div', 'pcard' + (last ? (ok === false ? ' bad' : ' ok') : ''));
    const head = el('div', 'phead');
    head.append(el('span', 'num', String(i + 1)), el('b', null, LABELS[p.step]), el('span', 'grow'));
    if (last) head.append(el('span', 'st ' + (ok === false ? 'bad' : ok ? 'ok' : 'wait'), last.error ? 'ERR' : String(last.status ?? '…')));
    head.append(el('span', 'cnt', list.length + ' بار'));
    head.append(el('span', 'm ' + p.m, p.m), el('div', 'pdesc', p.d));
    const urlText = last ? last.url : (p.ep ? base + p.ep : p.url);
    head.append(el('div', 'pep', urlText));
    const body = el('div', 'pbody'); body.hidden = !openSteps.has(p.step);
    const fill = () => {
      body.textContent = '';
      if (last) {
        buildDetails({ det: body }, last);
        const go = el('button', null, 'نمایش همه‌ی ' + list.length + ' مورد در لاگ');
        go.onclick = () => { stepFilter = p.step; renderFlow(); applyFilterAll(); showTab('log'); };
        body.append(go);
      } else body.append(el('div', 'sec', 'هنوز اجرا نشده است.'));
    };
    if (!body.hidden) fill();
    head.onclick = () => { if (body.hidden) { openSteps.add(p.step); fill(); body.hidden = false; } else { openSteps.delete(p.step); body.hidden = true; } };
    card.append(head, body); box.append(card);
  });
}

// ---------- رمزها و توکن (بدون هیچ پنهان‌سازی) ----------
async function renderCreds() {
  const s = await window.api.getSettings(); const a = await window.api.getAuth();
  const c = s.snapppay; const box = $('viewCreds'); box.textContent = '';
  let basic = '';
  try { basic = 'Basic ' + btoa(`${c.clientId}:${String(c.clientSecret).replace('amp;', '')}`); } catch { basic = '(کاراکتر غیر ASCII در client_id/secret)'; }
  const rows = [
    ['Base URL', c.baseUrl], ['client_id', c.clientId], ['client_secret', c.clientSecret],
    ['username', c.username], ['password', c.password], ['demoHost', s.demoHost],
    ['Authorization (OAuth)', basic],
    ['access_token', a.token || '— هنوز دریافت نشده —'],
    ['انقضای توکن', a.token && a.exp ? new Date(a.exp).toLocaleString('en-GB') : '—']
  ];
  box.append(el('p', 'muted', 'همه‌ی مقادیر کامل و بدون ماسک نمایش داده می‌شوند.'));
  for (const [k, v] of rows) {
    const row = el('div', 'crow'); const val = String(v || '—');
    const cp = el('button', null, 'کپی'); cp.onclick = () => navigator.clipboard.writeText(val);
    row.append(el('b', null, k), el('code', null, val), cp); box.append(row);
  }
  const ed = el('button', 'primary', '⚙ ویرایش مقادیر'); ed.style.marginTop = '12px'; ed.onclick = () => $('btnSettings').click(); box.append(ed);
}

// ---------- ناوبری مرورگر ----------
$('nBack').onclick = () => window.api.nav('back'); $('nFwd').onclick = () => window.api.nav('forward');
$('nReload').onclick = () => window.api.nav('reload'); $('nDev').onclick = () => window.api.nav('devtools');
$('nCookies').onclick = () => { if (confirm('کوکی‌ها و نشست سایت پاک شود؟')) window.api.nav('clear'); };
$('nGo').onclick = () => window.api.nav('go', $('url').value);
$('url').onkeydown = (ev) => { if (ev.key === 'Enter') window.api.nav('go', $('url').value); };
window.api.onNav((s) => {
  if (document.activeElement !== $('url')) $('url').value = s.url;
  $('nBack').disabled = !s.canBack; $('nFwd').disabled = !s.canForward;
  $('nReload').textContent = s.loading ? '…' : '⟳'; document.title = s.title ? s.title + ' — SnappPay Flow Inspector' : 'SnappPay Flow Inspector';
});

// ---------- چیدمان: مرورگر روی viewport قرار می‌گیرد ----------
function sendLayout() { const r = $('viewport').getBoundingClientRect(); window.api.setLayout({ x: r.left, y: r.top, width: r.width, height: r.height }); }
new ResizeObserver(sendLayout).observe($('viewport')); window.addEventListener('resize', sendLayout);
(() => {
  const left = $('left'); try { const w = Number(localStorage.getItem('leftW')); if (w) left.style.width = w + 'px'; } catch {}
  let drag = false;
  $('splitter').onmousedown = (e) => { drag = true; document.body.style.userSelect = 'none'; e.preventDefault(); };
  window.addEventListener('mouseup', () => { if (!drag) return; drag = false; document.body.style.userSelect = ''; try { localStorage.setItem('leftW', parseInt(left.style.width)); } catch {} });
  window.addEventListener('mousemove', (e) => { if (drag) { left.style.width = Math.min(Math.max(e.clientX, 340), innerWidth * 0.7) + 'px'; sendLayout(); } });
})();

// ---------- تنظیمات ----------
async function loadSettings() {
  const s = await window.api.getSettings();
  $('demoHost').value = s.demoHost || ''; $('updateRepo').value = s.updateRepo || ''; $('mock').checked = !!s.mock;
  for (const k of ['baseUrl', 'clientId', 'clientSecret', 'username', 'password']) $(k).value = s.snapppay[k] || '';
}
$('btnSettings').onclick = async () => { await loadSettings(); $('settings').hidden = false; };
$('sClose').onclick = () => { $('settings').hidden = true; };
$('sSave').onclick = async () => {
  const sp = {}; for (const k of ['baseUrl', 'clientId', 'clientSecret', 'username', 'password']) sp[k] = $(k).value.trim();
  await window.api.setSettings({ demoHost: $('demoHost').value.trim(), mock: $('mock').checked, updateRepo: $('updateRepo').value.trim(), snapppay: sp });
  $('settings').hidden = true;
};

// ---------- شروع ----------
(async () => {
  renderFlow();
  for (const e of await window.api.getLog()) addEntry(e);
  showTab('log');
  sendLayout();
  const cfg = await window.api.getSettings();
  if (!cfg.snapppay.clientId && !cfg.mock) { await loadSettings(); $('settings').hidden = false; }   // اولین اجرا: کلیدها را وارد کنید
})();
