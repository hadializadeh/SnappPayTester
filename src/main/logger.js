const { EventEmitter } = require('events');

class Logger extends EventEmitter {
  constructor() { super(); this.entries = []; this.seq = 0; }
  add(e) {
    const entry = { id: ++this.seq, ts: Date.now(), ...e };
    this.entries.push(entry);
    if (this.entries.length > 3000) this.entries.shift();
    this.emit('add', entry);
    return entry;
  }
  update(id, patch) {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i].id === id) { Object.assign(this.entries[i], patch); this.emit('update', this.entries[i]); return; }
    }
  }
  clear() { this.entries = []; this.emit('clear'); }
}

function stepFromPath(p) {
  p = String(p || '').toLowerCase();
  if (p.includes('/oauth/token')) return 'oauth';
  if (p.includes('/eligible')) return 'eligible';
  if (p.includes('/payment/v1/token')) return 'token';
  for (const s of ['verify', 'settle', 'revert', 'cancel', 'status', 'update']) if (p.includes('/payment/v1/' + s)) return s;
  return 'other';
}

module.exports = { Logger, stepFromPath };
