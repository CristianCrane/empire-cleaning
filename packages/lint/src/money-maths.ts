// empire/money-maths (curator L209): a screen shows money the server or
// @empire-cleaning/models worked out, never a sum of its own, so a figure
// Jen or a Client reads can't drift from what's charged (the `ui` skill's
// "Rules the server keeps", broken on #599 and #601). It flags arithmetic
// (`+ - * / % **`, their compound assignments, `++`/`--`) and
// Math.min/max/round/floor/ceil/trunc when
//
// - a value it works on is money: a name or field called `cents` or
//   `…Cents`, or a name declared, in a scope this one sees, from money:
//   through `??`, `||`, `?:`, `?.`, parentheses, `as`, `!` and
//   `useState(…)`, or taken from a money field (`{ paidCents: paid }`,
//   `const [typed] = useState(left)`), a parameter or loop binding taken
//   from a money field (`(s, { amountCents: a }) =>`, `for (const {
//   amountCents: a } of rows)`), or the element of a list made by
//   `.map((x) => <money>)`; never a list or object that holds money
//   (`alike.length - 1` is a count), nor across functions or files
// - or its result goes to a money name: a variable, an object's field, an
//   assignment, a parameter's default, or a JSX attribute (`priceCents:
//   Math.round(price * 100)`, the direction a lost cent reaches the server)
// - or it multiplies by 100 or divides by it, dollars to cents or back,
//   wherever the figure goes (`onSubmit(Math.round(price * 100))`,
//   `You pay ${…}`), but in a CSS percentage, a template's part that
//   goes on with "%" (critical review C9, C12)
//
// once, at the outermost expression. A sign (`-owedCents`, Math.abs) and a
// comparison (`>`) pass: they show or test a figure, not make one.
//
// It can't see money in a name not marked as cents (a field's dollars),
// maths in another file's function, a list of money not made by `.map`
// where it's used (one kept in a variable first), or .astro markup, which
// oxlint doesn't read (packages/lint/README.md).

import { children, fields, type Fields, type Rule } from "./ast.ts";

const ARITHMETIC = new Set(["+", "-", "*", "/", "%", "**"]);
const COMPOUND = new Set(["+=", "-=", "*=", "/=", "%=", "**="]);
const MATH = new Set(["min", "max", "round", "floor", "ceil", "trunc"]);
// what wraps a value without changing it
const WRAPPERS = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "ChainExpression",
]);

const isMoneyName = (name: unknown) =>
  typeof name === "string" && (name === "cents" || name.endsWith("Cents"));

const unwrap = (node: Fields | undefined): Fields | undefined => {
  let n = node;
  while (n && WRAPPERS.has(n.type)) n = fields(n.expression);
  return n;
};

// a field's name, when it's written out: `a.b`, `{ b: … }`, `{ "b": … }`
const keyName = (key: unknown, computed: unknown) => {
  const k = fields(key);
  if (!k || computed) return undefined;
  if (k.type === "Identifier") return k.name as string;
  if (k.type === "Literal" && typeof k.value === "string") return k.value;
  return undefined;
};

const isMathCall = (node: Fields) => {
  if (node.type !== "CallExpression") return false;
  const callee = unwrap(fields(node.callee));
  if (callee?.type !== "MemberExpression") return false;
  const object = fields(callee.object);
  return (
    object?.type === "Identifier" &&
    object.name === "Math" &&
    MATH.has(keyName(callee.property, callee.computed) ?? "")
  );
};

// the operations the rule weighs
const isOperation = (node: Fields) =>
  (node.type === "BinaryExpression" &&
    ARITHMETIC.has(node.operator as string)) ||
  (node.type === "AssignmentExpression" &&
    COMPOUND.has(node.operator as string)) ||
  node.type === "UpdateExpression" ||
  isMathCall(node);

const operandsOf = (node: Fields): Fields[] =>
  (node.type === "BinaryExpression"
    ? [node.left, node.right]
    : node.type === "AssignmentExpression"
      ? [node.left, node.right]
      : node.type === "UpdateExpression"
        ? [node.argument]
        : (node.arguments as unknown[])
  )
    .map(fields)
    .filter((n): n is Fields => n !== undefined);

// the parent, past what wraps a value
const outer = (node: Fields): [Fields | undefined, Fields] => {
  let child = node;
  let parent = fields(child.parent);
  while (parent && WRAPPERS.has(parent.type)) {
    child = parent;
    parent = fields(child.parent);
  }
  return [parent, child];
};

// the name the value is given, if any: a variable, a field, an assignment's
// target, a parameter's default, a JSX attribute. A `?:` or `??` passes its
// value on, so its name is the one it's given
const targetName = (node: Fields): string | undefined => {
  const [parent, child] = outer(node);
  if (!parent) return undefined;
  switch (parent.type) {
    case "ConditionalExpression":
      return parent.test === child ? undefined : targetName(parent);
    case "LogicalExpression":
      return targetName(parent);
    case "VariableDeclarator": {
      const id = fields(parent.id);
      return id?.type === "Identifier" ? (id.name as string) : undefined;
    }
    case "Property":
    case "PropertyDefinition":
      return parent.value === child
        ? keyName(parent.key, parent.computed)
        : undefined;
    case "AssignmentExpression":
    case "AssignmentPattern": {
      if (parent.right !== child) return undefined;
      const left = fields(parent.left);
      if (left?.type === "Identifier") return left.name as string;
      if (left?.type === "MemberExpression")
        return keyName(left.property, left.computed);
      return undefined;
    }
    case "JSXExpressionContainer": {
      const attribute = fields(parent.parent);
      const name = fields(attribute?.name);
      return attribute?.type === "JSXAttribute" &&
        name?.type === "JSXIdentifier"
        ? (name.name as string)
        : undefined;
    }
    default:
      return undefined;
  }
};

// a binding taken from a money field: `{ paidCents: paid }`, `{ paidCents
// }`, or one with a default, in a declaration, a parameter or a loop's head
const fromMoneyField = (name: Fields) => {
  let child = name;
  let parent = fields(child.parent);
  if (parent?.type === "AssignmentPattern" && parent.left === child) {
    child = parent;
    parent = fields(child.parent);
  }
  return (
    parent?.type === "Property" &&
    parent.value === child &&
    fields(parent.parent)?.type === "ObjectPattern" &&
    isMoneyName(keyName(parent.key, parent.computed))
  );
};

const LIST_CALLS = new Set([
  "reduce",
  "map",
  "filter",
  "forEach",
  "some",
  "every",
  "find",
]);

// `x * 100`, `100 * x` or `x / 100`: dollars to cents, or back
const isHundredth = (node: Fields) => {
  const operator = node.operator as string;
  if (!["*", "/", "*=", "/="].includes(operator)) return false;
  const hundred = (n: Fields | undefined) =>
    n?.type === "Literal" && n.value === 100;
  // `100 / of` is a share, not dollars made from cents
  return (
    hundred(unwrap(fields(node.right))) ||
    (operator === "*" && hundred(unwrap(fields(node.left))))
  );
};

// a CSS percentage: a template's part that goes on with "%", as a width's
// `${share * 100}%` does. Any other text (`You pay ${…}`) is a figure a
// person reads (critical review C12)
const isPercent = (node: Fields) => {
  let child = node;
  for (let n = fields(node.parent); n; child = n, n = fields(n.parent)) {
    if (n.type === "TemplateLiteral") {
      const at = (n.expressions as unknown[]).map(fields).indexOf(child);
      const next = fields((n.quasis as unknown[])[at + 1]);
      const raw = (next?.value as { raw?: string } | undefined)?.raw ?? "";
      return at >= 0 && raw.startsWith("%");
    }
    if (
      n.type.endsWith("Statement") ||
      n.type.endsWith("Declarator") ||
      n.type.includes("Function")
    )
      return false;
  }
  return false;
};

// a function body's own returns, not those of functions inside it
const returnsOf = (node: Fields): Fields[] => {
  if (node.type === "ReturnStatement") return [node];
  if (node.type.includes("Function")) return [];
  return children(node).flatMap(([, child]) => returnsOf(child as Fields));
};

const rule = {
  meta: {
    type: "problem" as const,
    docs: {
      description:
        "A screen shows money worked out by the server or @empire-cleaning/models, never its own (packages/lint/README.md)",
    },
    messages: {
      ownMaths:
        "Money worked out on a screen. Show the server's figure from the view, or call a function in @empire-cleaning/models named for the figure, beside the type it reads; a typed amount goes through MoneyField, which keeps it in cents (packages/lint/README.md, empire/money-maths).",
    },
  },
  create(context) {
    // a name that's money because of where it was declared, by scope
    const declaredMoney = new Map<unknown, boolean>();

    const resolve = (identifier: Fields) => {
      const name = identifier.name as string;
      for (
        let scope: ReturnType<typeof context.sourceCode.getScope> | null =
          context.sourceCode.getScope(identifier as never);
        scope;
        scope = scope.upper
      ) {
        const variable = scope.set.get(name);
        if (variable) return variable;
      }
      return undefined;
    };

    // whether a declaration's binding of `name` holds money
    const boundMoney = (name: Fields, declarator: Fields): boolean => {
      const id = fields(declarator.id);
      const init = fields(declarator.init);
      if (!id || !init) return false;
      if (id === name) return isMoney(init);
      // { paidCents: paid } = …, or { paidCents } = …
      if (id.type === "ObjectPattern")
        return (id.properties as unknown[]).map(fields).some((p) => {
          if (p?.type !== "Property") return false;
          const value = fields(p.value);
          const bound =
            value?.type === "AssignmentPattern" ? fields(value.left) : value;
          return bound === name && isMoneyName(keyName(p.key, p.computed));
        });
      // const [typed, setTyped] = useState(left)
      if (id.type === "ArrayPattern")
        return fields((id.elements as unknown[])[0]) === name && isMoney(init);
      return false;
    };

    // a callback's element parameter, where the list was made by
    // `.map((x) => <money>)`: `rows.map((r) => r.amountCents).reduce((s, a)
    // => s + a, 0)`'s `a`
    const listOfMoney = (parameter: Fields): boolean => {
      const callback = fields(parameter.parent);
      if (!callback?.type.includes("Function")) return false;
      const call = fields(callback.parent);
      if (call?.type !== "CallExpression") return false;
      if (fields((call.arguments as unknown[])[0]) !== callback) return false;
      const callee = unwrap(fields(call.callee));
      if (callee?.type !== "MemberExpression") return false;
      const method = keyName(callee.property, callee.computed) ?? "";
      if (!LIST_CALLS.has(method)) return false;
      const element = (callback.params as unknown[])[
        method === "reduce" ? 1 : 0
      ];
      if (fields(element) !== parameter) return false;
      return madeOfMoney(fields(callee.object));
    };

    // a list made by `.map(…)` whose callback gives money: an arrow's
    // expression, or any return of its own body (critical review C15)
    const madeOfMoney = (value: Fields | undefined): boolean => {
      const list = unwrap(value);
      if (list?.type !== "CallExpression") return false;
      const made = unwrap(fields(list.callee));
      if (
        made?.type !== "MemberExpression" ||
        keyName(made.property, made.computed) !== "map"
      )
        return false;
      const mapper = fields((list.arguments as unknown[])[0]);
      if (!mapper?.type.includes("Function")) return false;
      const body = fields(mapper.body);
      if (body?.type !== "BlockStatement") return isMoney(body);
      return returnsOf(body).some((r) => isMoney(fields(r.argument)));
    };

    // `for (const a of rows.map((r) => r.amountCents))`'s `a`
    const loopOverMoney = (declarator: Fields): boolean => {
      const declaration = fields(declarator.parent);
      const loop = fields(declaration?.parent);
      return (
        loop?.type === "ForOfStatement" &&
        loop.left === declaration &&
        fields(declarator.id)?.type === "Identifier" &&
        madeOfMoney(fields(loop.right))
      );
    };

    const isMoneyIdentifier = (identifier: Fields): boolean => {
      if (isMoneyName(identifier.name)) return true;
      const variable = resolve(identifier);
      if (!variable) return false;
      if (declaredMoney.has(variable)) return declaredMoney.get(variable)!;
      // a name declared from itself, or from another in a loop, isn't money
      declaredMoney.set(variable, false);
      const money = variable.defs.some((d) => {
        const name = d.name as unknown as Fields;
        if (fromMoneyField(name)) return true;
        if (d.type === "Parameter") return listOfMoney(name);
        if (d.type !== "Variable") return false;
        const declarator = d.node as unknown as Fields;
        return boundMoney(name, declarator) || loopOverMoney(declarator);
      });
      declaredMoney.set(variable, money);
      return money;
    };

    // whether a value is money: see the top of this file
    function isMoney(value: Fields | undefined): boolean {
      const node = unwrap(value);
      if (!node) return false;
      switch (node.type) {
        case "Identifier":
          return isMoneyIdentifier(node);
        case "MemberExpression":
          return isMoneyName(keyName(node.property, node.computed));
        case "LogicalExpression":
          return isMoney(fields(node.left)) || isMoney(fields(node.right));
        case "ConditionalExpression":
          return (
            isMoney(fields(node.consequent)) || isMoney(fields(node.alternate))
          );
        case "CallExpression": {
          const callee = unwrap(fields(node.callee));
          if (callee?.type === "Identifier" && callee.name === "useState")
            return isMoney(fields((node.arguments as unknown[])[0]));
          return isOperation(node) && flagged(node);
        }
        default:
          return isOperation(node) && flagged(node);
      }
    }

    // whether an operation works money out
    const flagged = (node: Fields): boolean =>
      operandsOf(node).some(isMoney) ||
      isMoneyName(targetName(node)) ||
      (isHundredth(node) && !isPercent(node));

    const check = (node: Fields) => {
      if (!isOperation(node) || !flagged(node)) return;
      // once, at the outermost: `Math.round(price * 100)` is one figure
      for (let [parent] = outer(node); parent; [parent] = outer(parent)) {
        if (isOperation(parent)) {
          if (flagged(parent)) return;
          break;
        }
        if (!(
          parent.type === "ConditionalExpression" ||
          parent.type === "LogicalExpression"
        ))
          break;
      }
      context.report({ node: node as never, messageId: "ownMaths" });
    };

    return {
      BinaryExpression: (node) => check(node as unknown as Fields),
      AssignmentExpression: (node) => check(node as unknown as Fields),
      UpdateExpression: (node) => check(node as unknown as Fields),
      CallExpression: (node) => check(node as unknown as Fields),
    };
  },
} satisfies Rule;

export default rule;
