// The same steps as ml/features.py, for the browser: readings in, reps and features out.
// ml/check_match.py proves the two agree. Change both together.
(function (root) {
  "use strict";
  const RATE = 50, WINDOW = 5 * RATE, MIN_TRAVEL = 0.14;
  const sum = (x) => x.reduce((a, b) => a + b, 0);
  const mean = (x) => sum(x) / x.length;
  const dot = (x, y) => x.reduce((s, v, i) => s + v * y[i], 0);
  function percentile(x, p) {
    const s = Float64Array.from(x).sort(), k = (s.length - 1) * p / 100, i = Math.floor(k);
    return s[i] + (k - i) * ((s[i + 1] ?? s[i]) - s[i]);
  }

  // The 40 bytes from the board, back into ten numbers.
  function fromPacket(buffer) {
    const view = new DataView(buffer);
    return Array.from({ length: 10 }, (_, i) => view.getFloat32(i * 4, true));
  }

  function describeReading([qi, qj, qk, qr, ax, ay, az, gx]) {
    const r00 = 1 - 2 * (qj * qj + qk * qk), r01 = 2 * (qi * qj - qk * qr), r02 = 2 * (qi * qk + qj * qr);
    const r10 = 2 * (qi * qj + qk * qr), r11 = 1 - 2 * (qi * qi + qk * qk), r12 = 2 * (qj * qk - qi * qr);
    const r20 = 2 * (qi * qk - qj * qr), r21 = 2 * (qj * qk + qi * qr), r22 = 1 - 2 * (qi * qi + qj * qj);
    const wx = r00 * ax + r01 * ay + r02 * az, wy = r10 * ax + r11 * ay + r12 * az;
    return {
      up: r20 * ax + r21 * ay + r22 * az,
      across: (-r10 * wx + r00 * wy) / Math.max(Math.hypot(r00, r10), 1e-6),
      turn: Math.atan2(r21, r22),
      tilt: Math.asin(Math.min(1, Math.max(-1, r20))),
      turn_speed: gx,
      shock: Math.hypot(ax, ay, az),
    };
  }

  function path(accel) {
    const level = (x) => {
      const m = mean(x), mid = (x.length - 1) / 2;
      let kx = 0, kk = 0;
      x.forEach((v, i) => { kx += (i - mid) * v; kk += (i - mid) ** 2; });
      return x.map((v, i) => v - m - (i - mid) * kx / kk);
    };
    const add = (x) => { let s = 0; return x.map((v) => (s += v) / RATE); };
    const m = mean(accel), speed = level(add(accel.map((v) => v - m)));
    return [speed, level(add(speed))];
  }
  const spread = (x) => percentile(x, 95) - percentile(x, 5);
  function together(x, y) {
    const mx = mean(x), my = mean(y);
    x = x.map((v) => v - mx); y = y.map((v) => v - my);
    return dot(x, y) / (Math.sqrt(dot(x, x) * dot(y, y)) + 1e-9);
  }

  function features(w) {
    const [speed, height] = path(w.up), drift = path(w.across)[1], deg = 180 / Math.PI;
    const low = percentile(height, 5), high = percentile(height, 95);
    const share = height.map((h) => (h - low) / Math.max(high - low, 1e-6));
    const m = mean(w.up);
    return [
      high - low, percentile(speed, 98), -percentile(speed, 2),
      share.filter((s) => s > .85).length / share.length, share.filter((s) => s < .15).length / share.length,
      spread(drift), spread(w.turn) * deg,
      Math.abs(together(w.turn, height)), Math.abs(together(drift, height)), together(w.turn, drift),
      Math.log1p(percentile(w.shock, 99)), Math.sqrt(mean(w.up.map((v) => (v - m) ** 2))),
      spread(w.tilt) * deg, Math.sqrt(mean(w.turn_speed.map((v) => v * v))),
    ];
  }

  // How likely each lift is, from one rep's features.
  function classify(x, model) {
    const z = x.map((v, i) => (v - model.mean[i]) / model.scale[i]);
    const score = model.weights.map((w, k) => dot(w, z) + model.bias[k]);
    const top = Math.max(...score), e = score.map((s) => Math.exp(s - top)), total = sum(e);
    return e.map((v) => v / total);
  }

  // Feed it readings one at a time; it calls onRep whenever a rep finishes.
  class Tracker {
    constructor({ onRep = () => {}, onStep = () => {} } = {}) {
      Object.assign(this, { onRep, onStep, slot: 0, held: [], start: null, lastTurn: null, steps: 0 });
      this.ch = { up: [], across: [], turn: [], tilt: [], turn_speed: [], shock: [] };
      Object.assign(this, { speed: 0, height: 0, bias: 0, low: 0, high: 0, goingUp: true, quiet: 0, reps: 0 });
    }
    add(t, reading) {
      this.start ??= t;
      const slot = Math.floor((t - this.start) * RATE + 1e-6);
      if (slot > this.slot && this.held.length) this.close(slot);
      const d = describeReading(reading);
      if (this.lastTurn !== null) d.turn += 2 * Math.PI * Math.round((this.lastTurn - d.turn) / (2 * Math.PI));
      this.lastTurn = d.turn;
      this.held.push(d);
    }
    // Average the readings in this fiftieth of a second. If the radio skipped some
    // slots, draw a straight line across the gap once the next one arrives.
    close(next) {
      const now = {};
      for (const k in this.ch) now[k] = k === "shock" ? Math.max(...this.held.map((d) => d[k])) : mean(this.held.map((d) => d[k]));
      const gap = this.last ? this.slot - this.lastSlot : 1;
      for (let g = 1; g <= gap; g++) {
        const step = {};
        for (const k in now) step[k] = g === gap ? now[k] : k === "shock" ? 0 : this.last[k] + (now[k] - this.last[k]) * g / gap;
        this.step(step);
      }
      this.last = now; this.lastSlot = this.slot; this.slot = next; this.held = [];
    }
    finish() { if (this.held.length) this.close(this.slot + 1); }
    step(now) {
      for (const k in this.ch) { this.ch[k].push(now[k]); if (this.ch[k].length > WINDOW) this.ch[k].shift(); }
      const a = now.up;
      this.quiet = Math.abs(a - this.bias) < .35 ? this.quiet + 1 : 0;
      if ((this.quiet > .3 * RATE && Math.abs(this.speed) < .25) || this.quiet > .8 * RATE) {
        this.bias = Math.min(.05, Math.max(-.05, this.bias + .05 * (a - this.bias)));
        this.speed *= .7;
      }
      this.speed = .995 * this.speed + (a - this.bias) / RATE;
      this.height += this.speed / RATE;
      let rep = false;
      if (this.goingUp) {
        this.low = Math.min(this.low, this.height);
        if (this.height - this.low >= MIN_TRAVEL && this.speed < .05) { rep = true; this.goingUp = false; this.high = this.height; }
      } else {
        this.high = Math.max(this.high, this.height);
        if (this.high - this.height >= MIN_TRAVEL) { this.goingUp = true; this.low = this.height; }
      }
      const at = this.steps++;
      this.onStep({ at, ...now, height: this.height, rep });
      if (rep) { this.reps++; this.onRep({ at, features: features(this.ch) }); }
    }
  }

  root.GimliPipeline = { RATE, fromPacket, classify, Tracker };
  if (typeof module !== "undefined") module.exports = root.GimliPipeline;
})(typeof self !== "undefined" ? self : globalThis);
