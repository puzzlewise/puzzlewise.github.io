import type { TopologyGraph, HalfEdge } from './dcel.js';

export interface Component {
    halfEdges: HalfEdge[];
    faces: Set<number>;
}

export function findComponents(graph: TopologyGraph): Component[] {
    const visited = new Set<number>();
    const components: Component[] = [];

    for (const start of graph.halfEdges) {
        if (visited.has(start.id)) continue;

        const halfEdges: HalfEdge[] = [];
        const faces = new Set<number>();
        const queue: HalfEdge[] = [start];

        while (queue.length > 0) {
            const he = queue.pop()!;
            if (visited.has(he.id)) continue;
            visited.add(he.id);
            halfEdges.push(he);
            if (he.face) faces.add(he.face.id);
            queue.push(he.twin, he.next, he.prev);
        }

        components.push({ halfEdges, faces });
    }
    return components;
}
