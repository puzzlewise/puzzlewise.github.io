import type { Piece } from '../../model/types.js';
import type { PieceMesh } from './piece-mesh.js';

/** World units: one 0.01 path quantum plus slack, by which stored mate geometry can disagree. */
export const SEAM_WELD_TOLERANCE = 0.015;

const CELL = 0.25;
const CELL_BIAS = 2 ** 20;
const CELL_STRIDE = 2 ** 21;

const cellOf = (v: number): number => Math.floor(v / CELL);
const cellKey = (cx: number, cy: number): number => (cx + CELL_BIAS) * CELL_STRIDE + cy + CELL_BIAS;

/**
 * Image-frame fill positions per piece, with each vertex snapped to the float32 value another piece
 * already gave the same point: GPU rasterization is only watertight across a seam when both sides
 * send bit-identical vertices (#771). Pieces tile the image frame, so only seam points can lie
 * within the tolerance of another piece's vertex. Pieces without fill vertices are absent.
 */
export function weldSeams(pieces: readonly Piece[], meshes: readonly PieceMesh[]): Map<number, Float32Array> {
    const piecesById = new Map(pieces.map((piece) => [piece.id, piece]));
    const ordered = meshes.filter((mesh) => mesh.fillVertices.length > 0).sort((a, b) => a.pieceId - b.pieceId);
    const capacity = ordered.reduce((sum, mesh) => sum + mesh.fillVertices.length / 2, 0);
    const xs = new Float64Array(capacity);
    const ys = new Float64Array(capacity);
    const owners = new Int32Array(capacity);
    const next = new Int32Array(capacity);
    const values = new Float32Array(2 * capacity);
    const heads = new Map<number, number>();
    let count = 0;

    const nearest = (pieceId: number, x: number, y: number): number => {
        let best = -1;
        let bestDistance = SEAM_WELD_TOLERANCE;
        for (let cx = cellOf(x - SEAM_WELD_TOLERANCE); cx <= cellOf(x + SEAM_WELD_TOLERANCE); cx++) {
            for (let cy = cellOf(y - SEAM_WELD_TOLERANCE); cy <= cellOf(y + SEAM_WELD_TOLERANCE); cy++) {
                for (let k = heads.get(cellKey(cx, cy)) ?? -1; k >= 0; k = next[k]) {
                    if (owners[k] === pieceId) continue;
                    const distance = Math.hypot(xs[k] - x, ys[k] - y);
                    if (distance <= bestDistance) {
                        best = k;
                        bestDistance = distance;
                    }
                }
            }
        }
        return best;
    };

    const welded = new Map<number, Float32Array>();
    for (const mesh of ordered) {
        const piece = piecesById.get(mesh.pieceId);
        if (!piece) continue;
        const { x: ox, y: oy } = piece.imageOffset;
        const v = mesh.fillVertices;
        const positions = new Float32Array(v.length);
        for (let i = 0; i < v.length; i += 2) {
            const x = v[i] - ox;
            const y = v[i + 1] - oy;
            const match = nearest(mesh.pieceId, x, y);
            if (match >= 0) {
                positions[i] = values[2 * match];
                positions[i + 1] = values[2 * match + 1];
            } else {
                positions[i] = x;
                positions[i + 1] = y;
            }
            // Registered even when snapped: points closer than the tolerance exist, and the mate
            // must find this vertex's own point, not a neighbor that resolved differently.
            xs[count] = x;
            ys[count] = y;
            owners[count] = mesh.pieceId;
            values[2 * count] = positions[i];
            values[2 * count + 1] = positions[i + 1];
            const key = cellKey(cellOf(x), cellOf(y));
            next[count] = heads.get(key) ?? -1;
            heads.set(key, count);
            count++;
        }
        welded.set(mesh.pieceId, positions);
    }
    return welded;
}
