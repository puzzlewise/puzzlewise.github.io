import { describe, it, expect } from 'vitest';
import {
    LICENSE_HEADERS,
    classifyFile,
    findComments,
    findEmbeddedComments,
    findViolations,
} from './comment-ban.js';

describe('classifyFile', () => {
    it.each([
        ['src/a.ts', 'ts'], ['scripts/x.ts', 'ts'], ['src/style.css', 'css'],
        ['index.html', 'markup'], ['src/ui/icon.svg', 'markup'],
        ['src/images/pool.json', 'exempt'], ['src/a/__snapshots__/b.test.ts.snap', 'exempt'],
    ])('%s is %s', (path, kind) => expect(classifyFile(path)).toBe(kind));

    it.each(['src/a.tsx', 'src/a.mjs', 'src/a.js', 'src/notes.md', 'src/Makefile'])(
        'leaves %s unclassified', (path) => expect(classifyFile(path)).toBeUndefined());
});

describe('findComments in TypeScript', () => {
    const texts = (source: string) => findComments('src/a.ts', source).map((c) => c.text);

    it('finds line, block and doc comments', () => {
        expect(texts('// a\nconst x = 1; /* b */\n/** c */\n')).toEqual(['// a', '/* b */', '/** c */']);
    });
    it('reports the 1-based line', () => {
        expect(findComments('src/a.ts', 'const x = 1;\n\n// here\n')[0].line).toBe(3);
    });
    it('ignores comment-like text in strings, templates and regex literals', () => {
        expect(texts('const a = "// no"; const b = `/* no */ ${1}`; const c = /\\/\\/ no/;\n')).toEqual([]);
    });
    it('treats a hashbang as a comment', () => {
        expect(texts('#!/usr/bin/env node\nexport {};\n// later\n')).toEqual(['#!/usr/bin/env node', '// later']);
    });
    it('slices exactly the comment after non-ASCII text', () => {
        const source = 'const s = "— 🧩 ≤";\n// after\n';
        const [c] = findComments('src/a.ts', source);
        expect(source.slice(c.start, c.end)).toBe('// after');
        expect(c.line).toBe(2);
    });
    it('throws, naming the file, when the source does not parse', () => {
        expect(() => findComments('src/broken.ts', 'const = ;')).toThrow(/src\/broken\.ts/);
    });
});

describe('findComments in CSS', () => {
    const texts = (source: string) => findComments('src/a.css', source).map((c) => c.text);

    it('finds comments', () => expect(texts('a { color: red; /* x */ }\n/* y */')).toEqual(['/* x */', '/* y */']));
    it('ignores comment openers in strings and url()', () => {
        expect(texts('a { content: "/* no */"; background: url(http://x/*y*/z); }')).toEqual([]);
    });
    it('runs an unterminated comment to the end of the file', () => {
        expect(texts('a {}\n/* open')).toEqual(['/* open']);
    });
});

describe('findComments in markup', () => {
    it('finds HTML comments and leaves the doctype alone', () => {
        const found = findComments('index.html', '<!DOCTYPE html>\n<!-- a -->\n<p></p>');
        expect(found.map((c) => [c.line, c.text])).toEqual([[2, '<!-- a -->']]);
    });
});

describe('findComments on inline code in markup', () => {
    const texts = (path: string, source: string) => findComments(path, source).map((c) => c.text);

    it.each([
        ['index.html', '<body>\n<script>go(); // why\n</script>\n</body>', '<script>go(); // why\n</script>'],
        ['index.html', '<style media="screen">a { color: red; /* why */ }</style>', '<style media="screen">a { color: red; /* why */ }</style>'],
        ['src/ui/icon.svg', '<svg><STYLE>a{}</STYLE></svg>', '<STYLE>a{}</STYLE>'],
        ['index.html', '<script>\ngo();\n', '<script>\ngo();\n'],
    ])('reports the inline block in %s %j', (path, source, text) => {
        expect(texts(path, source)).toEqual([text]);
    });

    it.each([
        '<script type="module" src="/src/main.ts"></script>',
        '<script src="/a.js">\n    </script>',
        '<svg><style/><path d="M0 0"/></svg>',
        '<p>a script and a style, in prose</p>',
    ])('leaves %j alone', (source) => {
        expect(texts('index.html', source)).toEqual([]);
    });

    it('reports where the block starts', () => {
        expect(findComments('index.html', '<body>\n<script>go();</script>')[0].line).toBe(2);
    });
});

describe('findComments on other paths', () => {
    it('throws for an exempt or unclassified file', () => {
        expect(() => findComments('src/a.json', '{}')).toThrow();
        expect(() => findComments('src/a.tsx', '')).toThrow();
    });
});

describe('findEmbeddedComments', () => {
    const texts = (path: string, source: string) => findEmbeddedComments(path, source).map((c) => c.text);
    const shader = 'export const FS = `void main() {\n    // why\n    x = 1.0; // trailing\n    /* block */\n}`;\n';

    it('finds line and block comments inside a template literal', () => {
        expect(texts('src/a.ts', shader)).toEqual(['// why', '// trailing', '/* block */']);
    });
    it('reports where the embedded text sits in the file', () => {
        const [c] = findEmbeddedComments('src/a.ts', shader);
        expect([c.line, shader.slice(c.start, c.end)]).toEqual([2, '// why']);
    });
    it.each([
        ['at the start of the literal', 'export const FS = `// why\nvoid main() {}`;\n', '// why'],
        ['right after an interpolation', 'export const FS = `${a}// why\nvoid main() {}`;\n', '// why'],
        ['at the end of the literal', 'export const FS = `void main() {}\n// why`;\n', '// why'],
        ['running up to an interpolation', 'export const FS = `void main() {}\n// why ${a}`;\n', '// why '],
        ['after text outside ASCII', 'export const FS = `— é 😀 ${a}// why`;\n', '// why'],
        ['as a block closing the literal', 'export const FS = `${a}/* why */`;\n', '/* why */'],
        ['directly after a statement', 'export const FS = `x = 1.0;// why\n`;\n', '// why'],
        ['directly after a brace', 'export const FS = `void main() {// why\n}`;\n', '// why'],
    ])('finds a comment %s', (_where, source, text) => {
        const found = findEmbeddedComments('src/a.ts', source);
        expect(found.map((c) => source.slice(c.start, c.end))).toEqual([text]);
        expect(found.map((c) => c.text)).toEqual([text]);
    });
    it('leaves URLs, division and ordinary strings alone', () => {
        expect(texts('src/a.ts', 'export const a = `see https://x.example/a//b ${1} 4/2`; const b = "// no";\n')).toEqual([]);
    });
    it('looks only at non-test TypeScript', () => {
        expect(texts('src/a.test.ts', shader)).toEqual([]);
        expect(texts('src/a.css', 'a { color: red; }')).toEqual([]);
    });
});

describe('findViolations', () => {
    const count = (path: string, source: string) => findViolations(path, source).length;

    it('counts embedded comments as violations', () => {
        expect(count('src/a.ts', 'export const FS = `\n// why\n`;\n')).toBe(1);
    });

    it.each([
        '// eslint-disable-next-line no-console\nconsole.log(1);\n',
        '// eslint-disable-next-line @typescript-eslint/no-explicit-any, no-console\nexport const x = 1;\n',
        '// eslint-disable-next-line unicorn/prefer-add-event-listener\nexport const x = 1;\n',
        '// @ts-expect-error\nexport const n: number = "x";\n',
    ])('allows the pragma in %j', (source) => expect(count('src/a.ts', source)).toBe(0));

    const jsdom = '/**\n * @vitest-environment jsdom\n */\n';

    it('allows the test-environment pragma as the first comment of a test file', () => {
        expect(count('src/a.test.ts', `${jsdom}export {};\n`)).toBe(0);
    });
    it('rejects it anywhere nothing reads it, and with any name not pinned', () => {
        expect(count('src/a.ts', `${jsdom}export {};\n`)).toBe(1);
        expect(count('src/a.test.ts', `// @ts-expect-error\nexport const n: number = "x";\n${jsdom}`)).toBe(1);
        expect(count('src/a.test.ts', jsdom.replace('jsdom', 'this-explains-the-code'))).toBe(1);
    });
    it('rejects it in a test file once it carries prose', () => {
        expect(count('src/a.test.ts', '/**\n * @vitest-environment jsdom\n *\n * And some prose.\n */\nexport {};\n')).toBe(1);
    });

    it.each([
        '// eslint-disable-next-line no-console -- because\nconsole.log(1);\n',
        '// eslint-disable-next-line\nconsole.log(1);\n',
        '// eslint-disable-next-line no-console--because-reasons\nconsole.log(1);\n',
        '// eslint-disable-next-line no-console, --because-reasons\nconsole.log(1);\n',
        '// eslint-disable-next-line prose-goes-here/no-console\nconsole.log(1);\n',
        '// eslint-disable-next-line @this-is-prose/no-console\nconsole.log(1);\n',
        '// eslint-disable-next-line a/b/no-console\nconsole.log(1);\n',
        '#!this explains the module\nexport {};\n',
        '/* eslint-disable-next-line no-console */\nconsole.log(1);\n',
        '/* eslint-disable */\nexport {};\n',
        '/* eslint-disable no-console */\nexport {};\n',
        '/* oxlint-disable */\nexport {};\n',
        '// oxlint-disable-next-line no-console\nconsole.log(1);\n',
        '// @ts-expect-error because reasons\nexport const n: number = "x";\n',
        '// @ts-ignore\nexport const n: number = "x";\n',
        '// @ts-nocheck\nexport {};\n',
        '/**\n * @vitest-environment jsdom\n *\n * And some prose.\n */\nexport {};\n',
        '/** @license MIT */\nexport {};\n',
        '// plain\nexport {};\n',
    ])('rejects %j', (source) => expect(count('src/a.ts', source)).toBe(1));

    it('allows a lint suppression only under src/', () => {
        const source = '// eslint-disable-next-line no-console\nconsole.log(1);\n';
        expect(count('scripts/x.ts', source)).toBe(1);
    });

    it('allows a pinned license header only as the first comment of its own file', () => {
        const header = LICENSE_HEADERS['src/palette.css'];
        expect(count('src/palette.css', `${header}\n:root {}\n`)).toBe(0);
        expect(count('src/style.css', `${header}\n:root {}\n`)).toBe(1);
        expect(count('src/palette.css', `/* x */\n${header}\n`)).toBe(2);
        expect(count('src/palette.css', `${header.replace('Lime', 'Lemon')}\n`)).toBe(1);
    });

    it('pins a license header for palette.css and nothing else', () => {
        expect(Object.keys(LICENSE_HEADERS)).toEqual(['src/palette.css']);
    });
});
