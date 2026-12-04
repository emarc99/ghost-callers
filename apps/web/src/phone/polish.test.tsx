// Phone polish (web-polish task 2.3). Offline, no DOM library, no CSS parser dependency.
//
// Markup: the Brick phone group draws an aria-hidden speaker grille at the top of the
// chassis, and an .lcd-bezel element wraps the .lcd element directly, outside the screen,
// with the LCD live region kept inside (Requirements 5.2, 5.3, 5.8).
//
// Stylesheet: every rule that styles the LCD uses only the two flat LCD colours, with no
// gradient, shadow, filter, blend mode, background image or opacity below 1, and the sheet
// loads nothing from another origin (Requirements 5.5, 10.5). A small splitter below reads
// styles.css into flat rules. Decisions the check makes:
//
// - LCD rules. A selector list counts when any selector in it names a class of the lcd
//   block (a class token matching /\.lcd(?:--|__)?[\w-]*/, except .lcd-bezel, which sits
//   outside the screen) or of the Session Pulse block (.pulse, .pulse--*, .pulse__*), which
//   Phone draws inside .lcd__ink. A markup test pins that every class rendered inside the
//   .lcd element belongs to one of these two blocks, so no element inside the screen is
//   left unchecked. Rules inside @media and other grouping at-rules count too.
// - Keyframes. An @keyframes block named by an LCD rule's `animation` paints the screen as
//   well, so its frames get the same checks (lcd-fade animates clip-path only, heartbeat
//   animates transform only). Keyframes no LCD rule names are not checked.
// - Colour values. Only var(--lcd-bg) and var(--lcd-ink), with no fallback. `currentcolor`
//   is accepted: it resolves to the element's own `color`, which this same check confines
//   to the two LCD colours, starting from `.lcd { color: var(--lcd-ink) }`. `transparent`
//   is rejected: on the .lcd element itself it would show the bezel and its scanlines (a
//   third colour), and inside the screen var(--lcd-bg) says the same thing explicitly. Any
//   other word that is not a line style, width or similar keyword counts as a possible named
//   or system colour, so the check fails closed. A background must paint one of the two
//   colours, so `background: none` or `inherit` (both see-through) fail as well.
// - Effects. Any box-shadow, text-shadow, filter, blend mode, background-image, mask or
//   border-image declaration fails, even `none`, as does any gradient, any url() and any
//   opacity that is not a plain number of at least 1.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SoundProvider } from "../audio/SoundContext.js";
import { UI_CONFIG } from "../config.js";
import { DialTab } from "../dial/DialTab.js";
import { lcdLayout } from "./lcd.js";
import { Phone } from "./Phone.js";

// ---------------------------------------------------------------------------
// Markup helpers: renderToStaticMarkup output read as tags. React escapes `<`,
// `>` and `"` inside attribute values and text, so a tag ends at the first `>`.
// ---------------------------------------------------------------------------

const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

interface HtmlElement {
  /** The opening tag. */
  readonly open: string;
  /** The element from its opening tag through its closing tag. */
  readonly outer: string;
  /** The opening tags of its direct child elements, in order. */
  readonly children: readonly string[];
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function elementAt(html: string, start: number): HtmlElement {
  const tags = /<(\/?)([a-zA-Z][\w-]*)\b[^>]*>/g;
  tags.lastIndex = start;
  const first = tags.exec(html);
  if (first === null || first.index !== start) throw new Error(`no tag starts at ${start}`);
  const open = first[0];
  const children: string[] = [];
  if (VOID_ELEMENTS.has((first[2] ?? "").toLowerCase())) return { open, outer: open, children };
  let depth = 1;
  for (let tag = tags.exec(html); tag !== null; tag = tags.exec(html)) {
    if (tag[1] === "/") {
      depth -= 1;
      if (depth === 0) return { open, outer: html.slice(start, tag.index + tag[0].length), children };
    } else {
      if (depth === 1) children.push(tag[0]);
      if (!VOID_ELEMENTS.has((tag[2] ?? "").toLowerCase())) depth += 1;
    }
  }
  throw new Error(`the element at ${start} never closes`);
}

/** The first element whose class list holds `className` as a whole token. */
function elementWithClass(html: string, className: string): HtmlElement {
  const pattern = new RegExp(
    `<[a-zA-Z][\\w-]*(?:\\s[^>]*)?\\sclass="(?:[^"]*\\s)?${escapeRegExp(className)}(?:\\s[^"]*)?"`,
  );
  const match = pattern.exec(html);
  if (match === null) throw new Error(`no element has the class ${className}`);
  return elementAt(html, match.index);
}

const splitClasses = (value: string): string[] => value.split(/\s+/).filter((name) => name !== "");

const classesOf = (tag: string): readonly string[] => splitClasses(/\sclass="([^"]*)"/.exec(tag)?.[1] ?? "");

const classesIn = (html: string): readonly string[] =>
  [...html.matchAll(/\sclass="([^"]*)"/g)].flatMap((match) => splitClasses(match[1] ?? ""));

// ---------------------------------------------------------------------------
// CSS splitter: comments out, then flat style rules with their at-rule context.
// Strings and brackets are respected; nested style rules are refused loudly.
// ---------------------------------------------------------------------------

interface Declaration {
  readonly property: string;
  readonly value: string;
}

interface CssRule {
  readonly selector: string;
  /** Enclosing at-rule preludes, outermost first, e.g. `@media (prefers-reduced-motion: reduce)`. */
  readonly within: readonly string[];
  readonly declarations: readonly Declaration[];
}

interface Sheet {
  readonly rules: readonly CssRule[];
  /** Keyframe rules (`from`, `50%`, `to`) by animation name. */
  readonly keyframes: ReadonlyMap<string, readonly CssRule[]>;
  /** Block-less at-rules such as `@import ...` or `@charset ...`. */
  readonly statements: readonly string[];
}

const GROUPING_AT_RULES = new Set(["media", "supports", "layer", "container", "scope", "document", "starting-style"]);

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Index just past the string literal whose opening quote is at `start`. */
function skipString(css: string, start: number): number {
  const quote = css.charAt(start);
  for (let i = start + 1; i < css.length; i += 1) {
    const ch = css.charAt(i);
    if (ch === "\\") i += 1;
    else if (ch === quote) return i + 1;
    else if (ch === "\n") break;
  }
  throw new Error(`unterminated string at ${start}`);
}

function stripComments(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const ch = css.charAt(i);
    if (ch === '"' || ch === "'") {
      const end = skipString(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (ch === "/" && css.charAt(i + 1) === "*") {
      const close = css.indexOf("*/", i + 2);
      if (close === -1) throw new Error(`unterminated comment at ${i}`);
      out += " ";
      i = close + 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

/** First index in [from, to) holding one of `stops`, outside strings and brackets; `to` if none. */
function scanTo(css: string, from: number, to: number, stops: string): number {
  let depth = 0;
  let i = from;
  while (i < to) {
    const ch = css.charAt(i);
    if (ch === '"' || ch === "'") {
      i = skipString(css, i);
      continue;
    }
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth -= 1;
    else if (depth === 0 && stops.includes(ch)) return i;
    i += 1;
  }
  return to;
}

/** Index of the `}` that closes the `{` at `open`. */
function closingBrace(css: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < css.length) {
    const ch = css.charAt(i);
    if (ch === '"' || ch === "'") {
      i = skipString(css, i);
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new Error(`unclosed block at ${open}`);
}

function parseDeclarations(css: string, from: number, to: number, where: string): Declaration[] {
  const declarations: Declaration[] = [];
  let i = from;
  while (i < to) {
    const end = scanTo(css, i, to, "{};");
    if (end < to && css.charAt(end) !== ";") {
      throw new Error(`nested block in ${where}: this checker reads flat rules only`);
    }
    const raw = css.slice(i, end);
    if (raw.trim() !== "") {
      const colon = scanTo(css, i, end, ":");
      if (colon >= end) throw new Error(`declaration without a colon in ${where}: ${squash(raw)}`);
      const name = css.slice(i, colon).trim();
      declarations.push({
        property: name.startsWith("--") ? name : name.toLowerCase(),
        value: squash(css.slice(colon + 1, end)),
      });
    }
    i = end + 1;
  }
  return declarations;
}

function parseSheet(source: string): Sheet {
  const css = stripComments(source);
  const rules: CssRule[] = [];
  const keyframes = new Map<string, readonly CssRule[]>();
  const statements: string[] = [];

  const parseBlock = (from: number, to: number, within: readonly string[], sink: CssRule[]): void => {
    let i = from;
    while (i < to) {
      const stop = scanTo(css, i, to, "{};");
      const prelude = squash(css.slice(i, stop));
      if (stop >= to) {
        if (prelude !== "") throw new Error(`text outside any rule: ${prelude}`);
        return;
      }
      const stopChar = css.charAt(stop);
      if (stopChar === "}") throw new Error(`unmatched } after: ${prelude}`);
      if (stopChar === ";") {
        if (prelude !== "" && !prelude.startsWith("@")) throw new Error(`declaration outside a rule: ${prelude}`);
        if (prelude !== "") statements.push(prelude);
        i = stop + 1;
        continue;
      }
      const close = closingBrace(css, stop);
      const atRule = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase();
      if (atRule !== undefined && /(?:^|-)keyframes$/.test(atRule)) {
        const frames: CssRule[] = [];
        parseBlock(stop + 1, close, [...within, prelude], frames);
        const name = squash(prelude.slice(atRule.length + 1)).replace(/^(["'])(.*)\1$/, "$2");
        keyframes.set(name, frames);
      } else if (atRule !== undefined && GROUPING_AT_RULES.has(atRule)) {
        parseBlock(stop + 1, close, [...within, prelude], sink);
      } else {
        // A style rule, or an at-rule that holds declarations (@font-face, @page).
        sink.push({ selector: prelude, within, declarations: parseDeclarations(css, stop + 1, close, prelude) });
      }
      i = close + 1;
    }
  };

  parseBlock(0, css.length, [], rules);
  return { rules, keyframes, statements };
}

/** Splits at `separator` outside strings and brackets, dropping empty parts. */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let i = 0;
  while (i <= text.length) {
    const end = scanTo(text, i, text.length, separator);
    const part = text.slice(i, end).trim();
    if (part !== "") parts.push(part);
    i = end + 1;
  }
  return parts;
}

const whereOf = (rule: CssRule): string => [...rule.within, rule.selector].join(" ");

// ---------------------------------------------------------------------------
// The LCD check.
// ---------------------------------------------------------------------------

const LCD_CLASS = /^(?:lcd(?:--|__)?[\w-]*|pulse(?:(?:--|__)[\w-]+)?)$/;

/** A class of the lcd or Session Pulse block, both drawn inside the screen. */
const isLcdClass = (name: string): boolean => name !== "lcd-bezel" && LCD_CLASS.test(name);

const classNamesIn = (selector: string): string[] =>
  [...selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(
    (match) => match[1] ?? "",
  );

const targetsLcd = (selectorList: string): boolean =>
  splitTopLevel(selectorList, ",").some((selector) => classNamesIn(selector).some(isLcdClass));

const COLOUR_PROPERTY =
  /^(?:color|background|background-color|border|border-.+|outline|outline-color|fill|stroke|caret-color|accent-color|text-decoration.*|text-emphasis.*|column-rule.*|-webkit-text-fill-color|-webkit-text-stroke.*)$/;
const EFFECT_PROPERTY =
  /^(?:-webkit-)?(?:box-shadow|text-shadow|filter|backdrop-filter|mix-blend-mode|background-blend-mode|background-image|border-image(?:-.+)?|mask(?:-.+)?)$/;
const ANIMATION_PROPERTY = /^(?:-webkit-)?animation(?:-name)?$/;

const LCD_COLOUR_VARS = new Set(["--lcd-bg", "--lcd-ink"]);
const VAR_REFERENCE = /var\(\s*(--[\w-]+)\s*(,[^)]*)?\)/gi;
const COLOUR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk)$/;
const MATH_FUNCTION = /^(?:calc|min|max|clamp)$/;

/** Words a colour property may hold that name no colour: line styles, widths, positions. */
const NON_COLOUR_WORDS = new Set([
  "none",
  "inherit",
  "solid",
  "dashed",
  "dotted",
  "double",
  "groove",
  "ridge",
  "inset",
  "outset",
  "hidden",
  "thin",
  "medium",
  "thick",
  "auto",
  "underline",
  "overline",
  "line-through",
  "wavy",
  "from-font",
  "collapse",
  "separate",
  "repeat",
  "no-repeat",
  "repeat-x",
  "repeat-y",
  "space",
  "round",
  "center",
  "top",
  "bottom",
  "left",
  "right",
  "border-box",
  "padding-box",
  "content-box",
]);

function colourProblems(property: string, value: string): string[] {
  const problems: string[] = [];
  let paints = false;
  for (const match of value.matchAll(VAR_REFERENCE)) {
    if (LCD_COLOUR_VARS.has(match[1] ?? "") && match[2] === undefined) paints = true;
    else problems.push(`${match[0]} is not var(--lcd-bg) or var(--lcd-ink)`);
  }
  const rest = value.replace(VAR_REFERENCE, " ");
  for (const match of rest.matchAll(/#[\w-]+/g)) problems.push(`hex colour ${match[0]}`);
  for (const match of rest.matchAll(/(?<![\w#.-])(-?[a-zA-Z_][\w-]*)(\()?/g)) {
    const word = (match[1] ?? "").toLowerCase();
    if (match[2] !== undefined) {
      if (COLOUR_FUNCTION.test(word)) problems.push(`colour function ${word}()`);
      else if (!MATH_FUNCTION.test(word)) problems.push(`${word}() is not a flat colour`);
    } else if (word === "currentcolor") {
      paints = true;
    } else if (word === "transparent") {
      problems.push("transparent shows what lies behind it");
    } else if (!NON_COLOUR_WORDS.has(word)) {
      problems.push(`'${word}' may be a named or system colour`);
    }
  }
  if ((property === "background" || property === "background-color") && !paints) {
    problems.push("a background must paint var(--lcd-bg) or var(--lcd-ink)");
  }
  return problems;
}

function effectProblems(property: string, value: string): string[] {
  const problems: string[] = [];
  if (EFFECT_PROPERTY.test(property)) problems.push(`${property} is not allowed on the screen`);
  if (/gradient/i.test(value)) problems.push("gradient");
  if (/\burl\s*\(/i.test(value)) problems.push("url() image");
  if (property === "opacity") {
    const match = /^(\d*\.?\d+)(%?)$/.exec(value);
    const amount = match === null ? null : Number(match[1]) / (match[2] === "%" ? 100 : 1);
    if (amount === null || amount < 1) problems.push("opacity below 1, or not a plain number");
  }
  return problems;
}

function declarationProblems({ property, value: raw }: Declaration): string[] {
  const value = raw.replace(/\s*!\s*important$/i, "");
  return [...(COLOUR_PROPERTY.test(property) ? colourProblems(property, value) : []), ...effectProblems(property, value)];
}

interface Violation {
  readonly where: string;
  readonly declaration: string;
  readonly problems: readonly string[];
}

const headOf = (violation: Violation): string => `${violation.where} { ${violation.declaration} }`;
const describeViolation = (violation: Violation): string => `${headOf(violation)}: ${violation.problems.join("; ")}`;

interface LcdCheck {
  /** Style rules whose selector targets the screen. */
  readonly rules: readonly CssRule[];
  /** Keyframes named by those rules, in the order first named. */
  readonly keyframes: readonly string[];
  readonly violations: readonly Violation[];
}

const namesKeyframes = (value: string, name: string): boolean =>
  value
    .split(/[\s,]+/)
    .map((token) => token.replace(/^["']|["']$/g, ""))
    .includes(name);

function checkLcd(sheet: Sheet): LcdCheck {
  const rules = sheet.rules.filter((rule) => targetsLcd(rule.selector));
  const violations: Violation[] = [];
  const animated = new Set<string>();
  const visit = (rule: CssRule): void => {
    for (const declaration of rule.declarations) {
      const problems = declarationProblems(declaration);
      if (problems.length > 0) {
        violations.push({ where: whereOf(rule), declaration: `${declaration.property}: ${declaration.value}`, problems });
      }
    }
  };
  for (const rule of rules) {
    visit(rule);
    for (const { property, value } of rule.declarations) {
      if (!ANIMATION_PROPERTY.test(property)) continue;
      for (const name of sheet.keyframes.keys()) if (namesKeyframes(value, name)) animated.add(name);
    }
  }
  for (const name of animated) for (const frame of sheet.keyframes.get(name) ?? []) visit(frame);
  return { rules, keyframes: [...animated], violations };
}

/** Every @import, every url() to another origin and every http(s) address outside comments. */
function externalLoads(source: string): string[] {
  const css = stripComments(source);
  const found: string[] = [];
  for (const match of css.matchAll(/@import\b[^;]*/gi)) found.push(squash(match[0]));
  for (const match of css.matchAll(/url\(\s*(["']?)([^"')]*)\1\s*\)/gi)) {
    if (/^(?:[a-z][\w+.-]*:)?\/\//i.test((match[2] ?? "").trim())) found.push(match[0]);
  }
  for (const match of css.matchAll(/\bhttps?:[^\s"')]*/gi)) found.push(match[0]);
  return found;
}

/** The last value given to any of `properties` across `rules`, in sheet order. */
function lastValue(rules: readonly CssRule[], properties: readonly string[]): string | undefined {
  let found: string | undefined;
  for (const rule of rules) for (const { property, value } of rule.declarations) if (properties.includes(property)) found = value;
  return found;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const STYLES = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8");

describe("phone polish markup", () => {
  const html = renderToStaticMarkup(
    <SoundProvider>
      <DialTab />
    </SoundProvider>,
  );
  const chassis = elementWithClass(html, "chassis");

  it("keeps the Brick phone group on the chassis", () => {
    expect(chassis.open).toContain('role="group"');
    expect(chassis.open).toContain('aria-label="Brick phone"');
  });

  it("draws an aria-hidden speaker grille as the first element of the chassis", () => {
    const first = chassis.children[0] ?? "";
    expect(classesOf(first)).toEqual(["speaker-grille"]);
    expect(first).toContain('aria-hidden="true"');
  });

  it("wraps the lcd element directly in the lcd-bezel, outside the screen", () => {
    const bezel = elementWithClass(chassis.outer, "lcd-bezel");
    expect(bezel.children.map(classesOf)).toEqual([["lcd"]]);
    const inside = classesIn(elementWithClass(bezel.outer, "lcd").outer);
    expect(inside).not.toContain("lcd-bezel");
    expect(inside).not.toContain("speaker-grille");
  });

  it("keeps the LCD live region inside the screen", () => {
    const text = elementWithClass(elementWithClass(chassis.outer, "lcd").outer, "lcd__text");
    expect(text.open).toContain('role="status"');
    expect(text.open).toContain('aria-live="polite"');
  });
});

describe("styles.css keeps the LCD flat in its two colours", () => {
  const sheet = parseSheet(STYLES);
  const check = checkLcd(sheet);

  it("finds the LCD rules, including those inside @media, and the keyframes they animate", () => {
    expect(check.rules.length).toBeGreaterThanOrEqual(10);
    expect(check.rules.some((rule) => rule.within.includes("@media (prefers-reduced-motion: reduce)"))).toBe(true);
    const selectors = check.rules.map((rule) => rule.selector);
    expect(selectors).toContain(".lcd--dead .lcd__ink");
    expect(selectors).not.toContain(".lcd-bezel");
    expect(selectors).not.toContain(".lcd-bezel::before");
    expect(check.keyframes).toContain("lcd-fade");
  });

  it("uses only var(--lcd-bg) and var(--lcd-ink) as flat colours, with no effect, in every LCD rule", () => {
    expect(check.violations.map(describeViolation)).toEqual([]);
  });

  it("defines the two LCD colours once on :root and paints the .lcd base with them", () => {
    const definitions = sheet.rules.flatMap((rule) =>
      rule.declarations
        .filter(({ property }) => LCD_COLOUR_VARS.has(property))
        .map(({ property, value }) => `${whereOf(rule)} { ${property}: ${value} }`),
    );
    expect(definitions).toEqual([":root { --lcd-bg: #9bbc0f }", ":root { --lcd-ink: #0f380f }"]);
    const base = sheet.rules.filter((rule) => rule.within.length === 0 && rule.selector === ".lcd");
    expect(lastValue(base, ["background", "background-color"])).toBe("var(--lcd-bg)");
    expect(lastValue(base, ["color"])).toBe("var(--lcd-ink)");
  });

  it("checks every class drawn inside the .lcd element", () => {
    const html = renderToStaticMarkup(
      <SoundProvider>
        <Phone
          layout={lcdLayout(undefined, UI_CONFIG.lcd)}
          lcd={{
            kind: "screen",
            text: "1. Balance\n2. Send money\n3. Airtime\n4. Exit\n".repeat(3),
            replyKind: "CON",
            typed: "1",
          }}
          bars={1}
          maxBars={UI_CONFIG.signal.maxBars}
          pulse={{ state: "beating", remainingMs: 60_000, lifetimeMs: 180_000, assumed: true }}
          pulseTransitionMs={0}
          dead
          stamp="LINE EXORCISED · 0 HAUNTINGS"
          press={null}
          autoPageMs={null}
          interactive={false}
        />
      </SoundProvider>,
    );
    const inside = classesIn(elementWithClass(html, "lcd").outer);
    for (const name of ["lcd--dead", "lcd__stamp", "lcd__bar--off", "pulse--beating", "pulse__track", "lcd__drain"]) {
      expect(inside).toContain(name);
    }
    expect(inside.filter((name) => !isLcdClass(name))).toEqual([]);
  });

  it("has no @import and no url() to another origin", () => {
    expect(externalLoads(STYLES)).toEqual([]);
  });
});

describe("the stylesheet checker reports planted violations", () => {
  const PLANTED = [
    "/* a comment holding .lcd { color: red } is not a rule */",
    ".lcd__x { color: #fff; }",
    ".lcd { box-shadow: 0 0 1px var(--lcd-ink); }",
    ".lcd--dead .lcd__ink { background: linear-gradient(var(--lcd-bg), var(--lcd-ink)); }",
    ".lcd-bezel .lcd__q { color: red; }",
    "@media (prefers-reduced-motion: reduce) {",
    "  .other,",
    "  .lcd__y { opacity: 0.5; border: 1px solid var(--chassis-edge); }",
    "}",
    ".lcd__z { color: white; outline-color: transparent; text-decoration-color: rgb(0 0 0); }",
    ".lcd__w { filter: blur(1px); mix-blend-mode: multiply; background-image: none; }",
    ".lcd__u { background: none; }",
    ".pulse__track { border: 1px solid var(--lcd-ink, #000); }",
    ".lcd__v { animation: bad-fade 1s steps(4, end) forwards; }",
    "@keyframes bad-fade { from { opacity: 1; } to { opacity: 0; } }",
    "@keyframes unused { to { color: #fff; } }",
    ".lcd-bezel::before { background: repeating-linear-gradient(#000 0 1px, transparent 1px 3px); }",
    ".key { box-shadow: 0 0 1px #000; }",
    '.lcd__ok { content: "{;}"; color: var(--lcd-ink); background: var(--lcd-bg); border: 3px double var(--lcd-ink);' +
      " border-color: currentcolor; border-radius: 0.5rem; outline: none; opacity: 1; transform: rotate(-4deg); }",
  ].join("\n");

  const check = checkLcd(parseSheet(PLANTED));

  it("reports each planted declaration with its selector, and nothing else", () => {
    const reduced = "@media (prefers-reduced-motion: reduce) .other, .lcd__y";
    expect(check.violations.map(headOf)).toEqual([
      ".lcd__x { color: #fff }",
      ".lcd { box-shadow: 0 0 1px var(--lcd-ink) }",
      ".lcd--dead .lcd__ink { background: linear-gradient(var(--lcd-bg), var(--lcd-ink)) }",
      ".lcd-bezel .lcd__q { color: red }",
      `${reduced} { opacity: 0.5 }`,
      `${reduced} { border: 1px solid var(--chassis-edge) }`,
      ".lcd__z { color: white }",
      ".lcd__z { outline-color: transparent }",
      ".lcd__z { text-decoration-color: rgb(0 0 0) }",
      ".lcd__w { filter: blur(1px) }",
      ".lcd__w { mix-blend-mode: multiply }",
      ".lcd__w { background-image: none }",
      ".lcd__u { background: none }",
      ".pulse__track { border: 1px solid var(--lcd-ink, #000) }",
      "@keyframes bad-fade to { opacity: 0 }",
    ]);
    expect(check.keyframes).toEqual(["bad-fade"]);
    const selectors = check.rules.map((rule) => rule.selector);
    expect(selectors).not.toContain(".lcd-bezel::before");
    expect(selectors).not.toContain(".key");
    expect(selectors).toContain(".lcd__ok");
  });

  it("names the problem in each report", () => {
    const described = check.violations.map(describeViolation);
    expect(described[0]).toContain("hex colour #fff");
    expect(described[1]).toContain("box-shadow is not allowed");
    expect(described[2]).toContain("gradient");
    expect(described[3]).toContain("'red' may be a named or system colour");
    expect(described[4]).toContain("opacity below 1");
    expect(described[5]).toContain("var(--chassis-edge) is not var(--lcd-bg) or var(--lcd-ink)");
    expect(described[7]).toContain("transparent");
    expect(described[12]).toContain("a background must paint");
  });

  it("finds @import and remote url() but not a local url()", () => {
    const found = externalLoads(
      [
        "/* @import url(https://example.com/in-a-comment.css); */",
        '@import "https://example.com/theme.css";',
        ".a { background: url(//example.com/a.png); }",
        '.b { background: url("./local.png"); }',
      ].join("\n"),
    );
    expect(found).toContain('@import "https://example.com/theme.css"');
    expect(found).toContain("url(//example.com/a.png)");
    expect(found.join(" ")).not.toContain("in-a-comment");
    expect(found.join(" ")).not.toContain("local.png");
  });
});
