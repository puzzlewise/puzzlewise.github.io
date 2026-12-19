# Ban code comments — design (#835)

## Intent

AI agents write all the code in this repo. A comment gives an agent a cheap
way to "improve" unclear code: explain it instead of fixing it. The repo's
answer so far has been instructions — CLAUDE.md's six-category comment policy
— and agents have still spent whole review rounds writing, correcting and
re-correcting comment prose.

Issue #835 replaces the instructions with a structural ban: comments in code
fail the build, so the only way to make code understandable is to write
better code. Enforcement is a check, not a paragraph in CLAUDE.md.

## Goals

- No comment can be added to code without failing the required `test` check.
- The roughly 5,160 comments that exist in code today are deleted in one
  purely mechanical commit.
- Two things that exist only in comments and must survive are relocated
  first: the analytics query spec and the third-party notices.
- CLAUDE.md's comment policy shrinks to what the check does not cover.

## Non-goals

- Improving the code whose comments are removed. That is a follow-up project
  (subagents, working from the strip commit's diff), not this work.
- Config and workflow files: `.github/**`, `.oxlintrc.jsonc`,
  `wrangler.jsonc`, `tsconfig*.json`, `.env`, `.gitignore`, and root-level
  `*.config.ts` (`vite.config.ts`). Their comments stay, under a trimmed
  CLAUDE.md policy.
- `tools/` (Python) and `docs/`.
- Policing prose in ordinary string literals, test titles or identifiers.
  Comment syntax inside template literals is covered: see "The check".
- The deployed bundle carrying no third-party license notices at all
  (bezier-js, earcut and lz-string are bundled without theirs). That gap
  predates this work and the strip does not change it: source comments never
  reached the bundle.

## Anti-goals

- Any way to switch the check off from inside a file: a disable directive, a
  magic comment, an ignore marker.
- A baseline or grandfather list of existing comments.
- A pragma pattern loose enough to hold prose.
- Rewording a comment, or touching code, in the strip commit.
- Re-adding the deleted rationale as instructions in CLAUDE.md.

## Constraints

Found in the repo, 2026-12-19, on `main` at `9c8545c8`:

- **Volume.** 546 tracked `.ts` files under `src/` and `scripts/` hold 5,161
  prose comments (2,527 in source, 2,627 in tests, 7 in scripts), about
  10,300 lines of 98,500. The two CSS files hold 33 comments (117 lines);
  `index.html` holds 2 comments.
- **Functional comments in that TS.** 98 `@vitest-environment` docblocks (2
  carry extra text), 16 `eslint-disable-next-line` directives (none with a
  description), 4 `@ts-expect-error` (2 with trailing prose). Nothing else:
  no block-level disables, no `@ts-ignore`, no `@__PURE__`, no legal
  (`/*!`, `@license`) comments.
- **A lint rule alone is not a ban.** A custom oxlint rule (JS plugin) was
  probed against the real config on oxlint 1.97.0. It works with type-aware
  linting, but `/* eslint-disable */` or `/* oxlint-disable */` at the top of
  a file silences it entirely, including its report on that directive. oxlint
  also only lints `src`, and its plugin API is alpha and outside semver while
  Dependabot merges majors here unattended.
- **oxlint already closes the directive loophole inside `src/`.** With the
  real config, a `// eslint-disable-next-line` naming an unknown rule, a
  known rule that reports nothing, or an unknown name beside a used one all
  fail with "Unused eslint-disable directive". So under `src/` a directive
  cannot carry prose. `scripts/` is not linted, so there it could.
- **Provenance comments.** Five exist:
  - `src/puzzle/topology/bezier-js-port.ts` — bezier-js, MIT. Upstream
    `LICENSE`: `Copyright (c) 2023 Pomax`. The comment has no permission
    notice.
  - `src/puzzle/fractal/index.ts` — Fractalpuzzlejs, MIT. Upstream `LICENSE`:
    `Copyright (c) 2021 ProceduralJigsaw`. The comment has neither copyright
    line nor permission notice.
  - `src/palette.css` — ported from lime-elements'
    `src/style/color-palette-extended.css`, Apache-2.0, `Copyright 2019 Lime
    Technologies`. Upstream's file carries no license header and the repo has
    no `NOTICE` file.
  - `src/puzzle/seeded-random.ts` — mulberry32, from a gist dedicated to the
    public domain (CC0). Nothing is required.
  - `src/ui/tool-icons.ts` — Lucide (ISC) and Feather (MIT), already in
    `THIRD-PARTY-NOTICES.md`.
- **Licenses and where a notice must live** (a reading of the license texts,
  not legal advice). MIT, ISC, BSD, BSL-1.0 and CC-BY-4.0 fix no location: a
  notices file satisfies them. Two shapes do reach into the file itself:
  change-marking — Apache-2.0 §4(b), "You must cause any modified files to
  carry prominent notices stating that You changed the files", and GPL-2.0
  §2(a) — and header retention when the copied file already carries one —
  MPL-2.0 §3.4, EPL-2.0 §3.3, Zlib clause 3. `palette.css` is the one
  existing case: a modified port of an Apache-2.0 file.
- **`src/analytics/umami.ts`** is 2,009 lines, most of them doc comments.
  CLAUDE.md names those the operator-facing query spec.
- **Line references the strip invalidates:** `src/pwa/sw.ts:30` in CLAUDE.md;
  `sw-error-bridge.ts:87`, `curve.ts:532` and `compose.ts:168` in
  `.oxlintrc.jsonc` comments.
- **`lint-config.test.ts` creates and deletes `src/.oxlint-gate-*`
  directories** during the test run. A check that walks `src/` in the same
  run races with them.
- **Embedded code.** `src/renderer/webgl/shaders.ts` holds the GLSL shaders
  as template literals, and one contains a GLSL comment (`// Port of
  outsideCorner in corner-clip.ts; keep the two in step.`). To the parser it
  is a string: a strip leaves it, a comment check never sees it, and it ships
  in the bundle. Across the 932 template-literal chunks in the 287 non-test
  `.ts` files it is the only text that looks like a comment.
- **Unminified build output.** Vite does not minify `index.html`, so its two
  comments reach `dist/index.html` today.
- There are no open pull requests.

## Approaches

**What happens to the existing comments**

1. **Delete them all in one mechanical commit** — chosen (agreed in
   conversation). The check is then absolute and small. Rationale comments go
   too, recoverable from git, and the digest-pinned geometry modules
   (`apply-tabs.ts`, `dcel.ts`, `curve-clamp.ts`) lose explanations their code
   is not allowed to replace. Accepted.
2. Freeze them behind a baseline of comment hashes: deletable, never added or
   edited. Rejected: nothing is lost, but agents must regenerate the baseline
   on every deletion or code move, and thousands of comments linger and rot.

**How far the ban reaches**

1. **Code only** — chosen (agreed in conversation). The issue's lever is
   "write better code instead", and YAML and JSON have no better code to
   write; the comments there are security rationale for the unattended-merge
   pipeline and operator notes.
2. Everything with a comment syntax. Rejected for now: a deleted reason in
   config is simply gone. Widening later is a small addition to the same
   check.

**How the ban is enforced**

1. An oxlint custom rule. Rejected: bypassable from inside a file, blind to
   `scripts/`, CSS and HTML, and built on an alpha API (see Constraints).
2. **A structural test** — chosen (agreed in conversation). One test parses
   every code file and fails on any comment outside the pragma grammar.
   Nothing written in a file can suppress it, one mechanism covers TS, CSS
   and HTML, and the lint config stays untouched. It follows `main.test.ts`
   and `lint-config.test.ts`. It reports from `npm test`, CI's last step.
3. The same checker as its own lint script and CI step. Rejected: earlier
   feedback, but a second entry point that needs its own tests pinning that
   the step exists and cannot be skipped.

## Design

### What counts as code

Every tracked file under `src/` and `scripts/`, plus `index.html`, by
extension:

| Extension | Treatment |
|---|---|
| `.ts` | checked as TypeScript |
| `.css` | checked as CSS |
| `.html`, `.svg` | checked as markup |
| `.json`, `.snap` | exempt: no comment syntax, or generated by vitest |
| anything else | the test fails until the extension is classified here |

The last row is the point: a new kind of file can never pass unseen. (The
`.svg` row and the fail-closed row are my call, from the reviewer's check;
the one SVG today, `src/ui/rotate-handle-icon.svg`, has no comments.)

### The check

A vitest test at the `src/` root (`src/comment-ban.test.ts`), beside
`lint-config.test.ts` and `main.test.ts`.

- **TypeScript:** parse with `oxc-parser`, added as an explicit dev
  dependency. It is the parser oxlint is built on and returns every comment
  with its offsets. A file that fails to parse fails the test.
- **CSS:** find `/* … */` outside strings and `url()`.
- **Markup:** any `<!--` in an `.html` or `.svg` file is a comment.
- **Embedded code:** in a `.ts` file that is not a test, comment syntax
  inside a template literal is a violation too: `//` at the start of a chunk
  or after whitespace, and `/* … */`. This closes the shaders, which would
  otherwise be the one place left to explain code instead of fixing it
  (agreed in conversation). Test files are exempt because their fixtures
  hold comment text on purpose. A template literal that legitimately needs
  such text fails until the checker is edited.
- Every comment that is not an allowed pragma is a violation. The failure
  lists each as `path:line` with the start of its text, under one message:
  comments are banned in code (#835); delete the comment and make the code
  carry the meaning (a name, a smaller function, a type, a test); pragma
  kinds are added in the checker and nowhere else.
- **Not vacuous.** The test asserts that the scanned set contains known
  anchors from each kind (`src/main.ts`, `scripts/harvest-backup-pool.ts`,
  `src/style.css`, `index.html`, and the checker's own file), so a broken
  walk cannot pass by scanning nothing.
- The detection functions are unit-tested on string fixtures: comment-like
  text inside strings, template literals, regex literals and `url()` is not a
  comment; line, block and JSDoc comments are; every allowed pragma passes;
  every near-miss fails (see below).

### Pragmas

The complete allowlist. Each entry must match the **whole** comment.

| Pragma | Exact form |
|---|---|
| Lint suppression | `// eslint-disable-next-line <rule>[, <rule>…]`, rule names only, no `--` description; under `src/` only |
| Type suppression | `// @ts-expect-error`, nothing after it |
| Test environment | a docblock holding only `@vitest-environment jsdom`, as the first comment of a `*.test.ts` file |
| License header | the first comment of a named file, equal to a text pinned for that file in the checker |

The test-environment pragma is pinned to where vitest reads it; anywhere
else, or with a free name, it would be a place to write prose. Another
environment name is added when a test needs it.

Everything else is a violation, including: a block-level `eslint-disable` or
`oxlint-disable`, `@ts-ignore`, `@ts-nocheck`, and any pragma followed by
prose. Adding a pragma kind, or a pinned license header, is an edit to the
checker — visible in review.

The license header is pinned as verbatim text per file, not as a pattern: a
pattern loose enough for upstream headers also admits prose, and the
retention licenses forbid altering the text anyway. It has one entry,
`src/palette.css`.

The lint suppression is allowed only under `src/`, because that is where
oxlint runs and rejects a directive that suppresses nothing (see
Constraints); in `scripts/` it would be a free-text channel. That rejection
is what keeps the pragma from holding prose, so it gets its own executed
case beside the existing ones in `lint-config.test.ts`: a directive naming a
rule that does not exist fails lint. (My call, from the reviewer's check.)
Nothing in `.oxlintrc.jsonc` changes.

### Relocations before the strip

Two commits, before any comment is deleted.

**Third-party notices.** `THIRD-PARTY-NOTICES.md` gains an entry per source,
in the shape of the existing Lucide entry: the path it covers, the upstream
URL and version where known, the upstream copyright line verbatim, and the
full license text.

- bezier-js — covers `src/puzzle/topology/bezier-js-port.ts`. MIT.
- Fractalpuzzlejs — covers `src/puzzle/fractal/`. MIT.
- lime-elements — covers `src/palette.css`. Full Apache-2.0 text, which
  §4(a) requires a copy of.
- mulberry32 — covers `src/puzzle/seeded-random.ts`. Public domain; a
  one-line courtesy credit, no license text. (My call.)

`src/palette.css`'s header comment is rewritten in the same commit to the
text the checker will pin. It states the upstream file, the copyright line,
the license, that the file was changed, and points at
`THIRD-PARTY-NOTICES.md`. Keeping this notice in the file is my call, on the
conservative reading of Apache-2.0 §4(b); the alternative is to treat the
port as not a "modified file", move the credit to the notices file with the
others, and not build the license-header pragma at all.

**Analytics query spec.** The doc comments in `src/analytics/umami.ts` move
to `docs/analytics-query-spec.md`: verbatim, organized by event type and then
field, with the type and property names as headings so each paragraph stays
findable from the code. `{@link X}` becomes the plain name. Nothing is
reworded or pruned in this move. The comments themselves stay in `umami.ts`
until the strip commit, so that commit is the only one that deletes comments.

### The strip

One commit. A throwaway script, not committed, built on the checker's own
comment finder:

- Deletes every comment in the code files that is not an allowed pragma.
- A comment alone on its lines takes those lines with it. A trailing comment
  takes the whitespace before it. Blank lines left doubled, or left against a
  brace, by a removal are collapsed. No other line changes.
- The four pragmas carrying extra text are reduced to the bare pragma.
- `src/palette.css`'s pinned header is left alone.

The commit contains nothing else, so its diff is the complete list of what
was removed — the work list for the follow-up.

### Proof the strip is neutral

All of these hold before the pull request is opened, and are reported in its
description:

1. For every TS file, the AST parsed before and after the strip is equal once
   positions and comments are dropped.
2. `dist/` built from the commit before the strip and from the strip commit
   is byte-identical, except `dist/index.html` (the two comments) and that
   file's precache revision in `dist/sw.js`. Any other difference is
   investigated, not accepted.
3. `npm run lint`, `npm run build` and `npm test` pass on the strip commit,
   geometry digests included.
4. Anything the strip would turn red — a lint rule that read a comment as
   meaningful, a test that asserted on comment text — is fixed in its own
   commit **before** the strip, while the comment is still there, and listed
   in the description. Rebase merges put every commit on `main`, so the
   strip commit itself must be green, and it must stay purely mechanical.
   None is known today: no test asserts on comment text, and bare `catch {}`
   already passes lint in `src/analytics/distinct-id.ts`. (My call, from the
   reviewer's check.)

### CLAUDE.md

- The "Comment policy" section is replaced by a shorter one. Code: comments
  are banned, `src/comment-ban.test.ts` enforces it and holds the pragma
  allowlist. Config and workflow files: today's policy, restated for those
  files only (intent and not-in-the-code information, weighed against its
  upkeep, deleted rather than corrected). The section must end up shorter
  than it is now.
- Removed with it: the digest-pinned-modules exception and the pragma
  carve-out, both now moot.
- The `umami.ts` carve-out points at `docs/analytics-query-spec.md` and keeps
  its accuracy rule.
- One line names the tag (below) as the way to read a file as it was before
  the strip. (My call.)
- `src/pwa/sw.ts:30` loses its line number. The three line references in
  `.oxlintrc.jsonc` comments lose theirs too; no other config comment is
  touched.

### Commit order and the tag

One pull request, every commit green:

1. Third-party notices, and the pinned `palette.css` header.
2. The analytics query spec doc.
3. Comment detection, its tests and the `oxc-parser` dependency. It lands
   before the strip so the strip runs on committed, tested code.
4. The embedded shader comment, deleted by hand: it changes a shipped string,
   so it cannot be part of the mechanical commit.
5. Fixes for anything the strip would turn red, if any.
6. The strip.
7. The test that enforces the ban. It lands after the strip because it would
   be red before.
8. CLAUDE.md, and the stale line references.

The ruleset allows only rebase merges, so the strip lands on `main` as its
own commit with a new SHA. After the merge, its parent on `main` is tagged
`pre-comment-strip` and the tag is pushed.

## Left to the builder

- Where the detection helpers live (in the test file or under
  `src/test-helpers/`), and how files are enumerated — `git ls-files` or a
  filesystem walk. A walk must skip dot-directories under `src/` (the
  `.oxlint-gate-*` race) and ignored output such as `scripts/diag-output/`.
- The CSS comment finder: a small scanner or a parser. If a parser, it is an
  explicit dev dependency, not a transitive one.
- Whether `oxc-parser` joins a Dependabot group in `.github/dependabot.yml`.
- The exact wording of the failure message, of the `palette.css` header, and
  of the trimmed CLAUDE.md section.
- The layout of `docs/analytics-query-spec.md` beyond "by event, then field".
- Whether the tests that carry their own comment strippers (`main.test.ts`,
  `blocked-photographers.test.ts`, `style.test.ts`) need any change. Expected:
  none.

## Follow-ups, not this work

- Subagents improve the code that lost its comments, working from the strip
  commit's diff and the `pre-comment-strip` tag. First item: the deleted
  shader comment stated a rule (the GLSL `outsideCorner` must stay in step
  with `corner-clip.ts`) that nothing enforces; enforce it in code.
- Third-party license notices in the deployed bundle.
