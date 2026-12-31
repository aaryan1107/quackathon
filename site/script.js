const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// ---------------------------------------------------------------- example
// The chosen question decides what is marked in the sources and which outcome
// is shown. Without this script the page shows every outcome and marks the
// first question.
const example = document.getElementById('example');
const radios = $$('input[name="q"]', example);

function show(question) {
  for (const el of $$('.sources .m', example)) el.classList.toggle('on', el.dataset.for === question);
  for (const el of $$('.note[data-for]', example)) el.hidden = el.dataset.for !== question;
  for (const sheet of $$('.sheet', example)) {
    const marked = $$('.m.on', sheet).length;
    $('.state', sheet).textContent = `Read to the end. ${marked ? `${marked} ${marked === 1 ? 'passage' : 'passages'} marked.` : 'Nothing marked for this question.'}`;
  }
  for (const el of $$('[data-outcome]', example)) el.classList.toggle('show', el.dataset.outcome === question);
}
const fetcher = $('.fetcher');
for (const radio of radios) {
  radio.addEventListener('change', () => {
    show(radio.value);
    fetcher.classList.remove('go');
    void fetcher.getBoundingClientRect();
    fetcher.classList.add('go');
    // On wide screens the questions stay in view beside the sources, so bring
    // the marked sentence into view too if it is off the screen.
    if (matchMedia('(min-width: 1000px)').matches) $('.sources .m.on', example)?.scrollIntoView({ block: 'nearest' });
  });
}
// A browser may restore an earlier choice after a reload.
const restore = () => show(radios.find((radio) => radio.checked).value);
restore();
window.addEventListener('pageshow', restore);

// ---------------------------------------------------------------- copy
const copy = document.getElementById('copy');
const status = document.getElementById('copy-status');
const commands = document.getElementById('commands');
const commandText = commands.textContent;
copy.hidden = false;
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(commandText + '\n');
    status.textContent = 'Copied.';
    const pre = commands.parentElement;
    pre.classList.remove('wave');
    void pre.offsetWidth;
    pre.classList.add('wave');
  } catch {
    getSelection().selectAllChildren(commands);
    status.textContent = 'The commands are selected. Copy them with your keyboard.';
  }
});
commands.replaceChildren(...commandText.split('\n').map((line, i) => {
  const span = document.createElement('span');
  span.className = 'l';
  span.style.setProperty('--i', i);
  span.textContent = line + '\n';
  return span;
}));

// ---------------------------------------------------------------- helpers
// Split the text of an element into words that can move on their own.
function words(el, cls = '') {
  const out = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [];
  while (walk.nextNode()) nodes.push(walk.currentNode);
  for (const node of nodes) {
    const parts = node.textContent.match(/\S+\s*/g);
    if (!parts) continue;
    node.replaceWith(...parts.map((word) => {
      const span = document.createElement('span');
      span.className = `w ${cls}`;
      span.textContent = word.replace(/\s+/g, ' ');
      out.push(span);
      return span;
    }));
  }
  // A divider belongs to the word before it, so the marker has no gaps.
  for (const bar of $$('i', el)) bar.previousElementSibling?.append(bar);
  return out;
}
function fit(canvas) {
  const dpr = Math.min(devicePixelRatio || 1, 2), w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
  if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
  return { w, h, dpr };
}
// Follow points [at, value] with smooth joins.
function along(points, at) {
  if (at <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (at <= points[i][0]) { const [a, va] = points[i - 1], [b, vb] = points[i]; return lerp(va, vb, ease((at - a) / (b - a || 1))); }
  }
  return points.at(-1)[1];
}
// Let the pointer play with a Water and its duck. area() says where water is.
function play(el, water, floater, area) {
  let last = null;
  const at = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  el.addEventListener('pointermove', (e) => {
    const [x, y] = at(e);
    if (!area(y)) { water.lens.goal = 0; last = null; return; }
    if (!last) { water.lens.x = x; water.lens.y = y; }
    water.lens.x = x; water.lens.y = y;
    water.lens.goal = 20 + 46 * clamp((y - water.top + scene.cam) / (water.front - water.top));
    if (!last || Math.hypot(x - last[0], y - last[1]) > 70) {
      water.ripple(x, y + (el === sea ? scene.cam : 0), now(), 0.5, 260, 44);
      last = [x, y];
    }
  });
  const stop = () => { water.lens.goal = 0; last = null; };
  el.addEventListener('pointerleave', stop);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('click', (e) => {
    const [x, y] = at(e);
    if (!area(y) || e.target.closest('a')) return;
    water.ripple(x, y + (el === sea ? scene.cam : 0), now(), 1.7, 360, 70);
    floater.goal = clamp(x, floater.size * 0.5, water.width - floater.size * 0.62);
    stop();
  });
}
const now = () => performance.now() / 1000;

// ---------------------------------------------------------------- surface, dive, catch
const sea = $('.sea'), stage = $('.stage', sea), canvas = $('.water', sea), ctx = canvas.getContext('2d');
const sky = $('.sky'), page = $('.page'), caught = $('.catch'), swim = $('.swim', sea);
const water = new Water(), diver = new Floater($('.diver'), water);
const scene = { cam: 0, s: 0 };
const BANDS = ['#e4ecea', '#b7cbc6', '#1f5a50', '#0f3a34', '#081a18'];

for (const b of $$('b', page)) words(b, 'y');
for (const s of $$('s', page)) words(s, 'x');
for (const p of $$('p', page)) if (!$('.w', p)) words(p);
for (const b of $$('b', caught)) words(b, 'y lit');
const pageWords = $$('.w', page).map((el) => ({ el, moved: false }));
const labels = $$('.q, .lab', caught);
const strips = $$('[data-from]', caught).map((el) => ({ el, from: $(`[data-catch="${el.dataset.from}"]`, page) }));

function measureSea() {
  const v = scene;
  const { w, h, dpr } = fit(canvas);
  Object.assign(v, { w, h, dpr });
  v.duck = clamp(w * 0.225, 150, 400);
  stage.style.setProperty('--duck', `${v.duck}px`);
  v.top = Math.max(sky.offsetHeight + h * 0.02, h * 0.42);
  v.front = Math.max(h * 1.06, v.top + 220);
  water.layout(ctx, w, v.top, v.front, dpr);
  v.float = lerp(v.top, v.front, w < 720 ? 0.5 : 0.47);
  diver.size = v.duck; diver.y = v.float;
  if (diver.x == null || diver.x > w) { diver.x = w * (w < 720 ? 0.6 : 0.7); }
  diver.goal = diver.x;

  v.pageTop = v.front + h * 0.02;
  page.style.top = `${v.pageTop}px`;
  for (const { el } of pageWords) el.style.transform = '';
  for (const it of pageWords) {
    let x = 0, y = 0, n = it.el;
    while (n && n !== page) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    it.w = it.el.offsetWidth; it.h = it.el.offsetHeight;
    it.x = x + it.w / 2; it.y = y + it.h / 2 + v.pageTop;
    it.kind = it.el.classList.contains('y') ? 1 : it.el.classList.contains('x') ? 2 : 0;
  }
  v.edges = $$('.layer', page).map((el) => v.pageTop + el.offsetTop);
  const down = (el, root = page) => { let y = 0; for (let n = el; n && n !== root; n = n.offsetParent) y += n.offsetTop; return y; };
  const trapY = v.pageTop + down($('.trap', page));
  v.trapY = trapY;
  v.bottom = trapY - h * 0.42;
  v.dive = v.bottom / 1.3;
  v.rise = h * 0.95;
  v.hold = h * 0.3;
  sea.style.height = `${h + v.dive + v.rise + v.hold}px`;

  // Where the caught sentences settle, and the surface under them.
  const line = clamp(caught.offsetHeight + h * 0.15, h * 0.52, h * 0.76);
  v.catchY = (line - caught.offsetHeight) * 0.46;
  caught.style.top = `${v.catchY}px`;
  v.up = v.top - line;
  for (const s of strips) {
    s.world = v.pageTop + down(s.from);
    s.home = v.catchY + down(s.el, caught);
  }
  // The duck's way down: how far across it is at each depth.
  const row = (sel, i = 0) => v.pageTop + down($$(sel, page)[i]);
  const small = w < 720;
  v.path = [
    [v.float, null],
    [v.pageTop + 40, small ? 0.8 : 0.82],
    [row('.l1 .t'), small ? 0.8 : 0.72],
    [row('.l1 .ln', 2), small ? 0.55 : 0.5],
    [row('.l2 .t'), 0.8],
    [row('.l3 .ln', 0), small ? 0.8 : 0.66],
    [row('.l3 .ln', 3), small ? 0.42 : 0.3],
    [row('.l3 .t'), small ? 0.3 : 0.22],
    [row('.l3 .ln', 5), small ? 0.6 : 0.5],
    [row('.l3 .ln', 7), small ? 0.7 : 0.62],
    [row('.l4 .t', 0), 0.78],
    [row('.l4 .ln', 1), small ? 0.6 : 0.55],
    [row('.l5'), small ? 0.8 : 0.76],
    [trapY, small ? 0.84 : 0.82],
    [trapY + h * 0.3, 0.86],
  ];
  v.seen = -1;
}

// The camera goes at the speed of the page at first, then a little faster.
function camera(s) {
  const v = scene;
  if (s <= v.dive) {
    const u = s / v.dive, a = v.dive, b = v.dive * 0.7;
    return a * (u ** 3 - 2 * u * u + u) + v.bottom * (3 * u * u - 2 * u ** 3) + b * (u ** 3 - u * u);
  }
  const u = clamp((s - v.dive) / v.rise);
  return lerp(v.bottom, v.up, ease(u));
}

let dirSmooth = 1, tiltSmooth = 0, turn = 1, wasUnder = false, bubbles = [], nextBubble = 0;

function drawSea(t, dt, scroll) {
  const v = scene;
  v.s += (scroll - v.s) * (1 - Math.exp(-dt * 11));
  if (Math.abs(scroll - v.s) < 0.3) v.s = scroll;
  const s = v.s, cam = camera(s);
  const moved = cam - v.cam;
  v.cam = cam;
  const { w, h, dpr } = v;
  const rising = s > v.dive, up = clamp((s - v.dive) / v.rise);

  // Light and layers
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  const first = v.edges[0];
  for (let i = 0; i < BANDS.length; i++) {
    const y = v.edges[i] - cam;
    if (y > h + 30) break;
    if (i + 1 < BANDS.length && v.edges[i + 1] - cam < -30) continue;
    ctx.fillStyle = BANDS[i];
    ctx.beginPath();
    ctx.moveTo(0, h + 40);
    for (let x = 0; x <= w + 24; x += 24) ctx.lineTo(x, y + Math.sin(x * 0.006 + t * 0.7 + i * 2) * 10 + Math.sin(x * 0.013 - t * 0.5 + i) * 5);
    ctx.lineTo(w + 24, h + 40);
    ctx.fill();
  }
  Object.assign(water.boat, { x: diver.x, y: v.float - cam - v.duck * 0.12, r: v.duck * 0.3 * (1 - clamp((s - h * 0.1) / (h * 0.12)) + (rising ? ease((up - 0.75) / 0.2) : 0)) });
  if (v.front - cam > -60 && v.top - cam < h) water.draw(ctx, dpr, t, cam, h);

  // Headline and page
  const skyOn = cam < sky.offsetHeight + 80 && !rising;
  sky.style.visibility = skyOn ? '' : 'hidden';
  if (skyOn) sky.style.transform = `translate3d(0, ${(-cam).toFixed(1)}px, 0)`;
  const fade = rising ? clamp(1 - up / 0.22) : 1;
  const pageOn = v.pageTop - cam < h && fade > 0;
  page.style.visibility = pageOn ? 'visible' : 'hidden';
  page.style.opacity = fade;
  page.style.transform = `translate3d(0, ${(-cam).toFixed(1)}px, 0)`;

  // The duck
  diver.step(t, dt);
  const quick = clamp(s / (h * 0.16));                 // from floating to head down
  let x, y, pose, tilt, face, under;
  const line = v.float - cam + diver.lift;             // the surface where it floats
  if (!rising) {
    const ys = along([[0, v.float / h], [h * 0.14, v.float / h - 0.02], [h * 0.34, 0.86], [h * 0.75, 0.6], [h * 1.2, 0.46], [v.dive, 0.46]], s) * h;
    y = Math.max(ys, line);
    const world = y + cam;
    v.path[0][1] = diver.x / w;
    x = along(v.path, world) * w;
    const ahead = (along(v.path, world + 30) * w - x) / 30;
    if (Math.abs(ahead) > 0.12 && quick >= 1) turn = Math.sign(ahead) * (dirSmooth > 0 ? 1 : -1);
    if (quick < 1) turn = Math.sign(diver.face) || 1;
    const level = 90 - clamp(Math.abs(ahead) * 38, 22, 80);
    pose = ease(quick * 1.4);
    tilt = lerp(diver.tilt, level, ease(quick));
    under = quick > 0.25;
    // At the bottom it levels out and looks up.
    const end = ease((s - v.dive + h * 0.3) / (h * 0.3));
    tilt = lerp(tilt, -30, end);
  } else {
    const rest = v.float - v.up;
    const ys = along([[0, 0.46 * h], [0.3, Math.min(rest + v.duck * 0.42, h * 0.78)], [1, rest - v.duck * 0.14]], up);
    const pop = clamp((ys - line) / (v.duck * 0.75));  // depth below the surface
    y = Math.max(ys, line);
    x = lerp(0.86, w < 720 ? 0.7 : 0.8, ease(up)) * w;
    diver.x = diver.goal = up > 0.98 ? diver.x : x;
    if (up > 0.98) x = diver.x;
    turn = up > 0.98 ? Math.sign(diver.face) || 1 : 1;
    pose = ease(pop * 1.3);
    tilt = lerp(diver.tilt, -58, ease(pop * 1.2));
    under = pop > 0.05;
  }
  dirSmooth += ((moved < -0.4 && !rising ? -1 : moved > 0.4 || rising ? 1 : dirSmooth) - dirSmooth) * Math.min(1, dt * 7);
  if (under && !rising) tilt *= dirSmooth;
  tiltSmooth += (tilt - tiltSmooth) * Math.min(1, dt * 14);
  diver.shown = (diver.shown ?? 1) + (turn - (diver.shown ?? 1)) * Math.min(1, dt * 10);
  face = quick < 0.5 && !rising ? diver.face : diver.shown;
  const speed = Math.min(1, Math.abs(moved) / 9);
  diver.duck.pose(pose, { blink: diver.blink, kick: under ? Math.sin(t * 13) * (0.25 + 0.75 * speed) : Math.sin(t * 9) * Math.min(1, Math.abs(diver.speed) / 60), nod: under ? 0 : Math.sin(t * 1.1) * 2.5 });
  place(diver.svg, v.duck, x, y, face, tiltSmooth);
  diver.svg.classList.toggle('deep', y + cam > v.edges[2] - v.duck * 0.1 && y > v.edges[2] - cam);
  if (under !== wasUnder) {
    water.ripple(x, v.float, t, 2.6, 420, 80);
    water.ripple(x, v.float, t + 0.12, 1.6, 300, 60);
    wasUnder = under;
  }
  waterline(ctx, x, line + v.duck * 0.035, v.duck, t, rising ? ease((up - 0.9) / 0.08) : 1 - clamp(s / (h * 0.14)));
  // It goes in behind the words and shows again below the water's edge.
  swim.style.clipPath = line > -v.duck && line < h + v.duck
    ? surfaceClip(w, x, line + v.duck * 0.035, v.duck * 0.8, t, rising ? (up > 0.6 ? Math.max(first - cam, line + v.duck) : first - cam) : first - cam + 4) : 'none';
  if (rising && up < 0.6) swim.style.clipPath = 'none';

  // Air: small letters o from its bill
  if (under && t > nextBubble && y + cam > first) {
    bubbles.push({ x: x + Math.sign(face) * v.duck * 0.3 * Math.cos(tiltSmooth / 57), y: y + cam + v.duck * 0.3 * Math.sin(tiltSmooth / 57), t, size: v.duck * (0.06 + 0.07 * ((t * 7.7) % 1)) });
    nextBubble = t + (speed > 0.1 ? 0.16 : 0.7);
    if (bubbles.length > 26) bubbles.shift();
  }
  for (const b of bubbles) {
    const age = t - b.t, by = b.y - age * 95 - cam;
    if (by < first - cam || by < -20 || by > h || age > 4) continue;
    ctx.font = `400 ${b.size.toFixed(0)}px ${SERIF}`;
    ctx.fillStyle = b.y - age * 95 > v.edges[2] ? '#7fa59d' : '#4c6b65';
    ctx.fillText('o', b.x + Math.sin(age * 5 + b.size) * 6, by);
  }

  // Words make way for the duck. The useful ones light up and stay lit.
  if (pageOn) {
    const R = v.duck * 0.25, reach = R * 4.4, wide = reach * 1.75, dy0 = y + cam;
    const turned = tiltSmooth / 57.3, ca = Math.cos(turned) * Math.sign(face || 1), sa = Math.sin(turned);
    const out = under && y > first - cam - v.duck * 0.3 ? 1 : 0;
    const sink = clamp((s - (v.dive - h * 0.26)) / (h * 0.44));
    for (let i = 0; i < pageWords.length; i++) {
      const it = pageWords[i];
      const ry = it.y - dy0;
      if (it.kind === 1) {
        const lit = rising || ry < v.duck * 0.12 + (it.x - x) * 0.05 * turn;
        if (lit !== it.lit) { it.el.classList.toggle('lit', lit); it.lit = lit; }
      }
      let mx = 0, my = 0, rot = 0, near = false;
      if (it.kind === 2) {
        const cut = sink > 0.02;
        if (cut !== it.cut) { it.el.style.transitionDelay = `${(i % 14) * 25}ms`; it.el.classList.toggle('cut', cut); it.cut = cut; }
        const f = clamp((sink - 0.3 - ((i * 37) % 11) * 0.022) / 0.5);
        if (f > 0) { near = true; my = f * f * h * 0.72; mx = Math.sin(f * 5 + i) * 26 * f; rot = f * (((i * 53) % 90) - 45); }
        const o = 1 - clamp((f - 0.45) / 0.5);
        if (o !== it.o) { it.el.style.opacity = o; it.o = o; }
      } else if (out && Math.abs(ry) < wide) {
        // Distance along the duck counts for less than distance across it.
        const ex = it.x - x, a = (ex * ca + ry * sa) / 1.75, c = ry * ca - ex * sa, d2 = a * a + c * c + 4;
        if (d2 < reach * reach) {
          near = true;
          const d = Math.sqrt(d2), k = (Math.sqrt(d2 + R * R) / d - 1) * (1 - d2 / (reach * reach)) * ease((reach - d) / (reach * 0.7));
          mx = (a * 1.75 * ca - c * sa) * k; my = (a * 1.75 * sa + c * ca) * k; rot = clamp(mx * 0.05, -9, 9) * Math.sign(ry || 1);
        }
      }
      if (near) { it.el.style.transform = `translate(${mx.toFixed(1)}px,${my.toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`; it.moved = true; }
      else if (it.moved) { it.el.style.transform = ''; it.moved = false; }
    }
  }

  // The sentences come up with the duck and settle on the clean page.
  if (rising !== v.wasRising) {
    caught.style.visibility = rising ? 'visible' : 'hidden';
    for (const { from } of strips) from.style.visibility = rising ? 'hidden' : '';
    v.wasRising = rising;
  }
  if (rising) {
    for (const it of strips) {
      const from = it.world - cam - it.home, k = h * 0.09;   // below 0: still on its way down the screen
      const d = from < -k ? from : from > k ? 0 : -((k - from) ** 2) / (4 * k);
      it.el.style.transform = `translate3d(0, ${d.toFixed(1)}px, 0)`;
    }
    for (const el of labels) {
      const o = ease((v.top - cam - v.catchY - el.offsetTop - el.offsetHeight) / 44);
      el.style.opacity = o; el.style.transform = `translate3d(0, ${((1 - o) * 26).toFixed(1)}px, 0)`;
    }
  }
}

// ---------------------------------------------------------------- measure
const scale = $('.scale'), lines = $('.lines'), lctx = lines.getContext('2d'), count = $('.count'), number = $('.n', count);
const counterDuck = new Duck(rig($('.counter')));
const KEEP = new Set([6, 7, 8, 9, 19, 20, 27, 28, 29, 30, 31, 44, 45, 46, 47]);   // the same 15 as in the still picture
const LINES = Array.from({ length: 55 }, (_, i) => {
  const dashes = [];
  for (let x = 0, k = i * 7; x < 1; k++) { const w = WORDS[k % WORDS.length].length * 0.0125 + 0.006; dashes.push([x, Math.min(w, 1 - x)]); x += w + 0.011; }
  return { keep: KEEP.has(i), dashes, turn: ((i * 29) % 55) / 55 };
});
[...KEEP].forEach((i, n) => { LINES[i].slot = n; });
const measure = { p: 0 };
function measureLines() {
  const { w, h, dpr } = fit(lines);
  const small = w < 900;
  Object.assign(measure, { w, h, dpr, small, duck: small ? 104 : clamp(w * 0.12, 130, 220) });
  scale.style.height = `${h * 2.6}px`;
  $('.stage', scale).style.setProperty('--duck', `${measure.duck}px`);
  const cap = $('figcaption', scale), box = cap.getBoundingClientRect(), base = $('.stage', scale).getBoundingClientRect();
  measure.left = small ? parseFloat(getComputedStyle(cap).left) : Math.max(w * 0.56, count.offsetLeft + parseFloat(getComputedStyle(number).fontSize) * 2.7);
  measure.top = small ? box.bottom - base.top + 26 : h * 0.07;
  measure.right = small ? w - measure.left : w + 10;
  measure.end = small ? h - 20 : h * 0.95;
}
function drawLines(t, dt, scroll) {
  const m = measure, { w, h, dpr } = m;
  const goal = clamp(scroll / (h * 1.6));
  m.p += (goal - m.p) * (1 - Math.exp(-dt * 10));
  const p = m.p, pitch = (m.end - m.top) / 55, bar = Math.max(2.5, pitch * 0.42), W = m.right - m.left;
  lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  lctx.clearRect(0, 0, w, h);
  const lit = ease((p - 0.05) / 0.12), gather = ease((p - 0.66) / 0.2);
  const pool = lerp(m.top, m.end, m.small ? 0.5 : 0.46);
  let gone = 0;
  LINES.forEach((l, i) => {
    let y = m.top + i * pitch, fall = 0, alpha = 1, big = 1;
    if (!l.keep) {
      fall = clamp((p - 0.12 - (1 - i / 55) * 0.3 - l.turn * 0.14) / 0.2);
      gone += clamp(fall * 2.2);
      y += fall * fall * h * 0.9;
      alpha = 1 - clamp((fall - 0.4) / 0.5);
      if (alpha <= 0) return;
      lctx.fillStyle = '#7ea49b';
    } else {
      y = lerp(y, pool + l.slot * pitch * 1.75, gather);
      big = 1 + gather * 0.7;
      lctx.fillStyle = lit > 0.5 ? '#ffe88a' : '#7ea49b';
    }
    lctx.globalAlpha = alpha;
    const amp = 1.4 + fall * 26 + (l.keep ? gather * 6 : 0);
    for (const [dx, dw] of l.dashes) {
      const x = m.left + dx * W + Math.sin(i + fall * 4) * fall * 30;
      const wave = Math.sin(dx * 7 + t * 1.5 + (l.keep ? l.slot * 0.35 : i * 0.35)) * amp;
      const width = dw * W * (l.keep ? 1 : 1);
      lctx.fillRect(x, y + wave, l.keep && lit < 1 ? width * Math.max(lit, lit > 0.5 ? 0 : 1) : width, bar * big);
    }
  });
  lctx.globalAlpha = 1;
  const value = Math.round(5504 - (5504 - 1475) * clamp(gone / 40)).toLocaleString('en-US');
  if (value !== m.value) { number.textContent = value; m.value = value; }
  const done = gone >= 39.99;
  if (done !== m.done) { count.classList.toggle('done', done); m.done = done; }
  count.classList.toggle('moving', gone > 0 && !done);
  // The duck settles on what is left.
  const came = ease((p - 0.78) / 0.2), f = 0.72;
  const wave = Math.sin(f * 7 + t * 1.5) * 7.4;
  counterDuck.pose(0, { kick: Math.sin(t * 6) * (1 - came), nod: Math.sin(t) * 2 });
  place(counterDuck.svg, m.duck, lerp(w + m.duck, m.left + (m.small ? 0.7 : 0.45) * W, came), pool + wave - m.duck * 0.05, -1, Math.sin(t * 1.5 + 1) * 3);
  counterDuck.svg.parentElement.style.clipPath = `inset(0 0 ${(h - pool - wave - 1).toFixed(1)}px 0)`;
}

// ---------------------------------------------------------------- how it works
const steps = $('.steps'), items = $$('li', steps), hopper = new Duck(rig($('.hopper')));
const hop = { y: 0, i: 0 };
function measureSteps() {
  hop.size = innerWidth < 720 ? 84 : clamp(innerWidth * 0.11, 120, 190);
  steps.style.setProperty('--duck', `${hop.size}px`);
  hop.at = items.map((li) => li.offsetTop + li.offsetHeight - 2);
  hop.x = steps.clientWidth - hop.size * 0.62;
}
function drawSteps(t, dt) {
  const box = steps.getBoundingClientRect(), eye = innerHeight * 0.66 - box.top;
  let u = 0;
  for (let i = 1; i < hop.at.length; i++) u += clamp((eye - hop.at[i - 1] - (hop.at[i] - hop.at[i - 1]) * 0.35) / ((hop.at[i] - hop.at[i - 1]) * 0.6));
  hop.i += (u - hop.i) * (1 - Math.exp(-dt * 9));
  const n = Math.min(hop.at.length - 2, Math.floor(hop.i)), f = ease(hop.i - n), from = hop.at[n], to = hop.at[n + 1];
  const y = lerp(from, to, f), dip = Math.sin(clamp(f) * Math.PI);
  hopper.pose(ease(dip * 1.5), { kick: Math.sin(t * 12) * dip, nod: Math.sin(t * 1.2) * 2 });
  place(hopper.svg, hop.size, hop.x, y + Math.sin(t * 1.8) * 1.5 - 2, 1, dip * 62);
  // Hidden behind each line while it passes through.
  const under = hop.size * 0.03, clipA = from + under, clipB = to + under;
  hopper.svg.parentElement.style.clipPath = f < 0.5
    ? `polygon(-20% -200px, 120% -200px, 120% ${clipA}px, -20% ${clipA}px, -20% ${clipA + 5}px, 120% ${clipA + 5}px, 120% ${clipB}px, -20% ${clipB}px, -20% -200px)`
    : `polygon(-20% ${clipA + 4}px, 120% ${clipA + 4}px, 120% ${clipB}px, -20% ${clipB}px)`;
  if (f < 0.04) hopper.svg.parentElement.style.clipPath = `inset(-200px -20% ${(box.height - clipA).toFixed(1)}px -20%)`;
}

// ---------------------------------------------------------------- limits: the planted line settles on the bed
const bed = $('.bed');
function settle(live) {
  if (!$('.w', bed)) {
    const list = words(bed);
    bed.replaceChildren(...list);
    list.forEach((el, i) => {
      el.style.setProperty('--x', `${((i * 31) % 17) - 8}px`);
      el.style.setProperty('--y', `${((i * 13) % 7) * 2}px`);
      el.style.setProperty('--r', `${((i * 47) % 34) - 17}deg`);
    });
    bed.classList.add('set');
  }
  if (!live) for (const el of $$('.w', bed)) { el.style.setProperty('--up', '0px'); }
}
function drawBed() {
  const box = bed.getBoundingClientRect(), p = clamp((innerHeight - box.top) / Math.min(innerHeight * 0.9, box.height + 80));
  $$('.w', bed).forEach((el, i) => {
    const f = ease((p - ((i * 5) % 14) * 0.03) / 0.6);
    el.style.setProperty('--up', `${(-(1 - f) * box.height * 0.8).toFixed(1)}px`);
    el.style.setProperty('--r', `${((i * 47) % 34) - 17 + (1 - f) * (((i * 71) % 120) - 60)}deg`);
  });
}

// ---------------------------------------------------------------- footer: back at the surface
const shore = $('.shore'), fcanvas = $('.water', shore), fctx = fcanvas.getContext('2d');
const pool = new Water(), last = new Floater($('.last'), pool), shoreView = {};
function measureShore() {
  shore.classList.add('wet');
  const { w, h, dpr } = fit(fcanvas);
  Object.assign(shoreView, { w, h, dpr });
  last.size = clamp(w * 0.2, 140, 340);
  shore.style.setProperty('--duck', `${last.size}px`);
  pool.layout(fctx, w, h * 0.2, h * 1.02, dpr);
  last.y = lerp(h * 0.2, h * 1.02, 0.42);
  if (last.x == null || last.x > w) last.x = w * 0.62;
  last.goal = last.x;
}
function drawShore(t, dt) {
  const { w, h, dpr } = shoreView;
  fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fctx.clearRect(0, 0, w, h);
  Object.assign(pool.boat, { x: last.x ?? 0, y: last.y - last.size * 0.12, r: last.size * 0.3 });
  pool.draw(fctx, dpr, t, 0, h, calm.matches);
  last.step(t, dt);
  const y = last.y + last.lift;
  last.duck.pose(0, { blink: last.blink, kick: Math.sin(t * 9) * Math.min(1, Math.abs(last.speed) / 60), nod: Math.sin(t * 1.1) * 2.5 });
  place(last.svg, last.size, last.x, y, last.face, last.tilt);
  waterline(fctx, last.x, y + last.size * 0.035, last.size, t);
  last.svg.parentElement.style.clipPath = surfaceClip(w, last.x, y + last.size * 0.035, last.size * 0.8, t);
}

// ---------------------------------------------------------------- run
let live = false, before = 0, frame = 0;
const visible = (el) => { const r = el.getBoundingClientRect(); return r.bottom > -40 && r.top < innerHeight + 40; };

function measureAll() {
  live = !calm.matches && innerHeight >= 520;
  sea.classList.toggle('live', live);
  scale.classList.toggle('live', live);
  // The still picture shows the result. The scene starts from the whole article.
  if (live && number.textContent === '1,475' && !count.classList.contains('done')) number.textContent = '5,504';
  if (!live) number.textContent = '1,475';
  settle(live);
  measureSteps();
  measureShore();
  if (live) { measureSea(); measureLines(); drawBed(); } else still();
}
// Reduced motion, or a very low window: every scene is one good still picture.
function still() {
  sea.style.height = scale.style.height = '';
  canvas.style.cssText = 'display:block;height:max(18rem, 46vh)';
  const { w, h, dpr } = fit(canvas);
  water.layout(ctx, w, 0, h * 1.02, dpr);
  scene.cam = 0;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  for (const { el, kind } of pageWords) { el.style.transform = ''; el.style.opacity = ''; }
  $$('.page .y').forEach((el) => el.classList.add('lit'));
  $$('.page .x').forEach((el) => el.classList.add('cut'));
  const size = clamp(w * 0.19, 132, 330), y = h * 0.42;
  stage.style.setProperty('--duck', `${size}px`);
  diver.size = size; diver.y = y; diver.x = diver.goal = w * 0.68; diver.step(1.4, 0);
  Object.assign(water.boat, { x: diver.x, y: y - size * 0.12, r: size * 0.3 });
  water.draw(ctx, dpr, 1.4, 0, h, true);
  Object.assign(swim.style, { position: 'absolute', inset: 'auto', left: 0, top: `${canvas.offsetTop}px`, width: '100%', height: `${h}px`, border: 0 });
  Object.assign(diver.svg.style, { left: 0, top: 0, width: `${size}px` });
  place(diver.svg, size, diver.x, y + diver.lift, 1, diver.tilt);
  waterline(ctx, diver.x, y + diver.lift + size * 0.035, size, 1.4);
  swim.style.clipPath = surfaceClip(w, diver.x, y + diver.lift + size * 0.035, size * 0.8, 1.4);
  number.textContent = '1,475';
  drawSteps(0, 9);
  drawShore(1.4, 0);
}
function tick(ms) {
  frame = requestAnimationFrame(tick);
  const t = ms / 1000, dt = Math.min(0.05, t - before || 0.016);
  before = t;
  if (visible(sea)) drawSea(t, dt, clamp(-sea.getBoundingClientRect().top, 0, sea.offsetHeight - scene.h));
  if (visible(scale)) drawLines(t, dt, clamp(-scale.getBoundingClientRect().top, 0, measure.h * 1.6));
  if (visible(steps)) drawSteps(t, dt);
  if (visible(bed)) drawBed();
  if (visible(shore)) drawShore(t, dt);
}
function start() {
  cancelAnimationFrame(frame);
  for (const el of [canvas, swim, diver.svg]) el.removeAttribute('style');
  measureAll();
  if (live && !document.hidden) frame = requestAnimationFrame(tick);
}
play(sea, water, diver, (y) => live && scene.s < scene.h && y > water.top - scene.cam + 8 && y < water.front - scene.cam);
play(shore, pool, last, (y) => live && y > shoreView.h * 0.2);

Promise.all([document.fonts.load('400 40px "Source Serif 4"'), document.fonts.load('600 40px "Instrument Sans"')]).catch(() => {}).then(() => {
  start();
  // Phones change the height of the window while scrolling. Only a new width,
  // or a real change of height, needs a new layout.
  let w = innerWidth, h = innerHeight, wait;
  addEventListener('resize', () => {
    if (innerWidth === w && Math.abs(innerHeight - h) < 130) return;
    w = innerWidth; h = innerHeight;
    clearTimeout(wait); wait = setTimeout(start, 120);
  });
  document.addEventListener('visibilitychange', () => { cancelAnimationFrame(frame); if (live && !document.hidden) frame = requestAnimationFrame(tick); });
  calm.addEventListener('change', start);
});
