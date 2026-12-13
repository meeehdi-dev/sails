// The shared map over the wire: queued discovery claims (outbox) and chart fetches. Offline just means nothing happens.
import { CELL } from '../world/gen.ts';
import {
  cellsParam,
  parseChartsRes,
  parseDiscoveryRes,
  type CellRef,
  type ChartedIsland,
  type DiscoveryRes,
} from '../shared/discoveries.ts';
import type { Online } from './online.ts';
import type { Outbox } from './outbox.ts';

export const DISCOVERY_KIND = 'discovery';

/** Claim an island: replayed in order once online. The server decides who was first. */
export const claimIsland = (outbox: Outbox, islandId: string): void =>
  outbox.enqueue(DISCOVERY_KIND, islandId, { islandId });

/** Unknown token, server too old or in trouble, rate limited: try later; anything else is a refusal for good. */
export const transient = (status: number): boolean =>
  status === 0 || status === 401 || status === 404 || status === 405 || status === 429 || status >= 500;

export function handleClaims(
  outbox: Outbox,
  online: Pick<Online, 'api'>,
  onResult: (islandId: string, r: DiscoveryRes) => void,
): void {
  outbox.setHandler(DISCOVERY_KIND, async (payload) => {
    const islandId = (payload as { islandId?: unknown } | null)?.islandId;
    if (typeof islandId !== 'string') return 'drop';
    const r = await online.api('POST', '/v1/discoveries', { islandId });
    if (!r) return 'retry';
    if (r.ok) {
      const res = parseDiscoveryRes(r.data);
      if (res) onResult(islandId, res);
      return 'ok';
    }
    return transient(r.status) ? 'retry' : 'drop';
  });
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
