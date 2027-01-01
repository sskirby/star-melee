// Where in a JSON document a text position is, as a path of keys and array
// indices (the config editor uses it to explain the field under the cursor).
// Tolerant of half-typed JSON: it only looks at brackets, strings and commas.

/** An array or object that the text is in: its key or index there. */
type Frame = { arr: boolean; key: string | null; index: number };

/** Read the string starting at the quote at `from`; returns its value and the index after it. */
function readString(text: string, from: number): [string, number] {
  let j = from + 1;
  // A string can't hold a line break: at one, the closing quote is missing.
  while (j < text.length && text[j] !== '"' && text[j] !== '\n') j += text[j] === '\\' && text[j + 1] !== '\n' ? 2 : 1;
  const raw = text.slice(from + 1, j),
    end = text[j] === '\n' ? j : j + 1;
  if (!raw.includes('\\')) return [raw, end];
  try {
    return [JSON.parse(`"${raw}"`), end];
  } catch {
    return [raw, end];
  } // half-typed escape: as it stands
}

/** Is the next non-space character from `start` on a colon (so the string just read was a key)? */
function colonAfter(text: string, start: number): boolean {
  let j = start;
  while (/\s/.test(text[j] ?? '')) j++;
  return text[j] === ':';
}

/** The keys and indexes of these, as far as they are typed. */
function pathOf(stack: readonly Frame[]): (string | number)[] {
  const path: (string | number)[] = [];
  for (const f of stack) {
    if (f.arr) path.push(f.index);
    else if (f.key !== null) path.push(f.key);
    else break;
  }
  return path;
}

/** The path to the value (or key) at `offset`, e.g. ['primary', 'homing', 'turnRate'] or ['effects', 0, 'kind']. */
export function jsonPathAt(text: string, offset: number): (string | number)[] {
  const stack: Frame[] = [];
  let i = 0;
  while (i < text.length && i < offset) {
    const c = text[i];
    const top = stack[stack.length - 1];
    if (c === '"') {
      const [str, end] = readString(text, i);
      if (top && !top.arr && colonAfter(text, end)) top.key = str;
      if (end > offset) break; // the cursor is inside this string
      i = end;
      continue;
    }
    if (c === '{' || c === '[') stack.push({ arr: c === '[', key: null, index: 0 });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && top) {
      if (top.arr) top.index++;
      else top.key = null;
    }
    i++;
  }
  return pathOf(stack);
}
