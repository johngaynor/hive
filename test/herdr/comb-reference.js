// comb-reference.js
// Reference for the 24-hour comb in the "Needs you" panel. Plain JavaScript, no dependencies: new Comb(canvas).
//
// REAL, keep as is: the lattice and how cells are handed out (grow, trim, pick), what each state looks like
// (compose), the blinking light (alarm), scrolling by whole lights (rows, off, scrollTo), the hour strip and the
// machines (end of compose), the palette, and the 110ms frame with nothing eased (run).
// SIMULATED, replace with hive's own data: the cards and how they move through stages (spawn and the card loop
// in tick), the merges per hour (this.hours), and which machine is busy (this.minis).
class Comb {
  constructor(canvas, opts) {
    opts = opts || {};
    this.GW = opts.gw || 245; this.GH = opts.gh || 57; this.PX = opts.px || 3;    // lights across, lights down, pixels per light (the light itself is one pixel less)
    this.L = Object.assign({ base: 55, side: 14, oy: 2, minis: 8 }, opts.layout);  // base: the hour strip's row. side: columns kept clear for the machines. oy: the lattice's first row. minis: machines drawn
    this.wanted = opts.cards == null ? 9 : opts.cards;                            // simulated cards in flight
    this.dayMinutes = opts.dayMinutes || 4;                                       // how long the simulated 24 hours last
    this.buf = new Uint8Array(this.GW * this.GH);
    /* 1-5: grey-5 to grey-1. 6-12: honey-dark, honey-shadow, honey-deep, honey, honey-light, honey-pale, honey-glint. 13: unreachable. 14: reachable. */
    this.P = ['', '#444444', '#585858', '#6c6c6c', '#949494', '#bcbcbc', '#875f00', '#af8700', '#d78700', '#ffaf00', '#ffd75f', '#ffd787', '#ffffd7', '#ff5f5f', '#00d700'];
    this.T = 0; this.scrollY = 0;
    this.init();
    for (let i = 0; i < 500; i++) this.tick();
    if (canvas) this.attach(canvas);
  }
  attach(canvas) {
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    canvas.width = this.GW * this.PX * dpr; canvas.height = this.GH * this.PX * dpr;
    this.ctx = canvas.getContext('2d');
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.paint();
    this.mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.onMq = () => this.run();
    if (this.mq && this.mq.addEventListener) this.mq.addEventListener('change', this.onMq);
    this.run();
  }
  /* px from the top of the comb, as a scroll container's scrollTop gives it */
  scrollTo(px) { this.scrollY = px; this.paint(); }
  /* what the page around the canvas needs: how tall to make the scroll area, and which cards that need you are out of view */
  status() {
    const off = this.off();
    let needs = 0, above = 0, below = 0;
    for (const c of this.cards) if (c.hold > 0) { const y = this.hex[c.h].cy - off; needs++; if (y < 0) above++; else if (y > this.LB) below++; }
    return { needs: needs, above: above, below: below, scrollHeight: this.rows() * this.PX, viewHeight: (this.LB + 1) * this.PX };
  }
  run() {
    cancelAnimationFrame(this.raf);
    if (!this.ctx || (this.mq && this.mq.matches)) return;
    let last = performance.now(), acc = 0;
    const loop = (now) => {
      acc += Math.min(500, now - last); last = now;
      let moved = false;
      while (acc >= 110) { acc -= 110; this.tick(); moved = true; }
      if (moved) this.paint();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }
  halt() {
    cancelAnimationFrame(this.raf);
    if (this.mq && this.onMq && this.mq.removeEventListener) this.mq.removeEventListener('change', this.onMq);
    this.ctx = null; this.el = null;
  }
  rng(seed) {
    let s = seed;
    return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  /* lim, when set, is the first row a light may not reach */
  put(x, y, v) { if (x >= 0 && x < this.GW && y >= 0 && y < (this.lim || this.GH)) { const i = y * this.GW + x; if (this.buf[i] < v) this.buf[i] = v; } }
  set(x, y, v) { if (x >= 0 && x < this.GW && y >= 0 && y < (this.lim || this.GH)) this.buf[y * this.GW + x] = v; }
  line(x0, y0, x1, y1, fn) {
    if (x1 < x0 || (x1 === x0 && y1 < y0)) { let t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; }
    const dx = x1 - x0, dy = Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx - dy, x = x0, y = y0;
    for (;;) {
      fn(x, y);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x++; }
      if (e2 < dx) { err += dx; y += sy; }
    }
  }
  /* A card that needs you: a square red light that blinks every 8 frames, with a dotted ring. */
  alarm(x, y, t0) {
    const T = this.T, on = ((T / 8) | 0) % 2 === 0;
    for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) this.set(x + dx, y + dy, on ? 13 : 3);
    const q = (T - t0) % 16;
    if (q < 6) { const R = 2 + q; for (let i = -R; i <= R + 1; i += 2) { this.put(x + i, y - R, 13); this.put(x + i, y + R + 1, 13); this.put(x - R, y + i, 13); this.put(x + R + 1, y + i, 13); } }
  }
  paint() {
    this.compose();
    const ctx = this.ctx, b = this.buf, GW = this.GW, GH = this.GH, px = this.PX; if (!ctx) return;
    ctx.clearRect(0, 0, GW * px, GH * px);
    let cur = 0;
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const v = b[y * GW + x];
      if (v) { if (v !== cur) { ctx.fillStyle = this.P[v]; cur = v; } ctx.fillRect(x * px, y * px, px - 1, px - 1); }
    }
  }
  /* How many frames one hour lasts here. The real view would run on the wall clock. */
  perHour() { return this.dayMinutes * 60 / 0.11 / 24; }
  init() {
    const r = this.rnd = this.rng(77), L = this.L;
    this.LB = L.base - 8;
    this.D = [50, 130, 130, 75, 60];
    this.hex = []; this.rowsN = 0; this.order = []; this.jit = this.rng(5);
    this.cards = []; this.rip = [];
    this.hours = new Array(24).fill(0); this.clock = 0;
    this.minis = new Array(L.minis).fill(null);
    this.scrollY = this.scrollY || 0;
    this.grow();
    const n = this.wanted;
    for (let i = 0; i < n; i++) { const c = this.spawn(); c.s = r() * 5 | 0; c.tot = this.D[c.s]; c.dwell = 1 + (c.tot * r() | 0); this.cards.push(c); }
    const lead = Math.round(this.perHour() * 26);
    for (let i = 0; i < lead; i++) this.tick();
    const c = this.cards[0];
    if (c) { c.s = 3; c.tot = 75; c.dwell = 1; c.gate = false; c.hold = 640; c.t0 = this.T; }
  }
  /* The lattice grows a row at a time. Rows inside the window fill from the middle out; rows below it fill in order and are reached by scrolling. */
  grow() {
    const GW = this.GW, L = this.L, LB = this.LB, H = this.hex, cx0 = Math.round((GW - 1) / 2), cy0 = Math.round(LB / 2);
    do {
      const rr = this.rowsN++, cy = rr * 9 + L.oy, inside = cy + 6 <= LB - 1;
      for (let cc = 0; cc * 10 < GW + 14; cc++) {
        const cx = cc * 10 + (rr % 2 ? 5 : 0) - 2;
        const V = [[cx, cy - 6], [cx + 5, cy - 3], [cx + 5, cy + 3], [cx, cy + 6], [cx - 5, cy + 3], [cx - 5, cy - 3]];
        const edge = [];
        for (let i = 0; i < 6; i++) { const p = V[i], q = V[(i + 1) % 6]; this.line(p[0], p[1], q[0], q[1], (x, y) => edge.push([x, y])); }
        const rows = [];
        for (let dy = 5; dy > -6; dy--) {
          let lo = -9, hi = 9;
          for (const e of edge) if (e[1] === cy + dy) { const d = e[0] - cx; if (d < 0 && d > lo) lo = d; if (d > 0 && d < hi) hi = d; }
          rows.push([cy + dy, cx + lo + 1, cx + hi - 1]);
        }
        const vis = !L.side || (cx - 5 >= L.side && cx + 5 <= GW - 1 - L.side);
        const ok = vis && cx - 5 >= 2 && cx + 5 <= GW - 3 && cy - 6 >= 2;
        const d = inside ? Math.hypot((cx - cx0) / 1.75, cy - cy0) + this.jit() * 7 : 1000 + cy * 10 + Math.abs(cx - cx0) / 10;
        H.push({ cx: cx, cy: cy, rr: rr, edge: edge, rows: rows, state: 0, cap: 0, flash: -99, ok: ok, vis: vis, d: d });
      }
    } while (this.rowsN * 9 + L.oy + 6 <= LB - 1);
    this.order = H.map((h, i) => i).filter((i) => H[i].ok).sort((p, q) => H[p].d - H[q].d);
  }
  /* Rows below the window go again once the last cell in them has emptied. */
  trim() {
    const H = this.hex, L = this.L;
    let cut = false;
    while ((this.rowsN - 1) * 9 + L.oy + 6 > this.LB - 1) {
      const rr = this.rowsN - 1;
      if (H.some((h) => h.rr === rr && h.state)) break;
      while (H.length && H[H.length - 1].rr === rr) H.pop();
      this.rowsN--; cut = true;
    }
    if (cut) this.order = this.order.filter((i) => i < H.length);
  }
  pick() {
    const H = this.hex;
    for (const i of this.order) if (!H[i].state) return i;
    this.grow();
    for (const i of this.order) if (!H[i].state) return i;
    return -1;
  }
  spawn() {
    const r = this.rnd, i = this.pick();
    this.hex[i].state = 1;
    const pending = this.cards.some((c) => c.gate || c.hold > 0);
    const tot = this.D[0] * (0.8 + r() * 0.4) | 0;
    return { h: i, s: 0, tot: tot, dwell: tot, gate: !pending && r() < 0.35, hold: 0, t0: 0 };
  }
  tick() {
    const T = ++this.T, r = this.rnd, want = this.wanted, day = this.perHour() * 24;
    this.clock += 1 / this.perHour();
    if (this.clock >= 1) { this.clock -= 1; this.hours.shift(); this.hours.push(0); }
    for (const h of this.hex) if (h.state === 2 && T - h.cap >= day) h.state = 0;
    this.cards = this.cards.filter((c) => !c.dead);
    while (this.cards.length > want) this.hex[this.cards.pop().h].state = 0;
    if (this.cards.length < want && T % 10 === 0) this.cards.push(this.spawn());
    if (T % 20 === 0) this.trim();
    for (const c of this.cards) {
      if (c.hold > 0) { c.hold--; continue; }
      if (--c.dwell > 0) continue;
      if (c.s === 3 && c.gate) { c.gate = false; c.hold = 70 + (r() * 90 | 0); c.t0 = T; c.dwell = 1; continue; }
      const h = this.hex[c.h];
      c.s++;
      if (c.s > 4) { c.dead = true; h.state = 2; h.cap = T; h.flash = T; this.hours[23]++; this.rip.push({ x: h.cx, y: h.cy, t: T, big: true }); }
      else { c.tot = c.dwell = this.D[c.s] * (0.8 + r() * 0.4) | 0; this.rip.push({ x: h.cx, y: h.cy, t: T, big: false }); }
    }
    this.rip = this.rip.filter((q) => T - q.t < 16);
    /* a card's tests run on a machine: it takes a free one, or waits its turn */
    const M = this.minis;
    for (let i = 0; i < M.length; i++) { const c = M[i]; if (c && (c.dead || c.s !== 2 || this.cards.indexOf(c) < 0)) M[i] = null; }
    for (const c of this.cards) if (c.s === 2 && !c.dead && M.indexOf(c) < 0) { const i = M.indexOf(null); if (i >= 0) M[i] = c; }
  }
  /* Scrolling moves the comb by whole lights. rows() is how tall the comb is; off() is how far down the window sits. */
  rows() { return Math.max(this.LB + 1, (this.rowsN - 1) * 9 + this.L.oy + 9); }
  off() { return Math.max(0, Math.min(this.rows() - this.LB - 1, Math.round((this.scrollY || 0) / this.PX))); }
  compose() {
    const T = this.T, H = this.hex, L = this.L, GW = this.GW, LB = this.LB, off = this.off(), fresh = this.perHour(), last = fresh * 23;
    this.buf.fill(0);
    this.lim = LB + 1;
    for (const h of H) {
      const y = h.cy - off;
      if (!h.vis || y < -7 || y > LB + 7) continue;
      let ov = h.state !== 2 ? 1 : T - h.cap > last ? 3 : 8;
      for (const q of this.rip) {
        const d = Math.hypot(h.cx - q.x, h.cy - q.y) / 10, a = (T - q.t) * 0.9;
        if (d > 0.5 && Math.abs(d - a) < 0.6) ov = Math.max(ov, q.big ? (a < 5 ? 9 : 8) : (a < 4 ? 4 : a < 9 ? 3 : 2));
      }
      for (const e of h.edge) this.put(e[0], e[1] - off, ov);
    }
    for (const h of H) {
      if (h.state !== 2) continue;
      const age = T - h.cap, v = T - h.flash < 4 ? 12 : age < fresh ? 7 : age > last ? 2 : 6;
      for (const rw of h.rows) for (let x = rw[1]; x <= rw[2]; x++) this.set(x, rw[0] - off, v);
    }
    for (const c of this.cards) {
      const h = H[c.h], frac = (c.s + 1 - c.dwell / c.tot) / 5, n = Math.max(1, Math.min(11, Math.round(frac * 11)));
      for (let k = 0; k < n; k++) {
        const rw = h.rows[k], top = k === n - 1;
        for (let x = rw[1]; x <= rw[2]; x++) this.set(x, rw[0] - off, top ? (c.s === 2 && ((T >> 2) + x) % 3 === 0 ? 12 : 11) : k < n * 0.45 ? 8 : 9);
      }
      const v = c.hold > 0 ? (((T / 8) | 0) % 2 === 0 ? 13 : 3) : 9;
      for (const e of h.edge) this.set(e[0], e[1] - off, v);
      if (c.hold > 0) this.alarm(h.cx - 1, h.cy - 1 - off, c.t0);
    }
    this.lim = 0;
    /* the last 24 hours, oldest on the left: a bar per merge, grey for the hour about to roll off */
    const sp = Math.floor((GW - 16) / 24), sx = Math.floor((GW - (24 * sp - 1)) / 2);
    for (let h = 0; h < 24; h++) {
      const x0 = sx + h * sp, now = h === 23, out = h === 0, n = Math.min(5, this.hours[h]);
      const v = now ? (((T / 8) | 0) % 2 ? 9 : 7) : out ? 2 : 7, bar = now ? 9 : out ? 3 : 8;
      for (let x = 0; x < sp - 1; x++) { this.set(x0 + x, L.base, v); for (let k = 0; k < n; k++) this.set(x0 + x, L.base - 1 - k, bar); }
    }
    /* the rented machines either side: honey while one runs a card's tests, grey when idle, a green light while it answers */
    const seat = [2, 5, 0, 7, 3, 4, 1, 6];
    for (let i = 0; i < this.minis.length; i++) {
      const x = i < 4 ? 1 : GW - 10, y = 3 + (i % 4) * 11, busy = !!this.minis[seat[i]], body = busy ? [11, 9, 8] : [5, 4, 3];
      for (let k = 0; k < 3; k++) for (let dx = 0; dx < 9; dx++) this.set(x + dx, y + k, body[k]);
      this.set(x + 8, y + 1, 14);
      this.set(x + 1, y + 3, busy ? 7 : 2); this.set(x + 7, y + 3, busy ? 7 : 2);
    }
  }
}
export default Comb;
