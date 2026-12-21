import { describe, it, expect, beforeAll } from 'vitest';
import { createNewGame } from '../game/init.js';
import { registerTabGenerator } from '../puzzle/topology/generator-registry.js';
import { tracedTabGenerator } from '../puzzle/topology/traced-tab-generator.js';
import { imageSize, SEED, styles, viewport } from '../test-helpers/generation-style-cases.js';
import type { GameState } from './types.js';

beforeAll(() => {
    registerTabGenerator(tracedTabGenerator);
});

describe('generated pieces', () => {
    for (const style of styles) {
        describe(style.name, () => {
            let state: GameState;

            beforeAll(() => {
                state = createNewGame('img', imageSize, viewport, style.grid, {
                    ...style.options,
                    seed: SEED,
                });
            });

            it('carries -1 in both mate fields or in neither, and every mate points back, so border and interior edges stay distinguishable', () => {
                const owners = new Map(state.pieces.flatMap((p) => p.edges.map((e) => [e.id, { edge: e, pieceId: p.id }] as const)));
                let borderEdges = 0;
                for (const piece of state.pieces) {
                    for (const edge of piece.edges) {
                        const label = `piece ${piece.id} edge ${edge.id}`;
                        expect(edge.mateEdgeId === -1, label).toBe(edge.matePieceId === -1);
                        if (edge.mateEdgeId === -1) {
                            borderEdges++;
                            continue;
                        }
                        const mate = owners.get(edge.mateEdgeId);
                        expect(mate?.edge.mateEdgeId, label).toBe(edge.id);
                        expect(mate?.pieceId, label).toBe(edge.matePieceId);
                        expect(mate?.edge.matePieceId, label).toBe(piece.id);
                    }
                }
                expect(borderEdges).toBeGreaterThan(0);
            });

            it('keeps every piece in its own local frame because edge coordinates are piece-local, not world or image coordinates', () => {
                for (const { id, bounds } of state.pieces) {
                    expect(Math.abs(bounds.minX), `piece ${id}`).toBeLessThan((bounds.maxX - bounds.minX) / 4);
                    expect(Math.abs(bounds.minY), `piece ${id}`).toBeLessThan((bounds.maxY - bounds.minY) / 4);
                }
            });
        });
    }
});
