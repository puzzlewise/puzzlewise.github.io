import type { GeneratedPiece, Size } from '../../model/types.js';
import { diagnostics } from '../../diagnostics.js';
import { createSeededRandom } from '../seeded-random.js';
import { CellGrid } from './cell-grid.js';
import type { DiagonalConnection, Tile } from './types.js';
import { makeTile } from './tile.js';
import {
    adoptOrphanTiles,
    createPiece,
    fillEmptyCells,
    fillHoles,
} from './piece-growth.js';
import { convertToStandardPieces } from './convert.js';

const TILES_PER_PIECE = 4.9;

export function fractalGridAspect(
    cols: number,
    rows: number,
    borderless: boolean,
): number {
    return borderless ? cols / rows : (cols - 1) / (rows - 1);
}

export function scaleFractalGrid(
    targetPieces: number,
    imageAspect: number,
    borderless: boolean = false,
): { cols: number; rows: number } {
    const totalTiles = targetPieces * TILES_PER_PIECE;

    const idealRows = Math.sqrt(totalTiles / imageAspect);
    const rowsSpan = Math.max(20, Math.ceil(idealRows * 2));

    let best = { cols: 3, rows: 3, score: Infinity };

    for (let rows = 3; rows <= rowsSpan; rows++) {
        const idealCols = borderless
            ? rows * imageAspect
            : (rows - 1) * imageAspect + 1;

        const candidates = new Set([
            Math.floor(idealCols),
            Math.ceil(idealCols),
        ]);

        for (const cols of candidates) {
            if (cols < 3) continue;

            const actualAspect = fractalGridAspect(cols, rows, borderless);
            const aspectError = Math.abs(actualAspect - imageAspect) / imageAspect;

            const pieceCount = (cols * rows) / TILES_PER_PIECE;
            const pieceCountError = Math.abs(pieceCount - targetPieces) / targetPieces;

            const score = aspectError * 10 + pieceCountError;
            if (score < best.score) {
                best = { cols, rows, score };
            }
        }
    }

    return { cols: best.cols, rows: best.rows };
}

export interface FractalConfig {
    minPieceSize?: number;
    maxPieceSize?: number;
    borderless?: boolean;
}

export function generateFractalPuzzle(
    tileCols: number,
    tileRows: number,
    imageSize: Size,
    seed: number,
    config?: FractalConfig,
): GeneratedPiece[] {
    const random = createSeededRandom(seed);
    const minPieceSize = config?.minPieceSize ?? 2;
    const maxPieceSize = config?.maxPieceSize ?? 8;
    const borderless = config?.borderless === true;

    const rad = 6.0;
    const frameOffset = 0;

    const grid = new CellGrid(tileCols, tileRows);
    const pieces: DiagonalConnection[][] = [];

    while (grid.nunvisited > 0) {
        const piece = createPiece(grid, minPieceSize, maxPieceSize, random);
        if (piece) {
            pieces.push(piece);
        }
    }

    grid.reset();
    for (const p of pieces) {
        for (const c of p) {
            if (!grid.isTileVisited(c.p1)) grid.visitTile(c.p1);
            if (c.p2_taken && !grid.isTileVisited(c.p2)) grid.visitTile(c.p2);
            grid.occupyCell(c.cell);
        }
    }

    while (fillHoles(grid, pieces, false)) {}
    fillHoles(grid, pieces, true);

    adoptOrphanTiles(grid, pieces, tileCols, tileRows);

    fillEmptyCells(grid, pieces, tileCols, tileRows);

    const attached = new Set<string>();
    for (const p of pieces) {
        for (const c of p) {
            attached.add(`${c.p1.x},${c.p1.y}`);
            attached.add(`${c.p2.x},${c.p2.y}`);
        }
    }
    const orphanDiscs: Array<{ tile: Tile; ownerPieceIdx: number }> = [];
    if (!borderless) {
        for (let y = 0; y < tileRows; y++) {
            for (let x = 0; x < tileCols; x++) {
                if (attached.has(`${x},${y}`)) continue;

                const ownerPieceIdx = findDiagonalOwner(pieces, x, y, tileCols, tileRows);
                if (ownerPieceIdx === -1) {
                    diagnostics.warn(
                        `[fractal] Orphan tile (${x},${y}) has no adjacent`
                        + ' piece; disc cannot be attached',
                    );
                    continue;
                }
                orphanDiscs.push({ tile: makeTile(x, y), ownerPieceIdx });
            }
        }
    }

    return convertToStandardPieces(
        pieces, orphanDiscs, rad, frameOffset, imageSize, tileCols, tileRows, borderless,
    );
}

function findDiagonalOwner(
    pieces: DiagonalConnection[][],
    x: number, y: number,
    cols: number, rows: number,
): number {
    const adjCells = [
        { cx: x - 1, cy: y - 1 },
        { cx: x, cy: y - 1 },
        { cx: x - 1, cy: y },
        { cx: x, cy: y },
    ];
    for (const { cx, cy } of adjCells) {
        if (cx < 0 || cx >= cols - 1 || cy < 0 || cy >= rows - 1) continue;
        for (let pi = 0; pi < pieces.length; pi++) {
            if (pieces[pi].some(c => c.cell.x === cx && c.cell.y === cy)) {
                return pi;
            }
        }
    }

    return -1;
}
