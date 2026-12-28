// Which letters a font can write, read from the font itself.
//
// Captions are drawn in the one font the helper carries, and a letter it has no shape for is drawn as an
// empty box. So before anything is drawn, the words are held against the font's own list (its `cmap`
// table, which maps a character to a shape), and the page is told the same list in `probe`. A typed list
// of languages would be a claim about the font; this is the font.
//
// Pure: a font arrives as its bytes. Only the table format that covers every character is read (12, which
// the font the helper carries has); a font without one writes nothing here, which a caller treats as
// "draw no captions", and `test/captions.test.js` would say so the day the font is swapped.

const tag = (bytes, at) => bytes.toString("latin1", at, at + 4);

/** Where a table of the font starts, or -1. */
function tableAt(font, name) {
  const count = font.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    if (tag(font, at) === name) return font.readUInt32BE(at + 8);
  }
  return -1;
}

// Groups of consecutive characters, each with the shape its first one has.
function groups(font, at) {
  const codes = [];
  const count = font.readUInt32BE(at + 12);
  for (let i = 0; i < count; i++) {
    const g = at + 16 + i * 12;
    const first = font.readUInt32BE(g);
    const last = font.readUInt32BE(g + 4);
    const shape = font.readUInt32BE(g + 8);
    // Shape 0 is the empty box itself: a character mapped to it is one the font does not have.
    for (let code = first; code <= last; code++) if (shape + (code - first) !== 0) codes.push(code);
  }
  return codes;
}

/**
 * The characters a font (a TrueType or OpenType file's bytes) has a shape for, as sorted ranges of code
 * points `[[first, last], …]`. Empty when the font has no table this reads.
 */
export function lettersOf(font) {
  const cmap = tableAt(font, "cmap");
  if (cmap === -1) return [];
  let codes = null;
  const tables = font.readUInt16BE(cmap + 2);
  for (let i = 0; i < tables && !codes; i++) {
    const at = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (font.readUInt16BE(at) === 12) codes = groups(font, at).sort((a, b) => a - b);
  }
  if (!codes) return [];
  const ranges = [];
  for (const code of codes) {
    const open = ranges.at(-1);
    if (open && code <= open[1] + 1) open[1] = Math.max(open[1], code);
    else ranges.push([code, code]);
  }
  return ranges;
}

/** Whether a character (a code point) is in `ranges`, as `lettersOf` lists them. */
export function writes(ranges, code) {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (code < ranges[mid][0]) high = mid - 1;
    else if (code > ranges[mid][1]) low = mid + 1;
    else return true;
  }
  return false;
}
