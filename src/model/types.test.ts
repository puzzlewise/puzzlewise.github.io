import { describe, expectTypeOf, it } from 'vitest';
import type { GameState } from './types.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';

describe('GameState.composableConfig', () => {
    it('mirrors ComposableConfig apart from tabDebug because the model layer may not import the puzzle layer', () => {
        expectTypeOf<Omit<ComposableConfig, 'tabDebug'>>().toEqualTypeOf<NonNullable<GameState['composableConfig']>>();
    });
});
