# Multiplayer Rooms 2: Room Server and Shared Rules — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A second Cloudflare Worker that keeps one puzzle table per room, referees grabs, moves and commits from up to 8 connections, and caps its own daily use so it cannot starve the image proxy, together with the pure rule modules the client will share.

**Architecture:** Pure modules in `src/rooms/` hold the wire protocol, the mate graph and its digest, table validity, message parsing and the grab, move and commit rules. `src/rooms/server/` holds a `RoomCore` that runs a room over an abstract host (sockets, storage, clock), so it is tested in Node with a fake, plus thin Durable Object shells that wire it to Cloudflare. A second Durable Object counts creates and connects per UTC day and refuses past a budget.

**Tech Stack:** TypeScript; Cloudflare Workers with SQLite-backed Durable Objects and the WebSocket Hibernation API; Vitest; `createTestHarness` from the already-installed `wrangler` (4.176.0) for tests on a local `workerd`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-multiplayer-rooms-design.md`. This plan implements "Room server", "Protocol", "Limits and abuse", "Shared code", the server half of "Testing", and the self-enforced daily cap from "Quota shared with the image proxy", which Adrian chose on 2026-12-27. The client's room mode, the UI, analytics and help text are Plan 3.

## Decisions for Adrian to check

The spec leaves the wire format, thresholds and storage layout to the builder. These choices go further than that or differ from a sentence in the spec. Each is revisable before execution.

1. **No sequence numbers.** The spec says the server "numbers what it relays". A counter would have to survive eviction, and moves are never stored. Instead the sender numbers its own `grab` and `commit` messages and gets an in-stream `ack` (or a snapshot carrying the number). Everything the client received before the ack was ordered before its message, which is the same information.
2. **No `keepalive` operation.** Liveness comes from the free auto-response pings the spec's results section proposes, plus any message the connection sends.
3. **Held groups are skipped, not refused.** A `grab` or `commit` that names a group another live player holds is applied without that group, and the `ack` lists what was skipped with its current transform. The spec says any refusal sends a snapshot and reserves skipping for gather. An unknown group or an invalid merge still refuses the whole message with a snapshot.
4. **A refused commit still releases the sender's holds**, at the transforms the server last knew, so the snapshot the client rebuilds from holds nothing of its own.
5. **Only `grab` takes over a stale hold.** A `commit` treats a stale holder's group as held.
6. **A merge may absorb a group nobody holds.** The spec's table says the absorbed group is the sender's. A rotate-button press is a commit without a grab and can merge (`src/app/rotation-ui.ts` runs `processDrop`), so the rule is that neither group is held by someone else.
7. **Daily cap:** 10,000 creates plus connects per UTC day. Past it the server answers `closed-today` until 00:00 UTC. It answers the same way when Cloudflare's own Durable Object limit for the day is spent, so clients stop instead of retrying against the shared request pool.
8. **Creation limit per address:** 10 rooms per 10 minutes. The room server holds the address (`CF-Connecting-IP`) in memory for that window only. It never stores it and never writes it to a log line.
9. **A room has an id and a key** (changed after Adrian's review on 2026-12-27; the spec has one 128-bit id). The id, 16 hex characters, names the room: it is in the URL path and in every log line about the room, and on its own it opens nothing. The key, 32 hex characters, is what lets a client in. It travels in the create response and in the query string of the socket URL, is stored with the puzzle, and is never logged: the server's own lines never contain it, and in any URL Cloudflare records its rules mask the value of a query parameter with `key` in its name and any run of 32 or more hex digits. The parameter's name and the key's length are therefore part of the protection. A missing or wrong key is answered exactly like a room that does not exist. An invite link has to carry both. The hex rule is also why the id is short: a 16-character id stays readable in a recorded URL.
10. **Logs are on, and they are the server's own lines.** One structured line when a room is created, a connection opens, a request is refused (with the reason), a connection ends (with the reason) and a room expires, each with the room id. Nothing is written per socket message, so log volume follows the number of requests, not the amount of play. Cloudflare's automatic per-invocation logs are off for two reasons: they store every request's headers, the client address included, and the docs do not say whether each socket message counts as an invocation, which could spend the account's 500 MB daily log allowance that the image proxy shares.
11. **Allowed origins:** `https://puzzlewise.github.io` and the image proxy's http dev hosts. The legacy `https://adrianschmidt.github.io` build is left out.
12. **Limits:** 512 pieces (fractal borderless at the "192" size has 207–220 pieces), ids up to 1,000,000, coordinates and rotations within ±1,000,000, definition 16,384 characters, create body 131,072 bytes, message 65,536 characters, 60 messages per 2 s per connection.
13. **Config uses `exports`**, which Cloudflare's docs now recommend over `migrations`. It passed a dry run but has not been deployed; the fallback is under "After merge".

## Verified before writing

Checked on 2026-12-27 with wrangler 4.176.0 on local `workerd`, unless noted. Build on these instead of rediscovering them.

- `createTestHarness({ workers: [{ configPath, vars }] })` from `wrangler` starts a Worker inside a vitest test in about a second. `(await server.listen()).url` is a `URL`. `vars` overrides the config's `vars`.
- Node's global `WebSocket` takes `{ headers: { Origin } }` as its second argument and the Worker sees the header. `fetch` and `server.fetch` pass `Origin` and `CF-Connecting-IP` through; without the latter the Worker sees `127.0.0.1`.
- `server.getWorker().evictDurableObject('ROOMS', { name, webSockets: 'hibernate' })` gives a fresh object instance while client sockets stay open. Socket attachments, `ctx.storage.kv` values and the auto-response timestamp survive.
- `server.getWorker().getDurableObjectStorage('BUDGET', { name })` returns a handle whose `exec(sql, ...bindings)` reads and writes the object's SQL storage. It needs a class that `extends DurableObject`.
- `ctx.acceptWebSocket(server)` followed by `server.send(...)` inside `fetch` reaches the client. A `close()` in that same `fetch` does not. A refusal therefore comes from the Worker, which calls `accept()` then `close(code, reason)` on its own socket pair.
- After a server-side `close()` the socket stays in `ctx.getWebSockets()` with `readyState` 2 until the client answers, and `webSocketClose` fires for it later.
- A client's `close()` does not complete until `webSocketClose` itself calls `ws.close(...)`.
- `env.ROOMS.jurisdiction('eu')` throws on local `workerd`, so the jurisdiction is switched by a var.
- An alarm fires in the harness. `ctx.storage.deleteAll()` clears the KV values and the alarm.
- `tsc` and `npm run lint` accept a local `declare module 'cloudflare:workers'`, a class that `extends DurableObject`, and `{ status: 101, webSocket } as ResponseInit`. A `.ts` Worker that imports `./sibling.js` bundles and runs.
- `wrangler deploy --dry-run` accepts an `exports` block with two SQLite Durable Object classes.
- Real puzzles (9 style variants, 4 sizes, 3 seeds): mate relations are always symmetric and every starting group is connected through mates. Fractal pieces can have an edge mated to their own piece. Borderless wavy keeps 192 pieces but their ids run to 251. Fractal borderless at the largest size has 207–220 pieces.
- Production, 2026-12-26: WebSocket messages add no Worker requests, and auto-response pings are counted nowhere and do not wake the object.
- `wrangler deploy --dry-run` accepts `"observability": { "logs": { "enabled": true, "invocation_logs": false } }` without a warning. A `console.log` of an object inside the Worker runs in the harness and prints nothing into the test output.
- Cloudflare's docs, read 2026-12-27. Workers Logs stores "invocation logs, custom logs, errors, and uncaught exceptions". An invocation log holds the request URL and headers, and `logs.invocation_logs: false` turns it off. In the URLs it records, Cloudflare masks query parameter values "when the parameter name contains `auth`, `jwt`, `key`, `pass`, `pwd`, `secret`, or `token`", and any run of 32 or more hex digits. What those rules do not match is kept, and so are client addresses in headers. `observability.redact_query_string` would drop whole query strings; it is left out on purpose, because both rules already cover the key and it would hide `v` as well. An object passed to `console.log` is stored as queryable fields. On the Free plan logs are kept 7 days, and past 500 MB a day per account Cloudflare stops storing new ones until 00:00 UTC.

Not verified: `exports` on a real deploy, whether the CI token may create Durable Object classes, the EU jurisdiction path (production only), and that `workerd` starts on the CI runner after `npm ci --ignore-scripts` (its binary comes from an optional dependency, as esbuild's does). The first PR run and the first deploy settle these.

Also not verified, because only stored logs show it: that the key is absent from them, which request fields Cloudflare attaches to the server's own lines (the plan assumes not the headers), and that uncaught exceptions are still stored with invocation logs off. "After merge" checks the first two.

## Global Constraints

- No comments in any file under `src/` (`src/comment-ban.test.ts` enforces it). Config and workflow files keep intent-only comments (repo `CLAUDE.md`).
- American English in identifiers.
- No new dependencies. `erasableSyntaxOnly` is on: no enums, no constructor parameter properties.
- No client change: nothing outside `src/rooms/` imports it in this plan, so solo play, the bundle and boot are untouched.
- Files in `src/rooms/` and `src/rooms/server/` import only from `src/rooms/` by relative path, plus `cloudflare:workers` in the two Durable Object files. `src/rooms/testing/` and `*.test.ts` files may import anything.
- A Durable Object never calls `accept()` on a socket and never uses `setTimeout` or `setInterval`. Only alarms.
- One storage write per commit, none on a move, nothing personal in storage.
- The room key appears in no log line, no error text and no response except the create response. Log lines go through `RoomHost.log` or `writeLog` only, and none is written per socket message.
- The object can be evicted between any two messages. What it needs afterwards is in storage or in a socket attachment; a field on `RoomCore` is a cache.
- Never deploy from a working machine. The Worker reaches production only through the workflow after merge.
- A red geometry digest is a real signal. Never run `vitest -u`.
- Test code below fixes the cases and values. Adjust typing so `tsc` and lint pass, without changing an assertion. If an assertion contradicts the "Protocol" section, stop and report it instead of bending either one.
- Run single files with `npm test -- <path>`. The full gate is `npm run lint && npm run build && npm test`, plus `npm exec --no-install wrangler -- deploy --dry-run -c wrangler.rooms.jsonc` from Task 9 on.
- After an interrupted test run, check for orphaned vitest workers (repo `CLAUDE.md`) and, from Task 9 on, orphaned `workerd` processes.
- Do not edit the spec or this plan to match the code afterwards.
- Conventional commit messages, one commit per task.

## Review Focus

- **Eviction mid-hold.** After the object is rebuilt, the hold still blocks other players, the holder's next move is relayed and its commit lands. (Tasks 6 and 10)
- **A connection that vanished without a close.** Its holds can be taken after 15 s, and after 30 s it is dropped, its holds released where they last stood and its place freed, triggered only by someone else's message or a new connection. (Task 7)
- **A commit whose second merge is invalid** leaves the table and storage as they were. (Tasks 4 and 6)
- **Real puzzle structure:** piece ids with gaps, self-mated fractal pieces, multi-piece starting groups and more than 192 pieces all create and join. (Tasks 1, 2 and 10)
- **Hostile frames** (binary, oversized, not JSON, wrong shapes, non-finite numbers, repeated ids) close only the sender and leave the room working for the others. (Tasks 2, 7 and 10)
- **The right id with a wrong, missing or malformed key** is refused exactly like an unknown room, accepts no socket, and leaves no key in a log line. (Tasks 5 and 10)

## Protocol

This section is the single source for names and values. `src/rooms/protocol.ts` is exactly this:

```ts
export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 8;
export const MAX_PIECES = 512;
export const MAX_ID = 1_000_000;
export const COORDINATE_BOUND = 1_000_000;
export const MAX_DEFINITION_CHARS = 16_384;
export const MAX_CREATE_BYTES = 131_072;
export const MAX_MESSAGE_CHARS = 65_536;
export const ROOM_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const STALE_HOLD_MS = 15_000;
export const DEAD_CONNECTION_MS = 30_000;
export const RATE_WINDOW_MS = 2_000;
export const RATE_LIMIT = 60;
export const PING = 'ping';
export const PONG = 'pong';
export const PING_INTERVAL_MS = 10_000;
export const HOLDING_PING_INTERVAL_MS = 5_000;
export const ROOM_ID_PATTERN = /^[0-9a-f]{16}$/;
export const ROOM_KEY_PATTERN = /^[0-9a-f]{32}$/;

export const CLOSE = {
    invalid: 4400,
    gone: 4404,
    timeout: 4408,
    full: 4409,
    update: 4426,
    tooFast: 4429,
    closedToday: 4503,
} as const;

export type CloseCode = (typeof CLOSE)[keyof typeof CLOSE];

export const CLOSE_REASON: Readonly<Record<CloseCode, string>> = {
    4400: 'invalid',
    4404: 'gone',
    4408: 'timeout',
    4409: 'full',
    4426: 'update',
    4429: 'too-fast',
    4503: 'closed-today',
};

export type RoomError =
    | 'origin'
    | 'invalid'
    | 'update'
    | 'too-large'
    | 'too-many'
    | 'closed-today'
    | 'not-found'
    | 'exists';

export type WireTransform = [id: number, x: number, y: number, rotation: number];
export type WireGroup = [id: number, x: number, y: number, rotation: number, pieces: number[]];
export type WireMerge = [from: number, into: number];
export type WireHold = [group: number, color: number];
export type MateGraph = [piece: number, mates: number[]][];

export interface CreateRequest {
    v: number;
    definition: string;
    mates: MateGraph;
    groups: WireGroup[];
    order: number[];
}

export interface RoomInvite {
    room: string;
    key: string;
}

export type ClientMessage =
    | { t: 'ready' }
    | { t: 'grab'; n: number; groups: number[]; raised: number[] }
    | { t: 'move'; groups: WireTransform[] }
    | { t: 'commit'; n: number; groups: WireTransform[]; merges: WireMerge[]; raised: number[] };

export type GrabMessage = Extract<ClientMessage, { t: 'grab' }>;
export type MoveMessage = Extract<ClientMessage, { t: 'move' }>;
export type CommitMessage = Extract<ClientMessage, { t: 'commit' }>;

export type ServerMessage =
    | { t: 'definition'; definition: string; digest: string }
    | {
        t: 'snapshot';
        acked: number;
        groups: WireGroup[];
        order: number[];
        holds: WireHold[];
        players: number[];
        you: number;
    }
    | { t: 'ack'; n: number; skipped: WireTransform[] }
    | { t: 'grab'; by: number; groups: number[]; raised: number[] }
    | { t: 'move'; groups: WireTransform[] }
    | {
        t: 'commit';
        by: number;
        groups: WireTransform[];
        merges: WireMerge[];
        raised: number[];
        released: number[];
    }
    | { t: 'joined'; color: number }
    | { t: 'left'; color: number };

export function isId(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_ID;
}

export function isCoordinate(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= COORDINATE_BOUND;
}
```

Every frame is a JSON text frame, except the ping pair: the client sends the text `ping` and Cloudflare answers `pong` without waking the object.

**HTTP.** `POST /rooms` with a `CreateRequest` as the body, sent as `text/plain` so the browser makes no preflight. `201` with a `RoomInvite`, `{ "room": "<16 hex>", "key": "<32 hex>" }`, or `{ "error": RoomError }` with status 403 `origin`, 400 `invalid`, 426 `update`, 413 `too-large`, 429 `too-many`, 503 `closed-today`, 409 `exists`, 404 `not-found`. Responses to an allowed origin carry `access-control-allow-origin` with that origin; all carry `vary: Origin` and `cache-control: no-store`.

**Socket.** `GET /rooms/<room>/socket?v=1&key=<key>` with `Upgrade: websocket`. A disallowed origin gets a plain 403. Every other refusal is an accepted socket closed at once with a `CLOSE` code and its `CLOSE_REASON`, because a browser cannot read the status of a failed handshake.

**Id and key.** The Worker mints both when it creates a room. The id names the room and may appear anywhere. The key admits a client. It exists in three places only: the create response, the query string of the socket URL, and the room's stored puzzle. A socket request whose key is missing, malformed or not the room's is refused with `CLOSE.gone`, the answer for a room that does not exist, so the id alone reveals nothing about a room.

**Joining.** The server sends `definition`. The client compares digests and sends `ready`. The server answers `snapshot` and tells the others `joined`. A connection that has not sent `ready` receives nothing else and may send nothing else. Sending `ready` again asks for a fresh snapshot.

**Operations.** A connection is identified by its color, 0 to 7, the lowest free one when it connects.

| Message | The server | Sender receives | Others receive |
|---|---|---|---|
| `grab` | Refuses if a group is unknown. Otherwise grants each group that is free, already the sender's, or held by a stale holder; skips the rest. Raises the granted groups named in `raised`, in order. | `ack` with the skipped groups' transforms, or `snapshot` when refused | `grab` with the granted groups, if any. A holder that lost a group then gets a `snapshot`. |
| `move` | Sets the transform of each named group the sender holds. Drops the rest silently. Stores nothing. | nothing | `move` with the accepted transforms, if any |
| `commit` | Refuses if a transform or merge names an unknown group, or a merge joins groups that are the same, share no mate pair, or include one held by someone else. Otherwise sets each transform whose group is not held by someone else (skipping those that are), applies the merges in order, raises the still-existing groups in `raised`, releases all of the sender's holds and stores the table. | `ack` with the skipped transforms, or `snapshot` when refused | `commit` with the applied transforms, the merges, the raises and the released group ids |

A refused `commit` changes no group, but it still releases the sender's holds: the others receive a `commit` with those groups' current transforms, no merges and the released ids, and the table is stored.

A merge `[from, into]` moves the pieces of `from` into `into` and removes `from` from the groups and the order. `into` keeps its transform.

`n` is the sender's own count of its `grab` and `commit` messages, starting at 1. The server keeps the last one it processed and echoes it as `ack.n` or `snapshot.acked`.

**Liveness.** A connection was last seen at the latest of: when it connected, its last ping, its last message. Past 15 s its holds are stale. Past 30 s it is dropped the next time any message or connection reaches the room.

**Leaving.** However a connection ends (closed by the client, dropped as dead, closed for abuse), the others receive a `commit` releasing its holds at their current transforms, if it held any, and then `left` if it had sent `ready`.

**How Plan 1's `TableEdit` maps onto this.** `hold { groupIds, raised }` is `grab { groups, raised }`. `move` is `move`. `commit { groups, merges, raised, released }` is `commit { groups, merges, raised }`; `released` is not sent because the server releases every hold of the sender.

## File structure

| File | Responsibility |
|---|---|
| `src/rooms/protocol.ts` | Constants and wire types above |
| `src/rooms/mate-graph.ts` | Mate graph from pieces, its validity, its digest |
| `src/rooms/room-table.ts` | The table (groups and order), its validity against a mate graph |
| `src/rooms/parse.ts` | Untrusted text to `ClientMessage` or `CreateRequest` |
| `src/rooms/room-rules.ts` | `applyGrab`, `applyMove`, `applyCommit` |
| `src/rooms/server/room-core.ts` | A room's whole behavior over `RoomHost` |
| `src/rooms/server/room-budget.ts` | Daily budget and per-address creation limit |
| `src/rooms/server/request-rules.ts` | Origin allowlist and routes |
| `src/rooms/server/room-log.ts` | The room server's one `console` call |
| `src/rooms/server/room-object.ts` | `Room` Durable Object: wires `RoomCore` to Cloudflare |
| `src/rooms/server/budget-object.ts` | `RoomBudget` Durable Object: wires the budget to SQL storage |
| `src/rooms/server/rooms-worker.ts` | Worker entry: routing, CORS, budget, refusals, room ids and keys |
| `src/rooms/server/cloudflare-workers.d.ts` | The few Cloudflare types the shells use |
| `src/rooms/testing/room-fixtures.ts` | Grid mate graphs and tables for tests |
| `src/rooms/testing/real-puzzles.ts` | Generated puzzles as room input |
| `src/rooms/testing/fake-room-host.ts` | In-memory `RoomHost` and sockets |
| `src/rooms/testing/room-test-client.ts` | WebSocket client for harness and smoke tests |
| `wrangler.rooms.jsonc` | The room Worker's config |
| `.github/workflows/deploy-rooms.yml` | Deploys it on merge |

---

### Task 1: Protocol constants, mate graph and digest

**Files:**
- Create: `src/rooms/protocol.ts`, `src/rooms/mate-graph.ts`, `src/rooms/testing/room-fixtures.ts`, `src/rooms/testing/real-puzzles.ts`
- Test: `src/rooms/mate-graph.test.ts`, `src/rooms/rooms-island.test.ts`

**Interfaces:**
- Produces `src/rooms/protocol.ts` as given under "Protocol".
- Produces in `mate-graph.ts`:
  - `interface MatedPiece { id: number; edges: readonly { matePieceId: number }[] }` (the app's `Piece` satisfies it)
  - `type MateIndex = ReadonlyMap<number, ReadonlySet<number>>`
  - `mateGraphOf(pieces: readonly MatedPiece[]): MateGraph`
  - `parseMateGraph(value: unknown): MateGraph | null`
  - `indexMates(graph: MateGraph): MateIndex`
  - `digestMateGraph(graph: MateGraph): string`
- Produces in `testing/room-fixtures.ts`:
  - `gridMates(cols: number, rows: number): MateGraph`: row-major ids from 0, each piece mated to its left, right, upper and lower neighbor.
  - `singlesTable(mates: MateGraph): { groups: WireGroup[]; order: number[] }`: one group per piece with the piece's id, at `x = id * 10`, `y = 0`, rotation 0; order ascending.
  - `createRequest(mates: MateGraph = gridMates(3, 2)): CreateRequest`: `v: PROTOCOL_VERSION`, `definition: 'definition-for-tests'`, the mates and `singlesTable(mates)`.
- Produces in `testing/real-puzzles.ts`:
  - `REAL_PUZZLES: readonly { name: string; request: GenerationRequest }[]`
  - `realPuzzle(request: GenerationRequest): Promise<{ pieces: Piece[]; mates: MateGraph; groups: WireGroup[]; order: number[] }>`

- [ ] **Step 1: Write `src/rooms/protocol.ts`** exactly as given under "Protocol".

- [ ] **Step 2: Write the fixtures**

`room-fixtures.ts` as described under Interfaces.

`real-puzzles.ts`: `realPuzzle` awaits `preloadTracedTabGenerator()` (`src/puzzle/topology/traced-tab-loader.ts`), calls `runGeneration(request)` (`src/game/generation-core.ts`), builds the starting groups with `createInitialGroups(pieces, request.imageSize, { width: 1200, height: 900 }, request.gridSize, {}, autoGroups)` (`src/game/init.ts`) and returns them as `[group.id, group.position.x, group.position.y, group.rotation, [...group.pieces.keys()]]`, with `order` the group ids in that sequence and `mates` from `mateGraphOf(pieces)`. The cases, all with `imageSize: { width: 1080, height: 720 }` and `tabDebug: false`:

```ts
export const REAL_PUZZLES = [
    {
        name: 'wavy borderless, 24 pieces',
        request: { cutStyle: 'wavy', wavyConfig: { borderless: true, traceSetVersion: 1 }, gridSize: { cols: 6, rows: 4 }, seed: 99 },
    },
    {
        name: 'fractal, 24 pieces',
        request: { cutStyle: 'fractal', fractalConfig: {}, gridSize: { cols: 6, rows: 4 }, seed: 1 },
    },
    {
        name: 'fractal borderless, largest size',
        request: { cutStyle: 'fractal', fractalConfig: { borderless: true }, gridSize: { cols: 16, rows: 12 }, seed: 4242 },
    },
    {
        name: 'triangles, 96 pieces',
        request: { cutStyle: 'triangles', trianglesConfig: { traceSetVersion: 1 }, gridSize: { cols: 12, rows: 8 }, seed: 99 },
    },
];
```

- [ ] **Step 3: Write the failing tests**

`src/rooms/mate-graph.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { digestMateGraph, indexMates, mateGraphOf, parseMateGraph } from './mate-graph.js';
import { MAX_PIECES, type MateGraph } from './protocol.js';
import { gridMates } from './testing/room-fixtures.js';
import { REAL_PUZZLES, realPuzzle } from './testing/real-puzzles.js';

describe('mateGraphOf', () => {
    it('lists each piece once in id order, with distinct mates and no border or self reference', () => {
        const pieces = [
            { id: 7, edges: [{ matePieceId: 3 }, { matePieceId: 12 }, { matePieceId: -1 }, { matePieceId: 3 }] },
            { id: 3, edges: [{ matePieceId: 7 }, { matePieceId: 3 }] },
            { id: 12, edges: [{ matePieceId: 7 }] },
        ];

        expect(mateGraphOf(pieces)).toEqual([[3, [7]], [7, [3, 12]], [12, [7]]]);
    });
});

describe('digestMateGraph', () => {
    const RECORDED: [string, MateGraph, string][] = [
        ['a 2 by 2 grid', gridMates(2, 2), '4a5b3380193c7b72'],
        ['a 3 by 2 grid', gridMates(3, 2), '2c9aafd63ada1283'],
        ['a 16 by 12 grid', gridMates(16, 12), '9d1ffb364f3fab07'],
        ['ids with gaps', [[3, [7]], [7, [3, 12]], [12, [7]]], '6bfe731d5cea0b9a'],
    ];

    it.each(RECORDED)('gives the recorded digest for %s', (_name, graph, digest) => {
        expect(digestMateGraph(graph)).toBe(digest);
    });

    it('changes when one mate relation is missing', () => {
        const graph: MateGraph = [[0, [1, 3]], [1, [0, 2]], [2, [1, 5]], [3, [0, 4]], [4, [3, 5]], [5, [2, 4]]];

        expect(digestMateGraph(graph)).toBe('d5b0247998f54552');
    });
});

describe('parseMateGraph', () => {
    it('returns a canonical graph unchanged', () => {
        expect(parseMateGraph(structuredClone(gridMates(3, 2)))).toEqual(gridMates(3, 2));
    });

    const REJECTED: [string, unknown][] = [
        ['a value that is not an array', {}],
        ['an empty graph', []],
        ['an entry of the wrong shape', [[0]]],
        ['piece ids out of order', [[1, []], [0, []]]],
        ['a repeated piece id', [[0, []], [0, []]]],
        ['a negative id', [[-1, []]]],
        ['a fractional id', [[0.5, []]]],
        ['an id above the bound', [[1_000_001, []]]],
        ['a mate that is not a piece', [[0, [5]]]],
        ['a piece mated to itself', [[0, [0]]]],
        ['mates out of order', [[0, [2, 1]], [1, [0]], [2, [0]]]],
        ['a one-way mate', [[0, [1]], [1, []]]],
        ['more pieces than the limit', Array.from({ length: MAX_PIECES + 1 }, (_, id) => [id, []])],
    ];

    it.each(REJECTED)('rejects %s', (_name, value) => {
        expect(parseMateGraph(value)).toBeNull();
    });
});

describe('indexMates', () => {
    it('answers who is mated to whom', () => {
        const index = indexMates(gridMates(3, 2));

        expect([...(index.get(4) ?? [])]).toEqual([1, 3, 5]);
        expect(index.has(6)).toBe(false);
    });
});

describe('real puzzles', () => {
    it.each(REAL_PUZZLES)('$name gives a valid mate graph within the limits', async ({ request }) => {
        const { pieces, mates } = await realPuzzle(request);

        expect(mates).toHaveLength(pieces.length);
        expect(parseMateGraph(structuredClone(mates))).toEqual(mates);
        expect(pieces.length).toBeLessThanOrEqual(MAX_PIECES);
    });

    it('still covers the structures the limits were chosen for', async () => {
        const wavy = await realPuzzle(REAL_PUZZLES[0].request);
        const fractal = await realPuzzle(REAL_PUZZLES[1].request);
        const largest = await realPuzzle(REAL_PUZZLES[2].request);

        expect(Math.max(...wavy.pieces.map((piece) => piece.id))).toBeGreaterThanOrEqual(wavy.pieces.length);
        expect(wavy.groups.length).toBeLessThan(wavy.pieces.length);
        expect(fractal.pieces.some((piece) => piece.edges.some((edge) => edge.matePieceId === piece.id))).toBe(true);
        expect(largest.pieces.length).toBeGreaterThan(192);
    });
});
```

`src/rooms/rooms-island.test.ts`, on the pattern of the island tests at the top of `src/worker/image-proxy.test.ts` (same `import.meta.glob('/src/**/*.ts', { query: '?raw', import: 'default', eager: true })` and the same `specifiersIn`). `ISLAND` is every source under `/src/rooms/` that is not a `.test.ts` file and not under `/src/rooms/testing/`:

```ts
it('has sources to scan', () => {
    expect(ISLAND.map(([path]) => path)).toContain('/src/rooms/mate-graph.ts');
});

it('imports only from inside src/rooms', () => {
    const allowed = (path: string, specifier: string): boolean => {
        if (specifier === 'cloudflare:workers') return /\/server\/(?:room|budget)-object\.ts$/.test(path);
        if (specifier.includes('testing/')) return false;
        if (/^\.\/[\w-]+\.js$/.test(specifier)) return true;
        return path.startsWith('/src/rooms/server/') && /^\.\.\/[\w-]+\.js$/.test(specifier);
    };
    const escaping = ISLAND.flatMap(([path, source]) =>
        specifiersIn(source).filter((s) => !allowed(path, s)).map((s) => `${path} -> ${s}`),
    );

    expect(escaping).toEqual([]);
});

it('reaches for no browser-only global', () => {
    const hits = ISLAND.flatMap(([path, source]) =>
        (source.match(/\b(?:document|window|localStorage|sessionStorage|navigator)\s*[.[]/g) ?? [])
            .map((hit) => `${path} -> ${hit}`),
    );

    expect(hits).toEqual([]);
});

it('uses no timer and accepts a socket only in the Worker entry', () => {
    const hits = ISLAND.flatMap(([path, source]) => [
        ...(source.match(/\bset(?:Timeout|Interval)\s*\(/g) ?? []),
        ...(path.endsWith('/server/rooms-worker.ts') ? [] : source.match(/\.accept\s*\(/g) ?? []),
    ].map((hit) => `${path} -> ${hit}`));

    expect(hits).toEqual([]);
});

it('keeps the server and the test support out of the app', () => {
    const offenders = Object.entries(SOURCES)
        .filter(([path]) => !path.startsWith('/src/rooms/') && !path.endsWith('.test.ts'))
        .filter(([, source]) => specifiersIn(source).some((s) => /(^|\/)rooms\/(?:server|testing)\//.test(s)))
        .map(([path]) => path);

    expect(offenders).toEqual([]);
});
```

- [ ] **Step 4: Run the tests to see them fail**

Run: `npm test -- src/rooms/mate-graph.test.ts src/rooms/rooms-island.test.ts`
Expected: FAIL, `mate-graph.js` cannot be resolved.

- [ ] **Step 5: Implement `src/rooms/mate-graph.ts`**

`mateGraphOf` drops `-1` and the piece's own id from each piece's mates, removes repeats, and sorts mates and pieces ascending.

`parseMateGraph` accepts only the canonical form: an array of 1 to `MAX_PIECES` entries `[id, mates]`; ids pass `isId` and are strictly ascending; each mates list is strictly ascending, names pieces of the graph, never the piece itself, and is mutual.

`digestMateGraph` hashes the text `<count>|<id>:<mates joined by ','>;…` (entries joined by `;`, in graph order) with this function and nothing else, because clients on other engines must produce the same string:

```ts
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
```

- [ ] **Step 6: Run the tests to see them pass**

Run: `npm test -- src/rooms/mate-graph.test.ts src/rooms/rooms-island.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): add the room protocol, mate graph and digest"
```

---

### Task 2: Table validity and message parsing

**Files:**
- Create: `src/rooms/room-table.ts`, `src/rooms/parse.ts`
- Test: `src/rooms/room-table.test.ts`, `src/rooms/parse.test.ts`

**Interfaces:**
- Consumes: `isId`, `isCoordinate`, limits and wire types from `protocol.ts`; `MateIndex`, `indexMates`, `parseMateGraph` from `mate-graph.ts`.
- Produces in `room-table.ts`:
  - `interface RoomGroup { id: number; x: number; y: number; rotation: number; pieces: number[] }`
  - `interface RoomTable { groups: Map<number, RoomGroup>; order: number[] }`
  - `parseTable(groups: unknown, order: unknown, mates: MateIndex): RoomTable | null`
  - `tableToWire(table: RoomTable): { groups: WireGroup[]; order: number[] }` (groups by ascending id)
  - `transformOf(group: RoomGroup): WireTransform`
  - `sharesMatePair(a: RoomGroup, b: RoomGroup, mates: MateIndex): boolean`
- Produces in `parse.ts`:
  - `parseClientMessage(text: string): ClientMessage | null`
  - `type CreateParse = { ok: true; request: CreateRequest } | { ok: false; error: 'invalid' | 'update' | 'too-large' }`
  - `parseCreateRequest(text: string): CreateParse`

- [ ] **Step 1: Write the failing table tests**

`src/rooms/room-table.test.ts`. The 3 by 2 grid is pieces `0 1 2` over `3 4 5`.

```ts
import { describe, expect, it } from 'vitest';
import { indexMates } from './mate-graph.js';
import { parseTable, sharesMatePair, tableToWire, transformOf } from './room-table.js';
import { gridMates, singlesTable } from './testing/room-fixtures.js';
import { REAL_PUZZLES, realPuzzle } from './testing/real-puzzles.js';

const MATES = indexMates(gridMates(3, 2));

interface Loose {
    groups: unknown[];
    order: unknown[];
}

function valid(): Loose {
    return {
        groups: [[0, 0, 0, 0, [0, 1]], [2, 0, 0, 0, [2]], [3, 0, 0, 0, [3, 4, 5]]],
        order: [0, 2, 3],
    };
}

describe('parseTable', () => {
    it('accepts one group per piece', () => {
        const singles = singlesTable(gridMates(3, 2));
        const table = parseTable(singles.groups, singles.order, MATES);

        expect(table?.order).toEqual([0, 1, 2, 3, 4, 5]);
        expect(table?.groups.get(4)).toEqual({ id: 4, x: 40, y: 0, rotation: 0, pieces: [4] });
    });

    it('accepts merged groups, sorts their pieces and writes them back by group id', () => {
        const table = parseTable(
            [[9, 1.5, -2, 90, [4, 1, 0]], [2, 0, 0, 0, [5, 2]], [3, 0, 0, 0, [3]]],
            [3, 9, 2],
            MATES,
        );

        expect(table && tableToWire(table)).toEqual({
            groups: [[2, 0, 0, 0, [2, 5]], [3, 0, 0, 0, [3]], [9, 1.5, -2, 90, [0, 1, 4]]],
            order: [3, 9, 2],
        });
        expect(table && transformOf(table.groups.get(9)!)).toEqual([9, 1.5, -2, 90]);
    });

    const REJECTED: [string, (table: Loose) => void][] = [
        ['a piece in two groups', (t) => { t.groups[1] = [2, 0, 0, 0, [2, 1]]; }],
        ['a missing piece', (t) => { t.groups[2] = [3, 0, 0, 0, [3, 4]]; }],
        ['a piece the puzzle does not have', (t) => { t.groups[2] = [3, 0, 0, 0, [3, 4, 5, 6]]; }],
        ['a repeated piece inside a group', (t) => { t.groups[2] = [3, 0, 0, 0, [3, 4, 5, 5]]; }],
        ['an empty group', (t) => { t.groups.push([7, 0, 0, 0, []]); t.order.push(7); }],
        ['a repeated group id', (t) => { t.groups[1] = [0, 0, 0, 0, [2]]; t.order = [0, 0, 3]; }],
        ['a group whose pieces do not touch', (t) => { t.groups = [[0, 0, 0, 0, [0, 2]], [1, 0, 0, 0, [1]], [3, 0, 0, 0, [3, 4, 5]]]; t.order = [0, 1, 3]; }],
        ['a coordinate that is not finite', (t) => { t.groups[1] = [2, Number.POSITIVE_INFINITY, 0, 0, [2]]; }],
        ['a coordinate beyond the bound', (t) => { t.groups[1] = [2, 0, -1_000_001, 0, [2]]; }],
        ['a rotation that is not a number', (t) => { t.groups[1] = [2, 0, 0, '90', [2]]; }],
        ['a group entry of the wrong length', (t) => { t.groups[1] = [2, 0, 0, [2]]; }],
        ['a group id that is not an id', (t) => { t.groups[1] = [-2, 0, 0, 0, [2]]; t.order = [0, -2, 3]; }],
        ['an order that omits a group', (t) => { t.order = [0, 2]; }],
        ['an order that repeats a group', (t) => { t.order = [0, 2, 2, 3]; }],
        ['an order naming an unknown group', (t) => { t.order = [0, 2, 3, 8]; }],
        ['groups that are not an array', (t) => { (t as { groups: unknown }).groups = 'x'; }],
    ];

    it.each(REJECTED)('rejects %s', (_name, spoil) => {
        const table = valid();
        expect(parseTable(table.groups, table.order, MATES)).not.toBeNull();

        spoil(table);

        expect(parseTable(table.groups, table.order, MATES)).toBeNull();
    });

    it.each(REAL_PUZZLES)('accepts the starting groups of $name', async ({ request }) => {
        const { mates, groups, order } = await realPuzzle(request);

        expect(parseTable(groups, order, indexMates(mates))).not.toBeNull();
    });
});

describe('sharesMatePair', () => {
    it('is true only for groups with a pair of mated pieces between them', () => {
        const table = parseTable(valid().groups, valid().order, MATES)!;

        expect(sharesMatePair(table.groups.get(0)!, table.groups.get(2)!, MATES)).toBe(true);
        expect(sharesMatePair(table.groups.get(2)!, table.groups.get(3)!, MATES)).toBe(true);
        expect(sharesMatePair(
            { id: 8, x: 0, y: 0, rotation: 0, pieces: [0] },
            { id: 9, x: 0, y: 0, rotation: 0, pieces: [2] },
            MATES,
        )).toBe(false);
    });
});
```

- [ ] **Step 2: Write the failing parse tests**

`src/rooms/parse.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { parseClientMessage, parseCreateRequest } from './parse.js';
import { MAX_DEFINITION_CHARS, MAX_MESSAGE_CHARS } from './protocol.js';
import { createRequest, gridMates } from './testing/room-fixtures.js';

describe('parseClientMessage', () => {
    const ACCEPTED: [string, unknown][] = [
        ['ready', { t: 'ready' }],
        ['grab', { t: 'grab', n: 1, groups: [3, 1], raised: [1] }],
        ['move', { t: 'move', groups: [[3, 1.5, -2, 370]] }],
        ['a commit with everything', { t: 'commit', n: 2, groups: [[3, 1, 2, 0]], merges: [[3, 1], [1, 4]], raised: [4] }],
        ['a commit that only raises', { t: 'commit', n: 3, groups: [], merges: [], raised: [2] }],
    ];

    it.each(ACCEPTED)('accepts %s', (_name, message) => {
        expect(parseClientMessage(JSON.stringify(message))).toEqual(message);
    });

    it('keeps only the fields it knows', () => {
        expect(parseClientMessage('{"t":"ready","extra":1}')).toEqual({ t: 'ready' });
    });

    const REJECTED: [string, string][] = [
        ['text that is not JSON', '{'],
        ['null', 'null'],
        ['an array', '[]'],
        ['an unknown type', '{"t":"keepalive"}'],
        ['a grab without a number', '{"t":"grab","groups":[1],"raised":[]}'],
        ['a number of zero', '{"t":"grab","n":0,"groups":[1],"raised":[]}'],
        ['a fractional number', '{"t":"grab","n":1.5,"groups":[1],"raised":[]}'],
        ['a grab of nothing', '{"t":"grab","n":1,"groups":[],"raised":[]}'],
        ['a repeated group', '{"t":"grab","n":1,"groups":[1,1],"raised":[]}'],
        ['a negative group id', '{"t":"grab","n":1,"groups":[-1],"raised":[]}'],
        ['raised that is not a list', '{"t":"grab","n":1,"groups":[1],"raised":1}'],
        ['a move of nothing', '{"t":"move","groups":[]}'],
        ['a transform that is too short', '{"t":"move","groups":[[1,2,3]]}'],
        ['a transform with a string', '{"t":"move","groups":[[1,"2",3,0]]}'],
        ['a number too large to be finite', '{"t":"move","groups":[[1,1e400,0,0]]}'],
        ['a coordinate beyond the bound', '{"t":"move","groups":[[1,1000001,0,0]]}'],
        ['two transforms for one group', '{"t":"move","groups":[[1,0,0,0],[1,5,5,0]]}'],
        ['a merge of a group into itself', '{"t":"commit","n":1,"groups":[],"merges":[[2,2]],"raised":[]}'],
        ['a merge that is not a pair', '{"t":"commit","n":1,"groups":[],"merges":[[2]],"raised":[]}'],
        ['a commit without merges', '{"t":"commit","n":1,"groups":[],"raised":[]}'],
        ['text longer than the limit', JSON.stringify({ t: 'ready', pad: 'x'.repeat(MAX_MESSAGE_CHARS) })],
    ];

    it.each(REJECTED)('rejects %s', (_name, text) => {
        expect(parseClientMessage(text)).toBeNull();
    });
});

describe('parseCreateRequest', () => {
    it('accepts a valid request and returns the table in canonical form', () => {
        const request = { ...createRequest(), groups: [[9, 0, 0, 0, [1, 0]], [2, 0, 0, 0, [2]], [3, 0, 0, 0, [5, 4, 3]]], order: [3, 9, 2] };

        expect(parseCreateRequest(JSON.stringify(request))).toEqual({
            ok: true,
            request: {
                v: 1,
                definition: 'definition-for-tests',
                mates: gridMates(3, 2),
                groups: [[2, 0, 0, 0, [2]], [3, 0, 0, 0, [3, 4, 5]], [9, 0, 0, 0, [0, 1]]],
                order: [3, 9, 2],
            },
        });
    });

    const REFUSED: [string, unknown, string][] = [
        ['another protocol version', { ...createRequest(), v: 2 }, 'update'],
        ['a missing version', { ...createRequest(), v: undefined }, 'invalid'],
        ['a definition that is too long', { ...createRequest(), definition: 'x'.repeat(MAX_DEFINITION_CHARS + 1) }, 'too-large'],
        ['an empty definition', { ...createRequest(), definition: '' }, 'invalid'],
        ['a definition that is not text', { ...createRequest(), definition: 5 }, 'invalid'],
        ['an invalid mate graph', { ...createRequest(), mates: [[0, [1]], [1, []]] }, 'invalid'],
        ['groups that do not cover the pieces', { ...createRequest(), groups: [[0, 0, 0, 0, [0]]], order: [0] }, 'invalid'],
    ];

    it.each(REFUSED)('refuses %s', (_name, request, error) => {
        expect(parseCreateRequest(JSON.stringify(request))).toEqual({ ok: false, error });
    });

    it('refuses text that is not JSON', () => {
        expect(parseCreateRequest('nope')).toEqual({ ok: false, error: 'invalid' });
    });
});
```

- [ ] **Step 3: Run the tests to see them fail**

Run: `npm test -- src/rooms/room-table.test.ts src/rooms/parse.test.ts`
Expected: FAIL, the two modules cannot be resolved.

- [ ] **Step 4: Implement `src/rooms/room-table.ts`**

`parseTable` accepts when all of this holds, and returns groups with their pieces sorted ascending:

- `groups` is an array of 1 to `MAX_PIECES` entries of exactly five elements: an id (`isId`), three numbers that pass `isCoordinate`, and a non-empty array of piece ids.
- Group ids are distinct.
- Every piece is in `mates`, no piece appears twice, and every piece of `mates` appears once.
- Within each group, every piece can be reached from the first through mates that are also in the group.
- `order` is an array holding each group id exactly once.

- [ ] **Step 5: Implement `src/rooms/parse.ts`**

`parseClientMessage` returns `null` for text longer than `MAX_MESSAGE_CHARS`, for anything `JSON.parse` rejects, and for any shape other than these, building a fresh object from the known fields only:

- `n`: an integer from 1 to `Number.MAX_SAFE_INTEGER`.
- An id list: an array of at most `MAX_PIECES` distinct ids. `grab.groups` has at least one.
- A transform list: an array of at most `MAX_PIECES` entries `[id, x, y, rotation]` of exactly four elements, with distinct ids. `move.groups` has at least one.
- `merges`: an array of at most `MAX_PIECES` pairs of two different ids.

`parseCreateRequest` checks in this order and stops at the first failure: JSON object (`invalid`); `v` is a number (`invalid`) equal to `PROTOCOL_VERSION` (`update`); `definition` is a non-empty string (`invalid`) of at most `MAX_DEFINITION_CHARS` (`too-large`); `parseMateGraph(mates)` (`invalid`); `parseTable(groups, order, indexMates(mates))` (`invalid`). The returned request carries `tableToWire` of the parsed table.

- [ ] **Step 6: Run the tests to see them pass**

Run: `npm test -- src/rooms/room-table.test.ts src/rooms/parse.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): validate room tables and incoming messages"
```

---

### Task 3: Rules for grab and move

**Files:**
- Create: `src/rooms/room-rules.ts`
- Test: `src/rooms/room-rules.test.ts`

**Interfaces:**
- Consumes: `RoomTable`, `transformOf` from `room-table.ts`; `GrabMessage`, `MoveMessage`, wire types from `protocol.ts`.
- Produces in `room-rules.ts`:
  - `type Holds = ReadonlyMap<number, number>` (group id to the holder's color)
  - `interface GrabResult { granted: number[]; taken: WireHold[]; skipped: WireTransform[]; raised: number[] }`, where `taken` pairs a granted group with the color it was taken from.
  - `applyGrab(table: RoomTable, holds: Holds, stale: ReadonlySet<number>, color: number, grab: GrabMessage): GrabResult | null`
  - `applyMove(table: RoomTable, holds: Holds, color: number, move: MoveMessage): WireTransform[]`

Both functions change `table` in place. `applyGrab` returns `null` and changes nothing when it refuses.

- [ ] **Step 1: Write the failing tests**

`src/rooms/room-rules.test.ts`. Group `i` starts at `[i, i * 10, 0, 0]` and the order is `[0, 1, 2, 3, 4, 5]`.

```ts
import { describe, expect, it } from 'vitest';
import { indexMates } from './mate-graph.js';
import { applyGrab, applyMove } from './room-rules.js';
import { parseTable } from './room-table.js';
import { gridMates, singlesTable } from './testing/room-fixtures.js';

function singles() {
    const graph = gridMates(3, 2);
    const mates = indexMates(graph);
    const { groups, order } = singlesTable(graph);
    return { mates, table: parseTable(groups, order, mates)! };
}

const FREE = new Map<number, number>();
const NOBODY = new Set<number>();

describe('applyGrab', () => {
    it('grants free groups and raises the ones asked for, the last one on top', () => {
        const { table } = singles();

        expect(applyGrab(table, FREE, NOBODY, 0, { t: 'grab', n: 1, groups: [1, 4], raised: [4, 1] }))
            .toEqual({ granted: [1, 4], taken: [], skipped: [], raised: [4, 1] });
        expect(table.order).toEqual([0, 2, 3, 5, 4, 1]);
    });

    it('leaves the order alone when no raise is asked for', () => {
        const { table } = singles();

        expect(applyGrab(table, FREE, NOBODY, 0, { t: 'grab', n: 1, groups: [1], raised: [] }))
            .toEqual({ granted: [1], taken: [], skipped: [], raised: [] });
        expect(table.order).toEqual([0, 1, 2, 3, 4, 5]);
    });

    it('grants a group the sender already holds', () => {
        const { table } = singles();

        expect(applyGrab(table, new Map([[1, 0]]), NOBODY, 0, { t: 'grab', n: 1, groups: [1], raised: [] })?.granted)
            .toEqual([1]);
    });

    it('skips a group another live player holds, reports where it is and does not raise it', () => {
        const { table } = singles();

        expect(applyGrab(table, new Map([[4, 1]]), NOBODY, 0, { t: 'grab', n: 1, groups: [1, 4], raised: [4, 1] }))
            .toEqual({ granted: [1], taken: [], skipped: [[4, 40, 0, 0]], raised: [1] });
        expect(table.order).toEqual([0, 2, 3, 4, 5, 1]);
    });

    it('takes a group whose holder is stale and says whom it was taken from', () => {
        const { table } = singles();

        expect(applyGrab(table, new Map([[4, 1]]), new Set([1]), 0, { t: 'grab', n: 1, groups: [4], raised: [] }))
            .toEqual({ granted: [4], taken: [[4, 1]], skipped: [], raised: [] });
    });

    it('refuses a grab naming an unknown group and leaves the order alone', () => {
        const { table } = singles();

        expect(applyGrab(table, FREE, NOBODY, 0, { t: 'grab', n: 1, groups: [1, 99], raised: [1] })).toBeNull();
        expect(table.order).toEqual([0, 1, 2, 3, 4, 5]);
    });
});

describe('applyMove', () => {
    it('moves the groups the sender holds and drops the rest', () => {
        const { table } = singles();
        const holds = new Map([[1, 0], [4, 1]]);

        expect(applyMove(table, holds, 0, { t: 'move', groups: [[1, 55, 66, 90], [4, 1, 1, 1], [99, 0, 0, 0]] }))
            .toEqual([[1, 55, 66, 90]]);
        expect(table.groups.get(1)).toEqual({ id: 1, x: 55, y: 66, rotation: 90, pieces: [1] });
        expect(table.groups.get(4)?.x).toBe(40);
    });

    it('accepts nothing from a sender that holds nothing', () => {
        const { table } = singles();

        expect(applyMove(table, FREE, 0, { t: 'move', groups: [[1, 55, 66, 90]] })).toEqual([]);
    });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm test -- src/rooms/room-rules.test.ts`
Expected: FAIL, `room-rules.js` cannot be resolved.

- [ ] **Step 3: Implement `applyGrab` and `applyMove`** as the "Operations" table under "Protocol" describes.

Raising a list means: for each id in turn, remove it from `order` and append it. `skipped` and `granted` keep the order of `grab.groups`; `raised` keeps the order of `grab.raised`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npm test -- src/rooms/room-rules.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): add the grab and move rules"
```

---

### Task 4: Rule for commit

**Files:**
- Modify: `src/rooms/room-rules.ts`, `src/rooms/room-rules.test.ts`

**Interfaces:**
- Consumes: `sharesMatePair`, `transformOf`, `tableToWire` from `room-table.ts`; `MateIndex`; `CommitMessage`.
- Produces in `room-rules.ts`:
  - `interface CommitResult { groups: WireTransform[]; merges: WireMerge[]; raised: number[]; skipped: WireTransform[] }`
  - `applyCommit(table: RoomTable, mates: MateIndex, holds: Holds, color: number, commit: CommitMessage): CommitResult | null`

`applyCommit` returns `null` and leaves `table` exactly as it was when it refuses. It does not touch holds; releasing them is the caller's job.

- [ ] **Step 1: Write the failing tests**

Add to `src/rooms/room-rules.test.ts` (extend the imports with `applyCommit`, `tableToWire` and the `CommitMessage` type):

```ts
function commit(over: Partial<CommitMessage>): CommitMessage {
    return { t: 'commit', n: 1, groups: [], merges: [], raised: [], ...over };
}

describe('applyCommit', () => {
    it('moves free groups and groups the sender holds', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, new Map([[1, 0]]), 0, commit({ groups: [[1, 5, 6, 90], [2, 7, 8, 0]] })))
            .toEqual({ groups: [[1, 5, 6, 90], [2, 7, 8, 0]], merges: [], raised: [], skipped: [] });
        expect(table.groups.get(1)).toEqual({ id: 1, x: 5, y: 6, rotation: 90, pieces: [1] });
        expect(table.groups.get(2)?.y).toBe(8);
    });

    it('skips a group someone else holds and reports where it is', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, new Map([[2, 1]]), 0, commit({ groups: [[2, 7, 8, 0], [3, 1, 1, 0]] })))
            .toEqual({ groups: [[3, 1, 1, 0]], merges: [], raised: [], skipped: [[2, 20, 0, 0]] });
        expect(table.groups.get(2)?.x).toBe(20);
    });

    it('merges a group into its neighbor, which keeps its place', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, new Map([[1, 0]]), 0, commit({ groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] })))
            .toEqual({ groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], skipped: [] });
        expect(tableToWire(table)).toEqual({
            groups: [[0, 0, 0, 0, [0, 1]], [2, 20, 0, 0, [2]], [3, 30, 0, 0, [3]], [4, 40, 0, 0, [4]], [5, 50, 0, 0, [5]]],
            order: [2, 3, 4, 5, 0],
        });
    });

    it('lets the survivor of one merge be absorbed by the next', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, FREE, 0, commit({ merges: [[1, 0], [0, 3]] }))).not.toBeNull();
        expect(table.groups.get(3)?.pieces).toEqual([0, 1, 3]);
        expect(table.order).toEqual([2, 3, 4, 5]);
    });

    it('raises only groups that still exist, in the order given', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, FREE, 0, commit({ merges: [[1, 0]], raised: [1, 4, 99, 0] }))?.raised)
            .toEqual([4, 0]);
        expect(table.order).toEqual([2, 3, 5, 4, 0]);
    });

    const REFUSED: [string, Partial<CommitMessage>, [number, number][]][] = [
        ['a transform for an unknown group', { groups: [[99, 0, 0, 0]] }, []],
        ['a merge of groups that share no mate pair', { merges: [[0, 2]] }, []],
        ['a merge from an unknown group', { merges: [[99, 0]] }, []],
        ['a merge into an unknown group', { merges: [[0, 99]] }, []],
        ['a merge of a group into itself', { merges: [[1, 1]] }, []],
        ['a merge that absorbs a group someone else holds', { merges: [[1, 0]] }, [[1, 1]]],
        ['a merge into a group someone else holds', { merges: [[1, 0]] }, [[0, 1]]],
        ['a second merge that is invalid', { groups: [[1, 5, 6, 0]], merges: [[1, 0], [0, 5]] }, []],
        ['a merge naming a group absorbed earlier in the commit', { merges: [[1, 0], [1, 2]] }, []],
    ];

    it.each(REFUSED)('refuses %s and leaves the table untouched', (_name, over, held) => {
        const { table, mates } = singles();
        const before = structuredClone(tableToWire(table));

        expect(applyCommit(table, mates, new Map(held), 0, commit(over))).toBeNull();
        expect(tableToWire(table)).toEqual(before);
    });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm test -- src/rooms/room-rules.test.ts`
Expected: FAIL, `applyCommit` is not exported.

- [ ] **Step 3: Implement `applyCommit`**

Check everything before changing anything. The merges are checked in order against the membership as the earlier merges of the same commit leave it. Then apply in this order: transforms, merges, raises. A merge keeps `into`'s pieces sorted ascending.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npm test -- src/rooms/room-rules.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): add the commit rule"
```

---

### Task 5: Room core: create, connect, ready

**Files:**
- Create: `src/rooms/server/room-core.ts`, `src/rooms/testing/fake-room-host.ts`
- Test: `src/rooms/server/room-core.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1 to 4.
- Produces in `room-core.ts`:

```ts
export interface SocketState {
    color: number;
    ready: boolean;
    at: number;
    n: number;
    holds: number[];
    left: boolean;
}

export interface RoomSocket {
    state(): SocketState | null;
    setState(state: SocketState): void;
    send(text: string): void;
    close(code: number, reason: string): void;
    lastPingAt(): number | null;
}

export type StorageKey = 'puzzle' | 'table';

export interface RoomHost {
    now(): number;
    sockets(): RoomSocket[];
    read(key: StorageKey): unknown;
    write(key: StorageKey, value: unknown): void;
    setAlarm(at: number): Promise<void>;
    deleteAll(): Promise<void>;
    log(line: RoomLogLine): void;
}

export interface RoomLogLine {
    event: 'create' | 'connect' | 'refuse' | 'close' | 'expire';
    room?: string;
    color?: number;
    reason?: string;
    error?: string;
}

export interface StoredPuzzle {
    room: string;
    key: string;
    definition: string;
    mates: MateGraph;
    digest: string;
}

export interface StoredTable {
    groups: WireGroup[];
    order: number[];
    lastCommitAt: number;
}

export class RoomCore {
    constructor(host: RoomHost);
    create(invite: RoomInvite, request: CreateRequest): Promise<boolean>;
    connect(invite: RoomInvite, accept: () => RoomSocket): Promise<CloseCode | null>;
    message(socket: RoomSocket, data: string | ArrayBuffer): void;
    closed(socket: RoomSocket): void;
    alarm(): Promise<void>;
}
```

  `host.sockets()` returns only sockets that are still open. `state()` returns a copy.
- Produces in `testing/fake-room-host.ts`:
  - `class FakeSocket implements RoomSocket` with `sent: ServerMessage[]` (each `send` parsed, ignored once closed), `take(): ServerMessage[]` (returns `sent` and empties it), `closedWith: { code: number; reason: string } | null` (set by the first `close`), `pingAt: number | null` (what `lastPingAt()` returns) and `hangUp(): void` (marks it closed with `{ code: 1000, reason: '' }`, as if the client closed it). `state` and `setState` copy with `structuredClone`.
  - `class FakeRoomHost implements RoomHost` with `time = 1_000_000`, `advance(ms: number): void`, `storage: Map<string, unknown>` (`read` and `write` copy with `structuredClone`), `writes` (count of `write` calls), `alarmAt: number | null`, `logs: RoomLogLine[]` (every line `log` received, in order), `all: FakeSocket[]`, `open(): FakeSocket` (creates and registers one) and `sockets()` returning the entries of `all` whose `closedWith` is `null`. `deleteAll` empties `storage` and clears `alarmAt`.

  A test rebuilds the object after an eviction with `new RoomCore(host)` on the same host.

**How `RoomCore` behaves** (Tasks 5 to 7 build this up; the "Protocol" section defines the messages):

- *Live sockets* are those from `host.sockets()` that have a state whose `left` is false. Holds, colors and players are read from their states on every call, never cached.
- The puzzle, its `MateIndex` and the `RoomTable` are loaded from storage on first use and kept on the core. The in-memory table carries the transforms of moves in flight; storage does not.
- `create`: if `puzzle` is already stored, logs `{ event: 'refuse', room, reason: 'exists' }` and returns `false`. Otherwise writes `puzzle` (the invite's `room` and `key`, the definition, the mates and `digestMateGraph(request.mates)`) and `table` (with `lastCommitAt: now`), sets the alarm to `now + ROOM_LIFETIME_MS`, logs `{ event: 'create', room }` and returns `true`.
- `connect`, in this order, never calling `accept` on a refusal:
  1. No stored puzzle: log `{ event: 'refuse', room, reason: 'unknown' }`, return `CLOSE.gone`.
  2. The invite's key is not the stored key: log that line with `reason: 'key'`, return `CLOSE.gone`. Two keys of equal length are compared over all their characters, without stopping at the first difference.
  3. `now >= lastCommitAt + ROOM_LIFETIME_MS`: expire the room (Task 7), return `CLOSE.gone`.
  4. Drop dead connections (Task 7).
  5. `MAX_PLAYERS` live sockets: log that line with `reason: 'full'`, return `CLOSE.full`.
  6. Call `accept()`, give the socket the state `{ color: <lowest free>, ready: false, at: now, n: 0, holds: [], left: false }`, log `{ event: 'connect', room, color }`, send `definition`, return `null`.
- In a log line, `room` is the invite's in `create` and `connect` and the stored puzzle's everywhere else. No line ever holds a key.
- `message`, in this order:
  1. No state, or `left`: return.
  2. No stored puzzle: `close(CLOSE.gone, 'gone')`, return.
  3. Record that this color was seen now (in memory).
  4. Count the message against the rate limit; over it, drop the socket with `CLOSE.tooFast`.
  5. Binary data, or `parseClientMessage` returns `null`: drop the socket with `CLOSE.invalid`.
  6. Drop dead connections.
  7. Anything but `ready` from a socket that is not ready: drop it with `CLOSE.invalid`.
  8. Handle the message.
- `ready`: set `ready`, send the snapshot, and if it was not ready before, send `joined` to the other live ready sockets.
- A snapshot for a socket is `{ t: 'snapshot', acked: state.n, ...tableToWire(table), holds, players, you: state.color }`, with `holds` sorted by group id and `players` the colors of the live ready sockets, ascending.
- *Dropping* a socket with a code: if its state is missing or `left`, do nothing. Otherwise store its state with `left: true`, `ready: false`, `holds: []`; if it held groups, store the table and send the others a `commit` with those groups' current transforms, no merges, no raises and `released` set to the held ids; if it was ready, send the others `left`; forget its rate and last-seen entries; log `{ event: 'close', room, color, reason }` with the code's `CLOSE_REASON`; close it with the code and that reason. `closed(socket)` does the same without closing, and its `reason` is `left`.

This task implements `create`, `connect` without its steps 3 and 4, steps 1, 2, 5, 7 and 8 of `message` for `ready`, the snapshot, and dropping (step 7 and the color-reuse test need it).

- [ ] **Step 1: Write `src/rooms/testing/fake-room-host.ts`** as described under Interfaces.

- [ ] **Step 2: Write the failing tests**

`src/rooms/server/room-core.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { CLOSE, ROOM_LIFETIME_MS, type ClientMessage, type MateGraph } from '../protocol.js';
import { FakeRoomHost, type FakeSocket } from '../testing/fake-room-host.js';
import { createRequest, gridMates, singlesTable } from '../testing/room-fixtures.js';
import { RoomCore } from './room-core.js';

const DIGEST = '2c9aafd63ada1283';
const TABLE = singlesTable(gridMates(3, 2));
const INVITE = { room: '0123456789abcdef', key: 'ab'.repeat(16) };

async function room(mates: MateGraph = gridMates(3, 2)) {
    const host = new FakeRoomHost();
    const core = new RoomCore(host);
    await core.create(INVITE, createRequest(mates));
    return { host, core };
}

async function connect(core: RoomCore, host: FakeRoomHost): Promise<FakeSocket> {
    let socket: FakeSocket | undefined;
    expect(await core.connect(INVITE, () => (socket = host.open()))).toBeNull();
    return socket!;
}

function send(core: RoomCore, socket: FakeSocket, message: ClientMessage): void {
    core.message(socket, JSON.stringify(message));
}

async function join(core: RoomCore, host: FakeRoomHost): Promise<FakeSocket> {
    const socket = await connect(core, host);
    send(core, socket, { t: 'ready' });
    for (const each of host.all) each.take();
    return socket;
}

describe('creating a room', () => {
    it('stores the puzzle and the table and arms the expiry alarm', async () => {
        const { host } = await room();

        expect(host.read('puzzle')).toEqual({
            ...INVITE,
            definition: 'definition-for-tests',
            mates: gridMates(3, 2),
            digest: DIGEST,
        });
        expect(host.read('table')).toEqual({ ...TABLE, lastCommitAt: host.time });
        expect(host.alarmAt).toBe(host.time + ROOM_LIFETIME_MS);
    });

    it('refuses to create over an existing room', async () => {
        const { host, core } = await room();
        const writes = host.writes;

        expect(await core.create(INVITE, createRequest(gridMates(2, 2)))).toBe(false);
        expect(host.writes).toBe(writes);
    });
});

describe('connecting', () => {
    it('refuses a room that was never created without accepting the socket', async () => {
        const host = new FakeRoomHost();

        expect(await new RoomCore(host).connect(INVITE, () => host.open())).toBe(CLOSE.gone);
        expect(host.all).toHaveLength(0);
    });

    it('refuses a wrong key exactly like a room that was never created', async () => {
        const { host, core } = await room();
        const wrong = ['', INVITE.key.slice(1), `${INVITE.key.slice(0, 31)}0`, INVITE.key.toUpperCase()];

        for (const key of wrong) {
            expect(await core.connect({ ...INVITE, key }, () => host.open())).toBe(CLOSE.gone);
        }
        expect(host.all).toHaveLength(0);
    });

    it('sends the definition and its digest, and keeps the connection state on the socket', async () => {
        const { host, core } = await room();
        const socket = await connect(core, host);

        expect(socket.take()).toEqual([{ t: 'definition', definition: 'definition-for-tests', digest: DIGEST }]);
        expect(socket.state()).toEqual({ color: 0, ready: false, at: host.time, n: 0, holds: [], left: false });
    });

    it('answers ready with a snapshot and tells the others', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await connect(core, host);
        b.take();

        send(core, b, { t: 'ready' });

        expect(b.take()).toEqual([{ t: 'snapshot', acked: 0, ...TABLE, holds: [], players: [0, 1], you: 1 }]);
        expect(a.take()).toEqual([{ t: 'joined', color: 1 }]);
    });

    it('answers a repeated ready with a fresh snapshot and no second announcement', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        send(core, b, { t: 'ready' });

        expect(b.take()).toEqual([expect.objectContaining({ t: 'snapshot', you: 1 })]);
        expect(a.take()).toEqual([]);
    });

    it('gives each connection the lowest free color and reuses one that was given up', async () => {
        const { host, core } = await room();
        const color = async () => (await join(core, host)).state()?.color;
        expect([await color(), await color(), await color()]).toEqual([0, 1, 2]);

        host.all[1].hangUp();
        core.closed(host.all[1]);

        expect(await color()).toBe(1);
    });

    it('turns the ninth connection away, counting the ones that have not sent ready', async () => {
        const { host, core } = await room();
        for (let i = 0; i < 8; i++) await connect(core, host);

        expect(await core.connect(INVITE, () => host.open())).toBe(CLOSE.full);
        expect(host.all).toHaveLength(8);
        expect(host.logs.slice(-1)).toEqual([{ event: 'refuse', room: INVITE.room, reason: 'full' }]);
    });

    it('closes a connection that sends an operation before ready', async () => {
        const { host, core } = await room();
        const socket = await connect(core, host);

        send(core, socket, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(socket.closedWith).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
    });

    it('serves a new connection from storage after the object was rebuilt', async () => {
        const { host, core } = await room();
        await join(core, host);
        const rebuilt = new RoomCore(host);

        const b = await connect(rebuilt, host);
        send(rebuilt, b, { t: 'ready' });

        expect(b.take()).toEqual([
            { t: 'definition', definition: 'definition-for-tests', digest: DIGEST },
            { t: 'snapshot', acked: 0, ...TABLE, holds: [], players: [0, 1], you: 1 },
        ]);
    });
});

describe('the log', () => {
    it('records the create and each connect by room id', async () => {
        const { host, core } = await room();
        await connect(core, host);

        expect(host.logs).toEqual([
            { event: 'create', room: INVITE.room },
            { event: 'connect', room: INVITE.room, color: 0 },
        ]);
    });

    it('records why a request was refused, and never a key', async () => {
        const { host, core } = await room();
        const empty = new FakeRoomHost();
        const wrong = { ...INVITE, key: 'cd'.repeat(16) };

        await core.create(INVITE, createRequest());
        await core.connect(wrong, () => host.open());
        await new RoomCore(empty).connect(INVITE, () => empty.open());

        expect(host.logs.slice(1)).toEqual([
            { event: 'refuse', room: INVITE.room, reason: 'exists' },
            { event: 'refuse', room: INVITE.room, reason: 'key' },
        ]);
        expect(empty.logs).toEqual([{ event: 'refuse', room: INVITE.room, reason: 'unknown' }]);
        const text = JSON.stringify([...host.logs, ...empty.logs]);
        expect(text).not.toContain(INVITE.key);
        expect(text).not.toContain(wrong.key);
    });
});
```

- [ ] **Step 3: Run the tests to see them fail**

Run: `npm test -- src/rooms/server/room-core.test.ts`
Expected: FAIL, `room-core.js` cannot be resolved.

- [ ] **Step 4: Implement `src/rooms/server/room-core.ts`** for the part of the behavior this task covers.

Build the in-memory table from storage with `parseTable`; a stored table it rejects is treated as no room.

- [ ] **Step 5: Run the tests to see them pass**

Run: `npm test -- src/rooms/server/room-core.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): add the room core with create, connect and snapshot"
```

---

### Task 6: Room core: grab, move, commit

**Files:**
- Modify: `src/rooms/server/room-core.ts`, `src/rooms/server/room-core.test.ts`

**Interfaces:**
- Consumes: `applyGrab`, `applyMove`, `applyCommit` from `room-rules.ts`; `RoomCore` and the fakes from Task 5.
- Produces: step 3 of `message` and its handling of `grab`, `move` and `commit`.

How the three are handled, beyond the "Operations" table:

- A color's *last seen* time is the latest of its state's `at`, its `lastPingAt()` and the in-memory time of its last message. The `stale` set passed to `applyGrab` holds every other live color last seen more than `STALE_HOLD_MS` ago.
- `grab`: on `null`, store `n` in the sender's state and send it a snapshot. Otherwise add the granted groups to the sender's holds and store `n`; remove each taken group from its previous holder's state; send the others `grab` if anything was granted; send each previous holder a snapshot; send the sender `ack`.
- `move`: send the others `move` if `applyMove` accepted anything. No state or storage change.
- `commit`: on `null`, store `n`, release the sender's holds as dropping does (store the table and send the others a releasing `commit`, both only if it held something) and send the sender a snapshot. Otherwise empty the sender's holds and store `n`, write `table` with `lastCommitAt: now`, send the others `commit` with `released` set to the ids the sender held, and send the sender `ack`.

- [ ] **Step 1: Write the failing tests**

Add to `src/rooms/server/room-core.test.ts` (extend the imports with `STALE_HOLD_MS`):

```ts
describe('grab', () => {
    it('acknowledges the sender and tells the others who holds what', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });

        expect(a.take()).toEqual([{ t: 'ack', n: 1, skipped: [] }]);
        expect(b.take()).toEqual([{ t: 'grab', by: 0, groups: [1], raised: [1] }]);
        expect(a.state()?.holds).toEqual([1]);
    });

    it('skips a group someone else holds and relays nothing', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });
        a.take();
        b.take();

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [1] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] }]);
        expect(a.take()).toEqual([]);
        expect(b.state()?.holds).toEqual([]);
    });

    it('answers a grab of an unknown group with a snapshot carrying its number', async () => {
        const { host, core } = await room();
        const a = await join(core, host);

        send(core, a, { t: 'grab', n: 4, groups: [99], raised: [] });

        expect(a.take()).toEqual([expect.objectContaining({ t: 'snapshot', acked: 4, holds: [] })]);
    });

    it('shows the holds and the raised order to a player who joins later', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });

        const c = await connect(core, host);
        c.take();
        send(core, c, { t: 'ready' });

        expect(c.take()).toEqual([expect.objectContaining({ t: 'snapshot', holds: [[1, 0]], order: [0, 2, 3, 4, 5, 1] })]);
    });
});

describe('move', () => {
    it('relays a held group to the others without storing anything', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        a.take();
        b.take();
        const writes = host.writes;

        send(core, a, { t: 'move', groups: [[1, 55, 66, 90]] });

        expect(b.take()).toEqual([{ t: 'move', groups: [[1, 55, 66, 90]] }]);
        expect(a.take()).toEqual([]);
        expect(host.writes).toBe(writes);
    });

    it('relays nothing for a group the sender does not hold', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        send(core, a, { t: 'move', groups: [[1, 55, 66, 90]] });

        expect(b.take()).toEqual([]);
    });
});

describe('commit', () => {
    it('stores once, releases the holds, relays and acknowledges', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [1] });
        a.take();
        b.take();
        const writes = host.writes;

        send(core, a, { t: 'commit', n: 2, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] });

        expect(a.take()).toEqual([{ t: 'ack', n: 2, skipped: [] }]);
        expect(b.take()).toEqual([{ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [1] }]);
        expect(host.writes).toBe(writes + 1);
        expect(host.read('table')).toEqual({
            groups: [[0, 0, 0, 0, [0, 1]], [2, 20, 0, 0, [2]], [3, 30, 0, 0, [3]], [4, 40, 0, 0, [4]], [5, 50, 0, 0, [5]]],
            order: [2, 3, 4, 5, 0],
            lastCommitAt: host.time,
        });
        expect(a.state()).toMatchObject({ holds: [], n: 2 });
    });

    it('refuses an invalid merge, releases the holds where they stood and sends a snapshot', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        send(core, a, { t: 'move', groups: [[1, 5, 6, 0]] });
        a.take();
        b.take();

        send(core, a, { t: 'commit', n: 2, groups: [[1, 7, 8, 0]], merges: [[1, 5]], raised: [] });

        expect(a.take()).toEqual([expect.objectContaining({ t: 'snapshot', acked: 2, holds: [] })]);
        expect(b.take()).toEqual([{ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [], raised: [], released: [1] }]);
        expect(host.read('table')).toMatchObject({ groups: expect.arrayContaining([[1, 5, 6, 0, [1]]]) });
    });

    it('tells the sender which groups it skipped and the others only what was applied', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, b, { t: 'grab', n: 1, groups: [2], raised: [] });
        a.take();
        b.take();

        send(core, a, { t: 'commit', n: 1, groups: [[2, 7, 8, 0], [3, 1, 1, 0]], merges: [], raised: [] });

        expect(a.take()).toEqual([{ t: 'ack', n: 1, skipped: [[2, 20, 0, 0]] }]);
        expect(b.take()).toEqual([{ t: 'commit', by: 0, groups: [[3, 1, 1, 0]], merges: [], raised: [], released: [] }]);
    });
});

describe('a hold whose holder went quiet', () => {
    it('can be taken after 15 s, and the previous holder is told', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        a.take();
        b.take();
        host.advance(STALE_HOLD_MS + 1);

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [1] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [] }]);
        expect(a.take()).toEqual([
            { t: 'grab', by: 1, groups: [1], raised: [1] },
            expect.objectContaining({ t: 'snapshot', holds: [[1, 1]] }),
        ]);
        expect(a.state()?.holds).toEqual([]);
    });

    it('stays with a holder whose pings keep arriving', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        host.advance(STALE_HOLD_MS + 1);
        a.pingAt = host.time - 1_000;
        b.take();

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] }]);
    });

    it('stays with a holder that keeps sending moves', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        host.advance(10_000);
        send(core, a, { t: 'move', groups: [[1, 11, 0, 0]] });
        host.advance(10_000);
        b.take();

        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [] });

        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 11, 0, 0]] }]);
    });
});

describe('eviction mid-hold', () => {
    it('keeps the hold, relays the next move and lands the commit on a rebuilt object', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        send(core, a, { t: 'move', groups: [[1, 55, 66, 0]] });
        a.take();
        b.take();
        const rebuilt = new RoomCore(host);

        send(rebuilt, b, { t: 'grab', n: 1, groups: [1], raised: [] });
        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] }]);

        send(rebuilt, a, { t: 'move', groups: [[1, 60, 70, 0]] });
        expect(b.take()).toEqual([{ t: 'move', groups: [[1, 60, 70, 0]] }]);

        send(rebuilt, a, { t: 'commit', n: 2, groups: [[1, 60, 70, 0]], merges: [], raised: [] });
        expect(a.take()).toEqual([{ t: 'ack', n: 2, skipped: [] }]);
        expect(host.read('table')).toMatchObject({ groups: expect.arrayContaining([[1, 60, 70, 0, [1]]]) });
    });
});
```

The skipped transform after the rebuild is `[1, 10, 0, 0]`, not the moved one: the in-flight transform is lost with the object, as the spec's state table says, until the holder's next move.

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm test -- src/rooms/server/room-core.test.ts`
Expected: FAIL in the new `describe` blocks; the Task 5 tests still pass.

- [ ] **Step 3: Implement the three operations** in `room-core.ts`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npm test -- src/rooms/server/room-core.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): referee grabs, moves and commits in the room core"
```

---

### Task 7: Room core: leaving, dead connections, abuse, expiry

**Files:**
- Modify: `src/rooms/server/room-core.ts`, `src/rooms/server/room-core.test.ts`

**Interfaces:**
- Produces: steps 4 and 6 of `message`, steps 3 and 4 of `connect`, and `alarm`.

- *Sweep:* drop, with `CLOSE.timeout`, every live socket last seen more than `DEAD_CONNECTION_MS` ago. Step 3 of `message` runs before it, so the sender of the current message is never swept.
- *Rate:* per color, in memory: a window start and a count. A message `RATE_WINDOW_MS` or more after the window start begins a new window. The message that makes the count exceed `RATE_LIMIT` drops the socket.
- `alarm`: with no stored table, return. If `now < lastCommitAt + ROOM_LIFETIME_MS`, set the alarm to that time. Otherwise expire the room.
- *Expiring:* log `{ event: 'expire', room }`, close every socket from `host.sockets()` with `CLOSE.gone` (these closes write no `close` line), call `deleteAll()`, forget the cached puzzle and table.

- [ ] **Step 1: Write the failing tests**

Add to `src/rooms/server/room-core.test.ts` (extend the imports with `DEAD_CONNECTION_MS`, `RATE_LIMIT` and `RATE_WINDOW_MS`):

```ts
describe('leaving', () => {
    it('releases the holds where they last stood and tells the others once', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        send(core, a, { t: 'move', groups: [[1, 55, 66, 0]] });
        b.take();
        const writes = host.writes;

        a.hangUp();
        core.closed(a);
        core.closed(a);

        expect(b.take()).toEqual([
            { t: 'commit', by: 0, groups: [[1, 55, 66, 0]], merges: [], raised: [], released: [1] },
            { t: 'left', color: 0 },
        ]);
        expect(host.writes).toBe(writes + 1);
        expect(host.read('table')).toMatchObject({ groups: expect.arrayContaining([[1, 55, 66, 0, [1]]]) });
    });

    it('says nothing when a connection that never sent ready leaves', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await connect(core, host);

        b.hangUp();
        core.closed(b);

        expect(a.take()).toEqual([]);
    });

    it('logs how each connection ended', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        a.hangUp();
        core.closed(a);
        core.message(b, 'not json');

        expect(host.logs.slice(-2)).toEqual([
            { event: 'close', room: INVITE.room, color: 0, reason: 'left' },
            { event: 'close', room: INVITE.room, color: 1, reason: 'invalid' },
        ]);
    });
});

describe('a connection that vanished', () => {
    it('is dropped after 30 s of silence when anyone else sends a message', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });
        b.take();
        host.advance(DEAD_CONNECTION_MS + 1);

        send(core, b, { t: 'ready' });

        expect(a.closedWith).toEqual({ code: CLOSE.timeout, reason: 'timeout' });
        expect(b.take()).toEqual([
            { t: 'commit', by: 0, groups: [[1, 10, 0, 0]], merges: [], raised: [], released: [1] },
            { t: 'left', color: 0 },
            expect.objectContaining({ t: 'snapshot', players: [1], holds: [] }),
        ]);
    });

    it('is dropped when a new connection arrives, which takes its place', async () => {
        const { host, core } = await room();
        for (let i = 0; i < 8; i++) await join(core, host);
        host.advance(DEAD_CONNECTION_MS + 1);
        for (const socket of host.all.slice(1)) socket.pingAt = host.time;

        const ninth = await connect(core, host);

        expect(host.all[0].closedWith).toEqual({ code: CLOSE.timeout, reason: 'timeout' });
        expect(ninth.state()?.color).toBe(0);
    });

    it('stays while its pings keep arriving', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        host.advance(20_000);
        a.pingAt = host.time;
        host.advance(20_000);

        send(core, b, { t: 'ready' });

        expect(a.closedWith).toBeNull();
    });
});

describe('abuse', () => {
    it('closes a connection that sends more than 60 messages in 2 s and releases its holds', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);
        send(core, a, { t: 'grab', n: 1, groups: [1], raised: [] });

        for (let i = 0; i < RATE_LIMIT; i++) send(core, a, { t: 'move', groups: [[1, i, 0, 0]] });

        expect(a.closedWith).toEqual({ code: CLOSE.tooFast, reason: 'too-fast' });
        expect(b.take().slice(-2)).toEqual([
            expect.objectContaining({ t: 'commit', by: 0, released: [1] }),
            { t: 'left', color: 0 },
        ]);
    });

    it('lets a connection carry on once the window has passed', async () => {
        const { host, core } = await room();
        const a = await join(core, host);

        for (let i = 0; i < RATE_LIMIT - 5; i++) send(core, a, { t: 'ready' });
        host.advance(RATE_WINDOW_MS);
        for (let i = 0; i < RATE_LIMIT - 5; i++) send(core, a, { t: 'ready' });

        expect(a.closedWith).toBeNull();
    });

    const HOSTILE: [string, string | ArrayBuffer][] = [
        ['a binary frame', new ArrayBuffer(8)],
        ['text that is not JSON', '{'],
        ['an unknown message', '{"t":"keepalive"}'],
        ['a number too large to be finite', '{"t":"move","groups":[[1,1e400,0,0]]}'],
    ];

    it.each(HOSTILE)('closes only the sender of %s', async (_name, frame) => {
        const { host, core } = await room();
        const a = await join(core, host);
        const b = await join(core, host);

        core.message(a, frame);

        expect(a.closedWith).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
        b.take();
        send(core, b, { t: 'grab', n: 1, groups: [1], raised: [] });
        expect(b.take()).toEqual([{ t: 'ack', n: 1, skipped: [] }]);
    });
});

describe('expiry', () => {
    const DAY = 24 * 60 * 60 * 1000;

    it('re-arms the alarm when there was a commit since it was set', async () => {
        const { host, core } = await room();
        const created = host.time;
        const a = await join(core, host);
        host.advance(10 * DAY);
        send(core, a, { t: 'commit', n: 1, groups: [[1, 5, 6, 0]], merges: [], raised: [] });
        host.advance(20 * DAY);

        await core.alarm();

        expect(host.alarmAt).toBe(created + 10 * DAY + ROOM_LIFETIME_MS);
        expect(host.read('puzzle')).toBeDefined();
    });

    it('deletes everything and closes the sockets 30 days after the last commit', async () => {
        const { host, core } = await room();
        const a = await join(core, host);
        host.advance(ROOM_LIFETIME_MS);

        await core.alarm();

        expect(a.closedWith).toEqual({ code: CLOSE.gone, reason: 'gone' });
        expect(host.storage.size).toBe(0);
        expect(host.alarmAt).toBeNull();
        expect(host.logs.slice(-1)).toEqual([{ event: 'expire', room: INVITE.room }]);
        expect(await core.connect(INVITE, () => host.open())).toBe(CLOSE.gone);
    });

    it('treats a room past its lifetime as gone even if the alarm never ran', async () => {
        const { host, core } = await room();
        host.advance(ROOM_LIFETIME_MS);

        expect(await core.connect(INVITE, () => host.open())).toBe(CLOSE.gone);
        expect(host.storage.size).toBe(0);
    });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm test -- src/rooms/server/room-core.test.ts`
Expected: FAIL in the new `describe` blocks; the earlier tests still pass.

- [ ] **Step 3: Implement the sweep, the rate limit and `alarm`** in `room-core.ts`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npm test -- src/rooms/server/room-core.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): drop dead and abusive connections and expire rooms"
```

---

### Task 8: Daily budget and request rules

**Files:**
- Create: `src/rooms/server/room-budget.ts`, `src/rooms/server/request-rules.ts`
- Test: `src/rooms/server/room-budget.test.ts`, `src/rooms/server/request-rules.test.ts`

**Interfaces:**
- Produces in `room-budget.ts`:

```ts
export const DAILY_BUDGET = 10_000;
export const CREATES_PER_ADDRESS = 10;
export const ADDRESS_WINDOW_MS = 600_000;

export type SpendKind = 'create' | 'connect';
export type SpendResult = 'ok' | 'closed-today' | 'too-many';

export interface BudgetStore {
    read(): { day: number; used: number } | null;
    write(day: number, used: number): void;
}

export class RoomBudgetCore {
    constructor(store: BudgetStore, now: () => number);
    spend(kind: SpendKind, address: string | null): SpendResult;
}
```

- Produces in `request-rules.ts`:
  - `ALLOWED_ORIGINS: readonly string[]`, exactly `['https://puzzlewise.github.io']`
  - `isAllowedOrigin(origin: string | null): boolean`
  - `type Route = { kind: 'create' } | { kind: 'socket'; room: string }`
  - `matchRoute(method: string, pathname: string): Route | null`

- [ ] **Step 1: Write the failing tests**

`src/rooms/server/room-budget.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { ADDRESS_WINDOW_MS, CREATES_PER_ADDRESS, DAILY_BUDGET, RoomBudgetCore } from './room-budget.js';

const DAY_MS = 86_400_000;

function budget() {
    let row: { day: number; used: number } | null = null;
    let writes = 0;
    let now = Date.UTC(2026, 11, 27, 12);
    const core = new RoomBudgetCore(
        { read: () => row, write: (day, used) => { row = { day, used }; writes += 1; } },
        () => now,
    );
    return {
        core,
        used: () => row?.used ?? 0,
        writes: () => writes,
        seed: (used: number) => { row = { day: Math.floor(now / DAY_MS), used }; },
        advance: (ms: number) => { now += ms; },
    };
}

describe('the daily budget', () => {
    it('counts each accepted create and connect', () => {
        const b = budget();

        expect(b.core.spend('connect', '203.0.113.1')).toBe('ok');
        expect(b.core.spend('create', '203.0.113.1')).toBe('ok');
        expect(b.used()).toBe(2);
    });

    it('closes at the budget for the rest of the UTC day without writing, and reopens the next day', () => {
        const b = budget();
        b.seed(DAILY_BUDGET - 1);

        expect(b.core.spend('connect', null)).toBe('ok');
        const writes = b.writes();
        expect(b.core.spend('connect', null)).toBe('closed-today');
        expect(b.core.spend('create', null)).toBe('closed-today');
        expect(b.writes()).toBe(writes);

        b.advance(DAY_MS);
        expect(b.core.spend('connect', null)).toBe('ok');
        expect(b.used()).toBe(1);
    });
});

describe('the creation limit per address', () => {
    it('refuses the eleventh create without spending, and forgets after the window', () => {
        const b = budget();
        for (let i = 0; i < CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', '203.0.113.1')).toBe('ok');

        expect(b.core.spend('create', '203.0.113.1')).toBe('too-many');
        expect(b.used()).toBe(CREATES_PER_ADDRESS);
        expect(b.core.spend('create', '203.0.113.2')).toBe('ok');
        expect(b.core.spend('connect', '203.0.113.1')).toBe('ok');

        b.advance(ADDRESS_WINDOW_MS + 1);
        expect(b.core.spend('create', '203.0.113.1')).toBe('ok');
    });

    it('does not count a create refused for the day against the address', () => {
        const b = budget();
        b.seed(DAILY_BUDGET);

        for (let i = 0; i <= CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', '203.0.113.1')).toBe('closed-today');
    });

    it('does not apply when the address is unknown', () => {
        const b = budget();

        for (let i = 0; i <= CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', null)).toBe('ok');
    });
});
```

`src/rooms/server/request-rules.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { isAllowedOrigin, matchRoute } from './request-rules.js';

const ROOM = '0123456789abcdef';

describe('isAllowedOrigin', () => {
    it.each([
        'https://puzzlewise.github.io',
        'http://localhost:5173',
        'http://127.0.0.1:4173',
        'http://192.168.1.20:5173',
        'http://10.0.0.5:5173',
        'http://172.20.1.1:5173',
    ])('allows %s', (origin) => {
        expect(isAllowedOrigin(origin)).toBe(true);
    });

    it.each([
        null,
        '',
        'null',
        'not a url',
        'https://adrianschmidt.github.io',
        'https://puzzlewise.github.io.evil.example',
        'http://puzzlewise.github.io',
        'https://localhost:5173',
        'http://172.32.0.1:5173',
        'http://example.com',
    ])('refuses %s', (origin) => {
        expect(isAllowedOrigin(origin)).toBe(false);
    });
});

describe('matchRoute', () => {
    it('routes room creation and the room socket', () => {
        expect(matchRoute('POST', '/rooms')).toEqual({ kind: 'create' });
        expect(matchRoute('GET', `/rooms/${ROOM}/socket`)).toEqual({ kind: 'socket', room: ROOM });
    });

    it.each([
        ['GET', '/rooms'],
        ['POST', '/rooms/'],
        ['POST', `/rooms/${ROOM}/socket`],
        ['GET', '/rooms/short/socket'],
        ['GET', `/rooms/${ROOM}${ROOM}/socket`],
        ['GET', `/rooms/${ROOM.toUpperCase()}/socket`],
        ['GET', `/rooms/${ROOM}/socket/`],
        ['GET', `/rooms/${ROOM}`],
        ['GET', '/'],
    ])('has no route for %s %s', (method, pathname) => {
        expect(matchRoute(method, pathname)).toBeNull();
    });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm test -- src/rooms/server/room-budget.test.ts src/rooms/server/request-rules.test.ts`
Expected: FAIL, the two modules cannot be resolved.

- [ ] **Step 3: Implement `room-budget.ts`**

`spend` in this order: for a `create` with an address, answer `too-many` if that address already has `CREATES_PER_ADDRESS` accepted creates within the last `ADDRESS_WINDOW_MS`; read the row and take `used` as 0 unless its `day` is today (`Math.floor(now / 86_400_000)`); answer `closed-today` at `DAILY_BUDGET`; otherwise write `used + 1`, remember the create's time for the address, answer `ok`. Addresses live in a `Map` on the object, and entries older than the window are removed whenever it is consulted, so it never holds more than ten minutes of creates.

- [ ] **Step 4: Implement `request-rules.ts`**

`isAllowedOrigin` is the image proxy's rule (`src/worker/image-proxy.ts`): an exact match in `ALLOWED_ORIGINS`, or an `http:` URL whose hostname matches the proxy's `DEV_HOSTNAME` pattern. Copy the pattern; the island rule forbids importing it.

- [ ] **Step 5: Run the tests to see them pass**

Run: `npm test -- src/rooms/server/room-budget.test.ts src/rooms/server/request-rules.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/rooms
git commit -m "feat(rooms): add the daily budget and the request rules"
```

---

### Task 9: The Worker, its config and a first run on workerd

**Files:**
- Create: `src/rooms/server/cloudflare-workers.d.ts`, `src/rooms/server/room-log.ts`, `src/rooms/server/room-object.ts`, `src/rooms/server/budget-object.ts`, `src/rooms/server/rooms-worker.ts`, `wrangler.rooms.jsonc`, `src/rooms/testing/room-test-client.ts`
- Modify: `.oxlintrc.jsonc`, `src/lint-config.test.ts`
- Test: `src/rooms/server/rooms-worker.test.ts`

**Interfaces:**
- Consumes: `RoomCore`, `RoomHost`, `RoomSocket`, `SocketState`, `RoomLogLine`; `RoomBudgetCore`; `isAllowedOrigin`, `matchRoute`; `parseCreateRequest`; the protocol constants.
- Produces: the Worker's default export and the classes `Room` and `RoomBudget`, re-exported from `rooms-worker.ts` under those names.
- Produces in `room-log.ts`: `writeLog(line: RoomLogLine): void`.
- Produces in `testing/room-test-client.ts`:

```ts
export interface TestClient {
    next(): Promise<ServerMessage>;
    send(message: ClientMessage): void;
    sendRaw(frame: string | ArrayBuffer): void;
    ping(): Promise<void>;
    closed(): Promise<{ code: number; reason: string }>;
    close(): void;
}

export function createRoom(
    base: URL,
    body: unknown,
    options?: { origin?: string | null; address?: string },
): Promise<Response>;

export function openClient(
    base: URL,
    invite: RoomInvite,
    options?: { origin?: string; version?: number },
): Promise<TestClient>;

export function joinRoom(base: URL, invite: RoomInvite): Promise<{
    client: TestClient;
    definition: Extract<ServerMessage, { t: 'definition' }>;
    snapshot: Extract<ServerMessage, { t: 'snapshot' }>;
}>;
```

- [ ] **Step 1: Write `src/rooms/server/cloudflare-workers.d.ts`**

The repo has no Cloudflare type package in its tsconfig, and adding one would pull the Worker out of the app's type and lint universe. This file declares what the shells use and nothing more:

```ts
declare module 'cloudflare:workers' {
    export interface HibernatableSocket {
        readonly readyState: number;
        accept(): void;
        send(message: string): void;
        close(code?: number, reason?: string): void;
        serializeAttachment(value: unknown): void;
        deserializeAttachment(): unknown;
    }

    export interface DurableObjectState {
        readonly storage: {
            readonly kv: {
                get(key: string): unknown;
                put(key: string, value: unknown): void;
            };
            readonly sql: {
                exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
            };
            setAlarm(at: number): Promise<void>;
            deleteAll(): Promise<void>;
        };
        acceptWebSocket(socket: HibernatableSocket): void;
        getWebSockets(): HibernatableSocket[];
        setWebSocketAutoResponse(pair: unknown): void;
        getWebSocketAutoResponseTimestamp(socket: HibernatableSocket): Date | null;
    }

    export abstract class DurableObject<Env = unknown> {
        protected readonly ctx: DurableObjectState;
        protected readonly env: Env;
        constructor(ctx: DurableObjectState, env: Env);
    }
}
```

The two globals the shells need are declared where they are used:

```ts
declare const WebSocketPair: new () => { 0: WebSocket; 1: HibernatableSocket };
declare const WebSocketRequestResponsePair: new (request: string, response: string) => unknown;
```

- [ ] **Step 2: Write `wrangler.rooms.jsonc`**

```jsonc
{
    "$schema": "node_modules/wrangler/config-schema.json",
    "name": "puzzle-rooms",
    "main": "src/rooms/server/rooms-worker.ts",
    "compatibility_date": "2026-12-01",
    "durable_objects": {
        "bindings": [
            { "name": "ROOMS", "class_name": "Room" },
            { "name": "BUDGET", "class_name": "RoomBudget" }
        ]
    },
    "exports": {
        "Room": { "type": "durable-object", "storage": "sqlite" },
        "RoomBudget": { "type": "durable-object", "storage": "sqlite" }
    },

    // A var, not code, because local workerd throws on jurisdiction(): tests
    // and local runs override this with a value other than "eu".
    "vars": { "ROOM_JURISDICTION": "eu" },

    // Cloudflare's own per-invocation logs are off: they hold each request's
    // headers, client address included, and may count every socket message,
    // against a daily log allowance the image proxy shares. What is stored is
    // what src/rooms/server/room-log.ts prints.
    "observability": { "logs": { "enabled": true, "invocation_logs": false } }
}
```

- [ ] **Step 3: Write `src/rooms/testing/room-test-client.ts`**

- `createRoom` POSTs to `/rooms` on `base` with `content-type: text/plain`. The body is sent as is when it is a string, otherwise as JSON. `Origin` defaults to `http://localhost:5173`; `null` sends none. `CF-Connecting-IP` is sent only when `address` is given, because Cloudflare rejects a request that brings its own.
- `openClient` opens `/rooms/<invite.room>/socket?v=<version>&key=<invite.key>` (the version defaults to `PROTOCOL_VERSION`) with `ws:` for an `http:` base and `wss:` for `https:`, passing `{ headers: { Origin } }` as the constructor's second argument (cast the constructor; the DOM type does not know it). It resolves once the socket is open and rejects if the socket fails before opening.
- `next()` resolves with the next JSON frame, in arrival order, and rejects after 3,000 ms. `pong` frames are not JSON frames: `ping()` sends `ping` and resolves when `pong` arrives.
- `closed()` resolves with the close code and reason, also when the close happened before the call.
- `joinRoom` opens a client, takes `definition`, sends `ready` and takes `snapshot`.

- [ ] **Step 4: Write the failing harness tests**

`src/rooms/server/rooms-worker.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';
import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomInvite } from '../protocol.js';
import { createRequest, gridMates, singlesTable } from '../testing/room-fixtures.js';
import { createRoom, joinRoom } from '../testing/room-test-client.js';

let server: ReturnType<typeof createTestHarness>;
let base: URL;

beforeAll(async () => {
    server = createTestHarness({
        workers: [{ configPath: 'wrangler.rooms.jsonc', vars: { ROOM_JURISDICTION: 'none' } }],
    });
    base = new URL((await server.listen()).url);
}, 30_000);

afterAll(async () => {
    await server.close();
});

describe('the room Worker on workerd', () => {
    it('creates a room and serves it to a joining client', async () => {
        const response = await createRoom(base, createRequest());

        expect(response.status).toBe(201);
        expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
        expect(response.headers.get('cache-control')).toBe('no-store');
        const invite = (await response.json()) as RoomInvite;
        expect(invite.room).toMatch(ROOM_ID_PATTERN);
        expect(invite.key).toMatch(ROOM_KEY_PATTERN);

        const { client, definition, snapshot } = await joinRoom(base, invite);
        expect(definition).toEqual({ t: 'definition', definition: 'definition-for-tests', digest: '2c9aafd63ada1283' });
        expect(snapshot).toEqual({
            t: 'snapshot',
            acked: 0,
            ...singlesTable(gridMates(3, 2)),
            holds: [],
            players: [0],
            you: 0,
        });
        client.close();
    });

    it('refuses a create from an origin that is not allowed', async () => {
        const response = await createRoom(base, createRequest(), { origin: 'https://example.com' });

        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: 'origin' });
        expect(response.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('answers 404 for a path it does not serve', async () => {
        const response = await fetch(new URL('/nope', base), { headers: { Origin: 'http://localhost:5173' } });

        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: 'not-found' });
    });
});
```

- [ ] **Step 5: Run the tests to see them fail**

Run: `npm test -- src/rooms/server/rooms-worker.test.ts`
Expected: FAIL in `beforeAll`: the Worker entry does not exist.

- [ ] **Step 6: Write `src/rooms/server/room-log.ts` and let it print**

```ts
import type { RoomLogLine } from './room-core.js';

export function writeLog(line: RoomLogLine): void {
    console.log(line);
}
```

Cloudflare stores an object passed to `console.log` as queryable fields. This is the room server's only `console` call, and `no-console` is strict for source, so the file joins that rule's override. In `.oxlintrc.jsonc`, the override entry becomes:

```jsonc
        {
            // 30 of 31 hits are console stubs and spies in tests; the last is
            // diagnostics.ts, where console output is the feature. room-log.ts
            // is the room server's log writer: Cloudflare stores what it
            // prints. Source keeps a strict global no-console.
            "files": ["**/*.test.ts", "src/diagnostics.ts", "src/rooms/server/room-log.ts"],
            "rules": { "no-console": "off" }
        },
```

In `src/lint-config.test.ts`, the test "keeps the two exemptions in separate overrides entries" pins that entry's `files`. Change its expectation to `['**/*.test.ts', 'src/diagnostics.ts', 'src/rooms/server/room-log.ts']` and nothing else in that file.

- [ ] **Step 7: Write `src/rooms/server/budget-object.ts`**

`RoomBudget extends DurableObject` and exposes one RPC method, `spend(kind: SpendKind, address: string | null): SpendResult`, backed by one `RoomBudgetCore` per instance. Its store is a single-row table created on first use:

```sql
CREATE TABLE IF NOT EXISTS spent (id INTEGER PRIMARY KEY CHECK (id = 0), day INTEGER NOT NULL, used INTEGER NOT NULL)
```

`write` is `INSERT OR REPLACE INTO spent (id, day, used) VALUES (0, ?, ?)`. `read` queries the row on every `spend`; the count is never cached on the object, so a row changed from outside (as the Task 10 test does) takes effect at once.

- [ ] **Step 8: Write `src/rooms/server/room-object.ts`**

`Room extends DurableObject`. Its constructor sets `ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))` and builds one `RoomCore` over a host made from `ctx`:

- `now` is `Date.now()`. `read` and `write` are `ctx.storage.kv.get` and `put`. `setAlarm` and `deleteAll` are the storage's. `log` is `writeLog`.
- `sockets()` wraps each socket of `ctx.getWebSockets()` whose `readyState` is 1.
- A wrapped socket's `state()` is `deserializeAttachment()` or `null`; `setState` is `serializeAttachment`; `lastPingAt()` is the time of `ctx.getWebSocketAutoResponseTimestamp(socket)` or `null`. `send`, `close` and `setState` swallow an exception, because a socket can die at any moment.

The class has:

- `create(invite: RoomInvite, request: CreateRequest): Promise<boolean>`, an RPC method that calls the core.
- `fetch(request)`: builds the invite from the URL (`room` from the path through `matchRoute`, `key` from the query, the empty string when absent), creates a `WebSocketPair` and calls `core.connect` with the invite and a callback that runs `ctx.acceptWebSocket(pair[1])` and returns the wrapped socket. On a refusal it answers `Response.json({ refuse: code }, { status: 409 })` and never touches the pair again. Otherwise it answers `new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit)`.
- `webSocketMessage(socket, message)`: `core.message`.
- `webSocketClose(socket)`: `core.closed`, then `socket.close(1000, '')` inside a try.
- `webSocketError(socket)`: `core.closed`.
- `alarm()`: `core.alarm()`.

- [ ] **Step 9: Write `src/rooms/server/rooms-worker.ts`**

It re-exports `Room` and `RoomBudget` and default-exports `{ fetch(request, env) }`. `env` has `ROOMS`, `BUDGET` and `ROOM_JURISDICTION`; declare the namespace shape locally (`jurisdiction(name)`, `idFromName(name)`, `get(id)`). A namespace is used as `env.X.jurisdiction('eu')` when `ROOM_JURISDICTION` is exactly `eu`, and as `env.X` otherwise. The room object is `idFromName(<room id>)`; the budget object is `idFromName('global')`.

Every JSON response carries `vary: Origin`, `cache-control: no-store` and `x-content-type-options: nosniff`, plus `access-control-allow-origin: <origin>` when the origin is allowed. A *refusal socket* is: a new `WebSocketPair`, `pair[1].accept()`, `pair[1].close(code, CLOSE_REASON[code])`, answered with status 101 and `pair[0]`.

`fetch`, in this order:

1. `matchRoute(request.method, pathname)`; no route: 404 `not-found`.
2. Origin not allowed: 403 `origin`.
3. **Create:**
   1. Read the body as text while counting bytes, stopping past `MAX_CREATE_BYTES`: 413 `too-large`.
   2. `parseCreateRequest`; on failure 400 `invalid`, 426 `update` or 413 `too-large`.
   3. `spend('create', <CF-Connecting-IP or null>)`: `too-many` is 429, `closed-today` is 503.
   4. Mint the invite from `crypto.getRandomValues`: `room` is 8 bytes as 16 lowercase hex characters, `key` is 16 bytes as 32.
   5. `create(invite, request)` on the room object; `false` is 409 `exists`.
   6. 201 with the invite as the body.
4. **Socket:**
   1. No `Upgrade: websocket` header (compared without regard to case): 400 `invalid`.
   2. `v` in the query is not `PROTOCOL_VERSION`: refusal socket, `CLOSE.update`.
   3. `key` in the query does not match `ROOM_KEY_PATTERN`: refusal socket, `CLOSE.gone`. No object is called.
   4. `spend('connect', <address>)` is not `ok`: refusal socket, `CLOSE.closedToday`.
   5. Forward the request to the room object with `fetch`. Status 101: return the response as it is. Otherwise read `refuse` from its JSON: refusal socket with that code.

A call to either Durable Object that throws is answered as `closed-today` (503, or a refusal socket with `CLOSE.closedToday`): the likeliest cause is Cloudflare's daily Durable Object limit, and a client told anything else would retry against the request pool the image proxy shares.

**Log lines.** For each refusal the Worker decides itself once a route has matched, it calls `writeLog({ event: 'refuse', reason })`, with `room` added on the socket route. The reasons are `origin`, `invalid`, `update`, `too-large`, `too-many` and `closed-today` for a create, and `origin`, `invalid`, `update`, `key` and `closed-today` for a socket. When the refusal follows an object call that threw, the line also has `error`: the error's message, cut to 200 characters, so a bug in an object is not mistaken for a spent limit. The room object logs what it decides (`exists`, `unknown`, `key`, `full`), so the Worker writes no line for those, and none for a request without a route. No line takes anything from the query string or the body.

- [ ] **Step 10: Run the tests to see them pass**

Run: `npm test -- src/rooms/server/rooms-worker.test.ts src/rooms/rooms-island.test.ts src/lint-config.test.ts`
Expected: PASS.

- [ ] **Step 11: Dry-run the deploy and check the gate**

Run: `npm exec --no-install wrangler -- deploy --dry-run -c wrangler.rooms.jsonc`
Expected: exit 0, with both Durable Object bindings and `ROOM_JURISDICTION` listed.

Run: `npm run lint && npm run build`
Expected: both clean.

Run: `ps -Ao pid,ppid,etime,command | awk '$2==1 && /workerd/'`
Expected: no output.

- [ ] **Step 12: Commit**

```bash
git add src/rooms wrangler.rooms.jsonc .oxlintrc.jsonc src/lint-config.test.ts
git commit -m "feat(rooms): add the room Worker and its Durable Objects"
```

---

### Task 10: The room on a real runtime

**Files:**
- Modify: `src/rooms/server/rooms-worker.test.ts`
- Modify as the tests demand: `src/rooms/server/room-object.ts`, `src/rooms/server/rooms-worker.ts`, `src/rooms/server/budget-object.ts`

**Interfaces:**
- Consumes: the harness set up in Task 9; `REAL_PUZZLES`, `realPuzzle`; `server.getWorker().evictDurableObject` and `getDurableObjectStorage` (see "Verified before writing").

These tests are the evidence that the shells behave on `workerd` as the fakes do in Node. A failure here that the Task 5 to 7 tests did not predict is a wrong assumption in the fake or the shell: fix the shell, or fix the fake and the core together, never the assertion.

- [ ] **Step 1: Write the failing tests**

Add inside the `describe` of `src/rooms/server/rooms-worker.test.ts`, extending the imports as needed. Every create goes through `newRoom`, which uses a fresh address so the per-address limit does not couple the tests. It returns the invite, which the tests below hold in a variable named `room`:

```ts
let creates = 0;

async function newRoom(request: CreateRequest = createRequest()): Promise<RoomInvite> {
    creates += 1;
    const response = await createRoom(base, request, { address: `198.51.100.${creates}` });
    expect(response.status).toBe(201);
    return (await response.json()) as RoomInvite;
}

it('relays a grab, a move and a commit between two clients', async () => {
    const room = await newRoom();
    const a = (await joinRoom(base, room)).client;
    const b = (await joinRoom(base, room)).client;
    expect(await a.next()).toEqual({ t: 'joined', color: 1 });

    a.send({ t: 'grab', n: 1, groups: [1], raised: [1] });
    expect(await a.next()).toEqual({ t: 'ack', n: 1, skipped: [] });
    expect(await b.next()).toEqual({ t: 'grab', by: 0, groups: [1], raised: [1] });

    a.send({ t: 'move', groups: [[1, 55, 66, 90]] });
    expect(await b.next()).toEqual({ t: 'move', groups: [[1, 55, 66, 90]] });

    a.send({ t: 'commit', n: 2, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] });
    expect(await a.next()).toEqual({ t: 'ack', n: 2, skipped: [] });
    expect(await b.next()).toEqual({ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [1] });
    a.close();
    b.close();
});

it('keeps holds and committed state when the object is evicted', async () => {
    const room = await newRoom();
    const a = (await joinRoom(base, room)).client;
    const b = (await joinRoom(base, room)).client;
    await a.next();
    a.send({ t: 'commit', n: 1, groups: [[2, 7, 8, 0]], merges: [], raised: [] });
    await a.next();
    await b.next();
    a.send({ t: 'grab', n: 2, groups: [1], raised: [] });
    await a.next();
    await b.next();

    await server.getWorker().evictDurableObject('ROOMS', { name: room.room, webSockets: 'hibernate' });

    b.send({ t: 'grab', n: 1, groups: [1], raised: [] });
    expect(await b.next()).toEqual({ t: 'ack', n: 1, skipped: [[1, 10, 0, 0]] });
    a.send({ t: 'move', groups: [[1, 60, 70, 0]] });
    expect(await b.next()).toEqual({ t: 'move', groups: [[1, 60, 70, 0]] });

    const late = await joinRoom(base, room);
    expect(late.snapshot).toMatchObject({ holds: [[1, 0]], players: [0, 1, 2], you: 2 });
    expect(late.snapshot.groups).toContainEqual([1, 60, 70, 0, [1]]);
    expect(late.snapshot.groups).toContainEqual([2, 7, 8, 0, [2]]);
    for (const client of [a, b, late.client]) client.close();
});

it('releases the holds of a client that closes', async () => {
    const room = await newRoom();
    const a = (await joinRoom(base, room)).client;
    const b = (await joinRoom(base, room)).client;
    await a.next();
    a.send({ t: 'grab', n: 1, groups: [1], raised: [] });
    await a.next();
    await b.next();

    a.close();

    expect(await b.next()).toEqual({ t: 'commit', by: 0, groups: [[1, 10, 0, 0]], merges: [], raised: [], released: [1] });
    expect(await b.next()).toEqual({ t: 'left', color: 0 });
    b.close();
});

it('turns the ninth client away', async () => {
    const room = await newRoom();
    const clients = [];
    for (let i = 0; i < 8; i++) clients.push(await openClient(base, room));

    const ninth = await openClient(base, room);

    expect(await ninth.closed()).toEqual({ code: CLOSE.full, reason: 'full' });
    for (const client of clients) client.close();
});

it('refuses an unknown room, a wrong or missing key, another protocol version and a foreign origin', async () => {
    const room = await newRoom();
    const gone = [
        { room: 'f'.repeat(16), key: room.key },
        { room: room.room, key: 'f'.repeat(32) },
        { room: room.room, key: room.key.slice(1) },
        { room: room.room, key: '' },
    ];
    for (const invite of gone) {
        const client = await openClient(base, invite);
        expect(await client.closed()).toEqual({ code: CLOSE.gone, reason: 'gone' });
    }

    const outdated = await openClient(base, room, { version: 2 });
    expect(await outdated.closed()).toEqual({ code: CLOSE.update, reason: 'update' });

    await expect(openClient(base, room, { origin: 'https://example.com' })).rejects.toThrow();

    const { client } = await joinRoom(base, room);
    client.close();
});

it('closes only the sender of a hostile frame', async () => {
    const room = await newRoom();
    const a = (await joinRoom(base, room)).client;
    const b = (await joinRoom(base, room)).client;
    await a.next();

    a.sendRaw(new ArrayBuffer(8));
    expect(await a.closed()).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
    expect(await b.next()).toEqual({ t: 'left', color: 0 });

    const c = (await joinRoom(base, room)).client;
    expect(await b.next()).toEqual({ t: 'joined', color: 0 });
    c.sendRaw('x'.repeat(MAX_MESSAGE_CHARS + 1));
    expect(await c.closed()).toEqual({ code: CLOSE.invalid, reason: 'invalid' });
    expect(await b.next()).toEqual({ t: 'left', color: 0 });

    b.send({ t: 'grab', n: 1, groups: [1], raised: [] });
    expect(await b.next()).toEqual({ t: 'ack', n: 1, skipped: [] });
    b.close();
});

it('answers a ping', async () => {
    const { client } = await joinRoom(base, await newRoom());

    await client.ping();
    client.close();
});

it('refuses creates that are invalid, outdated or too large', async () => {
    const cases: [unknown, number, string][] = [
        [{ ...createRequest(), groups: [[0, 0, 0, 0, [0]]], order: [0] }, 400, 'invalid'],
        [{ ...createRequest(), v: 2 }, 426, 'update'],
        ['x'.repeat(MAX_CREATE_BYTES + 1), 413, 'too-large'],
    ];

    for (const [body, status, error] of cases) {
        const response = await createRoom(base, body);
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual({ error });
    }
});

it('creates and serves a real puzzle of more than 192 pieces', async () => {
    const { pieces, mates, groups, order } = await realPuzzle(REAL_PUZZLES[2].request);
    const room = await newRoom({ v: PROTOCOL_VERSION, definition: 'real', mates, groups, order });

    const { client, definition, snapshot } = await joinRoom(base, room);

    expect(definition.digest).toBe(digestMateGraph(mates));
    expect(snapshot.groups.flatMap((group) => group[4])).toHaveLength(pieces.length);
    client.close();
});

it('limits creates from one address', async () => {
    for (let i = 0; i < CREATES_PER_ADDRESS; i++) {
        expect((await createRoom(base, createRequest(), { address: '203.0.113.7' })).status).toBe(201);
    }

    const refused = await createRoom(base, createRequest(), { address: '203.0.113.7' });

    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'too-many' });
});

it('closes for the day at the budget, for creates and for connects', async () => {
    const room = await newRoom();
    const storage = await server.getWorker().getDurableObjectStorage('BUDGET', { name: 'global' });
    await storage.exec('UPDATE spent SET used = ?', DAILY_BUDGET);

    try {
        const refused = await createRoom(base, createRequest());
        expect(refused.status).toBe(503);
        expect(await refused.json()).toEqual({ error: 'closed-today' });

        const client = await openClient(base, room);
        expect(await client.closed()).toEqual({ code: CLOSE.closedToday, reason: 'closed-today' });
    } finally {
        await storage.exec('UPDATE spent SET used = 0');
    }
});
```

- [ ] **Step 2: Run the tests**

Run: `npm test -- src/rooms/server/rooms-worker.test.ts`
Expected: each new test either passes at once or fails on a real difference between `workerd` and the fake. Read each failure before changing anything.

- [ ] **Step 3: Fix what the tests found** in the shells (or in the fake and the core together), until the file passes.

- [ ] **Step 4: Run the room tests together**

Run: `npm test -- src/rooms`
Expected: PASS.

Run: `ps -Ao pid,ppid,etime,command | awk '$2==1 && /workerd/'`
Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add src/rooms
git commit -m "test(rooms): exercise the room Worker on workerd"
```

---

### Task 11: CI, deploy workflow and repo instructions

**Files:**
- Create: `.github/workflows/deploy-rooms.yml`
- Modify: `.github/workflows/ci.yml`, `CLAUDE.md`
- Test: `src/rooms/server/rooms-config.test.ts`

- [ ] **Step 1: Write the failing config tests**

`src/rooms/server/rooms-config.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import wranglerSrc from '../../../wrangler.rooms.jsonc?raw';
import deploySrc from '../../../.github/workflows/deploy-rooms.yml?raw';
import ciSrc from '../../../.github/workflows/ci.yml?raw';

const config = JSON.parse(wranglerSrc.replace(/^\s*\/\/.*$/gm, '')) as Record<string, unknown>;

describe('the room Worker config', () => {
    it('is a Worker of its own, entered through the server directory', () => {
        expect(config.name).toBe('puzzle-rooms');
        expect(config.main).toBe('src/rooms/server/rooms-worker.ts');
    });

    it('declares both classes as SQLite Durable Objects and binds them', () => {
        expect(config.exports).toEqual({
            Room: { type: 'durable-object', storage: 'sqlite' },
            RoomBudget: { type: 'durable-object', storage: 'sqlite' },
        });
        expect(config.durable_objects).toEqual({
            bindings: [
                { name: 'ROOMS', class_name: 'Room' },
                { name: 'BUDGET', class_name: 'RoomBudget' },
            ],
        });
        expect(config).not.toHaveProperty('migrations');
    });

    it('pins rooms to the EU and stores only the log lines the server writes itself', () => {
        expect(config.vars).toEqual({ ROOM_JURISDICTION: 'eu' });
        expect(config.observability).toEqual({ logs: { enabled: true, invocation_logs: false } });
    });

    it('is deployed by its own workflow when its sources change', () => {
        const watched = [...deploySrc.matchAll(/^\s*-\s*'([^']+)'/gm)].map((match) => match[1]);

        expect(watched).toEqual(['src/rooms/**', 'wrangler.rooms.jsonc', '.github/workflows/deploy-rooms.yml']);
        expect(deploySrc).toContain('npm exec --no-install wrangler -- deploy -c wrangler.rooms.jsonc');
    });

    it('is dry-run on every pull request', () => {
        expect(ciSrc).toContain('npm exec --no-install wrangler -- deploy --dry-run -c wrangler.rooms.jsonc');
    });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm test -- src/rooms/server/rooms-config.test.ts`
Expected: FAIL, `deploy-rooms.yml` cannot be resolved.

- [ ] **Step 3: Write `.github/workflows/deploy-rooms.yml`**

```yaml
name: Deploy rooms

# The room server is a second Worker with its own config. Same shape, token
# and reasoning as deploy-worker.yml, which records why each step is the way
# it is.

on:
  push:
    branches: [main]
    paths:
      - 'src/rooms/**'
      - 'wrangler.rooms.jsonc'
      - '.github/workflows/deploy-rooms.yml'
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: rooms-prod
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest

    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version-file: .nvmrc
          cache: npm

      - run: npm ci --ignore-scripts

      - name: Deploy rooms
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}
        run: |
          if [ -z "$CLOUDFLARE_API_TOKEN" ]; then
            echo "::warning::CLOUDFLARE_API_TOKEN is not set — the room server was NOT deployed."
            exit 0
          fi
          npm exec --no-install wrangler -- deploy -c wrangler.rooms.jsonc
```

Copy the two action pins from `deploy-worker.yml` as they are at the time, in case Dependabot has moved them.

- [ ] **Step 4: Add the dry run to `.github/workflows/ci.yml`**

Directly after the existing `- run: npm exec --no-install wrangler -- deploy --dry-run` step, with no comment:

```yaml
      - run: npm exec --no-install wrangler -- deploy --dry-run -c wrangler.rooms.jsonc
```

- [ ] **Step 5: Update `CLAUDE.md`**

Four edits:

1. In "Comments: banned in code, intent-only in config", add `wrangler.rooms.jsonc` to the list of config files after `wrangler.jsonc`.
2. In "Check for orphaned test workers after an interrupted run", add at the end:

   ````markdown
   `src/rooms/server/rooms-worker.test.ts` starts a local `workerd` through
   wrangler. After an interrupted run, look for a leftover one as well:

   ```
   ps -Ao pid,ppid,etime,command | awk '$2==1 && /workerd/'
   ```
   ````

3. Add a section before "Check for orphaned test workers after an interrupted run":

   ```markdown
   ## The room server

   `src/rooms/` holds the multiplayer room server (issue #847). Its top level
   is rule code that runs in the Worker and is meant to run in the client too,
   so it imports nothing outside `src/rooms/` and touches no browser global.
   `src/rooms/server/` runs only in the Worker and `src/rooms/testing/` only in
   tests. `src/rooms/rooms-island.test.ts` enforces all three.

   A room's Durable Object can be evicted from memory between any two
   messages. Whatever it needs afterwards is in storage or in a socket's
   attachment; a field on `RoomCore` is a cache that may be gone by the next
   message.

   A room has an id and a key. The id may appear anywhere. The key lets a
   client in, so it must never reach a log line, an error message or
   analytics. It travels in the socket URL as the query parameter `key`:
   Cloudflare masks a parameter with `key` in its name, and any run of 32
   or more hex digits, in the URLs it records, so neither that name nor the
   key's length is free to change. The server logs only through `writeLog`
   in `src/rooms/server/room-log.ts`: one line per request, connection end
   or expiry, never one per socket message, because Cloudflare's daily log
   allowance is per account and the image proxy shares it.
   ```

4. In "The oxlint config's disabled rules are load-bearing", the clause "`no-console` is off for tests *and* `diagnostics.ts`" becomes "`no-console` is off for tests, `diagnostics.ts` *and* the room server's `room-log.ts`".

- [ ] **Step 6: Run the tests to see them pass**

Run: `npm test -- src/rooms/server/rooms-config.test.ts src/lint-config.test.ts src/worker/image-proxy.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add .github/workflows/deploy-rooms.yml .github/workflows/ci.yml CLAUDE.md src/rooms/server/rooms-config.test.ts
git commit -m "ci(rooms): dry-run and deploy the room Worker"
```

---

### Task 12: Smoke test for the deployed server

**Files:**
- Create: `src/rooms/testing/room-smoke.ts`, `src/rooms/server/deployed-smoke.test.ts`
- Modify: `src/rooms/server/rooms-worker.test.ts`, `src/node-builtins.d.ts`

**Interfaces:**
- Produces in `testing/room-smoke.ts`: `runSmoke(base: URL): Promise<void>`, which throws on the first mismatch (it uses `expect` from vitest).

One scenario, run two ways: against the local harness in every test run, so it is known to work, and against a deployed server when `ROOMS_SMOKE_URL` is set.

- [ ] **Step 1: Write `src/rooms/testing/room-smoke.ts`**

```ts
import { expect } from 'vitest';
import type { RoomInvite } from '../protocol.js';
import { createRequest } from './room-fixtures.js';
import { createRoom, joinRoom } from './room-test-client.js';

export async function runSmoke(base: URL): Promise<void> {
    const response = await createRoom(base, createRequest());
    expect(response.status).toBe(201);
    const invite = (await response.json()) as RoomInvite;

    const a = (await joinRoom(base, invite)).client;
    const b = (await joinRoom(base, invite)).client;
    expect(await a.next()).toEqual({ t: 'joined', color: 1 });
    await a.ping();

    a.send({ t: 'commit', n: 1, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] });
    expect(await a.next()).toEqual({ t: 'ack', n: 1, skipped: [] });
    expect(await b.next()).toEqual({ t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [] });

    a.close();
    expect(await b.next()).toEqual({ t: 'left', color: 0 });
    b.close();
}
```

- [ ] **Step 2: Write the two callers**

In `src/rooms/server/rooms-worker.test.ts`, inside the `describe`:

```ts
it('passes the smoke scenario used against the deployed server', async () => {
    await runSmoke(base);
});
```

`src/rooms/server/deployed-smoke.test.ts`:

```ts
import process from 'node:process';
import { describe, it } from 'vitest';
import { runSmoke } from '../testing/room-smoke.js';

const BASE = process.env.ROOMS_SMOKE_URL;

describe.skipIf(!BASE)('the deployed room server', () => {
    it('creates a room and relays between two clients', async () => {
        await runSmoke(new URL(BASE ?? ''));
    }, 30_000);
});
```

In `src/node-builtins.d.ts`, add to the `process` declaration:

```ts
readonly env: Readonly<Record<string, string | undefined>>;
```

- [ ] **Step 3: Run the tests**

Run: `npm test -- src/rooms/server/rooms-worker.test.ts src/rooms/server/deployed-smoke.test.ts`
Expected: the harness file passes, including the smoke scenario; the deployed smoke test is reported as skipped.

- [ ] **Step 4: Run the full gate**

Run: `npm run lint && npm run build && npm test`
Expected: all clean, with no change in any test outside `src/rooms/`.

Run: `npm exec --no-install wrangler -- deploy --dry-run -c wrangler.rooms.jsonc`
Expected: exit 0.

Run: `ps -Ao pid,ppid,%cpu,etime,command | awk '$2==1 && (/vitest/ || /workerd/)'`
Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add src/rooms src/node-builtins.d.ts
git commit -m "test(rooms): add a smoke scenario for the deployed room server"
```

---

## After merge

Not tasks for the implementer. These need Adrian's Cloudflare account and happen once the PR is merged.

1. The merge runs `deploy-rooms.yml`. Two failures are possible on the first run, and both show in the workflow log:
   - **The token may not create Durable Object classes.** Add the permission the error names to the existing account token.
   - **`exports` is rejected.** Replace the `exports` block with `"migrations": [{ "tag": "v1", "new_sqlite_classes": ["Room", "RoomBudget"] }]`, the form the 2026-12-26 production check deployed, and update the `exports` and `migrations` assertions in `rooms-config.test.ts`. Storage type cannot change once a namespace exists, so decide this before the first successful deploy, not after.
2. Run the smoke test against the Worker's `workers.dev` URL: `ROOMS_SMOKE_URL=https://puzzle-rooms.<subdomain>.workers.dev npm test -- src/rooms/server/deployed-smoke.test.ts`. It costs one create and two connects and leaves one room that expires after 30 days. A pass also proves the EU jurisdiction call works in production, which no local test can.
3. Record the URL for Plan 3, which adds `VITE_ROOM_SERVER_URL`.
4. Open the stored logs for the smoke run in the Cloudflare dashboard (Workers, `puzzle-rooms`, Logs) and confirm three things. The run's `create`, `connect` and `close` lines are there and can be filtered by `room`. The key is in none of them, including any request URL Cloudflare attached; if it is there, add `"redact_query_string": true` to `observability`, which drops whole query strings from what is stored. Cloudflare attached no request headers, so no client address; if it did, decide whether the lines stay as they are. A line per socket message would mean something other than `writeLog` is logging.

## Client contract for Plan 3

What the client must do for this server to behave as designed. Plan 3 owns the code; this is the server's side of the agreement.

- **Create** with `POST <base>/rooms`, body as `text/plain`, no custom headers, so there is no preflight. The 201 body is a `RoomInvite`: the room's id and its key.
- **The invite link** carries the id and the key, and the local room record keeps both. The key is a secret: neither it nor the socket URL may reach analytics, an error report or a log.
- **Connect** to `<base>/rooms/<room>/socket?v=1&key=<key>`. A refusal arrives as an opened socket that closes with a `CLOSE` code. A handshake that fails outright means unreachable.
- **Join:** on `definition`, compare `digestMateGraph(mateGraphOf(pieces))` with `digest`, then send `ready`. Validate every `snapshot` with `parseTable` against the client's own mate graph.
- **Ping** by sending the text `ping` every `PING_INTERVAL_MS` while visible and every `HOLDING_PING_INTERVAL_MS` while holding. The `pong` answer is not JSON.
- **Number** `grab` and `commit` from 1 per connection. Each is answered by one `ack`, or by a `snapshot` whose `acked` is at least its number. Everything received before that answer was ordered before the message.
- **`ack.skipped`** on a `grab` names groups the client does not hold; on a `commit`, groups that were not moved. Either way the entries carry the transforms to show.
- **A snapshot** replaces local state except for groups the client still holds. After a refused `commit` it holds none.
- **Ask for a snapshot** by sending `ready` again when an incoming operation cannot be applied.
- **Rate:** at most 8 `move` messages a second. 60 messages in 2 s closes the connection.
- **`closed-today`** (503 or 4503): stop until the next UTC day. Every other failure: retry with a growing, capped delay, and never while the page is hidden.
- **Other codes:** 4426 or 426 runs the update-and-reload path; 4404 means the room is gone or the key is wrong, and the client cannot tell which; 4409 full; 4408 the server presumed the client dead, so reconnect; 4400 is a client bug, so reconnect with the same backoff.
- **Colors** are 0 to 7 and a reconnect may get a different one.
- A parser for `ServerMessage` belongs in `src/rooms/` beside `parseClientMessage`, and is Plan 3's to add.
