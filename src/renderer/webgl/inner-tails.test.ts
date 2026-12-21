import { describe, expect, test } from 'vitest';
import { straightCorner } from '../../test-helpers/stroke-corners.js';
import { sharpCorner } from './inner-tails.js';

const ORIGIN = { x: 0, y: 0 };

describe('sharpCorner', () => {
    test('a corner measuring 88.99° is sharp, because treating it as square would overhang the neighbor by more than 0.026 units', () => {
        expect(sharpCorner(ORIGIN, [1, 0], straightCorner(0, 88.99))).not.toBeNull();
    });
});
