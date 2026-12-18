// Exact arithmetic for the model, which is unreliable at it. A recursive-
// descent parser: one function per precedence level, each calling the next.
//
//   expression = term (("+" | "-") term)*
//   term       = unary (("*" | "/" | "%") unary)*
//   unary      = ("+" | "-") unary | power
//   power      = primary ("^" unary)?        right-associative: 2^3^2 = 2^9
//   primary    = number | "(" expression ")"
//
// Unary minus binds looser than ^, so -2^2 is -4, as in mathematics.

type Token =
  { kind: "number"; value: number } | { kind: "symbol"; value: string };

const NUMBER = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i;
const SYMBOLS = "+-*/%^()";

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let rest = expression.trim();
  while (rest) {
    const number = NUMBER.exec(rest);
    if (number) {
      tokens.push({ kind: "number", value: Number(number[0]) });
      rest = rest.slice(number[0].length).trimStart();
    } else if (SYMBOLS.includes(rest[0])) {
      tokens.push({ kind: "symbol", value: rest[0] });
      rest = rest.slice(1).trimStart();
    } else {
      throw new Error(
        `Can't read "${rest[0]}" in "${expression}". Use numbers, + - * / % ^ and parentheses.`,
      );
    }
  }
  return tokens;
}

export function calculate(expression: string): number {
  // Each parenthesis is a level of recursion, so a very long expression
  // could overflow the stack.
  if (expression.length > 1_000) {
    throw new Error("The expression is over 1,000 characters.");
  }
  const tokens = tokenize(expression);
  if (tokens.length === 0) throw new Error("The expression is empty.");
  let position = 0;

  const peek = () => tokens[position];
  const takeSymbol = (...symbols: string[]): string | undefined => {
    const token = peek();
    if (token?.kind === "symbol" && symbols.includes(token.value)) {
      position++;
      return token.value;
    }
    return undefined;
  };

  function parseExpression(): number {
    let value = parseTerm();
    for (let op = takeSymbol("+", "-"); op; op = takeSymbol("+", "-")) {
      const right = parseTerm();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  }

  function parseTerm(): number {
    let value = parseUnary();
    for (
      let op = takeSymbol("*", "/", "%");
      op;
      op = takeSymbol("*", "/", "%")
    ) {
      const right = parseUnary();
      value =
        op === "*" ? value * right : op === "/" ? value / right : value % right;
    }
    return value;
  }

  function parseUnary(): number {
    const sign = takeSymbol("+", "-");
    if (sign) return sign === "-" ? -parseUnary() : parseUnary();
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    return takeSymbol("^") ? base ** parseUnary() : base;
  }

  function parsePrimary(): number {
    const token = peek();
    if (token?.kind === "number") {
      position++;
      return token.value;
    }
    if (takeSymbol("(")) {
      const value = parseExpression();
      if (!takeSymbol(")"))
        throw new Error(`A "(" in "${expression}" is never closed.`);
      return value;
    }
    throw new Error(
      token
        ? `Expected a number or "(" in "${expression}", found "${token.value}".`
        : `"${expression}" ends where a number should be.`,
    );
  }

  const value = parseExpression();
  if (position < tokens.length) {
    throw new Error(
      `Unexpected "${tokens[position].value}" in "${expression}".`,
    );
  }
  if (!Number.isFinite(value)) {
    throw new Error(
      `"${expression}" has no finite result, such as a division by 0.`,
    );
  }
  return withoutNoise(value);
}

// Binary floating point turns 0.1 + 0.2 into 0.30000000000000004: noise a few
// units in the last place away from the 15-digit value. Only a gap that small
// is rounded away, so a result with real precision past 15 digits, such as
// 100000000000000.5 or 1000000000000001, stays as it is.
function withoutNoise(value: number): number {
  // Noise lives in fractions. An integer result is exactly the double the
  // arithmetic produced, and near and past 2^53 the tolerance below is wider
  // than 1, so it would round real digits away.
  if (Number.isInteger(value)) return value;
  const rounded = Number(value.toPrecision(15));
  return Math.abs(rounded - value) <= 4 * Number.EPSILON * Math.abs(value)
    ? rounded
    : value;
}
