import { expect, it } from 'vitest';
import { parseCssColor } from '../renderer/css-color.js';
import { MAX_PLAYERS } from '../rooms/protocol.js';
import { PLAYER_COLORS } from './player-colors.js';

it('gives every player a different color the renderer can read', () => {
    const parsed = PLAYER_COLORS.map((color) => parseCssColor(color));

    expect(parsed).not.toContain(null);
    expect(new Set(parsed.map(String)).size).toBe(MAX_PLAYERS);
});
