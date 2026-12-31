// The duck. Every part is a path with the same commands in two poses, so any
// pose between floating (0) and swimming (1) can be drawn by mixing the numbers.
// Local units: the waterline of a floating duck is y = 0 and it faces right.
const DUCK = {
  foot2: [
    'M-34 30 C-32 44 -34 52 -40 60 L-60 70 C-50 74 -42 74 -36 73 C-30 76 -22 75 -14 70 L-24 58 C-24 48 -22 40 -20 30 Z',
    'M-92 12 C-108 14 -118 14 -128 10 L-152 -4 C-150 6 -148 12 -146 17 C-150 24 -150 32 -146 40 L-126 26 C-114 28 -104 28 -92 26 Z',
  ],
  body: [
    'M-122 -44 C-96 -36 -78 -50 -40 -56 C0 -62 30 -58 56 -48 C92 -40 108 -12 96 10 C84 36 40 46 -10 44 C-66 42 -104 12 -122 -44 Z',
    'M-136 -8 C-112 -14 -88 -32 -46 -38 C-2 -44 40 -40 76 -24 C96 -16 102 0 92 12 C76 32 40 40 -10 38 C-62 36 -104 20 -136 -8 Z',
  ],
  wing: [
    'M-108 -38 C-82 -40 -62 -56 -26 -58 C8 -60 34 -46 40 -26 C30 -4 -10 4 -44 -4 C-66 -10 -84 -22 -108 -38 Z',
    'M-122 -8 C-96 -16 -72 -34 -36 -38 C0 -42 30 -34 40 -16 C28 2 -12 10 -48 6 C-72 4 -96 0 -122 -8 Z',
  ],
  feather: [
    'M-76 -30 C-52 -20 -28 -18 -4 -24 M-50 -14 C-36 -8 -20 -8 -4 -11',
    'M-86 -8 C-60 -4 -34 -6 -8 -12 M-58 3 C-42 5 -26 3 -8 -1',
  ],
  tuft: [
    'M44 -136 C30 -138 18 -130 8 -114 C20 -120 26 -118 34 -114 C28 -110 24 -104 22 -96 C32 -104 40 -106 50 -106 Z',
    'M118 -36 C100 -42 84 -40 66 -30 C80 -32 88 -28 94 -24 C86 -22 78 -18 72 -12 C88 -16 100 -14 112 -10 Z',
  ],
  head: [
    'M22 -54 C38 -66 42 -82 36 -102 C30 -132 50 -152 78 -152 C102 -152 116 -134 114 -112 C112 -94 100 -88 96 -76 C94 -62 104 -44 100 -10 C86 4 44 -22 22 -54 Z',
    'M58 -32 C76 -36 88 -34 100 -36 C116 -46 144 -48 164 -36 C182 -26 188 -14 182 0 C174 16 150 18 128 16 C116 16 106 20 88 18 C70 10 58 -8 58 -32 Z',
  ],
  bill: [
    'M111 -128 C124 -126 134 -116 152 -114 C162 -112 162 -101 152 -99 C136 -96 122 -96 109 -98 C113 -108 114 -118 111 -128 Z',
    'M178 -24 C192 -24 204 -14 222 -10 C232 -8 232 3 222 4 C206 6 192 6 179 5 C185 -4 184 -14 178 -24 Z',
  ],
  smile: ['M112 -108 C126 -107 138 -106 150 -107', 'M184 -4 C198 -3 210 -2 220 -3'],
};
const EYE = [[88, -126], [158, -18]];
const split = (d) => d.match(/[A-Z]|-?[\d.]+/g).map((v) => (/[A-Z]/.test(v) ? v : +v));
const MIX = Object.fromEntries(Object.entries(DUCK).map(([k, [a, b]]) => [k, [split(a), split(b)]]));
const mixPath = (part, t) => {
  const [a, b] = MIX[part];
  return a.map((v, i) => (typeof v === 'string' ? v : Math.round((v + (b[i] - v) * t) * 10) / 10)).join(' ');
};

const NS = 'http://www.w3.org/2000/svg';
class Duck {
  constructor(svg) {
    this.svg = svg;
    this.el = {};
    for (const node of svg.querySelectorAll('[data-part]')) this.el[node.dataset.part] = node;
    this.last = null;
  }
  // t: 0 floating, 1 swimming. blink: 0 open, 1 shut. kick: -1 to 1.
  pose(t, { blink = 0, kick = 0, nod = 0 } = {}) {
    const key = `${t.toFixed(3)} ${blink.toFixed(2)} ${kick.toFixed(2)} ${nod.toFixed(2)}`;
    if (key === this.last) return;
    this.last = key;
    for (const part of Object.keys(DUCK)) this.el[part].setAttribute('d', mixPath(part, t));
    const ex = EYE[0][0] + (EYE[1][0] - EYE[0][0]) * t;
    const ey = EYE[0][1] + (EYE[1][1] - EYE[0][1]) * t;
    this.el.eye.setAttribute('transform', `translate(${ex.toFixed(1)} ${ey.toFixed(1)}) scale(1 ${(1 - blink * 0.9).toFixed(2)})`);
    const fx = -27 + (-92 + 27) * t, fy = 30 + (18 - 30) * t;
    this.el.foot2.setAttribute('transform', `rotate(${(kick * 24).toFixed(1)} ${fx} ${fy})`);
    this.el.neck.setAttribute('transform', `rotate(${nod.toFixed(1)} ${40 + 40 * t} ${-40 + 34 * t})`);
  }
}
