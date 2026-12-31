// The word water: rows of page text that get larger towards the viewer, moved
// by a few sine waves, by ripples, and by whatever floats in it.
const WORDS = `Harbor Reports turns shift logs into weekly summaries. Every plan starts with a 14 day trial. Plan Seats CSV export Audit log Free 3 Not included Team 25 Included Business Unlimited Included. The Team plan includes CSV export for reports created in the last 12 months. Exports are not available during the trial, even on the Team plan. Older reports can be exported only on the Business plan. Data is encrypted at rest. Business workspaces can choose a storage region. Free workspaces use the community forum. Team workspaces get replies within two working days. Business workspaces get a named contact. Welcome back. This is a short tour of Harbor Reports. To get your data out, open Reports and use the export button at the top right. The file lands in your downloads folder a moment later.`.split(' ');
const SERIF = '"Source Serif 4", Georgia, serif';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const mod = (a, n) => ((a % n) + n) % n;

class Water {
  constructor() { this.rows = []; this.ripples = []; this.lens = { x: 0, y: 0, r: 0, goal: 0 }; this.boat = { x: 0, y: 0, r: 0 }; }

  // top: the far edge. front: where the nearest row stands.
  layout(ctx, width, top, front, dpr) {
    this.width = width; this.top = top; this.front = front;
    this.rows = [];
    const near = clamp(width * 0.078, 54, 150), far = clamp(width * 0.0105, 10, 22);
    const grow = (near - far) / (front - top);
    let y = top + far, start = 0;
    while (y < front + near * 0.2) {
      const size = far + (y - top) * grow;
      ctx.font = `400 ${size.toFixed(1)}px ${SERIF}`;
      const space = size * 0.27, items = [];
      let x = 0, i = start;
      while (x < width + size * 7) {
        const word = WORDS[i++ % WORDS.length], w = ctx.measureText(word).width;
        // Near rows bend letter by letter, far rows word by word.
        if (size > 30) {
          let seen = '';
          for (const ch of word) { items.push([ch, x + ctx.measureText(seen).width]); seen += ch; }
        } else items.push([word, x]);
        x += w + space;
      }
      this.rows.push({ y, size, items, length: x, z: this.rows.length, depth: (y - top) / (front - top) });
      start = (start + 23) % WORDS.length;
      y += size * 0.98;
    }
    this.print(ctx, dpr);
  }

  // Every letter or word is printed once in ink. Drawing these prints is several
  // times faster than setting the text again for each frame.
  print(ctx, dpr) {
    const sheet = this.sheet || (this.sheet = document.createElement('canvas')), W = 4096, jobs = [];
    let x = 0, y = 0;
    for (const row of this.rows) {
      const seen = new Map(), pad = row.size * 0.12, h = Math.ceil(row.size * 1.4 * dpr);
      ctx.font = `400 ${row.size.toFixed(1)}px ${SERIF}`;
      for (const item of row.items) {
        let p = seen.get(item[0]);
        if (!p) {
          const w = Math.ceil((ctx.measureText(item[0]).width + pad * 2) * dpr);
          if (x + w > W) { x = 0; y += h + 2; }
          p = { x, y, w, h, cw: w / dpr, ch: h / dpr, pad };
          seen.set(item[0], p); jobs.push([row.size, item[0], p]);
          x += w + 2;
        }
        item[2] = p;
      }
      x = 0; y += h + 2;
    }
    sheet.width = W; sheet.height = y;
    const c = sheet.getContext('2d');
    c.fillStyle = '#14211f'; c.scale(dpr, dpr);
    for (const [size, text, p] of jobs) {
      c.font = `400 ${size.toFixed(1)}px ${SERIF}`;
      c.fillText(text, p.x / dpr + p.pad, p.y / dpr + size);
    }
  }

  // Height of the water, -1 to 1 or so, at a point and time.
  height(x, y, t, size, z) {
    const X = (x - this.width / 2) / size;
    let h = 0.5 * Math.sin(X * 0.34 + z * 0.95 - t * 1.25) + 0.32 * Math.sin(X * 0.62 - z * 0.5 + t * 0.9) + 0.18 * Math.sin(X * 1.3 + z + t * 1.7);
    for (const r of this.ripples) {
      const age = t - r.t, dx = x - r.x, dy = (y - r.y) * 2.6;
      const d = Math.sqrt(dx * dx + dy * dy), off = (d - age * r.speed) / r.width;
      if (off > -3 && off < 3) h += r.power * Math.exp(-off * off - age * 1.1) * Math.cos(off * 3);
    }
    return h;
  }
  rowAt(y) { return this.rows.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a), this.rows[0]); }

  ripple(x, y, t, power = 1, speed = 330, width = 60) {
    this.ripples.push({ x, y, t, power, speed, width });
    if (this.ripples.length > 14) this.ripples.shift();
  }

  draw(ctx, dpr, t, cam, viewH, still) {
    while (this.ripples.length && t - this.ripples[0].t > 4) this.ripples.shift();
    const lens = this.lens;
    lens.r += (lens.goal - lens.r) * 0.1;
    const { sheet } = this;
    for (const row of this.rows) {
      const sy = row.y - cam;
      if (sy < -row.size || sy > viewH + row.size * 1.5) continue;
      const { size, z } = row, amp = size * (0.17 + 0.2 * row.depth);
      const drift = still ? size * 2 : t * size * 0.16 + size * 2;
      for (const [text, x0, p] of row.items) {
        let x = mod(x0 - drift, row.length) - size * 5;
        if (x > this.width) continue;
        const h = this.height(x, row.y, t, size, z);
        const slope = (this.height(x + size * 0.5, row.y, t, size, z) - h) * 0.55;
        let y = sy - h * amp;
        // Still water moves round a disc without being squeezed.
        for (const o of [this.boat, lens]) {
          if (o.r <= 1) continue;
          const dx = x + (size > 30 ? size * 0.25 : text.length * size * 0.24) - o.x, dy = (y - size * 0.3 - o.y) * 1.35, d2 = dx * dx + dy * dy + 1, reach = o.r * 3.6;
          if (d2 < reach * reach) {
            const d = Math.sqrt(d2), k = (Math.sqrt(d2 + o.r * o.r) / d - 1) * (1 - d2 / (reach * reach));
            x += dx * k; y += (dy * k) / 1.35;
          }
        }
        // Pale in the trough of a wave, ink on its crest.
        ctx.globalAlpha = 0.34 + 0.66 * clamp(0.02 + row.depth * 0.26 + (h + 0.8) * 0.42);
        ctx.setTransform(dpr, -slope * dpr * 0.6, 0, dpr, x * dpr, y * dpr);
        ctx.drawImage(sheet, p.x, p.y, p.w, p.h, -p.pad, -size, p.cw, p.ch);
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

// A duck that floats in a Water, looks about, and paddles to where you point.
class Floater {
  constructor(svg, water) { this.duck = new Duck(rig(svg)); this.svg = svg; this.water = water; this.face = 1; this.x = null; this.next = 3; }
  step(t, dt) {
    const w = this.water, gap = this.goal - this.x;
    const speed = clamp(gap * 1.6, -210, 210);
    this.x += speed * dt;
    this.speed = speed;
    const want = Math.abs(gap) > 14 ? Math.sign(gap) : Math.sign(this.face) || 1;
    this.face += (want - this.face) * Math.min(1, dt * 9);
    if (Math.abs(speed) > 40 && t > (this.wake || 0)) { w.ripple(this.x - Math.sign(speed) * this.size * 0.2, this.y, t, 0.55, 150, 34); this.wake = t + 0.28; }
    const row = w.rowAt(this.y);
    this.bob = w.height(this.x, this.y, t, row.size, row.z);
    this.tilt = -(w.height(this.x + this.size * 0.3, this.y, t, row.size, row.z) - w.height(this.x - this.size * 0.3, this.y, t, row.size, row.z)) * 4;
    this.lift = -clamp(this.bob, -1.6, 1.6) * row.size * 0.22;
    if (t > this.next) this.next = t + 2.6 + ((t * 7.3) % 3);
    this.blink = this.next - t < 0.13 ? 1 : 0;
  }
}

function rig(svg) {
  const use = svg.querySelector('use');
  if (use) use.replaceWith(document.getElementById('duck-art').cloneNode(true));
  svg.querySelector('g').removeAttribute('id');
  return svg;
}
const place = (svg, size, x, y, face = 1, tilt = 0) => {
  svg.style.transform = `translate3d(${(x - size * 0.4).toFixed(1)}px, ${(y - size * 0.4).toFixed(1)}px, 0) scaleX(${face.toFixed(3)}) rotate(${tilt.toFixed(2)}deg)`;
};
// The ink line where a duck of this size meets the water.
function waterline(ctx, x, y, size, t, alpha = 1) {
  if (alpha <= 0) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#14211f'; ctx.lineWidth = Math.max(2, size * 0.0125); ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = -6.2; i <= 6.21; i += 0.4) ctx.lineTo(x + (i / 10) * size * 0.8, y + Math.sin(i * 0.9 + t * 2.2) * size * 0.0144);
  ctx.moveTo(x - size * 0.3, y + size * 0.05); ctx.lineTo(x - size * 0.05, y + size * 0.05);
  ctx.moveTo(x + size * 0.06, y + size * 0.05); ctx.lineTo(x + size * 0.16, y + size * 0.05);
  ctx.stroke();
  ctx.globalAlpha = 1;
}
// Everything above a wavy line at y, as a clip path. below: also show from there down.
function surfaceClip(width, x, y, half, t, below) {
  let d = `M-999 -999H${width + 999}V${y.toFixed(1)}`;
  for (let i = 10; i >= -10; i--) d += `L${(x + (i / 10) * half).toFixed(1)} ${(y + Math.sin(i * 0.9 + t * 2.2) * half * 0.018).toFixed(1)}`;
  d += `L-999 ${y.toFixed(1)}Z`;
  if (below != null) d += `M-999 ${below.toFixed(1)}H${width + 999}V9999H-999Z`;
  return `path("${d}")`;
}
