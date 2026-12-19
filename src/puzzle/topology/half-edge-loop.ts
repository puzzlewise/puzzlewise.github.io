import type { HalfEdge } from './dcel.js';

export function walkLoop(start: HalfEdge): HalfEdge[] {
    const loop: HalfEdge[] = [];
    let current = start;
    let slow = start;
    do {
        loop.push(current);
        current = current.next;
        if (loop.length % 2 === 0) slow = slow.next;
        if (current === slow && current !== start) {
            throw new Error(
                `Half-edge loop from half-edge ${start.id} never returns to its start; the DCEL is corrupt`,
            );
        }
    } while (current !== start);
    return loop;
}
