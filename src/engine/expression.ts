/**
 * Safe arithmetic expression parser and evaluator for approved method equations.
 * No `eval`: equations are parsed into a tree and evaluated with forward-mode
 * automatic differentiation, which gives exact sensitivity coefficients for
 * GUM uncertainty propagation.
 *
 * Supported: numbers, variables, + - * / ^, parentheses and the functions
 * sqrt, ln, log10, exp, abs.
 */

export const FUNCTIONS = ['sqrt', 'ln', 'log10', 'exp', 'abs'] as const;
export type FnName = (typeof FUNCTIONS)[number];

export type ExprNode =
  | { type: 'num'; value: number }
  | { type: 'var'; name: string }
  | { type: 'neg'; arg: ExprNode }
  | { type: 'bin'; op: '+' | '-' | '*' | '/' | '^'; left: ExprNode; right: ExprNode }
  | { type: 'call'; fn: FnName; arg: ExprNode };

export class ExpressionError extends Error {}

interface Token {
  kind: 'num' | 'id' | 'op' | 'lp' | 'rp';
  text: string;
  pos: number;
}

const isFunction = (name: string): name is FnName => (FUNCTIONS as readonly string[]).includes(name);

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new ExpressionError(`Invalid number at position ${i + 1}`);
      tokens.push({ kind: 'num', text: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      const text = m ? m[0] : ch;
      tokens.push({ kind: 'id', text, pos: i });
      i += text.length;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      tokens.push({ kind: 'op', text: ch, pos: i });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: ch === '(' ? 'lp' : 'rp', text: ch, pos: i });
      i++;
      continue;
    }
    throw new ExpressionError(`Unexpected character '${ch}' at position ${i + 1}`);
  }
  return tokens;
}

export function parseExpression(src: string): ExprNode {
  if (!src || !src.trim()) throw new ExpressionError('Equation is empty');
  const tokens = tokenize(src);
  let p = 0;
  const peek = (): Token | undefined => tokens[p];
  const isOp = (t: Token | undefined, ops: string): t is Token => !!t && t.kind === 'op' && ops.includes(t.text);

  const expr = (): ExprNode => {
    let left = term();
    while (isOp(peek(), '+-')) {
      const op = tokens[p++].text as '+' | '-';
      left = { type: 'bin', op, left, right: term() };
    }
    return left;
  };
  const term = (): ExprNode => {
    let left = unary();
    while (isOp(peek(), '*/')) {
      const op = tokens[p++].text as '*' | '/';
      left = { type: 'bin', op, left, right: unary() };
    }
    return left;
  };
  const unary = (): ExprNode => {
    const t = peek();
    if (isOp(t, '+-')) {
      p++;
      const arg = unary();
      return t.text === '-' ? { type: 'neg', arg } : arg;
    }
    return power();
  };
  const power = (): ExprNode => {
    const base = primary();
    if (isOp(peek(), '^')) {
      p++;
      return { type: 'bin', op: '^', left: base, right: unary() };
    }
    return base;
  };
  const primary = (): ExprNode => {
    const t = tokens[p++];
    if (!t) throw new ExpressionError('Unexpected end of equation');
    if (t.kind === 'num') return { type: 'num', value: Number(t.text) };
    if (t.kind === 'id') {
      const nextTok = peek();
      if (nextTok && nextTok.kind === 'lp') {
        if (!isFunction(t.text)) throw new ExpressionError(`Unknown function '${t.text}'`);
        p++;
        const arg = expr();
        const close = tokens[p++];
        if (!close || close.kind !== 'rp') throw new ExpressionError(`Missing ')' after ${t.text}(`);
        return { type: 'call', fn: t.text, arg };
      }
      if (isFunction(t.text)) throw new ExpressionError(`Function '${t.text}' must be followed by '('`);
      return { type: 'var', name: t.text };
    }
    if (t.kind === 'lp') {
      const inner = expr();
      const close = tokens[p++];
      if (!close || close.kind !== 'rp') throw new ExpressionError('Missing closing parenthesis');
      return inner;
    }
    throw new ExpressionError(`Unexpected '${t.text}' at position ${t.pos + 1}`);
  };

  const ast = expr();
  if (p < tokens.length) {
    throw new ExpressionError(`Unexpected '${tokens[p].text}' at position ${tokens[p].pos + 1}`);
  }
  return ast;
}

export function expressionVariables(node: ExprNode): string[] {
  const names = new Set<string>();
  const walk = (n: ExprNode): void => {
    if (n.type === 'var') names.add(n.name);
    else if (n.type === 'neg' || n.type === 'call') walk(n.arg);
    else if (n.type === 'bin') {
      walk(n.left);
      walk(n.right);
    }
  };
  walk(node);
  return [...names].sort();
}

interface Dual {
  v: number;
  d: number[];
}

function finite(x: Dual, what: string): Dual {
  if (!Number.isFinite(x.v) || x.d.some((g) => !Number.isFinite(g))) {
    throw new ExpressionError(`${what} produced a non-finite value`);
  }
  return x;
}

/**
 * Evaluate the equation and its partial derivatives with respect to each
 * variable listed in `order`.
 */
export function evaluateWithGradient(
  node: ExprNode,
  values: Record<string, number>,
  order: string[],
): { value: number; gradient: Record<string, number> } {
  const n = order.length;
  const index = new Map(order.map((name, i) => [name, i] as const));
  const zeros = (): number[] => new Array<number>(n).fill(0);

  const evalBin = (op: '+' | '-' | '*' | '/' | '^', a: Dual, b: Dual): Dual => {
    if (op === '+') return { v: a.v + b.v, d: a.d.map((x, i) => x + b.d[i]) };
    if (op === '-') return { v: a.v - b.v, d: a.d.map((x, i) => x - b.d[i]) };
    if (op === '*') return { v: a.v * b.v, d: a.d.map((x, i) => x * b.v + b.d[i] * a.v) };
    if (op === '/') {
      if (b.v === 0) throw new ExpressionError('Division by zero');
      return { v: a.v / b.v, d: a.d.map((x, i) => (x * b.v - b.d[i] * a.v) / (b.v * b.v)) };
    }
    const v = Math.pow(a.v, b.v);
    if (b.d.every((g) => g === 0)) {
      const k = b.v === 0 ? 0 : b.v * Math.pow(a.v, b.v - 1);
      return finite({ v, d: a.d.map((x) => k * x) }, 'Power');
    }
    if (a.v <= 0) throw new ExpressionError('A variable exponent requires a positive base');
    const lna = Math.log(a.v);
    return finite({ v, d: a.d.map((x, i) => v * (b.d[i] * lna + (b.v * x) / a.v)) }, 'Power');
  };

  const evalCall = (fn: FnName, a: Dual): Dual => {
    switch (fn) {
      case 'sqrt': {
        if (a.v < 0) throw new ExpressionError('Square root of a negative value');
        const s = Math.sqrt(a.v);
        if (s === 0 && a.d.some((g) => g !== 0)) throw new ExpressionError('Square root of zero is not differentiable');
        return { v: s, d: a.d.map((x) => (s === 0 ? 0 : x / (2 * s))) };
      }
      case 'ln':
        if (a.v <= 0) throw new ExpressionError('Natural logarithm of a non-positive value');
        return { v: Math.log(a.v), d: a.d.map((x) => x / a.v) };
      case 'log10':
        if (a.v <= 0) throw new ExpressionError('Logarithm of a non-positive value');
        return { v: Math.log10(a.v), d: a.d.map((x) => x / (a.v * Math.LN10)) };
      case 'exp': {
        const e = Math.exp(a.v);
        return finite({ v: e, d: a.d.map((x) => e * x) }, 'exp()');
      }
      case 'abs':
        return { v: Math.abs(a.v), d: a.d.map((x) => (a.v < 0 ? -x : x)) };
    }
  };

  const ev = (node: ExprNode): Dual => {
    switch (node.type) {
      case 'num':
        return { v: node.value, d: zeros() };
      case 'var': {
        const val = values[node.name];
        if (val === undefined || !Number.isFinite(val)) {
          throw new ExpressionError(`No value supplied for variable '${node.name}'`);
        }
        const d = zeros();
        const i = index.get(node.name);
        if (i !== undefined) d[i] = 1;
        return { v: val, d };
      }
      case 'neg': {
        const a = ev(node.arg);
        return { v: -a.v, d: a.d.map((x) => -x) };
      }
      case 'bin':
        return evalBin(node.op, ev(node.left), ev(node.right));
      case 'call':
        return evalCall(node.fn, ev(node.arg));
    }
  };

  const out = finite(ev(node), 'Equation');
  const gradient: Record<string, number> = {};
  order.forEach((name, i) => {
    gradient[name] = out.d[i];
  });
  return { value: out.v, gradient };
}

export function evaluate(node: ExprNode, values: Record<string, number>): number {
  return evaluateWithGradient(node, values, []).value;
}
