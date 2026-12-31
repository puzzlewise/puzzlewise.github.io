import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { absorbGroup } from '../game/absorb-group.js';
import { createNewGame } from '../game/index.js';
import { createTableEdits, type TableEdits } from '../interaction/table-edits.js';
import { getBorderEdges } from '../model/helpers.js';
import type { GameState } from '../model/types.js';
import type { ClientMessage, ServerMessage, WireGroup, WireTransform } from '../rooms/protocol.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import { FakeTimers } from '../test-helpers/fake-timers.js';
import { MOVE_INTERVAL_MS } from './move-throttle.js';
import { reportRoom } from '../app/room-report.js';
import { startRoomSync, type RoomSync, type RoomSyncDeps } from './room-sync.js';

vi.mock('../app/room-report.js', () => ({ reportRoom: vi.fn() }));

const ME = 0;
const OTHER = 1;
const THIRD = 2;
const UNKNOWN_MOVE: ServerMessage = { t: 'move', groups: [[999, 0, 0, 0]] };

type Snapshot = Extract<ServerMessage, { t: 'snapshot' }>;

describe('startRoomSync', () => {
    let state: GameState;
    let renderer: FakeRenderer;
    let edits: TableEdits;
    let timers: FakeTimers;
    let sent: ClientMessage[];
    let holding: boolean[];
    let sync: RoomSync;
    let setOrder: Mock<RoomSyncDeps['setOrder']>;
    let onChanged: Mock<RoomSyncDeps['onChanged']>;
    let onHolds: Mock<RoomSyncDeps['onHolds']>;
    let onPlayers: Mock<RoomSyncDeps['onPlayers']>;
    let onRefused: Mock<RoomSyncDeps['onRefused']>;
    let onBroken: Mock<RoomSyncDeps['onBroken']>;

    beforeEach(() => start());

    function start(overrides: Partial<RoomSyncDeps> = {}): void {
        state = createNewGame(
            'blank', { width: 600, height: 400 }, { width: 800, height: 600 }, { cols: 3, rows: 2 },
            { cutStyle: 'classic', seed: 20261230 },
        );
        renderer = createFakeRenderer();
        edits = createTableEdits({ getState: () => state, renderer });
        timers = new FakeTimers();
        sent = [];
        holding = [];
        setOrder = vi.fn();
        onChanged = vi.fn();
        onHolds = vi.fn();
        onPlayers = vi.fn();
        onRefused = vi.fn();
        onBroken = vi.fn();
        vi.mocked(reportRoom).mockClear();
        sync = startRoomSync({
            state,
            tableEdits: edits,
            connection: {
                send: (message) => sent.push(structuredClone(message)),
                setHolding: (value) => holding.push(value),
            },
            initial: { acked: 0, holds: [], players: [ME, OTHER], you: ME },
            setOrder,
            onChanged,
            onHolds,
            onPlayers,
            onRefused,
            onBroken,
            moveRemote([id, x, y, rotation]) {
                edits.applyRemote({ kind: 'move', groups: [{ id, x, y, rotation }] });
            },
            timers,
            ...overrides,
        });
    }

    function at(id: number): WireTransform {
        const { position, rotation } = state.groupsById.get(id)!;
        return [id, position.x, position.y, rotation];
    }

    function place(id: number, x: number): void {
        state.groupsById.get(id)!.position = { x, y: 0 };
    }

    function drag(id: number, x: number): void {
        edits.move([id], () => place(id, x));
    }

    function drop(id: number, x: number): void {
        edits.commit([id], () => {
            place(id, x);
            return [];
        });
    }

    function mateOf(id: number): number {
        return getBorderEdges(state.groupsById.get(id)!, state)[0].mateGroup.id;
    }

    function mergeLocally(from: number, into: number): void {
        edits.commit([from], () => {
            expect(absorbGroup(state, from, into)).toBe(true);
            return [{ from, into }];
        });
    }

    function commitBy(by: number, parts: Partial<Extract<ServerMessage, { t: 'commit' }>>): void {
        sync.receive({ t: 'commit', by, groups: [], merges: [], raised: [], released: [], ...parts });
    }

    function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
        return {
            t: 'snapshot',
            acked: 0,
            groups: state.pieces.map((piece): WireGroup => [piece.id, piece.id * 10, 7, 0, [piece.id]]),
            order: state.pieces.map((piece) => piece.id),
            holds: [],
            players: [ME, OTHER],
            you: ME,
            ...overrides,
        };
    }

    function readies(): number {
        return sent.filter(({ t }) => t === 'ready').length;
    }

    describe('what the player does', () => {
        it('sends a hold as a grab and starts holding', () => {
            edits.hold([1, 2], { raise: true });

            expect(sent).toEqual([{ t: 'grab', n: 1, groups: [1, 2], raised: [2, 1] }]);
            expect(holding).toEqual([true]);
        });

        it('sends a move with the transforms', () => {
            drag(1, 50);

            expect(sent).toEqual([{ t: 'move', groups: [[1, 50, 0, 0]] }]);
        });

        it('sends a commit with its merges and raises', () => {
            const mate = mateOf(0);
            const position = at(mate);
            edits.commit([0, mate], () => {
                absorbGroup(state, 0, mate);
                edits.raise(mate);
                return [{ from: 0, into: mate }];
            });

            expect(sent).toEqual([{
                t: 'commit', n: 1, groups: [position], merges: [[0, mate]], raised: [mate],
            }]);
        });

        it('numbers grabs and commits together, after what the server has acknowledged', () => {
            start({ initial: { acked: 4, holds: [], players: [ME], you: ME } });

            edits.hold([1], { raise: false });
            drag(1, 5);
            drop(1, 6);
            edits.hold([2], { raise: false });

            expect(sent.flatMap((message) => ('n' in message ? [message.n] : []))).toEqual([5, 6, 7]);
        });

        it('stops holding after any commit, as the server releases everything', () => {
            edits.hold([1, 2], { raise: false });
            drop(1, 5);

            expect(holding).toEqual([true, false]);
        });

        it('sends no empty grab or move', () => {
            edits.hold([], { raise: false });
            edits.move([999], () => {});
            edits.move([], () => {});

            expect(sent).toEqual([]);
        });

        it('sends the newest position once per interval', () => {
            drag(1, 1);
            drag(1, 2);
            drag(1, 3);
            timers.advance(MOVE_INTERVAL_MS);

            expect(sent).toEqual([
                { t: 'move', groups: [[1, 1, 0, 0]] },
                { t: 'move', groups: [[1, 3, 0, 0]] },
            ]);
        });

        it('sends a waiting move before a commit that does not list its group', () => {
            drag(1, 1);
            edits.move([1, 2], () => {
                place(1, 2);
                place(2, 2);
            });
            drop(1, 3);
            timers.advance(MOVE_INTERVAL_MS);

            expect(sent.slice(1)).toEqual([
                { t: 'move', groups: [[2, 2, 0, 0]] },
                { t: 'commit', n: 1, groups: [[1, 3, 0, 0]], merges: [], raised: [] },
            ]);
        });

        it('places every held group in a commit, as the server releases them all', () => {
            edits.hold([1, 2], { raise: false });
            place(2, 40);
            drop(1, 60);

            expect(sent.at(-1)).toEqual({
                t: 'commit', n: 2, groups: [[1, 60, 0, 0], [2, 40, 0, 0]], merges: [], raised: [],
            });
        });

        it('drops a waiting move of a group that was merged away', () => {
            const mate = mateOf(0);
            drag(1, 1);
            drag(0, 2);
            edits.commit([], () => {
                absorbGroup(state, 0, mate);
                return [{ from: 0, into: mate }];
            });

            expect(sent.map(({ t }) => t)).toEqual(['move', 'commit']);
        });

        it('ends the room instead of throwing when sending fails', () => {
            start({ connection: { send: () => { throw new Error('no'); }, setHolding: () => {} } });

            expect(() => drop(1, 5)).not.toThrow();
            expect(onBroken).toHaveBeenCalledExactlyOnceWith('error', new Error('no'));
        });

        it('ends the room instead of throwing when a delayed move cannot be sent', () => {
            let fail = false;
            start({ connection: { send: () => { if (fail) throw new Error('no'); }, setHolding: () => {} } });
            drag(1, 1);
            drag(1, 2);
            fail = true;

            expect(() => timers.advance(MOVE_INTERVAL_MS)).not.toThrow();
            expect(onBroken).toHaveBeenCalledTimes(1);
        });
    });

    describe('what others do', () => {
        it('applies a grab, a move and a commit without sending anything back', () => {
            sync.receive({ t: 'grab', by: OTHER, groups: [1], raised: [1] });
            sync.receive({ t: 'move', groups: [[1, 40, 41, 90]] });
            expect(at(1)).toEqual([1, 40, 41, 90]);
            commitBy(OTHER, { groups: [[1, 50, 51, 0]], raised: [2], released: [1] });

            expect(at(1)).toEqual([1, 50, 51, 0]);
            expect(renderer.bringGroupToFront.mock.calls).toEqual([[1], [2]]);
            expect(onChanged.mock.calls).toEqual(
                Array.from({ length: 2 }, () => [{ merged: false, removedGroupIds: [] }]),
            );
            expect(sent).toEqual([]);
        });

        it('applies a merge and reports the absorbed group', () => {
            const mate = mateOf(0);
            commitBy(OTHER, { groups: [[mate, 9, 9, 0]], merges: [[0, mate]] });

            expect(state.groupsById.has(0)).toBe(false);
            expect(state.pieceToGroup.get(0)!.id).toBe(mate);
            expect(onChanged.mock.calls).toEqual([[{ merged: true, removedGroupIds: [0] }]]);
        });

        it('hands moves to moveRemote, and nothing else', () => {
            const moveRemote = vi.fn();
            start({ moveRemote });
            const before = at(1);

            sync.receive({ t: 'move', groups: [[1, 40, 41, 0], [2, 5, 5, 0]] });
            expect(moveRemote.mock.calls).toEqual([[[1, 40, 41, 0]], [[2, 5, 5, 0]]]);
            expect(at(1)).toEqual(before);
            expect(onChanged).not.toHaveBeenCalled();

            commitBy(OTHER, { groups: [[1, 50, 51, 0]] });
            expect(at(1)).toEqual([1, 50, 51, 0]);
            expect(moveRemote).toHaveBeenCalledTimes(2);
        });

        it('hands moveRemote nothing from a move that names an unknown group', () => {
            const moveRemote = vi.fn();
            start({ moveRemote });

            sync.receive({ t: 'move', groups: [[1, 0, 0, 0], [999, 0, 0, 0]] });

            expect(moveRemote).not.toHaveBeenCalled();
            expect(sent).toEqual([{ t: 'ready' }]);
        });
    });

    describe('who holds what', () => {
        const grab = (by: number, ...groups: number[]): void => sync.receive({ t: 'grab', by, groups, raised: [] });
        const lastHolds = (): [number, number][] => [...onHolds.mock.lastCall![0]];

        it('starts from the first snapshot, without the own holds and without a callback', () => {
            start({ initial: { acked: 0, holds: [[1, OTHER], [2, ME]], players: [ME, OTHER], you: ME } });

            expect(sync.heldByOthers(1)).toBe(true);
            expect(sync.heldByOthers(2)).toBe(false);
            expect(onHolds).not.toHaveBeenCalled();
            expect(onPlayers).not.toHaveBeenCalled();
        });

        it('follows grabs and releases', () => {
            grab(OTHER, 1, 2);
            expect(lastHolds()).toEqual([[1, OTHER], [2, OTHER]]);
            expect(sync.heldByOthers(1)).toBe(true);

            commitBy(OTHER, { released: [1] });
            expect(lastHolds()).toEqual([[2, OTHER]]);
            expect(sync.heldByOthers(1)).toBe(false);
        });

        it('forgets the hold on a group that is merged away', () => {
            grab(OTHER, 0);
            commitBy(OTHER, { merges: [[0, mateOf(0)]] });

            expect(lastHolds()).toEqual([]);
        });

        it('reports only changes, each as its own map', () => {
            grab(OTHER, 1);
            const first = onHolds.mock.lastCall![0];
            grab(OTHER, 1);
            commitBy(THIRD, {});
            expect(onHolds).toHaveBeenCalledTimes(1);

            grab(THIRD, 2);
            expect([...first]).toEqual([[1, OTHER]]);
        });

        it('forgets the previous holder of a group a grab was granted', () => {
            start({ initial: { acked: 0, holds: [[1, OTHER], [2, OTHER]], players: [ME, OTHER], you: ME } });
            edits.hold([1, 2], { raise: false });

            sync.receive({ t: 'ack', n: 1, skipped: [at(2)] });
            expect(lastHolds()).toEqual([[2, OTHER]]);
            drop(1, 20);
            sync.receive({ t: 'ack', n: 2, skipped: [] });
            commitBy(OTHER, { released: [] });

            expect(sync.heldByOthers(1)).toBe(false);
            expect(sync.heldByOthers(2)).toBe(true);
            expect(onHolds).toHaveBeenCalledTimes(1);
        });

        it('clears everything a leaving player held and updates the players', () => {
            sync.receive({ t: 'joined', color: THIRD });
            expect(onPlayers).toHaveBeenLastCalledWith([ME, OTHER, THIRD], ME);
            grab(OTHER, 1, 2);
            grab(THIRD, 3);

            sync.receive({ t: 'left', color: OTHER });

            expect(lastHolds()).toEqual([[3, THIRD]]);
            expect(onPlayers).toHaveBeenLastCalledWith([ME, THIRD], ME);
        });

        it('lists a player who joins twice once', () => {
            sync.receive({ t: 'joined', color: OTHER });

            expect(onPlayers).toHaveBeenLastCalledWith([ME, OTHER], ME);
        });
    });

    describe('answers from the server', () => {
        it('puts a refused group of a grab where the server says and keeps the rest', () => {
            edits.hold([1, 2], { raise: false });
            edits.move([1, 2], () => {
                place(1, 60);
                place(2, 60);
            });

            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });

            expect(at(1)).toEqual([1, 11, 12, 0]);
            expect(at(2)).toEqual([2, 60, 0, 0]);
            expect(onRefused.mock.calls).toEqual([[[1]]]);
            expect(onChanged).toHaveBeenCalledTimes(1);
            expect(holding).toEqual([true]);
        });

        it('sends no waiting move of a refused group', () => {
            edits.hold([1], { raise: false });
            drag(1, 60);
            drag(1, 61);
            drag(2, 62);
            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });
            timers.advance(MOVE_INTERVAL_MS);

            expect(sent.slice(1)).toEqual([
                { t: 'move', groups: [[1, 60, 0, 0]] },
                { t: 'move', groups: [[2, 62, 0, 0]] },
            ]);
        });

        it('stops holding when the whole grab is refused', () => {
            edits.hold([1], { raise: false });
            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });

            expect(holding).toEqual([true, false]);
        });

        it('has the last word over what the app does with a refused group', () => {
            onRefused.mockImplementation(() => drag(1, 77));
            edits.hold([1], { raise: false });
            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });

            expect(at(1)).toEqual([1, 11, 12, 0]);
        });

        it('puts a refused group of a commit where the server says', () => {
            edits.commit([1, 2], () => {
                place(1, 60);
                place(2, 60);
                return [];
            });

            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });

            expect(at(1)).toEqual([1, 11, 12, 0]);
            expect(at(2)).toEqual([2, 60, 0, 0]);
            expect(onRefused.mock.calls).toEqual([[[1]]]);
        });

        it('changes nothing for a granted grab', () => {
            edits.hold([1], { raise: false });
            sync.receive({ t: 'ack', n: 1, skipped: [] });

            expect(onChanged).not.toHaveBeenCalled();
            expect(onRefused).not.toHaveBeenCalled();
        });

        it('tells the room where a granted group is, which a change that crossed the grab may have moved', () => {
            drop(1, 60);
            edits.hold([1, 2], { raise: false });
            commitBy(OTHER, { groups: [[1, 111, 0, 0]] });
            sync.receive({ t: 'ack', n: 1, skipped: [] });
            sent.length = 0;

            sync.receive({ t: 'ack', n: 2, skipped: [[2, 11, 12, 0]] });

            expect(sent).toEqual([{ t: 'move', groups: [[1, 111, 0, 0]] }]);
        });

        it('says nothing about a granted group that was put down since', () => {
            edits.hold([1], { raise: false });
            drop(1, 60);
            sent.length = 0;

            sync.receive({ t: 'ack', n: 1, skipped: [] });

            expect(sent).toEqual([]);
        });

        it('restores an acknowledged commit over another that crossed it', () => {
            edits.commit([1], () => {
                place(1, 222);
                edits.raise(3);
                return [];
            });
            renderer.bringGroupToFront.mockClear();
            commitBy(OTHER, { groups: [[1, 111, 0, 0]] });

            sync.receive({ t: 'ack', n: 1, skipped: [] });

            expect(at(1)).toEqual([1, 222, 0, 0]);
            expect(renderer.bringGroupToFront.mock.calls).toEqual([[3]]);
        });

        it('raises again in the order the server will end up with', () => {
            edits.raise(3);
            edits.hold([4], { raise: true });
            renderer.bringGroupToFront.mockClear();

            sync.receive({ t: 'ack', n: 1, skipped: [] });

            expect(renderer.bringGroupToFront.mock.calls).toEqual([[3], [4]]);
        });

        it('raises a grabbed group again over what another player raised before it', () => {
            edits.hold([1, 2], { raise: true });
            sync.receive({ t: 'grab', by: OTHER, groups: [2, 4], raised: [4, 2] });
            renderer.bringGroupToFront.mockClear();

            sync.receive({ t: 'ack', n: 1, skipped: [[2, 0, 0, 0]] });

            expect(renderer.bringGroupToFront.mock.calls).toEqual([[1]]);
        });

        it('leaves a group alone that is held again', () => {
            drop(1, 10);
            edits.hold([1], { raise: false });
            drag(1, 20);

            sync.receive({ t: 'ack', n: 1, skipped: [] });

            expect(at(1)).toEqual([1, 20, 0, 0]);
        });

        it('leaves a group alone that a later unanswered commit places', () => {
            drop(1, 10);
            drop(1, 20);

            sync.receive({ t: 'ack', n: 1, skipped: [] });

            expect(at(1)).toEqual([1, 20, 0, 0]);
        });

        it('leaves a refused group of a grab where a later unanswered commit put it', () => {
            edits.hold([1], { raise: false });
            drop(1, 20);

            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });

            expect(at(1)).toEqual([1, 20, 0, 0]);
            expect(onRefused.mock.calls).toEqual([[[1]]]);
        });

        it.each<[string, WireTransform[], number[][], boolean[]]>([
            ['granted', [], [], [true, false, true]],
            ['refused', [[1, 13, 14, 0]], [[1]], [true, false, true, false]],
        ])('lets a later grab that is %s decide a group an earlier one lost', (_name, skipped, refused, held) => {
            edits.hold([1], { raise: false });
            drop(1, 20);
            edits.hold([1], { raise: false });
            drag(1, 30);

            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });
            sync.receive({ t: 'ack', n: 2, skipped: [[1, 11, 12, 0]] });
            expect(at(1)).toEqual([1, 30, 0, 0]);
            expect(onRefused).not.toHaveBeenCalled();

            sync.receive({ t: 'ack', n: 3, skipped });

            expect(at(1)).toEqual(skipped[0] ?? [1, 30, 0, 0]);
            expect(onRefused.mock.calls).toEqual(refused.map((ids) => [ids]));
            expect(holding).toEqual(held);
        });

        it('restores the survivor of a later unanswered merge, which that merge does not place', () => {
            const mate = mateOf(0);
            drop(mate, 222);
            mergeLocally(0, mate);
            commitBy(OTHER, { groups: [[mate, 111, 0, 0]] });

            sync.receive({ t: 'ack', n: 1, skipped: [] });
            sync.receive({ t: 'ack', n: 2, skipped: [] });

            expect(at(mate)).toEqual([mate, 222, 0, 0]);
        });

        it('passes over groups of an acknowledged commit that are gone since', () => {
            const mate = mateOf(0);
            drop(0, 10);
            mergeLocally(0, mate);

            sync.receive({ t: 'ack', n: 1, skipped: [] });

            expect(sent.map(({ t }) => t)).toEqual(['commit', 'commit']);
            expect(onBroken).not.toHaveBeenCalled();
        });

        it('ignores an answer to something never sent', () => {
            const before = at(1);
            sync.receive({ t: 'ack', n: 9, skipped: [[1, 0, 0, 0]] });

            expect(at(1)).toEqual(before);
        });
    });

    describe('a later snapshot', () => {
        it('replaces the table, the order, the holds and the players', () => {
            sync.receive(snapshot({ order: [5, 4, 3, 2, 1, 0], holds: [[3, THIRD]], players: [ME, THIRD] }));

            expect(state.groups.map((group) => at(group.id))).toEqual(
                [0, 1, 2, 3, 4, 5].map((id) => [id, id * 10, 7, 0]),
            );
            expect(setOrder.mock.calls).toEqual([[[5, 4, 3, 2, 1, 0]]]);
            expect([...onHolds.mock.lastCall![0]]).toEqual([[3, THIRD]]);
            expect(onPlayers.mock.calls).toEqual([[[ME, THIRD], ME]]);
            expect(onChanged.mock.calls).toEqual([[{ merged: true, removedGroupIds: [] }]]);
            expect(sent).toEqual([]);
        });

        it('never lowers the number of the next message', () => {
            drop(1, 5);
            drop(1, 6);
            sync.receive(snapshot({ acked: 1 }));
            drop(1, 7);

            expect(sent.at(-1)).toMatchObject({ n: 3 });
        });

        it('leaves the groups the server says are ours where they are', () => {
            edits.hold([1], { raise: false });
            drag(1, 60);

            sync.receive(snapshot({ acked: 1, holds: [[1, ME]] }));

            expect(at(1)).toEqual([1, 60, 0, 0]);
            expect(sync.heldByOthers(1)).toBe(false);
            expect(onRefused).not.toHaveBeenCalled();
            expect(holding).toEqual([true]);
        });

        it('tells the room where the groups it left alone are', () => {
            edits.hold([1], { raise: false });
            place(1, 60);

            sync.receive(snapshot({ acked: 1, holds: [[1, ME]] }));

            expect(sent.slice(1)).toEqual([{ t: 'move', groups: [[1, 60, 0, 0]] }]);
        });

        it('gives up the groups the server does not say are ours', () => {
            edits.hold([1, 2], { raise: false });
            drag(1, 60);

            sync.receive(snapshot({ acked: 1, holds: [[1, OTHER], [2, ME]] }));

            expect(at(1)).toEqual([1, 10, 7, 0]);
            expect(onRefused.mock.calls).toEqual([[[1]]]);
            expect(holding).toEqual([true]);
        });

        it('keeps a hold whose grab is still unanswered', () => {
            edits.hold([1], { raise: false });

            sync.receive(snapshot({ acked: 0 }));

            expect(onRefused).not.toHaveBeenCalled();
            sync.receive({ t: 'ack', n: 1, skipped: [] });
            expect(readies()).toBe(0);
        });

        it('asks for a fresh one once a commit it lacks is acknowledged', () => {
            drop(1, 5);
            drop(2, 222);
            sync.receive(snapshot({ acked: 1 }));
            expect(readies()).toBe(0);

            sync.receive({ t: 'ack', n: 2, skipped: [] });
            expect(readies()).toBe(1);
            const fresh = snapshot({ acked: 2 });
            fresh.groups[2] = [2, 222, 0, 0, [2]];
            sync.receive(fresh);

            expect(at(2)).toEqual([2, 222, 0, 0]);
            expect(readies()).toBe(1);
        });

        it('asks once when it lacks several commits', () => {
            drop(1, 5);
            drop(2, 5);
            sync.receive(snapshot({ acked: 0 }));
            sync.receive({ t: 'ack', n: 1, skipped: [] });
            sync.receive({ t: 'ack', n: 2, skipped: [] });

            expect(readies()).toBe(1);
        });

        it('asks for nothing when the missing commit is answered by a snapshot', () => {
            drop(1, 5);
            sync.receive(snapshot({ acked: 0 }));
            sync.receive(snapshot({ acked: 1 }));

            expect(readies()).toBe(0);
        });

        it('ends the room when the groups do not cover the puzzle', () => {
            sync.receive(snapshot({ groups: [[0, 0, 0, 0, [0]]] }));

            expect(onBroken).toHaveBeenCalledExactlyOnceWith('snapshot', undefined);
            expect(setOrder).not.toHaveBeenCalled();
        });
    });

    describe('a message that does not fit the table', () => {
        it('asks for a snapshot and leaves the table alone until it comes', () => {
            const before = at(1);
            sync.receive(UNKNOWN_MOVE);
            sync.receive({ t: 'move', groups: [[1, 70, 0, 0]] });
            sync.receive({ t: 'grab', by: OTHER, groups: [2], raised: [] });
            commitBy(OTHER, { groups: [[1, 70, 0, 0]] });
            sync.receive(UNKNOWN_MOVE);

            expect(sent).toEqual([{ t: 'ready' }]);
            expect(at(1)).toEqual(before);
            expect(sync.heldByOthers(2)).toBe(false);
            expect(onChanged).not.toHaveBeenCalled();

            sync.receive(snapshot());
            sync.receive({ t: 'move', groups: [[1, 80, 0, 0]] });

            expect(at(1)).toEqual([1, 80, 0, 0]);
            expect(onBroken).not.toHaveBeenCalled();
        });

        it('still follows answers and players while it waits', () => {
            edits.hold([1], { raise: false });
            const before = at(1);
            sync.receive(UNKNOWN_MOVE);
            sync.receive({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });
            expect(at(1)).toEqual(before);
            sync.receive({ t: 'joined', color: THIRD });
            expect(onPlayers).toHaveBeenCalledTimes(1);

            sync.receive(snapshot({ acked: 1, holds: [[1, OTHER]] }));

            expect(onRefused.mock.calls).toEqual([[[1]]]);
        });

        it.each<[string, ServerMessage]>([
            ['a merge of a group with itself', { t: 'commit', by: OTHER, groups: [], merges: [[1, 1]], raised: [], released: [] }],
            ['a merge with an unknown group', { t: 'commit', by: OTHER, groups: [], merges: [[999, 1]], raised: [], released: [] }],
            ['a repeated merge', { t: 'commit', by: OTHER, groups: [], merges: [[0, 1], [0, 1]], raised: [], released: [] }],
            ['a transform for an unknown group', UNKNOWN_MOVE],
        ])('treats %s that way', (_name, message) => {
            sync.receive(message);

            expect(sent).toEqual([{ t: 'ready' }]);
            expect(onBroken).not.toHaveBeenCalled();
        });

        it('ends the room at the second failure with nothing moved or merged in between', () => {
            sync.receive(UNKNOWN_MOVE);
            sync.receive(snapshot());
            sync.receive({ t: 'grab', by: OTHER, groups: [1], raised: [] });
            sync.receive({ t: 'move', groups: [] });
            commitBy(OTHER, { raised: [1] });
            expect(onBroken).not.toHaveBeenCalled();

            sync.receive(UNKNOWN_MOVE);
            expect(reportRoom).toHaveBeenCalledExactlyOnceWith('resync', 'move');
            sync.receive(snapshot());
            sync.receive(UNKNOWN_MOVE);

            expect(onBroken).toHaveBeenCalledExactlyOnceWith('move', undefined);
            expect(reportRoom).toHaveBeenCalledOnce();
            expect(readies()).toBe(1);
        });

        it('starts over once something was applied after the snapshot', () => {
            sync.receive(UNKNOWN_MOVE);
            sync.receive(snapshot());
            sync.receive({ t: 'move', groups: [[1, 80, 0, 0]] });
            sync.receive(UNKNOWN_MOVE);

            expect(onBroken).not.toHaveBeenCalled();
            expect(readies()).toBe(2);
        });

        it('ends the room when a callback throws', () => {
            onChanged.mockImplementation(() => { throw new Error('no'); });

            expect(() => sync.receive({ t: 'grab', by: OTHER, groups: [1], raised: [] })).not.toThrow();
            expect(onBroken).toHaveBeenCalledTimes(1);
        });
    });

    describe('after the end', () => {
        it.each<[string, () => void]>([
            ['a stop', () => sync.stop()],
            ['a break', () => sync.receive(snapshot({ groups: [] }))],
        ])('neither sends nor applies anything after %s', (_name, end) => {
            drag(1, 1);
            drag(1, 2);
            end();
            sent.length = 0;
            const before = at(1);

            sync.receive({ t: 'move', groups: [[1, 80, 0, 0]] });
            sync.receive(snapshot());
            expect(at(1)).toEqual(before);
            drop(1, 5);
            timers.advance(MOVE_INTERVAL_MS);

            expect(sent).toEqual([]);
            expect(onChanged).not.toHaveBeenCalled();
        });
    });
});
