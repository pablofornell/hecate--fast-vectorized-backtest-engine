/**
 * Fuzzy matching for the command palette and the search. Port of `src/fuzzy.rs`.
 *
 * The match is a case-insensitive subsequence match. The score rewards runs of adjacent
 * characters, matches at the start of a word and matches at the start of the text.
 * Positions are indexes of Unicode code points (Rust `char`), not UTF-16 units.
 */

/** Result of a successful fuzzy match. */
export interface FuzzyMatch {
  /** Higher is better. */
  score: number;
  /** Char positions in the text that matched the query. */
  positions: number[];
}

const ALNUM = /[\p{L}\p{N}]/u;

const isWordStart = (prev: string | undefined) => prev === undefined || !ALNUM.test(prev);

/** First char of the lower-case form of `ch` (Rust `ch.to_lowercase().next()`). */
const lowerFirst = (ch: string) => [...ch.toLowerCase()][0];

/** Matches `query` against `text`. An empty query matches everything with score 0. Returns `undefined` when `query` is not a subsequence of `text`. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | undefined {
  const q = [...query.toLowerCase()];
  if (q.length === 0) return { score: 0, positions: [] };
  const chars = [...text];
  const positions: number[] = [];
  let score = 0;
  let next = 0;
  let last: number | undefined;
  for (const qc of q) {
    let found = -1;
    for (let index = next; index < chars.length; index++) {
      if (lowerFirst(chars[index]) === qc) {
        found = index;
        break;
      }
    }
    if (found < 0) return undefined;
    score += 1;
    if (last !== undefined && last + 1 === found) score += 8;
    if (isWordStart(found > 0 ? chars[found - 1] : undefined)) score += 6;
    if (found === 0) score += 4;
    // Small penalty for a gap between matches.
    if (last !== undefined) score -= Math.min(found - last - 1, 5);
    positions.push(found);
    last = found;
    next = found + 1;
  }
  // Prefer short texts when the match quality is equal (Rust integer division truncates).
  score -= Math.trunc(Math.min(chars.length - q.length, 20) / 4);
  return { score, positions };
}

/** Filters and sorts items by fuzzy score, best first. Keeps the order of equal scores. */
export function rank<T>(query: string, items: readonly T[], text: (item: T) => string): [T, FuzzyMatch][] {
  const hits: [number, T, FuzzyMatch][] = [];
  items.forEach((item, index) => {
    const m = fuzzyMatch(query, text(item));
    if (m) hits.push([index, item, m]);
  });
  hits.sort((a, b) => b[2].score - a[2].score || a[0] - b[0]);
  return hits.map(([, item, m]) => [item, m]);
}
