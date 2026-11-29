import { CHAIN_EPSILON, fmt } from '../model/path-format.js';
import type { Edge, Point } from '../model/types.js';

export function buildShape(edges: Edge[]): string {
    if (edges.length === 0) return '';
    const parts: string[] = [];
    let prevEnd: Point | null = null;
    for (const edge of edges) {
        const continuesChain =
            prevEnd !== null
            && Math.abs(prevEnd.x - edge.start.x) < CHAIN_EPSILON
            && Math.abs(prevEnd.y - edge.start.y) < CHAIN_EPSILON;
        if (!continuesChain) {
            if (parts.length > 0) parts.push('Z');
            parts.push(`M ${fmt(edge.start.x)} ${fmt(edge.start.y)}`);
        }
        parts.push(edge.path);
        prevEnd = edge.end;
    }
    parts.push('Z');
    return parts.join(' ');
}
