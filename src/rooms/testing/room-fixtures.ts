import { PROTOCOL_VERSION, type CreateRequest, type MateGraph, type WireGroup } from '../protocol.js';

export function gridMates(cols: number, rows: number): MateGraph {
    const graph: MateGraph = [];
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
            const id = row * cols + col;
            const mates: number[] = [];
            if (row > 0) mates.push(id - cols);
            if (col > 0) mates.push(id - 1);
            if (col < cols - 1) mates.push(id + 1);
            if (row < rows - 1) mates.push(id + cols);
            graph.push([id, mates]);
        }
    }

    return graph;
}

export function singlesTable(mates: MateGraph): { groups: WireGroup[]; order: number[] } {
    return {
        groups: mates.map(([id]): WireGroup => [id, id * 10, 0, 0, [id]]),
        order: mates.map(([id]) => id),
    };
}

export function createRequest(mates: MateGraph = gridMates(3, 2)): CreateRequest {
    return {
        v: PROTOCOL_VERSION,
        definition: 'definition-for-tests',
        mates,
        ...singlesTable(mates),
    };
}
