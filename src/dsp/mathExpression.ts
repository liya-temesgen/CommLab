// Safe Sandboxed Mathematical Expression Parser & Evaluator (no eval / no Function)

export type MathToken =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

export type MathExprNode =
  | { kind: 'num'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '+' | '-'; arg: MathExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: MathExprNode; right: MathExprNode }
  | { kind: 'call'; fn: string; args: MathExprNode[] };

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  E: Math.E,
  tau: 2 * Math.PI,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  abs: (x) => Math.abs(x),
  exp: (x) => Math.exp(Math.max(-50, Math.min(50, x))),
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  log: (x) => Math.log(Math.max(1e-12, x)),
  ln: (x) => Math.log(Math.max(1e-12, x)),
  sign: (x) => (x > 0 ? 1 : x < 0 ? -1 : 0),
  sgn: (x) => (x > 0 ? 1 : x < 0 ? -1 : 0),
  sinc: (x) => (Math.abs(x) < 1e-8 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)),
  step: (x) => (x > 1e-12 ? 1 : x < -1e-12 ? 0 : 0.5),
  u: (x) => (x > 1e-12 ? 1 : x < -1e-12 ? 0 : 0.5),
  rect: (x) => (Math.abs(x) < 0.5 ? 1 : Math.abs(x) === 0.5 ? 0.5 : 0),
  tri: (x) => (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * x)),
  square: (x) => (Math.sin(x) >= 0 ? 1 : -1),
  saw: (x) => 2 * (((x % 1) + 1) % 1) - 1,
  min: (a, b) => Math.min(a, b),
  max: (a, b) => Math.max(a, b),
  pow: (a, b) => Math.pow(a, b),
};

function tokenizeMath(input: string): MathToken[] {
  const raw: MathToken[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let end = i;
      let sawDot = ch === '.';
      end++;
      while (end < n) {
        const c = input[end];
        if (c >= '0' && c <= '9') {
          end++;
        } else if (c === '.' && !sawDot) {
          sawDot = true;
          end++;
        } else if ((c === 'e' || c === 'E') && end + 1 < n) {
          const next = input[end + 1];
          if ((next >= '0' && next <= '9') || next === '+' || next === '-') {
            end += 2;
            while (end < n && input[end] >= '0' && input[end] <= '9') end++;
            break;
          } else {
            break;
          }
        } else {
          break;
        }
      }
      const numStr = input.slice(i, end);
      const val = Number(numStr);
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid number "${numStr}"`);
      }
      raw.push({ type: 'num', value: val });
      i = end;
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let end = i + 1;
      while (end < n) {
        const c = input[end];
        if (
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c === '_'
        ) {
          end++;
        } else {
          break;
        }
      }
      raw.push({ type: 'id', value: input.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      raw.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      raw.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      raw.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      raw.push({ type: 'comma' });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }

  // Insert implicit multiplication for cases like 2t, 2(t), (t)(t), 2pi
  const tokens: MathToken[] = [];
  for (let k = 0; k < raw.length; k++) {
    const cur = raw[k];
    if (tokens.length > 0) {
      const prev = tokens[tokens.length - 1];
      const prevIsValue = prev.type === 'num' || prev.type === 'rparen';
      const prevIsId = prev.type === 'id';
      const curStartsFactor =
        cur.type === 'num' || cur.type === 'id' || cur.type === 'lparen';

      if (prevIsValue && curStartsFactor) {
        tokens.push({ type: 'op', value: '*' });
      } else if (prevIsId && cur.type === 'num') {
        tokens.push({ type: 'op', value: '*' });
      }
    }
    tokens.push(cur);
  }

  return tokens;
}

export function compileMathExpression(expression: string): MathExprNode {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new Error('Expression cannot be empty');
  }
  const tokens = tokenizeMath(trimmed);
  let pos = 0;

  const peek = (): MathToken | undefined => tokens[pos];
  const consume = (): MathToken => tokens[pos++];

  const parseAddSub = (): MathExprNode => {
    let node = parseMulDiv();
    while (true) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseMulDiv();
        node = { kind: 'binary', op: tok.value, left: node, right };
      } else {
        break;
      }
    }
    return node;
  };

  const parseMulDiv = (): MathExprNode => {
    let node = parsePower();
    while (true) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parsePower();
        node = { kind: 'binary', op: tok.value, left: node, right };
      } else {
        break;
      }
    }
    return node;
  };

  const parsePower = (): MathExprNode => {
    const base = parseUnary();
    const tok = peek();
    if (tok && tok.type === 'op' && tok.value === '^') {
      consume();
      const exp = parsePower();
      return { kind: 'binary', op: '^', left: base, right: exp };
    }
    return base;
  };

  const parseUnary = (): MathExprNode => {
    const tok = peek();
    if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      return { kind: 'unary', op: tok.value, arg: parseUnary() };
    }
    return parsePrimary();
  };

  const parsePrimary = (): MathExprNode => {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');

    if (tok.type === 'num') {
      consume();
      return { kind: 'num', value: tok.value };
    }

    if (tok.type === 'lparen') {
      consume();
      const inner = parseAddSub();
      const close = peek();
      if (!close || close.type !== 'rparen') {
        throw new Error('Missing closing parenthesis ")"');
      }
      consume();
      return inner;
    }

    if (tok.type === 'id') {
      consume();
      const next = peek();
      if (next && next.type === 'lparen') {
        const fnName = tok.value.toLowerCase();
        if (!(fnName in FUNCTIONS)) {
          throw new Error(`Unknown function "${tok.value}"`);
        }
        consume();
        const args: MathExprNode[] = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseAddSub());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseAddSub());
          }
        }
        const close = peek();
        if (!close || close.type !== 'rparen') {
          throw new Error(`Missing ")" after ${tok.value}(...)`);
        }
        consume();
        if (args.length === 0) {
          throw new Error(`Function ${tok.value}() requires at least one argument`);
        }
        return { kind: 'call', fn: fnName, args };
      }
      return { kind: 'var', name: tok.value };
    }

    throw new Error('Unexpected token in expression');
  };

  const ast = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing tokens in expression');
  }
  return ast;
}

export interface MathExprVars {
  t: number;
  Am: number;
  fm: number;
  phi?: number;
}

export function evalMathAst(node: MathExprNode, vars: MathExprVars): number {
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'var': {
      if (node.name === 't') return vars.t;
      if (node.name === 'Am' || node.name === 'A' || node.name === 'am') return vars.Am;
      if (node.name === 'fm' || node.name === 'f' || node.name === 'f0') return vars.fm;
      if (node.name === 'phi' || node.name === 'phase') return vars.phi ?? 0;
      if (node.name in CONSTANTS) return CONSTANTS[node.name];
      throw new Error(`Unknown variable "${node.name}" (use t, A/Am, f/fm, phi, pi, e)`);
    }
    case 'unary': {
      const v = evalMathAst(node.arg, vars);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const l = evalMathAst(node.left, vars);
      const r = evalMathAst(node.right, vars);
      switch (node.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          return Math.abs(r) < 1e-12 ? 0 : l / r;
        case '^':
          return Math.pow(l, r);
      }
      break;
    }
    case 'call': {
      const fn = FUNCTIONS[node.fn];
      const evaluated = node.args.map((a) => evalMathAst(a, vars));
      return fn(...evaluated);
    }
  }
  return 0;
}

export function validateMathExpression(expression: string): {
  ast: MathExprNode | null;
  error: string | null;
} {
  try {
    const ast = compileMathExpression(expression);
    evalMathAst(ast, { t: 0, Am: 1, fm: 1, phi: 0 });
    return { ast, error: null };
  } catch (err) {
    return {
      ast: null,
      error: err instanceof Error ? err.message : 'Invalid mathematical expression',
    };
  }
}

export function evaluateCustomMathExpression(
  expression: string,
  Am: number,
  fm: number,
  fs: number,
  durationSec: number
): { samples: Float64Array; error: string | null } {
  const N = Math.max(64, Math.round(fs * durationSec));
  const samples = new Float64Array(N);

  try {
    const ast = compileMathExpression(expression);
    evalMathAst(ast, { t: 0, Am, fm, phi: 0 });
    for (let n = 0; n < N; n++) {
      const t = n / fs;
      const v = evalMathAst(ast, { t, Am, fm, phi: 0 });
      samples[n] = Number.isFinite(v) ? Math.max(-50, Math.min(50, v)) : 0;
    }
    return { samples, error: null };
  } catch (err) {
    for (let n = 0; n < N; n++) {
      samples[n] = Am * Math.cos(2 * Math.PI * fm * (n / fs));
    }
    return {
      samples,
      error: err instanceof Error ? err.message : 'Invalid mathematical expression',
    };
  }
}
