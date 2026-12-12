/** The wall chart's picture: a hand-inked sea chart on parchment, drawn once to a canvas (deterministic, no assets). */
import { CanvasTexture, LinearFilter } from 'three';

const W = 512,
  H = 352;

export function chartTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  let s = 7;
  const rnd = (): number => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  g.fillStyle = '#e9d9ae';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(150,105,55,${0.025 + rnd() * 0.05})`;
    g.beginPath();
    g.arc(rnd() * W, rnd() * H, 12 + rnd() * 44, 0, 7);
    g.fill();
  }
  g.strokeStyle = 'rgba(70,90,110,.28)';
  g.lineWidth = 1;
  for (let x = 40; x < W; x += 64) line(g, x, 20, x, H - 20);
  for (let y = 40; y < H; y += 64) line(g, 20, y, W - 20, y);
  // islands: wobbly blobs with a darker rim and a few contour rings
  const isles: [number, number, number][] = [
    [120, 110, 46],
    [330, 90, 30],
    [400, 230, 52],
    [190, 250, 26],
    [70, 275, 18],
  ];
  for (const [cx, cy, r] of isles) {
    for (const k of [1, 0.62, 0.3]) {
      blob(g, cx, cy, r * k, k === 1 ? '#c8b27a' : 'rgba(0,0,0,0)', 'rgba(60,40,25,.8)', k === 1 ? 2.2 : 1);
    }
  }
  g.setLineDash([7, 6]);
  g.strokeStyle = '#a3322b';
  g.lineWidth = 2.4;
  g.beginPath();
  g.moveTo(60, 190);
  g.bezierCurveTo(150, 170, 200, 150, 250, 180);
  g.bezierCurveTo(300, 210, 340, 150, 396, 180);
  g.stroke();
  g.setLineDash([]);
  // compass rose
  g.save();
  g.translate(446, 62);
  g.fillStyle = 'rgba(60,40,25,.85)';
  for (let i = 0; i < 4; i++) {
    g.rotate(Math.PI / 2);
    g.beginPath();
    g.moveTo(0, -30);
    g.lineTo(6, -6);
    g.lineTo(-6, -6);
    g.fill();
  }
  g.restore();
  g.strokeStyle = 'rgba(60,40,25,.9)';
  g.lineWidth = 4;
  g.strokeRect(6, 6, W - 12, H - 12);
  g.lineWidth = 1;
  g.strokeRect(14, 14, W - 28, H - 28);
  const t = new CanvasTexture(c);
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  return t;
}

function line(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

function blob(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  ink: string,
  w: number,
): void {
  g.beginPath();
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI * 2,
      k = r * (0.82 + 0.28 * Math.sin(a * 3 + cx) * Math.cos(a * 2 + cy));
    g[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * k, cy + Math.sin(a) * k * 0.82);
  }
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = ink;
  g.lineWidth = w;
  g.stroke();
}
