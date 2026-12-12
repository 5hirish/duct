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

/** Class candidates in source text: every token between quotes, braces and spaces. */
export function candidatesOf(text) {
  return String(text ?? "").split(/[\s"'`{}<>;,()]+/).filter((t) => t && t.length < 120);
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
