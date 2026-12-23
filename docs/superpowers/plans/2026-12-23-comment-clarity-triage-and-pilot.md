# Comment clarity: triage and `src/sharing` pilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every one of the 201 round B items an outcome in a committed triage list the owner skims, then run `src/sharing` through phase 2 and report the figures for the go/no-go.

**Architecture:** The main session assembles the inputs into one id'd list, dispatches six parallel Opus triage subagents, merges their results into the triage doc and stops for the owner's skim. After it, an Opus implementer makes the sharing module's change items, a fresh Opus reviewer reads them, and the main session re-runs the proof before the PR goes up. Tasks 3 and 6's briefs are what later modules reuse.

**Tech Stack:** TypeScript, vitest 5, `tsc`, oxlint, git.

**Spec:** `docs/superpowers/specs/2026-12-23-comment-clarity-design.md`.

## Global Constraints

- No comments in anything written, tests included; test names carry reasons.
- No player-visible change: behavior, generated geometry, rendering, saves and share links stay identical.
- Share-link wire field names, storage keys and exported names a released build reads are never renamed.
- Never add, remove or reorder a seeded `random()` call. Never re-record a digest. Never run vitest with `-u` or `--update=false`.
- Node 22 only, through `/Users/bot/homebrew/bin/fnm exec npm …` / `… npx …`. Bare `npm`/`npx` are refused here.
- After any timed-out or interrupted run: `ps -Ao pid,ppid,%cpu,etime,command | awk '$2==1 && /vitest/'`, and kill any listed worker of this repo.
- Delete files only by literal path, never `rm` on a shell variable.
- Subagents never push, open PRs or issues, spawn subagents, or edit outside this worktree.

## Review Focus

1. A decode-path dedupe in `share-link.ts` that drops a coercion or clamp on an untrusted field (the `cf.bl === true` kind). A crafted link must be refused or clamped exactly as before. (Task 7, the corpus includes crafted payloads; Task 8 reads every changed decode line.)
2. A drop the owner would have made a change, or a change that is only tidier. (Task 4, the owner's skim; Task 7, the reviewer checks the bar per item.)
3. A "dead" export that a precached older client, a released save or a share link still reaches. (Task 3's brief requires the evidence; Task 8 re-checks every deletion.)
4. A rename that reaches a persisted or wire name. (Task 8 greps the diff for renamed string literals and object keys.)
5. Two triage agents giving different outcomes for an item that spans their modules. (Task 4, Step 2.)

---

### Task 1: Worktree and baseline

**Files:** none changed. Workspace: `…/subagent-driven-development/scripts/sdd-workspace <this plan>` prints it.

- [ ] **Step 1: Link dependencies.** `ln -s /Users/bot/src/puzzlewise/node_modules node_modules`.
  Expected: `git status --short` shows nothing (it is ignored).
- [ ] **Step 2: Run the gate** (lint, build, test), output to the workspace.
  Expected: exit 0 (main at `de6b94f3`); record the test count.

### Task 2: Assemble the inputs

**Files:**
- Create: `<workspace>/inputs.md`.

**Interfaces:**
- Produces: one line per item, `<id> | <module> | <text>`. Ids: the triage's own id for the 28 B items (`src/puzzle/topology/dcel.ts#25`); `notes/<note file stem>#<n>` for the n-th `- ` bullet of a note file (`notes/src-app#3`). Module is the design's module list entry (1 to 13).

- [ ] **Step 1: Extract** with a script in the scratchpad: the `- **B**` lines from `docs/superpowers/specs/2026-12-20-comment-rules-triage.md` (module from the enclosing `## ` heading) and every top-level `- ` bullet in `/Users/bot/src/puzzlewise/.superpowers/comment-rules-round-b/*.md`.
  Expected: 201 lines, ids unique.

### Task 3: Triage (six Opus subagents, in parallel)

**Files:**
- Create: `<workspace>/triage-<group>.md`, one per group.

**Interfaces:**
- Consumes: `inputs.md`.
- Produces: one row per item, `id | outcome | detail`, outcome one of `change`, `drop`, `resolved`, `not true`, `issue`. For `change`, detail is the change in a sentence and the proof kind (`generation`, `links-saves`, `renderer`, `dead-code`, `weak-test`, or `suite` when nothing more applies). For `drop` and `not true`, why. For `resolved`, the commit or PR. For `issue`, a title and the evidence.

- [ ] **Step 1: Dispatch** six foreground-parallel subagents (model `opus`, read-only on source):
  - A: modules 1 to 5 (sharing, persistence, worker, markup and CSS, images);
  - B: module 6 and 7 (model, topology);
  - C: module 8 and 9 (composable, fractal and generators; game);
  - D: module 10 (renderer);
  - E: module 11 (app);
  - F: modules 12 and 13 (ui, everything else).

  Each brief:
  - points at the design's Intent, Anti-goals, Constraints and "Proof that a change is neutral", and at `CLAUDE.md`;
  - lists the group's input lines verbatim;
  - requires reading, per item, the code on this branch and `git show comment-strip -- <path>`, and checking `git log --oneline de6b94f3~200..de6b94f3 -- <path>` for round A changes;
  - for each `change`, requires a named change concrete enough to implement without re-deriving it, and that it meets the reader-benefit bar in one sentence;
  - for a dead-code claim, requires the caller search (including dynamic imports, `import.meta.glob`, `dev-hooks.ts`, `src/worker`) and a note on released saves, links and precached clients;
  - repeats the Global Constraints;
  - asks for a final reply of the counts per outcome and the file path.
- [ ] **Step 2: Record usage** per subagent (tokens, tool uses, duration) in the ledger.
  Expected: every input id appears in exactly one group file.

### Task 4: Triage doc and the owner's skim

**Files:**
- Create: `docs/superpowers/specs/2026-12-23-comment-clarity-triage.md`.

- [ ] **Step 1: Merge.** Header with counts per module and outcome, then a `## ` section per module in design order, each item as `- **<outcome>** \`<id>\`: <input text> — <detail>`.
  Expected: 201 items, script-checked against `inputs.md`.
- [ ] **Step 2: Cross-check spanning items.** Items naming files in two groups' modules (the trace-set-version semantics, `DEFAULT_COLUMNS`, the `compose.ts`/`curve-clamp.ts` renormalization, the re-mark-selection loops): one outcome, owned by the module where the item was found.
- [ ] **Step 3: Spot-check** ten outcomes by reading the code myself: three drops, three changes, two `not true`, two `resolved`. Correct any that do not hold.
- [ ] **Step 4: Commit** `docs: triage comment clarity items`.
- [ ] **Step 5: Stop for the owner's skim.** Report counts per outcome and module and the issue titles. Apply the owner's moves in a follow-up commit. File issues only after the owner says so.

### Task 5: Pilot proof harness

**Files:**
- Create (untracked, never committed): `src/zz-clarity-corpus.test.ts`, removed by literal path after Task 8.

**Interfaces:**
- Produces: a command that writes `<workspace>/corpus-<label>.json`: for every input, the result of `parseLocationHash` and `decodePayload` (or `null`), `decodeShareCredit`'s result, and the init that `src/app/share-payload-to-init.ts` derives.

- [ ] **Step 1: Write the corpus.** Inputs: the released-format fixtures in `src/sharing/*.test.ts`; links encoded by today's code over every cut style × borderless × tab style × three sizes × three seeds; and crafted payloads per field family (out-of-range, wrong type, missing, extra keys, arrays where objects go).
- [ ] **Step 2: Record the baseline** at `de6b94f3` as `corpus-base.json`.
  Expected: deterministic; a second run gives a byte-identical file.

### Task 6: Pilot implementation (one Opus subagent)

**Files:**
- Modify: files under `src/sharing`, and files in other modules only as an owned spanning item requires.

**Interfaces:**
- Consumes: the `src/sharing` section of the triage doc as the owner left it.
- Produces: one commit per change item (or per tightly coupled group), subject `refactor(sharing): …` or `test(sharing): …`; `<workspace>/pilot-evidence.md`, one row per sharing item, `id | outcome | change | proof`.

- [ ] **Step 1: Dispatch** (model `opus`, foreground, in this worktree). The brief points at the design's Procedure and Proof sections, the sharing triage entries and `CLAUDE.md`; gives the gate commands and the corpus command; requires the corpus to match `corpus-base.json` after every commit, and the generation proof for any change touching generation; requires RED/GREEN evidence for any `weak-test` item; repeats the Global Constraints; asks for counts, the evidence path, and anything in the procedure that did not work.
- [ ] **Step 2: Record usage** in the ledger.

### Task 7: Pilot review (one fresh Opus reviewer)

- [ ] **Step 1: Dispatch** a reviewer (model `opus`) with the diff range, the triage entries, the design and the Review Focus above. Per item: neutral or not, meets the bar or not, reads better or not; findings ranked.
- [ ] **Step 2: Fixes** go back to the Task 6 subagent through `SendMessage`, one commit per finding.
  Expected: every finding fixed or answered with a reason in the ledger.

### Task 8: Verify

- [ ] **Step 1: Re-run the proof.** Corpus at HEAD equals `corpus-base.json`; geometry digests pass if any generation file changed.
- [ ] **Step 2: Read the diff** `git diff de6b94f3..HEAD -- src`.
  Expected: no comment; no `random()` change; no renamed wire or storage key; every deletion's caller evidence holds.
- [ ] **Step 3: Full gate**, then the orphan-worker check, then remove `src/zz-clarity-corpus.test.ts` by literal path.
  Expected: exit 0; `git status --short` clean.

### Task 9: PR and report

- [ ] **Step 1: Ask the owner** before pushing. Push only on their yes.
- [ ] **Step 2: Open the PR** `refactor(sharing): make code clear without its removed comments`, body: a short intro linking #835, the design and the triage; issues filed; the evidence table; cost figures; ending with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 3: Watch CI** to completion.
- [ ] **Step 4: Report**: outcome counts, tokens and time for triage and pilot, what did not work, and the go/no-go options from the design.
