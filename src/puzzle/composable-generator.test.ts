import { describe, it, expect, vi } from 'vitest';
import { generateComposablePuzzle } from './composable-generator.js';
import { generateTopologyPuzzle } from './topology/generator.js';

vi.mock('./topology/generator.js', () => ({ generateTopologyPuzzle: vi.fn() }));

describe('generateComposablePuzzle', () => {
    it('passes 4 px² as the minimum piece area when the config has none because a share link without a stored minimum reproduces with it', () => {
        generateComposablePuzzle(3, 3, { width: 90, height: 90 }, 1);
        expect(vi.mocked(generateTopologyPuzzle).mock.lastCall?.[4]?.minPieceArea).toBe(4);
    });
});
