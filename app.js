const $ = id => document.getElementById(id);
const canvas = $('beast'), g = canvas.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const LOW = 60, HIGH = 120;
const INK = '#21120f', RED = '#cc1a29', FOLD = '#780819', IVORY = '#fff7e3', BRASS = '#e08c1f', WALL = '#f5b833';

let ctx, node, angle = 90, shown = 90, free = false, moved = false, note = '', noteUntil = 0;
let s = { phase: 'idle', elapsed: 0, countdown: 0, growl: 0, air: 0, beat: 0, speed: 0 };
const send = (kind, value) => node?.port.postMessage([kind, value]);

// ───── Звук. Стартує лише з натискання: так вимагають браузери.
async function wake() {
  $('wake').disabled = true;
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iPhone: звук і в беззвучному режимі
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const resumed = ctx.resume();
    await ctx.audioWorklet.addModule('synth.js');
    await resumed;
    node = new AudioWorkletNode(ctx, 'beast', { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(ctx.destination);
    node.port.onmessage = e => { s = e.data; };
    node.onprocessorerror = () => flash('Звук зламався. Оновіть сторінку.', 1e9);
    $('intro').hidden = true;
    document.body.classList.remove('asleep');
    canvas.tabIndex = 0;
    canvas.focus({ preventScroll: true });
  } catch (error) {
    console.error(error);
    $('wake').disabled = false;
    $('intro').querySelector('p').textContent = 'Звук не запустився. Оновіть браузер і спробуйте ще раз.';
  }
}
$('wake').onclick = wake;
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) { releaseAll(); if (s.phase !== 'idle') cancel(); ctx.suspend(); } else ctx.resume();
});
addEventListener('pointerup', () => { if (ctx && ctx.state !== 'running' && !document.hidden) ctx.resume(); });

// ───── Міх: палець, миша або стрілки
const setAngle = a => {
  angle = Math.min(Math.max(a, LOW), HIGH);
  send('angle', angle);
};
let grab = null;
canvas.addEventListener('pointerdown', e => {
  if (!node || grab) return;
  settle();
  canvas.setPointerCapture(e.pointerId);
  grab = { id: e.pointerId, y: e.clientY };
});
canvas.addEventListener('pointermove', e => {
  if (grab?.id !== e.pointerId) return;
  const travel = Math.max(pose.travel, 120);
  setAngle(angle + (grab.y - e.clientY) / travel * (HIGH - LOW));
  grab.y = e.clientY;
  moved = true;
});
for (const type of ['pointerup', 'pointercancel']) {
  canvas.addEventListener(type, e => { if (grab?.id === e.pointerId) grab = null; });
}

// ───── Дубль
const cancel = () => { send('cancel'); s.phase = 'idle'; };
const take = () => { if (['idle', 'done'].includes(s.phase)) { releaseAll(); send('take'); } else cancel(); };
$('take').onclick = e => { e.currentTarget.blur(); take(); };
// Після дубля звір мовчить, доки за нього не візьмуться знову.
const settle = () => { if (s.phase === 'done') cancel(); };
function flash(text, ms) { note = text; noteUntil = performance.now() + ms; }

// ───── Вільна гра
const NOTES = [['KeyA', 60, 'до'], ['KeyS', 62, 'ре'], ['KeyD', 64, 'мі'], ['KeyF', 65, 'фа'], ['KeyG', 67, 'соль'],
  ['KeyH', 69, 'ля'], ['KeyJ', 71, 'сі'], ['KeyK', 72, 'до']];
const SHARPS = [['KeyW', 61], ['KeyE', 63], ['KeyT', 66], ['KeyY', 68], ['KeyU', 70], ['KeyO', 73]];
const CHORDS = [['KeyZ', [43, 55, 58, 62], 'Gm'], ['KeyX', [48, 55, 60, 63], 'Cm'], ['KeyC', [50, 57, 62, 66], 'D'],
  ['KeyV', [41, 53, 57, 60], 'F'], ['KeyB', [46, 53, 58, 62], 'B♭'], ['KeyN', [51, 55, 58, 63], 'E♭']];
const byCode = new Map(), held = new Map(), caps = new Map();
for (const [code, midi] of [...NOTES, ...SHARPS, ...CHORDS]) byCode.set(code, [midi].flat());
function press(code) {
  if (held.has(code)) return;
  settle();
  held.set(code, byCode.get(code));
  held.get(code).forEach(m => send('on', m));
  caps.get(code)?.classList.add('down');
}
function release(code) {
  held.get(code)?.forEach(m => send('off', m));
  held.delete(code);
  caps.get(code)?.classList.remove('down');
}
const releaseAll = () => [...held.keys()].forEach(release);
for (const [box, list] of [['notes', NOTES], ['chords', CHORDS]]) {
  for (const [code, , label] of list) {
    const b = document.createElement('button');
    const key = document.createElement('small');
    key.textContent = code.slice(3);
    b.append(label, key);
    b.tabIndex = -1;
    b.onpointerdown = e => { b.setPointerCapture(e.pointerId); press(code); };
    b.onpointerup = b.onpointercancel = () => release(code);
    b.oncontextmenu = e => e.preventDefault();
    caps.set(code, b);
    $(box).append(b);
  }
}
function mode(isFree) {
  free = isFree;
  settle();
  releaseAll();
  send('free', free);
  $('keys').hidden = !free;
  $('song').setAttribute('aria-pressed', !free);
  $('free').setAttribute('aria-pressed', free);
  moved = false;
}
$('song').onclick = () => mode(false);
$('free').onclick = () => mode(true);
$('funny').onchange = e => {
  send('funny', { creak: e.target.value[0] === '1', growl: e.target.value[1] === '1' });
  e.target.blur();
};

// ───── Клавіатура
const arrows = new Set();
addEventListener('keydown', e => {
  if (!node || e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === 'SELECT') return;
  if (e.code === 'ArrowUp' || e.code === 'ArrowDown') { settle(); arrows.add(e.code); moved = true; e.preventDefault(); }
  else if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { if (!e.repeat) take(); e.preventDefault(); }
  else if (e.code === 'Escape' && s.phase !== 'idle') cancel();
  else if (free && byCode.has(e.code) && !e.repeat) press(e.code);
});
addEventListener('keyup', e => { arrows.delete(e.code); if (byCode.has(e.code)) release(e.code); });
addEventListener('blur', () => { arrows.clear(); releaseAll(); });

// ───── Поділитися
$('share').onclick = async () => {
  const data = { title: 'Звір-акордеон', text: 'Спробуй зіграти «Щедрик» на цьому звірі', url: location.href };
  try {
    if (navigator.share) await navigator.share(data);
    else { await navigator.clipboard.writeText(location.href); flash('Посилання скопійовано', 2500); }
  } catch (e) {
    if (e.name !== 'AbortError') flash('Скопіюйте адресу сторінки з рядка браузера', 4000);
  }
};

// ───── Малюнок звіра
const pose = { travel: 300 };
let width = 0, height = 0;
new ResizeObserver(([entry]) => {
  const r = Math.min(devicePixelRatio, 2);
  ({ width, height } = entry.contentRect);
  canvas.width = Math.round(width * r);
  canvas.height = Math.round(height * r);
  g.setTransform(r, 0, 0, r, 0, 0);
  if (width) draw(performance.now()); // без порожнього кадру під час зміни розміру
}).observe(canvas);

const shape = (fill, line) => {
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (line) { g.lineWidth = line; g.strokeStyle = INK; g.stroke(); }
};
const box = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
const dot = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); };

function draw(now) {
  g.clearRect(0, 0, width, height);
  const u = Math.min(width / 11.4, height / 9.6), w = u * 9.4, line = u * .13;
  const growl = Math.min(s.growl, 1), beat = s.beat;
  const cx = width / 2 + (calm.matches ? 0 : growl * u * .14 * Math.sin(now / 11));
  const headH = u * (3.5 + .9 * growl), baseH = u * 1.35;
  const spare = Math.min(height - u * 6.9, u * 8), folded = u * .75;
  const floor = Math.min(height - u * .55, height / 2 + (spare + u * 6.1) / 2);
  pose.travel = Math.max(spare - folded, 1);
  const bellowsH = folded + pose.travel * (shown - LOW) / (HIGH - LOW);
  const top = floor - baseH - bellowsH;
  g.lineJoin = g.lineCap = 'round';

  const folds = 7, h = bellowsH / folds, outer = w * .43, inner = outer - Math.min(w * .043, 8 + h * .35);
  for (let i = 0; i < folds; i++) {
    const y = top + i * h;
    for (const [a, b, y1, color] of [[inner, outer, y, RED], [outer, inner, y + h / 2, FOLD]]) {
      g.beginPath();
      g.moveTo(cx - a, y1); g.lineTo(cx + a, y1); g.lineTo(cx + b, y1 + h / 2); g.lineTo(cx - b, y1 + h / 2);
      g.closePath();
      shape(color, line / 2);
    }
  }

  const left = cx - w / 2;
  box(left, floor - baseH, w, baseH, u * .35); shape(RED, line);
  for (let row = 0; row < 2; row++) for (let i = 0; i < 12; i++) {
    dot(left + u * .75 + (w - u * 1.5) * (i + row / 2) / 11.5, floor - baseH * (row ? .32 : .66), u * .14);
    shape(IVORY);
  }

  const hy = top - headH;
  for (const d of [-1, 1]) {
    const x = cx + d * w * .36;
    g.beginPath();
    g.moveTo(x - d * u * .55, hy + u * .2);
    g.quadraticCurveTo(x + d * u * .1, hy - u * .1, x + d * u * .95, hy - u * .6);
    g.quadraticCurveTo(x + d * u * 1.05, hy, x + d * u * .5, hy + u * .25);
    g.closePath();
    shape(BRASS, line);
  }
  box(left, hy, w, headH, u * .8); shape(RED, line);

  const r = u * (.62 + .08 * beat + .12 * growl), asleep = !node;
  for (const d of [-1, 1]) {
    const x = cx + d * u * 1.55, y = hy + u * 1.1;
    if (asleep) { g.beginPath(); g.arc(x, y, r * .75, .35, Math.PI - .35); shape(null, line); continue; }
    dot(x, y, r); shape(IVORY, line);
    const look = Math.max(-1, Math.min(1, -s.speed / 90)) * r * .45;
    dot(x - d * r * .12, y + look, r * (.45 - .2 * growl)); shape(INK);
    const tilt = u * (.05 + .45 * growl);
    g.beginPath(); g.moveTo(x - d * r * 1.1, y - r + tilt); g.lineTo(x + d * r * 1.1, y - r * 1.15 - tilt * .3);
    shape(null, line * 2);
  }

  const gape = u * (.95 + .95 * growl + .12 * beat), mx = left + u * .8, mw = w - u * 1.6, my = hy + headH - u * .4 - gape;
  g.save();
  box(mx, my, mw, gape, u * .22); shape(INK); g.clip();
  const kw = mw / 14, tooth = u * .8, gap = Math.max(1, u * .03);
  for (let i = 0; i < 14; i++) { box(mx + i * kw + gap, my - 6, kw - gap * 2, tooth + 6, kw * .14); shape(IVORY); }
  g.fillStyle = INK;
  for (let i = 0; i < 13; i++) if (![2, 6, 9].includes(i)) g.fillRect(mx + (i + 1) * kw - kw * .29, my, kw * .58, tooth * .58);
  if (growl > .05) {
    const th = u * .9 * growl;
    g.beginPath(); g.ellipse(cx, my + gape + th * .05, mw * .21, th * .7, 0, 0, Math.PI * 2); shape('#f26b66');
  }
  g.restore();
  box(mx, my, mw, gape, u * .22); shape(null, line);
}

const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
let before = 0;
function frame(now) {
  const dt = Math.min((now - before) / 1000, .1);
  before = now;
  if (arrows.size === 1) setAngle(angle + (arrows.has('ArrowUp') ? 1 : -1) * 75 * dt);
  shown += (angle - shown) * (1 - Math.exp(-dt / .02));
  if (width) draw(now);

  document.body.classList.toggle('taking', ['countdown', 'armed', 'playing', 'finale'].includes(s.phase));
  setText($('count'), s.phase === 'countdown' ? String(Math.max(1, Math.ceil(s.countdown))) : '');
  $('bar').firstElementChild.style.transform = `scaleX(${['playing', 'finale'].includes(s.phase) ? Math.min(s.elapsed / 15, 1) : 0})`;
  let hint = '';
  if (now < noteUntil) hint = note;
  else if (s.phase === 'armed') hint = 'Качай звіра!';
  else if (s.phase === 'done') hint = 'Є дубль! Кидай другові';
  else if (node && s.phase === 'idle' && !moved) hint = free ? 'Тримай клавішу й тягни звіра' : 'Тягни звіра вгору й униз';
  setText($('hint'), hint);
  requestAnimationFrame(frame);
}
document.body.classList.add('asleep');
requestAnimationFrame(frame);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.warn);
