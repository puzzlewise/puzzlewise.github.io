export interface AutoGroupContext {
    pieceIds: number[];
    areasPx2: Map<number, number>;
    neighbours: Map<number, Set<number>>;
}

export interface AutoGroup {
    id: number;
    pieceIds: number[];
}

export function autoGroupSmallPieces(
    ctx: AutoGroupContext,
    minAreaPx2: number,
): AutoGroup[] {
    const parent = new Map<number, number>();
    const groupArea = new Map<number, number>();
    for (const id of ctx.pieceIds) {
        parent.set(id, id);
        groupArea.set(id, ctx.areasPx2.get(id)!);
    }

    function find(x: number): number {
        let r = x;
        while (parent.get(r)! !== r) r = parent.get(r)!;
        return r;
    }
    function union(a: number, b: number): void {
        const ra = find(a), rb = find(b);
        if (ra === rb) return;
        const winner = Math.min(ra, rb);
        const loser = ra === winner ? rb : ra;
        parent.set(loser, winner);
        groupArea.set(winner, groupArea.get(winner)! + groupArea.get(loser)!);
    }

    const sorted = [...ctx.pieceIds].sort((a, b) => {
        const da = ctx.areasPx2.get(a)! - ctx.areasPx2.get(b)!;
        return da !== 0 ? da : a - b;
    });

    for (const id of sorted) {
        const root = find(id);
        if (groupArea.get(root)! >= minAreaPx2) continue;
        let bestRoot = -1, bestArea = -1;
        for (const nid of ctx.neighbours.get(id) ?? []) {
            const nroot = find(nid);
            if (nroot === root) continue;
            const a = groupArea.get(nroot)!;
            if (a > bestArea || (a === bestArea && nroot < bestRoot)) {
                bestArea = a;
                bestRoot = nroot;
            }
        }
        if (bestRoot < 0) continue;
        union(root, bestRoot);
    }

    const byRoot = new Map<number, number[]>();
    for (const id of ctx.pieceIds) {
        const r = find(id);
        if (!byRoot.has(r)) byRoot.set(r, []);
        byRoot.get(r)!.push(id);
    }
    return [...byRoot.entries()].map(([rootId, pieceIds]) => ({
        id: rootId,
        pieceIds: pieceIds.sort((a, b) => a - b),
    }));
}
