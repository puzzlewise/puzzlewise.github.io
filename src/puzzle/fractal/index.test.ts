import { describe, test, expect } from 'vitest';
import { generateFractalPuzzle, scaleFractalGrid } from './index.js';
import { buildShape } from '../../test-helpers/build-shape.js';
import { PUZZLE_SIZE_OPTIONS } from '../../game/puzzle-sizes.js';
import { getCutStyleStrategy } from '../../game/cut-style-strategies.js';

describe('generateFractalPuzzle', () => {
    const imageSize = { width: 400, height: 300 };
    const defaultSeed = 42;

    test('generates pieces with valid structure', () => {
        const cols = 4;
        const rows = 3;
        const pieces = generateFractalPuzzle(cols, rows, imageSize, defaultSeed);

        expect(pieces.length).toBeGreaterThan(0);
        expect(pieces.length).toBeLessThan(cols * rows * 2);

        for (const piece of pieces) {
            expect(piece.id).toBeGreaterThanOrEqual(0);
            expect(piece.edges.length).toBeGreaterThan(0);
            expect(typeof piece.imageOffset.x).toBe('number');
            expect(typeof piece.imageOffset.y).toBe('number');

            for (const edge of piece.edges) {
                expect(edge.id).toBeGreaterThanOrEqual(0);
                expect(edge.path).toBeTruthy();
                expect(typeof edge.start.x).toBe('number');
                expect(typeof edge.start.y).toBe('number');
                expect(typeof edge.end.x).toBe('number');
                expect(typeof edge.end.y).toBe('number');

                if (edge.matePieceId !== -1) {
                    expect(edge.mateEdgeId).not.toBe(-1);
                } else {
                    expect(edge.mateEdgeId).toBe(-1);
                }
            }
        }
    });

    test('generates reproducible results with same seed', () => {
        const pieces1 = generateFractalPuzzle(3, 3, imageSize, 99999);
        const pieces2 = generateFractalPuzzle(3, 3, imageSize, 99999);

        expect(pieces1.length).toBe(pieces2.length);

        for (let i = 0; i < pieces1.length; i++) {
            expect(pieces1[i].id).toBe(pieces2[i].id);
            expect(pieces1[i].edges.length).toBe(pieces2[i].edges.length);
            expect(buildShape(pieces1[i].edges)).toBe(buildShape(pieces2[i].edges));
            expect(pieces1[i].imageOffset).toEqual(pieces2[i].imageOffset);

            for (let j = 0; j < pieces1[i].edges.length; j++) {
                expect(pieces1[i].edges[j]).toEqual(pieces2[i].edges[j]);
            }
        }
    });

    test('generates different results with different seeds', () => {
        const pieces1 = generateFractalPuzzle(4, 4, imageSize, 1);
        const pieces2 = generateFractalPuzzle(4, 4, imageSize, 2);

        const shapes1 = pieces1.map(p => buildShape(p.edges)).sort();
        const shapes2 = pieces2.map(p => buildShape(p.edges)).sort();
        expect(shapes1).not.toEqual(shapes2);
    });

    test('handles small grid (2x2)', () => {
        const pieces = generateFractalPuzzle(2, 2, { width: 100, height: 100 }, 42);

        expect(pieces.length).toBeGreaterThanOrEqual(1);

        for (const piece of pieces) {
            expect(piece.edges.length).toBeGreaterThan(0);
        }
    });

    test('handles various puzzle sizes', () => {
        const small = generateFractalPuzzle(2, 2, { width: 200, height: 200 }, 42);
        expect(small.length).toBeGreaterThan(0);

        const large = generateFractalPuzzle(8, 6, { width: 800, height: 600 }, 42);
        expect(large.length).toBeGreaterThan(0);
        expect(large.length).toBeGreaterThan(small.length);
    });

    test('mate relationships are bidirectional', () => {
        const pieces = generateFractalPuzzle(3, 3, imageSize, 42);

        const edgeMap = new Map<number, { piece: typeof pieces[0], edge: typeof pieces[0]['edges'][0] }>();
        for (const piece of pieces) {
            for (const edge of piece.edges) {
                edgeMap.set(edge.id, { piece, edge });
            }
        }

        for (const piece of pieces) {
            for (const edge of piece.edges) {
                if (edge.matePieceId !== -1 && edge.mateEdgeId !== -1) {
                    const mateInfo = edgeMap.get(edge.mateEdgeId);
                    expect(mateInfo).toBeTruthy();
                    
                    if (mateInfo) {
                        const mateEdge = mateInfo.edge;
                        expect(mateEdge.matePieceId).toBe(piece.id);
                        expect(mateEdge.mateEdgeId).toBe(edge.id);
                    }
                }
            }
        }
    });

    test('all pieces have unique IDs', () => {
        const pieces = generateFractalPuzzle(4, 3, imageSize, 42);
        const pieceIds = pieces.map(p => p.id);
        const uniqueIds = new Set(pieceIds);
        expect(uniqueIds.size).toBe(pieceIds.length);
    });

    test('all edges have unique IDs', () => {
        const pieces = generateFractalPuzzle(4, 3, imageSize, 42);
        const edgeIds: number[] = [];
        for (const piece of pieces) {
            for (const edge of piece.edges) {
                edgeIds.push(edge.id);
            }
        }
        const uniqueIds = new Set(edgeIds);
        expect(uniqueIds.size).toBe(edgeIds.length);
    });

    test('every drawable sub-path op has a matching Edge object (issues #214, #211)', () => {
        const cases: Array<[number, number, number]> = [
            [4, 4, 1], [4, 4, 2], [4, 4, 3],
            [6, 4, 42], [8, 6, 7], [6, 6, 99],
        ];

        let totalExtras = 0;

        for (const [cols, rows, seed] of cases) {
            const pieces = generateFractalPuzzle(cols, rows, imageSize, seed);

            for (const piece of pieces) {
                const drawableOpCount =
                    (buildShape(piece.edges).match(/[AL] /g) ?? []).length;
                expect(
                    piece.edges.length,
                    `piece ${piece.id} (cols=${cols} rows=${rows} seed=${seed}) `
                    + `has ${drawableOpCount} drawable ops but `
                    + `${piece.edges.length} edges`,
                ).toBe(drawableOpCount);

                const subPathCount = (buildShape(piece.edges).match(/M /g) ?? []).length;
                totalExtras += subPathCount - 1;
            }
        }

        expect(totalExtras).toBeGreaterThan(0);
    });

    test('borderless mode keeps curved outer edges (no straight L segments for mateless edges)', () => {
        const cases: Array<[number, number, number]> = [
            [4, 4, 1], [4, 4, 7], [6, 4, 42], [6, 6, 99],
        ];

        for (const [cols, rows, seed] of cases) {
            const pieces = generateFractalPuzzle(
                cols, rows, imageSize, seed, { borderless: true },
            );

            let matelessSeen = 0;
            for (const piece of pieces) {
                for (const edge of piece.edges) {
                    if (edge.mateEdgeId !== -1) continue;
                    matelessSeen++;
                    expect(
                        edge.path.trim().startsWith('A'),
                        `Mateless edge in piece ${piece.id} should be an arc in borderless mode, got: "${edge.path}" [cols=${cols} rows=${rows} seed=${seed}]`,
                    ).toBe(true);
                }
            }
            expect(
                matelessSeen,
                `Expected some mateless edges for cols=${cols} rows=${rows} seed=${seed}`,
            ).toBeGreaterThan(0);
        }
    });

    test('a non-boolean borderless generates the bordered puzzle, not the borderless one', () => {
        const cols = 4, rows = 4, seed = 7;
        const bordered = generateFractalPuzzle(cols, rows, imageSize, seed);
        const borderless = generateFractalPuzzle(
            cols, rows, imageSize, seed, { borderless: true },
        );
        const shapes = (pieces: ReturnType<typeof generateFractalPuzzle>) =>
            pieces.map((p) => buildShape(p.edges));

        expect(shapes(borderless)).not.toEqual(shapes(bordered));

        for (const crafted of ['yes', 'true', 1, {}]) {
            const pieces = generateFractalPuzzle(
                cols, rows, imageSize, seed,
                { borderless: crafted } as unknown as { borderless?: boolean },
            );
            expect(shapes(pieces), `borderless: ${JSON.stringify(crafted)}`)
                .toEqual(shapes(bordered));
        }
    });

    test('borderless mode omits orphan-disc sub-paths for known orphan seed', () => {
        const cols = 4, rows = 4, seed = 1;

        const defaultPieces = generateFractalPuzzle(cols, rows, imageSize, seed);
        const borderlessPieces = generateFractalPuzzle(
            cols, rows, imageSize, seed, { borderless: true },
        );

        const countSubPaths = (pieces: ReturnType<typeof generateFractalPuzzle>) =>
            pieces.reduce(
                (sum, p) => sum + (buildShape(p.edges).match(/M /g) ?? []).length,
                0,
            );

        expect(countSubPaths(defaultPieces)).toBeGreaterThan(
            countSubPaths(borderlessPieces),
        );
    });

    test('every mateless edge is a straight line on the puzzle outer border (issue #211)', () => {
        const cases: Array<[number, number, number]> = [
            [4, 4, 1], [4, 4, 7], [4, 4, 11],
            [6, 4, 42], [6, 6, 99],
        ];
        const EPS = 0.01;

        for (const [cols, rows, seed] of cases) {
            const pieces = generateFractalPuzzle(cols, rows, imageSize, seed);

            for (const piece of pieces) {
                for (const edge of piece.edges) {
                    if (edge.mateEdgeId !== -1) continue;

                    const startX = edge.start.x - piece.imageOffset.x;
                    const startY = edge.start.y - piece.imageOffset.y;
                    const endX = edge.end.x - piece.imageOffset.x;
                    const endY = edge.end.y - piece.imageOffset.y;

                    const onBoundary = (x: number, y: number) =>
                        Math.abs(x) < EPS
                        || Math.abs(x - imageSize.width) < EPS
                        || Math.abs(y) < EPS
                        || Math.abs(y - imageSize.height) < EPS;

                    expect(
                        edge.path.trim().startsWith('L'),
                        `Mateless edge in piece ${piece.id} is not a line: `
                        + `"${edge.path}" [cols=${cols} rows=${rows} seed=${seed}]`,
                    ).toBe(true);

                    expect(
                        onBoundary(startX, startY) && onBoundary(endX, endY),
                        `Mateless edge in piece ${piece.id} does not sit on the `
                        + `outer rectangle: (${startX.toFixed(2)},${startY.toFixed(2)}) → `
                        + `(${endX.toFixed(2)},${endY.toFixed(2)}) `
                        + `[cols=${cols} rows=${rows} seed=${seed}]`,
                    ).toBe(true);
                }
            }
        }
    });
});

describe('scaleFractalGrid', () => {
    const LANDSCAPE_ASPECT = 4 / 3;

    test('returns cols and rows ≥ 3', () => {
        for (const target of [24, 48, 96, 192]) {
            const { cols, rows } = scaleFractalGrid(target, LANDSCAPE_ASPECT);
            expect(cols).toBeGreaterThanOrEqual(3);
            expect(rows).toBeGreaterThanOrEqual(3);
        }
    });

    test('larger targets produce larger grids', () => {
        const small = scaleFractalGrid(24, LANDSCAPE_ASPECT);
        const medium = scaleFractalGrid(48, LANDSCAPE_ASPECT);
        const large = scaleFractalGrid(96, LANDSCAPE_ASPECT);
        const xlarge = scaleFractalGrid(192, LANDSCAPE_ASPECT);

        expect(small.cols * small.rows).toBeLessThan(medium.cols * medium.rows);
        expect(medium.cols * medium.rows).toBeLessThan(large.cols * large.rows);
        expect(large.cols * large.rows).toBeLessThan(xlarge.cols * xlarge.rows);
    });

    test('respects image aspect ratio (landscape has more cols than rows)', () => {
        const { cols, rows } = scaleFractalGrid(96, 2.0);
        expect(cols).toBeGreaterThan(rows);
    });

    test('respects image aspect ratio (portrait has more rows than cols)', () => {
        const { cols, rows } = scaleFractalGrid(96, 0.5);
        expect(rows).toBeGreaterThan(cols);
    });

    test('square aspect ratio produces roughly equal cols and rows', () => {
        const { cols, rows } = scaleFractalGrid(96, 1.0);
        expect(Math.abs(cols - rows)).toBeLessThanOrEqual(2);
    });

    const ASPECT_TARGETS = [12, 24, 48, 96, 192, 300];
    const ASPECTS = [0.5, 2 / 3, 0.75, 1, 4 / 3, 3 / 2, 16 / 9, 2];

    test('framed grid effective aspect (cols-1)/(rows-1) stays within 2.5% of the image aspect because the search weights aspect error far above piece-count error', () => {
        for (const target of ASPECT_TARGETS) {
            for (const imageAspect of ASPECTS) {
                const { cols, rows } = scaleFractalGrid(target, imageAspect, false);
                const actualAspect = (cols - 1) / (rows - 1);
                const relErr = Math.abs(actualAspect - imageAspect) / imageAspect;
                expect(relErr, `target ${target} aspect ${imageAspect}`).toBeLessThan(0.025);
            }
        }
    });

    test('borderless grid aspect cols/rows stays within 2.5% of the image aspect because the search weights aspect error far above piece-count error', () => {
        for (const target of ASPECT_TARGETS) {
            for (const imageAspect of ASPECTS) {
                const { cols, rows } = scaleFractalGrid(target, imageAspect, true);
                const actualAspect = cols / rows;
                const relErr = Math.abs(actualAspect - imageAspect) / imageAspect;
                expect(relErr, `target ${target} aspect ${imageAspect}`).toBeLessThan(0.025);
            }
        }
    });

    test('scaled grid produces approximately target piece count', () => {
        const imageSize = { width: 800, height: 600 };

        for (const target of [24, 48, 96, 192]) {
            const { cols, rows } = scaleFractalGrid(
                target,
                imageSize.width / imageSize.height,
            );

            const counts: number[] = [];
            for (let seed = 1; seed <= 20; seed++) {
                const pieces = generateFractalPuzzle(
                    cols, rows, imageSize, seed,
                );
                counts.push(pieces.length);
            }
            const avg = counts.reduce((a, b) => a + b) / counts.length;

            expect(avg).toBeGreaterThan(target * 0.75);
            expect(avg).toBeLessThan(target * 1.25);
        }
    });

    test('keeps each size preset\'s tile grid unchanged because a share link regenerates its fractal puzzle through this scaling', () => {
        const imageSizes: Record<string, { width: number; height: number }> = {
            '4:3': { width: 4, height: 3 }, '3:2': { width: 3, height: 2 },
            '16:9': { width: 16, height: 9 }, '1:1': { width: 1, height: 1 },
            '3:4': { width: 3, height: 4 }, '2:3': { width: 2, height: 3 },
            '9:16': { width: 9, height: 16 }, '1080x2400': { width: 1080, height: 2400 },
            '2400x1080': { width: 2400, height: 1080 },
        };
        const fractal = getCutStyleStrategy('fractal');
        const expected: Record<string, string> = {
            'bordered 4:3': '13x10 17x13 25x19 37x28',
            'bordered 3:2': '13x9 19x13 25x17 37x25',
            'bordered 16:9': '15x9 19x11 28x16 40x23',
            'bordered 1:1': '11x11 15x15 22x22 31x31',
            'bordered 3:4': '10x13 13x17 19x25 28x37',
            'bordered 2:3': '9x13 13x19 17x25 25x37',
            'bordered 9:16': '9x15 11x19 16x28 23x40',
            'bordered 1080x2400': '7x14 10x21 15x32 21x45',
            'bordered 2400x1080': '14x7 21x10 32x15 45x21',
            'borderless 4:3': '12x9 16x12 24x18 36x27',
            'borderless 3:2': '12x8 18x12 27x18 39x26',
            'borderless 16:9': '14x8 21x12 30x17 41x23',
            'borderless 1:1': '11x11 15x15 22x22 31x31',
            'borderless 3:4': '9x12 12x16 18x24 27x36',
            'borderless 2:3': '8x12 12x18 18x27 26x39',
            'borderless 9:16': '8x14 12x21 17x30 23x41',
            'borderless 1080x2400': '7x16 10x22 14x31 21x47',
            'borderless 2400x1080': '16x7 22x10 31x14 47x21',
        };
        const actual: Record<string, string> = {};
        for (const borderless of [false, true]) {
            for (const [label, imageSize] of Object.entries(imageSizes)) {
                actual[`${borderless ? 'borderless' : 'bordered'} ${label}`] = PUZZLE_SIZE_OPTIONS
                    .map((option) => fractal.scaleGrid(option, imageSize, { fractalConfig: { borderless } }))
                    .map(({ cols, rows }) => `${cols}x${rows}`)
                    .join(' ');
            }
        }
        expect(actual).toEqual(expected);
    });
});
