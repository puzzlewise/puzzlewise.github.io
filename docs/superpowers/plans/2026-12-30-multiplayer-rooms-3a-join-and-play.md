# Multiplayer rooms 3a: join and play — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A device that opens an invite link connects to the room, shows its
table live, and can move, rotate and merge pieces in it together with other
devices. No room UI yet; production does not show any of it.

**Architecture:** A new app-side folder, `src/room-client/`, holds everything
between the app and the room server. It is loaded with a dynamic `import()`
only when an invite link is opened. A connection wraps the WebSocket; a sync
engine translates between the app's `TableEdit` stream
(`src/interaction/table-edits.ts`) and the wire protocol
(`src/rooms/protocol.ts`) and applies what other players do through
`tableEdits.applyRemote`. The room's puzzle is regenerated from the room's
definition exactly as a share link is, then its groups are replaced by the
room's snapshot.

**Tech Stack:** TypeScript, Vite, Vitest 5 (jsdom), the existing WebGL
renderer, wrangler's `createTestHarness` for the local room server.

**Spec:** `docs/superpowers/specs/2026-12-30-multiplayer-rooms-client-design.md`
(slice 1 of its four), on top of
`docs/superpowers/specs/2026-12-25-multiplayer-rooms-design.md`.

This is plan 3a. Plans 3b (create, invite, switch, leave), 3c (notices and
endings) and 3d (analytics, help, production switch) are written when their
turn comes.

## Global Constraints

- No comments in `src/`, `scripts/`, `index.html`. American English in code.
- `src/rooms/` top level stays as it is: it imports nothing outside
  `src/rooms/` and touches no browser global. Client code lives in
  `src/room-client/` and may import the top level of `src/rooms/`, never
  `src/rooms/server/` or `src/rooms/testing/` (tests may use `testing/`).
- Nothing in this plan changes a file under `src/rooms/` outside
  `src/rooms/testing/`, so `deploy-rooms.yml` does not run. Never deploy the
  Worker from a working machine.
- The room key never reaches a log line, an error message, a toast, an
  analytics event, `diagnostics`, or `localStorage`. The invite fragment is
  removed from the address bar before anything else runs.
- In a room nothing writes the solo save keys (`puzzle-game-state`,
  `puzzle-progress`, and the geometry and context keys that go with them).
- A solo player pays nothing: no request to the room server and no
  `src/room-client/` module evaluated unless an invite link is opened.
  `src/room-client/` is reached only through `import()` from
  `src/app/bootstrap.ts`.
- With `VITE_ROOMS_URL` unset, an invite link does nothing except be removed
  from the address bar, with the toast "This version cannot open rooms".
- Hostile input (a crafted invite, a server message no build would send, a
  definition that does not decode) only has to fail safely: refuse, toast,
  leave the player on their own puzzle.
- New wiring goes in `src/app/bootstrap.ts` with a test in
  `bootstrap.test.ts`; `main.ts` is not touched.
- Never `vitest -u`. Run npm as `/Users/bot/homebrew/bin/fnm exec npm …` from
  the worktree root. After an interrupted run check for orphaned `vitest` and
  `workerd` processes.
- Protocol numbers come from `src/rooms/protocol.ts` (`PING_INTERVAL_MS`
  10 000, `HOLDING_PING_INTERVAL_MS` 5 000, `MAX_PLAYERS` 8, `CLOSE` codes);
  never restate them as literals.
- In a room no analytics event fires: `puzzle-completed` (tracked today inside
  `applyMergeResult`) is skipped while a room is open, so a room completion is
  not counted as a solo one. Plan 3d adds the room events.
- Out of scope here, and not to be half-built: the people button and every
  dialog, the local room record and resuming a room after a reload, creating
  a room from the UI, reconnecting, analytics events, help text. In this
  slice a lost connection ends the room view: toast "Lost the connection to
  the room", then the player's own puzzle is loaded again as at boot.

## Review Focus

1. A remote merge that absorbs a group the local player is dragging or has
   selected: the drag ends without a throw and the selection is repaired.
2. The server skips part of a local grab (someone else got there first): the
   skipped groups go back where the server says and the drag of the rest
   continues.
3. A snapshot whose groups do not partition the regenerated puzzle's pieces,
   or a definition whose mate-graph digest differs from the server's: refused
   before any state is installed.
4. Entering a room with a pending debounced solo save: the save is flushed to
   the solo keys before the room state is installed, and nothing is written
   to them afterwards.
5. A message arriving after the room view was torn down (socket closing late):
   ignored, no throw, no render of a dead state.

---

### Task 1: Room address and invite links

**Files:**
- Create: `src/room-client/rooms-config.ts`, `src/room-client/invite.ts`
- Test: `src/room-client/rooms-config.test.ts`, `src/room-client/invite.test.ts`

**Interfaces:**
- Produces:
  - `roomsBaseUrl(raw: string | undefined = import.meta.env.VITE_ROOMS_URL as string | undefined): URL | null` (the cast `src/images/unsplash.ts` uses for `VITE_IMAGE_PROXY_URL`; there is no `ImportMetaEnv` declaration) — `null` when unset, empty, not `https:`/`http:`, or unparsable.
  - `parseInvite(hash: string): RoomInvite | null` — accepts exactly `#r=<16 hex>.<32 hex>` (the patterns in `protocol.ts`), anything else `null`.
  - `inviteLink(invite: RoomInvite, base: { origin: string; pathname: string }): string` — `${origin}${pathname}#r=${room}.${key}`.
  - `isInviteHash(hash: string): boolean` — `hash.startsWith('#r=')`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([undefined, '', 'not a url', 'ftp://x'])('has no room server for %s', (raw) => {
    expect(roomsBaseUrl(raw)).toBeNull();
});
it('reads the room server address', () => {
    expect(roomsBaseUrl('https://rooms.example/')?.href).toBe('https://rooms.example/');
});
const ROOM = '0123456789abcdef';
const KEY = '0123456789abcdef0123456789abcdef';
it('round-trips an invite through its link', () => {
    const link = inviteLink({ room: ROOM, key: KEY }, { origin: 'https://a.example', pathname: '/dev/' });
    expect(link).toBe(`https://a.example/dev/#r=${ROOM}.${KEY}`);
    expect(parseInvite(new URL(link).hash)).toEqual({ room: ROOM, key: KEY });
});
it.each(['', '#p=abc', '#r=', `#r=${ROOM}`, `#r=${ROOM}.${KEY}0`, `#r=${ROOM.toUpperCase()}.${KEY}`, `#r=${ROOM}.${KEY}&x=1`])(
    'refuses %s', (hash) => { expect(parseInvite(hash)).toBeNull(); },
);
```

- [ ] **Step 2: Run** `npm test -- src/room-client` — Expected: FAIL, modules not found.
- [ ] **Step 3: Implement the four functions.**
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): read the room server address and invite links`

### Task 2: Reading server messages

**Files:**
- Create: `src/room-client/server-message.ts`
- Test: `src/room-client/server-message.test.ts`

**Interfaces:**
- Consumes: `ServerMessage`, `isId`, `isCoordinate`, `MAX_PLAYERS`, `MAX_PIECES`, `MAX_DEFINITION_CHARS` from `src/rooms/protocol.ts`.
- Produces: `parseServerMessage(text: string): ServerMessage | null` — `null` for anything that is not one of the eight message shapes with in-range ids, coordinates and colors (`0 ≤ color < MAX_PLAYERS`), arrays within `MAX_PIECES` entries, `definition` within `MAX_DEFINITION_CHARS`, digest matching `/^[0-9a-f]{16}$/`.

- [ ] **Step 1: Write the failing tests.** One accepted example per message type (taken from the shapes in `protocol.ts`, e.g. `{ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [] }`), each asserted `toEqual` its input; and an `it.each` of refusals: not JSON, `null`, an array, unknown `t`, a missing field per type, `by: 8`, a coordinate of `1e7`, an id of `-1`, a `groups` array of `MAX_PIECES + 1` entries, a snapshot whose `you` is not in `players`.
- [ ] **Step 2: Run** `npm test -- src/room-client/server-message.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `parseServerMessage`.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): validate messages from the room server`

### Task 3: The connection

**Files:**
- Create: `src/room-client/connection.ts`
- Test: `src/room-client/connection.test.ts`

**Interfaces:**
- Consumes: Task 2; `PROTOCOL_VERSION`, `PING`, `PONG`, `PING_INTERVAL_MS`, `HOLDING_PING_INTERVAL_MS`, `CLOSE_REASON`, `ClientMessage`.
- Produces:

```ts
export type RoomEnd = 'gone' | 'full' | 'update' | 'closed-today' | 'too-fast' | 'invalid' | 'timeout' | 'lost';
// the first seven are exactly the values of CLOSE_REASON
export interface RoomConnection {
    send(message: ClientMessage): void;
    setHolding(holding: boolean): void;
    close(): void;
}
export interface ConnectionDeps {
    base: URL;
    invite: RoomInvite;
    onMessage(message: ServerMessage): void;
    onEnd(end: RoomEnd): void;
    createSocket?: (url: string) => WebSocket;
    timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
}
export function openRoomConnection(deps: ConnectionDeps): RoomConnection;
```

Behavior the tests pin: the socket URL is `ws(s)://<base host>/rooms/<room>/socket?v=<PROTOCOL_VERSION>&key=<key>`; `{ t: 'ready' }` is sent on open; a ping is sent every `PING_INTERVAL_MS`, every `HOLDING_PING_INTERVAL_MS` while `setHolding(true)`; `PONG` frames are swallowed; an unparsable message ends the connection as `'invalid'` and closes the socket; a close code in `CLOSE_REASON` maps to its reason, any other close or an `error` event maps to `'lost'`; `onEnd` is called exactly once; after `close()` neither `onMessage` nor `onEnd` is called again and `send` is a no-op; `send` before open is queued and flushed after `ready`. Nothing here throws to the caller: a throwing `onMessage` is caught, reported through `diagnostics.warn` without the URL, and ends the connection as `'invalid'`.

- [ ] **Step 1: Write the failing tests** with a hand-written fake socket (records `sent`, exposes `open()`, `message(text)`, `closeWith(code)`, `fail()`) and fake timers, one test per sentence above.
- [ ] **Step 2: Run** `npm test -- src/room-client/connection.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `openRoomConnection`.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): connect to a room and keep the connection alive`

### Task 4: From a room's definition and snapshot to a game

**Files:**
- Create: `src/room-client/room-game.ts`
- Test: `src/room-client/room-game.test.ts`

**Interfaces:**
- Consumes: `decodePayload`, `encodePayload`, `gameStateToPayload`, `SharePayload` (`src/sharing/index.js`); `shareInitOptions` (`src/app/share-payload-to-init.ts`); `createNewGameAsync` (`src/game/index.js`); `computeMergedOffsets`, `mateDigest` (`src/game/reconstruct-groups.ts`); `mateGraphOf` (`src/rooms/mate-graph.ts`); `replaceGroups` (`src/model/helpers.js`); `WireGroup`, `CreateRequest`, `PROTOCOL_VERSION`.
- Produces:
  - `roomDefinitionOf(state: GameState): string` — `encodePayload(gameStateToPayload(state, { includeProgress: false }))`.
  - `createRequestOf(state: GameState, order: readonly number[]): CreateRequest` — `{ v, definition, mates: mateGraphOf(state.pieces), groups, order }`, groups as `[id, x, y, rotation, sorted piece ids]`.
  - `applyRoomTable(state: GameState, groups: readonly WireGroup[]): boolean` — replaces the state's groups with the wire groups, keeping the wire ids, positions and rotations and laying each group's pieces out with `computeMergedOffsets`. Returns `false`, leaving the state untouched, unless the wire groups partition the state's pieces exactly and every multi-piece group lays out.
  - `buildRoomGame(input: { definition: string; digest: string; viewport: { width: number; height: number }; signal?: AbortSignal }): Promise<{ state: GameState; payload: SharePayload } | 'unreadable' | 'cut-differs'>` — decodes the definition, generates as `loadSharedPuzzle` does (same image-URL rule, `shareInitOptions`), and answers `'cut-differs'` when `mateDigest(state.pieces) !== digest`.

  How a single piece's offset inside a one-piece group and the group position relate must match what `extractProgress`/`applyProgress` and the solo save already do; read `applyProgress` before writing `applyRoomTable` and reuse its conventions. If `computeMergedOffsets` anchors a group differently from how the sender's `group.position` was measured, the round-trip test below fails; fix the mapping in `createRequestOf`/`applyRoomTable`, never in `computeMergedOffsets`.

- [ ] **Step 1: Write the failing tests** (preload the traced tab library in `beforeAll`, as `src/app/share-payload-to-init.test.ts` does):
  - `createRequestOf` of a fresh classic 3×2 game passes `parseCreateRequest(JSON.stringify(request))` from `src/rooms/parse.ts` with `ok`.
  - Round trip for the same five configurations as the `STYLES` table inside `share-payload-to-init.test.ts` (copy the table; it is not exported), quarter-turn rotation, seed 20261230: a sender game with two pieces joined and one group moved and rotated → `createRequestOf` → `buildRoomGame` with the request's definition and `digestMateGraph(request.mates)` → `applyRoomTable(receiver, request.groups)` is `true`, and for every group id the receiver's `position`, `rotation` and the world position of every piece (`getWorldPosition`) equal the sender's to 1e-6.
  - `applyRoomTable` returns `false` and leaves `state.groups` identical (same objects) for: a missing piece, a piece listed twice, an unknown piece id, a two-piece group whose pieces are not mates.
  - `buildRoomGame` answers `'unreadable'` for `definition: 'x'` and `'cut-differs'` for a correct definition with digest `'0000000000000000'`.
- [ ] **Step 2: Run** `npm test -- src/room-client/room-game.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement the four functions.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): build a room's puzzle from its definition and table`

### Task 5: The sync engine

**Files:**
- Create: `src/room-client/room-sync.ts`
- Test: `src/room-client/room-sync.test.ts`

**Interfaces:**
- Consumes: `TableEdit`, `TableEdits` (`applyRemote`, `setListener`); `RoomConnection`; `ServerMessage`, wire types; `applyRoomTable` (Task 4).
- Produces:

```ts
export interface RoomSyncDeps {
    state: GameState;
    tableEdits: Pick<TableEdits, 'applyRemote' | 'setListener'>;
    connection: Pick<RoomConnection, 'send' | 'setHolding'>;
    setOrder(order: readonly number[]): void;
    onChanged(change: { merged: boolean; removedGroupIds: readonly number[] }): void;
    onHolds(holds: ReadonlyMap<number, number>): void;
    onPlayers(players: readonly number[], you: number): void;
    onRefused(groups: readonly number[]): void;
    onBroken(): void;
}
export interface RoomSync {
    receive(message: ServerMessage): void;
    heldByOthers(groupId: number): boolean;
    stop(): void;
}
export function startRoomSync(deps: RoomSyncDeps): RoomSync;
```

Rules the tests pin:
- Outgoing: a `hold` edit becomes `grab` with the next `n` and `setHolding(true)`; a `move` edit becomes `move`; a `commit` edit becomes `commit` with the next `n`, and `setHolding(false)` once the local player holds nothing. `n` starts at 1 and counts every grab and commit. The listener never throws into the app: an error inside it calls `onBroken()`.
- Incoming `grab`, `move`, `commit` from others are applied with `applyRemote` after mapping to a `TableEdit` (`released` from a remote commit is not a local release; pass `[]`). A `false` from `applyRemote` calls `onBroken()` and stops applying. After each applied message `onChanged` is called once, with `merged` true when the commit had merges and `removedGroupIds` the `from` ids.
- `holds` is the map group → color for groups held by others: set by `grab`, cleared by `commit.released`, by a merge that absorbs the group, and by `left` for every group that color held. `onHolds` is called whenever it changes. `heldByOthers` reads it.
- `ack.skipped` lists groups the server did not grant or apply: each is put where the server says through `applyRemote({ kind: 'move', … })`, and `onRefused(ids)` is called so the interaction can drop them from the drag.
- `snapshot`: the first one is consumed before `startRoomSync` (see Task 6); a later one means the server resynced this client, and is applied with `applyRoomTable` + `setOrder(order)` + holds and players replaced, then `onChanged({ merged: true, removedGroupIds: [] })`. If `applyRoomTable` fails: `onBroken()`.
- `joined` / `left` update the player list and call `onPlayers`.
- After `stop()` the listener is removed (`setListener(null)`) and `receive` does nothing.

- [ ] **Step 1: Write the failing tests**, one per rule, against a real `GameState` (classic 3×2), a real `createTableEdits` with the renderer from `src/test-helpers/fake-renderer.ts`, and a recording fake connection.
- [ ] **Step 2: Run** `npm test -- src/room-client/room-sync.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `startRoomSync`.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): keep the local table and the room in step`

### Task 6: Opening a room in the app

**Files:**
- Create: `src/room-client/open-room.ts` (the one module `bootstrap.ts` imports dynamically), `src/app/room-entry.ts` (static, tiny: decides whether a hash is an invite and loads the room code)
- Modify: `src/app/bootstrap.ts`, `src/app/share-link-loader.ts` is not touched; `src/app/boot-sequence.ts` gains an optional `tryOpenRoom: () => Promise<boolean>` run before `tryLoadShared`
- Test: `src/room-client/open-room.test.ts`, `src/app/room-entry.test.ts`, `src/app/bootstrap.test.ts`, `src/app/boot-sequence.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3, 4, 5; `GameSession`, `SaveCoordinator`, `TableEdits`, `Renderer`, `showToast`, `showLoadingOverlay`/`hideLoadingOverlay`.
- Produces:

```ts
export interface RoomEntryDeps {
    loadRoomCode: () => Promise<{ openRoom: OpenRoom }>;   // () => import('../room-client/open-room.js')
    roomDeps: OpenRoomDeps;
}
export function createRoomEntry(deps: RoomEntryDeps): { tryOpen(): Promise<boolean>; inRoom(): boolean };

export interface OpenRoomDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'install' | 'uninstall' | 'current'>;
    tableEdits: TableEdits;
    renderer: Pick<Renderer, 'renderState' | 'setGroupOrder' | 'groupOrder'>;
    flushSoloSave(): void;   // saveCoordinator.flush
    fitView(state: GameState): void;
    onRemoteChange(state: GameState, change: { merged: boolean; removedGroupIds: readonly number[] }): void;
    onRoomClosed(): void;
}
export type OpenRoom = (invite: RoomInvite, base: URL, deps: OpenRoomDeps) => Promise<RoomHandle | null>;
export interface RoomHandle { heldByOthers(groupId: number): boolean; close(): void }
```

Behavior:
- `tryOpen()` reads `location.hash`. Not an invite hash: `false`, nothing loaded. An invite hash is removed with `history.replaceState` first. Unparsable: toast "Invalid invite link", `false`. No room server address: toast "This version cannot open rooms", `false`. Otherwise load the room code and call `openRoom`; `true` when a room is showing.
- `openRoom`: loading overlay; open the connection; wait for `definition` then the first `snapshot` (in either failure — the connection ends first, `buildRoomGame` refuses, or `applyRoomTable` refuses — close, toast, resolve `null`). Toasts: `gone` "This room no longer exists", `full` "The room is full", `update` "Update the app to join this room", `closed-today` "Rooms are closed for today", cut differs "This room's puzzle cannot be opened on this device", anything else "Couldn't join the room". Then `flushSoloSave()`, `session.install(state)`, `renderer.setGroupOrder(snapshot.order)`, `fitView(state)`, `startRoomSync`.
- While `inRoom()` is true, `bootstrap.ts` routes every save call (`session` deps `save` and `cancelPendingSave`, the selection listener, `onViewportChanged`, the rotation UI's `save`, the toolbar's `save`, `persistNewPuzzle`) to nothing. Implement as one guard in `bootstrap.ts`: `const saveSolo = (state) => { if (!roomEntry.inRoom()) saveCoordinator.autoSave(state); }`, used at every existing `saveCoordinator.autoSave` call site.
- `onRemoteChange` in `bootstrap.ts`: `renderer.renderState(state)`; when `merged`, repair the selection for `removedGroupIds` the way `applyMergeResult` (`src/app/merge-result.ts`) does (extract that repair into a function both call) and run completion (`checkAndMarkWin`, then the session's `onCompleted`) so each client straightens and zooms by itself. `applyMergeResult` gains an `inRoom: () => boolean` dep and does not call `track` when it is true.
- When the connection ends or sync breaks: `handle.close()`, `session.uninstall()`, toast "Lost the connection to the room", `onRoomClosed()` → `bootstrap.ts` boots the player's own puzzle through the same path `runBootSequence` uses for a saved game or a new one.
- `hashchange` in `bootstrap.ts` tries the room entry before share links.
- Debug Solve does nothing while `inRoom()`.
- Dev hook for testing until plan 3b has UI: `window.__createRoom(): Promise<string>` posts `createRequestOf(session.current(), renderer.groupOrder())` to `POST /rooms` and resolves the invite link. It does not move or change the player's puzzle. It rejects when there is no room server address.

- [ ] **Step 1: Write the failing tests.**
  - `room-entry.test.ts`: no invite hash → `false` and `loadRoomCode` not called; invite hash removed from the address bar before `loadRoomCode` is called; unparsable and no-address toasts; `inRoom()` true only between a successful open and `onRoomClosed`.
  - `open-room.test.ts` with a scripted fake connection (inject `createSocket`): happy path installs the state, sets the order, calls `flushSoloSave` before `install`; each refusal toast; a `commit` from another player moves the group in `session.current()` and calls `onRemoteChange`; connection end calls `uninstall` and `onRoomClosed` once.
  - `bootstrap.test.ts`: the room entry is tried before share links at boot and on `hashchange`; with a room open, a selection change and a viewport change do not call `saveCoordinator.autoSave`.
  - `merge-result.test.ts`: a completing merge with `inRoom` true marks the win and does not call `track`.
  - `boot-sequence.test.ts`: `tryOpenRoom` resolving `true` skips the saved game and the new game.
- [ ] **Step 2: Run** `npm test -- src/room-client src/app/room-entry.test.ts src/app/bootstrap.test.ts src/app/boot-sequence.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Add the solo guard test** `src/room-client/room-client-island.test.ts`: scanning `/src/**/*.ts` as `rooms-island.test.ts` does, no non-test file outside `src/room-client/` has a static `from '…/room-client/…'` import; the only `import('…/room-client/…')` is in `src/app/bootstrap.ts`; no file in `src/room-client/` imports `rooms/server/` or `rooms/testing/`. Run it — Expected: PASS (it fails if Step 3 took a shortcut).
- [ ] **Step 6: Commit** `feat(rooms): open a room from an invite link`

### Task 7: Pieces other players hold

**Files:**
- Modify: `src/renderer/types.ts`, `src/renderer/webgl/webgl-renderer.ts` and what it draws with (follow how `setGroupSelected` reaches the draw list and shaders), `src/test-helpers/fake-renderer.ts`, `src/interaction/setup-interaction.ts`, `src/room-client/open-room.ts`, `src/app/bootstrap.ts`
- Create: `src/room-client/player-colors.ts`
- Test: next to each modified file

**Interfaces:**
- Produces:
  - `Renderer.setGroupHeld(groupId: number, color: string | null): void` — draws a thick outline in `color` around the group whatever the piece-edge setting is; `null` removes it. Thickness: 2.5× the app's "Sharp line" outline width, constant on screen if that setting's outline is.
  - `PLAYER_COLORS: readonly string[]` — eight CSS colors, index = the server's color number. Provisional values; the final palette is checked against photos and shown to Adrian in plan 3c.
  - `setupInteraction` option `canGrab?: (groupId: number) => boolean` (default: always). A pointer-down on a group for which it is `false` starts no drag and no selection toggle; a multi-select drag leaves such groups behind.
  - `setupInteraction` gains a way for `onRefused(ids)` to drop groups from a drag in progress; if none are left the drag is canceled without emitting a commit for them. Read how drag cancel works today (second finger) and reuse it.

- [ ] **Step 1: Write the failing tests**: renderer unit test in the style of the existing `setGroupSelected` tests (held state reaches the render plan; cleared by `null`; cleared when the group is removed); `setup-interaction.test.ts`: pointer-down on a non-grabbable group emits no `hold`; a multi-select drag holds only the grabbable groups; dropping a refused group mid-drag stops it following the pointer and the final commit does not list it; `open-room.test.ts`: `onHolds` calls `setGroupHeld` with `PLAYER_COLORS[color]` and clears groups no longer held.
- [ ] **Step 2: Run** the touched test files — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS. Then `npm test -- src/renderer src/puzzle/topology/dcel-broad-phase-equivalence.test.ts src/puzzle/topology/traced-geometry-digest.test.ts` — Expected: PASS, digests unchanged.
- [ ] **Step 5: Look at it.** Run the app locally against a local room server (Task 9's harness script), two browser windows, hold a piece in one, screenshot the other with each of the three piece-edge settings. Keep the screenshots for the PR.
- [ ] **Step 6: Commit** `feat(rooms): show and respect pieces another player holds`

### Task 8: Remote moves glide

**Files:**
- Create: `src/room-client/glide.ts`
- Modify: `src/room-client/open-room.ts`
- Test: `src/room-client/glide.test.ts`

**Interfaces:**
- Produces: `createGlide(deps: { now(): number; requestFrame(cb: () => void): void; apply(id: number, x: number, y: number, rotation: number): void; render(): void }): { to(target: WireTransform): void; snap(id: number): void; stop(): void }` — moves a group from where it is shown to its newest target over 100 ms, linearly, rotation along the shorter arc; a new target restarts from the currently shown transform; frames are requested only while something is moving.

  Remote `move` messages go through the glide instead of straight to `applyRemote`. A remote `commit` first `snap`s its groups to their final transforms, so merges always act on exact positions. The local player's own groups never glide.

- [ ] **Step 1: Write the failing tests** with a fake clock and frame queue: halfway after 50 ms; target replaced mid-way starts from the shown transform; rotation 350° → 10° passes through 0°, not 180°; no frame requested when idle; `snap` applies the target at once; `stop` requests no further frames.
- [ ] **Step 2: Run** `npm test -- src/room-client/glide.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement and wire it.**
- [ ] **Step 4: Run** `npm test -- src/room-client` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): glide pieces other players move`

### Task 9: Two clients against a real room server, and the preview

**Files:**
- Create: `src/room-client/two-clients.test.ts`
- Modify: `.github/workflows/deploy-preview.yml` (pass `VITE_ROOMS_URL: ${{ vars.VITE_ROOMS_URL }}` to the build; `deploy.yml` is NOT changed), `.github/workflows/ci.yml` only if the new test needs what `rooms-worker.test.ts` already gets there
- Create: `scripts/rooms-dev.mjs` only if `wrangler dev -c wrangler.rooms.jsonc` cannot be run directly for Task 7's manual check; prefer an npm script `"rooms:dev": "wrangler dev -c wrangler.rooms.jsonc --var ROOM_JURISDICTION:none"`

- [ ] **Step 1: Write the test.** Start the Worker with `createTestHarness` exactly as `src/rooms/server/rooms-worker.test.ts` does. Create a room from a generated classic 4×3 game with `createRequestOf`. Run two headless clients, each a real `GameState` + `createTableEdits` (stub renderer) + `openRoomConnection` (Node's `WebSocket`, with the `Origin` header the test client in `src/rooms/testing/room-test-client.ts` sends) + `startRoomSync`. Assert, with `vi.waitFor`:
  - A holds group 1 → B's `heldByOthers(1)` is true; B's grab of group 1 is refused (`onRefused([1])`) and B's group 1 is unmoved.
  - A moves and commits group 1 next to its mate with a merge → B's state has the merged group, same membership and transform as A's.
  - A leaves while holding → B's hold on that group clears.
  - After every step `tableToWire`-equivalent views of A's and B's groups are equal (ids, membership, transforms).
- [ ] **Step 2: Run** `npm test -- src/room-client/two-clients.test.ts` — Expected: PASS (this is an integration test of finished parts; if it fails, the failing part gets a unit test first, then the fix).
- [ ] **Step 3: Workflow.** Add the variable to `deploy-preview.yml` with a comment only if the reason cannot be read from the file. The repository variable `VITE_ROOMS_URL` is set by Adrian (or with his go-ahead) to `https://puzzle-rooms.stealmycode.workers.dev`; without it the preview behaves like production.
- [ ] **Step 4: Full gate.** `npm run lint`, `npm exec --no-install tsc -- --noEmit -p tsconfig.json`, `npm run build`, `npm test` — Expected: all exit 0. Check for orphaned `vitest` and `workerd`.
- [ ] **Step 5: Bundle check.** In `dist/`, the entry chunk contains no string from `src/room-client/` (search for `"This room no longer exists"`); a separate chunk does.
- [ ] **Step 6: Commit** `test(rooms): run two clients against the room server` and `ci: give the preview build the room server address`

## After the tasks

- PR description must say: production is unchanged (no address in `deploy.yml`); on the preview, an invite link opens a room; how to make one (`await __createRoom()` in the console, or the link Claude provides); that the preview shares storage with the real app but this slice writes nothing to it from a room; and that a reload returns to the player's own puzzle because the room is not remembered yet.
- Device check before asking Adrian to play: Pixel 7a and iPad 6th gen join one room created from the Mac, each moves and merges, held outline visible on the other. Record frame rate on the iPad while the other device drags.
