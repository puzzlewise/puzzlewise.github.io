import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { LINT_FIXTURE_PREFIX } from './lint-fixtures.js';

export function listRepoFiles(...paths: string[]): string[] {
    const listing = spawnSync(
        'git',
        ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths],
        { encoding: 'utf8' },
    );
    if (listing.status !== 0 || listing.stdout === null) {
        throw new Error(`git ls-files failed: ${listing.error?.message ?? listing.stderr}`);
    }
    return listing.stdout.split('\0').filter((path) => path !== '' && !path.startsWith(LINT_FIXTURE_PREFIX));
}

export function readIfPresent(path: string): string | undefined {
    try {
        return readFileSync(path, 'utf8');
    } catch (error) {
        if ((error as { code?: unknown }).code === 'ENOENT') return undefined;
        throw error;
    }
}
