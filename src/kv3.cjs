// Reads Valve's binary KeyValues3, versions 3 to 5: the data of a compiled sound table, clip, material or list of entities. Only setup-needs.cjs uses
// it, to see which further files such a file names in its text. The layout follows ValveResourceFormat (MIT).
const zlib = require('node:zlib');

const LAST = 0xffeedd00;

/** { kind: Buffer } of the blocks of a compiled resource; {} for anything else. */
function resourceBlocks(data) {
  const blocks = {};
  if (data.length < 16) return blocks;
  const first = 8 + data.readUInt32LE(8), count = data.readUInt32LE(12);
  if (count > 64 || first + count * 12 > data.length) return blocks;
  for (let row = first; row < first + count * 12; row += 12) {
    const start = row + 4 + data.readUInt32LE(row + 4), size = data.readUInt32LE(row + 8);
    if (start + size <= data.length) blocks[data.toString('latin1', row, row + 4)] = data.subarray(start, start + size);
  }
  return blocks;
}

/** One block of LZ4. */
function unlz4(data, size) {
  const out = Buffer.alloc(size);
  let from = 0, to = 0;
  const length = base => { let sum = base; if (base === 15) for (let more = 255; more === 255; sum += more) more = data[from++]; return sum; };
  while (from < data.length) {
    const token = data[from++], plain = length(token >> 4);
    data.copy(out, to, from, from + plain);
    from += plain; to += plain;
    if (from >= data.length) break;
    const back = data.readUInt16LE(from);
    from += 2;
    const end = to + length(token & 15) + 4;
    if (!back || back > to || end > size) throw new Error('LZ4 data is damaged.');
    // The copy may run into what it has just written, so it goes byte by byte.
    for (; to < end; to++) out[to] = out[to - back];
  }
  if (to !== size) throw new Error('LZ4 data is damaged.');
  return out;
}

/** The four kinds of values lie apart, by their width: each is read on its own. */
function lanes(data, start, counts, always) {
  const lane = {};
  let at = start;
  [1, 2, 4, 8].forEach((width, index) => {
    if (counts[index] || always) at = Math.ceil(at / width) * width;
    lane[width] = at;
    at += counts[index] * width;
  });
  return { data, lane, end: at };
}

/** The value in a DATA block, as plain objects, arrays, strings and numbers. Binary data inside it comes out as null. Throws for other versions. */
function readKv3(data) {
  const version = data[0];
  if (data.toString('latin1', 1, 4) !== '3VK' || version < 3 || version > 5) throw new Error('This is no KeyValues3 of version 3 to 5.');
  const word = at => data.readUInt32LE(at);
  const method = word(20), counts = [word(28), version > 3 ? word(64) : 0, word(32), word(36)], textSize = word(40), blobs = word(56);
  const unpack = (start, packed, size) => {
    if (method === 0) return data.subarray(start, start + size);
    if (method === 1) return unlz4(data.subarray(start, start + packed), size);
    if (method === 2) return zlib.zstdDecompressSync(data.subarray(start, start + packed));
    throw new Error(`KeyValues3 is packed in an unknown way (${method}).`);
  };
  let main, extra, types, members, strings = [];
  const readStrings = (source, at) => {
    for (let left = source.data.readUInt32LE(source.lane[4]); left; left--) {
      const end = source.data.indexOf(0, at);
      if (end < 0) throw new Error('KeyValues3 is damaged.');
      strings.push(source.data.toString('utf8', at, end));
      at = end + 1;
    }
    source.lane[4] += 4;
    return at;
  };
  if (version === 5) {
    const [size, packed, size2, packed2] = [word(72), word(76), word(80), word(84)];
    const first = unpack(120, packed, size), second = unpack(120 + (method ? packed : size), packed2, size2);
    extra = lanes(first, 0, counts);
    extra.lane[1] = readStrings(extra, 0);
    members = { data: second, at: 0 };
    main = lanes(second, word(108) * 4, [word(88), word(92), word(96), word(100)]);
    types = { data: second, at: main.end, end: main.end + textSize };
  } else {
    const all = unpack(version === 4 ? 72 : 64, word(52), word(48));
    main = extra = lanes(all, 0, counts, true);
    types = { data: all, end: main.end + textSize };
    types.at = readStrings(main, main.end);
  }
  if (types.data.readUInt32LE(types.end + (blobs ? blobs * 4 : 0)) !== LAST) throw new Error('KeyValues3 is damaged.');

  let from = main;
  const take = width => { const at = from.lane[width]; from.lane[width] += width; return at; };
  const integer = () => from.data.readInt32LE(take(4));
  const string = () => { const index = integer(); return index < 0 ? '' : strings[index]; };
  const type = () => {
    const kind = types.data[types.at++];
    if (kind & 0x80) types.at++; // says what the text is: a resource, a sound event ...
    return kind & 0x3f;
  };
  const list = count => { const kind = type(); return Array.from({ length: count }, () => value(kind)); };
  function value(kind) {
    switch (kind) {
      case 1: return null;
      case 2: return from.data[take(1)] === 1;
      case 3: case 4: { const at = take(8); return Number(kind === 3 ? from.data.readBigInt64LE(at) : from.data.readBigUInt64LE(at)); }
      case 5: return from.data.readDoubleLE(take(8));
      case 6: return string();
      case 7: if (!blobs) from.lane[1] += integer(); return null;
      case 8: return Array.from({ length: integer() }, () => value(type()));
      case 9: {
        const object = {};
        const count = members ? members.data.readUInt32LE((members.at += 4) - 4) : integer();
        for (let index = 0; index < count; index++) { const name = integer(); object[name < 0 ? index : strings[name]] = value(type()); }
        return object;
      }
      case 10: return list(integer());
      case 11: return integer();
      case 12: return integer() >>> 0;
      case 13: return true;
      case 14: return false;
      case 15: case 17: case 26: return 0;
      case 16: case 18: case 27: return 1;
      case 19: return from.data.readFloatLE(take(4));
      case 20: return from.data.readInt16LE(take(2));
      case 21: return from.data.readUInt16LE(take(2));
      case 22: return from.data.readInt8(take(1));
      case 23: return from.data[take(1)];
      case 24: return list(from.data[take(1)]);
      case 25: { const count = from.data[take(1)]; from = extra; const found = list(count); from = main; return found; }
      default: throw new Error(`KeyValues3 has a value of an unknown kind (${kind}).`);
    }
  }
  const root = value(type());
  if (types.at !== types.end) throw new Error('KeyValues3 is damaged.');
  return root;
}

/** Calls visit(text) for every text in a value. */
function eachText(value, visit) {
  if (typeof value === 'string') visit(value);
  else if (value && typeof value === 'object') for (const part of Object.values(value)) eachText(part, visit);
}

module.exports = { eachText, readKv3, resourceBlocks };
