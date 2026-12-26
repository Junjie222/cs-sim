// The action search's matching: letters in order, not only whole words, so "spk" finds "Speed key" and "frz" finds "Freeze here".
// The start of the title counts most, then the starts of words, then letters in a row; gaps cost a little.

const isLetter = char => /[\p{L}\p{N}]/u.test(char);

/** How well `word` fits `text` (both lower case), from its best starting letter; null when its letters are not all there in order. */
export function fuzzyScore(word, text) {
  if (!word) return 0;
  let best = null;
  for (let start = text.indexOf(word[0]); start >= 0; start = text.indexOf(word[0], start + 1)) {
    let score = 0;
    let last = -1;
    let at = start;
    for (let i = 0; i < word.length; i++) {
      at = i ? text.indexOf(word[i], last + 1) : start;
      if (at < 0) break;
      score += at === 0 ? 10 : !isLetter(text[at - 1]) ? 7 : last >= 0 && at === last + 1 ? 6 : 1;
      if (last >= 0 && at > last + 1) score -= Math.min(3, at - last - 1);
      last = at;
    }
    if (at < 0) break; // a later start has even fewer letters left
    if (best === null || score > best) best = score;
  }
  return best;
}

/**
 * The rows that fit `query`, best first. `read(row)` gives { label, extra }: `extra` (the group, other words for it) finds a row too,
 * but counts for less than its name. An empty query keeps every row in its own order.
 */
export function fuzzySearch(query, rows, read) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  const found = [];
  for (const [index, row] of rows.entries()) {
    const { label, extra = '' } = read(row);
    const name = label.toLowerCase();
    const other = extra.toLowerCase();
    let score = 0;
    for (const word of words) {
      const own = fuzzyScore(word, name);
      // In the extra words only a real part of a word counts, or everything would match something.
      const beside = own === null || own < word.length * 3 ? (other.includes(word) ? word.length * 3 : null) : null;
      const best = own === null ? beside : Math.max(own, beside ?? own);
      if (best === null) { score = null; break; }
      score += best;
    }
    // Several words in a row, as they stand there, are what somebody read or remembers: before rows that only have the letters.
    if (score !== null && words.length > 1 && [name, other].some(text => text.includes(words.join(' ')))) score += 10 * words.length;
    if (score !== null) found.push({ row, score, index });
  }
  return found.sort((a, b) => b.score - a.score || a.index - b.index).map(entry => entry.row);
}
