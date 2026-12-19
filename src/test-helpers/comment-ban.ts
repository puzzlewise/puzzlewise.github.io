import { Visitor, parseSync } from 'oxc-parser';

export interface FoundComment {
    start: number;
    end: number;
    line: number;
    text: string;
}

export type FileKind = 'ts' | 'css' | 'markup' | 'exempt';

const KIND_BY_EXTENSION = new Map<string, FileKind>([
    ['ts', 'ts'],
    ['css', 'css'],
    ['html', 'markup'],
    ['svg', 'markup'],
    ['json', 'exempt'],
    ['snap', 'exempt'],
]);

export const LICENSE_HEADERS: Readonly<Record<string, string>> = {
    'src/palette.css': [
        '/*',
        " * Modified from lime-elements' src/style/color-palette-extended.css.",
        ' * Copyright 2019 Lime Technologies. Licensed under the Apache License,',
        ' * Version 2.0; see THIRD-PARTY-NOTICES.md. Changed from the original: only',
        ' * the hue colors are kept, written as hex values.',
        ' */',
    ].join('\n'),
};

const LINT_RULE = String.raw`(?:(?:@typescript-eslint|unicorn)/)?[a-z0-9]+(?:-[a-z0-9]+)*`;
const LINT_SUPPRESSION = new RegExp(`^// eslint-disable-next-line ${LINT_RULE}(?:, ${LINT_RULE})*$`);
const TYPE_SUPPRESSION = /^\/\/ @ts-expect-error$/;
const TEST_ENVIRONMENT = /^\/\*\*\n \* @vitest-environment jsdom\n \*\/$/;

const MARKUP_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const INLINE_CODE = /<(script|style)\b[^>]*(?<!\/)>([\s\S]*?)(?:<\/\1\s*>|$)/gi;
const EMBEDDED_COMMENT = /(?<![^\s;{}),])\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
const UNQUOTED_URL = /url\(\s*[^\s"')]/iy;

const OPENING_DELIMITER = 1;
const CLOSING_BACKTICK = 1;
const CLOSING_INTERPOLATION = 2;

export function classifyFile(path: string): FileKind | undefined {
    const fileName = path.slice(path.lastIndexOf('/') + 1);
    const dot = fileName.lastIndexOf('.');
    if (dot < 0) return undefined;
    return KIND_BY_EXTENSION.get(fileName.slice(dot + 1));
}

function found(source: string, start: number, end: number): FoundComment {
    let line = 1;
    for (let i = source.indexOf('\n'); i >= 0 && i < start; i = source.indexOf('\n', i + 1)) {
        line++;
    }
    return { start, end, line, text: source.slice(start, end) };
}

function parseTypeScript(path: string, source: string) {
    const result = parseSync(path, source);
    if (result.errors.length > 0) {
        throw new Error(`${path}: ${result.errors[0].message}`);
    }
    return result;
}

function findHashbang(source: string): FoundComment[] {
    if (!source.startsWith('#!')) return [];
    const newline = source.indexOf('\n');
    return [found(source, 0, newline < 0 ? source.length : newline)];
}

function findTypeScriptComments(path: string, source: string): FoundComment[] {
    const comments = parseTypeScript(path, source).comments.map((comment) =>
        found(source, comment.start, comment.end),
    );
    return [...findHashbang(source), ...comments].sort((a, b) => a.start - b.start);
}

function endOfCssString(source: string, openingQuote: number): number {
    const quote = source[openingQuote];
    for (let i = openingQuote + 1; i < source.length; i++) {
        if (source[i] === '\\') {
            i++;
        } else if (source[i] === quote) {
            return i + 1;
        } else if (source[i] === '\n') {
            return i;
        }
    }
    return source.length;
}

function findCssComments(source: string): FoundComment[] {
    const comments: FoundComment[] = [];
    let i = 0;
    while (i < source.length) {
        if (source[i] === '"' || source[i] === "'") {
            i = endOfCssString(source, i);
            continue;
        }
        if (source.startsWith('/*', i)) {
            const close = source.indexOf('*/', i + 2);
            const end = close < 0 ? source.length : close + 2;
            comments.push(found(source, i, end));
            i = end;
            continue;
        }
        UNQUOTED_URL.lastIndex = i;
        if (UNQUOTED_URL.test(source)) {
            const close = source.indexOf(')', i);
            i = close < 0 ? source.length : close + 1;
            continue;
        }
        i++;
    }
    return comments;
}

function findMarkupComments(source: string): FoundComment[] {
    const comments = [...source.matchAll(MARKUP_COMMENT)];
    const unscannedCode = [...source.matchAll(INLINE_CODE)].filter((match) => match[2].trim() !== '');
    return [...comments, ...unscannedCode]
        .map((match) => found(source, match.index, match.index + match[0].length))
        .sort((a, b) => a.start - b.start);
}

export function findComments(path: string, source: string): FoundComment[] {
    const kind = classifyFile(path);
    if (kind === 'ts') return findTypeScriptComments(path, source);
    if (kind === 'css') return findCssComments(source);
    if (kind === 'markup') return findMarkupComments(source);
    throw new Error(`${path}: not a code file`);
}

export function findEmbeddedComments(path: string, source: string): FoundComment[] {
    if (classifyFile(path) !== 'ts' || path.endsWith('.test.ts')) return [];

    const comments: FoundComment[] = [];
    new Visitor({
        TemplateElement(chunk) {
            const textStart = chunk.start + OPENING_DELIMITER;
            const textEnd = chunk.end - (chunk.tail ? CLOSING_BACKTICK : CLOSING_INTERPOLATION);
            for (const match of source.slice(textStart, textEnd).matchAll(EMBEDDED_COMMENT)) {
                const start = textStart + match.index;
                comments.push(found(source, start, start + match[0].length));
            }
        },
    }).visit(parseTypeScript(path, source).program);
    return comments.sort((a, b) => a.start - b.start);
}

export function isAllowedComment(path: string, comment: FoundComment, index: number): boolean {
    if (LINT_SUPPRESSION.test(comment.text)) return path.startsWith('src/');
    if (TYPE_SUPPRESSION.test(comment.text)) return true;
    if (TEST_ENVIRONMENT.test(comment.text)) return index === 0 && path.endsWith('.test.ts');
    return index === 0 && LICENSE_HEADERS[path] === comment.text;
}

export function findViolations(path: string, source: string): FoundComment[] {
    const rejected = findComments(path, source).filter(
        (comment, index) => !isAllowedComment(path, comment, index),
    );
    return [...rejected, ...findEmbeddedComments(path, source)].sort((a, b) => a.start - b.start);
}
