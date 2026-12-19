import type { Point } from '../../model/types.js';
import { fmt } from '../../model/path-format.js';

export type BezierPath = Point[];

export function bezierPathToSvg(path: BezierPath): string {
    if (path.length < 4) {
        if (path.length === 0) return '';
        const last = path[path.length - 1];
        return `L ${fmt(last.x)} ${fmt(last.y)}`;
    }

    const parts: string[] = [];
    for (let i = 1; i + 2 < path.length; i += 3) {
        const cp1 = path[i];
        const cp2 = path[i + 1];
        const end = path[i + 2];
        parts.push(
            `C ${fmt(cp1.x)} ${fmt(cp1.y)}, ${fmt(cp2.x)} ${fmt(cp2.y)}, ${fmt(end.x)} ${fmt(end.y)}`,
        );
    }

    return parts.join(' ');
}

export function reverseBezierPath(path: BezierPath): BezierPath {
    const reversed: Point[] = [];
    const n = path.length;

    reversed.push(path[n - 1]);

    for (let i = n - 2; i >= 0; i -= 3) {
        reversed.push(path[i]);
        reversed.push(path[i - 1]);
        reversed.push(path[i - 2]);
    }

    return reversed;
}

export function mirrorBezierPathY(path: BezierPath): BezierPath {
    return path.map(p => ({ x: p.x, y: -p.y }));
}

export function scaleBezierPath(path: BezierPath, sx: number, sy: number): BezierPath {
    return path.map(p => ({ x: p.x * sx, y: p.y * sy }));
}
