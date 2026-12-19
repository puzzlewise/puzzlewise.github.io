const DEFAULT_MAX_LENGTH = 200;

export function sanitizeErrorReason(value: unknown, maxLength = DEFAULT_MAX_LENGTH): string {
    const raw = value instanceof Error ? value.message : String(value);
    const redacted = raw
        .replace(/[a-z-]*extension:\/\/\S+/gi, '<ext>')
        .replace(/\bdata:\S+/gi, '<url>')
        .replace(/\bblob:\S+/gi, '<url>')
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
        .trim();
    const reason = redacted || 'unknown';
    return reason.length > maxLength ? reason.slice(0, maxLength) : reason;
}

export function describeValueType(value: unknown): string {
    if (value === null) return 'null';
    if (typeof value !== 'object') return typeof value;
    const name: unknown = Object.getPrototypeOf(value)?.constructor?.name;
    return typeof name === 'string' && name !== '' ? name : 'object';
}

export function errorName(value: unknown): string {
    return value instanceof Error ? value.name || 'Error' : describeValueType(value);
}
