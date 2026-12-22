import type { Edge, GameState, Piece, PieceGroup, Point } from './types.js';

export function buildPiecesById(pieces: Piece[]): Map<number, Piece> {
    const map = new Map<number, Piece>();
    for (const piece of pieces) {
        map.set(piece.id, piece);
    }
    return map;
}

export function buildGroupIndexes(groups: readonly PieceGroup[]): {
    groupsById: Map<number, PieceGroup>;
    pieceToGroup: Map<number, PieceGroup>;
} {
    const groupsById = new Map<number, PieceGroup>();
    const pieceToGroup = new Map<number, PieceGroup>();
    for (const group of groups) {
        groupsById.set(group.id, group);
        for (const pieceId of group.pieces.keys()) {
            pieceToGroup.set(pieceId, group);
        }
    }
    return { groupsById, pieceToGroup };
}

export function getPiece(state: GameState, pieceId: number): Piece {
    const piece = state.piecesById.get(pieceId);
    if (!piece) {
        throw new Error(`Piece ${pieceId} not found`);
    }
    return piece;
}

export function getGroup(state: GameState, groupId: number): PieceGroup {
    const group = state.groupsById.get(groupId);
    if (!group) {
        throw new Error(`Group ${groupId} not found`);
    }
    return group;
}

export function tryGetGroup(
    state: GameState,
    groupId: number,
): PieceGroup | undefined {
    return state.groupsById.get(groupId);
}

export function getGroupForPiece(
    state: GameState,
    pieceId: number,
): PieceGroup {
    const group = state.pieceToGroup.get(pieceId);
    if (!group) {
        throw new Error(`Piece ${pieceId} is not in any group`);
    }
    return group;
}

interface WritableGroups {
    groups: PieceGroup[];
    groupsById: Map<number, PieceGroup>;
    pieceToGroup: Map<number, PieceGroup>;
}

function writableGroups(state: GameState): WritableGroups {
    return state as unknown as WritableGroups;
}

export function replaceGroups(state: GameState, groups: readonly PieceGroup[]): void {
    const writable = writableGroups(state);
    writable.groups = [...groups];
    const indexes = buildGroupIndexes(groups);
    writable.groupsById = indexes.groupsById;
    writable.pieceToGroup = indexes.pieceToGroup;
}

export function addGroup(state: GameState, group: PieceGroup): void {
    writableGroups(state).groups.push(group);
    state.groupsById.set(group.id, group);
    for (const pieceId of group.pieces.keys()) {
        state.pieceToGroup.set(pieceId, group);
    }
}

export function removeGroup(state: GameState, groupId: number): void {
    const group = state.groupsById.get(groupId);
    if (!group) return;

    const index = state.groups.indexOf(group);
    if (index !== -1) {
        writableGroups(state).groups.splice(index, 1);
    }
    state.groupsById.delete(groupId);
    for (const pieceId of group.pieces.keys()) {
        if (state.pieceToGroup.get(pieceId) === group) {
            state.pieceToGroup.delete(pieceId);
        }
    }
}

export function getMateEdge(
    _piece: Piece,
    edge: Edge,
    state: GameState,
): { piece: Piece; edge: Edge } | undefined {
    if (edge.matePieceId === -1 || edge.mateEdgeId === -1) {
        return undefined;
    }

    const matePiece = getPiece(state, edge.matePieceId);
    const mateEdge = matePiece.edges.find((e) => e.id === edge.mateEdgeId);

    if (!mateEdge) {
        throw new Error(
            `Mate edge ${edge.mateEdgeId} not found on piece ${matePiece.id}`,
        );
    }

    return { piece: matePiece, edge: mateEdge };
}

export function moveGroup(
    group: PieceGroup,
    delta: Point,
): void {
    group.position = {
        x: group.position.x + delta.x,
        y: group.position.y + delta.y,
    };
}

export function rotatePoint(point: Point, degrees: number): Point {
    const rad = (degrees * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
        x: point.x * cos - point.y * sin,
        y: point.x * sin + point.y * cos,
    };
}

export function normalizeDegrees(deg: number): number {
    return ((deg % 360) + 360) % 360;
}

export function signedAngularDelta(a: number, b: number): number {
    const raw = (((a - b) % 360) + 540) % 360 - 180;
    return raw === -180 ? 180 : raw;
}

export function localToWorld(local: Point, group: PieceGroup): Point {
    const rotated = rotatePoint(local, group.rotation);

    return {
        x: group.position.x + rotated.x,
        y: group.position.y + rotated.y,
    };
}

export function getWorldPosition(
    point: Point,
    pieceId: number,
    group: PieceGroup,
): Point {
    const offset = group.pieces.get(pieceId);
    if (!offset) {
        throw new Error(`Piece ${pieceId} not found in group ${group.id}`);
    }

    return localToWorld(
        { x: offset.x + point.x, y: offset.y + point.y },
        group,
    );
}

export interface GroupBorderEdge {
    piece: Piece;
    edge: Edge;
    matePiece: Piece;
    mateEdge: Edge;
    mateGroup: PieceGroup;
}

export function getBorderEdges(
    group: PieceGroup,
    state: GameState,
): GroupBorderEdge[] {
    const results: GroupBorderEdge[] = [];

    for (const pieceId of group.pieces.keys()) {
        const piece = getPiece(state, pieceId);

        for (const edge of piece.edges) {
            const mate = getMateEdge(piece, edge, state);

            if (!mate) {
                continue;
            }

            const mateGroup = getGroupForPiece(state, mate.piece.id);

            if (mateGroup.id !== group.id) {
                results.push({
                    piece,
                    edge,
                    matePiece: mate.piece,
                    mateEdge: mate.edge,
                    mateGroup,
                });
            }
        }
    }

    return results;
}
