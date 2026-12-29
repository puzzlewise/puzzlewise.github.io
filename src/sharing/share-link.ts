import type { GameState } from '../model/types.js';
import { normalizeDegrees } from '../model/helpers.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';
import {
    listBaseCutGeneratorIds,
    listTabGeneratorIds,
} from '../puzzle/topology/generator-registry.js';
import { clampGridDim } from '../puzzle/topology/grid-dim.js';
import { legacyDisableTabsToTabGenerator, SINE_AMPLITUDE_MAX, SINE_FREQUENCY_MAX } from '../game/composable-config.js';
import { CURRENT_TRACE_SET_VERSION, normalizeTraceSetVersion } from '../puzzle/composable/traces/trace-set-version.js';
import { PUZZLE_SIZE_OPTIONS } from '../game/puzzle-sizes.js';
import { mateDigest } from '../game/reconstruct-groups.js';
import { isSafeHttpUrl, isSafeImageUrl } from './safe-url.js';
import { creditsEqual, fallbackCredit, normalizeCredit, type CreditSegment } from '../images/credit.js';

export interface SharePayload {
    v: 1;
    i: string;
    is: [number, number];
    a?: { n: string; u: string; p: string; c?: unknown };
    g: [number, number];
    c: 'classic' | 'fractal' | 'composable' | 'wavy' | 'triangles';
    s: number;
    r: 'none' | 'quarter-turn' | 'free';
    bgc?: string;
    cf?: {
        bg: string;
        bgc: Record<string, unknown>;
        tg: string;
        tgc: Record<string, unknown>;
        mpa?: number;
        bl?: boolean;
    };
    ff?: { bl: boolean };
    wf?: { bl: boolean; tv?: number };
    tf?: { tv: number };
    clf?: { tv: number };
    pr?: {
        m: number[][];
        mr?: number[];
        sr?: number[];
        d?: string;
    };
}

const CUT_STYLES: Record<SharePayload['c'], true> = {
    classic: true,
    fractal: true,
    composable: true,
    wavy: true,
    triangles: true,
};

const ROTATION_MODES: Record<SharePayload['r'], true> = {
    none: true,
    'quarter-turn': true,
    free: true,
};

export function isCutStyle(value: unknown): value is SharePayload['c'] {
    return typeof value === 'string'
        && Object.prototype.hasOwnProperty.call(CUT_STYLES, value);
}

export function isRotationMode(value: unknown): value is SharePayload['r'] {
    return typeof value === 'string'
        && Object.prototype.hasOwnProperty.call(ROTATION_MODES, value);
}

export function encodePayload(payload: SharePayload): string {
    assertPayloadNumbersFinite(payload);
    const json = JSON.stringify(payload);
    return base64UrlEncode(json);
}

function assertPayloadNumbersFinite(payload: SharePayload): void {
    const check = (n: number, label: string): void => {
        if (!Number.isFinite(n)) {
            throw new Error(`Share payload ${label} must be finite (got ${n})`);
        }
    };
    check(payload.is[0], 'is[0]'); check(payload.is[1], 'is[1]');
    check(payload.g[0], 'g[0]');   check(payload.g[1], 'g[1]');
    check(payload.s, 's');
    if (payload.cf && payload.c === 'composable') {
        const bgc = (payload.cf.bgc ?? {}) as Record<string, unknown>;
        for (const key of Object.keys(bgc)) {
            const v = bgc[key];
            if (typeof v === 'number' && !Number.isFinite(v)) {
                throw new Error(`Share payload cf.bgc.${key} must be finite (got ${v})`);
            }
        }
    }
    if (payload.c === 'wavy' && payload.wf?.tv !== undefined) {
        check(payload.wf.tv, 'wf.tv');
    }
    if (payload.c === 'triangles' && payload.tf?.tv !== undefined) {
        check(payload.tf.tv, 'tf.tv');
    }
    if (payload.c === 'classic' && payload.clf?.tv !== undefined) {
        check(payload.clf.tv, 'clf.tv');
    }
}

const MAX_IMAGE_DIM = 8192;

const MAX_LINK_GRID_DIM = Math.max(...PUZZLE_SIZE_OPTIONS.flatMap((o) => [o.cols, o.rows]));

function clampDim(n: number, max: number): number {
    if (!Number.isFinite(n)) return 1;
    return Math.max(1, Math.min(max, Math.floor(n)));
}

function clampSineConfig(cf: NonNullable<SharePayload['cf']>): void {
    if (cf.bg !== 'sine') return;
    const caps = { hf: SINE_FREQUENCY_MAX, vf: SINE_FREQUENCY_MAX, ha: SINE_AMPLITUDE_MAX, va: SINE_AMPLITUDE_MAX } as const;
    for (const key of ['hf', 'vf', 'ha', 'va'] as const) {
        const v = cf.bgc[key];
        if (typeof v === 'number' && Number.isFinite(v)) {
            cf.bgc[key] = Math.min(caps[key], v);
        } else {
            delete cf.bgc[key];
        }
    }
}

function clampTraceSetVersion(tv: unknown): number | undefined {
    const v = normalizeTraceSetVersion(tv);
    return v === undefined ? undefined : Math.min(v, CURRENT_TRACE_SET_VERSION);
}

export function decodePayload(encoded: string): SharePayload | null {
    try {
        const json = base64UrlDecode(encoded);
        const parsed = JSON.parse(json) as unknown;
        const translated = translateLegacyComposable(parsed);
        if (!isValidPayload(translated)) return null;
        translated.g = [
            Math.min(MAX_LINK_GRID_DIM, clampGridDim(translated.g[0])),
            Math.min(MAX_LINK_GRID_DIM, clampGridDim(translated.g[1])),
        ];
        translated.is = [clampDim(translated.is[0], MAX_IMAGE_DIM), clampDim(translated.is[1], MAX_IMAGE_DIM)];
        if (translated.c === 'composable' && translated.cf) {
            clampSineConfig(translated.cf);
            if ('traceSetVersion' in translated.cf.tgc) {
                const clamped = clampTraceSetVersion(translated.cf.tgc.traceSetVersion);
                if (clamped === undefined) {
                    delete translated.cf.tgc.traceSetVersion;
                } else {
                    translated.cf.tgc.traceSetVersion = clamped;
                }
            }
        }
        if (translated.c === 'wavy' && translated.wf) {
            const clamped = clampTraceSetVersion(translated.wf.tv);
            if (clamped === undefined) {
                if (translated.wf.tv !== undefined) delete translated.wf.tv;
            } else {
                translated.wf.tv = clamped;
            }
        }
        if (translated.tf) {
            const clamped = clampTraceSetVersion(translated.tf.tv);
            if (clamped === undefined) {
                delete translated.tf;
            } else {
                translated.tf.tv = clamped;
            }
        }
        if (translated.clf) {
            const clamped = clampTraceSetVersion(translated.clf.tv);
            if (clamped === undefined) {
                delete translated.clf;
            } else {
                translated.clf.tv = clamped;
            }
        }
        return translated;
    } catch {
        return null;
    }
}

function translateLegacyComposable(parsed: unknown): unknown {
    if (!parsed || typeof parsed !== 'object') return parsed;
    const p = parsed as Record<string, unknown>;
    if (p.c !== 'composable') return parsed;
    if (!p.cf || typeof p.cf !== 'object') return parsed;

    const cf = p.cf as Record<string, unknown>;
    const isLegacy = ('ha' in cf || 'hf' in cf || 'va' in cf || 'vf' in cf || 'dt' in cf)
                  && !('bg' in cf);
    if (!isLegacy) return parsed;

    return {
        ...p,
        cf: {
            bg: 'sine',
            bgc: { ha: cf.ha, hf: cf.hf, va: cf.va, vf: cf.vf },
            tg: legacyDisableTabsToTabGenerator(cf.dt),
            tgc: {},
        },
    };
}

function base64UrlEncode(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(encoded: string): string {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const pad = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(pad));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
}

function isValidPayload(x: unknown): x is SharePayload {
    if (!x || typeof x !== 'object') return false;
    const p = x as Record<string, unknown>;
    if (p.v !== 1) return false;
    if (typeof p.i !== 'string') return false;
    if (!isTuple2Number(p.is)) return false;
    if (!isTuple2Number(p.g)) return false;
    if (!isCutStyle(p.c)) return false;
    if (typeof p.s !== 'number') return false;
    if (!isRotationMode(p.r)) return false;
    if (!isSafeImageUrl(p.i)) return false;
    if (p.c === 'composable' && p.cf !== undefined && !isValidComposableCf(p.cf)) return false;
    if (p.ff !== undefined && !isValidBorderlessBlock(p.ff)) return false;
    if (p.wf !== undefined && !isValidBorderlessBlock(p.wf)) return false;
    if (p.tf !== undefined && !isValidTraceSetBlock(p.tf)) return false;
    if (p.clf !== undefined && !isValidTraceSetBlock(p.clf)) return false;
    if (p.pr !== undefined && !isValidProgress(p.pr)) return false;
    if (p.bgc !== undefined && typeof p.bgc !== 'string') return false;
    if (p.a !== undefined && !isValidAttribution(p.a)) return false;
    return true;
}

function isValidBorderlessBlock(x: unknown): boolean {
    if (!x || typeof x !== 'object') return false;
    return typeof (x as Record<string, unknown>).bl === 'boolean';
}

function isValidTraceSetBlock(x: unknown): boolean {
    return !!x && typeof x === 'object';
}

function isValidAttribution(a: unknown): boolean {
    if (!a || typeof a !== 'object') return false;
    const o = a as Record<string, unknown>;
    if (typeof o.n !== 'string') return false;
    if (typeof o.u !== 'string' || !isSafeHttpUrl(o.u)) return false;
    if (typeof o.p !== 'string' || !isSafeHttpUrl(o.p)) return false;
    return true;
}

let knownBaseCutIds: Set<string> | null = null;
let knownTabIds: Set<string> | null = null;

function isKnownBaseCutId(id: string): boolean {
    if (!knownBaseCutIds) knownBaseCutIds = new Set(listBaseCutGeneratorIds());
    return knownBaseCutIds.has(id);
}

function isKnownTabId(id: string): boolean {
    if (!knownTabIds) knownTabIds = new Set(listTabGeneratorIds());
    return knownTabIds.has(id);
}

function isValidComposableCf(cf: unknown): boolean {
    if (!cf || typeof cf !== 'object') return false;
    const c = cf as Record<string, unknown>;
    if (typeof c.bg !== 'string') return false;
    if (!isKnownBaseCutId(c.bg)) return false;
    if (typeof c.bgc !== 'object' || c.bgc === null) return false;
    if (c.bg === 'venn' && !isValidVennConfig(c.bgc as Record<string, unknown>)) return false;
    if (typeof c.tg !== 'string') return false;
    if (!isKnownTabId(c.tg)) return false;
    if (typeof c.tgc !== 'object' || c.tgc === null) return false;
    if (c.mpa !== undefined && typeof c.mpa !== 'number') return false;
    if (c.bl !== undefined && typeof c.bl !== 'boolean') return false;
    return true;
}

const MAX_VENN_COORDINATE = 1e6;

function isValidVennConfig(bgc: Record<string, unknown>): boolean {
    const inRange = (v: unknown): boolean => typeof v === 'number' && Math.abs(v) <= MAX_VENN_COORDINATE;
    const isCenter = (p: unknown): boolean => !!p && typeof p === 'object'
        && inRange((p as Record<string, unknown>).x) && inRange((p as Record<string, unknown>).y);
    return isCenter(bgc.leftCenter) && isCenter(bgc.rightCenter) && inRange(bgc.leftRadius) && inRange(bgc.rightRadius);
}

function isTuple2Number(x: unknown): x is [number, number] {
    return Array.isArray(x) && x.length === 2
        && typeof x[0] === 'number' && typeof x[1] === 'number';
}

function isValidProgress(x: unknown): boolean {
    if (!x || typeof x !== 'object') return false;
    const pr = x as Record<string, unknown>;
    if (!Array.isArray(pr.m)) return false;
    for (const inner of pr.m) {
        if (!Array.isArray(inner)) return false;
        for (const id of inner) {
            if (!Number.isInteger(id)) return false;
        }
    }
    if (pr.mr !== undefined) {
        if (!Array.isArray(pr.mr)) return false;
        for (const v of pr.mr) {
            if (typeof v !== 'number' || !Number.isFinite(v)) return false;
        }
    }
    if (pr.sr !== undefined) {
        if (!Array.isArray(pr.sr)) return false;
        if (pr.sr.length % 2 !== 0) return false;
        for (let i = 0; i < pr.sr.length; i++) {
            const v = pr.sr[i];
            if (i % 2 === 0) {
                if (!Number.isInteger(v)) return false;
            } else {
                if (typeof v !== 'number' || !Number.isFinite(v)) return false;
            }
        }
    }
    if (pr.d !== undefined && typeof pr.d !== 'string') return false;
    return true;
}

export function shareCfToComposableConfig(
    cf: NonNullable<SharePayload['cf']>,
): ComposableConfig {
    const config: ComposableConfig = {
        baseCutGenerator: cf.bg,
        baseCutConfig: cf.bgc,
        tabGenerator: cf.tg,
        tabConfig: cf.tgc,
    };
    if (cf.mpa !== undefined) config.minPieceArea = cf.mpa;
    if (cf.bl !== undefined) config.borderless = cf.bl;
    return config;
}

export function buildShareUrl(baseUrl: string, payload: SharePayload): string {
    const withoutQueryOrHash = baseUrl.split('#')[0].split('?')[0];
    return `${withoutQueryOrHash}#p=${encodePayload(payload)}`;
}

export function parseLocationHash(hash: string): SharePayload | null {
    if (!hash.startsWith('#p=')) return null;
    const body = hash.slice(3);
    if (!body) return null;
    return decodePayload(body);
}

export interface EncodeOptions {
    includeProgress: boolean;
    backgroundColorId?: string;
}

export interface StyleConfigSource {
    composableConfig?: GameState['composableConfig'];
    fractalConfig?: GameState['fractalConfig'];
    wavyConfig?: GameState['wavyConfig'];
    trianglesConfig?: GameState['trianglesConfig'];
    classicConfig?: GameState['classicConfig'];
}

export function applyStyleConfigs(payload: SharePayload, source: StyleConfigSource): void {
    if (payload.c === 'composable' && source.composableConfig) {
        const c = source.composableConfig;
        const cf: NonNullable<SharePayload['cf']> = {
            bg: c.baseCutGenerator ?? 'sine',
            bgc: (c.baseCutConfig ?? {}) as Record<string, unknown>,
            tg: c.tabGenerator ?? 'classic',
            tgc: (c.tabConfig ?? {}) as Record<string, unknown>,
        };
        if (c.minPieceArea !== undefined) {
            cf.mpa = c.minPieceArea;
        }
        if (c.borderless !== undefined) cf.bl = c.borderless === true;
        payload.cf = cf;
    }

    if (payload.c === 'fractal' && source.fractalConfig) {
        payload.ff = { bl: source.fractalConfig.borderless === true };
    }

    if (payload.c === 'wavy' && source.wavyConfig) {
        payload.wf = { bl: source.wavyConfig.borderless === true };
        if (source.wavyConfig.traceSetVersion !== undefined) {
            payload.wf.tv = source.wavyConfig.traceSetVersion;
        }
    }

    if (payload.c === 'triangles' && source.trianglesConfig?.traceSetVersion !== undefined) {
        payload.tf = { tv: source.trianglesConfig.traceSetVersion };
    }

    if (payload.c === 'classic' && source.classicConfig?.traceSetVersion !== undefined) {
        payload.clf = { tv: source.classicConfig.traceSetVersion };
    }
}

export interface ShareCreditSegment {
    t: string;
    h?: string;
    r?: 'g' | 'o';
}

const ROLE_TO_SHARE = { photographer: 'g', photo: 'o' } as const;

export function encodeShareCredit(credit: readonly CreditSegment[]): ShareCreditSegment[] {
    return credit.map((s) => {
        const out: ShareCreditSegment = { t: s.text };
        if (s.href !== undefined) out.h = s.href;
        if (s.role !== undefined) out.r = ROLE_TO_SHARE[s.role];
        return out;
    });
}

export function decodeShareCredit(c: unknown): CreditSegment[] | undefined {
    if (!Array.isArray(c)) return undefined;
    const segments: unknown[] = c.map((item: unknown) => {
        if (typeof item !== 'object' || item === null) return item;
        const { t, h, r } = item as Record<string, unknown>;
        const role = r === 'g' ? 'photographer' : r === 'o' ? 'photo' : r;
        return { text: t, href: h, role };
    });
    return normalizeCredit(segments);
}

export function gameStateToPayload(
    state: GameState,
    options: EncodeOptions,
): SharePayload {
    const cutStyle = (state.cutStyle ?? 'classic') as SharePayload['c'];
    const rotationMode = (state.rotationMode ?? 'none') as SharePayload['r'];

    const payload: SharePayload = {
        v: 1,
        i: state.imageUrl ?? 'blank',
        is: [state.imageSize.width, state.imageSize.height],
        g: [state.gridSize.cols, state.gridSize.rows],
        c: cutStyle,
        s: state.seed ?? 0,
        r: rotationMode,
    };

    if (options.backgroundColorId !== undefined) {
        payload.bgc = options.backgroundColorId;
    }

    if (state.attribution) {
        payload.a = {
            n: state.attribution.photographerName,
            u: state.attribution.photographerUrl,
            p: state.attribution.photoUrl,
        };
        const credit = normalizeCredit(state.attribution.credit);
        if (credit !== undefined && !creditsEqual(credit, fallbackCredit(state.attribution))) {
            payload.a.c = encodeShareCredit(credit);
        }
    }

    applyStyleConfigs(payload, state);

    if (options.includeProgress) {
        const progress = extractProgress(state);
        if (progress) payload.pr = progress;
    }

    return payload;
}

export function hasShareableProgress(state: GameState): boolean {
    if (state.completed) return false;
    return state.groups.some((g) => g.pieces.size >= 2);
}

function extractProgress(state: GameState): SharePayload['pr'] | null {
    const merged = state.groups
        .filter((g) => g.pieces.size >= 2)
        .sort((a, b) => smallestPieceId(a) - smallestPieceId(b));
    if (merged.length === 0) return null;

    const m = merged.map((g) => [...g.pieces.keys()].sort((a, b) => a - b));
    const pr: NonNullable<SharePayload['pr']> = { m, d: mateDigest(state.pieces) };

    if (state.rotationMode === 'quarter-turn') {
        pr.mr = merged.map((g) => Math.round(g.rotation / 90));
        const sr: number[] = [];
        for (const g of state.groups) {
            if (g.pieces.size !== 1) continue;
            if (g.rotation === 0) continue;
            const [pieceId] = g.pieces.keys();
            sr.push(pieceId, Math.round(g.rotation / 90));
        }
        if (sr.length > 0) pr.sr = sr;
    } else if (state.rotationMode === 'free') {
        pr.mr = merged.map((g) => normalizeDegrees(Math.round(g.rotation)));
        const sr: number[] = [];
        for (const g of state.groups) {
            if (g.pieces.size !== 1) continue;
            if (g.rotation === 0) continue;
            const [pieceId] = g.pieces.keys();
            sr.push(pieceId, normalizeDegrees(Math.round(g.rotation)));
        }
        if (sr.length > 0) pr.sr = sr;
    }

    return pr;
}

function smallestPieceId(group: { pieces: Map<number, unknown> }): number {
    let min = Infinity;
    for (const id of group.pieces.keys()) {
        if (id < min) min = id;
    }
    return min;
}
