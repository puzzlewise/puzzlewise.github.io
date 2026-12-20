# Recovering the rules that removed comments carried

## Intent

#835 banned comments in code, and `comment-strip` deleted every one. Most of
them restated the code. Some stated a rule that nothing checks, such as "keep
this in step with `corner-clip.ts`" or "this cap equals the dialog's maximum".
With the comment gone, an agent can break such a rule without noticing. The
owner's view, from #835: a comment that states a rule is a sign the code
should enforce the rule.

This work recovers those rules in code. It runs in two rounds, decided by the
owner:

- **Round A, this design.** Every rule a removed comment stated becomes code
  that fails when the rule is broken, or that makes breaking it impossible.
- **Round B, later.** Code that is hard to follow without its comment is
  made clearer, one module at a time.

## Goals

- For every rule in the triage list, a recorded outcome backed by evidence:
  the rule is already enforced (naming what catches a violation), it is now
  enforced (naming the new test, constant, name or type), or it is not a
  rule (saying why).
- One PR per module, so each review stays small.
- A pilot on `src/sharing` that measures how many rules are already enforced
  and what one rule costs to settle, before the other modules run.

## Non-goals

- Round B, beyond keeping its inputs (the triage's B items) for later.
- Test files. Their removed comments are not triaged; a round C was offered
  and not taken.
- Fixing bugs. If a rule turns out to be broken in today's code, the round
  records it and leaves the fix to a separate change the owner decides on.
- Rules in `src/analytics/umami.ts`. Its comments moved to
  `docs/analytics-query-spec.md`, which has its own heading test.

## Anti-goals

- Any comment, in source or test. The ban applies to everything this work
  writes.
- A test written only to touch a rule. A remedy counts only if it fails when
  the rule's mutation is applied.
- Runtime behavior changes. Round A adds tests and changes names, types and
  where a constant's value comes from; it never changes what the app does.
- Re-recording a geometry digest, or touching the seeded `random()` call
  sequence.
- Making degraded output from hostile input nicer. A bound that exists so a
  crafted share link cannot hang the tab is a rule; how the refused input
  looks is not.

## Constraints

- **Comment ban.** `src/comment-ban.test.ts` fails on any comment. Test names
  carry reasons.
- **Pinned geometry.** `src/puzzle/topology/dcel.ts`, `apply-tabs.ts`,
  `curve-clamp.ts` and `bezier-js-port.ts` are guarded by the digest tests.
  Remedies there are tests and renames only. A mutation may touch them
  temporarily, and is always reverted.
- **Reproducibility.** The number and order of seeded `random()` calls in
  generation is a contract with every share link and save. No remedy adds,
  removes or reorders one.
- **Node 22** through `fnm` (`/Users/bot/homebrew/bin/fnm exec npm …`). The
  traced geometry digest differs under Node 24.
- **Orphaned vitest workers** are checked for after any interrupted run, as
  `CLAUDE.md` describes.

## Approaches considered

1. **Verify each rule by mutation, one module at a time.** Break the rule
   with the smallest plausible edit, run the tests that could catch it, and
   add a remedy only when none does. Every rule ends with evidence. The
   cost is one mutation run per rule, about 531 of them.
2. **Verify by reading.** An agent reads the tests and judges, mutating only
   when unsure. About half the cost, but a test that mentions a rule often
   does not catch its violation, and that gap is the reason for round A.
3. **By risk across modules.** First the sync, bound, unit and workaround
   rules everywhere (159), then contracts and decisions. Cheapest route to the
   riskiest rules, but every PR spans many modules.

The owner chose **1**. A spot check of 12 triaged rules found 11 already
mentioned by an existing test, so most rules are expected to close with no
code change. Mutation is what tells "mentioned" apart from "caught".

## Design

### The worklist

`docs/superpowers/specs/2026-12-20-comment-rules-triage.md` lists every
triaged rule (531 A items) and every clarity item (28 B items), grouped by
module and file. Each A item has an id (`<path>#<n>`), a type, the rule in a
sentence or two, and a proposed remedy. Both the rule and the remedy are a
model's reading of a deleted comment, and neither is verified. The removed
text itself is in `git show comment-strip -- <path>`.

The list is a record of the triage and is never updated. Outcomes are
recorded in each module's PR.

Rule types: `sync` (two places must agree), `bound` (a limit with a reason),
`unit` (a unit or range not in the name), `workaround` (code shaped around a
platform bug), `decision` (a choice that blocks a plausible wrong fix),
`contract` (call order, field invariants, formats released builds wrote).

### Settling one rule

1. **Read** the rule, the removed comment and the current code. If the code
   no longer does what the rule says, or the rule describes no defect, close
   it as **not a rule**, saying why.
2. **Units** skip mutation. If the name lacks the unit or range, rename it
   (`layoutHazard` → `layoutHazardPx`); otherwise close it as already named.
3. **Mutate.** Make the smallest edit a competent agent could plausibly make
   that breaks the rule: switch `hasOwnProperty` to `in`, change one side of
   a sync pair, raise a cap, remove a workaround, swap two calls. Not
   sabotage: an edit someone might make while improving the code.
4. **Type check.** If the mutation fails `tsc`, close the rule as
   **enforced by types**.
5. **Run the tests that could catch it.** First the narrow run: the mutated
   file's own test file and the test files that import it directly. If
   nothing fails, widen to every test file that depends on it, directly or
   through others (`vitest related <file> --run`), before concluding that
   nothing catches it. If any test fails, close the rule as **already
   enforced**, naming the test. Revert the mutation.
6. **Otherwise add a remedy**, test first. With the mutation applied, the new
   test fails; with it reverted, the test passes. Then close the rule as
   **now enforced**, naming the test (or the constant, name or type).
7. **A rule the code already breaks** is closed as **broken today**, with
   the evidence, and nothing is changed.

Before the next rule, `git diff` shows no trace of the mutation.

A mutation that removes a hang guard can make a test run forever. Mutation
runs therefore use a per-test timeout, and a test that times out counts as
catching the mutation (CI would fail too). After a timeout, check for
orphaned vitest workers before going on. A new test for such a guard asserts
the guard's direct effect (the value is refused or clamped) and never relies
on a timeout.

### Remedies

In order of preference, the cheapest that catches the mutation:

- **A test** in the module's existing test file, named for the rule and its
  reason ("rejects a frequency above the new-game dialog's maximum").
- **A value derived from its source of truth**: import the dialog's maximum
  rather than repeat `10`. The derived value must equal the old literal; a
  test asserting that comes first.
- **A name** that carries a unit, range or reason.
- **A type** that makes the wrong thing impossible.

A rule can span modules: a sync pair, or a cap whose source of truth lives
elsewhere. The remedy may then touch the other module, and the PR is still
the module where the rule was found. When the source of truth cannot be
imported without inverting the layering (sharing importing from the UI, say),
the remedy is a test asserting the two values are equal, not a moved
constant.

A test for a **hostile-input bound** pins the refusal as it is today (the
crafted field is rejected, dropped or clamped). That is the guard, so it is
in scope. What is out of scope is changing what the refused input turns into.

For a **workaround** that jsdom cannot reproduce, the remedy is a test that
pins the workaround's mechanism (for example, that halo writes go through the
staging buffer, not `bufferSubData`), plus a name that says what it works
around.

### Evidence in the PR

Each module PR's description holds a table with one row per rule: id, the
rule in a few words, the mutation, and the outcome (`types`, `caught by
<test>`, `new test <name>`, `renamed`, `not a rule: <why>`, `broken today`).
The table is the reviewable record: the owner reads outcomes, not
mutations. Rules closed as broken today are listed separately at the top.

The PR's diff holds only the remedies.

### Modules and order

One PR per module, highest risk first. Small modules are batched:

1. `src/sharing`: the pilot (22 rules)
2. `src/persistence` (25)
3. `src/worker` (15)
4. `index.html` and CSS (14)
5. `src/images` (20)
6. `src/model` (26)
7. `src/puzzle/topology` (94)
8. `src/puzzle/composable`, `src/puzzle/fractal` and the generators in
   `src/puzzle` (39)
9. `src/game` (59)
10. `src/renderer` (73)
11. `src/app` (77)
12. `src/ui` (49)
13. Everything else: `src/pwa`, `src/interaction`, `src/analytics`,
    `src/move`, `src/test-helpers`, and the two root files (18)

Each PR branches from the current `main`. This design, the triage list and
the pilot's plan travel in the pilot's PR.

### Who does it

The main session runs each module through one fresh subagent on Sonnet,
working in its own worktree. Settling a rule is many small steps in a large
codebase, so a fresh, narrow context per module costs far less than doing it
in a long-running session. The main session reviews the subagent's evidence
and spot-checks mutations before the PR goes up.

### The pilot and the go/no-go

The pilot runs `src/sharing` exactly as above. Its report adds:

- how the 22 rules closed (counts per outcome);
- subagent tokens and wall time, total and per rule, from the usage the
  subagent tool reports;
- five mutations re-run by the main session, to check they break the rule
  they claim to;
- anything in this procedure that did not work.

The report goes to the owner in the conversation once the pilot PR is up;
the PR description carries only the evidence table. Then the owner decides:

- run the remaining modules as designed;
- adjust the procedure first;
- move low-risk types (`contract`, `decision`) to approach 2;
- or stop.

### Round B

After round A has covered every module, round B takes one module at a time.
Its input is the triage's B items plus whatever round A's subagents found
hard to follow. It gets its own design when it starts.

## Left to the builder

- How remedies are grouped into commits.
- How the subagent's brief is worded, provided it carries the procedure,
  constraints and evidence format above.
- Whether two rules can share one mutation run, when one edit breaks both.
- The exact `vitest related` invocation, or an equivalent that runs every
  test file depending on the mutated one.

## Calls made by the designer, not the owner

- The worklist is committed as a historical document, not kept as GitHub
  issues.
- Bugs found are recorded, not fixed (non-goal above).
- The module order and batching.
- Sonnet for the per-module subagents, revisited after the pilot.
- Units are settled by renames, not branded types.
- A rule's remedy may edit another module; a layering conflict turns a moved
  constant into an equality test.
- Mutation runs go narrow first and widen to every dependent test file only
  before a rule is declared uncaught.
- A timeout counts as catching a mutation; new tests never rely on one.
- Tests may pin today's refusal of hostile input.
