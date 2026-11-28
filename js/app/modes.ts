/**
 * ARCADE: extra offline modes that have nothing to do with TETR.IO (no server, own records).
 * They run on the same game core with classic genre rules: marathon with levels, digging through
 * garbage, survival, 20G, a 4-wide combo well and a board that grows as you clear lines.
 */
import type { Stage } from '../tetrio/game/officialgame';

export interface ArcadeMode {
  id: string;
  label: string;
  sub: string;
  /** game options on top of the common ones */
  options: Record<string, unknown>;
  /** clear this many lines to finish (a win) */
  lines?: number;
  /** staged board sizes (EXPANSION) */
  stages?: Stage[];
  /** what the personal best measures: fastest finish, most lines or longest survival */
  best: 'time' | 'lines' | 'survival' | 'score';
}

export const ARCADE_MODES: ArcadeMode[] = [
  {
    id: 'marathon', label: 'MARATHON', sub: '150 lines; gravity rises with every level', best: 'score', lines: 150,
    options: { levels: true, levelspeed: 1, levelgbase: 0.8, levelgspeed: 0.007, objective_type: 'lines', objective_count: 150 },
  },
  {
    id: 'dig', label: 'DIG', sub: 'the bottom is always full of garbage: clear 100 lines', best: 'time', lines: 100,
    options: { survivalmode: 'layer', survival_layer_amt: 9, survival_messiness: 0.3, g: 0.02, objective_type: 'lines', objective_count: 100 },
  },
  {
    id: 'survival', label: 'SURVIVAL', sub: 'garbage rises every second: hold on as long as you can', best: 'survival',
    options: { survivalmode: 'timer', survival_timer_itv: 60, survival_messiness: 0.4, survival_cap: 0, g: 0.04 },
  },
  {
    id: 'master', label: 'MASTER', sub: 'maximum gravity (20G) from the first piece', best: 'lines',
    options: { g: 20, gravitymay20g: true, locktime: 30 },
  },
  {
    id: 'combo4', label: '4-WIDE', sub: 'a 4 column well: chain the longest combo', best: 'lines',
    options: { boardwidth: 4, boardheight: 20, g: 0.02 },
  },
  {
    id: 'expansion', label: 'EXPANSION', sub: 'starts on a tiny 4x6 board that grows every few lines up to 10x20', best: 'time',
    options: { g: 0.02 },
    stages: [
      { w: 4, h: 6, lines: 4 }, { w: 5, h: 8, lines: 5 }, { w: 6, h: 10, lines: 6 }, { w: 7, h: 12, lines: 7 },
      { w: 8, h: 14, lines: 8 }, { w: 9, h: 17, lines: 9 }, { w: 10, h: 20, lines: 10 },
    ],
  },
];

export const arcadeMode = (id: string | undefined): ArcadeMode | undefined => ARCADE_MODES.find((m) => m.id === id);
