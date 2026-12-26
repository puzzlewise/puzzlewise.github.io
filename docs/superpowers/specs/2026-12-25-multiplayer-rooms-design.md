# Multiplayer rooms — design

**Date:** 2026-12-25
**Status:** Approved (2026-12-25)
**Issue:** #847

File paths below are as of `de6b94f3`. A refactor touching most of the code is
in flight, so treat them as pointers to behavior, not as locations.

**Timing.** Adrian asked for no work in this repo while that refactor runs.
Nothing here starts until he says it has landed, and the plan is written
against the code as it is then. The three checks under "Verify before building
on it" live outside the repo and do not depend on the refactor, but they also
wait for his go-ahead, since the first one deploys to his Cloudflare account.

## Intent

A friend who tried the app suggested solving a puzzle together across devices.
Today a share link gives the recipient an identical puzzle to solve
*separately*. This adds a second kind of link that puts everyone on the *same*
table: they see and move the same pieces at the same time.

The puzzle lives in a **room** on a small server, not on any one player's
device, so it stays set like a puzzle left on a table: anyone with the link can
come back over days, whether or not the person who started it is there.

## Goals

- A player can turn their current puzzle into a room and get an invite link.
- Anyone who opens the link joins the same puzzle. No account, no name, nothing
  to type.
- Players see each other's pieces move live, see which groups someone else is
  holding, and cannot grab a held group.
- A room outlives every player leaving and expires 30 days after its last
  activity.
- Each player keeps their own solo puzzle beside one room and can switch
  between the two.
- Zero cost at hobby scale, with a hard stop instead of a bill if usage
  outgrows the free tier.
- Solo play is unchanged: no network use, no added work on boot.

## Non-goals

- Player names (possibly a later version), cursors (not planned), chat,
  scores, undo.
- Kick, ban, spectators, public room lists. A room is for people who were sent
  the link.
- Playing a room without a connection.
- More than one remembered room per device.
- Starting a new puzzle inside an existing room. A room is one puzzle.
- Puzzles larger than today's 192-piece maximum.
- Verifying on the server that a merge is geometrically correct.

## Anti-goals

- A surprise bill. The room server stays on Cloudflare's Workers Free plan;
  moving to a paid plan is a separate decision.
- A player losing their own puzzle by accepting an invite.
- A player losing a puzzle because a room expired or the server is down.
- A room id, or any per-player identifier, reaching analytics.
- Personal data stored on the server.
- Breaking a share link or save that a released build produced.
- A hostile link, client or server message freezing, crashing or bricking the
  app (repo rule: refusing with a message is a complete answer).

## Approaches

1. **Cloudflare room server that referees without knowing the geometry** —
   chosen by Adrian in conversation. One Durable Object per room keeps the
   shared state, orders every action and rejects conflicting ones. One referee
   is the simplest way to make holds and merges race-free, and the project
   already runs a Worker with a wrangler deploy flow.
2. **Firebase Realtime Database, no server code.** Persistence and
   release-on-disconnect come built in, but the hold and merge rules would live
   in every client, and it adds a 54 kB SDK, a second vendor, and a cap that
   shuts the service off for the rest of the month.
3. **Cloudflare relay with state reconciled on clients** (Yjs or hand-rolled).
   Less server logic, but two players grabbing one group is resolved after the
   fact, which is where the stuck and duplicated pieces in other multiplayer
   jigsaws come from.

Dropped earlier: peer-to-peer WebRTC (nothing keeps the room when everyone has
left, and 10–25% of connections need a relay server anyway); message-priced
services such as Supabase, Ably, Pusher and PubNub (they count each delivery,
so streaming drags to four players exceeds their free quotas); a server that
runs the full game (it would need the generator or megabytes of geometry).

Research notes with sources: `~/src/research_notes/Puzzlewise multiplayer/`.

## What the code already provides

- **The puzzle is never sent.** It regenerates from the share payload
  (`src/sharing/share-link.ts`), so a room stores that payload and every
  client generates the pieces itself.
- **Only the moving parts are shared:** which pieces are in which group, each
  group's position and rotation, and the stacking order. At 192 pieces that is
  a few KB.
- **A merged group's layout follows from its members.**
  `computeMergedOffsets` (`src/game/reconstruct-groups.ts`) already rebuilds it
  by walking mate edges, for share links with progress.
- **Merging never moves the surviving group.** In `mergeGroups` the moved
  group snaps to the target and the target keeps its position and rotation, so
  a merge is fully described by "group A joined group B".
- **Pan and zoom are per device** over shared world coordinates.

Geometry is *not* bit-identical between browsers: V8 versions alone differ by
up to 0.35 px with identical piece structure (PR #878). Nothing in this design
may depend on two clients having the same coordinates for a piece's outline.

## Player-facing behavior

Decided by Adrian:

- The room holds the puzzle and outlives everyone leaving.
- A player has their own puzzle plus at most one room, and switches between
  them.
- First version shows pieces only: live drags, an outline in the holder's
  color on held groups, and a count of who is here.

The rest of this section is Claude's proposal, accepted in conversation as
"sounds reasonable".

**Inviting.** "Solve together" sits with the existing share options
(`src/ui/share-section.ts`). It creates a room from the current puzzle and its
current progress, then offers the link through the same share-or-copy control
share links use. The puzzle *moves*: once the room exists, the player's own
slot is empty until they start another puzzle. Inside a room the same control
shows the link again.

**Joining.** Opening an invite link loads the room beside the player's own
puzzle, which is not touched. Anyone with the link can join and pass it on.
A room takes up to 8 connected players; a ninth is told it is full.

**Already in a room.** A device remembers one room. Opening an invite to a
different room, or tapping "Solve together" on the own puzzle while a room is
remembered, asks first and says what is given up: the old room is forgotten on
this device, and getting back needs its invite link. The old record is replaced
only after the new room has been joined or created successfully. (Claude's
call; the conversation settled only that the new room replaces the old.)

**Switching.** A control switches between "my puzzle" and the room. Switching
to an empty own slot opens the new-game dialog. The app reopens whichever of
the two was showing last. "New puzzle" in a room acts on the player's own
slot, never on the room.

**Playing.**

- Pan, zoom, selection, background, outline and merge tolerance stay per
  player. The tolerance of the player who drops a group decides whether it
  merges.
- A group someone else holds shows an outline in that player's color and
  cannot be grabbed. Being held must be recognizable without relying on hue.
- Other players' drags and rotations glide instead of jumping.
- Rotation and multi-select drags work as today. A multi-select drag holds
  every selected group that is free; selected groups held by someone else stay
  behind.
- Gather rearranges the table for everyone, skipping held groups, and asks for
  confirmation when at least one other player is connected.
- The snap haptic plays only for the player's own merges.
- Debug Solve is unavailable in a room. Its solo behavior does not change.

**Losing the connection.** The table freezes with a "reconnecting" notice. A
drag in progress is canceled. On reconnect the client takes the server's state.

**Finishing.** Every connected player sees the completion overlay. The
finished room stays viewable until it expires.

**Leaving.** "Leave room" forgets the room on that device; other players carry
on. If the player's own slot is empty, leaving offers to keep a copy of the
puzzle as their own.

**A room that is gone.** The device keeps the room's last known state (a few
KB). If the room has expired or cannot be reached, the player is told so and
can keep that state as their own puzzle, after the usual confirmation if their
own slot is occupied.

**Offline or unconfigured.** Without a connection, or in a build with no room
server URL, the invite control is hidden or disabled and solo play is
unaffected.

The exact look and placement of the switch, the player count, the held outline
and the notices are not settled. Mock them up and get Adrian's approval before
building the UI.

## Architecture

### Room server

- A second Cloudflare Worker, separate from `puzzle-image-proxy`, so the image
  proxy's code, secret and URL are untouched. It has its own wrangler config
  and deploy step, alongside the existing ones.
- One SQLite-backed Durable Object per room, using the WebSocket Hibernation
  API. Plain `accept()` and long-running timers are not allowed: both block
  hibernation and bill duration for the whole connection.
- The Durable Object namespace is pinned to the EU jurisdiction.
- The client reads the server's base URL from a build variable in the pattern
  of `VITE_IMAGE_PROXY_URL`: empty in the committed `.env`, so a fork does not
  point at this project's server.
- The Worker is deployed before any client that needs a newer protocol.

**State kept per room**

| State | Durable | Notes |
|---|---|---|
| Puzzle definition | yes | The share payload without progress, stored as given, size-capped |
| Mate graph | yes | For each piece, the ids of its mate pieces; uploaded by the creator |
| Groups | yes | id, member piece ids, x, y, rotation |
| Stacking order | yes | Group ids, bottom to top |
| Last activity | yes | Drives expiry |
| Holds | until release | Which connection holds which groups, and when it last sent anything |
| In-flight transforms of held groups | no | Lost if the object hibernates mid-hold; the holder's next update restores them |

The object can be evicted from memory between messages. Whatever it needs after
waking must be in storage or in the sockets' attachments.

**Persistence.** Write on commit (drop, rotate, merge, gather), never on a
move update: a row per move would exceed the free plan's 100,000 rows written
per day.

**Expiry.** 30 days after the last commit, the object deletes all its storage.
A connection to an unknown or expired room is told the room is gone.

### Protocol

Messages are versioned. The transport encoding is left to the builder; JSON is
enough at this size.

**Creating a room.** An HTTP request carries the puzzle definition, the mate
graph and the current groups and stacking order. The server mints the room id
(128 random bits) and returns it. The client then writes its local room record
and only after that clears its own save, so a failure at any step leaves the
player's puzzle as it was.

**Joining.**

1. The client connects and states its protocol version.
2. The server sends the puzzle definition and a digest of the mate graph.
3. The client generates the puzzle, computes the same digest from its own
   pieces and compares.
4. On a match it tells the server it is ready and receives a snapshot: groups,
   stacking order, holds, the connected players' colors, and its own color.
   From then on it receives every operation in server order.

Failures, each with its own message to the player:

- **Protocol too old:** run the existing update-and-reload path
  (`src/pwa/share-link-rescue.ts` is the model, including its loop guard).
- **Digest mismatch:** the same update check, then a refusal if it still
  differs.
- **Room full, room gone, server unreachable.**

The digest covers piece count and mate relationships only, never coordinates.

**Operations**

| Client sends | Precondition checked by the server | Effect |
|---|---|---|
| `grab` groups | Each group exists and is free, or its holder has been silent for 15 s | Groups become held by the sender and move to the front |
| `move` held groups: x, y, rotation | Sender holds them | Relayed to the other players; not stored durably |
| `keepalive` | Sender holds something | Refreshes the hold; sent every few seconds during a still hold |
| `commit`: transforms, merges, groups to bring to front | Each moved group is held by the sender or free; each merge joins groups that share a mate pair; the absorbed group is the sender's, or the survivor of the sender's previous merge in the same commit; the surviving group is not held by someone else | Applied, stored, holds released, relayed |

- A drag is `grab`, then `move` updates, then `commit`.
- A rotate-button press and a gather are a single `commit` on free groups.
- A manual rotation with the handle is `grab`, `move`, `commit`, like a drag.
- The dropping client detects merges (`processDrop`) and computes which groups
  to raise (`reorderGroupsAfterDrop`); both need geometry. The server applies
  the result without geometry.
- In a gather, entries for groups held by someone else are skipped, not
  refused.

**Ordering and conflicts.** The server applies messages in arrival order and
numbers what it relays. Clients apply their own actions immediately.

- When the server refuses any part of a message, it sends that client a fresh
  snapshot and the client rebuilds its groups from it. The same path serves
  joining, reconnecting and a client that receives an operation it cannot
  apply.
- A refused `grab` cancels the local drag; `DragController.cancel()` already
  restores the group's position.
- Applying a snapshot must not disturb groups the client itself still holds.

**Stuck holds.** A hold whose holder has sent nothing for 15 s can be taken by
another player's `grab`. A disconnect releases that connection's holds at
their last known transforms. No timer is involved.

**Move rate.** At most 8 `move` messages per second per client, sending the
latest transform only. Receivers interpolate toward the newest value.

**Identity.** None is stored. A connection gets a free color slot for as long
as it lasts; reconnecting may give a different color. This removes the
room-scoped player id discussed earlier, and with it any consent question for
this version.

### Limits and abuse

- Exact `Origin` allowlist on room creation and on the WebSocket upgrade, with
  the same dev-host exception as the image proxy. Non-browser clients can forge
  it, so this is not a security boundary.
- Every message is schema-checked: known type, finite numbers within a
  coordinate bound, piece and group ids that exist, a size cap.
- Groups always partition the pieces. A merge that would break that, or that
  joins groups with no shared mate pair, is refused.
- Per-connection message rate limit; a connection that exceeds it is closed.
- Room creation is rate-limited per client address as far as the free plan
  allows.
- A client validates every snapshot the same way before using it. An invalid
  one ends in "room unavailable", with the player back on their own puzzle.

Accepted risks: anyone with the link can scatter the table, which is true of
any player, and a modified client can merge adjacent groups that are not
actually aligned.

### Client

**Prerequisite: one path for shared-state changes.** Group transforms,
membership and stacking order are changed in place from many sites: the drag
callbacks, auto-pan and offset-drag in `src/interaction/setup-interaction.ts`,
both snap-proximity controllers, the rotate buttons and rotate handle in
`src/app/rotation-ui.ts`, `processDrop`, `applyMergeResult`,
`reorderGroupsAfterDrop`, gather and drag cancel. A room needs every such
change to pass through one module that applies it locally, sends it when in a
room, and is also where remote operations enter. Re-survey the sites after the
refactor. This lands first, as its own behavior-preserving change.

**Stacking order** lives only in the renderer's scene
(`src/renderer/webgl/scene.ts`). It must become readable and settable from
outside so a snapshot can restore it and commits can carry it.

**Room mode.** `createGameSession` already takes `save` and
`cancelPendingSave` as dependencies. In a room those must not write the solo
keys (`puzzle-game-state`, `puzzle-progress`); the solo save stays exactly as
it was while the player is in a room.

**Local room record.** One new localStorage entry: room id, puzzle definition,
last known snapshot, and which of the two slots was showing. It is small, and
the geometry is regenerated on entry as share links do, because a second
geometry blob would not fit in the storage budget. The storage-key tripwire
test from the move-handoff design forces a decision on the new key; it does
not move.

**Invite link.** The room id travels in the URL fragment, in a form distinct
from `#p=`, and is stripped from the address bar once read. Before shipping,
establish what the Umami tracker sends as the page URL and make sure the
fragment is gone or excluded before its first page view.

**Rendering.**

- An outline on groups held by others, in the holder's color.
- Interpolation of remote transforms, with the render loop running while any
  remote motion is in progress.
- Pointer-down on a group held by someone else does not start a drag.
- A selection that includes a group absorbed by someone else's merge is
  repaired the way `applyMergeResult` repairs it today.

**Loading.** Room code loads on demand, so solo players do not pay for it on
boot.

### Shared code

The rules for the structural state (applying a `grab`, `move` or `commit`,
checking preconditions, validating a snapshot) are pure functions imported by
both the Worker and the client, living under `src/` as the image proxy does so
they are type-checked and linted with the app.

## Cost

Verified on Cloudflare's Durable Objects pricing page (updated 2026-12-11):

- Workers Free: 100,000 requests a day, 13,000 GB-s of duration a day,
  100,000 rows written a day. Exceeding a limit makes operations fail until
  00:00 UTC; nothing is billed.
- Incoming WebSocket messages are billed at 20:1 and outgoing ones are free.
  With hibernation, duration is billed only while handlers run.

Estimate (Claude's assumption: 5–20 drags per piece, 8 updates a second): a
whole 192-piece puzzle is roughly 15,000–65,000 incoming messages.

**Open:** whether the 20:1 ratio applies to the free plan's daily quota. If
messages count raw, the quota covers at least one large puzzle a day and
probably several; at 20:1, twenty times that. Cloudflare's analytics count
each message as one request (check 1 below), and the docs say the ratio never
shows in analytics. The dashboard's Limits page does not list Workers or
Durable Objects (Adrian, 2026-12-26), so the metered figure cannot be read
anywhere today. Plan on raw counting.

### Quota shared with the image proxy

The image proxy must keep working whatever the rooms use (Adrian,
2026-12-26). Cloudflare's Workers limits and pricing pages, read the same day:

- The Workers request limit (100,000 a day) is per account, so the room Worker
  and the image proxy share it. When it is spent, Workers return error 1027
  until 00:00 UTC.
- Durable Objects have their own limit rows (requests, duration, rows
  written), and exceeding one makes "further operations on your Durable
  Objects" fail. The Workflows row says its requests are "shared with Workers
  requests"; the Durable Objects row does not, and the paid plan meters the two
  separately. So the docs imply WebSocket messages do not draw on the pool the
  proxy uses, without saying so outright.
- If that holds, rooms draw on the shared pool only for creating a room and for
  each connect or reconnect.

**Measured (check 1 below):** 2,006 WebSocket messages added nothing to the
Worker's request count in Cloudflare's analytics, so the reading above holds.
Rooms draw on the shared pool only for creating a room and for each connect or
reconnect; on a phone, every return to the app after more than 5 s is a
reconnect. The rooms do not need a separate account to protect the proxy.

Should real use contradict this, the rooms need isolating from the proxy.
Options then: a second Cloudflare account (the
Self-Serve Subscription Agreement, 2.2.1(c), forbids use "intended to
circumvent Service-specific usage limits, quotas", which Claude reads as a risk
for an account opened for this reason), Workers Paid at $5 a month, or a daily
cap the room Worker enforces on itself. Adrian decides.

## Verify before building on it

These are the first steps of the plan, as throwaway tests outside the app:

1. **Quota counting.** Send a known number of messages to a hibernating
   Durable Object on the free plan and read how many requests are counted,
   and against which limit: the account's Workers requests, which the image
   proxy shares, or the Durable Objects requests.
2. **Screen lock.** Lock and unlock a Pixel and the iPad (iPadOS 17) with a
   room open; confirm the client notices the dead socket and reconnects.
3. **Structure agreement.** Generate the same puzzles in Chrome, Safari and
   Firefox across cut styles and compare mate-graph digests.

If the second or third fails, come back to Adrian before continuing.

### Results (2026-12-26)

1. **Quota counting.** Hibernation works on the free plan with the EU
   jurisdiction, and an idle socket was still open after 6 minutes. In
   Cloudflare's analytics 2,006 messages added one Durable Object request
   each and no Worker requests. 500 pings answered by
   `setWebSocketAutoResponse` were counted nowhere and did not wake the
   object. Still open: the 20:1 question, which the dashboard does not answer.
2. **Connection loss.** Passed: app switches and Wi-Fi loss on a Pixel 7a,
   screen locks of 45 s and 5 min on the iPad (iPadOS 17.7) and a Pixel 9a
   (Chrome 159, in Battery Saver by the end of the long lock).
   - Chrome on Android closes the socket 5 s after the browser leaves the
     foreground (5 to 12 s after a screen lock) and freezes the page later.
   - iPadOS suspends the page at the lock and drops the connection about 4 s
     later. At unlock the socket still reads as open for about 0.1 s.
   - After a screen lock both devices were connected again within 0.6 s of
     the unlock.
   - Back in the foreground, a new connection is up in 0.1–0.4 s. If an
     attempt started while hidden is still pending, in this tab or another tab
     of the app, it took up to 16 s: only one WebSocket handshake runs at a
     time per server address, and an attempt made in the background stalls
     instead of failing.
   - After a Wi-Fi drop the server is never told. The dead connection was
     still listed 9 minutes later.
3. **Structure agreement.** Passed. 2,800 puzzles (7 style variants, 24 to
   192 pieces) gave identical piece counts, mate graphs, edge ids and auto
   groups in Chrome, Firefox, Safari, Playwright's WebKit and Node 22, 24 and
   26; 560 of them also on the Pixel 7a and the iPad (iPadOS 17.7).
   Coordinates were not identical: about 4 % of triangles puzzles differ
   between engines, by up to 0.48 px. The digest has to leave coordinates out,
   as designed.

What follows for the design:

- **No connecting while hidden.** The client never opens a connection while
  the page is hidden. When the page becomes hidden it closes a socket that is
  still connecting and cancels retries. It reconnects at once when the page
  becomes visible or the network returns.
- **Waking up.** Several wake signals can arrive within milliseconds
  (`visibilitychange`, `resume`, a second `visibilitychange`); one that finds
  an attempt under way leaves it alone. A socket that still reads as open
  after a wake is pinged, and replaced if no answer comes within about 2 s.
- **Reconnecting is routine on a phone.** It follows every app switch longer
  than 5 s and normally takes well under a second. Proposed for the mockups,
  not yet agreed with Adrian: the "reconnecting" notice appears only once
  reconnecting has taken longer than about a second.
- **Dead connections.** The server closes a connection that has sent no
  message and no ping for 30 s (Claude's starting value), releases its holds
  and frees its place in the player count. It checks when a message or a
  connection arrives, so this needs no timer.
- **Pings.** Clients ping through the auto-response pair every 10 s while
  visible and every 5 s while holding; the server reads the last ping time
  with `getWebSocketAutoResponseTimestamp`. Pings are free, so they can
  replace the `keepalive` operation. The builder decides.

## Analytics

Events ship with the feature. Coverage required; exact names and properties
are the builder's proposal for Adrian's review:

- Room created, with the properties `new-game-started` carries.
- Room joined, with how (link, resume, switch) and how many players were
  present.
- Join failed, with the reason.
- Room left, with how (leave, kept a copy, room gone).
- Reconnects and forced resyncs, with the reason.
- `puzzle-completed` gains whether it was a room, how many players were
  connected, and whether this client made the final merge. Every connected
  client sends it, so a query can count rooms or players.

Room ids never appear in any event. `docs/analytics-query-spec.md` gains only
the facts the code cannot express.

## Help text

"How to Play" gains a short entry for solving together, including that a room
needs a connection and that inviting moves the puzzle into the room. The
existing share entry must still read correctly next to it.

## Testing

- Unit tests for the shared rules: every precondition, the partition and
  mate-pair checks, snapshot validation, stale-hold takeover.
- The Durable Object as a thin shell over those rules, tested for hibernation
  safety: state survives eviction, holds are released on close.
- Client tests with a fake connection: optimistic apply, refusal and resync,
  canceled drag, snapshot while holding, reconnect.
- Create-room failure at each step leaves the solo save intact.
- Hostile inputs on both sides: malformed messages, out-of-range ids, a
  snapshot that does not partition the pieces.
- An end-to-end run with two browser contexts against a local server: join,
  drag, contested grab, merge, gather, leave.
- Solo play regression: no network request and no room code loaded when no
  room is in use.

## Left to the builder

- Wire format, message names, storage layout inside the Durable Object.
- Whether creation and the definition fetch are HTTP or part of the socket
  handshake.
- Interpolation method and timing.
- The eight player colors, checked against the selection highlight, the
  outline color setting and puzzle photos.
- Rate-limit thresholds, message size cap, coordinate bound.
- Whether the dropping client re-derives its merged layout from the mate graph
  so all clients share one code path.
- How the plan is staged. A natural order: the single change path, the shared
  rules and server, room mode in the client, the UI, then analytics and help
  text with the UI.
