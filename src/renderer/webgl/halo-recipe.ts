import type { UnitRgba, RendererAppearance } from '../appearance.js';

export const HALO_STATES = ['idle', 'selected', 'dragging', 'selected-dragging'] as const;
export type HaloState = (typeof HALO_STATES)[number];

export interface HaloStep {
    sigma: number;
    color: UnitRgba;
    alpha: number;
    prefix?: true;
}

const shadowPreset = (): HaloStep => ({ sigma: 4, color: [0, 0, 0, 1], alpha: 0.35, prefix: true });
const dragShadow = (): HaloStep => ({ sigma: 12, color: [0, 0, 0, 1], alpha: 0.45 });
const GLOW_LAYERS = [
    { sigma: 6, alpha: 0.9 },
    { sigma: 14, alpha: 0.7 },
    { sigma: 24, alpha: 0.4 },
] as const;

export function haloSteps(
    state: HaloState,
    outline: RendererAppearance['outline'],
    glow: UnitRgba,
): readonly HaloStep[] {
    const steps: HaloStep[] = [];
    if (state === 'dragging' || state === 'selected-dragging') steps.push(dragShadow());
    if (state === 'selected' || state === 'selected-dragging') {
        for (const layer of GLOW_LAYERS) {
            steps.push({ sigma: layer.sigma, color: [glow[0], glow[1], glow[2], 1], alpha: layer.alpha * glow[3] });
        }
    }
    if (outline === 'shadow') steps.unshift(shadowPreset());
    return steps;
}

export function gaussianKernel(sigma: number, texelsPerUnit: number): Float32Array {
    const sigmaTexels = sigma * texelsPerUnit;
    const radius = Math.ceil(3 * sigmaTexels);
    const kernel = new Float32Array(2 * radius + 1);
    let sum = 0;
    for (let i = -radius; i <= radius; i++) {
        const w = Math.exp(-(i * i) / (2 * sigmaTexels * sigmaTexels));
        kernel[i + radius] = w;
        sum += w;
    }
    for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i]! / sum;
    return kernel;
}

export function haloMargin(steps: readonly HaloStep[]): number {
    if (steps.length === 0) return 0;
    const support = steps.reduce((sum, step) => sum + 3 * step.sigma, 0);
    const texelsPerUnit = haloTexelsPerUnit(steps);
    const spread = Math.ceil(3 * Math.hypot(...steps.map((step) => step.sigma)) * texelsPerUnit) / texelsPerUnit;
    return Math.min(support, spread);
}

export function haloTexelsPerUnit(steps: readonly HaloStep[]): number {
    const others = steps.filter((s) => !s.prefix);
    const considered = others.length > 0 ? others : steps;
    if (considered.length === 0) return 1;
    const sigmaMin = Math.min(...considered.map((s) => s.sigma));
    return Math.min(1, 1.5 / sigmaMin);
}
