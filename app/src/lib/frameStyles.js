// An app's own Tailwind classes, compiled by the host when it draws the app.
//
// The kit's stylesheet carries every class Duct's components use
// (scripts/build-frame-kit.mjs). An app's own parts are written the way
// models write shadcn, in Tailwind classes, so the host compiles those too:
// the class-like words in the app's source, against the same theme
// (Tailwind's, shadcn's variants, Duct's frame theme), with Tailwind's own
// compiler. Once per app drawn, about 13 ms for an 800-word source; the
// frame gets a stylesheet and runs no compiler, and Tailwind keeps only the
// words that are classes.
//
// Plain module: the compiler (`compile` from tailwindcss) and the theme
// (the kit's tailwind JSON, `{ input, sheets }`) are handed in, so
// `npm test` and scripts/check-frame.mjs run it under Node.

// What ends a class in source text: a space, or the punctuation code puts
// around a string. Splitting on these alone finds every class that has no
// square bracket in it.
const SPLIT = /[\s"'`{}<>;,()]+/;
const BREAKS = new Set("\"'`{}<>;,()");
const QUOTES = new Set("\"'`");
const MAX_CLASS = 120;

/**
 * The words that hold a square bracket, read whole.
 *
 * Inside `[...]` a class may hold the very characters code is split on:
 * `grid-cols-[minmax(0,1fr)_17rem]`, `w-[calc(100%-2rem)]`,
 * `[grid-template-columns:repeat(3,minmax(0,1fr))]`. Split there and the
 * pieces are not classes, so the rule is silently missing and the layout it
 * was written for never happens (#986). So a bracket is read to its partner,
 * and only a space ends it early: Tailwind writes a space as `_`.
 *
 * `quotesBreak` decides what a quote inside a bracket is. Part of the class
 * in `content-['*']`, the end of a string in `["flex","w-[calc(1rem+2px)]"]`.
 * Nothing in the text says which, so the caller reads it both ways.
 */
function bracketed(source, quotesBreak) {
  const found = [];
  let start = -1;
  let depth = 0;
  let bracket = false;
  // A word ends here. It is kept when it held a bracket and every bracket closed.
  const end = (at) => {
    if (start >= 0 && bracket && depth === 0) found.push(source.slice(start, at));
    start = -1;
    depth = 0;
    bracket = false;
  };
  for (let i = 0; i <= source.length; i += 1) {
    const c = source[i];
    if (c === undefined || c <= " ") end(i);
    else if (quotesBreak && QUOTES.has(c)) end(i);
    else if (depth === 0 && BREAKS.has(c)) end(i);
    else {
      if (start < 0) start = i;
      if (c === "[") {
        depth += 1;
        bracket = true;
      } else if (c === "]" && depth > 0) depth -= 1;
    }
  }
  return found;
}

/**
 * Class candidates in source text. More than the classes: Tailwind keeps only
 * the words that are classes, so a word too many costs nothing and a class
 * cut in two costs the layout.
 */
export function candidatesOf(text) {
  const source = String(text ?? "");
  const words = [...source.split(SPLIT), ...bracketed(source, true), ...bracketed(source, false)];
  return [...new Set(words)].filter((t) => t && t.length < MAX_CLASS);
}

const compilers = new WeakMap();

/** The CSS for the Tailwind classes `sources` use. */
export async function appStyles(sources, { compile, tailwind }) {
  let compiler = compilers.get(tailwind);
  if (!compiler) {
    compiler = compile(tailwind.input, { base: "/", loadStylesheet: async (id) => ({ content: tailwind.sheets[id] ?? "", base: "/", path: id }) });
    compilers.set(tailwind, compiler);
  }
  const words = new Set(sources.flatMap(candidatesOf));
  return (await compiler).build([...words]);
}
