# Multiplayer rooms 3b: create, invite, switch, leave — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a people button in the toolbar a player can move their puzzle
into a room, show the invite link, switch between the room and their own
puzzle, and leave the room. The device remembers its room across reloads.
Preview only; production shows none of it.

**Architecture:** The main chunk gains three small things: a room record
(`src/app/room-record.ts`, one localStorage entry), an own-slot holder
(`src/app/own-slot.ts`) that keeps the player's own game in memory while a
room is on screen, and the people button with its menu and dialogs
(`src/ui/`). `src/app/room-entry.ts` grows from "open an invite" into the
owner of a room's life on this device: join, resume, create, step out, leave,
forget. The lazily loaded `src/room-client/` changes little: `createRoom`
returns an invite or a typed failure, and `openRoom` reports the player count
and a room that no longer exists. A creator enters their new room through the
same `openRoom` path as everyone else, and only then is the solo save cleared.

**Tech Stack:** TypeScript, Vite, Vitest 5 (jsdom), wrangler's
`createTestHarness` for the local room server.

**Spec:** `docs/superpowers/specs/2026-12-30-multiplayer-rooms-client-design.md`
(slice 2 of its four), on top of
`docs/superpowers/specs/2026-12-25-multiplayer-rooms-design.md`.

This is plan 3b. Plan 3a (join and play) is merged (PR #891, #892). Plans 3c
(notices and endings) and 3d (analytics, help, production switch) follow.

## Global Constraints

- No comments in `src/`, `scripts/`, `index.html`. American English in code.
- Nothing under `src/rooms/` changes outside `src/rooms/testing/`, so
  `deploy-rooms.yml` does not run. Never deploy the Worker from a working
  machine.
- The room key may be in exactly these places: the room record in
  localStorage (needed to reconnect and to show the invite again), the socket
  URL, the invite dialog's link field, and what the player shares or copies
  from it. It never reaches a log line, an error message, a toast, an
  analytics event, `diagnostics`, or the address bar.
- No analytics event is added or changed in this slice. Nothing room-related
  is passed to `track`.
- In a room nothing writes the solo save keys. Two deliberate exceptions, both
  after the room is no longer what is being saved over: creating a room clears
  them once the record is written, and "keep a copy" writes them once the room
  is closed.
- Order when creating: room exists on the server → joined and on screen →
  record written → solo save cleared. A failure at any step leaves the
  player's puzzle installed and saved as it was.
- The record's key is `puzzle-room` and does not move
  (`NOT_MOVED_KEYS`). A build with `VITE_ROOMS_URL` unset never reads or
  writes it, shows no people button, and answers an invite link with the toast
  "This version cannot open rooms" without loading the room chunk.
- A solo player pays nothing: `src/room-client/` is still reached only through
  the one `import()` in `src/app/bootstrap.ts`, and only when an invite link
  is opened, a remembered room is resumed, or "Create room" is tapped.
  Showing the people button, its menu and its dialogs loads nothing.
- Two tabs: a tab changes or removes the room record only while the record
  names the room that tab is in. Writing the record after a successful join or
  create replaces whatever was there.
- Forgetting a room is one function in `room-entry.ts`; every path that
  forgets goes through it.
- Hostile input (a record no build wrote, a crafted invite) only has to fail
  safely: treat as no room, leave the player on their own puzzle.
- New wiring goes in `src/app/bootstrap.ts` with a test in
  `bootstrap.test.ts`; `main.ts` is not touched.
- Never `vitest -u`. Run npm as `/Users/bot/homebrew/bin/fnm exec npm …` from
  the worktree root. After an interrupted run check for orphaned `vitest` and
  `workerd` processes.
- Wording given in quotes in this plan is either the approved mock-up's or
  marked as this plan's call; keep it exactly. Other wording and all styling
  follow the app's existing dialogs and toolbar.
- Not in this slice, and not to be half-built: reconnecting; the room-full,
  room-gone and out-of-reach dialogs; the "already in a room" question;
  forgetting the room at the finish; the gather confirmation; storing the
  puzzle definition and last snapshot in the record; analytics; help text;
  the production address. Until plan 3c: a failed join or resume shows the
  existing toast and the player's own puzzle; a `gone` answer also forgets the
  room; an invite to another room replaces the remembered one without asking
  once it is joined; "Solve together…" is not offered while a room is
  remembered.

## Review Focus

1. The server creates the room but the creator's own join fails or is canceled
   (connection drops, the cut differs for a save from before PR #882, Cancel
   on the loading overlay): the player's puzzle is still on screen and saved,
   no record is written, nothing is cleared. (Task 4)
2. Going back to an own puzzle whose save could not be written (too large, or
   another tab owns the save slot): the player gets the game they left, with
   its view and selection, not an older or a new one. (Tasks 3 and 4)
3. "Keep a copy": the room's game, merged groups included, loads again after
   a reload as the player's own puzzle, shows no held outline, and later moves
   are saved. (Task 4)
4. A tab left behind in room X after another tab joined room Y: stepping out
   or leaving in the X tab neither removes nor rewrites Y's record. (Tasks 1
   and 4)
5. A record no build wrote (not JSON, another version, a key that is not 32
   hex digits, an unknown `showing`): read as no room; boot goes to the own
   puzzle and the button is plain. (Task 1)

---

### Task 1: Room address, invite link and room record in the main chunk; clearing the solo save

**Files:**
- Move: `src/room-client/rooms-config.ts` and its test → `src/app/rooms-config.ts`, `src/app/rooms-config.test.ts` (behavior unchanged; importers updated)
- Modify: `src/app/invite-hash.ts` (gains `inviteLink`, moved from `src/room-client/invite.ts` with its tests), `src/room-client/invite.ts`
- Create: `src/app/room-record.ts`, `src/app/room-record.test.ts`
- Modify: `src/persistence/storage.ts`, `src/persistence/index.ts`, `src/persistence/storage.test.ts`
- Modify: `src/move/move-keys.ts` (`'puzzle-room'` in `NOT_MOVED_KEYS`)

**Interfaces:**
- Consumes: `ROOM_ID_PATTERN`, `ROOM_KEY_PATTERN`, `RoomInvite` from `src/rooms/protocol.ts`.
- Produces:

```ts
// src/app/rooms-config.ts
export function roomsBaseUrl(raw?: string): URL | null;

// src/app/invite-hash.ts
export function inviteLink(invite: RoomInvite, base: { origin: string; pathname: string }): string;

// src/app/room-record.ts
export const ROOM_RECORD_KEY = 'puzzle-room';
export type Showing = 'room' | 'own';
export interface RoomRecord { invite: RoomInvite; showing: Showing }
export function readRoomRecord(): RoomRecord | null;
export function rememberRoom(invite: RoomInvite): boolean;
export function markShowing(showing: Showing, room: string | null): void;
export function forgetRoom(room: string): void;

// src/persistence
export function hasSavedGame(): boolean;
export function clearSavedGame(): void;
```

Behavior:
- Stored form: `{"v":1,"invite":{"room":"<16 hex>","key":"<32 hex>"},"showing":"room"}`. The room's identity sits in `invite`, apart from anything a later slice stores about the puzzle. Unknown extra fields are ignored on read.
- `readRoomRecord()` is `null` for: no entry, text that is not JSON, `v` other than `1`, a room or key the two patterns refuse, a `showing` that is neither value, or `localStorage` throwing. It never deletes.
- `rememberRoom(invite)` replaces any record with `showing: 'room'`; `false` when storage refuses the write.
- `markShowing(showing, room)` does nothing without a readable record, or when `room` is a string and the record names another room. `room === null` means the tab is in no room and writes unconditionally.
- `forgetRoom(room)` removes the entry only if it names `room`.
- `hasSavedGame()` is true when `STORAGE_KEY` holds anything. `clearSavedGame()` removes `STORAGE_KEY` and `PROGRESS_KEY`, clears the geometry token the way `recordGeometrySeed(undefined)` does, and drops the module's cached geometry; afterwards `loadSavedGame()` is `{ status: 'empty' }`.

- [ ] **Step 1: Write the failing tests.**
  - `room-record.test.ts`: the stored text after `rememberRoom` equals the form above exactly; a round trip; each refusal of Review Focus 5 reads as `null` and leaves the entry in place; `markShowing('own', 'aaaa…')` on a record naming another room changes nothing, with the record's own room or `null` it changes `showing`; `forgetRoom` of another room changes nothing; `rememberRoom` returns `false` when `setItem` throws.
  - `storage.test.ts`: after `saveNewPuzzle` then `clearSavedGame`, `hasSavedGame()` is false, `loadSavedGame()` is empty, `GEOMETRY_SEED_KEY` is gone; a `saveNewPuzzle` of a different puzzle afterwards loads back `ok` (the old token does not make its progress save `skipped`).
  - `invite-hash.test.ts`: `inviteLink({room, key}, { origin: 'https://app.example', pathname: '/dev/' })` is `https://app.example/dev/#r=<room>.<key>`.
- [ ] **Step 2: Run** `npm test -- src/app/room-record.test.ts src/app/invite-hash.test.ts src/app/rooms-config.test.ts src/persistence src/move src/room-client` — Expected: the new tests FAIL (missing exports); `move-keys.test.ts` passes before and after.
- [ ] **Step 3: Implement**, including the two moves.
- [ ] **Step 4: Run** the same command — Expected: PASS, `room-client-island.test.ts` included.
- [ ] **Step 5: Commit** `feat(rooms): remember a room on the device`

### Task 2: `createRoom` answers with an invite or a reason, checked against the real server

**Files:**
- Modify: `src/room-client/create-room.ts`, `src/room-client/create-room.test.ts`, `src/room-client/two-clients.test.ts`, `src/app/room-report.ts` (+ test)
- Modify: `src/app/room-entry.ts` (`RoomCode`, and the address becomes a dependency), `src/app/room-entry.test.ts`, `src/app/dev-hooks.ts`, `src/app/dev-hooks.test.ts`, `src/app/bootstrap.ts`, `src/app/bootstrap.test.ts` (the `__createRoom` hook and its test go; the button replaces it in Task 6)

**Interfaces:**
- Consumes: Task 1's `roomsBaseUrl` location.
- Produces:

```ts
export type CreateFailure = 'unreachable' | 'closed-today' | 'too-many' | 'update' | 'refused';
export type CreateResult = { invite: RoomInvite } | { failed: CreateFailure };
export function createRoom(state: GameState, order: readonly number[], base: URL): Promise<CreateResult>;

export interface RoomCode {
    openRoom: OpenRoom;
    parseInvite(hash: string): RoomInvite | null;
    createRoom(state: GameState, order: readonly number[], base: URL): Promise<CreateResult>;
}

// RoomEntryDeps gains
base: URL | null;   // bootstrap passes roomsBaseUrl()
```

Behavior:
- `createRoom` never rejects and never touches `window`. `fetch` rejecting → `unreachable`; status 503 → `closed-today`; 429 → `too-many`; 426 → `update`; any other status, or a 201 whose body is not an invite → `refused`.
- Each failure writes one line through `reportRoom('failed', 'create', …)` with the status, or the fetch error for `unreachable`. `reportRoom`'s step union gains `'create'`.
- `room-entry.ts` uses `deps.base` where it called `code.roomsBaseUrl()`. With `base === null`, `tryOpen` toasts "This version cannot open rooms" and returns `false` before `loadRoomCode` is called.

- [ ] **Step 1: Write the failing tests.**
  - `room-entry.test.ts`: with `base: null` an invite produces the toast and `loadRoomCode` is not called.
  - `create-room.test.ts`: the existing request-shape test now expects `{ invite: { room: ROOM, key: KEY } }`; one case per row of the mapping above; the no-address and no-puzzle cases are deleted with the parameters that allowed them.
  - `two-clients.test.ts`: `beforeEach` creates its room with the client's `createRoom`, through a `fetch` stub that forwards to the real `fetch` adding only the `Origin` header a browser would send (`ORIGIN`), and expects `{ invite }` matching both patterns; a new case posts a table the server refuses (an `order` that omits a group) and expects `{ failed: 'refused' }`.
- [ ] **Step 2: Run** `npm test -- src/room-client src/app/room-report.test.ts src/app/dev-hooks.test.ts src/app/bootstrap.test.ts src/app/room-entry.test.ts` — Expected: the new and changed cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): report why a room could not be created`

### Task 3: The own slot

The answer to the finding deferred from PR #891 ("unsaved solo puzzle lost
after a room visit"): while a room is on screen, the player's own game stays
in memory and is what "my puzzle" returns to. Storage is the source only
after a reload.

**Files:**
- Create: `src/app/own-slot.ts`, `src/app/own-slot.test.ts`
- Modify: `src/app/boot-sequence.ts`, `src/app/boot-sequence.test.ts`

**Interfaces:**
- Consumes: Task 1's `hasSavedGame`, `clearSavedGame`; `loadSavedGame`, `LoadOutcome`; `clearGameContext` from `src/analytics/game-context.ts`.
- Produces:

```ts
export interface OwnSlot {
    park(): void;
    load(): LoadOutcome;
    isEmpty(): boolean;
    shown(): void;
    moved(): void;
}
export function createOwnSlot(deps: {
    session: Pick<GameSession, 'current' | 'hasPlayableGame'>;
    inRoom(): boolean;
    selectedGroupIds(): Iterable<number>;
    viewport(): SerializedViewport;
    flushSave(): void;
}): OwnSlot;

// boot-sequence.ts, both optional
loadSaved?: () => LoadOutcome;            // default loadSavedGame
tryResumeRoom?: () => Promise<boolean>;
```

Behavior:
- `park()`: nothing when `inRoom()` or there is no playable game. Otherwise `flushSave()`, then keep `{ state, selection (a copy), viewport }`. It never clears an earlier parked game.
- `load()`: the parked game as `{ status: 'ok', state, selection, viewport }` when there is one, else `loadSavedGame()`.
- `isEmpty()`: no parked game and `!hasSavedGame()`.
- `shown()`: forget the parked game (an own puzzle is on screen again).
- `moved()`: forget the parked game, `clearSavedGame()`, `clearGameContext()`.
- Boot order becomes: `tryOpenRoom` → `tryLoadShared` → `tryResumeRoom` → `loadSaved()` → new game from preferences. A throw from `tryResumeRoom` is reported like `tryOpenRoom`'s (`reportRoom('failed', 'boot', error)`) and counts as `false`.

- [ ] **Step 1: Write the failing tests.**
  - `own-slot.test.ts`: `park` flushes before it reads the state; `load()` returns the parked state object itself with the selection and viewport captured at `park`, even when storage holds a different puzzle or nothing (Review Focus 2); a second `park` with no playable game keeps the first; `park` while `inRoom()` keeps nothing; `shown()` makes `load()` read storage; `moved()` empties storage and the game context and `isEmpty()` turns true; `isEmpty()` is false with only a saved game.
  - `boot-sequence.test.ts`: a share link that loads skips `tryResumeRoom`; `tryResumeRoom` resolving `true` skips the saved game and the new game; resolving `false` or throwing goes on to `loadSaved`; an `ok` outcome from a supplied `loadSaved` is installed with its viewport and selection.
- [ ] **Step 2: Run** `npm test -- src/app/own-slot.test.ts src/app/boot-sequence.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): keep the player's own puzzle in memory during a room visit`

### Task 4: Room entry owns the room's life on the device

**Files:**
- Modify: `src/app/room-entry.ts`, `src/app/room-entry.test.ts`
- Modify: `src/room-client/open-room.ts`, `src/room-client/open-room.test.ts`, `src/room-client/room-game.test.ts`
- Modify: `src/app/bootstrap.ts`, `src/app/bootstrap.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:

```ts
// OpenRoomDeps: flushSoloSave is renamed, two members are new
parkOwnPuzzle(): void;
onPlayers(count: number): void;
onGone(): void;

export type RoomStatus =
    | { kind: 'none' }
    | { kind: 'remembered' }
    | { kind: 'in-room'; players: number };

export interface RoomEntryDeps {
    base: URL | null;                       // from Task 2
    loadRoomCode: () => Promise<RoomCode>;
    roomDeps: Omit<OpenRoomDeps, 'onRoomClosed' | 'onPlayers' | 'onGone'>;
    cancelSoloStarts(): void;
    ensureOwnPuzzle(): void;
    ownTable(): { state: GameState; order: readonly number[] } | null;
    ownPuzzleMoved(): void;
    keepRoomPuzzle(): void;
}

export interface RoomEntry {
    tryOpen(inviteHash: string): Promise<boolean>;
    resume(): Promise<boolean>;
    resumeAtBoot(): Promise<boolean>;
    create(): Promise<RoomInvite | null>;
    showOwn(): boolean;
    leaveRoom(options: { keepCopy: boolean }): void;
    invite(): RoomInvite | null;
    status(): RoomStatus;
    onChange(listener: () => void): void;
    inRoom(): boolean;
    heldByOthers(groupId: number): boolean;
}
```

Behavior, `open-room.ts`:
- `onPlayers(count)` is called once as the room comes on screen, with the snapshot's count, and on every later change. The count is everyone connected, this player included (two joined clients → 2; check against `snapshot.players` in `two-clients.test.ts`).
- `onGone()` is called when the server answers that the room does not exist (`RoomEnd` `'gone'`), before the toast.
- `close()` also removes every held outline it set (`renderer.setGroupHeld(id, null)`).

Behavior, `room-entry.ts`:
- A visit remembers its invite and its player count. `inRoom()` and `heldByOthers` are as today.
- `base === null`: `tryOpen` is as Task 2 left it; `resume`, `resumeAtBoot` and `create` return `false`/`null` without reading the record.
- Joining (`tryOpen`, `resume`): as `tryOpen` today. When the room is on screen, `rememberRoom(invite)`. When the join fails, the record is untouched, except that `onGone` forgets that room.
- `resume()` opens the record's invite; `false` when there is no record or the room code cannot be loaded (toast "Couldn't join the room", `reportRoom('closed', 'code', error)`). `resumeAtBoot()` is `resume()` when the record's `showing` is `'room'`, else `false`.
- `create()`: `null` when `ownTable()` is `null`. Otherwise show the loading overlay, load the room code, `createRoom(state, order, base)`. On `{ failed }`: hide the overlay, toast, return `null`. On `{ invite }`: join through the same path as `tryOpen`, with `fitView` replaced by a no-op so the creator keeps their view. Only when that room is on screen and `rememberRoom` returned `true`: `ownPuzzleMoved()`, return the invite. Otherwise return `null`; the failed join has already shown its own toast and the player's puzzle is still installed or is brought back by `ensureOwnPuzzle`.
- Create toasts (this plan's call): `unreachable` "Couldn't reach the room server"; `closed-today` "No more rooms can be created today"; `too-many` "Too many rooms were created from here. Try again in a few minutes."; `update` "Update the app to create a room"; `refused` "This puzzle can't be shared"; room code not loadable "Couldn't create the room".
- `showOwn()` replaces `leave()`: ends the visit as `leave()` does, then `markShowing('own', <the ended visit's room, or null when there was none>)`. Same return value as `leave()`.
- `leaveRoom({ keepCopy })`: forget the visit's room, or the record's room when there is no visit. No visit: nothing else. With a visit and `keepCopy`: close the room without uninstalling the session, then `keepRoomPuzzle()`. With a visit and no `keepCopy`: end the visit, then `ensureOwnPuzzle()`.
- `forget(room)` is the only caller of `forgetRoom`.
- `invite()`: the visit's invite, else the record's, else `null`.
- `status()`: `in-room` with the visit's count while a room is on screen, else `remembered` when `readRoomRecord()` is not `null`, else `none`. Read fresh on every call.
- `onChange` listeners run after: a room comes on screen, the count changes, a visit ends for any reason, the record is written, changed or forgotten by this tab.

Behavior, `bootstrap.ts`:
- `const ownSlot = createOwnSlot(…)` with `flushSave: () => saveCoordinator.flush()`; `roomDeps.parkOwnPuzzle: () => ownSlot.park()`; the installed callback calls `ownSlot.shown()` when `!roomEntry.inRoom()`.
- `createRoomEntry` gets `ownTable` (the installed game and `renderer.groupOrder()`, or `null` when in a room, when there is no playable game or when it is completed), `ownPuzzleMoved: () => ownSlot.moved()`, and `keepRoomPuzzle`, which passes `session.current()` to the existing `startNewGameDeps.persistNewPuzzle`.
- Every `boot(…)` passes `loadSaved: () => ownSlot.load()`; the first boot also passes `tryResumeRoom: () => roomEntry.resumeAtBoot()`.
- `startOutsideRoom` calls `roomEntry.showOwn()` where it called `leave()`.

- [ ] **Step 1: Write the failing tests.**
  - `open-room.test.ts`: `onPlayers` with the snapshot's count at entry and after `joined` and `left`; `onGone` on a 4404 close and on no other refusal; after `close()` every outlined group was reset to `null`; `parkOwnPuzzle` runs before `install`.
  - `room-game.test.ts`: a game from `buildRoomGame` with a snapshot holding a merged group, saved with `saveNewPuzzle` and read with `loadSavedGame`, comes back `ok` with the same groups, members and transforms (Review Focus 3).
  - `room-entry.test.ts`, using real `localStorage`:
    - join by link writes the record only once the room is on screen; a refused join writes nothing; `onGone` removes the record of that room and only that room.
    - `resumeAtBoot`: no record, `showing: 'own'`, or `base: null` → `false` and `loadRoomCode` not called; `showing: 'room'` → `openRoom` called with the record's invite.
    - `create`: success calls, in order, `createRoom`, `openRoom`, record written, `ownPuzzleMoved`, and resolves the invite; `fitView` is not called. Each `CreateFailure` shows its toast, hides the overlay, writes no record, and does not call `openRoom` or `ownPuzzleMoved`. `openRoom` resolving `null`, and `openRoom` installing and then reporting the room closed before it resolves, both leave no record and no `ownPuzzleMoved` (Review Focus 1). `rememberRoom` failing → no `ownPuzzleMoved`.
    - `showOwn` in a room marks the record `own`; in a room the record no longer names, it leaves the record as it is; with no visit it marks `own` (Review Focus 4).
    - `leaveRoom`: from a visit without a copy → record gone, session uninstalled, `ensureOwnPuzzle` called; with a copy → record gone, session not uninstalled, the visit's signal aborted, `keepRoomPuzzle` called, `inRoom()` false before `keepRoomPuzzle` runs; without a visit → record gone, nothing else; from a visit whose room the record no longer names → record untouched.
    - `status()` and `onChange` through join, count change, `showOwn`, `resume`, `leaveRoom`.
  - `bootstrap.test.ts`:
    - after a room visit that began with an unsaved own game (make `saveProgress` report `skipped`), ending the visit reinstalls that same state object with its viewport and selection (Review Focus 2).
    - a saved own game without a stored viewport, reached from a room after a reload, is shown with the default view, not the room's (the test deferred from PR #891 for `resetViewport()` in `ensureOwnPuzzle`).
    - `ownPuzzleMoved` removes the solo save keys and the game context; a visit that then ends starts a new puzzle from preferences.
    - `keepRoomPuzzle` after a visit writes the room's game to the solo keys, and a later move saves again.
    - `ownTable()` is `null` in a room and for a completed puzzle.
    - the first boot passes `tryResumeRoom`; `ensureOwnPuzzle`'s boot does not.
- [ ] **Step 2: Run** `npm test -- src/app/room-entry.test.ts src/room-client/open-room.test.ts src/room-client/room-game.test.ts src/app/bootstrap.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -- src/app src/room-client` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(rooms): create, resume and leave a room`

### Task 5: People button, menu and dialogs

Pure UI, no room logic. Mock-ups: `/Users/bot/src/puzzlewise/.superpowers/brainstorm/6237-1798579223/content/` (`room-control.html` option A, `room-control-own-puzzle.html` option A, `start-room-flow.html`).

**Files:**
- Create: `src/ui/people-button.ts`, `src/ui/room-dialogs.ts`, `src/ui/share-control.ts`, with tests
- Modify: `src/ui/share-section.ts` (uses `share-control.ts`; its tests pass unchanged), `src/ui/tool-icons.ts` (`createPeopleIcon`), `src/ui/index.ts`, `src/style.css`

**Interfaces:**
- Consumes: `createModalShell`, `sharePuzzle`, `isWebShareAvailable`, `showToast`; the panel mechanics of `src/ui/swatch-picker.ts`.
- Produces:

```ts
// people-button.ts
export interface PeopleMenuItem { label: string; disabled?: boolean; onSelect(): void }
export interface PeopleView {
    label: string;
    badge: 'none' | 'dot' | number;
    heading: string | null;
    items: readonly PeopleMenuItem[];
}
export function createPeopleButton(options: { container: HTMLElement; view(): PeopleView }): { refresh(): void };

// share-control.ts
export function createShareControl(options: {
    url(): string;
    title: string;
    text: string;
    onShare?(): void;
    onError(error: Error): void;
}): { button: HTMLButtonElement; preview: HTMLInputElement; refresh(): void };

// room-dialogs.ts
export function showCreateRoomDialog(options: { container: HTMLElement; onCreate(): void }): void;
export function showInviteDialog(options: { container: HTMLElement; link: string; created: boolean }): void;
export function showLeaveRoomDialog(options: { container: HTMLElement; offerCopy: boolean; onLeave(keepCopy: boolean): void }): void;
```

Behavior:
- Button: class `people-button`, `title` and `aria-label` from `view().label`; a badge element showing the number, a dot, or nothing. `refresh()` redraws the button from `view()`.
- Menu: opens on a tap, built from `view()` at that moment; `role="menu"` with `role="menuitem"` buttons under an optional heading; closes on a second tap, a pointer press outside, Escape, and after an item's `onSelect`. A disabled item is not selectable.
- `createShareControl` is the button ("Share…" when Web Share is available, else "Copy link") and the read-only link field that `share-section.ts` builds today, with its clipboard toast. `share-section.ts` keeps its test ids and both analytics calls by passing `onShare` and `onError`.
- Create dialog (approved wording): title "Solve this puzzle together?"; "This puzzle, with your progress so far, moves into a shared room. Everyone with the invite link can join and move the pieces."; "You can start another puzzle of your own at any time."; buttons "Cancel", "Create room". "Create room" closes the dialog, then calls `onCreate`.
- Invite dialog (approved wording): title "Room created" when `created`, else "Invite"; "Send this link to the people you want to solve with."; the share control with `title: 'Puzzlewise'`, `text: 'Solve this puzzle with me!'`; button "Done". A share error shows the toast "Couldn't share the link" with nothing from the error in it, and tracks nothing.
- Leave dialog (this plan's wording): title "Leave the shared puzzle?"; "This device forgets the room. To come back you need the invite link. The others can carry on."; with `offerCopy` also "You have no puzzle of your own. You can keep a copy of this one."; buttons "Cancel", "Leave room", and with `offerCopy` "Keep a copy and leave". The two leaving buttons close the dialog and call `onLeave(false)` / `onLeave(true)`.
- CSS: `.people-button` joins every selector list that names `.settings-button`; the badge sits at the button's top right corner; the menu is styled after `.bg-color-panel`. Colors from `palette.css` variables only.

- [ ] **Step 1: Write the failing tests.**
  - `people-button.test.ts`: badge for `'none'`, `'dot'` and `3`; the menu lists heading and items; selecting an item calls it and closes the menu; a disabled item does nothing; Escape and an outside press close it; `refresh()` after the view changed updates label and badge.
  - `share-control.test.ts`: button text by Web Share availability; the field holds `url()`; a click shares `url()`; `onError` receives a share failure.
  - `room-dialogs.test.ts`: each dialog's title, paragraphs and buttons as quoted; Cancel calls nothing; "Create room" calls `onCreate` once after the dialog is gone; the invite dialog's field holds the link, and a failing share produces the fixed toast and no `track` call; the leave dialog shows the third button only with `offerCopy`.
- [ ] **Step 2: Run** `npm test -- src/ui` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -- src/ui src/comment-ban.test.ts` — Expected: PASS, `share-section`'s existing tests untouched.
- [ ] **Step 5: Commit** `feat(rooms): add the people button, its menu and dialogs`

### Task 6: The button in the app

**Files:**
- Create: `src/app/install-people-button.ts`, `src/app/install-people-button.test.ts`
- Modify: `src/app/install-toolbar.ts` (+ test), `src/ui/new-game-button.ts` (+ test), `src/app/bootstrap.ts`, `src/app/bootstrap.test.ts`

**Interfaces:**
- Consumes: Task 4's `RoomEntry`, Task 5's UI, Task 3's `OwnSlot`, Task 1's `inviteLink` and `roomsBaseUrl`.
- Produces:

```ts
export function installPeopleButton(deps: {
    container: HTMLElement;
    toolbar: HTMLElement;
    roomEntry: Pick<RoomEntry, 'status' | 'onChange' | 'create' | 'resume' | 'leaveRoom' | 'invite'>;
    canCreate(): boolean;
    ownSlotEmpty(): boolean;
    goToOwnPuzzle(): void;
}): void;

// InstallToolbarDeps
installPeopleButton?: (toolbar: HTMLElement) => void;
newGameBlocked?: () => string | null;

// NewGameButtonOptions
blocked?: () => string | null;
```

Behavior:

| `status()` | label | badge | heading | items |
|---|---|---|---|---|
| `none` | "Solve together" | none | — | "Solve together…", disabled unless `canCreate()` |
| `remembered` | "Shared puzzle" | dot | "You have a shared puzzle" | "Back to the shared puzzle", "Invite…", "Leave room" |
| `in-room`, n | "Shared puzzle, n here" | n | "Solving together · n here" | "Invite…", "Go to my puzzle", "Leave room" |

- "Solve together…" → create dialog → `roomEntry.create()`; on an invite, the invite dialog with `created: true` and `inviteLink(invite, window.location)`.
- "Invite…" → the invite dialog for `roomEntry.invite()`.
- "Back to the shared puzzle" → `roomEntry.resume()`.
- "Go to my puzzle" → `goToOwnPuzzle()`.
- "Leave room" → leave dialog with `offerCopy` true only in a room with `ownSlotEmpty()`; `onLeave` → `roomEntry.leaveRoom({ keepCopy })`.
- The button refreshes on `roomEntry.onChange`.
- `installToolbar` calls `installPeopleButton(toolbar)` before it creates the New Game button, so the people button is the column's first child. `bootstrap.ts` passes it only when `roomsBaseUrl()` is not `null`.
- `bootstrap.ts`: `goToOwnPuzzle()` opens the new-game dialog when `ownSlot.isEmpty()` (the room stays on screen until a puzzle is chosen; Cancel changes nothing); otherwise `roomEntry.showOwn()` then `ensureOwnPuzzle()`. `canCreate` is `ownTable() !== null`.
- No new game from inside a room (Adrian, 2027-01-01; this replaces the parent design's "'New puzzle' in a room acts on the player's own slot"): a puzzle that is not on screen is never replaced from the toolbar. While `blocked()` returns a message, a tap on the New Game button shows it as a toast and does nothing else: no confirmation, no dialog. `bootstrap.ts` passes `newGameBlocked: () => roomEntry.inRoom() ? 'Go to your own puzzle first to start a new one' : null` (this plan's wording). The only way to the new-game dialog from a room is "Go to my puzzle" with an empty own slot, where nothing is replaced.
- A share link opened in a room keeps today's behavior (confirmed by Adrian, 2027-01-01): the existing question "Load shared puzzle? Your current progress will be lost." when an own puzzle is saved; on yes the shared puzzle replaces the own one and the player is moved from the room to it, with the room still remembered; on no the room stays on screen. No code change is expected; the test below pins it.
- `bootstrap.ts` keeps the class `in-room` on the app container in step with `roomEntry.inRoom()` (set at entry, cleared when the visit ends, through `roomEntry.onChange`); `style.css` dims `.in-room .new-game-button`.

- [ ] **Step 1: Write the failing tests.**
  - `install-people-button.test.ts`: the three rows of the table, with `canCreate` false disabling the one item; each item's effect with a fake `roomEntry`; `create()` resolving `null` opens no invite dialog; the invite dialog's field holds `inviteLink` of the invite; `offerCopy` in the four combinations of status and `ownSlotEmpty`; a change notified through `onChange` updates the badge.
  - `new-game-button.test.ts`: while `blocked()` returns a message, a tap shows it as a toast, asks nothing and does not call `onNewGame`, for a half-solved and for an untouched puzzle; with `null` the existing cases hold.
  - `install-toolbar.test.ts`: with `installPeopleButton`, the toolbar's first child is what it added; without it, the toolbar is as today.
  - `bootstrap.test.ts`: no people button when `roomsBaseUrl()` is `null`, and the record is not read; "Go to my puzzle" with a parked game shows it and marks the record `own`; with an empty own slot it opens the new-game dialog and the room stays installed, and starting a puzzle from it ends the visit; in a room the New Game button opens no dialog and the container has the class `in-room`, which is gone after the visit; a share link opened in a room and confirmed ends the visit, marks the record `own` and shows the shared puzzle, and one that is declined leaves the room installed and the record as it was; a reload with `showing: 'own'` boots the saved own game without loading the room code.
- [ ] **Step 2: Run** `npm test -- src/app src/ui` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run lint`, `npm exec --no-install tsc -- --noEmit -p tsconfig.json`, `npm run build`, `npm test` — Expected: lint 0, tsc 0, build 0, all tests pass; the build still emits `open-room-*.js` as its own chunk and `sw.js` does not list it.
- [ ] **Step 5: Commit** `feat(rooms): solve together from the toolbar`

## After the tasks

- Scripted check in two browser contexts against a local room server (`wrangler dev -c wrangler.rooms.jsonc`, app built with `VITE_ROOMS_URL` pointing at it; never the deployed Worker from a script that loops): create a room from a half-solved puzzle, open the invite in the second context, move a piece each way, "Go to my puzzle" with an empty slot (dialog, Cancel, then a new puzzle), "Back to the shared puzzle", reload in each state, "Leave room" with a copy in one context and without in the other. Confirm by reading `localStorage` that the solo keys are absent between creating and starting a new puzzle, and that `puzzle-room` is gone after leaving.
- Device check on the Pixel 7a and the iPad 6th gen: the sixth button fits the toolbar column in both orientations, the menu is reachable with a thumb and stays inside the screen, the dialogs fit. Not on a device Adrian plays on.
- PR description must say: production is unchanged (no address in `deploy.yml`, so no button and the record is ignored); the preview shares storage with the real app, so "Create room" on the preview moves the tester's real puzzle into a room, and leaving without a copy does not bring it back; the room record holds the room key; no analytics yet; what waits for plan 3c (the list under Global Constraints), including that a lost connection with an empty own slot starts a new puzzle from preferences while the room stays remembered; that New Game is unavailable inside a room, which differs from the parent design; and that the `__createRoom()` console hook is gone.
- Calls made in this plan for Adrian to confirm or overturn: the own game is kept in memory during a room visit; "Leave room" always asks first; leaving without a copy and with no own puzzle starts a new one from preferences; "Solve together…" is disabled for a completed puzzle; the wording marked as this plan's.
