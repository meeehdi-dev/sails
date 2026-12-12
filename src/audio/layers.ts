import {
  windParams,
  washParams,
  seaParams,
  lapRate,
  lapActivity,
  calmNorm,
  MAX_LAP_GAIN,
  LAP_QUIET_RATE,
  type AudioState,
  type WindParams,
  type WashParams,
  type SeaParams,
} from './state.ts';

/** Update the audio params at ~20 Hz; setTargetAtTime smooths in between. */
const TICK = 0.05;
const TC = 0.25;
/** Lapping tunables (adjust by ear): blip length (s), band (Hz), hull lanes, distance of the blip from the hull centre (m). */
const LAP_DUR: readonly [number, number] = [0.06, 0.2],
  LAP_BAND: readonly [number, number] = [400, 1200],
  LAP_Q = 1.1,
  LAP_LANES = 3,
  LAP_DIST: readonly [number, number] = [1, 2.2];
const LAP_CALM_GAIN = 0.4; // blip loudness multiplier in dead-calm water (1 offshore)
/** Gust: +-this fraction of the wind gain. */
const GUST_AMT = 0.2;
/** Hull rush emitters: [forward m, right m] from the boat centre (bow-port, midships-starboard). */
const RUSH_POS: readonly (readonly [number, number])[] = [
  [2.2, -0.5],
  [0.3, 0.9],
];

/** Seamless looping noise: the tail is cross-faded into the head. 'pink' ~ Paul Kellet filter, 'brown' = integrated white. */
export function makeNoiseBuffer(ctx: BaseAudioContext, seconds: number, kind: 'pink' | 'brown'): AudioBuffer {
  const rate = ctx.sampleRate,
    len = Math.floor(seconds * rate),
    fade = Math.floor(rate * 1.5);
  const buf = ctx.createBuffer(2, len, rate);
  const raw = new Float32Array(len + fade);
  for (let c = 0; c < 2; c++) {
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      last = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'pink') {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        raw[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
      } else {
        last = (last + 0.02 * w) / 1.02;
        raw[i] = last * 3.5;
      }
    }
    const out = buf.getChannelData(c);
    for (let i = 0; i < len; i++) {
      if (i < fade) {
        const a = ((i / fade) * Math.PI) / 2;
        out[i] = raw[i]! * Math.sin(a) + raw[len + i]! * Math.cos(a);
      } else out[i] = raw[i]!;
    }
  }
  return buf;
}

function startLoop(ctx: BaseAudioContext, buf: AudioBuffer): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.start(0, Math.random() * buf.duration); // random offset: no repeated seam/phase between layers or sessions
  return src;
}

function setXYZ(p: PannerNode, x: number, y: number, z: number, t: number): void {
  p.positionX.setTargetAtTime(x, t, 0.05);
  p.positionY.setTargetAtTime(y, t, 0.05);
  p.positionZ.setTargetAtTime(z, t, 0.05);
}

export interface Layers {
  update(s: AudioState, dt: number): void;
  dispose(): void;
}

/** Wind + water layers, all connected to `bus`. Nodes are created once; update() only schedules params. */
export function createLayers(ctx: AudioContext, bus: AudioNode): Layers {
  const pink = makeNoiseBuffer(ctx, 14, 'pink');
  const brown = makeNoiseBuffer(ctx, 17, 'brown'); // different lengths: layers never realign
  const nodes: AudioNode[] = [];
  const srcs: AudioBufferSourceNode[] = [];
  const mk = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };
  const filter = (type: BiquadFilterType, f: number, q: number): BiquadFilterNode => {
    const n = mk(ctx.createBiquadFilter());
    n.type = type;
    n.frequency.value = f;
    n.Q.value = q;
    return n;
  };
  const gain = (v: number): GainNode => {
    const g = mk(ctx.createGain());
    g.gain.value = v;
    return g;
  };

  // Every layer goes through a positioned panner (local space, same as the listener). The noise is decorrelated per layer.
  const panner = (ref: number, roll: number): PannerNode => {
    const p = mk(ctx.createPanner());
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = roll;
    p.connect(bus);
    return p;
  };

  // Wind at the sail: pink → bandpass → lowpass → gain → panner (mast head).
  const windSrc = startLoop(ctx, pink);
  srcs.push(windSrc);
  const windBand = filter('bandpass', 400, 0.4),
    windLow = filter('lowpass', 2000, 0.5),
    windGain = gain(0);
  const windPan = panner(12, 0.5);
  windSrc.connect(windBand);
  windBand.connect(windLow);
  windLow.connect(windGain);
  windGain.connect(windPan);
  // Whistle: narrow band of the same noise at a different offset, same position.
  const whSrc = startLoop(ctx, pink);
  srcs.push(whSrc);
  const whBand = filter('bandpass', 1500, 9),
    whGain = gain(0);
  whSrc.connect(whBand);
  whBand.connect(whGain);
  whGain.connect(windPan);

  // Hull rush: two decorrelated sources, bow-port and midships-starboard.
  const rush = RUSH_POS.map(() => {
    const src = startLoop(ctx, pink);
    srcs.push(src);
    const band = filter('bandpass', 600, 0.6),
      low = filter('lowpass', 2500, 0.5),
      gn = gain(0),
      pan = panner(6, 0.8);
    src.connect(band);
    band.connect(low);
    low.connect(gn);
    gn.connect(pan);
    return { band, low, gn, pan };
  });

  // Hull lapping: continuous noise lanes, each bandpassed and gated by a short envelope (no node churn).
  const lap = Array.from({ length: LAP_LANES }, () => {
    const src = startLoop(ctx, pink);
    srcs.push(src);
    const band = filter('bandpass', 700, LAP_Q),
      env = gain(0),
      pan = panner(3, 1);
    src.connect(band);
    band.connect(env);
    env.connect(pan);
    return { band, env, pan, free: 0 };
  });

  // Sea rumble: low rolling brown noise under the hull.
  const seaSrc = startLoop(ctx, brown);
  srcs.push(seaSrc);
  const seaLow = filter('lowpass', 250, 0.7),
    seaGain = gain(0),
    seaPan = panner(12, 0.5);
  seaSrc.connect(seaLow);
  seaLow.connect(seaGain);
  seaGain.connect(seaPan);

  const wp: WindParams = { gain: 0, bandFreq: 0, lowFreq: 0, whistleGain: 0, whistleFreq: 0 };
  const hp: WashParams = { gain: 0, freq: 0, lowFreq: 0 };
  const sp: SeaParams = { gain: 0, freq: 0, swell: 0 };
  let acc = 0,
    clock = 0,
    gust = 0,
    lapDebt = 0;

  /** Poisson lapping blips: pick a free lane, put it at a random spot around the hull, schedule its envelope. */
  function scheduleLap(s: AudioState, t: number): void {
    lapDebt += lapRate(s.calm, lapActivity(s)) * (s.quiet ? LAP_QUIET_RATE : 1) * TICK;
    if (lapDebt < 1) return;
    lapDebt -= 1;
    const lane = lap.find((l) => l.free <= t);
    if (!lane) return;
    const dur = LAP_DUR[0] + Math.random() * (LAP_DUR[1] - LAP_DUR[0]);
    const peak =
      MAX_LAP_GAIN *
      (0.5 + 0.5 * Math.random()) *
      (LAP_CALM_GAIN + (1 - LAP_CALM_GAIN) * calmNorm(s.calm)) *
      (s.quiet ? 0.6 : 1);
    const a = Math.random() * Math.PI * 2 * 0.8 + 0.1 * Math.PI * 2,
      r = LAP_DIST[0] + Math.random() * (LAP_DIST[1] - LAP_DIST[0]); // anywhere around the hull
    lane.band.frequency.setValueAtTime(LAP_BAND[0] + Math.random() * (LAP_BAND[1] - LAP_BAND[0]), t);
    lane.pan.positionX.setValueAtTime(s.x + Math.cos(a) * r, t);
    lane.pan.positionY.setValueAtTime(s.y, t);
    lane.pan.positionZ.setValueAtTime(s.z + Math.sin(a) * r, t);
    lane.env.gain.cancelScheduledValues(t);
    lane.env.gain.setValueAtTime(0, t);
    lane.env.gain.linearRampToValueAtTime(peak, t + dur * 0.35);
    lane.env.gain.linearRampToValueAtTime(0, t + dur);
    lane.free = t + dur + 0.02;
  }

  function update(s: AudioState, dt: number): void {
    acc += dt;
    clock += dt;
    // Gust: mean-reverting random walk (cheap, every frame).
    gust += (-gust * 0.3 + (Math.random() - 0.5) * 2.2) * dt;
    gust = Math.min(1, Math.max(-1, gust));
    if (acc < TICK) return;
    acc = 0;
    const t = ctx.currentTime;
    const g = 1 + GUST_AMT * gust;
    windParams(s, wp);
    washParams(s, hp);
    seaParams(s, sp);
    windGain.gain.setTargetAtTime(wp.gain * g, t, TC);
    windBand.frequency.setTargetAtTime(wp.bandFreq * (1 + 0.15 * gust), t, TC);
    windLow.frequency.setTargetAtTime(wp.lowFreq, t, TC);
    setXYZ(windPan, s.x, s.y + 6, s.z, t);
    setXYZ(seaPan, s.x, s.y - 1, s.z, t);
    whGain.gain.setTargetAtTime(wp.whistleGain * Math.max(0, 0.5 + gust), t, TC);
    whBand.frequency.setTargetAtTime(wp.whistleFreq * (1 + 0.1 * Math.sin(clock * 0.2)), t, TC);

    const rx = -s.fz,
      rz = s.fx; // right of the boat (forward is -Z, right +X)
    for (let i = 0; i < rush.length; i++) {
      const r = rush[i]!,
        [f, side] = RUSH_POS[i]!;
      r.gn.gain.setTargetAtTime(hp.gain * 0.5, t, 0.15);
      r.band.frequency.setTargetAtTime(hp.freq * (i ? 0.8 : 1), t, TC);
      r.low.frequency.setTargetAtTime(hp.lowFreq, t, TC);
      setXYZ(r.pan, s.x + s.fx * f + rx * side, s.y, s.z + s.fz * f + rz * side, t);
    }
    scheduleLap(s, t);

    // Slow swells: two incommensurate sines scaled by wave height.
    const swell = 0.5 + 0.5 * Math.sin(clock * 0.21) * (0.6 + 0.4 * Math.sin(clock * 0.067));
    seaGain.gain.setTargetAtTime(sp.gain * (1 - 0.4 * sp.swell + 0.4 * sp.swell * swell), t, 0.4);
    seaLow.frequency.setTargetAtTime(sp.freq * (0.8 + 0.4 * swell), t, 0.4);
  }

  function dispose(): void {
    for (const s of srcs) {
      s.stop();
      s.disconnect();
    }
    for (const n of nodes) n.disconnect();
  }
  return { update, dispose };
}
