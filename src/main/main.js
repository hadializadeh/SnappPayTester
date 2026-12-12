const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./store');
const { Logger } = require('./logger');
const { SnappPayClient } = require('./snapppay');
const shop = require('./shop');
const { SiteBrowser } = require('./browser');
const updater = require('./updater');
const ICON = path.join(__dirname, '..', 'assets', 'icon.png');

// پورت HTTPS فروشگاه مجازی: اگر 47443 آزاد باشد همان، وگرنه یک پورت آزاد دیگر (همگام انتخاب می‌شود چون سوئیچ Chromium باید قبل از آماده‌شدن برنامه تنظیم شود)
function pickTlsPort() {
  try {
    const code = 'const n=require("net");const t=(p,cb)=>{const s=n.createServer();s.once("error",()=>cb(null));s.listen(p,"127.0.0.1",()=>{const a=s.address().port;s.close(()=>cb(a))})};t(47443,(a)=>a?console.log(a):t(0,(b)=>console.log(b||47443)))';
    const out = require('child_process').execFileSync(process.execPath, ['-e', code], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 5000 }).toString().trim();
    const n = Number(out.split(/\s+/).pop()); if (n > 0) return n;
  } catch {}
  return 47443;
}
const TLS_PORT = pickTlsPort();
let lastBounds = null;
let win, site, store, logger, shopInfo;

const demoHost = () => (store.get().demoHost || 'hematiangold.com').trim();
const startUrl = () => shopInfo.publicOrigin + '/';

// دامنه‌ی demoHost فقط داخل این برنامه به فروشگاه محلی نگاشت می‌شود (DNS سیستم و سایت واقعی دست نمی‌خورد)
store = new Store(app.getPath('userData'));
app.commandLine.appendSwitch('host-resolver-rules', `MAP ${demoHost()} 127.0.0.1:${TLS_PORT}, MAP *.${demoHost()} 127.0.0.1:${TLS_PORT}`);
// بدون این سوئیچ، اگر روی سیستم پروکسی/VPN فعال باشد، Chromium درخواست را به پروکسی می‌دهد و سایت واقعی باز می‌شود
app.commandLine.appendSwitch('no-proxy-server');
app.commandLine.appendSwitch('disable-quic');

async function createWindow() {
  win = new BrowserWindow({
    width: 1560, height: 940, minWidth: 1000, minHeight: 600, backgroundColor: '#ffffff', icon: ICON, title: 'SnappPay Flow Inspector',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  win.setMenuBarVisibility(false);
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  site = new SiteBrowser(win, logger, lastBounds);
  site.onState = (s) => win.webContents.send('nav:state', s);
  // اطمینان: صفحه‌ی دامنه‌ی فروشگاه باید از فروشگاه مجازی همین برنامه آمده باشد، نه سایت واقعی یا برنامه‌ی دیگر
  site.wc.on('did-finish-load', async () => {
    try {
      const u = new URL(site.wc.getURL()); const h = demoHost();
      if (u.hostname !== h && !u.hostname.endsWith('.' + h)) return;
      const ok = await site.wc.executeJavaScript('!!document.querySelector("meta[name=inspector-shop]")');
      if (!ok) logger.add({ source: 'browser', step: 'other', method: 'GET', url: u.href, error: `⚠ این صفحه از فروشگاه مجازی برنامه نیامده (سایت واقعی یا برنامه‌ی دیگری روی پورت ${TLS_PORT} جواب داده). برنامه را ببندید و دوباره اجرا کنید.` });
    } catch {}
  });
  site.go(startUrl());
}

app.whenReady().then(async () => {
  logger = new Logger();
  const client = new SnappPayClient({ getSettings: () => store.get(), logger });
  shopInfo = await shop.start({ port: 47321, tlsPort: TLS_PORT, publicHost: demoHost(), snapppay: client, logger });
  const host = demoHost();   // گواهی خودامضا فقط برای همین دامنه پذیرفته می‌شود
  session.fromPartition('persist:site').setCertificateVerifyProc((req, cb) => cb(host && (req.hostname === host || req.hostname.endsWith('.' + host)) ? 0 : -3));

  logger.on('add', (e) => win && !win.isDestroyed() && win.webContents.send('log:add', e));
  logger.on('update', (e) => win && !win.isDestroyed() && win.webContents.send('log:update', e));
  logger.on('clear', () => win && !win.isDestroyed() && win.webContents.send('log:clear'));

  ipcMain.handle('app:info', () => ({ shopUrl: shopInfo.publicOrigin + '/', version: app.getVersion() }));
  ipcMain.handle('update:check', () => updater.checkAndUpdate(win, store.get().updateRepo));
  ipcMain.handle('settings:get', () => store.get());
  ipcMain.handle('auth:get', () => ({ token: client.token, exp: client.tokenExp }));
  ipcMain.handle('settings:set', (_e, patch) => {
    const before = store.get(); const after = store.set(patch);
    if (before.demoHost !== after.demoHost) dialog.showMessageBox(win, { message: 'تغییر دامنه بعد از راه‌اندازی مجدد برنامه اعمال می‌شود.' });
    return after;
  });
  ipcMain.handle('log:all', () => logger.entries);
  ipcMain.on('log:clear', () => logger.clear());
  ipcMain.handle('log:export', async (_e, text) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: 'snapppay-flow.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return false;
    fs.writeFileSync(r.filePath, text); return true;
  });
  ipcMain.on('layout:set', (_e, b) => { lastBounds = b; if (site) site.setBounds(b); });
  ipcMain.on('nav', (_e, name, arg) => site && site.cmd(name, arg));

  await createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
