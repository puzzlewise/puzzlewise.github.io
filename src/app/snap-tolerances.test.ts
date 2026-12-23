import { describe, it, expect } from 'vitest';
import { makeGameState } from '../test-helpers/fixtures.js';
import { getActiveTolerance, getActiveRotationTolerance } from '../ui/index.js';
import { activeSnapTolerances } from './snap-tolerances.js';

describe('activeSnapTolerances', () => {
    it('derives the position tolerance from image width and column count', () => {
        const state = makeGameState({
            imageSize: { width: 1200, height: 800 },
            gridSize: { cols: 12, rows: 8 },
        });

        expect(activeSnapTolerances(state)).toEqual({
            tolerancePx: getActiveTolerance(1200, 12),
            rotationToleranceDeg: getActiveRotationTolerance(),
        });
    });
});
