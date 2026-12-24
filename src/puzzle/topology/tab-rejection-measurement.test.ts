import { describe, it, expect } from 'vitest';
import { createSeededRandom } from '../seeded-random.js';
import { sineCutGenerator } from './sine-cut-generator.js';
import { triangularCutGenerator } from './triangular-cut-generator.js';
import { buildDCEL } from './dcel.js';
import { applyTabs } from './apply-tabs.js';
import { preloadTracedTabGenerator } from './traced-tab-loader.js';
import { getTabGenerator } from './generator-registry.js';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const RUN = env.MEASURE_TABS === '1';

describe('traced-tab rejection measurement', () => {
    (RUN ? it : it.skip)('reports the flat-edge rate at the user settings', { timeout: 300_000 }, async () => {
        const cfg = { cols: 16, rows: 12, ha: 0.5, hf: 8, va: 0.5, vf: 6 };
        const frame = { width: 1600, height: 1200 };
        const SEEDS = 15;

        await preloadTracedTabGenerator();
        const generator = getTabGenerator('traced');

        let total = 0;
        let accepted = 0;
        const rungCommits = [0, 0, 0, 0];
        for (let s = 0; s < SEEDS; s++) {
            const random = createSeededRandom(s);
            const curves = sineCutGenerator.generate(frame, random, cfg).curves;
            const graph = buildDCEL({ curves });
            applyTabs(graph, generator, random, {
                onCandidate: (_he, ok, idx) => {
                    total++;
                    if (ok) {
                        accepted++;
                        if (idx !== undefined && idx < rungCommits.length) rungCommits[idx]++;
                    }
                },
            });
        }
        const rejectPct = (100 * (total - accepted)) / total;
        const [base, flip, shrink, shrinkCenter] = rungCommits;
        console.log(`eligible=${total} accepted=${accepted} flat=${(total - accepted)} reject=${rejectPct.toFixed(1)}%`);
        console.log(`per-rung commits: base=${base} flip=${flip} shrink=${shrink} shrink+center=${shrinkCenter}`);
        expect(total).toBeGreaterThan(0);
        expect(rejectPct).toBeLessThan(6);
    });

    (RUN ? it : it.skip)('reports the triangular flat-edge rate with the deep ladder', { timeout: 300_000 }, async () => {
        const frame = { width: 1600, height: 1200 };
        const SEEDS = 15;
        await preloadTracedTabGenerator();
        const generator = getTabGenerator('traced');

        let total = 0;
        let accepted = 0;
        const rungCommits = Array.from({ length: 10 }, () => 0);
        for (let s = 0; s < SEEDS; s++) {
            const random = createSeededRandom(s);
            const curves = triangularCutGenerator.generate(frame, random, {
                cols: 16,
                rows: 12,
                jitter: 0.1,
            }).curves;
            const graph = buildDCEL({ curves });
            applyTabs(graph, generator, random, {
                tabConfig: { deepResolve: true },
                onCandidate: (_he, ok, idx) => {
                    total++;
                    if (ok) {
                        accepted++;
                        if (idx !== undefined && idx < rungCommits.length) rungCommits[idx]++;
                    }
                },
            });
        }
        const rejectPct = (100 * (total - accepted)) / total;
        console.log(`[triangular] eligible=${total} accepted=${accepted} flat=${total - accepted} reject=${rejectPct.toFixed(1)}%`);
        console.log(`[triangular] per-rung commits: ${rungCommits.join(',')}`);
        expect(total).toBeGreaterThan(0);
    });
});
