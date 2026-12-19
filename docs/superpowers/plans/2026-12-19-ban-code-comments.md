# Ban Code Comments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Comments in code fail the required `test` check, and the ~5,160 that exist today are gone.

**Architecture:** A small detection library finds every comment in a TS, CSS or markup file and decides whether it is an allowed pragma. It also finds comment syntax inside template literals, which is how the GLSL shaders are embedded. A vitest test runs it over every code file and fails on any violation. The same library drives a throwaway script that strips the existing comments in one mechanical commit. Two relocations (third-party notices, the analytics query spec) land first because that content exists only in comments today.

**Tech Stack:** TypeScript, vitest, `oxc-parser` (new dev dependency), oxlint (unchanged config).

**Spec:** `docs/superpowers/specs/2026-12-19-ban-code-comments-design.md`

## Global Constraints

- Code files are every file under `src/` and `scripts/`, plus `index.html`. Config and workflow files, `tools/`, `docs/` and root `*.config.ts` are out of scope; do not touch their comments except where Task 6 says so.
- Every commit passes `npm run lint`, `npm run build` and `npm test`. The ruleset allows only rebase merges, so each commit lands on `main` as it is.
- The strip commit (Task 4) deletes comments and the whitespace they leave. Nothing else. No rewording, no code change.
- Every file this plan creates under `src/` contains no comments at all.
- No in-file way to switch the check off, no baseline of existing comments, no pragma pattern that can hold prose.
- Nothing in `.oxlintrc.jsonc` changes except three line numbers inside comments (Task 6).
- New code is American English.
- Run npm and npx as `/Users/bot/homebrew/bin/fnm exec npm …` and `/Users/bot/homebrew/bin/fnm exec npx …` (Node comes from `.nvmrc`; the bare commands are refused in this worktree). Run tests with Node 22 only: Node 24 reddens a geometry digest, and digests are never re-recorded.
- After any interrupted test run, check for orphaned vitest workers as CLAUDE.md describes.

## Review Focus

Inputs the spec implies but would otherwise go untested. Each has a test in the task named.

1. A character outside ASCII (an em dash, an emoji) before a comment: the reported offsets must still slice out exactly the comment. A wrong unit here corrupts files during the strip. (Task 3)
2. A TS file that does not parse: the check fails naming the file; it never skips it. (Task 3)
3. A file of a kind nobody classified (`.tsx`, `.mjs`, `.md` under `src/`): the check fails until the extension is classified. (Tasks 3 and 5)
4. A pragma carrying prose (`// @ts-expect-error because…`, `// eslint-disable-next-line no-console -- why`, a docblock with a second line, `@vitest-environment this-explains-the-code` in a file where nothing reads it), a block-level disable, or a lint suppression in `scripts/`: all violations. (Task 3)
5. A file listed by git that is gone from disk by the time it is read (a deleted tracked file, or `lint-config.test.ts`'s `src/.oxlint-gate-*` fixtures mid-run): skipped, not a crash. (Task 5)

---

## Before Task 1: workspace baseline

- [ ] Install: `/Users/bot/homebrew/bin/fnm exec npm ci --ignore-scripts`
- [ ] Baseline: `npm run lint`, `npm run build`, `npm test` all pass on the branch as it stands. Record the test count and the wall time of `npm test`; later tasks compare against them.

---

### Task 1: Third-party notices

**Files:**
- Modify: `THIRD-PARTY-NOTICES.md`
- Modify: `src/palette.css` (header comment only)

**Interfaces:**
- Produces: the exact header text of `src/palette.css`, which Task 3 pins as `LICENSE_HEADERS['src/palette.css']`.

- [ ] **Step 1: Add four entries to `THIRD-PARTY-NOTICES.md`**, each shaped like the existing Lucide entry (a heading, one sentence naming the path it covers and the upstream URL, then the license text in a fenced block):

| Heading | Covers | License text, verbatim from |
|---|---|---|
| bezier-js | `src/puzzle/topology/bezier-js-port.ts`, ports of bezier-js 6.1.4 internals; <https://github.com/Pomax/bezierjs> | `gh api repos/Pomax/bezierjs/license --jq .content \| base64 -d` (begins `Copyright (c) 2023 Pomax`) |
| Fractal Jigsaw Generator | `src/puzzle/fractal/`; <https://github.com/proceduraljigsaw/Fractalpuzzlejs> | `gh api repos/proceduraljigsaw/Fractalpuzzlejs/license --jq .content \| base64 -d` (begins `MIT License`, `Copyright (c) 2021 ProceduralJigsaw`) |
| lime-elements | `src/palette.css`, modified from `src/style/color-palette-extended.css`; <https://github.com/Lundalogik/lime-elements> | the line `Copyright 2019 Lime Technologies`, a sentence stating what changed (only the hue colors are kept, written as hex values), then the full Apache License 2.0 from `gh api -H "Accept: application/vnd.github.raw" repos/spdx/license-list-data/contents/text/Apache-2.0.txt` |
| mulberry32 | `src/puzzle/seeded-random.ts`; <https://gist.github.com/tommyettinger/46a874533244883189143505d203312c> | no license text: one sentence saying it is by Tommy Ettinger and dedicated to the public domain (CC0) |

- [ ] **Step 2: Replace the header comment of `src/palette.css`** (lines 1–7) with exactly:

```css
/*
 * Modified from lime-elements' src/style/color-palette-extended.css.
 * Copyright 2019 Lime Technologies. Licensed under the Apache License,
 * Version 2.0; see THIRD-PARTY-NOTICES.md. Changed from the original: only
 * the hue colors are kept, written as hex values.
 */
```

- [ ] **Step 3: Verify.** `npx vitest run src/ui/palette.test.ts src/style.test.ts` passes.

- [ ] **Step 4: Commit** as `docs: add notices for ported third-party code`.

---

### Task 2: Analytics query spec

**Files:**
- Create: `docs/analytics-query-spec.md`
- Unchanged: `src/analytics/umami.ts` (its comments are deleted by Task 4, not here)

- [ ] **Step 1: Generate the doc with a throwaway script** (kept in the session scratchpad, not committed). `umami.ts` holds 103 JSDoc blocks. The script parses the file, attaches each JSDoc block to the declaration that directly follows it, and emits:

  - A title `# Analytics query spec`, then one sentence: this is the operator-facing query spec for the events declared in `src/analytics/umami.ts`.
  - The file's leading docblock as the introduction.
  - For each documented top-level declaration, in source order: `## \`Name\`` and the block's text.
  - For each documented member of an interface or type literal: `### \`Name.member\`` (nested members extend the path: `Name.member.sub`) and the block's text.

  Text is verbatim: strip only the `/**`, ` * ` and ` */` decoration. Two rewrites, nothing else: `{@link X}` becomes `` `X` ``, and `{@link import('…').X}` becomes `` `X` ``.

  The blocks are 1 file-level, 57 on exported declarations and 45 on property signatures. The file's only other comment, the three-line `//` comment about Core Web Vitals inside `initAnalytics` (lines 1915–1917), states external tracker behavior: append it verbatim as a last paragraph of the `` `initAnalytics` `` section.

- [ ] **Step 2: Verify the move is complete.** The script asserts, and prints, that all 103 blocks were emitted exactly once and none was left unattached. Then: `grep -c '{@link' docs/analytics-query-spec.md` prints `0`, and the section count (`grep -c '^##' …`) equals 102 (103 minus the introduction).

- [ ] **Step 3: Read the rendered doc once** for Markdown accidents: a paragraph swallowed into a code block by indentation, a line turned into a heading or a quote. Fix those by adjusting whitespace only.

- [ ] **Step 4: Commit** as `docs: move the analytics query spec out of umami.ts`.

---

### Task 3: Comment detection

**Files:**
- Create: `src/test-helpers/comment-ban.ts`
- Test: `src/test-helpers/comment-ban.test.ts`
- Modify: `package.json`, `package-lock.json` (add `oxc-parser`)
- Modify: `.github/dependabot.yml` (add `"oxc-parser"` and `"@oxc-parser/*"` to the `typescript` group's patterns)

**Interfaces:**
- Consumes: the `src/palette.css` header text from Task 1.
- Produces, from `src/test-helpers/comment-ban.ts`:

```ts
export interface FoundComment {
    start: number;
    end: number;
    line: number;
    text: string;
}
export type FileKind = 'ts' | 'css' | 'markup' | 'exempt';
export const LICENSE_HEADERS: Readonly<Record<string, string>>;
export function classifyFile(path: string): FileKind | undefined;
export function findComments(path: string, source: string): FoundComment[];
export function findEmbeddedComments(path: string, source: string): FoundComment[];
export function isAllowedComment(path: string, comment: FoundComment, index: number): boolean;
export function findViolations(path: string, source: string): FoundComment[];
```

  `start`/`end` are UTF-16 offsets into `source` with `text === source.slice(start, end)` (delimiters included); `line` is 1-based. `path` is repo-relative with forward slashes. `index` is the comment's position in `findComments`' result. `findEmbeddedComments` reports comment syntax inside template literals and returns `[]` for anything but a non-test `.ts` file. `findViolations` is the comments `isAllowedComment` rejects plus every embedded comment, ordered by `start`.

- [ ] **Step 1: Add the dependency.** `oxc-parser` at `^0.162.0`: the newest release at least 7 days old, matching the Dependabot cooldown in `.github/dependabot.yml` (0.163.0 was published 2026-12-14). Install with `--save-dev --ignore-scripts`. Then confirm `package-lock.json` lists the Linux binding CI needs: `grep -c '@oxc-parser/binding-linux-x64-gnu' package-lock.json` prints at least `1` (`npm ci` on macOS would not notice it missing).

- [ ] **Step 2: Write the failing tests** in `src/test-helpers/comment-ban.test.ts`:

```ts
describe('classifyFile', () => {
    it.each([
        ['src/a.ts', 'ts'], ['scripts/x.ts', 'ts'], ['src/style.css', 'css'],
        ['index.html', 'markup'], ['src/ui/icon.svg', 'markup'],
        ['src/images/pool.json', 'exempt'], ['src/a/__snapshots__/b.test.ts.snap', 'exempt'],
    ])('%s is %s', (path, kind) => expect(classifyFile(path)).toBe(kind));

    it.each(['src/a.tsx', 'src/a.mjs', 'src/a.js', 'src/notes.md', 'src/Makefile'])(
        'leaves %s unclassified', (path) => expect(classifyFile(path)).toBeUndefined());
});

describe('findComments in TypeScript', () => {
    const texts = (source: string) => findComments('src/a.ts', source).map((c) => c.text);

    it('finds line, block and doc comments', () => {
        expect(texts('// a\nconst x = 1; /* b */\n/** c */\n')).toEqual(['// a', '/* b */', '/** c */']);
    });
    it('reports the 1-based line', () => {
        expect(findComments('src/a.ts', 'const x = 1;\n\n// here\n')[0].line).toBe(3);
    });
    it('ignores comment-like text in strings, templates and regex literals', () => {
        expect(texts('const a = "// no"; const b = `/* no */ ${1}`; const c = /\\/\\/ no/;\n')).toEqual([]);
    });
    it('does not treat a hashbang as a comment', () => {
        expect(texts('#!/usr/bin/env node\nexport {};\n')).toEqual([]);
    });
    it('slices exactly the comment after non-ASCII text', () => {
        const source = 'const s = "— 🧩 ≤";\n// after\n';
        const [c] = findComments('src/a.ts', source);
        expect(source.slice(c.start, c.end)).toBe('// after');
        expect(c.line).toBe(2);
    });
    it('throws, naming the file, when the source does not parse', () => {
        expect(() => findComments('src/broken.ts', 'const = ;')).toThrow(/src\/broken\.ts/);
    });
});

describe('findComments in CSS', () => {
    const texts = (source: string) => findComments('src/a.css', source).map((c) => c.text);

    it('finds comments', () => expect(texts('a { color: red; /* x */ }\n/* y */')).toEqual(['/* x */', '/* y */']));
    it('ignores comment openers in strings and url()', () => {
        expect(texts('a { content: "/* no */"; background: url(http://x/*y*/z); }')).toEqual([]);
    });
    it('runs an unterminated comment to the end of the file', () => {
        expect(texts('a {}\n/* open')).toEqual(['/* open']);
    });
});

describe('findComments in markup', () => {
    it('finds HTML comments and leaves the doctype alone', () => {
        const found = findComments('index.html', '<!DOCTYPE html>\n<!-- a -->\n<p></p>');
        expect(found.map((c) => [c.line, c.text])).toEqual([[2, '<!-- a -->']]);
    });
});

describe('findComments on other paths', () => {
    it('throws for an exempt or unclassified file', () => {
        expect(() => findComments('src/a.json', '{}')).toThrow();
        expect(() => findComments('src/a.tsx', '')).toThrow();
    });
});

describe('findEmbeddedComments', () => {
    const texts = (path: string, source: string) => findEmbeddedComments(path, source).map((c) => c.text);
    const shader = 'export const FS = `void main() {\n    // why\n    x = 1.0; // trailing\n    /* block */\n}`;\n';

    it('finds line and block comments inside a template literal', () => {
        expect(texts('src/a.ts', shader)).toEqual(['// why', '// trailing', '/* block */']);
    });
    it('reports where the embedded text sits in the file', () => {
        const [c] = findEmbeddedComments('src/a.ts', shader);
        expect([c.line, shader.slice(c.start, c.end)]).toEqual([2, '// why']);
    });
    it('leaves URLs, division and ordinary strings alone', () => {
        expect(texts('src/a.ts', 'export const a = `see https://x.example/a//b ${1} 4/2`; const b = "// no";\n')).toEqual([]);
    });
    it('looks only at non-test TypeScript', () => {
        expect(texts('src/a.test.ts', shader)).toEqual([]);
        expect(texts('src/a.css', 'a { color: red; }')).toEqual([]);
    });
});

describe('findViolations', () => {
    const count = (path: string, source: string) => findViolations(path, source).length;

    it('counts embedded comments as violations', () => {
        expect(count('src/a.ts', 'export const FS = `\n// why\n`;\n')).toBe(1);
    });

    it.each([
        '// eslint-disable-next-line no-console\nconsole.log(1);\n',
        '// eslint-disable-next-line @typescript-eslint/no-explicit-any, no-console\nexport const x = 1;\n',
        '// @ts-expect-error\nexport const n: number = "x";\n',
    ])('allows the pragma in %j', (source) => expect(count('src/a.ts', source)).toBe(0));

    const jsdom = '/**\n * @vitest-environment jsdom\n */\n';

    it('allows the test-environment pragma as the first comment of a test file', () => {
        expect(count('src/a.test.ts', `${jsdom}export {};\n`)).toBe(0);
    });
    it('rejects it anywhere nothing reads it, and with any name not pinned', () => {
        expect(count('src/a.ts', `${jsdom}export {};\n`)).toBe(1);
        expect(count('src/a.test.ts', `// @ts-expect-error\nexport const n: number = "x";\n${jsdom}`)).toBe(1);
        expect(count('src/a.test.ts', jsdom.replace('jsdom', 'this-explains-the-code'))).toBe(1);
    });

    it.each([
        '// eslint-disable-next-line no-console -- because\nconsole.log(1);\n',
        '// eslint-disable-next-line\nconsole.log(1);\n',
        '/* eslint-disable-next-line no-console */\nconsole.log(1);\n',
        '/* eslint-disable */\nexport {};\n',
        '/* eslint-disable no-console */\nexport {};\n',
        '/* oxlint-disable */\nexport {};\n',
        '// oxlint-disable-next-line no-console\nconsole.log(1);\n',
        '// @ts-expect-error because reasons\nexport const n: number = "x";\n',
        '// @ts-ignore\nexport const n: number = "x";\n',
        '// @ts-nocheck\nexport {};\n',
        '/**\n * @vitest-environment jsdom\n *\n * And some prose.\n */\nexport {};\n',
        '/** @license MIT */\nexport {};\n',
        '// plain\nexport {};\n',
    ])('rejects %j', (source) => expect(count('src/a.ts', source)).toBe(1));

    it('allows a lint suppression only under src/', () => {
        const source = '// eslint-disable-next-line no-console\nconsole.log(1);\n';
        expect(count('scripts/x.ts', source)).toBe(1);
    });

    it('allows a pinned license header only as the first comment of its own file', () => {
        const header = LICENSE_HEADERS['src/palette.css'];
        expect(count('src/palette.css', `${header}\n:root {}\n`)).toBe(0);
        expect(count('src/style.css', `${header}\n:root {}\n`)).toBe(1);
        expect(count('src/palette.css', `/* x */\n${header}\n`)).toBe(2);
        expect(count('src/palette.css', `${header.replace('Lime', 'Lemon')}\n`)).toBe(1);
    });

    it('pins a license header for palette.css and nothing else', () => {
        expect(Object.keys(LICENSE_HEADERS)).toEqual(['src/palette.css']);
    });
});
```

- [ ] **Step 3: Run them and see them fail.** `npx vitest run src/test-helpers/comment-ban.test.ts` — FAIL, module not found.

- [ ] **Step 4: Implement `src/test-helpers/comment-ban.ts`.**

  - `classifyFile`: by extension — `.ts` → `ts`; `.css` → `css`; `.html`, `.svg` → `markup`; `.json`, `.snap` → `exempt`; anything else → `undefined`.
  - TS: `parseSync(path, source)` from `oxc-parser`; throw an `Error` whose message starts with the path if `errors` is non-empty; map its `comments` (`start`, `end`) to `FoundComment`.
  - CSS: a single-pass scanner that skips quoted strings (with escapes) and unquoted `url(…)`, and reports `/* … */`.
  - Markup: every `<!-- … -->`, an unterminated one running to the end.
  - Embedded: for each chunk of each template literal (the AST's `TemplateElement` nodes), `//` at the start of the chunk or directly after whitespace, running to the end of its line; and `/*` running to its `*/` or the end of the chunk. Checked against the repo: 932 chunks in 287 non-test files, one match (Task 4 Step 1).
  - `isAllowedComment`, matching the whole `comment.text`:

    | Pragma | Rule |
    |---|---|
    | Lint suppression | `/^\/\/ eslint-disable-next-line [@a-z0-9/-]+(?:, [@a-z0-9/-]+)*$/` and `path` starts with `src/` |
    | Type suppression | `/^\/\/ @ts-expect-error$/` |
    | Test environment | `/^\/\*\*\n \* @vitest-environment jsdom\n \*\/$/`, `index === 0`, and `path` ends with `.test.ts` |
    | License header | `index === 0` and `LICENSE_HEADERS[path] === comment.text` |

  - `LICENSE_HEADERS`: one key, `'src/palette.css'`, whose value is the comment from Task 1 Step 2, character for character.

  vitest only reads the test-environment pragma at the top of a test file, so anywhere else, or with a free name, it would be a place to write prose. All 98 in the repo are the first comment of a `*.test.ts` file and name `jsdom`; another environment is added to the rule when a test needs it.

- [ ] **Step 5: Run the tests and see them pass**, then `npm run lint`, `npm run build`, `npm test`.

- [ ] **Step 6: Check the pin against the real file.** In a scratch script, `findViolations('src/palette.css', <file contents>)` returns exactly one comment, the file's second: the header is allowed.

- [ ] **Step 7: Commit** as `test: add comment detection for the comment ban`.

---

### Task 4: The strip

**Files:**
- Modify: every code file that holds a comment (most of the 546 `.ts` files, both CSS files, `index.html`)
- Throwaway, in the session scratchpad, not committed: `strip.mjs`, `ast-equal.mjs`
- Modify, in its own commit first: `src/renderer/webgl/shaders.ts`

**Interfaces:**
- Consumes: `classifyFile`, `findComments`, `isAllowedComment` from Task 3 (Node 22 imports the `.ts` file directly).

- [ ] **Step 1: Delete the embedded shader comment, as its own commit.** In `src/renderer/webgl/shaders.ts`, inside the `MAIN_FS` template literal, remove the line `// Port of outsideCorner in corner-clip.ts; keep the two in step.` (line 204). It is GLSL inside a string, so the strip cannot see it, and removing it changes a shipped string, so it does not belong in the mechanical commit. Verify: a scratch call of `findEmbeddedComments` over every non-test `.ts` file returns nothing; `/Users/bot/homebrew/bin/fnm exec npx vitest run src/renderer/webgl` passes; `npm run lint`, `npm run build`, `npm test` pass. Commit as `chore: drop the comment embedded in the fragment shader`.

- [ ] **Step 2: Keep the pre-strip build.** `npm run build`, then copy `dist/` to the scratchpad as `dist-before/`.

- [ ] **Step 3: Write `strip.mjs`.** File list: `git ls-files -z -- src scripts index.html`, skipping `exempt` files. For each file, every comment that `isAllowedComment` rejects is handled by the first rule that applies:

  1. **A pragma carrying extra text is reduced, not deleted.** A line comment starting `// @ts-expect-error` becomes exactly `// @ts-expect-error`. A docblock containing a line ` * @vitest-environment <name>` becomes the three-line form `/**`, ` * @vitest-environment <name>`, ` */`. (Two of each exist.)
  2. **Own-line** (only whitespace before it on its first line and after it on its last): delete from the start of its first line through the newline ending its last.
  3. **Trailing** (code before it, nothing after): delete the comment and the whitespace before it.
  4. **Inline** (code after it on the same line; 11 exist): delete the comment and the spaces directly after it.

  Then, only at the places where rule 2 removed lines: collapse a run of blank lines to one; drop a blank line that now directly follows a line ending in `{`, `(` or `[`, or directly precedes a line starting with `}`, `)` or `]`; drop blank lines at the very start of the file. Every other line is untouched. The script prints, per kind, files changed, comments deleted, pragmas reduced.

- [ ] **Step 4: Write `ast-equal.mjs`.** For every `.ts` file the strip changed, parse `git show HEAD:<path>` and the working file with `oxc-parser`, serialize each `program` with `start`, `end`, `loc` and `range` keys dropped, and require the two strings to be equal. Print the count checked and every mismatch; exit 1 on any.

- [ ] **Step 5: Run the strip, then check it.**

  - `node ast-equal.mjs` — every changed TS file equal.
  - A scratch call of `findViolations` over the same file list — zero violations.
  - `git diff --check` — no whitespace errors introduced.
  - `git diff --stat | tail -1` — a modified line counts as one insertion, so expect roughly one per trailing comment (271 in TS), inline comment (11) and reduced pragma (4), plus a few in CSS. Insertions far above 300 mean lines were rewritten that should not have been: stop and inspect.
  - `npm run lint`, `npm run build`, `npm test` — pass, with the test count unchanged from the end of Task 3.
  - `diff -r dist-before dist` — the only differences are `index.html` (two comments gone) and the `index.html` revision inside `sw.js`. Anything else is investigated, not accepted.
  - Read the diff of ten files chosen across `src/app`, `src/puzzle/topology`, `src/ui`, tests, both CSS files and `index.html` for whitespace scars.

- [ ] **Step 6: If anything went red, fix it before the strip, not after.** `git restore src scripts index.html` to undo the strip. Make the fix while the comment is still there (for example: a test that asserts on comment text, or a rule that read a comment as meaningful), verify it, commit it as its own `fix:` or `test:` commit, and return to Step 2. None is expected: no test asserts on comment text, and bare `catch {}` already passes lint.

- [ ] **Step 7: Commit** as `chore: strip all comments from code`, with a body giving the counts from Step 3 and stating that the commit is mechanical (AST-equal per file, bundle identical apart from `index.html`). Add the paths with `git add -u`: the commit must contain only modifications to tracked files.

---

### Task 5: The ban

**Files:**
- Create: `src/comment-ban.test.ts`
- Modify: `src/lint-config.test.ts` (one new case in `describe('the gate, executed')`)

**Interfaces:**
- Consumes: `classifyFile`, `findComments`, `findViolations`, `LICENSE_HEADERS` from Task 3.

- [ ] **Step 1: Write `src/comment-ban.test.ts`.**

  A local `listCodeFiles(): string[]` runs `git ls-files -z --cached --others --exclude-standard -- src scripts index.html` via `spawnSync` (untracked new files are included, ignored output is not). A local `scan(paths: string[]): { scanned: string[]; unclassified: string[]; violations: string[] }` classifies each path, does not read `exempt` files, and skips a path whose file no longer exists when read. The suite runs `scan(listCodeFiles())` once.

```ts
const MESSAGE =
    'Comments are banned in code (#835). Delete each comment listed and make the code '
    + 'carry its meaning: a clearer name, a smaller function, a type, or a test. The only '
    + 'pragmas allowed are defined in src/test-helpers/comment-ban.ts; a new kind is added '
    + 'there and nowhere else.';

describe('the comment ban', () => {
    it('scans every kind of code file', () => {
        for (const anchor of [
            'src/main.ts', 'scripts/harvest-backup-pool.ts', 'src/style.css',
            'src/ui/rotate-handle-icon.svg', 'index.html', 'src/comment-ban.test.ts',
        ]) {
            expect(scanned).toContain(anchor);
        }
    });

    it('finds no file of an unclassified kind', () => {
        expect(unclassified).toEqual([]);
    });

    it('finds no comments in code', () => {
        expect(violations, MESSAGE).toEqual([]);
    });

    it('keeps each pinned license header in place', () => {
        for (const [path, header] of Object.entries(LICENSE_HEADERS)) {
            expect(findComments(path, readFileSync(path, 'utf8'))[0]?.text).toBe(header);
        }
    });

    it('reports a file of an unclassified kind', () => {
        expect(scan(['src/probe.tsx']).unclassified).toEqual(['src/probe.tsx']);
    });

    it('skips a listed file that has vanished', () => {
        expect(scan(['src/does-not-exist.ts'])).toEqual({ scanned: [], unclassified: [], violations: [] });
    });
});
```

  `scanned` is the list of paths that were read and checked. `unclassified` is the list of paths `classifyFile` returned `undefined` for. `violations` is one string per violation: `` `${path}:${line}  ${text.slice(0, 60)}` ``.

- [ ] **Step 2: Run it.** `npx vitest run src/comment-ban.test.ts` — PASS (the tree is already clean).

- [ ] **Step 3: Watch it fail, six ways,** undoing each before the next:

  - Delete the header comment of `src/palette.css` → `keeps each pinned license header in place` fails.
  - Add `// why` above a line in `src/main.ts` → fails listing `src/main.ts:<line>  // why` under `MESSAGE`.
  - Add `/* eslint-disable */` as the first line of `src/diagnostics.ts` → fails listing it.
  - Create `src/probe.tsx` (empty) → `finds no file of an unclassified kind` fails listing it.
  - Create untracked `src/probe.ts` containing `// x` → fails listing it.
  - Add a line `// x` inside the `MAIN_FS` template literal in `src/renderer/webgl/shaders.ts` → fails listing it.

  Finish with `git status --short` showing only the two files of this task.

- [ ] **Step 4: Add the executed case to `src/lint-config.test.ts`,** after `fails the build on a stale disable directive`:

```ts
    it('fails the build on a made-up rule name beside one that fires', () => {
        const directive = ['// eslint', 'disable-next-line no-console, this-rule-does-not-exist'].join('-');
        const { status, output } = lintFixture(
            `${directive}\nexport function f(): void { console.log("x"); }\n`,
        );
        expect(status, output).toBe(1);
    });
```

  It passes as written: this pins existing oxlint behavior the pragma grammar depends on. A made-up name on its own takes the same path as the stale-directive case above; the way to smuggle prose is a made-up name beside a rule that really fires, which oxlint reports per name.

- [ ] **Step 5: Run everything.** `npm run lint`, `npm run build`, `npm test` — pass; the run with `lint-config.test.ts` and `comment-ban.test.ts` in the same invocation passes three times in a row (the fixture-directory race).

- [ ] **Step 6: Commit** as `test: ban comments in code`.

---

### Task 6: CLAUDE.md and stale line references

**Files:**
- Modify: `CLAUDE.md`
- Modify: `.oxlintrc.jsonc` (comments only)

- [ ] **Step 1: Replace the whole "Comment policy" section of `CLAUDE.md`** (from its `##` heading to the line before `## The oxlint config's disabled rules are load-bearing`) with exactly:

```markdown
## Comments: banned in code, intent-only in config

**Code.** Comments are banned in every file under `src/` and `scripts/` and
in `index.html`. `src/comment-ban.test.ts` enforces it, and
`src/test-helpers/comment-ban.ts` holds the complete pragma allowlist; a new
pragma kind or pinned license header is an edit there. Comment syntax inside
a template literal in non-test source (the GLSL in the shaders) is banned the
same way. To read a file as it was before its comments were stripped:
`git show pre-comment-strip:<path>`.

**Config and workflow files** (`.github/**`, `.oxlintrc.jsonc`,
`wrangler.jsonc`, `tsconfig*.json`, `.env`, `.gitignore`, `vite.config.ts`)
keep comments, held to this bar:

- A comment carries only what an agent cannot recover from the file itself:
  why this setting (rationale, rejected alternatives, constraints), or a fact
  the file cannot express (an external contract, a third-party bug with a
  pointer, security rationale, an issue reference). Never restate, summarize,
  narrate history, or leave markers.
- Every comment carries significant cost: review loops here have burned whole
  rounds "fixing" comment prose without changing a line of code. Add one only
  when it is definitely worth its upkeep. A comment not clearly worth it is
  deleted in its entirety, not corrected, and deletion is the default remedy
  a reviewer proposes for any comment finding.
- In workflows a step's `name:` already summarizes it. Form does not decide:
  `.oxlintrc.jsonc`'s rule-group banners are the only record of the
  noise-vs-actively-wrong split described below, so they stay.

`docs/analytics-query-spec.md` is the operator-facing query spec for the
events in `src/analytics/umami.ts`: keep it **accurate**. Spec means facts
the code cannot express — external API behaviour, query semantics,
absent-property caveats. Never restate behaviour readable from the source
(call sites, spend patterns, coverage claims): those claims drift, and PR
#543 spent an entire review round on exactly that. When a change falsifies
such a claim, shed it rather than extend it.
```

- [ ] **Step 2: Drop four line numbers the strip invalidated.** In `CLAUDE.md`: `` at `src/pwa/sw.ts:30` `` → `` in `src/pwa/sw.ts` ``. In `.oxlintrc.jsonc` comments: `sw-error-bridge.ts:87` → `sw-error-bridge.ts`, `(curve.ts:532)` → `(curve.ts)`, `(compose.ts:168)` → `(compose.ts)`. No other comment is touched.

- [ ] **Step 3: Verify.** `grep -n -E '\.(ts|css|html):[0-9]+' CLAUDE.md .oxlintrc.jsonc` prints nothing. The new section is shorter than the old one (`git diff --stat CLAUDE.md` shows more deletions than insertions). `npm run lint` and `npx vitest run src/lint-config.test.ts` pass.

- [ ] **Step 4: Commit** as `docs: replace the comment policy with the comment ban`.

---

### Task 7: Pull request

- [ ] **Step 1: Final check on the branch head.** `npm run lint`, `npm run build`, `npm test`; `git log --oneline origin/main..HEAD` shows the spec, this plan, and one commit per task in the order 1, 2, 3, the shader comment, (any pre-fix), 4, 5, 6.

- [ ] **Step 2: Ask Adrian before pushing.** Pushing the branch and opening the pull request are not covered by approval of this plan.

- [ ] **Step 3: Push** `ban-comments` and open a pull request titled `chore: ban comments in code`, closing #835. The description gives: what is banned and where; the strip's counts; the neutrality proof (AST-equal file count, the `dist` comparison result); the embedded shader comment's own commit and any other pre-fix commit, with why; and that the `pre-comment-strip` tag CLAUDE.md names does not exist until the step below is done.

- [ ] **Step 4: Watch CI to completion** and report its result.

## After the merge

Not part of the pull request. Owner: Claude, once Adrian says the pull request is merged.

- [ ] Fetch `main`, find the commit whose subject is `chore: strip all comments from code`, tag its parent `pre-comment-strip`, and push the tag after asking.
