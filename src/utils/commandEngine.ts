/**
 * Zero-eval recursive-descent math evaluator, inline unit converter,
 * quick timer/reminder command parser, and fuzzy action matcher.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

type Token =
  | { kind: "NUM"; value: number }
  | { kind: "OP"; value: "+" | "-" | "*" | "/" | "%" | "^" }
  | { kind: "LPAREN" }
  | { kind: "RPAREN" };

function tokenizeMath(input: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  const s = input.trim();
  if (!s) return null;

  while (i < s.length) {
    const ch = s[i] ?? "";
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      let start = i;
      let sawDot = false;
      while (i < s.length) {
        const c = s[i] ?? "";
        if (c >= "0" && c <= "9") {
          i += 1;
        } else if (c === "." && !sawDot) {
          sawDot = true;
          i += 1;
        } else {
          break;
        }
      }
      const slice = s.slice(start, i);
      if (slice === ".") return null;
      const num = Number(slice);
      if (!Number.isFinite(num)) return null;
      tokens.push({ kind: "NUM", value: num });
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%" || ch === "^") {
      tokens.push({ kind: "OP", value: ch });
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "LPAREN" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "RPAREN" });
      i += 1;
      continue;
    }
    return null;
  }
  return tokens.length > 0 ? tokens : null;
}

/**
 * Safe recursive-descent math parser (strictly zero `eval` / `Function`).
 * Supports `+`, `-`, `*`, `/`, `%`, `^`, unary `-`/`+`, parentheses, and decimals.
 */
export function evaluateSafeMath(expression: string): number | null {
  const tokens = tokenizeMath(expression);
  if (!tokens) return null;
  // Require at least one operator so bare numbers don't hijack normal queries
  const hasOperator = tokens.some((t) => t.kind === "OP");
  if (!hasOperator) return null;

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => {
    const t = tokens[pos];
    pos += 1;
    return t;
  };

  function parseExpression(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      const t = peek();
      if (t?.kind === "OP" && (t.value === "+" || t.value === "-")) {
        consume();
        const right = parseTerm();
        if (right === null) return null;
        left = t.value === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parsePower();
    if (left === null) return null;
    while (true) {
      const t = peek();
      if (t?.kind === "OP" && (t.value === "*" || t.value === "/" || t.value === "%")) {
        consume();
        const right = parsePower();
        if (right === null) return null;
        if (t.value === "*") {
          left = left * right;
        } else if (t.value === "/") {
          if (right === 0) return null;
          left = left / right;
        } else {
          if (right === 0) return null;
          left = left % right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): number | null {
    const base = parseUnary();
    if (base === null) return null;
    const t = peek();
    if (t?.kind === "OP" && t.value === "^") {
      consume();
      const exp = parsePower(); // right-associative
      if (exp === null) return null;
      const res = Math.pow(base, exp);
      return Number.isFinite(res) ? res : null;
    }
    return base;
  }

  function parseUnary(): number | null {
    const t = peek();
    if (t?.kind === "OP" && (t.value === "-" || t.value === "+")) {
      consume();
      const inner = parseUnary();
      if (inner === null) return null;
      return t.value === "-" ? -inner : inner;
    }
    return parsePrimary();
  }

  function parsePrimary(): number | null {
    const t = peek();
    if (!t) return null;
    if (t.kind === "NUM") {
      consume();
      return t.value;
    }
    if (t.kind === "LPAREN") {
      consume();
      const inner = parseExpression();
      if (inner === null) return null;
      if (peek()?.kind !== "RPAREN") return null;
      consume();
      return inner;
    }
    return null;
  }

  const result = parseExpression();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return Math.round(result * 1_000_000) / 1_000_000;
}

export interface UnitConversionResult {
  formatted: string;
  numericValue: number;
  targetUnit: string;
}

const LENGTH_TO_METERS: Record<string, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  km: 1000,
  in: 0.0254,
  ft: 0.3048,
  yd: 0.9144,
  mi: 1609.344,
};

const MASS_TO_GRAMS: Record<string, number> = {
  mg: 0.001,
  g: 1,
  kg: 1000,
  oz: 28.349523125,
  lb: 453.59237,
  lbs: 453.59237,
};

const DATA_TO_BYTES: Record<string, number> = {
  b: 1,
  kb: 1024,
  mb: 1024 ** 2,
  gb: 1024 ** 3,
  tb: 1024 ** 4,
};

function formatCompactNumber(n: number): string {
  const rounded = Math.round(n * 10_000) / 10_000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Evaluates natural inline unit conversions like `10 km to mi`, `72 f to c`,
 * `2.5 kg to lb`, `512 mb to gb`, `180 cm to ft`.
 */
export function evaluateUnitConversion(
  input: string,
): UnitConversionResult | null {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*([a-zA-Z]+)\s+(?:to|in)\s+([a-zA-Z]+)\s*$/i.exec(
    input,
  );
  if (!match) return null;

  const value = Number(match[1]);
  const from = (match[2] ?? "").toLowerCase();
  const to = (match[3] ?? "").toLowerCase();
  if (!Number.isFinite(value)) return null;

  // Temperature
  if (
    (from === "c" || from === "f" || from === "k") &&
    (to === "c" || to === "f" || to === "k")
  ) {
    let celsius = value;
    if (from === "f") celsius = ((value - 32) * 5) / 9;
    if (from === "k") celsius = value - 273.15;

    let out = celsius;
    if (to === "f") out = (celsius * 9) / 5 + 32;
    if (to === "k") out = celsius + 273.15;

    const rounded = Math.round(out * 100) / 100;
    const unitLabel = to === "k" ? "K" : `°${to.toUpperCase()}`;
    return {
      formatted: `${formatCompactNumber(rounded)} ${unitLabel}`,
      numericValue: rounded,
      targetUnit: unitLabel,
    };
  }

  // Length
  const lFrom = LENGTH_TO_METERS[from];
  const lTo = LENGTH_TO_METERS[to];
  if (lFrom !== undefined && lTo !== undefined) {
    const out = (value * lFrom) / lTo;
    const rounded = Math.round(out * 10_000) / 10_000;
    return {
      formatted: `${formatCompactNumber(rounded)} ${to}`,
      numericValue: rounded,
      targetUnit: to,
    };
  }

  // Mass
  const mFrom = MASS_TO_GRAMS[from];
  const mTo = MASS_TO_GRAMS[to];
  if (mFrom !== undefined && mTo !== undefined) {
    const out = (value * mFrom) / mTo;
    const rounded = Math.round(out * 10_000) / 10_000;
    return {
      formatted: `${formatCompactNumber(rounded)} ${to}`,
      numericValue: rounded,
      targetUnit: to,
    };
  }

  // Digital storage (binary 1024)
  const dFrom = DATA_TO_BYTES[from];
  const dTo = DATA_TO_BYTES[to];
  if (dFrom !== undefined && dTo !== undefined) {
    const out = (value * dFrom) / dTo;
    const rounded = Math.round(out * 10_000) / 10_000;
    const label = to.toUpperCase();
    return {
      formatted: `${formatCompactNumber(rounded)} ${label}`,
      numericValue: rounded,
      targetUnit: label,
    };
  }

  return null;
}

export interface ParsedTimerCommand {
  minutes: number;
  seconds: number;
  label: string;
}

export function parseQuickTimerCommand(input: string): ParsedTimerCommand | null {
  const match = /^\s*timer\s+(\d+)\s*(m|min|mins|s|sec|secs|h|hr)?\s*$/i.exec(
    input,
  );
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = (match[2] ?? "m").toLowerCase();

  if (unit.startsWith("s")) {
    const totalSec = Math.min(180 * 60, amount);
    return {
      minutes: Math.floor(totalSec / 60),
      seconds: totalSec % 60,
      label: `${totalSec}s`,
    };
  }
  if (unit.startsWith("h")) {
    const mins = Math.min(180, amount * 60);
    return { minutes: mins, seconds: 0, label: `${amount}h` };
  }
  const mins = Math.min(180, amount);
  return { minutes: mins, seconds: 0, label: `${mins}m` };
}

export interface ParsedReminderCommand {
  delayMs: number;
  title: string;
  delayLabel: string;
}

export function parseQuickReminderCommand(
  input: string,
): ParsedReminderCommand | null {
  const match = /^\s*remind\s+(\d+)\s*(m|min|h|hr)\s+(.+?)\s*$/i.exec(input);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "m").toLowerCase();
  const title = (match[3] ?? "").trim();
  if (!Number.isFinite(amount) || amount <= 0 || !title) return null;

  const multiplier = unit.startsWith("h") ? 60 * 60 * 1000 : 60 * 1000;
  return {
    delayMs: amount * multiplier,
    title,
    delayLabel: `${amount}${unit.startsWith("h") ? "h" : "m"}`,
  };
}

export interface CommandPaletteAction {
  id: string;
  label: string;
  keywords: readonly string[];
  category: "PANEL" | "MUSIC" | "TOGGLE";
}

export function filterCommandActions(
  actions: readonly CommandPaletteAction[],
  query: string,
): CommandPaletteAction[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...actions];
  return actions.filter((action) => {
    if (action.label.toLowerCase().includes(q)) return true;
    return action.keywords.some((kw) => kw.toLowerCase().includes(q));
  });
}
