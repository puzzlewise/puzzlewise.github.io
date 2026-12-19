import { describe, it, expect } from 'vitest';
import mainSrc from './main.ts?raw';

const WHERE_INSTEAD =
    'main.ts must stay an entry point: two CSS imports and the bootstrap() call. '
    + 'Put new wiring in src/app/bootstrap.ts — it exports a function, so '
    + 'bootstrap.test.ts can reach it, and nothing here can be reached at all.';

function closingQuoteIndex(src: string, start: number): number {
    const quote = src[start];
    for (let i = start + 1; i < src.length; i += 1) {
        if (src[i] === '\\') { i += 1; continue; }
        if (src[i] === quote) return i;
    }
    return src.length - 1;
}

function stripComments(src: string): string {
    let out = '';
    let i = 0;
    while (i < src.length) {
        const pair = src.slice(i, i + 2);
        if (pair === '//') {
            const newline = src.indexOf('\n', i);
            i = newline === -1 ? src.length : newline;
            continue;
        }
        if (pair === '/*') {
            const end = src.indexOf('*/', i + 2);
            if (end === -1) {
                out += src.slice(i);
                break;
            }
            i = end + 2;
            continue;
        }
        const char = src[i];
        if (char === "'" || char === '"' || char === '`') {
            const close = closingQuoteIndex(src, i);
            out += src.slice(i, close + 1);
            i = close + 1;
            continue;
        }
        out += char;
        i += 1;
    }
    return out;
}

function statements(src: string): string[] {
    return stripComments(src)
        .split(';')
        .map((statement) => statement.replace(/\s+/g, ' ').trim())
        .filter((statement) => statement.length > 0)
        .map((statement) => `${statement};`);
}

const IMPORT_STATEMENT = /^import (?:[\w$*{},\s]+ from )?('[^']*'|"[^"]*");$/;

function offendingStatements(src: string): string[] {
    return statements(src).filter(
        (statement) => !IMPORT_STATEMENT.test(statement) && statement !== 'bootstrap();',
    );
}

describe('main.ts', () => {
    it('contains only imports and the bootstrap call', () => {
        expect(offendingStatements(mainSrc), WHERE_INSTEAD).toEqual([]);
    });

    it('imports the palette before the main stylesheet', () => {
        const imports = statements(mainSrc).filter((line) => line.startsWith('import '));
        expect(imports[0]).toContain('palette.css');
        expect(imports[1]).toContain('style.css');
    });

    it('calls bootstrap exactly once', () => {
        expect(statements(mainSrc).filter((line) => line === 'bootstrap();')).toHaveLength(1);
    });
});

describe('the main.ts guard', () => {
    it('catches a statement smuggled onto an import line', () => {
        expect(
            offendingStatements(
                "import './palette.css'; window.addEventListener('resize', onResize);\n"
                + 'bootstrap();\n',
            ),
        ).toEqual(["window.addEventListener('resize', onResize);"]);
    });

    it('catches a statement following an import whose specifier contains //', () => {
        const offenderAfter = (specifier: string): string[] => offendingStatements(
            `import '${specifier}';\n`
            + 'window.__debug = true;\n'
            + "import { bootstrap } from './app/bootstrap.js';\n"
            + 'bootstrap();\n',
        );

        expect(offenderAfter('https://fonts.example/f.css')).toEqual(['window.__debug = true;']);
        expect(offenderAfter('//cdn.example/f.css')).toEqual(['window.__debug = true;']);
    });

    it('catches a statement hidden behind a block-comment opener in a line comment', () => {
        expect(
            offendingStatements(
                "import './palette.css'; // /*\n"
                + 'window.__debug = true;\n'
                + '/* an ordinary block comment */\n'
                + "import { bootstrap } from './app/bootstrap.js';\n"
                + 'bootstrap();\n',
            ),
        ).toEqual(['window.__debug = true;']);
    });

    it('catches a statement after a block comment closed from inside a line comment', () => {
        expect(
            offendingStatements(
                "import './palette.css';\n"
                + '/* a\n'
                + '// */ window.__debug = true;\n'
                + '/* an ordinary block comment */\n'
                + "import { bootstrap } from './app/bootstrap.js';\n"
                + 'bootstrap();\n',
            ),
        ).toEqual(['window.__debug = true;']);
    });

    it('reports an unterminated block comment rather than dropping the file', () => {
        expect(
            offendingStatements(
                "import './palette.css';\n"
                + '/* never closed\n'
                + 'bootstrap();\n',
            ),
        ).toEqual(['/* never closed bootstrap();']);
    });

    it('catches a statement after an import whose semicolon was dropped', () => {
        expect(
            offendingStatements(
                "import './palette.css';\n"
                + "import { bootstrap } from './app/bootstrap.js'\n"
                + 'window.__debug = true;\n'
                + 'bootstrap();\n',
            ),
        ).toEqual(["import { bootstrap } from './app/bootstrap.js' window.__debug = true;"]);
    });

    it('reports a nested template literal rather than dropping the file', () => {
        expect(
            offendingStatements(
                "import './palette.css';\n"
                + 'const s = `${`//`}`; window.__debug = true;\n'
                + 'bootstrap();\n',
            ),
        ).toEqual(['const s = `${` bootstrap();']);
    });

    it('accepts an import of a $-prefixed binding', () => {
        expect(
            offendingStatements(
                "import { $foo } from './x.js';\n"
                + 'bootstrap();\n',
            ),
        ).toEqual([]);
    });

    it('accepts an import hand-wrapped across several lines', () => {
        expect(
            offendingStatements(
                'import {\n'
                + '    bootstrap,\n'
                + "} from './app/bootstrap.js';\n"
                + '\n'
                + 'bootstrap();\n',
            ),
        ).toEqual([]);
    });
});
