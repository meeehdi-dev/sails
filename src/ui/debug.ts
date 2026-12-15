// Minimal DOM panel, only built with ?debug (the control hints belong to the shell).
import { waveParams } from '../ocean/waves.ts';
import { skyParams } from '../sky/sky.ts';
import { WEATHER_STATES, type Weather, type WeatherState } from '../sky/weather.ts';
import type { PostFx } from '../render/renderer.ts';
import type { Wind } from '../world/wind.ts';
import { G } from '../uniforms.ts';

export interface DebugState {
  hour: number;
  auto: boolean;
}
export interface DebugUI {
  /** Call once per frame with the frame dt (seconds) and boat speed (m/s). */
  update(dt: number, speed: number, seed: number, x: number, z: number, weather: Weather, wind: Wind): void;
  /** Reflect an externally changed hour into the slider. */
  setHour(h: number): void;
}

const CSS = `
#ui{position:fixed;top:10px;left:10px;width:232px;padding:10px;border-radius:8px;background:rgba(10,14,30,.55);backdrop-filter:blur(6px);color:#e8eefc;font:12px/1.4 ui-monospace,Menlo,monospace;user-select:none}
#ui .row{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:4px 0}
#ui input[type=range]{width:112px}
#ui span{opacity:.7;min-width:44px;text-align:right}`;

export function createDebugUI(
  enabled: boolean,
  state: DebugState,
  lamp: { lampOn: boolean },
  shadow: { shadows: boolean; godrays: number; fx: PostFx },
  /** The ?weather override (null = the seeded schedule); main reads it every frame, so changing it switches live (no fade). */
  forced: { weather: WeatherState | null },
): DebugUI {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  if (!enabled) return { update() {}, setHour() {} };

  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.appendChild(ui);
  const fps = document.createElement('div');
  const where = document.createElement('div');
  const wx = document.createElement('div');
  ui.append(fps, where, wx);

  const row = (label: string, el: HTMLElement, out?: HTMLElement): void => {
    const r = document.createElement('div');
    r.className = 'row';
    r.append(label, el);
    if (out) r.appendChild(out);
    ui.appendChild(r);
  };
  const slider = (
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    set: (v: number) => void,
    fmt?: (v: number) => string,
  ): HTMLInputElement => {
    const el = document.createElement('input');
    el.type = 'range';
    el.min = String(min);
    el.max = String(max);
    el.step = String(step);
    el.value = String(value);
    const out = fmt ? document.createElement('span') : undefined;
    const apply = (): void => {
      set(+el.value);
      if (out) out.textContent = fmt!(+el.value);
    };
    el.addEventListener('input', apply);
    el.addEventListener('change', () => el.blur()); // keep arrow keys for steering
    apply();
    row(label, el, out);
    return el;
  };
  const check = (label: string, value: boolean, set: (v: boolean) => void): HTMLInputElement => {
    const el = document.createElement('input');
    el.type = 'checkbox';
    el.checked = value;
    el.addEventListener('input', () => set(el.checked));
    el.addEventListener('change', () => el.blur());
    row(label, el);
    return el;
  };
  const clock = (h: number): string =>
    `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;

  const time = slider(
    'Time',
    0,
    24,
    0.05,
    state.hour,
    (v) => {
      state.hour = v;
    },
    clock,
  );
  const timeOut = time.nextElementSibling as HTMLElement;
  const follow = check('Follow world clock', state.auto, (v) => {
    state.auto = v;
  });
  // Dragging the slider takes over from the world clock (added after `follow` exists; slider() runs its setter at creation).
  time.addEventListener('input', () => {
    state.auto = false;
    follow.checked = false;
  });
  const lampBox = check('Lamp (L)', lamp.lampOn, (v) => {
    lamp.lampOn = v;
  });
  check('Shadows', shadow.shadows, (v) => {
    shadow.shadows = v;
  });
  slider('Godrays', 0, 2, 0.05, 1, (v) => {
    shadow.godrays = v;
  });
  const fxSep = document.createElement('div');
  fxSep.className = 'row';
  fxSep.textContent = '— Post —';
  ui.appendChild(fxSep);
  const fxNames: Record<keyof PostFx, string> = {
    haze: 'Haze',
    bloom: 'Bloom',
    grade: 'Grade',
    vignette: 'Vignette',
    grain: 'Grain',
    flare: 'Lens flare',
    reflect: 'Reflections',
  };
  for (const k of Object.keys(fxNames) as (keyof PostFx)[])
    slider(fxNames[k], 0, 2, 0.05, shadow.fx[k], (v) => {
      shadow.fx[k] = v;
    });
  const wxRow = document.createElement('div');
  wxRow.className = 'row';
  wxRow.style.flexWrap = 'wrap';
  const wxBtns = new Map<WeatherState | null, HTMLButtonElement>();
  for (const st of [null, ...WEATHER_STATES]) {
    const b = document.createElement('button');
    b.textContent = st ?? 'auto';
    b.addEventListener('click', () => {
      forced.weather = st;
      b.blur();
    });
    wxBtns.set(st, b);
    wxRow.appendChild(b);
  }
  ui.appendChild(wxRow);
  const copy = document.createElement('button');
  copy.textContent = 'Copy values';
  copy.addEventListener('click', () => {
    const json = JSON.stringify({ godrays: shadow.godrays, ...shadow.fx });
    const fallback = (): void => void prompt('Copy these values:', json);
    if (!navigator.clipboard) fallback();
    else
      navigator.clipboard.writeText(json).then(() => {
        copy.textContent = 'Copied!';
        setTimeout(() => (copy.textContent = 'Copy values'), 1200);
      }, fallback);
    copy.blur();
  });
  row('Post values', copy);
  slider(
    'Waves',
    0.2,
    1.8,
    0.05,
    1,
    (v) => {
      waveParams.strength = v; // main multiplies in the weather cap and writes uWaveStr
    },
    (v) => v.toFixed(2),
  );
  slider(
    'Fog',
    0.0008,
    0.03,
    0.0002,
    skyParams.fogDens,
    (v) => {
      skyParams.fogDens = v;
    },
    (v) => v.toFixed(4),
  );
  const sep = document.createElement('div');
  sep.className = 'row';
  sep.textContent = '— Water —';
  ui.appendChild(sep);
  check('Transparency', true, (v) => {
    G.uTransp.value = v ? 1 : 0;
  });
  slider('Scatter', 0, 2, 0.05, 1, (v) => {
    G.uScatter.value = v;
  });
  slider('Sparkles', 0, 2, 0.05, 1, (v) => {
    skyParams.sparkle = v; // sky.update multiplies in the weather and writes uSparkle
  });
  check('Caustics', true, (v) => {
    G.uCausOn.value = v ? 1 : 0;
  });
  slider('Crest foam', 0, 2, 0.05, 1, (v) => {
    G.uCrest.value = v;
  });
  slider('Facets', 0, 1, 0.05, 0.6, (v) => {
    G.uFacets.value = v;
  });
  slider('Refraction', 0, 1, 0.05, 0.5, (v) => {
    G.uRefr.value = v;
  });

  let acc = 1, // > 0.5 so the first frame fills the readouts
    n = 1;
  return {
    update(dt, speed, seed, x, z, weather, wind) {
      acc += dt;
      n++;
      if (acc > 0.5) {
        fps.textContent = `${Math.round(n / acc)} fps · ${(speed * 1.94).toFixed(1)} kn`;
        where.textContent = `seed ${seed} · x ${x.toFixed(0)} z ${z.toFixed(0)}`;
        wx.textContent = `${weather.state} · fog ${weather.fog.toFixed(2)} grey ${weather.grey.toFixed(2)} · wind×${weather.windCap.toFixed(2)} waves×${weather.waveCap.toFixed(2)} · from ${Math.round((Math.atan2(-wind.x, wind.z) * 180) / Math.PI + 360) % 360}° str ${wind.strength.toFixed(2)}`;
        acc = 0;
        n = 0;
      }
      for (const [st, b] of wxBtns) b.style.outline = st === forced.weather ? '2px solid #ffd27a' : '';
      lampBox.checked = lamp.lampOn;
      follow.checked = state.auto;
      time.value = String(state.hour);
      timeOut.textContent = clock(state.hour);
    },
    setHour(h) {
      state.hour = h;
    },
  };
}
