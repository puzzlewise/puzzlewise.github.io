import { MAX_PIECES, isId, type MateGraph } from './protocol.js';

export interface MatedPiece {
    id: number;
    edges: readonly { matePieceId: number }[];
}

export type MateIndex = ReadonlyMap<number, ReadonlySet<number>>;

const ascending = (a: number, b: number): number => a - b;

export function mateGraphOf(pieces: readonly MatedPiece[]): MateGraph {
    return pieces
        .map((piece): [number, number[]] => {
            const mates = new Set<number>();
            for (const edge of piece.edges) {
                if (edge.matePieceId !== -1 && edge.matePieceId !== piece.id) mates.add(edge.matePieceId);
            }

            return [piece.id, [...mates].sort(ascending)];
        })
        .sort((a, b) => a[0] - b[0]);
}

function isStrictlyAscendingIds(values: unknown): values is number[] {
    if (!Array.isArray(values)) return false;
    let previous = -1;
    for (const value of values as unknown[]) {
        if (!isId(value) || value <= previous) return false;
        previous = value;
    }

    return true;
}

export function parseMateGraph(value: unknown): MateGraph | null {
    if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PIECES) return null;
    const graph: MateGraph = [];
    for (const entry of value as unknown[]) {
        if (!Array.isArray(entry) || entry.length !== 2) return null;
        const [id, mates] = entry as unknown[];
        if (!isId(id) || !isStrictlyAscendingIds(mates)) return null;
        graph.push([id, mates]);
    }
    if (!isStrictlyAscendingIds(graph.map(([id]) => id))) return null;

    const index = indexMates(graph);
    for (const [id, mates] of graph) {
        for (const mate of mates) {
            if (mate === id || !index.get(mate)?.has(id)) return null;
        }
    }

    return graph;
}

export function indexMates(graph: MateGraph): MateIndex {
    return new Map(graph.map(([id, mates]) => [id, new Set(mates)]));
}

function hash(text: string): string {
    let a = 0x811c9dc5;
    let b = 0x9747b28c;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193);
        b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13);
    }

    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

export function digestMateGraph(graph: MateGraph): string {
    return hash(`${graph.length}|${graph.map(([id, mates]) => `${id}:${mates.join(',')}`).join(';')}`);
}
