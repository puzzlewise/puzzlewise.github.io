import type { Point } from '../model/types.js';
import type { StrokeCorner } from '../renderer/webgl/stroke-mesh.js';

export const dir = (degrees: number): Point => ({
    x: Math.cos((degrees * Math.PI) / 180),
    y: Math.sin((degrees * Math.PI) / 180),
});

export function cornerAlong(own: number, neighbor: number, neighborPath: Point[]): StrokeCorner {
    const o = dir(own);
    const n = dir(neighbor);
    return { own: o, neighbor: n, neighborPath, neighborClipPath: neighborPath, neighborInteriorSide: n.x * o.y - n.y * o.x >= 0 ? 1 : -1 };
}

export function straightCorner(own: number, neighbor: number, at: Point = { x: 0, y: 0 }): StrokeCorner {
    const n = dir(neighbor);
    return cornerAlong(own, neighbor, [at, { x: at.x + 40 * n.x, y: at.y + 40 * n.y }]);
}
