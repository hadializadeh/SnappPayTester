// کلاینت اسنپ‌پی؛ دقیقاً به‌سبک class-snapppay-api.php پلاگین ووکامرس
const { stepFromPath } = require('./logger');

const ensureSlash = (u) => (u.endsWith('/') ? u : u + '/');
const flatHeaders = (h) => { const o = {}; h.forEach((v, k) => { o[k] = v; }); return o; };

function mobile(m) {                       // مثل snapppay_mobile()
  m = String(m || '').replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/\D/g, '');
  if (/^09\d{9}$/.test(m)) return '+98' + m.slice(1);
  if (/^989\d{9}$/.test(m)) return '+' + m;
  return null;
}

class SnappPayClient {
  constructor({ getSettings, logger }) {
    this.getSettings = getSettings; this.logger = logger;
    this.token = null; this.tokenExp = 0;
    this.mockTx = new Map();   // paymentToken -> { paid, status, amount }
  }
  // ---- حالت شبیه‌ساز: ساختار پاسخ‌ها تقریبی است و ممکن است با پاسخ واقعی اسنپ‌پی فرق داشته باشد ----
  mockPay(token, ok) { const t = this.mockTx.get(token); if (t) t.paid = !!ok; }
  mockRespond(step, url, bodyStr) {
    let b = {}; try { b = JSON.parse(bodyStr); } catch {}
    const hex = () => require('crypto').randomBytes(8).toString('hex');
    const fail = (m) => ({ status: 200, json: { successful: false, errorData: { message: m + ' (شبیه‌ساز)' } } });
    const ok = (r) => ({ status: 200, json: { successful: true, response: r } });
    let tk = b.paymentToken; if (!tk) { try { tk = new URL(url).searchParams.get('paymentToken'); } catch {} }
    const tx = this.mockTx.get(tk);
    if (step === 'oauth') return { status: 200, json: { access_token: 'mock-' + hex(), token_type: 'bearer', expires_in: 3600, scope: 'online-merchant' } };
    if (step === 'eligible') return ok({ eligible: true, title_message: 'پرداخت اقساطی اسنپ‌پی (شبیه‌ساز)', description: 'این پاسخ شبیه‌سازی شده است.' });
    if (step === 'token') {
      const paymentToken = 'mock-pt-' + hex(); this.mockTx.set(paymentToken, { paid: false, status: 'PENDING', amount: b.amount });
      return ok({ paymentToken, paymentPageUrl: `https://${(this.getSettings().demoHost || 'localhost')}/mock-snapppay/pay?token=${paymentToken}` });
    }
    if (!tx) return fail('paymentToken نامعتبر است');
    const tid = () => tx.tid || (tx.tid = 'mock-' + hex());
    if (step === 'verify') { if (!tx.paid) return fail('پرداخت توسط مشتری انجام نشده است'); if (tx.status !== 'PENDING') return fail('verify فقط یک‌بار قابل اجراست'); tx.status = 'VERIFY'; return ok({ transactionId: tid() }); }
    if (step === 'settle') { if (tx.status !== 'VERIFY') return fail('تراکنش در وضعیت VERIFY نیست'); tx.status = 'SETTLE'; return ok({ transactionId: tid() }); }
    if (step === 'revert') { if (tx.status === 'SETTLE') return fail('تراکنش settle شده قابل revert نیست'); tx.status = 'REVERT'; return ok({ transactionId: tid() }); }
    if (step === 'cancel') { if (tx.status !== 'SETTLE') return fail('فقط تراکنش settle‌شده قابل cancel است'); tx.status = 'CANCEL'; return ok({ transactionId: tid() }); }
    if (step === 'status') return ok({ transactionId: tid(), status: tx.status, amount: tx.amount });
    if (step === 'update') { if (tx.status !== 'SETTLE') return fail('update فقط پس از settle ممکن است'); if (!(b.amount < tx.amount)) return fail('مبلغ update باید کمتر از مبلغ کل سفارش باشد'); tx.amount = b.amount; return ok({ transactionId: tid() }); }
    return fail('مرحله‌ی ناشناخته');
  }
  cfg() { return this.getSettings().snapppay; }
  base() { return ensureSlash(this.cfg().baseUrl); }

  async fetchLogged(step, method, url, headers, body, note) {
    if (this.getSettings().mock) {
      const entry = this.logger.add({ source: 'api', via: 'mock', step, method, url, reqHeaders: headers, reqBody: body || '', note: '⚠ پاسخ شبیه‌ساز؛ به سرور اسنپ‌پی ارسال نشد. ساختار پاسخ‌ها تقریبی است.' });
      const m = this.mockRespond(step, url, body); const text = JSON.stringify(m.json);
      this.logger.update(entry.id, { status: m.status, resHeaders: { 'content-type': 'application/json', 'x-mock': '1' }, resBody: text, ms: 2 });
      return { status: m.status, json: m.json, text };
    }
    const entry = this.logger.add({ source: 'api', via: 'app', step, method, url, reqHeaders: headers, reqBody: body || '', note });
    const t0 = Date.now();
    try {
      const r = await fetch(url, { method, headers, body: method === 'GET' ? undefined : body });
      const text = await r.text();
      let json = null; try { json = JSON.parse(text); } catch {}
      this.logger.update(entry.id, { status: r.status, resHeaders: flatHeaders(r.headers), resBody: text, ms: Date.now() - t0 });
      return { status: r.status, json, text };
    } catch (e) {
      this.logger.update(entry.id, { error: String(e.message || e), ms: Date.now() - t0 });
      return { status: 0, json: { successful: false, errorData: { message: String(e.message || e) } }, text: '' };
    }
  }

  async bearer() {
    if (this.token && Date.now() < this.tokenExp) return this.token;
    const c = this.cfg();
    const r = await this.fetchLogged('oauth', 'POST', this.base() + 'api/online/v1/oauth/token', {
      Authorization: 'Basic ' + Buffer.from(`${c.clientId}:${String(c.clientSecret).replace('amp;', '')}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded', 'user-agent': 'SnappPay, ' + c.clientId
    }, new URLSearchParams({
      grant_type: 'password', scope: 'online-merchant', username: c.username, password: String(c.password).replace('amp;', '')
    }).toString());
    if (!r.json || !r.json.access_token) return null;
    this.token = r.json.access_token;
    this.tokenExp = Date.now() + ((r.json.expires_in || 3600) - 30) * 1000;
    return this.token;
  }

  async request(endpoint, method, args) {
    const c = this.cfg();
    const run = async () => {
      const tok = await this.bearer();
      if (!tok) return { status: 401, json: { successful: false, errorData: { message: 'دریافت توکن OAuth ناموفق بود' } } };
      let url = this.base() + endpoint, body;
      if (method === 'GET') url += '?' + new URLSearchParams(args).toString(); else body = JSON.stringify(args);
      return this.fetchLogged(stepFromPath(endpoint), method, url, {
        Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', 'user-agent': 'SnappPay, ' + c.clientId
      }, body);
    };
    let r = await run();
    if (r.status === 401) { this.token = null; r = await run(); }   // مثل پلاگین: یک بار تلاش مجدد
    return r.json || { successful: false, errorData: { message: 'پاسخ نامعتبر (JSON نیست) - HTTP ' + r.status } };
  }

  eligible(amountRial) { return this.request('api/online/offer/v1/eligible', 'GET', { amount: amountRial }); }
  verify(paymentToken) { return this.request('api/online/payment/v1/verify', 'POST', { paymentToken }); }
  settle(paymentToken) { return this.request('api/online/payment/v1/settle', 'POST', { paymentToken }); }
  revert(paymentToken) { return this.request('api/online/payment/v1/revert', 'POST', { paymentToken }); }   // طبق مستندات: فقط اگر پشتیبانی اسنپ‌پی بخواهد
  cancel(paymentToken) { return this.request('api/online/payment/v1/cancel', 'POST', { paymentToken }); }
  status(paymentToken) { return this.request('api/online/payment/v1/status', 'GET', { paymentToken }); }

  cartList(order) {
    return [{
      cartId: order.id, totalAmount: order.totalRial,
      cartItems: order.items.map((i) => ({ name: i.name, count: i.qty, amount: i.priceRial, id: i.id, category: i.category, commissionType: 100 })),   // commissionType اجباری؛ پیش‌فرض 100 طبق مستندات
      taxAmount: 0, shippingAmount: order.shippingRial, isShipmentIncluded: order.shippingRial > 0, isTaxIncluded: false
    }];
  }
  getPaymentToken(order, transactionId, returnURL) {
    const data = { amount: order.totalRial, paymentMethodTypeDto: 'INSTALLMENT', returnURL, transactionId };
    const m = mobile(order.mobile); if (m) data.mobile = m;
    data.cartList = this.cartList(order); data.discountAmount = 0; data.externalSourceAmount = 0;   // externalSourceAmount طبق مستندات اجباری است
    return this.request('api/online/payment/v1/token', 'POST', data);
  }
  update(order, paymentToken) {
    return this.request('api/online/payment/v1/update', 'POST', {
      amount: order.totalRial, paymentMethodTypeDto: 'INSTALLMENT', paymentToken, cartList: this.cartList(order), discountAmount: 0, externalSourceAmount: 0
    });
  }
}
module.exports = { SnappPayClient, mobile };
