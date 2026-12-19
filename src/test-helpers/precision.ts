export function decimals(v: number): number {
    const [mantissa, exponent = '0'] = String(v).split('e');
    const [, fraction = ''] = mantissa.split('.');
    return Math.max(0, fraction.length - Number(exponent));
}

export interface PrecisionSample {
    path: string;
    value: number;
    decimals: number;
}

export function worstPrecision(root: unknown): PrecisionSample {
    let worst: PrecisionSample = { path: '', value: 0, decimals: 0 };

    const visit = (value: unknown, path: string): void => {
        if (typeof value === 'number') {
            const d = decimals(value);
            if (d > worst.decimals) worst = { path, value, decimals: d };
        } else if (Array.isArray(value)) {
            value.forEach((item, i) => visit(item, `${path}[${i}]`));
        } else if (value instanceof Map || value instanceof Set) {
            const kind = value instanceof Map ? 'Map' : 'Set';
            throw new TypeError(
                `worstPrecision cannot walk a ${kind} (at \`${path || 'the root'}\`): ` +
                'its contents are invisible to Object.entries, so the check would ' +
                'pass without inspecting a single number.',
            );
        } else if (value !== null && typeof value === 'object') {
            for (const [key, item] of Object.entries(value)) {
                visit(item, `${path}.${key}`);
            }
        }
    };

    visit(root, '');
    return worst;
}
