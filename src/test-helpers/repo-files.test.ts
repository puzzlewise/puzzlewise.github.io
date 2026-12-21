import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LINT_FIXTURE_PREFIX } from './lint-fixtures.js';
import { listRepoFiles, readIfPresent } from './repo-files.js';

describe('listRepoFiles', () => {
    it('lists tracked files under the given paths', () => {
        const files = listRepoFiles('src');
        expect(files).toContain('src/model/helpers.ts');
        expect(files.every((path) => path.startsWith('src/'))).toBe(true);
    });

    it('lists untracked files too, so a scan sees a new file before it is added', () => {
        const dir = mkdtempSync('.repo-files-probe-');
        try {
            writeFileSync(join(dir, 'probe.ts'), '');
            expect(listRepoFiles(dir)).toEqual([`${dir}/probe.ts`]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('leaves out lint fixtures, because another test creates and deletes them while a scan runs', () => {
        const dir = mkdtempSync(LINT_FIXTURE_PREFIX);
        try {
            writeFileSync(join(dir, 'probe.ts'), '');
            expect(listRepoFiles('src').filter((path) => path.startsWith(LINT_FIXTURE_PREFIX))).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('readIfPresent', () => {
    it('returns undefined for a file that vanished after it was listed', () => {
        expect(readIfPresent('src/does-not-exist.ts')).toBeUndefined();
    });

    it('returns the contents of a file that exists', () => {
        expect(readIfPresent('src/test-helpers/lint-fixtures.ts')).toContain('LINT_FIXTURE_PREFIX');
    });
});
