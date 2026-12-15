/**
 * Photographer credit is required by the Unsplash API guidelines.
 */

import type { ImageAttribution } from '../model/types.js';
import { isSafeHttpUrl } from '../sharing/safe-url.js';
import { creditFor, creditText, type CreditRole } from '../images/credit.js';

const ATTRIBUTION_CLASS = 'image-attribution';

export function createAttributionElement(
    attribution: ImageAttribution,
    onLinkOpen?: (link: CreditRole) => void,
): HTMLElement {
    const container = document.createElement('div');
    container.className = ATTRIBUTION_CLASS;

    for (const segment of creditFor(attribution)) {
        if (segment.href === undefined) {
            container.appendChild(document.createTextNode(segment.text));
            continue;
        }

        // Defense-in-depth: the fallback credit is built from unvalidated
        // fields, so a non-http(s) URL is dropped here too rather than
        // smuggling a `javascript:` scheme into the DOM (the anchor renders as
        // plain text).
        const link = document.createElement('a');
        if (isSafeHttpUrl(segment.href)) {
            link.href = segment.href;
        }
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = segment.text;

        const { role } = segment;
        if (onLinkOpen && role !== undefined) {
            link.addEventListener('click', () => onLinkOpen(role));
        }

        container.appendChild(link);
    }

    return container;
}

export function removeAttribution(container: HTMLElement): void {
    const existing = container.querySelector(`.${ATTRIBUTION_CLASS}`);

    if (existing) {
        existing.remove();
    }
}

export function formatAttributionText(attribution: ImageAttribution): string {
    return creditText(creditFor(attribution));
}
