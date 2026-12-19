import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
    LICENSE_HEADERS,
    classifyFile,
    findComments,
    findViolations,
} from './test-helpers/comment-ban.js';
import { LINT_FIXTURE_PREFIX } from './test-helpers/lint-fixtures.js';

const MESSAGE =
    'Comments are banned in code (#835). Delete each comment listed and make the code '
    + 'carry its meaning: a clearer name, a smaller function, a type, or a test. The only '
    + 'pragmas allowed are defined in src/test-helpers/comment-ban.ts; a new kind is added '
    + 'there and nowhere else. An inline <script> or <style> block in markup is listed '
    + 'too, because nothing scans its contents: move the code into a file.';

const UNCLASSIFIED_MESSAGE =
    'The comment ban does not know these file kinds. Add each extension to '
    + 'KIND_BY_EXTENSION in src/test-helpers/comment-ban.ts: a kind that can hold comments '
    + 'is scanned, a data kind is exempt.';

interface Scan {
    scanned: string[];
    unclassified: string[];
    violations: string[];
}

function listCodeFiles(): string[] {
    const listing = spawnSync(
        'git',
        ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'src', 'scripts', 'index.html'],
        { encoding: 'utf8' },
    );
    if (listing.status !== 0 || listing.stdout === null) {
        throw new Error(`git ls-files failed: ${listing.error?.message ?? listing.stderr}`);
    }
    return listing.stdout.split('\0').filter(Boolean);
}

function readIfPresent(path: string): string | undefined {
    try {
        return readFileSync(path, 'utf8');
    } catch (error) {
        if ((error as { code?: unknown }).code === 'ENOENT') return undefined;
        throw error;
    }
}

function scan(paths: string[]): Scan {
    const result: Scan = { scanned: [], unclassified: [], violations: [] };
    for (const path of paths) {
        if (path.startsWith(LINT_FIXTURE_PREFIX)) continue;

        const kind = classifyFile(path);
        if (kind === undefined) {
            result.unclassified.push(path);
            continue;
        }
        if (kind === 'exempt') continue;

        const source = readIfPresent(path);
        if (source === undefined) continue;

        result.scanned.push(path);
        for (const comment of findViolations(path, source)) {
            result.violations.push(`${path}:${comment.line}  ${comment.text.slice(0, 60)}`);
        }
    }
    return result;
}

const { scanned, unclassified, violations } = scan(listCodeFiles());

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
        expect(unclassified, UNCLASSIFIED_MESSAGE).toEqual([]);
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

    it('leaves the lint gate fixtures to the test that owns them', () => {
        const fixtures = [`${LINT_FIXTURE_PREFIX}Ab12Cd/probe.ts`, `${LINT_FIXTURE_PREFIX}Ab12Cd/probe.tsx`];
        expect(scan(fixtures)).toEqual({ scanned: [], unclassified: [], violations: [] });
    });

    it('skips a listed file that has vanished', () => {
        expect(scan(['src/does-not-exist.ts'])).toEqual({ scanned: [], unclassified: [], violations: [] });
    });
});
