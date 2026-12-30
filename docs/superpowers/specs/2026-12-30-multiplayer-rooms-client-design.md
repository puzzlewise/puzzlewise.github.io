# Multiplayer rooms: the client — design

Issue #847. This is the third and last part of multiplayer rooms. It builds
on `2026-12-25-multiplayer-rooms-design.md` (the parent design), which
settled what a room is and how it behaves, and it does not repeat it. Where
the two differ, this document wins; the differences are listed under
"Changes to the parent design".

Already on `main`: the single path for table changes (PR #879) and the room
server with the shared rules under `src/rooms/` (PR #881), deployed at
`https://puzzle-rooms.stealmycode.workers.dev`.

## Intent

Players on different devices solve one puzzle together through an invite
link. The server and the rules exist. What is missing is everything a player
touches: creating a room, joining one, seeing the others move pieces, and
the controls and notices around that.

## Goals

- A player can start a room from their current puzzle, invite others, and
  play in it; others can join from the link.
- Everything about playing together is reached from one toolbar button.
- A solo player pays nothing: no network request and no room code loaded
  until a room is used.
- Production shows nothing of this until Adrian switches it on.

## Non-goals

- Names, cursors, chat. Pieces only, as in the parent design.
- Starting a new puzzle inside an existing room (see "Keep the door open").
- More than one remembered room per device.

## Anti-goals

- A player's own puzzle is lost or changed by anything a room does, except
  the one move the player confirms when creating a room.
- A dropped connection leaves pieces that look movable but are not saved, or
  a table that differs from the room's without the player being told.
- The room key reaches analytics, a log, an error message, or stays in the
  address bar.

## Approaches

How the work is built and merged. Adrian chose the third.

1. **One plan, one PR.** Simplest to follow. A very large review, and
   nothing can be tried until all of it works.
2. **Two PRs: engine, then UI.** Smaller reviews, but the first PR cannot be
   played.
3. **Several small PRs, hidden until the last one (chosen).** The parent
   design already hides the room control in a build with no room-server
   address. `main` takes the work in slices while production shows nothing.
   The preview build gets the address so each slice can be played on real
   devices; production gets it in the last PR. Cost: `main` carries
   unreachable code for a while.

Slices, in order:

1. Join and watch: open an invite link, connect, show the room's table,
   other players' moves, the held outline; move pieces yourself.
2. Create, invite, switch, leave.
3. Notices and endings: reconnecting, room full, room gone, already in a
   room, finishing.
4. Analytics and help text, then the room-server address in the production
   build.

## What the player sees

All of the following was shown to Adrian as mock-ups and approved, unless
marked as Claude's call.

### The people button

A sixth toolbar button, on top of the right-hand column, always present when
the build has a room-server address. It is where a room starts and the only
home of the room controls.

| State | Button | Menu |
|---|---|---|
| No room | plain | Solve together… |
| Room remembered, own puzzle showing | dot | Back to the shared puzzle · Invite… · Leave room · Solve together… |
| In the room | number of players here | Invite… · Go to my puzzle · Leave room |
| In the room, connection lost | grey badge | as above |
| Finished room still on screen | number of players here | Go to my puzzle |

"Solve together…" in the dot state turns the own puzzle into a new room,
after the "already in a room" question below. (Claude's call: the approved
mock-up of that menu did not show the entry.)

### Starting a room

1. "Solve together…" opens a confirmation: "Solve this puzzle together?"
   The puzzle, with the progress so far, moves into a shared room; everyone
   with the invite link can join and move the pieces; the player can start
   another puzzle of their own at any time. Buttons: Cancel, Create room.
2. On success: "Room created", with the same share-or-copy control a share
   link uses, and the link. "Invite…" in the menu reopens this.
3. On failure (offline, the daily limit of new rooms, a refused puzzle): a
   message saying so. The player's puzzle stays theirs, untouched.

With no puzzle of their own (empty slot), "Solve together…" is disabled.
(Claude's call.)

### A piece someone else holds

A thick outline in the holder's colour, drawn whatever the player's own
piece-edge setting is. Thickness is the cue that does not depend on colour.
Dashes are the fallback if thickness proves too subtle in play. Whether the
soft halo stays on a held piece is settled on a real build and shown to
Adrian.

### Notices

- **Connection lost.** Pieces fade and cannot be moved; a "Reconnecting…"
  notice sits under the top edge; the badge goes grey. Moves are blocked at
  once, but the fade and the notice appear only after about one second
  without a connection, so a brief hiccup does not flash the table.
  Everything clears by itself when the room is back.
- **Room full.** Dialog: eight people are solving this puzzle right now.
  Buttons: Close, Try again. The player's own puzzle is underneath.
- **Room gone.** Dialog: rooms close when the puzzle is finished, or after
  two days without anyone playing. Buttons: Forget it, Keep as my puzzle
  (which first asks before replacing an existing own puzzle).
- **Room out of reach.** (Claude's proposal, not yet shown as a mock-up.)
  When reconnecting cannot succeed for now, the "Reconnecting…" notice is
  replaced by a dialog: the room cannot be reached right now. Buttons: Try
  again, Go to my puzzle, Keep a copy as my puzzle. The room stays
  remembered. This covers an invite opened while offline, about 30 seconds
  of failed attempts, and a refusal that tells the client to stop: the
  server's daily limit (close code 4503), after which the client does not
  retry by itself, because retries spend the request allowance the image
  proxy shares. A connection the server closed for sending too fast or
  sending something invalid is reconnected once, then treated the same way.
- **Already in a room.** Opening an invite to another room, or "Solve
  together…" while a room is remembered: the device remembers one room, and
  getting back to the old one needs its invite link. Buttons: Stay, Join new
  room.

### Finishing

- Every connected player sees the completion overlay. The finished puzzle
  stays on screen behind it, and the people button still shows who is here.
- The device forgets the room as soon as the puzzle is finished. There is no
  "Leave room" step for a finished room.
- The overlay offers no "Keep as my puzzle". Its "New puzzle" acts on the
  player's own slot.
- A player who was offline at the finish gets the "room gone" dialog and can
  keep the last state they saw.
- The connection stays open while the finished puzzle is on screen, so the
  count stays true, and closes when the player goes to their own puzzle.
  (Claude's call.)
- A player who created the room and never started another puzzle then has
  an empty own slot: "Go to my puzzle" opens the new-game dialog. Intended.

### Unchanged from the parent design

Joining leaves the own puzzle untouched; switching to an empty own slot
opens the new-game dialog; the app reopens whichever of the two was showing;
per-player pan, zoom, selection and settings; glide for remote moves; gather
asks for confirmation when someone else is connected and skips held groups;
no Debug Solve in a room; leaving with an empty own slot offers a copy.

## Changes to the parent design

- "Solve together" lives in the people button's menu, not with the share
  options in the Help panel. The Help panel's share section is unchanged.
- A finished room is not viewable later: the server deletes it when the last
  player disconnects (decided for PR #881), and the device forgets it at the
  finish.
- Rooms expire 48 hours after the last connect or commit, not 30 days.
- A refused join (close code 4404) can mean finished, expired or a wrong
  key. The client treats all three as "room gone".
- A refused create with `closed-today` does not mean existing rooms are
  unreachable.

## Keep the door open

Adrian expects to want "start a new puzzle in the same room, with the same
people, without a new link". It is not built now, and one problem is
unsolved: a player who has left no longer has the link. The client must not
make it hard later:

- The local room record keeps the room's identity separate from the puzzle
  it currently holds.
- Forgetting the room at the finish is a policy in one place, not an
  assumption spread through the code.

## Constraints

- Everything in the parent design's Client section still applies: room mode
  must not write the solo save keys; one new localStorage entry for the room
  record, with the geometry regenerated on entry; the invite travels in the
  URL fragment in a form distinct from `#p=` and is stripped before the
  first analytics page view; room code loads on demand.
- The handling notes Plan 1 left for this part apply. In full:
  - Whoever applies a remote edit must request a render and do what a local
    merge does afterwards: scene sync, selection repair, completion.
  - A remote edit that fails to apply leaves the table partly changed; the
    only correct response is to rebuild from a snapshot.
  - Completion straightening is not part of any commit, so each client runs
    its own completion (straightening, zoom, overlay) after a remote
    completing merge.
  - The table-edit listener runs inline after the local change. A network
    listener must catch its own errors, or a throw skips the save after a
    merging drop and leaves a canceled drag half torn down.
  - An exception inside a bracketed change emits no edit; the local table
    is then ahead of the room until a resync.
  - Tearing down the interaction or the session during a drag emits no
    release. Treat teardown as dropping all holds.
  - Stacking order can only be set for groups the scene has synced: render
    a snapshot's state before setting its order.
  - A canceled drag restores position but not a snap-proximity rotation;
    the release commit carries the actual transform.
- **Two tabs on one device.** No cross-tab coordination. Each tab keeps its
  own connection, so one person in two tabs counts as two players. A tab
  writes the room record only while the record still names its room, so a
  tab left behind cannot store one room's state under another's identity.
  (Claude's call.)
- The receiver's generated puzzle must match the room's. The mate-graph
  digest (as used for share links since PR #884) decides it; on a mismatch
  the client refuses to join with a message and reports it in analytics.
- **The preview shares storage with production.** The preview build is
  served at `/dev/` on the production origin, so it reads and writes the
  same localStorage. With the room-server address set in the preview,
  creating a room there moves the tester's real solo puzzle into a room.
  That is the feature working as designed, but it must be said in each PR
  that enables it, and the room record's key must be one the production
  build without the address ignores safely.
- Never deploy the Worker from a working machine. Client slices should not
  need server changes; if one does, it goes through `deploy-rooms.yml`.
- Help text, analytics and the storage-key tripwire follow the repo's
  existing rules.

## Analytics

As listed in the parent design: room created, joined (how, and how many
were present), join failed (reason), left (how), reconnects and forced
resyncs (reason), and `puzzle-completed` gaining whether it was a room, how
many were connected and whether this client made the last merge. No room id
or key in any event. Exact names and properties are proposed in the plan for
Adrian's review.

## Testing

As listed in the parent design, plus:

- Each slice is played on the preview by Adrian before it merges, and
  scripted on the Pixel 7a and the iPad 6th gen where the slice changes
  rendering or input.
- A two-context end-to-end run against a local room server covers join,
  drag, contested grab, merge, gather, leave and finish.
- A solo regression: with no room in use, no request to the room server and
  no room code loaded.

## Left to the builder

- The interpolation method and timing for remote moves.
- The eight player colours, checked against the selection highlight, the
  outline colours and real photos, and shown to Adrian on a real build.
- The exact thickness of the held outline, and the halo question above.
- Icons, spacing and final wording of menus and dialogs, in the app's
  existing style.
- Reconnect backoff, within the server's limits.
- Whether a save made before the generator fix (PR #882), which the server
  refuses at create, needs more than the generic "could not create" message.
  The server's `refuse` log line with `detail: 'table'` shows how often it
  happens.
- Where the hold and release of a drag live (item 12 of Plan 1's notes).
