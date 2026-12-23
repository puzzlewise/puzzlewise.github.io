# Comment clarity (round B), design

Second round of the follow-up to #835, after round A
(`2026-12-20-comment-rules-design.md`) recovered every rule the removed
comments stated and turned it into a test, type, derived constant or name.

## Intent

Comments are banned in code. Some code was only easy to follow because a
comment explained it; with the comment gone it reads as arbitrary, redundant
or wrong, and the next agent to edit it is likely to "fix" it. Round B makes
that code readable on its own: from its names, structure and types.

The owner chose a scope that also covers two kinds of finding that mislead a
reader the same way: dead or unreachable code, which reads as a live path or a
safeguard, and weak tests, which read as guarding something they do not.

## Inputs

- The triage's 28 B items (`2026-12-20-comment-rules-triage.md`).
- 173 notes round A's subagents and reviewers wrote while settling rules, in
  `.superpowers/comment-rules-round-b/`. That directory is git-ignored, so the
  round B triage (below) copies every note into the repository.

Both are a model's reading of the code at the time, and neither is verified.
Round A has since changed some of the code they describe.

## Goals

- Every input item gets a recorded outcome with evidence: changed (naming the
  change), dropped (saying why), already resolved, no longer true, or filed
  as an issue.
- Every change is neutral for the player: same behavior, same generated
  geometry, same rendering, same saves and share links.
- One PR per module, as in round A, so each review stays small.

## Non-goals

- Behavior fixes. An item that describes a defect, a questionable behavior or
  a design choice to revisit is filed as an issue for a later round and
  nothing is changed. Examples: `applyProgress` dropping the unabsorbed pieces
  of a partly absorbed group; the shared area threshold for pieces and
  auto-groups.
- Performance work, and making degraded output from hostile input nicer.
- Items not in the inputs. A subagent that finds another one notes it in the
  PR description for a later round; it does not act on it.

## Anti-goals

- **Any comment**, in source or test. The ban applies to everything this round
  writes.
- **Tidier code with no reader benefit.** Every change costs a review. A
  change is made only when, without it, a competent agent is likely to
  misread the code or make a plausible wrong edit, or must re-derive
  something non-trivial to understand it. Consistency, shorter code and
  "would be nicer" do not meet that bar on their own.
- **Large rewrites.** A long mixed-purpose function is split into named steps,
  not redesigned. If clarity needs a different design, the item is filed as an
  issue.
- **A behavior change presented as a refactor.** If a change cannot be shown
  to be neutral, it is not made.

## Constraints

Round A's constraints all hold:

- **Comment ban**, enforced by `src/comment-ban.test.ts`.
- **Reproducibility.** The number and order of seeded `random()` calls in
  generation is a contract with every share link and save. No change adds,
  removes or reorders one. Naming a call (`createIsTabMap`'s five) is allowed
  only when the calls stay in place, in the same order, at the same points in
  control flow.
- **Pinned geometry.** `src/puzzle/topology/dcel.ts`, `apply-tabs.ts`,
  `curve-clamp.ts` and `bezier-js-port.ts` take renames and verbatim
  extractions only: a block moved into a named function with its statements
  unchanged. The triage's two `dcel.ts` B items ask for exactly that. The ban
  on refactoring these files exists to stop risk taken for tidier code alone,
  so each such change also has to meet the reader-benefit bar above. Dead
  code may also be deleted there (`dcel.ts`'s test-only
  `nonIntersectingGroups`), since that is the reader benefit this round is
  for; the geometry proof below applies in full. A duplicate shared with a
  pinned file is single-sourced only by moving the other copy onto the
  pinned file's code, never the reverse.
- **Geometry digests** are never re-recorded, and `vitest -u` and
  `--update=false` are never run.
- **Node 22** through `fnm`; the traced digest differs under Node 24.
- **Orphaned vitest workers** are checked for after any interrupted run.
- **Planning docs** under `docs/superpowers/` are not edited, except for the
  two files this round adds. **Help text** needs no change: nothing a player
  sees changes.
- **Renderer hot paths** (per-frame upload, draw and halo work) gain no
  per-frame allocation or extra GL call. The iPad 6th gen is the device that
  shows such a cost.

## Approaches considered

1. **Triage every item first, then one PR per module with a subagent
   implementer and a fresh reviewer per batch.** The owner sees the do/drop
   split before any code changes, and each PR's review stays small. Most
   tokens of the three. **Chosen**: the owner has token budget to spare, and
   the drops are where a model is most likely to be wrong in either
   direction.
2. **Per-module PRs with the do/drop decision made inside each module's run.**
   Cheaper to start, but the owner sees the drops only at review time.
3. **The main session does every module itself.** Cheapest per item, but 201
   items would pass through many compactions with no fresh reviewer before the
   owner's own review.

## Procedure

### Phase 1: the triage

Fresh subagents on Opus, one per group of modules, read each item, the code it
describes as it is on `main` today, and the removed comment
(`git show comment-strip -- <path>`). Each item gets one outcome:

- **change**: the concrete change, in a sentence, and which kind of proof it
  needs (below);
- **drop**: why the code is clear enough, or why the change would not meet the
  reader-benefit bar;
- **resolved**: round A or a later change already did it, naming the commit
  or PR;
- **not true**: the code no longer does what the item says;
- **issue**: a behavior question, with a one-line title and the evidence.

The main session merges the results into
`docs/superpowers/specs/2026-12-23-comment-clarity-triage.md`, grouped by
module, with every input item quoted once. The owner skims it before phase 2
starts and may move any item between outcomes. Issues are filed only after
that skim.

### Phase 2: one module at a time

Each module runs in its own worktree, branched from the current `main`:

1. A fresh subagent on Opus makes the module's **change** items, in batches of
   about 15, one commit per item or per tightly coupled group.
2. After each batch a fresh reviewer on Opus reads the batch's diff against
   the triage entries and this design: is each change neutral, does it meet
   the bar, does it read better. The implementer fixes what the review
   finds.
3. The main session re-runs the proof for a sample of the changes (at least
   five per module, and every change in a pinned file) before the PR goes
   up.

### Proof that a change is neutral

Every change: lint, build (which type-checks the tests) and the full test
suite pass.

By kind of change, in addition:

- **Generation and geometry** (anything under `src/puzzle`, `src/model`,
  generation in `src/game`): the geometry digests pass, and a before/after
  hash of the full generated output matches over a broad sample of
  configurations: every cut style, borderless and not, every tab style,
  several sizes and seeds. Round A's #832 used 864 puzzles; that is the scale
  meant. The sample also counts `random()` calls per puzzle, and the counts
  match.
- **Saves and share links** (`src/persistence`, `src/sharing`): the existing
  round-trip and released-format tests pass unchanged, and decoding a corpus
  gives the same result before and after. The corpus is the released-format
  fixtures already in the tests plus links and saves written by today's
  `main` over the generation sample above; old builds are not rebuilt.
- **Renderer**: a before/after screenshot comparison of a fixed puzzle in
  Chromium, covering fills, strokes and halos, is pixel-identical, and the hot
  paths named above gain no allocation.
- **Dead code**: evidence that nothing live reaches it: no caller in `src`
  (including dynamic imports, `import.meta.glob`, dev hooks and the worker),
  and no released save, share link or precached older client that does. Code
  kept for older clients (the image proxy's `/random` route) is not dead; it
  is renamed or moved so that it says it is kept for them. Tests that exist
  only to exercise removed code go with it.
- **Weak tests**: verified by mutation as in round A. With the mutation that
  the weak test misses applied, the strengthened test fails; reverted, it
  passes.

The before/after harnesses are scratch tooling, not committed, unless a
module's run shows one is worth keeping as a test.

### Evidence in the PR

Each module PR's description holds a table with one row per item: id, the
item in a few words, the outcome, and the proof (the change and how it was
shown neutral, or the reason for a drop). Issues filed are listed at the top.
The diff holds only the changes.

### Modules and order

The same modules and order as round A, so the notes map one to one:

1. `src/sharing`: the pilot
2. `src/persistence`
3. `src/worker`
4. `index.html` and CSS
5. `src/images`
6. `src/model`
7. `src/puzzle/topology`
8. `src/puzzle/composable`, `src/puzzle/fractal` and the generators
9. `src/game`
10. `src/renderer`
11. `src/app`
12. `src/ui`
13. Everything else

An item whose change spans modules (a sync pair, a duplicate whose source
of truth lives elsewhere) belongs to the module where it was found, as in
round A. Its change may touch the other module, and the proof for every
module it touches applies.

The next module starts once the previous module's PR is up, without waiting
for its merge. At the start of each module, its triage entries are checked
against the current `main`, since an earlier module may already have
renamed or resolved what they describe, and a PR that conflicts with `main`
is rebased before review.

A module whose triage leaves no change items gets no PR; its triage entries
are the record. This design and the triage travel in the pilot's PR.

### The pilot and the go/no-go

The pilot runs `src/sharing` as above. Its report to the owner, in the
conversation, adds the token use and wall time of the implementer and the
reviewer, how the items closed, and anything in this procedure that did not
work. The owner then decides whether to run the remaining modules as
designed, adjust the procedure, or stop.

## Left to the builder

- How items are grouped into batches and commits.
- How the subagents' briefs are worded, provided they carry the bar, the
  constraints and the proof requirements above.
- The exact before/after harnesses and their sample configurations, provided
  they meet the scale and coverage above.
- Names chosen for renamed and extracted code.
