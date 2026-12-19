import type { GeneratedEdge, GeneratedPiece, Point } from './types.js';

export const GEOMETRY_PRECISION_DECIMALS = 2;

const FACTOR = 10 ** GEOMETRY_PRECISION_DECIMALS;

export function quantize(value: number): number {
    const rounded = Math.round(value * FACTOR) / FACTOR;
    if (!Number.isFinite(rounded)) return value;
    return rounded === 0 ? 0 : rounded;
}

function quantizePoint(point: Point): Point {
    return { x: quantize(point.x), y: quantize(point.y) };
}

function quantizeVertex(point: Point, rawOffset: Point, offset: Point): Point {
    return {
        x: quantize(quantize(point.x - rawOffset.x) + offset.x),
        y: quantize(quantize(point.y - rawOffset.y) + offset.y),
    };
}

function quantizeEdge(edge: GeneratedEdge, rawOffset: Point, offset: Point): GeneratedEdge {
    const quantized: GeneratedEdge = {
        ...edge,
        start: quantizeVertex(edge.start, rawOffset, offset),
        end: quantizeVertex(edge.end, rawOffset, offset),
    };
    if (edge.curvePoints) {
        quantized.curvePoints = edge.curvePoints.map(quantizePoint);
    }
    return quantized;
}

export function quantizePieceGeometry(pieces: GeneratedPiece[]): GeneratedPiece[] {
    return pieces.map((piece) => {
        const imageOffset = quantizePoint(piece.imageOffset);
        return {
            ...piece,
            edges: piece.edges.map((edge) => quantizeEdge(edge, piece.imageOffset, imageOffset)),
            imageOffset,
        };
    });
}
