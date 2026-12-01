import type { Piece } from '../../model/types.js';
import type { PieceMesh } from './piece-mesh.js';

/** World units: one 0.01 path quantum plus slack, by which stored mate geometry can disagree. */
export const SEAM_WELD_TOLERANCE = 0.015;

const CELL = 0.05;

interface Registered {
    pieceId: number;
    x: number;
    y: number;
    fx: number;
    fy: number;
}

/**
 * Image-frame fill positions per piece, with each seam vertex snapped to the float32 value a
 * neighboring piece already gave the same point: GPU rasterization is only watertight across a
 * seam when both sides send bit-identical vertices (#771). Pieces without fill vertices are absent.
 */
export function weldSeams(pieces: readonly Piece[], meshes: readonly PieceMesh[]): Map<number, Float32Array> {
    const piecesById = new Map(pieces.map((piece) => [piece.id, piece]));
    const grid = new Map<string, Registered[]>();
    const cellKey = (cx: number, cy: number): string => `${cx},${cy}`;
    const nearest = (pieceId: number, x: number, y: number): Registered | null => {
        const cx = Math.floor(x / CELL);
        const cy = Math.floor(y / CELL);
        let best: Registered | null = null;
        let bestDistance = SEAM_WELD_TOLERANCE;
        for (let i = -1; i <= 1; i++) {
            for (let j = -1; j <= 1; j++) {
                for (const entry of grid.get(cellKey(cx + i, cy + j)) ?? []) {
                    if (entry.pieceId === pieceId) continue;
                    const distance = Math.hypot(entry.x - x, entry.y - y);
                    if (distance <= bestDistance) {
                        best = entry;
                        bestDistance = distance;
                    }
                }
            }
        }
        return best;
    };
    const register = (entry: Registered): void => {
        const key = cellKey(Math.floor(entry.x / CELL), Math.floor(entry.y / CELL));
        const cell = grid.get(key);
        if (cell) cell.push(entry);
        else grid.set(key, [entry]);
    };

    const welded = new Map<number, Float32Array>();
    const ordered = meshes.filter((mesh) => mesh.fillVertices.length > 0).sort((a, b) => a.pieceId - b.pieceId);
    for (const mesh of ordered) {
        const piece = piecesById.get(mesh.pieceId);
        if (!piece) continue;
        const mated = new Set(piece.edges.filter((edge) => edge.mateEdgeId >= 0).map((edge) => edge.id));
        const seam = new Set<string>();
        for (const outline of mesh.edgeOutlines) {
            if (!mated.has(outline.edgeId)) continue;
            for (const p of outline.polyline) seam.add(cellKey(Math.fround(p.x), Math.fround(p.y)));
        }
        const { x: ox, y: oy } = piece.imageOffset;
        const v = mesh.fillVertices;
        const positions = new Float32Array(v.length);
        for (let i = 0; i < v.length; i += 2) {
            const x = v[i] - ox;
            const y = v[i + 1] - oy;
            positions[i] = x;
            positions[i + 1] = y;
            if (!seam.has(cellKey(v[i], v[i + 1]))) continue;
            const match = nearest(mesh.pieceId, x, y);
            if (match) {
                positions[i] = match.fx;
                positions[i + 1] = match.fy;
            }
            // Registered even when snapped: points closer than the tolerance exist, and the mate
            // must find this vertex's own point, not a neighbor that resolved differently.
            register({ pieceId: mesh.pieceId, x, y, fx: positions[i], fy: positions[i + 1] });
        }
        welded.set(mesh.pieceId, positions);
    }
    return welded;
}
