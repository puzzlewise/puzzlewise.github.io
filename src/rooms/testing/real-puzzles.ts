import { runGeneration, type GenerationRequest } from '../../game/generation-core.js';
import { createInitialGroups } from '../../game/init.js';
import { PUZZLE_SIZE_OPTIONS, toGridSize } from '../../game/puzzle-sizes.js';
import type { Piece } from '../../model/types.js';
import { preloadTracedTabGenerator } from '../../puzzle/topology/traced-tab-loader.js';
import { mateGraphOf } from '../mate-graph.js';
import type { MateGraph, WireGroup } from '../protocol.js';

const IMAGE_SIZE = { width: 1080, height: 720 };
const LARGEST_SIZE = PUZZLE_SIZE_OPTIONS.reduce((a, b) => (b.pieceCount > a.pieceCount ? b : a));

export const REAL_PUZZLES: readonly { name: string; request: GenerationRequest }[] = [
    {
        name: 'wavy borderless, 24 pieces',
        request: {
            cutStyle: 'wavy',
            wavyConfig: { borderless: true, traceSetVersion: 1 },
            gridSize: { cols: 6, rows: 4 },
            seed: 99,
            imageSize: IMAGE_SIZE,
            tabDebug: false,
        },
    },
    {
        name: 'fractal, 24 pieces',
        request: {
            cutStyle: 'fractal',
            fractalConfig: {},
            gridSize: { cols: 6, rows: 4 },
            seed: 1,
            imageSize: IMAGE_SIZE,
            tabDebug: false,
        },
    },
    {
        name: 'fractal borderless, largest size',
        request: {
            cutStyle: 'fractal',
            fractalConfig: { borderless: true },
            gridSize: toGridSize(LARGEST_SIZE),
            seed: 4242,
            imageSize: IMAGE_SIZE,
            tabDebug: false,
        },
    },
    {
        name: 'triangles, 96 pieces',
        request: {
            cutStyle: 'triangles',
            trianglesConfig: { traceSetVersion: 1 },
            gridSize: { cols: 12, rows: 8 },
            seed: 99,
            imageSize: IMAGE_SIZE,
            tabDebug: false,
        },
    },
];

export async function realPuzzle(
    request: GenerationRequest,
): Promise<{ pieces: Piece[]; mates: MateGraph; groups: WireGroup[]; order: number[] }> {
    await preloadTracedTabGenerator();
    const { pieces, autoGroups } = runGeneration(request);
    const initial = createInitialGroups(
        pieces,
        request.imageSize,
        { width: 1200, height: 900 },
        request.gridSize,
        {},
        autoGroups,
    );
    const groups = initial.map(
        (group): WireGroup => [group.id, group.position.x, group.position.y, group.rotation, [...group.pieces.keys()]],
    );

    return { pieces, mates: mateGraphOf(pieces), groups, order: groups.map((group) => group[0]) };
}
