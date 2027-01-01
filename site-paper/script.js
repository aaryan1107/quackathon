(() => {
  const $ = s => document.querySelector(s), root = document.documentElement;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const num = n => Math.round(n).toLocaleString('en-US');

  /* Paper that unrolls. Only transforms change, so the print is never drawn again. */
  const roll = $('#roll'), long = $('.tape.long'), countIn = $('.count-in'), countN = $('.count-n'), countT = $('.count-t');
  const parts = el => [el.querySelector('.unroll'), el.querySelector('.unroll-in'), el.querySelector('.cylinder')];
  const [ro, ri, rc] = parts(roll), [lo, li, lc] = parts(long);
  const R0 = 60;
  let g = {}, intro = 1, ended = null;

  function measure() {
    const y = scrollY, r = roll.getBoundingClientRect(), t = long.getBoundingClientRect();
    g = { vh: innerHeight, rollTop: r.top + y, rollLen: r.height, longTop: t.top + y, longLen: t.width, tapeH: t.height, pieceTop: 0 };
    document.body.style.setProperty('--grid-y', g.rollTop + 'px');
    document.body.style.setProperty('--grid-x', r.left + 'px');
    const p = $('.sheet-wrap').getBoundingClientRect(); g.pieceTop = p.bottom + y;
  }
  function frame() {
    const y = scrollY;
    if (y < g.rollTop + g.rollLen + 200) {
      const line = countIn.getBoundingClientRect().bottom + y;
      const target = clamp(y + g.vh * .95 - g.rollTop, 0, g.rollLen), start = g.rollLen * 1461 / 5504 * .5;
      const head = start + (target - start) * intro, rest = 1 - head / g.rollLen;
      ro.style.transform = `translateY(${head - g.rollLen}px)`; ri.style.transform = `translateY(${g.rollLen - head}px)`;
      rc.style.transform = `translateY(${head}px) scaleY(${rest < .002 ? 0 : Math.sqrt(rest) * .95 + .05})`;
      const n = clamp((line - g.rollTop) / g.rollLen * 5504, 0, 5504), end = n > 5500;
      countN.textContent = num(end ? 5504 : n);
      if (end !== ended) { ended = end; countT.textContent = end ? 'tokens. The article ends here. The slip ended at 1,461.' : 'tokens of the article so far. The slip ended at 1,461.'; }
    }
    if (y + g.vh > g.longTop - 100 && y < g.longTop + g.vh) {
      const t = clamp((y + g.vh * .86 - g.longTop) / (g.vh * .42), 0, 1);
      const a = 1461 / 5504, head = g.longLen * (a + (1 - a) * t), rest = 1 - head / g.longLen;
      lo.style.transform = `translateX(${head - g.longLen}px)`; li.style.transform = `translateX(${g.longLen - head}px)`;
      lc.style.transform = `translateX(${head}px) scaleX(${rest < .002 ? 0 : (Math.sqrt(rest) * .95 + .05) * clamp(g.tapeH / 150, .3, 1)})`;
    }
    if (y + g.vh > g.pieceTop - 200) {
      const t = clamp((y + g.vh * .86 - g.pieceTop) / (g.vh * .4), 0, 1), k = t * t * (3 - 2 * t);
      piece.style.setProperty('--ty', k * 58 + 'px'); piece.style.setProperty('--tx', k * (innerWidth > 760 ? 14 : 0) + 'px'); piece.style.setProperty('--tr', k * (innerWidth > 760 ? .9 : .5) + 'deg');
    }
    quackLens.draw();
  }
  const piece = $('.piece-wrap');
  let queued = false, on = false;
  const ask = () => { if (!queued && on) { queued = true; requestAnimationFrame(() => { queued = false; frame(); }); } };
  addEventListener('scroll', ask, { passive: true });

  let size = '';
  function resize() {
    // Phones change the height when the address bar hides. Only a real change rebuilds the scene.
    const s = innerWidth + 'x' + (matchMedia('(pointer:coarse)').matches ? Math.round(innerHeight / 160) : innerHeight);
    if (s === size) return; size = s;
    measure(); if (on) { quackLens.resize(); measure(); frame(); }
  }
  addEventListener('resize', resize);

  async function motion() {
    if (still.matches) {
      on = false; root.classList.remove('moving'); quackLens.off();
      for (const e of [ro, ri, rc, lo, li, lc]) e.style.transform = '';
      piece.removeAttribute('style'); countIn.style.position = 'relative'; countIn.style.top = 'auto'; $('.count').style.cssText = 'display:flex'; countN.textContent = '5,504'; countT.textContent = 'tokens. The article ends here. The slip ended at 1,461.'; ended = null;
      measure(); return;
    }
    on = true; root.classList.add('moving'); countIn.removeAttribute('style'); $('.count').removeAttribute('style');
    measure();
    if (scrollY < 40) {
      const t0 = performance.now(); intro = 0;
      const step = t => { const k = clamp((t - t0) / 1500, 0, 1); intro = 1 - (1 - k) ** 3; if (on) frame(); if (k < 1 && on) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }
    frame(); await quackLens.start(); measure(); frame();
    if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' });
  }
  still.addEventListener('change', motion);
  motion(); document.fonts.ready.then(() => { size = ''; resize(); });

  /* Printer */
  const slips = [...document.querySelectorAll('.slip')], printer = $('.printer'), status = $('#printed');
  let now = null;
  function print(q, quiet) {
    const next = slips.find(s => s.dataset.q === q); if (!next || next === now) return;
    if (now && !still.matches) {
      printer.querySelector('.torn-off')?.remove();
      const old = now.cloneNode(true); old.classList.remove('printing', 'on'); old.classList.add('torn-off'); old.setAttribute('aria-hidden', 'true');
      old.addEventListener('animationend', () => old.remove()); printer.append(old);
    }
    slips.forEach(s => s.classList.remove('on', 'printing'));
    next.classList.add('on'); if (!still.matches) { void next.offsetWidth; next.classList.add('printing'); }
    now = next; if (!quiet) status.textContent = 'Slip printed: ' + next.querySelector('h3').textContent;
  }
  const form = $('.ask');
  form.addEventListener('submit', e => e.preventDefault());
  form.addEventListener('change', e => print(e.target.value));
  const first = () => print(form.elements.q.value || 'csv', true);
  if (still.matches || !('IntersectionObserver' in window)) first();
  else { const io = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { io.disconnect(); first(); } }, { rootMargin: '0px 0px -25% 0px' }); io.observe(printer); }

  /* Copy */
  const copy = $('#copy'), copied = $('#copied'), cmds = $('#cmds'); copy.hidden = false; let timer;
  copy.addEventListener('click', async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(cmds.textContent); }
    catch { const s = getSelection(); s.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(cmds); s.addRange(r); try { ok = document.execCommand('copy'); } catch { ok = false; } }
    copied.textContent = ok ? 'Copied' : 'Selected. Press Ctrl or Cmd and C.'; clearTimeout(timer); timer = setTimeout(() => { copied.textContent = ''; }, 4000);
  });
})();
