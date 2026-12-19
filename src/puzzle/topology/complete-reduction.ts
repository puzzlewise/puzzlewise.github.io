import { Bezier } from 'bezier-js';
import { reduce } from './bezier-js-port.js';

const MIN_GAP_T = 1e-9;

export function completeReduction(curve: Bezier, parts = reduce(curve)): Bezier[] {
    const completed: Bezier[] = [];
    let cursor = 0;
    let filled = false;
    for (const part of parts) {
        if (part._t1 > cursor + MIN_GAP_T) {
            completed.push(subCurve(curve, cursor, part._t1));
            filled = true;
        }
        completed.push(part);
        cursor = Math.max(cursor, part._t2);
    }
    if (cursor < 1 - MIN_GAP_T) {
        completed.push(subCurve(curve, cursor, 1));
        filled = true;
    }

    return filled ? completed : parts;
}

function subCurve(curve: Bezier, t1: number, t2: number): Bezier {
    const piece = t1 <= MIN_GAP_T && t2 >= 1 - MIN_GAP_T
        ? new Bezier(curve.points)
        : curve.split(t1, t2);
    piece._t1 = t1;
    piece._t2 = t2;
    return piece;
}
