import { shareInitOptions } from '../app/share-payload-to-init.js';
import { createNewGameAsync } from '../game/index.js';
import { computeMergedOffsets, mateDigest } from '../game/reconstruct-groups.js';
import { localToWorld, replaceGroups } from '../model/helpers.js';
import type { GameState, ImageAttribution, PieceGroup, Size } from '../model/types.js';
import { mateGraphOf } from '../rooms/mate-graph.js';
import { PROTOCOL_VERSION, type CreateRequest, type WireGroup } from '../rooms/protocol.js';
import {
    decodePayload,
    decodeShareCredit,
    encodePayload,
    gameStateToPayload,
    type SharePayload,
} from '../sharing/index.js';
import { isDataUrl } from '../sharing/safe-url.js';

export interface RoomGameInput {
    definition: string;
    digest: string;
    viewport: Size;
    signal?: AbortSignal;
}

export interface RoomGame {
    state: GameState;
    payload: SharePayload;
}

export function roomDefinitionOf(state: GameState): string {
    return encodePayload(gameStateToPayload(state, { includeProgress: false }));
}

export function createRequestOf(state: GameState, order: readonly number[]): CreateRequest {
    return {
        v: PROTOCOL_VERSION,
        definition: roomDefinitionOf(state),
        mates: mateGraphOf(state.pieces),
        groups: state.groups.map(toWireGroup),
        order: [...order],
    };
}

export async function buildRoomGame(
    { definition, digest, viewport, signal }: RoomGameInput,
): Promise<RoomGame | 'unreadable' | 'cut-differs'> {
    const payload = decodePayload(definition);
    if (!payload) return 'unreadable';

    const { state } = await createNewGameAsync(
        payload.i === 'blank' || isDataUrl(payload.i) ? null : payload.i,
        { width: payload.is[0], height: payload.is[1] },
        viewport,
        { cols: payload.g[0], rows: payload.g[1] },
        shareInitOptions(payload),
        signal,
    );
    if (mateDigest(state.pieces) !== digest) return 'cut-differs';
    if (payload.a) state.attribution = toAttribution(payload.a);

    return { state, payload };
}

export function applyRoomTable(state: GameState, groups: readonly WireGroup[]): boolean {
    const received = new Map<number, PieceGroup>();
    const placed = new Set<number>();
    for (const [id, x, y, rotation, pieceIds] of groups) {
        if (received.has(id)) return false;
        for (const pieceId of pieceIds) {
            if (placed.has(pieceId)) return false;
            placed.add(pieceId);
        }
        const pieces = computeMergedOffsets(state.pieces, ascending(pieceIds));
        if (!pieces) return false;
        received.set(id, { id, pieces, position: { x, y }, rotation });
    }
    if (placed.size !== state.pieces.length) return false;

    replaceGroups(state, [...received.values()]);

    return true;
}

function toWireGroup(group: PieceGroup): WireGroup {
    const pieceIds = ascending(group.pieces.keys());
    const { x, y } = localToWorld(group.pieces.get(pieceIds[0])!, group);

    return [group.id, x, y, group.rotation, pieceIds];
}

function ascending(ids: Iterable<number>): number[] {
    return [...ids].sort((a, b) => a - b);
}

function toAttribution(a: NonNullable<SharePayload['a']>): ImageAttribution {
    const credit = decodeShareCredit(a.c);

    return {
        photographerName: a.n,
        photographerUrl: a.u,
        photoUrl: a.p,
        ...(credit && { credit }),
    };
}
