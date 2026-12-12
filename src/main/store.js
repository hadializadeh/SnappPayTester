const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  demoHost: 'hematiangold.com',           // دامنه‌ای که اسنپ‌پی می‌شناسد؛ فروشگاه داخل برنامه روی همین دامنه سرو می‌شود
  snapppay: {
    baseUrl: 'https://api.snapppay.ir/',  // همیشه سرور واقعی اسنپ‌پی
    clientId: '', clientSecret: '', username: '', password: ''
  },
  updateRepo: '',                      // owner/repo در GitHub؛ خالی = از فیلد repository در package.json
  mock: false,                         // حالت شبیه‌ساز: وب‌سرویس‌ها و درگاه اسنپ‌پی شبیه‌سازی می‌شوند
  redact: false
};

function merge(a, b) {
  const out = { ...a };
  for (const k of Object.keys(b || {})) {
    out[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) ? merge(a[k] || {}, b[k]) : b[k];
  }
  return out;
}

class Store {
  constructor(dir) { this.file = path.join(dir, 'settings.json'); this.data = this.load(); }
  load() {
    try { return merge(DEFAULTS, JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
    catch { return merge(DEFAULTS, {}); }
  }
  get() { return this.data; }
  set(patch) {
    this.data = merge(this.data, patch);
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); } catch {}
    return this.data;
  }
}
module.exports = { Store, DEFAULTS };
