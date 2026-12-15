// ?zoo debug view: every catalog model in a grid on the water next to the boat, at real scale, animated.
// URL list: `?zoo=url[#size=3&fx=flap|wiggle|inst],...` overrides the catalog (raw candidates are rescaled to `size` metres).
import { Group, Matrix4, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { farFlat, waveHeight } from '../ocean/waves.ts';
import {
  createInstanced,
  disposeInstance,
  instantiate,
  loadModel,
  type Instance,
  type InstancedSet,
  type LoadedModel,
  type ModelOpts,
} from './models.ts';

interface Entry {
  url: string;
  name: string;
  size: number | null;
  fx: string;
}
interface Item {
  name: string;
  group: Group;
  inst?: Instance;
  set?: InstancedSet;
  lx: number;
  lz: number;
  lift: number;
  flapping: boolean;
  label: HTMLDivElement;
}

const catalogs = import.meta.glob('../assets/catalog.json', { eager: true, import: 'default' }) as Record<
  string,
  unknown
>;

/** Tolerant reader: an array, or an object holding one, of strings or {file|url|path, id|name|title}. */
function fromCatalog(): Entry[] {
  const raw = Object.values(catalogs)[0] as { models?: unknown } | unknown[] | undefined;
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.models)
      ? raw.models
      : raw && typeof raw === 'object'
        ? Object.values(raw)
        : [];
  const out: Entry[] = [];
  for (const e of list as Array<string | Record<string, string | undefined>>) {
    const f = typeof e === 'string' ? e : String(e['file'] ?? e['url'] ?? e['path'] ?? '');
    if (!f) continue;
    const url = f.startsWith('/') || f.startsWith('http') ? f : `/assets/models/${f.replace(/^.*\//, '')}`;
    const name =
      typeof e === 'string'
        ? f.replace(/^.*\//, '').replace(/\.glb$/, '')
        : String(e['id'] ?? e['name'] ?? e['title'] ?? f);
    out.push({ url, name, size: null, fx: '' });
  }
  return out;
}

function fromParam(v: string): Entry[] {
  return v
    .split(',')
    .filter(Boolean)
    .map((s) => {
      const [url = '', q = ''] = s.split('#');
      const p = new URLSearchParams(q);
      return {
        url,
        name: url.replace(/^.*\//, '').replace(/\.glb$/, ''),
        size: p.has('size') ? Number(p.get('size')) : null,
        fx: p.get('fx') ?? '',
      };
    });
}

export interface Zoo {
  /** Call once per frame after the chase camera: animate, float on the waves, frame the camera. (bx, bz) = boat in LOCAL coordinates. */
  update(t: number, dt: number, camera: PerspectiveCamera, bx: number, bz: number, ox: number, oz: number): void;
  dispose(): void;
}

const _v = new Vector3(),
  _m = new Matrix4();

export function createZoo(scene: Scene, param: string): Zoo {
  const entries = param ? fromParam(param) : fromCatalog();
  const items: Item[] = [];
  const root = new Group();
  scene.add(root);
  let cols = 1,
    spacing = 8,
    rows = 1,
    alive = true;

  const layer = document.createElement('div');
  layer.style.cssText =
    'position:fixed;inset:0;pointer-events:none;font:11px ui-monospace,Menlo,monospace;color:#fff;text-shadow:0 1px 2px #000';
  document.body.appendChild(layer);

  async function add(e: Entry): Promise<void> {
    let model: LoadedModel;
    try {
      model = await loadModel(e.url);
    } catch (err) {
      console.warn('zoo: failed', e.url, err);
      return;
    }
    if (!alive) return;
    const sz = model.bbox.getSize(new Vector3());
    const k = model.scene.getObjectByProperty('isMesh', true)?.matrixWorld.getMaxScaleOnAxis() ?? 1;
    const s = e.size ? e.size / Math.max(sz.x, sz.y, sz.z, 1e-6) : 1;
    const g = new Group();
    const lower = e.name.toLowerCase();
    const flap = e.fx === 'flap' || (/gull|bird/.test(lower) && !model.animations.length);
    const wiggle = e.fx === 'wiggle' || (!model.animations.length && /fish|dolphin|whale|shark/.test(lower));
    const inst = e.fx === 'inst' || (!model.animations.length && /palm|rock|tree/.test(lower));
    const o: ModelOpts = { outline: 0.05 / (s * k), flap: flap ? {} : undefined, wiggle: wiggle ? {} : undefined };
    const it: Item = {
      name: e.name,
      group: g,
      lx: 0,
      lz: 0,
      lift: 0,
      flapping: flap,
      label: document.createElement('div'),
    };
    if (inst) {
      // five copies of a static model, in a tight cluster
      it.set = createInstanced(model, 5, o);
      for (let i = 0; i < 5; i++) {
        _m.makeTranslation(((i % 3) - 1) * sz.x * 0.9, 0, (Math.floor(i / 3) - 0.5) * sz.z * 0.9).scale(
          _v.setScalar(1),
        );
        it.set.set(i, _m, i * 1.7);
      }
      it.set.commit();
      g.add(it.set.root);
    } else {
      it.inst = instantiate(model, o);
      it.inst.play();
      g.add(it.inst.root);
    }
    g.scale.setScalar(s);
    it.lift = (flap ? 3 : 0) - model.bbox.min.y * s * (flap ? 0 : 0.6);
    it.label.textContent = `${e.name}${model.animations.length ? ` · ${model.animations[0]!.name}` : ''}${flap ? ' · flap' : ''}${wiggle ? ' · wiggle' : ''}${inst ? ' · ×5 instanced' : ''}`;
    layer.appendChild(it.label);
    it.label.style.cssText = 'position:absolute;transform:translate(-50%,0);white-space:nowrap';
    root.add(g);
    items.push(it);
    spacing = Math.max(spacing, Math.max(sz.x, sz.z) * s * 1.3 + 2);
    place2();
  }

  function place2(): void {
    cols = Math.max(1, Math.ceil(Math.sqrt(items.length * 1.8)));
    rows = Math.ceil(items.length / cols);
    items.forEach((it, n) => {
      it.lx = ((n % cols) - (cols - 1) / 2) * spacing;
      it.lz = -14 - Math.floor(n / cols) * spacing;
    });
  }

  for (const e of entries) void add(e);

  return {
    update(t, dt, camera, bx, bz, ox, oz) {
      for (const it of items) {
        const x = bx + it.lx,
          z = bz + it.lz;
        it.group.position.set(x, waveHeight(x + ox, z + oz, t) * farFlat(x, z, bx, bz) + it.lift, z);
        it.inst?.mixer?.update(dt);
        _v.set(x, it.group.position.y, z).project(camera);
        const vis = _v.z < 1;
        it.label.style.display = vis ? '' : 'none';
        it.label.style.left = `${(_v.x * 0.5 + 0.5) * innerWidth}px`;
        it.label.style.top = `${(-_v.y * 0.5 + 0.5) * innerHeight + 24}px`;
      }
      // frame the grid: high and behind the boat
      const w = cols * spacing,
        d = rows * spacing,
        cz = bz - 14 - ((rows - 1) * spacing) / 2;
      const dist = Math.max(w * 0.5 + d * 0.3, 8);
      camera.position.set(bx, 2 + dist * 0.45, cz + dist * 0.8);
      _v.set(bx, 1, cz);
      camera.lookAt(_v);
    },
    dispose() {
      alive = false;
      for (const it of items) {
        if (it.inst) disposeInstance(it.inst);
        it.set?.dispose();
      }
      root.removeFromParent();
      layer.remove();
    },
  };
}
