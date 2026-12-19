import type { GameState } from '../model/types.js';
import { configKeyForCutStyle } from '../game/cut-style-strategies.js';

export function traceSetVersionOf(state: GameState): number | undefined {
    const key = configKeyForCutStyle(state.cutStyle);
    const config = key && state[key];
    return config && 'traceSetVersion' in config ? config.traceSetVersion : undefined;
}
