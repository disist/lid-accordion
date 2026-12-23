// Звук звіра-акордеона: порт синтезатора із застосунку для Mac. Працює в AudioWorklet.
const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);

// «Щедрик» Миколи Леонтовича (1916, суспільне надбання), власне коротке аранжування.
// [початок у восьмих, довжина у восьмих, MIDI, гучність]; чверть = 160, 12 тактів = 13,5 с.
const EIGHTH = 60 / 160 / 2, BAR = 6, BARS = 12;
const FINAL = [43, 50, 55, 58, 62, 67];
const SCORE = (() => {
  const out = [];
  const motif = (bar, a, b, c, v) => {
    const s = bar * BAR;
    out.push([s, 2, a, v], [s + 2, 1, b, v], [s + 3, 1, a, v], [s + 4, 2, c, v]);
  };
  const hold = (bar, notes, v) => notes.forEach(m => out.push([bar * BAR, 6, m, v]));
  for (let b = 0; b < 8; b++) motif(b, 70, 69, 67, 1);
  for (let b = 4; b < 8; b++) motif(b, 74, 72, 70, 0.6);
  [55, 53, 51, 50, 55, 53].forEach((m, i) => hold(i + 2, [m], 0.7));
  for (let b = 8; b < 10; b++) { motif(b, 74, 72, 70, 1); motif(b, 70, 69, 67, 0.6); }
  hold(8, [43, 55, 62], 0.6);
  hold(9, [41, 53, 60], 0.6);
  motif(10, 70, 69, 67, 1); motif(10, 79, 77, 75, 0.6);
  hold(10, [39, 51, 58], 0.6);
  [62, 64, 66, 69, 72, 74].forEach((m, i) => out.push([66 + i, 1, m, 1]));
  hold(11, [38, 50, 57], 0.6);
  return out.sort((x, y) => x[0] - y[0]);
})();

class Resonator {
  constructor() { this.y1 = this.y2 = this.a1 = this.a2 = this.g = 0; }
  tune(freq, width) {
    const r = Math.exp(-Math.PI * width / sampleRate), w = TAU * freq / sampleRate;
    this.a1 = 2 * r * Math.cos(w);
    this.a2 = -r * r;
    this.g = (1 - r * r) * Math.sin(w);
  }
  run(x) {
    const y = this.g * x + this.a1 * this.y1 + this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = Math.abs(y) < 1e-15 ? 0 : y;
    return y;
  }
}

class Beast extends AudioWorkletProcessor {
  constructor() {
    super();
    const smooth = t => 1 - Math.exp(-1 / (t * sampleRate));
    this.k = { up: smooth(.005), down: smooth(.03), on: smooth(.007), off: smooth(.05), slew: smooth(.012) };
    this.voices = Array.from({ length: 24 }, () => ({
      midi: -1, level: 0, env: 0, held: false, melody: false, left: 0, p0: 0, p1: 0, p2: 0, d: 0,
    }));
    this.eighth = Math.round(EIGHTH * sampleRate);
    this.creak = true; this.growlOn = true; this.free = false;
    // Міх
    this.target = this.angle = this.slow = 90;
    this.speed = 0; this.pressure = 0; this.direction = 0; this.stroke = 0; this.quiet = 1;
    // Дубль: idle → countdown → armed → playing → finale → done
    this.phase = 'idle'; this.elapsed = 0; this.counter = 0; this.lastGrowl = false;
    this.pos = this.index = 0;
    this.air = this.bright = this.rumble = this.beat = 0;
    this.duck = this.gate = 1;
    this.creakPhase = this.creakEnv = 0; this.creakNext = 1;
    this.c = [0, 1, 2].map(() => new Resonator());
    this.g = [0, 1, 2].map(() => new Resonator());
    this.growlAge = 10; this.growlLen = .5; this.growlPower = this.growlPhase = this.growlEnv = 0;
    this.sinceGrowl = 10;
    this.click = this.clickPhase = 0;
    this.report = 0;
    this.port.onmessage = ({ data: [kind, value] }) => {
      switch (kind) {
        case 'angle': this.target = value; break;
        case 'on': this.start(value, .9, false, 0); break;
        case 'off': for (const v of this.voices) if (v.midi === value && !v.melody) v.held = false; break;
        case 'take': this.rewind(); this.phase = 'countdown'; this.counter = this.elapsed = 0; this.lastGrowl = false; break;
        case 'cancel': this.rewind(); this.phase = 'idle'; this.elapsed = 0; break;
        case 'funny': this.creak = value.creak; this.growlOn = value.growl; break;
        case 'free': this.free = value; this.rewind(); break;
      }
    };
  }

  rewind() {
    this.pos = this.index = 0;
    for (const v of this.voices) if (v.melody) v.held = false;
  }
  start(midi, level, melody, left) {
    let v = this.voices[0], best = Infinity;
    for (const x of this.voices) {
      const e = x.held ? x.env + 1 : x.env;
      if (e < best) { best = e; v = x; }
    }
    v.midi = midi; v.level = level; v.melody = melody; v.left = left; v.held = true; v.env = 0;
    v.p0 = 0; v.p1 = .33; v.p2 = .71;
    v.d = 440 * 2 ** ((midi - 69) / 12) / sampleRate;
  }
  growl(power) { this.growlAge = 0; this.growlPower = power; this.growlLen = .35 + .35 * power; }
  get muted() { return this.phase === 'countdown' || this.phase === 'done'; }

  /** Рух пальця → швидкість, повітря, рик. */
  bellows(dt) {
    const before = this.slow;
    this.angle += (this.target - this.angle) * (1 - Math.exp(-dt / .012));
    this.slow += (this.angle - this.slow) * (1 - Math.exp(-dt / .012));
    this.speed += ((this.slow - before) / dt - this.speed) * (1 - Math.exp(-dt / .012));
    const fast = Math.abs(this.speed);
    const goal = fast < 1.5 ? 0 : Math.min(fast / 75, 1) ** .6;
    this.pressure += (goal - this.pressure) * (1 - Math.exp(-dt / (goal > this.pressure ? .008 : .18)));
    if (this.pressure < .001) this.pressure = 0;

    this.sinceGrowl += dt;
    this.quiet = fast < 8 ? this.quiet + dt : 0;
    if (this.quiet > .4) { this.direction = 0; this.stroke = 0; }
    if (fast < 8) return;
    const way = Math.sign(this.speed);
    let power = 0;
    if (this.direction && way !== this.direction) {
      if (this.stroke > 25) power = this.stroke / 200;
      this.stroke = 0;
    } else if (fast > 170 && this.stroke < 110) power = fast / 300;   // різкий ривок з місця
    if (power && this.sinceGrowl > .35) {
      this.sinceGrowl = 0;
      if (this.growlOn && !this.muted) this.growl(clamp(power, .25, 1));
    }
    this.direction = way;
    this.stroke = Math.max(this.stroke * .995, fast);
  }

  /** Один семпл дубля. Час рахується в семплах, тож 15 секунд точні. */
  take(moving, onBar) {
    const s = t => Math.round(t * sampleRate);
    switch (this.phase) {
      case 'countdown':
        if (this.counter % s(1) === 0) { this.click = 1; this.clickPhase = 0; }
        if (++this.counter >= s(3)) this.phase = 'armed';
        break;
      case 'armed':
        if (moving) { this.phase = 'playing'; this.elapsed = 0; this.rewind(); }
        break;
      case 'playing':
        this.elapsed++;
        if ((onBar && this.elapsed >= s(12.4)) || this.elapsed >= s(13.5)) {
          this.phase = 'finale';
          this.rewind();
          for (const m of FINAL) this.start(m, .8, true, Infinity);
          this.beat = 1;
        }
        break;
      case 'finale':
        if (++this.elapsed >= s(15)) { this.phase = 'done'; this.rewind(); }
        else if (!this.lastGrowl && this.elapsed >= s(14)) {
          this.lastGrowl = true;
          if (this.growlOn) this.growl(1);
        }
    }
  }

  song() {
    if (this.pos >= this.eighth * BAR * BARS) this.pos = this.index = 0;
    while (this.index < SCORE.length && SCORE[this.index][0] * this.eighth <= this.pos) {
      const [, len, midi, level] = SCORE[this.index++];
      this.start(midi, level, true, len * this.eighth - Math.floor(this.eighth / 7));
      if (level === 1) this.beat = 1;
    }
    for (const v of this.voices) if (v.melody && v.held && --v.left <= 0) v.held = false;
    this.pos++;
  }

  process(_, [channels]) {
    const out = channels[0], n = out.length, k = this.k, rate = sampleRate, step = 1 / rate;
    this.bellows(n / rate);
    const speed = Math.abs(this.speed), pressure = this.pressure, funny = .8;

    // Скрип: найгучніший на повільному русі
    const slow = speed < 2 ? 0 : Math.max(.25, 1 - Math.max(0, speed - 35) / 80);
    const creakGoal = this.creak && !this.muted ? slow * Math.min(speed / 8, 1) : 0;
    const creakRate = Math.min(28 + speed * 3.2, 260) / rate;
    const stretch = clamp((this.angle - 40) / 90, 0, 1), lift = Math.min(speed, 200);
    this.c[0].tune(520 + 380 * stretch + lift * 2, 70);
    this.c[1].tune(1180 + 720 * stretch + lift * 4, 110);
    this.c[2].tune(2650 + 900 * stretch, 220);

    // Рик: паща відкривається й закривається
    const x = Math.min(this.growlAge / this.growlLen, 1), mouth = Math.sin(Math.PI * x ** .7);
    this.g[0].tune(280 + 480 * mouth, 110);
    this.g[1].tune(820 + 650 * mouth, 160);
    this.g[2].tune(2300 + 300 * mouth, 300);
    const growlPitch = (112 - 42 * x) * (1.15 - .4 * this.growlPower) / rate;
    const barLen = this.eighth * BAR;

    for (let i = 0; i < n; i++) {
      const goal = this.phase === 'finale' ? Math.max(pressure, .65) : pressure;
      this.air += (goal - this.air) * (goal > this.air ? k.up : k.down);
      const moving = this.air > .05;
      if (this.phase !== 'idle') this.take(pressure > .05, moving && this.pos > 0 && this.pos % barLen === 0);
      if (moving && (this.phase === 'playing' || (this.phase === 'idle' && !this.free))) this.song();

      let reeds = 0;
      for (const v of this.voices) {
        if (!v.held && v.env <= .0005) continue;
        v.env += ((v.held ? 1 : 0) - v.env) * (v.held ? k.on : k.off);
        reeds += (this.saw(v, 'p0', v.d) + .7 * this.saw(v, 'p1', v.d * 1.0045) + .7 * this.saw(v, 'p2', v.d * .9962))
          * v.env * v.level;
      }
      this.bright += (reeds - this.bright) * (.16 + .3 * this.air);
      this.rumble += (this.bright - this.rumble) * .012;
      const music = (this.bright - this.rumble) * .085 * this.air;

      this.creakEnv += (creakGoal - this.creakEnv) * k.slew;
      let push = 0;
      if (this.creakEnv > .001) {
        this.creakPhase += creakRate;
        if (this.creakPhase >= this.creakNext) {
          this.creakPhase = 0;
          this.creakNext = 1 + .35 * noise();
          push = 26 * (1 + .4 * noise());
        }
        push += noise() * .12;
      }
      const sq = push * this.creakEnv;
      const creak = Math.tanh((this.c[0].run(sq) + .9 * this.c[1].run(sq) + .5 * this.c[2].run(sq)) * 1.6) * .5;

      let roar = 0;
      if (this.growlAge < this.growlLen) {
        this.growlAge += step;
        this.growlEnv = Math.max(Math.min(this.growlAge / .012, 1) * Math.min((this.growlLen - this.growlAge) / .12, 1), 0)
          * this.growlPower;
        this.growlPhase += growlPitch * (1 + .03 * noise());
        if (this.growlPhase >= 1) this.growlPhase -= 1;
        const flutter = .6 + .4 * Math.sin(TAU * 27 * this.growlAge);
        const src = (2 * this.growlPhase - 1 + .45 * noise()) * flutter * this.growlEnv;
        roar = Math.tanh((this.g[0].run(src) * 3 + this.g[1].run(src) * 2.2 + this.g[2].run(src) + src * .25) * 2.4) * .6;
      } else this.growlEnv = 0;

      let tock = 0;
      if (this.click > .001) {
        this.clickPhase += 1050 / rate;
        tock = Math.sin(TAU * this.clickPhase) * this.click * .3;
        this.click *= Math.exp(-step / .02);
      }
      const joke = Math.max(this.creakEnv * .6, this.growlEnv) * funny;
      this.duck += (1 - .45 * Math.min(joke, 1) - this.duck) * k.slew;
      this.gate += ((this.muted ? 0 : 1) - this.gate) * k.slew;
      this.beat *= 1 - 6 * step;
      out[i] = Math.tanh(((music * this.duck * 2.1 + (creak + roar) * funny) * this.gate + tock) * 1.1) * .9;
    }
    for (let c = 1; c < channels.length; c++) channels[c].set(out);

    if ((this.report += n) >= 768) {
      this.report = 0;
      this.port.postMessage({
        phase: this.phase, elapsed: this.elapsed / rate, countdown: 3 - this.counter / rate,
        growl: this.growlEnv, air: this.air, beat: this.beat, speed: this.speed,
      });
    }
    return true;
  }

  saw(v, p, d) {
    let t = v[p] + d;
    if (t >= 1) t -= 1;
    v[p] = t;
    let y = 2 * t - 1;
    if (t < d) { t /= d; y -= t + t - t * t - 1; }
    else if (t > 1 - d) { t = (t - 1) / d; y -= t * t + t + t + 1; }
    return y;
  }
}
const noise = () => Math.random() * 2 - 1;
registerProcessor('beast', Beast);
