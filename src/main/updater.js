// بروزرسانی از GitHub Releases: آخرین ریلیز را می‌خواند، با نسخه‌ی فعلی مقایسه می‌کند و فایل exe را دانلود می‌کند
const { app, dialog, shell, net } = require('electron');
const fs = require('fs');
const path = require('path');

const HEADERS = { 'User-Agent': 'SnappPay-Flow-Inspector', Accept: 'application/vnd.github+json' };

function defaultRepo() {
  try {
    const r = require('../../package.json').repository;
    const url = typeof r === 'string' ? r : r && r.url;
    const m = /github\.com[/:]([^/]+\/[^/.]+)/.exec(url || '') || /^([\w.-]+\/[\w.-]+)$/.exec(url || '');
    return m ? m[1] : '';
  } catch { return ''; }
}

const parse = (v) => String(v).replace(/^v/i, '').split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
function isNewer(a, b) {   // a جدیدتر از b؟
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

async function fetchLatest(repo) {
  const r = await net.fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: HEADERS });
  if (r.status === 404) throw new Error('هنوز ریلیزی در این مخزن منتشر نشده (یا مخزن پابلیک نیست): ' + repo);
  if (!r.ok) throw new Error('پاسخ GitHub: HTTP ' + r.status);
  return r.json();
}

async function download(url, dest, onProgress) {
  const r = await net.fetch(url, { headers: { 'User-Agent': HEADERS['User-Agent'], Accept: 'application/octet-stream' }, redirect: 'follow' });
  if (!r.ok) throw new Error('دانلود ناموفق: HTTP ' + r.status);
  const total = Number(r.headers.get('content-length')) || 0; let got = 0;
  const out = fs.createWriteStream(dest);
  const reader = r.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      got += value.length; if (!out.write(value)) await new Promise((res) => out.once('drain', res));
      if (total && onProgress) onProgress(got / total);
    }
  } finally { await new Promise((res) => out.end(res)); }
}

// settingsRepo: مقدار تنظیمات (owner/repo)؛ اگر خالی بود از package.json خوانده می‌شود
async function checkAndUpdate(win, settingsRepo) {
  const repo = (settingsRepo || '').trim() || defaultRepo();
  const box = (o) => dialog.showMessageBox(win, { noLink: true, ...o });
  if (!repo || /YOUR_/i.test(repo)) { await box({ type: 'warning', message: 'مخزن GitHub مشخص نیست', detail: 'در ⚙ تنظیمات، «مخزن GitHub» را به شکل owner/repo وارد کنید.' }); return; }
  let rel;
  try { rel = await fetchLatest(repo); }
  catch (e) {
    const r = await box({ type: 'error', message: 'بررسی بروزرسانی ناموفق بود', detail: String(e.message || e) + '\n\n(اگر GitHub از اینترنت شما باز نمی‌شود، VPN/پروکسی سیستم را بررسی کنید؛ برنامه خودش از پروکسی استفاده نمی‌کند.)', buttons: ['باشه', 'باز کردن صفحه‌ی ریلیزها'], defaultId: 0 });
    if (r.response === 1) shell.openExternal(`https://github.com/${repo}/releases`);
    return;
  }
  const latest = String(rel.tag_name || '').replace(/^v/i, ''); const current = app.getVersion();
  if (!isNewer(latest, current)) { await box({ type: 'info', message: 'برنامه به‌روز است', detail: `نسخه‌ی فعلی: ${current}\nآخرین نسخه در GitHub: ${latest || '—'}` }); return; }
  const asset = (rel.assets || []).find((a) => /\.exe$/i.test(a.name));
  const notes = String(rel.body || '').slice(0, 800);
  const r = await box({
    type: 'question', message: `نسخه‌ی جدید ${latest} موجود است`, detail: `نسخه‌ی فعلی: ${current}\n\n${notes}`,
    buttons: asset ? ['دانلود', 'صفحه‌ی ریلیز', 'بعداً'] : ['صفحه‌ی ریلیز', 'بعداً'], defaultId: 0, cancelId: asset ? 2 : 1
  });
  const choice = asset ? ['download', 'page', 'later'][r.response] : ['page', 'later'][r.response];
  if (choice === 'page') return shell.openExternal(rel.html_url);
  if (choice !== 'download') return;
  const dest = path.join(app.getPath('downloads'), asset.name);
  try {
    win.setProgressBar(0);
    await download(asset.browser_download_url, dest, (p) => win.setProgressBar(p));
    win.setProgressBar(-1);
    shell.showItemInFolder(dest);
    await box({ type: 'info', message: 'دانلود کامل شد', detail: `${dest}\n\nبرنامه را ببندید و فایل جدید را اجرا کنید.` });
  } catch (e) {
    win.setProgressBar(-1);
    await box({ type: 'error', message: 'دانلود ناموفق بود', detail: String(e.message || e) });
  }
}

module.exports = { checkAndUpdate, isNewer, defaultRepo };
