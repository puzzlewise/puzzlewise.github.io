export type GlslValue = number | boolean | number[];

type Expr =
    | { k: 'num'; v: number }
    | { k: 'bool'; v: boolean }
    | { k: 'var'; name: string }
    | { k: 'call'; name: string; args: Expr[] }
    | { k: 'swizzle'; of: Expr; fields: string }
    | { k: 'bin'; op: string; l: Expr; r: Expr }
    | { k: 'un'; op: string; e: Expr };

type Stmt =
    | { k: 'decl'; name: string; init?: Expr }
    | { k: 'assign'; name: string; e: Expr }
    | { k: 'incr'; name: string }
    | { k: 'if'; c: Expr; t: Stmt; f?: Stmt }
    | { k: 'for'; init: Stmt; c: Expr; post: Stmt; body: Stmt }
    | { k: 'block'; body: Stmt[] }
    | { k: 'break' }
    | { k: 'return'; e: Expr };

const TOKEN = /\s*(\d+\.?\d*(?:[eE][-+]?\d+)?|[A-Za-z_]\w*|&&|\|\||<=|>=|==|!=|\+\+|[-+*/<>!=(){};,.%])/y;
const TYPES = new Set(['float', 'int', 'bool', 'vec2', 'vec3', 'vec4']);
const PRECEDENCE: Record<string, number> = {
    '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6,
};

function tokenize(source: string): string[] {
    const tokens: string[] = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < source.length) {
        const match = TOKEN.exec(source);
        if (!match) {
            if (source.slice(TOKEN.lastIndex).trim() === '') break;
            throw new Error(`unsupported GLSL at: ${source.slice(TOKEN.lastIndex, TOKEN.lastIndex + 20)}`);
        }
        tokens.push(match[1]);
    }
    return tokens;
}

class Parser {
    private at = 0;
    private readonly tokens: string[];

    constructor(tokens: string[]) {
        this.tokens = tokens;
    }

    peek(): string | undefined {
        return this.tokens[this.at];
    }

    next(): string {
        const token = this.tokens[this.at++];
        if (token === undefined) throw new Error('unexpected end of GLSL');
        return token;
    }

    expect(token: string): void {
        const got = this.next();
        if (got !== token) throw new Error(`expected ${token}, got ${got}`);
    }

    parseHeader(): { params: string[]; body: Stmt } {
        this.next();
        this.next();
        this.expect('(');
        const params: string[] = [];
        while (this.peek() !== ')') {
            this.next();
            params.push(this.next());
            if (this.peek() === ',') this.next();
        }
        this.expect(')');
        return { params, body: this.statement() };
    }

    statement(): Stmt {
        const token = this.peek()!;
        if (token === '{') {
            this.next();
            const body: Stmt[] = [];
            while (this.peek() !== '}') body.push(this.statement());
            this.next();
            return { k: 'block', body };
        }
        if (token === 'if') {
            this.next();
            this.expect('(');
            const c = this.expression(0);
            this.expect(')');
            const t = this.statement();
            if (this.peek() !== 'else') return { k: 'if', c, t };
            this.next();
            return { k: 'if', c, t, f: this.statement() };
        }
        if (token === 'for') {
            this.next();
            this.expect('(');
            const init = this.simple();
            const c = this.expression(0);
            this.expect(';');
            const post = this.simple(false);
            this.expect(')');
            return { k: 'for', init, c, post, body: this.statement() };
        }
        return this.simple();
    }

    simple(terminated = true): Stmt {
        const token = this.next();
        let stmt: Stmt;
        if (token === 'break') stmt = { k: 'break' };
        else if (token === 'return') stmt = { k: 'return', e: this.expression(0) };
        else if (TYPES.has(token)) {
            const name = this.next();
            if (this.peek() === '=') {
                this.next();
                stmt = { k: 'decl', name, init: this.expression(0) };
            } else {
                stmt = { k: 'decl', name };
            }
        } else if (this.peek() === '++') {
            this.next();
            stmt = { k: 'incr', name: token };
        } else {
            this.expect('=');
            stmt = { k: 'assign', name: token, e: this.expression(0) };
        }
        if (terminated) this.expect(';');
        return stmt;
    }

    expression(minPrecedence: number): Expr {
        let left = this.unary();
        for (;;) {
            const op = this.peek();
            const precedence = op === undefined ? undefined : PRECEDENCE[op];
            if (op === undefined || precedence === undefined || precedence <= minPrecedence) return left;
            this.next();
            left = { k: 'bin', op, l: left, r: this.expression(precedence) };
        }
    }

    unary(): Expr {
        const token = this.peek();
        if (token === '-' || token === '!') {
            this.next();
            return { k: 'un', op: token, e: this.unary() };
        }
        let expr = this.primary();
        while (this.peek() === '.') {
            this.next();
            expr = { k: 'swizzle', of: expr, fields: this.next() };
        }
        return expr;
    }

    primary(): Expr {
        const token = this.next();
        if (token === '(') {
            const inner = this.expression(0);
            this.expect(')');
            return inner;
        }
        if (/^\d/.test(token)) return { k: 'num', v: Number(token) };
        if (token === 'true' || token === 'false') return { k: 'bool', v: token === 'true' };
        if (this.peek() !== '(') return { k: 'var', name: token };
        this.next();
        const args: Expr[] = [];
        while (this.peek() !== ')') {
            args.push(this.expression(0));
            if (this.peek() === ',') this.next();
        }
        this.next();
        return { k: 'call', name: token, args };
    }
}

const isVector = (value: GlslValue): value is number[] => Array.isArray(value);

function lift(a: GlslValue, b: GlslValue, f: (x: number, y: number) => number | boolean): GlslValue {
    if (!isVector(a) && !isVector(b)) return f(a as number, b as number);
    const size = isVector(a) ? a.length : (b as number[]).length;
    const at = (v: GlslValue, i: number): number => (isVector(v) ? v[i] : (v as number));
    return Array.from({ length: size }, (_, i) => f(at(a, i), at(b, i)) as number);
}

const BINARY: Record<string, (x: number, y: number) => number | boolean> = {
    '+': (x, y) => x + y,
    '-': (x, y) => x - y,
    '*': (x, y) => x * y,
    '/': (x, y) => x / y,
    '%': (x, y) => x % y,
    '<': (x, y) => x < y,
    '>': (x, y) => x > y,
    '<=': (x, y) => x <= y,
    '>=': (x, y) => x >= y,
    '==': (x, y) => x === y,
    '!=': (x, y) => x !== y,
};

function callBuiltin(name: string, args: GlslValue[]): GlslValue {
    const vec = (value: GlslValue): number[] => value as number[];
    switch (name) {
        case 'vec2':
        case 'vec3':
        case 'vec4': {
            const size = Number(name[3]);
            const flat = args.flatMap((arg) => (isVector(arg) ? arg : [arg as number]));
            return flat.length === 1 ? Array<number>(size).fill(flat[0]) : flat.slice(0, size);
        }
        case 'int':
            return Math.trunc(args[0] as number);
        case 'float':
            return args[0];
        case 'abs':
            return isVector(args[0]) ? args[0].map(Math.abs) : Math.abs(args[0] as number);
        case 'dot':
            return vec(args[0]).reduce((sum, x, i) => sum + x * vec(args[1])[i], 0);
        case 'length':
            return Math.sqrt(vec(args[0]).reduce((sum, x) => sum + x * x, 0));
        case 'distance':
            return Math.sqrt(vec(args[0]).reduce((sum, x, i) => sum + (x - vec(args[1])[i]) ** 2, 0));
        default:
            throw new Error(`unsupported GLSL function ${name}`);
    }
}

class Scope {
    private readonly values = new Map<string, GlslValue>();
    private readonly parent: Scope | undefined;

    constructor(parent?: Scope) {
        this.parent = parent;
    }

    declare(name: string, value: GlslValue): void {
        this.values.set(name, value);
    }

    get(name: string): GlslValue | undefined {
        return this.values.get(name) ?? this.parent?.get(name);
    }

    assign(name: string, value: GlslValue): void {
        if (this.values.has(name)) this.values.set(name, value);
        else if (this.parent) this.parent.assign(name, value);
        else throw new Error(`assignment to undeclared ${name}`);
    }
}
type Flow = { kind: 'break' } | { kind: 'return'; value: GlslValue } | undefined;

function evaluate(expr: Expr, scope: Scope, natives: Record<string, (...args: GlslValue[]) => GlslValue>): GlslValue {
    switch (expr.k) {
        case 'num':
        case 'bool':
            return expr.v;
        case 'var': {
            const value = scope.get(expr.name);
            if (value === undefined) throw new Error(`unknown GLSL variable ${expr.name}`);
            return value;
        }
        case 'swizzle': {
            const of = evaluate(expr.of, scope, natives) as number[];
            const picked = expr.fields.split('').map((field) => of['xyzw'.indexOf(field)]);
            return picked.length === 1 ? picked[0] : picked;
        }
        case 'un': {
            const value = evaluate(expr.e, scope, natives);
            if (expr.op === '!') return !value;
            return isVector(value) ? value.map((x) => -x) : -(value as number);
        }
        case 'bin': {
            if (expr.op === '&&') return Boolean(evaluate(expr.l, scope, natives)) && Boolean(evaluate(expr.r, scope, natives));
            if (expr.op === '||') return Boolean(evaluate(expr.l, scope, natives)) || Boolean(evaluate(expr.r, scope, natives));
            return lift(evaluate(expr.l, scope, natives), evaluate(expr.r, scope, natives), BINARY[expr.op]);
        }
        case 'call': {
            const args = expr.args.map((arg) => evaluate(arg, scope, natives));
            const native = natives[expr.name];
            return native ? native(...args) : callBuiltin(expr.name, args);
        }
    }
}

function execute(stmt: Stmt, scope: Scope, natives: Record<string, (...args: GlslValue[]) => GlslValue>): Flow {
    switch (stmt.k) {
        case 'block': {
            const inner = new Scope(scope);
            for (const statement of stmt.body) {
                const flow = execute(statement, inner, natives);
                if (flow) return flow;
            }
            return undefined;
        }
        case 'decl':
            scope.declare(stmt.name, stmt.init ? evaluate(stmt.init, scope, natives) : 0);
            return undefined;
        case 'assign':
            scope.assign(stmt.name, evaluate(stmt.e, scope, natives));
            return undefined;
        case 'incr':
            scope.assign(stmt.name, (scope.get(stmt.name) as number) + 1);
            return undefined;
        case 'break':
            return { kind: 'break' };
        case 'return':
            return { kind: 'return', value: evaluate(stmt.e, scope, natives) };
        case 'if': {
            if (evaluate(stmt.c, scope, natives)) return execute(stmt.t, scope, natives);
            return stmt.f ? execute(stmt.f, scope, natives) : undefined;
        }
        case 'for': {
            const loop = new Scope(scope);
            execute(stmt.init, loop, natives);
            while (evaluate(stmt.c, loop, natives)) {
                const flow = execute(stmt.body, new Scope(loop), natives);
                if (flow?.kind === 'return') return flow;
                if (flow?.kind === 'break') break;
                execute(stmt.post, loop, natives);
            }
            return undefined;
        }
    }
}

function functionSource(source: string, name: string): string {
    const start = source.search(new RegExp(`\\b\\w+ ${name}\\(`));
    if (start < 0) throw new Error(`no GLSL function ${name}`);
    const open = source.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error(`unterminated GLSL function ${name}`);
}

export function compileGlslFunction(
    source: string,
    name: string,
    natives: Record<string, (...args: GlslValue[]) => GlslValue>,
): (...args: GlslValue[]) => GlslValue {
    const { params, body } = new Parser(tokenize(functionSource(source, name))).parseHeader();
    return (...args) => {
        const scope = new Scope();
        params.forEach((param, i) => scope.declare(param, args[i]));
        const flow = execute(body, scope, natives);
        if (flow?.kind !== 'return') throw new Error(`GLSL function ${name} did not return`);
        return flow.value;
    };
}
