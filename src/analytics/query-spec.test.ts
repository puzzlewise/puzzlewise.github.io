import { describe, expect, it } from 'vitest';
import { parseSync } from 'oxc-parser';
import type { Declaration, TSSignature, TSType } from 'oxc-parser';
import spec from '../../docs/analytics-query-spec.md?raw';
import umamiSource from './umami.ts?raw';

const MESSAGE =
    'docs/analytics-query-spec.md has a section for something src/analytics/umami.ts does '
    + 'not export under that name. Rename or delete the section along with the code. A '
    + 'section is headed by an exported declaration (## `Name`) or one of its members '
    + '(### `Name.member`).';

const SECTION_HEADING = /^#{2,} .*$/gm;
const DECLARATION_HEADING = /^## `(\w+)`$/;
const MEMBER_HEADING = /^### `(\w+)\.(\w+)`$/;

function signatureNames(signatures: TSSignature[]): string[] {
    return signatures.flatMap((signature) =>
        (signature.type === 'TSPropertySignature' || signature.type === 'TSMethodSignature')
        && signature.key.type === 'Identifier'
            ? [signature.key.name]
            : [],
    );
}

function typeMemberNames(type: TSType): string[] {
    if (type.type === 'TSTypeLiteral') return signatureNames(type.members);
    if (type.type === 'TSIntersectionType' || type.type === 'TSUnionType') {
        return type.types.flatMap(typeMemberNames);
    }
    return [];
}

function nameAndMembers(declaration: Declaration): [string, string[]] | undefined {
    if (declaration.type === 'TSInterfaceDeclaration') {
        return [declaration.id.name, signatureNames(declaration.body.body)];
    }
    if (declaration.type === 'TSTypeAliasDeclaration') {
        return [declaration.id.name, typeMemberNames(declaration.typeAnnotation)];
    }
    if (declaration.type === 'FunctionDeclaration' && declaration.id) {
        return [declaration.id.name, []];
    }
    return undefined;
}

function exportedDeclarations(): Map<string, Set<string>> {
    const { program, errors } = parseSync('src/analytics/umami.ts', umamiSource);
    if (errors.length > 0) throw new Error(errors[0].message);

    const declarations = new Map<string, Set<string>>();
    for (const statement of program.body) {
        if (statement.type !== 'ExportNamedDeclaration' || !statement.declaration) continue;
        const declared = nameAndMembers(statement.declaration);
        if (declared) declarations.set(declared[0], new Set(declared[1]));
    }
    return declarations;
}

describe('the analytics query spec', () => {
    const declarations = exportedDeclarations();
    const headings = spec.match(SECTION_HEADING) ?? [];

    function isOrphaned(heading: string): boolean {
        const declaration = DECLARATION_HEADING.exec(heading);
        if (declaration) return !declarations.has(declaration[1]);

        const member = MEMBER_HEADING.exec(heading);
        return !member || !declarations.get(member[1])?.has(member[2]);
    }

    it('is read section by section', () => {
        for (const anchor of ['## `NewGameData`', '### `PuzzleCompletedData.resumed`', '## `initAnalytics`']) {
            expect(headings).toContain(anchor);
        }
    });

    it('heads every section with something umami.ts exports', () => {
        expect(headings.filter(isOrphaned), MESSAGE).toEqual([]);
    });
});
