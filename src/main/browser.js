// مرورگر سمت راست + ثبت ترافیک آن (ناوبری‌ها، Ajax، POST بازگشت از درگاه)
const { WebContentsView } = require('electron');

function guessStep(method, url, body, resourceType) {
  let u; try { u = new URL(url); } catch { return 'page'; }
  if (/snapp/i.test(u.hostname) && !/^(127\.|localhost)/.test(u.hostname)) return 'payment-page';
  if (u.pathname.startsWith('/mock-snapppay/')) return 'payment-page';
  if (method === 'POST' && /(^|&)state=/i.test(body || '')) return 'return';
  if (method === 'POST' && /login|signin|logon|auth|otp/i.test(u.pathname)) return 'login';
  return resourceType === 'xhr' ? 'xhr' : 'page';
}

class SiteBrowser {
  constructor(win, logger, lastBounds) {
    this.win = win; this.logger = logger;
    this.view = new WebContentsView({ webPreferences: { partition: 'persist:site', sandbox: true, contextIsolation: true } });
    win.contentView.addChildView(this.view);
    this.wc = this.view.webContents;
    this.pending = new Map();
    this.hookTraffic(); this.hookBodies(); this.hookNav();
    if (lastBounds) this.setBounds(lastBounds);
  }
  setBounds(b) { this.view.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) }); }

  hookTraffic() {
    const ses = this.wc.session; const f = { urls: ['http://*/*', 'https://*/*'] };
    const TYPES = new Set(['mainFrame', 'subFrame', 'xhr']);
    ses.webRequest.onBeforeRequest(f, (d, cb) => {
      cb({});
      if (!TYPES.has(d.resourceType)) return;
      let body = '';
      if (d.uploadData) body = d.uploadData.filter((x) => x.bytes).map((x) => Buffer.from(x.bytes).toString('utf8')).join('');
      const e = this.logger.add({
        source: 'browser', step: guessStep(d.method, d.url, body, d.resourceType), method: d.method, url: d.url,
        reqBody: body, reqHeaders: {}, rtype: d.resourceType
      });
      this.pending.set(d.id, { id: e.id, t0: Date.now() });
    });
    ses.webRequest.onBeforeSendHeaders(f, (d, cb) => {
      cb({ requestHeaders: d.requestHeaders });
      const p = this.pending.get(d.id); if (p) this.logger.update(p.id, { reqHeaders: d.requestHeaders });
    });
    const flat = (h) => { const o = {}; for (const [k, v] of Object.entries(h || {})) o[k] = Array.isArray(v) ? v.join(', ') : v; return o; };
    ses.webRequest.onBeforeRedirect(f, (d) => {
      const p = this.pending.get(d.id); if (!p) return;
      this.logger.update(p.id, { status: d.statusCode, resHeaders: flat(d.responseHeaders), redirectTo: d.redirectURL, ms: Date.now() - p.t0 });
      this.pending.delete(d.id);
    });
    ses.webRequest.onCompleted(f, (d) => {
      const p = this.pending.get(d.id); if (!p) return;
      this.logger.update(p.id, { status: d.statusCode, resHeaders: flat(d.responseHeaders), ms: Date.now() - p.t0 });
      this.pending.delete(d.id);
    });
    ses.webRequest.onErrorOccurred(f, (d) => {
      const p = this.pending.get(d.id); if (!p) return;
      this.logger.update(p.id, { error: d.error, ms: Date.now() - p.t0 }); this.pending.delete(d.id);
    });
  }

  // بدنه‌ی پاسخ صفحات و Ajax (از طریق DevTools Protocol) تا هیچ چیزی پنهان نماند
  hookBodies() {
    const dbg = this.wc.debugger;
    try { dbg.attach('1.3'); } catch { return; }
    dbg.sendCommand('Network.enable').catch(() => {});
    const reqs = new Map();
    dbg.on('message', (_e, method, p) => {
      if (method === 'Network.requestWillBeSent') reqs.set(p.requestId, { url: p.request.url, method: p.request.method, type: p.type });
      else if (method === 'Network.responseReceived') { const r = reqs.get(p.requestId); if (r) r.mime = (p.response && p.response.mimeType) || ''; }
      else if (method === 'Network.loadingFinished') {
        const r = reqs.get(p.requestId); reqs.delete(p.requestId);
        if (!r || !/^(Document|XHR|Fetch)$/.test(r.type) || !/(json|html|text|xml|x-www-form)/i.test(r.mime || '')) return;
        dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId }).then((res) => {
          let text = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body;
          if (text.length > 200000) text = text.slice(0, 200000) + '\n…[برای نمایش کوتاه شد]';
          const list = this.logger.entries;
          for (let i = list.length - 1; i >= 0; i--) {
            const e = list[i];
            if (e.source === 'browser' && e.url === r.url && e.method === r.method && !e.resBody) { this.logger.update(e.id, { resBody: text }); break; }
          }
        }).catch(() => {});
      }
    });
  }

  hookNav() {
    const wc = this.wc;
    wc.setWindowOpenHandler(({ url }) => { wc.loadURL(url); return { action: 'deny' }; });
    const push = () => { if (this.onState) this.onState({
      url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(),
      canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward()
    }); };
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading', 'page-title-updated']) wc.on(ev, push);
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain && code !== -3) this.logger.add({ source: 'browser', step: 'page', method: 'GET', url, error: `${desc} (${code})` });
    });
  }

  go(input) {
    let u = String(input || '').trim(); if (!u) return;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = (/^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/.test(u) ? 'http://' : 'https://') + u;
    this.wc.loadURL(u).catch(() => {});
  }
  cmd(name, arg) {
    const wc = this.wc;
    if (name === 'back') wc.navigationHistory.goBack();
    else if (name === 'forward') wc.navigationHistory.goForward();
    else if (name === 'reload') wc.reload();
    else if (name === 'go') this.go(arg);
    else if (name === 'devtools') wc.openDevTools({ mode: 'detach' });
    else if (name === 'clear') wc.session.clearStorageData().then(() => wc.session.clearCache()).then(() => wc.reload());
  }
}
module.exports = { SiteBrowser };
