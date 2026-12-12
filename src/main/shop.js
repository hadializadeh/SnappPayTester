// فروشگاه دمو: ورود، سبد خرید، انتخاب روش پرداخت، بازگشت از اسنپ‌پی (همان منطق process_payment_verify پلاگین)
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PRODUCTS = [
  { id: 101, name: 'هدفون بی‌سیم', price: 2800000, category: 'لوازم جانبی' },
  { id: 102, name: 'ساعت هوشمند', price: 6500000, category: 'پوشیدنی' },
  { id: 103, name: 'کیبورد مکانیکال', price: 3200000, category: 'کامپیوتر' },
  { id: 104, name: 'کابل شارژ', price: 45000, category: 'لوازم جانبی' }
];
const fa = (n) => Number(n).toLocaleString('fa-IR');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const CSS = `*{box-sizing:border-box}body{font-family:Tahoma,Vazirmatn,sans-serif;margin:0;background:#fff;color:#222}header{background:#fff;color:#111827;border-bottom:1px solid #e5e7eb;padding:12px 24px;display:flex;gap:16px;align-items:center}header a{color:#111827;text-decoration:none}header .sp{flex:1}main{max-width:860px;margin:24px auto;padding:0 16px}.card{background:#fff;border-radius:12px;padding:16px;margin-bottom:12px;border:1px solid #e5e7eb}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}button,.btn{background:#2563eb;color:#fff;border:0;border-radius:8px;padding:9px 14px;cursor:pointer;font-family:inherit;text-decoration:none;display:inline-block}button.g{background:#6b7280}button.r{background:#dc2626}input[type=text],input[type=password]{width:100%;padding:9px;border:1px solid #ccc;border-radius:8px;margin:6px 0 12px;font-family:inherit}label.opt{display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid #ddd;border-radius:10px;margin-bottom:8px;cursor:pointer}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #eee;text-align:right}.err{background:#fee2e2;color:#991b1b;padding:10px;border-radius:8px;margin-bottom:12px}.okb{background:#dcfce7;color:#166534;padding:10px;border-radius:8px;margin-bottom:12px}pre{direction:ltr;text-align:left;background:#f3f4f6;color:#111827;border:1px solid #e5e7eb;padding:12px;border-radius:8px;overflow:auto;font-size:12px}.tag{background:#e5e7eb;border-radius:6px;padding:2px 8px;font-size:12px}`;

function start({ port, tlsPort, publicHost, snapppay, logger }) {
  const sessions = new Map(); const orders = new Map(); let orderSeq = 1000;
  let origin = '';                                   // آدرس داخلی (http://127.0.0.1) برای کلاینت برنامه
  const pub = () => (publicHost ? `https://${publicHost}` : origin);   // آدرسی که مرورگر و اسنپ‌پی می‌بینند

  const sess = (req, res) => {
    const m = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
    let sid = m && m[1];
    if (!sid || !sessions.has(sid)) { sid = crypto.randomBytes(8).toString('hex'); sessions.set(sid, { user: null, cart: {} }); res.setHeader('Set-Cookie', `sid=${sid}; Path=/; HttpOnly`); }
    return sessions.get(sid);
  };
  const body = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(new URLSearchParams(Buffer.concat(c).toString('utf8')))); });
  const redirect = (res, to) => { res.writeHead(303, { Location: to }); res.end(); };
  const page = (res, s, title, html, code = 200) => {
    const n = Object.values(s.cart).reduce((a, b) => a + b, 0);
    res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="inspector-shop" content="1"><title>${esc(title)}</title><style>${CSS}</style><header><a href="/"><b>فروشگاه دمو</b></a><a href="/cart">سبد خرید (${fa(n)})</a><span class="sp"></span>${s.user ? `<span>${esc(s.user)}</span><a href="/logout">خروج</a>` : '<a href="/login">ورود</a>'}</header><main>${html}</main>`);
  };
  const cartInfo = (s) => {
    const items = Object.entries(s.cart).map(([id, qty]) => ({ ...PRODUCTS.find((p) => p.id == id), qty }));
    return { items, total: items.reduce((a, i) => a + i.price * i.qty, 0) };
  };

  const notFound = (res, s) => page(res, s, '۴۰۴', '<h2>صفحه پیدا نشد</h2>', 404);

  // مسیرهای GET و صفحات
  const base = async (req, res) => {
    try {
      const s = sess(req, res); const u = new URL(req.url, origin); const p = u.pathname;
      if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }

      if (p === '/') return page(res, s, 'محصولات', `<h2>محصولات</h2><div class="grid">${PRODUCTS.map((x) => `<div class="card"><b>${esc(x.name)}</b><p>${fa(x.price)} تومان</p><form method="POST" action="/cart/add"><input type="hidden" name="id" value="${x.id}"><button>افزودن به سبد</button></form></div>`).join('')}</div>`);

      if (p === '/cart/add' && req.method === 'POST') { const f = await body(req); const id = f.get('id'); s.cart[id] = (s.cart[id] || 0) + 1; return redirect(res, '/cart'); }
      if (p === '/cart/remove' && req.method === 'POST') { const f = await body(req); delete s.cart[f.get('id')]; return redirect(res, '/cart'); }
      if (p === '/cart') {
        const { items, total } = cartInfo(s);
        return page(res, s, 'سبد خرید', `<h2>سبد خرید</h2><div class="card">${items.length ? `<table>${items.map((i) => `<tr><td>${esc(i.name)}</td><td>${fa(i.qty)} × ${fa(i.price)}</td><td><form method="POST" action="/cart/remove"><input type="hidden" name="id" value="${i.id}"><button class="g">حذف</button></form></td></tr>`).join('')}</table><p><b>جمع: ${fa(total)} تومان</b></p><a class="btn" href="/checkout">ادامه و پرداخت</a>` : 'سبد خالی است.'}</div>`);
      }

      if (p === '/login') {
        if (req.method === 'POST') { const f = await body(req); if (!f.get('mobile')) return page(res, s, 'ورود', '<div class="err">شماره موبایل لازم است</div>'); s.user = f.get('mobile'); return redirect(res, f.get('next') || '/'); }
        return page(res, s, 'ورود', `<h2>ورود</h2><form class="card" method="POST" action="/login"><input type="hidden" name="next" value="${esc(u.searchParams.get('next') || '/')}"><label>موبایل</label><input type="text" name="mobile" value="09123456789"><label>رمز عبور (دمو: هر مقدار)</label><input type="text" name="password" value="1234"><button>ورود</button></form>`);
      }
      if (p === '/logout') { s.user = null; return redirect(res, '/'); }

      if (p === '/checkout') {
        if (!s.user) return redirect(res, '/login?next=/checkout');
        const { items, total } = cartInfo(s); if (!items.length) return redirect(res, '/cart');
        const e = await snapppay.eligible(total * 10);          // وب‌سرویس eligible
        const el = e.successful && e.response && e.response.eligible ? e.response : null;
        return page(res, s, 'پرداخت', `<h2>انتخاب روش پرداخت</h2><p>مبلغ قابل پرداخت: <b>${fa(total)} تومان</b></p>${!e.successful ? `<div class="err">${esc(e.errorData && e.errorData.message)}</div>` : ''}<form method="POST" action="/checkout"><label class="opt"><input type="radio" name="method" value="cod" ${el ? '' : 'checked'}><span>پرداخت در محل</span></label>${el ? `<label class="opt"><input type="radio" name="method" value="snapppay" checked><span><b>${esc(el.title_message)}</b><br><small>${esc(el.description)}</small></span></label>` : '<small>اسنپ‌پی برای این سبد در دسترس نیست (eligible=false).</small>'}<br><button>ثبت سفارش و پرداخت</button></form>`);
      }
      return notFound(res, s);
    } catch (e) { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('خطا: ' + e.stack); }
  };

  // مسیرهای POST و سفارش‌ها؛ بقیه به base می‌رود
  const handler = async (req, res) => {

    const u = new URL(req.url, origin || 'http://127.0.0.1');
    const p = u.pathname;
    try {
      if (p === '/mock-snapppay/pay') {                       // درگاه شبیه‌ساز اسنپ‌پی (فقط برای تست بدون درگاه واقعی)
        const s = sess(req, res); const token = u.searchParams.get('token');
        const order = [...orders.values()].find((o) => o.token === token);
        if (!order) return notFound(res, s);
        const returnURL = `${pub()}/snapppay/return?wc_order=${order.id}`;
        if (req.method === 'POST') {
          const f = await body(req); const result = f.get('result');
          snapppay.mockPay(token, result === 'OK');
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          return res.end(`<!doctype html><meta charset="utf-8"><body onload="document.forms[0].submit()"><form method="POST" action="${esc(returnURL)}"><input type="hidden" name="transactionId" value="${esc(order.transactionId)}"><input type="hidden" name="state" value="${esc(result)}"><input type="hidden" name="amount" value="${order.totalRial}"><noscript><button>بازگشت به فروشگاه</button></noscript></form>در حال بازگشت به فروشگاه…`);
        }
        const btn = (r, label, cls) => `<form method="POST" action="/mock-snapppay/pay?token=${esc(token)}" style="display:inline"><input type="hidden" name="result" value="${r}"><button class="${cls}">${label}</button></form>`;
        return page(res, s, 'درگاه شبیه‌ساز', `<div class="card"><h2>درگاه شبیه‌ساز اسنپ‌پی</h2><p>این صفحه واقعی نیست. مبلغ: <b>${fa(order.totalRial / 10)} تومان</b></p><p>پس از انتخاب، با POST به آدرس بازگشت می‌رود:</p><pre>${esc(returnURL)}</pre>${btn('OK', 'پرداخت موفق (state=OK)', '')} ${btn('FAILED', 'پرداخت ناموفق (state=FAILED)', 'r')} ${btn('CANCELED', 'انصراف (state=CANCELED)', 'g')}</div>`);
      }
      if (req.method === 'POST' && p === '/checkout') {
        const s = sess(req, res); const f = await body(req);
        const { items, total } = cartInfo(s);
        if (!s.user || !items.length) return redirect(res, '/cart');
        const order = {
          id: ++orderSeq, user: s.user, mobile: s.user, method: f.get('method'), status: 'pending', token: null, shippingRial: 0,
          items: items.map((i) => ({ id: i.id, name: i.name, qty: i.qty, priceRial: i.price * 10, category: i.category })), totalRial: total * 10
        };
        order.sessRef = s; orders.set(order.id, order);
        if (order.method !== 'snapppay') { order.status = 'on-hold'; s.cart = {}; return redirect(res, '/order/' + order.id); }
        const transactionId = 'S' + order.id;                                      // یکتا برای هر خرید؛ طبق مستندات ۵ تا ۱۰ کاراکتر و برای ارقام زیاد همراه حرف
        const returnURL = `${pub()}/snapppay/return?wc_order=${order.id}`;
        const r = await snapppay.getPaymentToken(order, transactionId, returnURL); // وب‌سرویس payment/v1/token
        if (!r.successful) { order.status = 'failed'; order.note = r.errorData && r.errorData.message; return redirect(res, '/order/' + order.id); }
        order.token = r.response.paymentToken; order.transactionId = transactionId;
        return redirect(res, r.response.paymentPageUrl);                         // ریدایرکت مشتری به صفحه‌ی اسنپ‌پی
      }
      if (p === '/snapppay/return') {                                            // معادل process_payment_verify
        const s = sess(req, res); const f = req.method === 'POST' ? await body(req) : new URLSearchParams();
        const order = orders.get(Number(u.searchParams.get('wc_order')));
        if (!order) return redirect(res, '/cart');
        order.returned = { state: f.get('state'), transactionId: f.get('transactionId'), amount: f.get('amount') };   // پارامترهای POST بازگشت
        if (f.get('transactionId') && order.transactionId && f.get('transactionId') !== String(order.transactionId)) { order.status = 'failed'; order.note = 'transactionId بازگشتی (' + f.get('transactionId') + ') با سفارش نمی‌خواند'; return redirect(res, '/order/' + order.id); }
        if (f.get('state') !== 'OK') { order.status = 'failed'; order.note = 'خطای درگاه پرداخت (state=' + f.get('state') + ')'; return redirect(res, '/order/' + order.id); }
        if (order.status !== 'pending') { order.note = 'وضعیت تراکنش قبلا مشخص شده است.'; return redirect(res, '/order/' + order.id); }
        const v = await snapppay.verify(order.token);
        if (!v.successful) { order.status = 'failed'; order.note = 'خطای verify: ' + (v.errorData && v.errorData.message); return redirect(res, '/order/' + order.id); }
        const st = await snapppay.settle(order.token);
        order.spp = st.successful ? 'SETTLE' : 'VERIFY';
        // کوکی در POST بین‌سایتی ارسال نمی‌شود؛ پس سبد را از روی سفارش خالی می‌کنیم
        if (st.successful) { order.status = 'processing'; if (order.sessRef) order.sessRef.cart = {}; }
        else order.note = 'settle ناموفق: ' + (st.errorData && st.errorData.message);
        return redirect(res, '/order/' + order.id);
      }
      const m = /^\/order\/(\d+)(?:\/(status|revert|cancel|update))?$/.exec(p);
      if (m) {
        const s = sess(req, res); const order = orders.get(Number(m[1]));
        if (!order) return notFound(res, s);
        if (req.method === 'POST' && m[2] && order.token) {
          const r = await snapppay[m[2]](...(m[2] === 'update' ? [order, order.token] : [order.token]));
          order.last = { call: m[2], result: r };
          if (m[2] === 'cancel' && r.successful) order.status = 'failed';
          return redirect(res, '/order/' + order.id);
        }
        const act = (a, label, cls = 'g') => `<form method="POST" action="/order/${order.id}/${a}" style="display:inline"><button class="${cls}">${label}</button></form>`;
        return page(res, s, 'سفارش ' + order.id, `<h2>سفارش #${fa(order.id)}</h2>${order.status === 'processing' ? '<div class="okb">پرداخت موفق بود</div>' : ''}${order.note ? `<div class="err">${esc(order.note)}</div>` : ''}<div class="card"><p>وضعیت: <span class="tag">${esc(order.status)}</span> روش: <span class="tag">${esc(order.method)}</span> ${order.spp ? `اسنپ‌پی: <span class="tag">${order.spp}</span>` : ''}</p><p>مبلغ: ${fa(order.totalRial / 10)} تومان</p>${order.token ? `<p style="direction:ltr;font-size:12px">paymentToken: ${esc(order.token)}</p><p>تست وب‌سرویس‌ها: ${act('status', 'status')} ${act('update', 'update')} ${act('revert', 'revert')} ${act('cancel', 'cancel', 'r')}</p>` : ''}${order.token && order.status === 'pending' ? `<div class="card"><b>مرحله‌ی بازگشت از درگاه (ارسال دستی)</b><p style="font-size:12px">اسنپ‌پی مشتری را با POST به آدرس زیر برمی‌گرداند. این دکمه‌ها همان POST را می‌فرستند و بعد verify و settle اجرا می‌شود.</p><pre>${esc(pub() + '/snapppay/return?wc_order=' + order.id)}</pre>${['OK', 'FAILED', 'CANCELED'].map((st) => `<form method="POST" action="/snapppay/return?wc_order=${order.id}" style="display:inline"><input type="hidden" name="transactionId" value="${esc(order.transactionId)}"><input type="hidden" name="state" value="${st}"><input type="hidden" name="amount" value="${order.totalRial}"><button class="${st === 'OK' ? '' : st === 'FAILED' ? 'r' : 'g'}">state=${st}</button></form>`).join(' ')}</div>` : ''}${order.returned ? `<p>پارامترهای POST بازگشت از درگاه:</p><pre>${esc(JSON.stringify(order.returned, null, 2))}</pre>` : ''}${order.last ? `<p>نتیجه‌ی ${esc(order.last.call)}:</p><pre>${esc(JSON.stringify(order.last.result, null, 2))}</pre>` : ''}</div>`);
      }
    } catch (e) { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('خطا: ' + e.stack); }
    return base(req, res);
  };
  const server = http.createServer(handler);
  const tlsServer = publicHost && tlsPort ? https.createServer({ key: fs.readFileSync(path.join(__dirname, 'cert', 'key.pem')), cert: fs.readFileSync(path.join(__dirname, 'cert', 'cert.pem')) }, handler) : null;

  return new Promise((resolve) => {
    const listen = (pt) => {
      server.once('error', (e) => { if (e.code === 'EADDRINUSE' && pt !== 0) listen(0); });
      server.listen(pt, '127.0.0.1', () => { origin = 'http://127.0.0.1:' + server.address().port;
        if (!tlsServer) return resolve({ server, origin, publicOrigin: pub() });
        tlsServer.on('error', (e) => { logger.add({ source: 'system', step: 'other', method: '-', url: 'https-port:' + tlsPort, error: 'سرور HTTPS دمو اجرا نشد: ' + e.message }); resolve({ server, origin, publicOrigin: origin }); });
        tlsServer.listen(tlsPort, '127.0.0.1', () => resolve({ server, origin, publicOrigin: pub() }));
      });
    };
    listen(port);
  });
}
module.exports = { start };
