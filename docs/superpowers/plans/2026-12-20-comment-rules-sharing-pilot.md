# Comment rules pilot: `src/sharing` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settle the 22 triaged rules in `src/sharing` as the design describes, ship the remedies in one PR, and give the owner the figures for the go/no-go.

**Architecture:** The main session prepares the worktree, hands all 22 rules to one fresh Sonnet subagent that settles them by mutation, then verifies the subagent's evidence, opens the PR and reports. Task 2's brief is the procedure the later modules will reuse.

**Tech Stack:** TypeScript, vitest 5 (`vitest related`), `tsc`, oxlint.

**Spec:** `docs/superpowers/specs/2026-12-20-comment-rules-design.md`. The rules are under `## src/sharing` in `docs/superpowers/specs/2026-12-20-comment-rules-triage.md`.

## Global Constraints

- No comments in anything written, tests included; test names carry reasons.
- No runtime behavior change. A derived constant must equal the literal it replaces, asserted by a test first.
- Never add, remove or reorder a seeded `random()` call. Never re-record a digest. Never run vitest with `-u`.
- Node 22 only, through `/Users/bot/homebrew/bin/fnm exec npm …` / `… npx …`. Bare `npm`/`npx` are refused here.
- Mutate only on a clean tree; revert with `git restore <file>`; `git status --short` is clean before the next rule.
- After any timed-out or interrupted run: `ps -Ao pid,ppid,%cpu,etime,command | awk '$2==1 && /vitest/'`, and kill any listed worker of this repo.
- A rule found broken today gets no test that pins the broken behavior.
- Delete files only by literal path, never `rm` on a shell variable.

## Review Focus

1. A mutation that breaks something other than the rule, so an unrelated test fails and the rule is wrongly closed as already enforced. A reasonable reviewer expects the failing assertion to be about the rule. (Task 3, re-run five mutations and read the failing assertion.)
2. A mutation left in the tree, shipping broken code. The diff must hold only tests, renames and imports. (Task 3, diff review and full gate.)
3. A new test that passes with the mutation applied, so it guards nothing. (Task 2 records RED for every remedy; Task 3 re-runs two.)
4. A derived constant whose value differs from the literal it replaced, silently changing a share-link cap. (Task 2, the equality test comes first; Task 3, build output unchanged.)
5. A hostile-input test that asserts more than today's refusal, so a later safe change to degraded output fails it. (Task 3, read every new hostile-input test against the design's "Remedies" section.)

---

### Task 1: Baseline

**Files:** none changed. Workspace: the plan's `.superpowers/sdd/` directory (`sdd-workspace` prints it).

- [ ] **Step 1: Run the gate.** `/Users/bot/homebrew/bin/fnm exec npm run lint && … npm run build && … npm test`, output to the workspace.
  Expected: exit 0; record the test count (main at `ae51ce09`: 261 files passed, 1 skipped; 4,689 tests passed, 2 skipped).
- [ ] **Step 2: Time one related run.** `… npx vitest related src/sharing/share-link.ts --run`.
  Expected: passes (29 files, 894 tests at `ae51ce09`); note its wall time for the cost figures.

### Task 2: Settle the 22 rules (one Sonnet subagent)

**Files:**
- Modify: `src/sharing/share-link.test.ts`, `src/sharing/safe-url.test.ts`, `src/sharing/repro-params.test.ts`, and a source file only for a rename or derived constant a rule calls for (possibly outside `src/sharing`, per the design's "Remedies").
- Create: `<workspace>/evidence.md`, `<workspace>/clarity-notes.md` (git-ignored).

**Interfaces:**
- Produces for Task 3: commits on `comment-rules-sharing`, one per remedy, each subject `test: <rule in a few words>` (or `refactor:` for a rename or derived constant); `evidence.md` holding one table row per rule with columns `id | rule | mutation | command | outcome`, where outcome is one of `types`, `caught by <file> › <test name>`, `new test <file> › <test name>`, `renamed <old> → <new>`, `named already`, `not a rule: <why>`, `broken today: <evidence>`; `clarity-notes.md` listing code the subagent found hard to follow (round B input; may be empty).

- [ ] **Step 1: Dispatch the subagent** (model `sonnet`, foreground, in this worktree). The brief:
  - points at the design's sections "Settling one rule", "Remedies" and "Evidence in the PR", and at the 22 rules under `## src/sharing` in the triage file, and tells it to read `CLAUDE.md`;
  - gives the commands: type check `/Users/bot/homebrew/bin/fnm exec npx tsc --noEmit -p tsconfig.json`; narrow run `… npx vitest run <the file's own test file> --testTimeout=10000`; wide run `… npx vitest related <mutated file> --run --testTimeout=10000`; revert `git restore <file>`; the orphan-worker check;
  - requires, per remedy, the RED run (mutation applied, the new test fails, its failure line quoted in the evidence row) and the GREEN run (reverted, it passes);
  - repeats the Global Constraints above verbatim;
  - forbids pushing, opening PRs, spawning subagents and editing anything outside this worktree;
  - asks for a final reply of: counts per outcome, the paths of `evidence.md` and `clarity-notes.md`, and anything in the procedure that did not work.
- [ ] **Step 2: Record the usage.** From the tool result, note subagent tokens, tool uses and duration in the ledger.
  Expected: `evidence.md` has 22 rows, every id from the triage section exactly once.

### Task 3: Verify

**Files:** none changed unless a check fails.

- [ ] **Step 1: Completeness.** Script-compare the ids in `evidence.md` with the triage section.
  Expected: 22 ids, none missing or extra.
- [ ] **Step 2: Re-run five mutations by hand.** Two closed as `caught by`, two as `new test`, one other. For each: apply the recorded mutation, run the recorded command, and confirm the failing assertion is about the rule; revert.
  Expected: all five reproduce. One that does not is reopened and settled in the main session.
- [ ] **Step 3: Read the diff.** `git diff ae51ce09..HEAD -- src`.
  Expected: only test files, renames, imports and derived constants; no comment; no change to a `random()` call; hostile-input tests assert only today's refusal.
- [ ] **Step 4: Full gate.** Lint, build, test; then `vitest run src/comment-ban.test.ts`; then the orphan-worker check.
  Expected: exit 0; test count is Task 1's plus the new tests; ban test green; no orphans.

### Task 4: PR and report

- [ ] **Step 1: Ask the owner** before pushing. Push only on their yes.
- [ ] **Step 2: Open the PR** `test: enforce the rules removed comments stated in src/sharing`, body: a short intro linking #835 and the design; "Broken today" first if any; the evidence table; the cost figures; ending with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 3: Watch CI** to completion.
  Expected: all checks pass.
- [ ] **Step 4: Report to the owner**: counts per outcome, tokens and time per rule, the five re-runs, what did not work, and the go/no-go options from the design.
