import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import oxlintrcSrc from '../.oxlintrc.jsonc?raw';
import packageJson from '../package.json';
import tsconfigSrc from '../tsconfig.json?raw';
import ciWorkflow from '../.github/workflows/ci.yml?raw';
import { LINT_FIXTURE_PREFIX } from './test-helpers/lint-fixtures.js';

function stripJsoncComments(source: string): string {
    let out = '';
    let inString = false;
    let escaped = false;

    for (let i = 0; i < source.length; i++) {
        const ch = source[i];

        if (inString) {
            out += ch;
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }

        if (ch === '"') {
            inString = true;
            out += ch;
            continue;
        }

        if (ch === '/' && source[i + 1] === '/') {
            while (i < source.length && source[i] !== '\n') i++;
            out += '\n';
            continue;
        }

        if (ch === '/' && source[i + 1] === '*') {
            i += 2;
            while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
            i++;
            out += ' ';
            continue;
        }

        out += ch;
    }

    return out;
}

const VALUE_FLAGS = new Set(['-c', '--config']);

interface OxlintConfig {
    categories?: Record<string, unknown>;
    rules?: Record<string, unknown>;
    options?: { typeAware?: unknown; reportUnusedDisableDirectives?: unknown };
    ignorePatterns?: unknown;
    overrides?: { files?: unknown; rules?: Record<string, unknown> }[];
}

const config = JSON.parse(stripJsoncComments(oxlintrcSrc)) as OxlintConfig;
const tsconfig = JSON.parse(stripJsoncComments(tsconfigSrc)) as { include: string[] };

describe('the oxlint config guard', () => {
    it('parses the JSONC config, comments and all', () => {
        expect(config.options).toBeDefined();
    });

    it('keeps a `//` inside a string out of the comment stripper', () => {
        const parsed = JSON.parse(
            stripJsoncComments('{"a": "http://x", // trailing\n "b": 1}'),
        ) as { a: string; b: number };
        expect(parsed).toEqual({ a: 'http://x', b: 1 });
    });

    it('strips block comments too, which tsconfig.json uses', () => {
        const parsed = JSON.parse(
            stripJsoncComments('{"a": 1, /* note */ "b": "/* not a comment */"}'),
        ) as { a: number; b: string };
        expect(parsed).toEqual({ a: 1, b: '/* not a comment */' });
    });

    it('parses tsconfig.json, which the scope check reads', () => {
        expect(tsconfig.include.length).toBeGreaterThan(0);
    });
});

describe('.oxlintrc.jsonc', () => {
    it('runs type-aware rules', () => {
        expect(config.options?.typeAware).toBe(true);
    });

    it('fails the build on an unused disable directive, not just warns', () => {
        expect(config.options?.reportUnusedDisableDirectives).toBe('error');
    });

    it('ignores the paths no tsconfig covers', () => {
        expect(config.ignorePatterns).toEqual([
            '/scripts/', '/tools/', '/docs/', '/*.config.ts',
        ]);
        for (const pattern of config.ignorePatterns as string[]) {
            expect(pattern.startsWith('/')).toBe(true);
        }
    });

    it('keeps every violation at error severity, not warning', () => {
        expect(config.categories).toEqual({
            correctness: 'error',
            suspicious: 'error',
        });
    });

    it('pins exactly which rules are disabled', () => {
        const off = Object.entries(config.rules ?? {})
            .filter(([, severity]) => severity === 'off')
            .map(([rule]) => rule)
            .sort();
        expect(off).toEqual([
            'no-underscore-dangle',
            'typescript/consistent-return',
            'typescript/no-unnecessary-boolean-literal-compare',
            'typescript/no-unnecessary-type-assertion',
            'typescript/no-unsafe-type-assertion',
            'typescript/unbound-method',
            'unicorn/consistent-function-scoping',
            'unicorn/no-array-reverse',
            'unicorn/no-array-sort',
            'unicorn/require-post-message-target-origin',
        ]);
    });

    it('keeps every per-rule severity at error or off, never warn', () => {
        const severities = [
            ...Object.values(config.rules ?? {}),
            ...(config.overrides ?? []).flatMap((o) => Object.values(o.rules ?? {})),
        ];
        expect(severities.length).toBeGreaterThan(0);
        for (const severity of severities) {
            expect(['error', 'off']).toContain(severity);
        }
    });

    it('keeps the two exemptions in separate overrides entries', () => {
        expect(config.overrides).toHaveLength(2);

        const approx = config.overrides?.find(
            (o) => o.rules && 'oxc/approx-constant' in o.rules,
        );
        expect(approx?.files).toEqual(['**/*.test.ts']);

        const console_ = config.overrides?.find(
            (o) => o.rules && 'no-console' in o.rules,
        );
        expect(console_?.files).toEqual([
            '**/*.test.ts',
            'src/diagnostics.ts',
            'src/rooms/server/room-log.ts',
        ]);
        expect(console_?.rules).not.toHaveProperty('oxc/approx-constant');
    });
});

describe('the lint scripts', () => {
    const scripts = packageJson.scripts as Record<string, string | undefined>;

    it('lints every directory tsconfig.json type-checks', () => {
        const argv = (scripts.lint ?? '').replace(/^oxlint\s*/, '').split(/\s+/).filter(Boolean);
        const linted: string[] = [];
        for (let i = 0; i < argv.length; i++) {
            if (VALUE_FLAGS.has(argv[i])) { i++; continue; }
            if (argv[i].startsWith('-')) continue;
            linted.push(argv[i]);
        }
        expect(linted).toEqual(tsconfig.include);
    });

    it('ignores directory-scoped configs under the linted tree', () => {
        expect(scripts.lint).toContain('--disable-nested-config');
        expect(scripts['lint:fix']).toContain('--disable-nested-config');
        expect(scripts.lint).toContain('-c .oxlintrc.jsonc');
        expect(scripts['lint:fix']).toContain('-c .oxlintrc.jsonc');
    });

    it('autofixes over that same scope', () => {
        expect(scripts['lint:fix']).toBe(`${scripts.lint ?? ''} --fix`);
    });

    it('runs inside the single CI job that is a required check', () => {
        const jobsBlock = ciWorkflow.slice(ciWorkflow.indexOf('\njobs:'));
        const jobs = (jobsBlock.match(/^ {2}([\w-]+):$/gm) ?? []).map((s) => s.trim());
        expect(jobs).toEqual(['test:']);

        expect(jobsBlock).toMatch(/^\s*- run: npm run lint\s*$/m);
        const lintAt = jobsBlock.search(/^\s*- run: npm run lint\s*$/m);
        const buildAt = jobsBlock.search(/^\s*- run: npm run build\s*$/m);
        expect(jobsBlock).not.toContain('continue-on-error');
        expect(lintAt).toBeGreaterThan(-1);
        expect(buildAt).toBeGreaterThan(-1);
        expect(lintAt).toBeLessThan(buildAt);
    });
});

describe('the gate, executed', () => {
    beforeAll(() => {
        for (const entry of readdirSync('src')) {
            if (entry.startsWith('.oxlint-gate-')) {
                rmSync(join('src', entry), { recursive: true, force: true });
            }
        }
    });

    function lintArgv(probePath: string): string[] {
        const argv = (packageJson.scripts as Record<string, string>).lint
            .replace(/^oxlint\s*/, '')
            .split(/\s+/)
            .filter(Boolean);
        const flags: string[] = [];
        for (let i = 0; i < argv.length; i++) {
            if (VALUE_FLAGS.has(argv[i])) { flags.push(argv[i], argv[i + 1]); i++; continue; }
            if (argv[i].startsWith('-')) flags.push(argv[i]);
        }
        return [...flags, probePath];
    }

    function lintFixture(contents: string, extraFiles: Record<string, string> = {}) {
        const dir = mkdtempSync(LINT_FIXTURE_PREFIX);
        try {
            writeFileSync(join(dir, 'probe.ts'), contents);
            for (const [name, body] of Object.entries(extraFiles)) {
                writeFileSync(join(dir, name), body);
            }
            const r = spawnSync('node_modules/.bin/oxlint', lintArgv(join(dir, 'probe.ts')), {
                encoding: 'utf8',
            });
            return {
                status: r.error ? -1 : (r.status ?? -1),
                output: [r.error?.message, r.stdout, r.stderr].filter(Boolean).join('\n'),
            };
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }

    it('fails the build on a real violation', () => {
        const { status, output } = lintFixture('export function f(): void { console.log("x"); }\n');
        expect(status, output).toBe(1);
    });

    it('fails the build on a stale disable directive', () => {
        const directive = ['// eslint', 'disable-next-line no-console'].join('-');
        const { status, output } = lintFixture(`${directive}\nexport const x = 1;\n`);
        expect(status, output).toBe(1);
    });

    it('fails the build on a made-up rule name beside one that fires', () => {
        const directive = ['// eslint', 'disable-next-line no-console, this-rule-does-not-exist'].join('-');
        const { status, output } = lintFixture(
            `${directive}\nexport function f(): void { console.log("x"); }\n`,
        );
        expect(status, output).toBe(1);
    });

    it('fails the build on a type-aware violation', () => {
        const { status, output } = lintFixture('export function f(): void { throw "x"; }\n');
        expect(status, output).toBe(1);
    });

    it('ignores a nested config that would otherwise silence the subtree', () => {
        const { status, output } = lintFixture(
            'export function f(): void { console.log("x"); }\n',
            { '.oxlintrc.json': '{}\n' },
        );
        expect(status, output).toBe(1);
    });

    it('passes a clean file, so the cases above are not vacuous', () => {
        const { status, output } = lintFixture('export const x = 1;\n');
        expect(status, output).toBe(0);
    });
});
