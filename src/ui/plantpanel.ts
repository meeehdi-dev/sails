/**
 * The plant panel: the shared letter sheet (focus, Esc and Tab handled there) with the plant's state and its actions: water, gather
 * seeds, plant a seed when the pot is empty, open or close the porthole (an open one lets rain water the plant).
 * Every action re-shows the sheet with the new state.
 */
import { LAST_STAGE, canWater, localDay, lush } from '../plant/growth.ts';
import type { Garden } from '../plant/garden.ts';
import { SPECIES, speciesById } from '../plant/species.ts';
import type { Letter, LetterAction } from './letter.ts';

export interface PlantPanelOptions {
  garden: Garden;
  letter: Letter;
  canOpen(): boolean;
  /** What a hand watering does (sparkle, sound). */
  onWater?(): void;
}
export interface PlantPanel {
  open(): void;
}

const STAGE_TEXT = [
  'A seed, tucked in the soil.',
  'A first green sprout.',
  'Leaves, unfurling.',
  'A bud, holding on.',
  'In bloom.',
  'Gone to seed.',
];

export function createPlantPanel(o: PlantPanelOptions): PlantPanel {
  const g = o.garden;
  function open(): void {
    if (!o.canOpen()) return;
    const p = g.pot,
      sp = speciesById(p.species),
      day = localDay(Date.now(), new Date().getTimezoneOffset());
    const again = (run: () => void) => (): void => {
      run();
      open();
    };
    const actions: LetterAction[] = [];
    let note: string | null = g.state.open ? 'The porthole is open: rain will water the plant.' : null;
    if (sp) {
      if (p.stage >= LAST_STAGE)
        actions.push({ label: 'Gather seeds', primary: true, run: again(() => void g.gather()) });
      if (canWater(p, day))
        actions.push({
          label: 'Water',
          primary: p.stage < LAST_STAGE,
          run: again(() => {
            if (g.waterByHand()) o.onWater?.();
          }),
        });
      else note = `Watered today. ${note ?? ''}`.trim();
    } else {
      for (const s of SPECIES.filter((x) => (g.state.seeds[x.id] ?? 0) > 0))
        actions.push({ label: `Plant ${s.name} (${g.state.seeds[s.id]})`, run: again(() => void g.sow(s.id)) });
      if (actions.length === 0) note = 'No seeds yet. Cities give one, and so does a plant in flower.';
      else actions[0]!.primary = true;
    }
    actions.push({
      label: g.state.open ? 'Close the porthole' : 'Open the porthole',
      run: again(() => g.setOpen(!g.state.open)),
    });
    const more = sp && lush(p) > 0 ? ' It looks well looked after.' : '';
    o.letter.show({
      title: sp ? sp.name : 'An empty pot',
      lines: sp ? [sp.line, STAGE_TEXT[p.stage]! + more] : ['Soil, sun from the porthole, and room for a seed.'],
      note,
      actions,
    });
  }
  return { open };
}
