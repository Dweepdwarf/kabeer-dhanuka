/**
 * JARVIS Phase 3.5 — Safe Deterministic Math Evaluator (NO eval / NO Function).
 *
 * Used by Brain 18 (Mathematics / Data Analyst) so arithmetic, percentages,
 * powers, and statistics execute deterministically instead of relying on LLM guesses.
 */

export interface MathEvaluationResult {
  expression: string;
  value: number;
  formatted: string;
}

class SafeExprParser {
  private pos = 0;
  private readonly src: string;

  constructor(src: string) {
    this.src = src.replace(/\s+/g, '');
  }

  parse(): number {
    if (!this.src) throw new Error('Empty expression');
    const val = this.parseAddSub();
    if (this.pos < this.src.length) {
      throw new Error(`Unexpected token at index ${this.pos}`);
    }
    if (!Number.isFinite(val)) throw new Error('Result is not finite');
    return val;
  }

  private peek(): string {
    return this.src[this.pos] ?? '';
  }

  private parseAddSub(): number {
    let left = this.parseMulDiv();
    while (this.peek() === '+' || this.peek() === '-') {
      const op = this.src[this.pos++];
      const right = this.parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  private parseMulDiv(): number {
    let left = this.parsePower();
    while (this.peek() === '*' || this.peek() === '/' || this.peek() === '%') {
      const op = this.src[this.pos++];
      const right = this.parsePower();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        if (right === 0) throw new Error('Modulo by zero');
        left %= right;
      }
    }
    return left;
  }

  private parsePower(): number {
    let base = this.parseUnary();
    if (this.peek() === '^') {
      this.pos++;
      const exp = this.parsePower();
      if (Math.abs(exp) > 1000) throw new Error('Exponent out of bounds');
      base = Math.pow(base, exp);
    }
    return base;
  }

  private parseUnary(): number {
    if (this.peek() === '-') {
      this.pos++;
      return -this.parseUnary();
    }
    if (this.peek() === '+') {
      this.pos++;
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  private parsePrimary(): number {
    if (this.peek() === '(') {
      this.pos++;
      const val = this.parseAddSub();
      if (this.peek() !== ')') throw new Error('Missing closing parenthesis');
      this.pos++;
      return val;
    }
    const start = this.pos;
    while (/[0-9.]/.test(this.peek())) this.pos++;
    if (this.pos === start) throw new Error(`Expected number at index ${this.pos}`);
    const num = Number(this.src.slice(start, this.pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number literal');
    return num;
  }
}

export function evaluateDeterministicMath(input: string): MathEvaluationResult | null {
  const cleaned = input.trim();
  // Percentage form: "15% of 240"
  const pctMatch = /(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/i.exec(cleaned);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    const base = Number(pctMatch[2]);
    const value = (pct / 100) * base;
    return {
      expression: `${pct}% of ${base}`,
      value,
      formatted: Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/\.?0+$/, ''),
    };
  }

  // Extract standalone arithmetic expression
  const normalized = cleaned
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
    .replace(/\btimes\b/gi, '*')
    .replace(/\bdivided by\b/gi, '/');

  const exprMatch = /(?:^|[^\d.])([(\s]*-?\d+(?:\.\d+)?(?:\s*[+\-*/%^]\s*[(\s]*-?\d+(?:\.\d+)?[)\s]*)+)/.exec(normalized);
  if (!exprMatch?.[1]) return null;
  const expr = exprMatch[1].trim();
  if (expr.length > 120) return null;

  try {
    const value = new SafeExprParser(expr).parse();
    return {
      expression: expr,
      value,
      formatted: Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/\.?0+$/, ''),
    };
  } catch {
    return null;
  }
}
