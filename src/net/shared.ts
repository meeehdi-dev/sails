// The shared map over the wire: visit posts and chart fetches. Strictly online: offline just means nothing happens (no queue).
import { CELL } from '../world/gen.ts';
import {
  cellsParam,
  parseChartsRes,
  parseVisitRes,
  parseVisitsRes,
  type CellRef,
  type ChartedIsland,
  type VisitKind,
  type VisitRes,
  type VisitRow,
} from '../shared/discoveries.ts';
import type { Online } from './online.ts';

/** Unknown token, server too old or in trouble, rate limited: try later; anything else is a refusal for good. */
export const transient = (status: number): boolean =>
  status === 0 || status === 401 || status === 404 || status === 405 || status === 429 || status >= 500;

/** Wait (ms) before retry number `tries` (0-based) of a refused visit post (403 = no fresh position yet, or the socket is still authenticating); null = give up (~4 min in all). */
export const visitRetryMs = (tries: number): number | null =>
  tries < 10 ? Math.min(30_000, 4000 * (tries + 1)) : null;

/** Records a map event (city visit, island passed, light sighted, hidden spot, festival) on the server. Null while offline or refused. */
export async function postVisit(online: Pick<Online, 'api'>, kind: VisitKind, key: string): Promise<VisitRes | null> {
  const r = await online.api('POST', '/v1/visits', { kind, key });
  return r?.ok ? parseVisitRes(r.data) : null;
}

/** The player's own record. Null while offline. */
export async function fetchVisits(online: Pick<Online, 'api'>): Promise<VisitRow[] | null> {
  const r = await online.api('GET', '/v1/visits');
  return r?.ok ? parseVisitsRes(r.data) : null;
}

/** The cells within `radius` of a world position, nearest square only (at most (2r+1)^2). */
export function cellsAround(x: number, z: number, radius: number): CellRef[] {
  const cx = Math.floor(x / CELL),
    cz = Math.floor(z / CELL);
  const out: CellRef[] = [];
  for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) out.push([cx + dx, cz + dz]);
  return out;
}

export async function fetchCharts(
  online: Pick<Online, 'api'>,
  cells: readonly CellRef[],
): Promise<ChartedIsland[] | null> {
  const r = await online.api('GET', `/v1/charts?cells=${cellsParam(cells)}`);
  return r?.ok ? parseChartsRes(r.data) : null;
}

/** The newest discoveries anywhere (the first look at the shared map). */
export async function fetchRecentCharts(online: Pick<Online, 'api'>): Promise<ChartedIsland[] | null> {
  const r = await online.api('GET', '/v1/charts?recent=1');
  return r?.ok ? parseChartsRes(r.data) : null;
}
