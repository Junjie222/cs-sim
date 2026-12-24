// Unpacks LZMA data. About half of the pieces of Counter-Strike 2 are packed this way (steam-source.cjs), and the package lzma that steam-user brings
// needs half a second for each. Written after Igor Pavlov's description of the format in the LZMA SDK (public domain).

const TOP = 2 ** 24;
/** What the kind of the last step was decides which chances count for the next: literals are below 7. */
const afterLiteral = state => state < 4 ? 0 : state < 10 ? state - 3 : state - 6;

/** `settings` are the five bytes in front of LZMA data, `size` is the length of the result. */
function unpackLzma(settings, data, size) {
  let left = settings[0];
  if (settings.length < 5 || left >= 225 || data.length < 5 || data[0] !== 0) throw new Error('This is not LZMA data.');
  const literalContext = left % 9;
  left = (left - literalContext) / 9;
  const literalPosition = left % 5, positionBits = (left - literalPosition) / 5;
  const literalMask = (1 << literalPosition) - 1, positionMask = (1 << positionBits) - 1;

  // The chance that the next bit is 0, of 2048, for every place in the format that learns.
  const chances = count => new Uint16Array(count).fill(1024);
  const isMatch = chances(192), isRepeat = chances(12), isRepeat0 = chances(12), isRepeat1 = chances(12), isRepeat2 = chances(12), isLong0 = chances(192);
  const literals = chances(0x300 << (literalContext + literalPosition)), slots = chances(256), special = chances(128), align = chances(16);
  // For lengths: choice, second choice, then 16 x 8 low, 16 x 8 middle and 256 high ones.
  const matchLengths = chances(514), repeatLengths = chances(514);

  const out = Buffer.allocUnsafe(size);
  let range = 0xffffffff, code = data.readUInt32BE(1), from = 5, at = 0;

  function bit(table, index) {
    const chance = table[index], bound = (range >>> 11) * chance;
    let result;
    if (code < bound) { range = bound; table[index] = chance + ((2048 - chance) >> 5); result = 0; }
    else { range -= bound; code -= bound; table[index] = chance - (chance >> 5); result = 1; }
    if (range < TOP) { range = (range << 8) >>> 0; code = ((code << 8) | data[from++]) >>> 0; }
    return result;
  }
  /** A number of some bits, the highest first. */
  function tree(table, offset, bits) {
    let node = 1;
    for (let count = bits; count > 0; count--) node = (node << 1) | bit(table, offset + node);
    return node - (1 << bits);
  }
  /** The same with the lowest bit first. */
  function reverseTree(table, offset, bits) {
    let node = 1, value = 0;
    for (let count = 0; count < bits; count++) { const next = bit(table, offset + node); node = (node << 1) | next; value |= next << count; }
    return value;
  }
  function direct(bits) {
    let value = 0;
    for (let count = bits; count > 0; count--) {
      range >>>= 1;
      if (code >= range) { code -= range; value = value * 2 + 1; } else value *= 2;
      if (range < TOP) { range = (range << 8) >>> 0; code = ((code << 8) | data[from++]) >>> 0; }
    }
    return value;
  }
  const lengthOf = (table, position) => !bit(table, 0) ? 2 + tree(table, 2 + position * 8, 3) : !bit(table, 1) ? 10 + tree(table, 130 + position * 8, 3) : 18 + tree(table, 258, 8);

  let state = 0, distance0 = 0, distance1 = 0, distance2 = 0, distance3 = 0;
  while (at < size) {
    if (from > data.length + 5) throw new Error('The LZMA data is cut off.');
    const position = at & positionMask, both = (state << 4) + position;
    if (!bit(isMatch, both)) {
      const table = 0x300 * (((at & literalMask) << literalContext) + ((at ? out[at - 1] : 0) >> (8 - literalContext)));
      let symbol = 1;
      if (state >= 7) {
        // After a match the byte that would have come next is a hint, as long as it is right.
        let hint = out[at - distance0 - 1];
        while (symbol < 0x100) {
          const guess = (hint >> 7) & 1, next = bit(literals, table + ((1 + guess) << 8) + symbol);
          hint <<= 1;
          symbol = (symbol << 1) | next;
          if (next !== guess) break;
        }
      }
      while (symbol < 0x100) symbol = (symbol << 1) | bit(literals, table + symbol);
      out[at++] = symbol;
      state = afterLiteral(state);
      continue;
    }
    let length;
    if (!bit(isRepeat, state)) {
      distance3 = distance2; distance2 = distance1; distance1 = distance0;
      length = lengthOf(matchLengths, position);
      const slot = tree(slots, Math.min(length - 2, 3) * 64, 6);
      if (slot < 4) distance0 = slot;
      else {
        const bits = (slot >> 1) - 1, start = (2 | (slot & 1)) * 2 ** bits;
        distance0 = slot < 14 ? start + reverseTree(special, start - slot, bits) : start + direct(bits - 4) * 16 + reverseTree(align, 0, 4);
      }
      // The sign for the end, which data with a known length does not need.
      if (distance0 === 0xffffffff) break;
      state = state < 7 ? 7 : 10;
    } else {
      if (!bit(isRepeat0, state)) {
        if (!bit(isLong0, both)) {
          if (distance0 >= at) throw new Error('The LZMA data is damaged.');
          out[at] = out[at - distance0 - 1];
          at++;
          state = state < 7 ? 9 : 11;
          continue;
        }
      } else {
        let distance;
        if (!bit(isRepeat1, state)) distance = distance1;
        else {
          if (!bit(isRepeat2, state)) distance = distance2;
          else { distance = distance3; distance3 = distance2; }
          distance2 = distance1;
        }
        distance1 = distance0;
        distance0 = distance;
      }
      length = lengthOf(repeatLengths, position);
      state = state < 7 ? 8 : 11;
    }
    if (distance0 >= at || at + length > size) throw new Error('The LZMA data is damaged.');
    // Byte by byte, because a match may reach into what it writes itself.
    for (const end = at + length; at < end; at++) out[at] = out[at - distance0 - 1];
  }
  if (at !== size) throw new Error('The LZMA data is cut off.');
  return out;
}

module.exports = { unpackLzma };
