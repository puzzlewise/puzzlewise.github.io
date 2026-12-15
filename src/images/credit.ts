import type { CreditRole, CreditSegment, ImageAttribution } from '../model/types.js';
import { isSafeHttpUrl } from '../sharing/safe-url.js';

export type { CreditRole, CreditSegment };

export const MAX_CREDIT_SEGMENTS = 8;
export const MAX_CREDIT_TEXT_LENGTH = 200;

function isCreditRole(value: unknown): value is CreditRole {
    return value === 'photographer' || value === 'photo';
}

function normalizeSegment(value: unknown): CreditSegment | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    const { text, href, role } = value as Record<string, unknown>;
    if (typeof text !== 'string' || text.length > MAX_CREDIT_TEXT_LENGTH) return undefined;
    const segment: CreditSegment = { text };
    if (href !== undefined) {
        if (typeof href !== 'string' || !isSafeHttpUrl(href)) return undefined;
        segment.href = href;
    }
    if (role !== undefined) {
        if (!isCreditRole(role)) return undefined;
        segment.role = role;
    }
    return segment;
}

/**
 * Credits arrive from proxies, share links and saves, and end up in the DOM.
 * All-or-nothing: a partly valid credit could misattribute, so any defect
 * drops the whole credit and the caller falls back.
 */
export function normalizeCredit(value: unknown): CreditSegment[] | undefined {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CREDIT_SEGMENTS) {
        return undefined;
    }
    const segments: CreditSegment[] = [];
    for (const item of value) {
        const segment = normalizeSegment(item);
        if (segment === undefined) return undefined;
        segments.push(segment);
    }
    return segments;
}

export function fallbackCredit(
    a: Pick<ImageAttribution, 'photographerName' | 'photographerUrl' | 'photoUrl'>,
): CreditSegment[] {
    return [
        { text: 'Photo by ' },
        { text: a.photographerName, href: a.photographerUrl, role: 'photographer' },
        { text: ' on ' },
        { text: 'Unsplash', href: a.photoUrl, role: 'photo' },
    ];
}

export function creditFor(a: ImageAttribution): CreditSegment[] {
    return normalizeCredit(a.credit) ?? fallbackCredit(a);
}

export function creditText(segments: readonly CreditSegment[]): string {
    return segments.map((s) => s.text).join('');
}

export function creditsEqual(a: readonly CreditSegment[], b: readonly CreditSegment[]): boolean {
    return a.length === b.length && a.every((s, i) =>
        s.text === b[i].text && s.href === b[i].href && s.role === b[i].role);
}
