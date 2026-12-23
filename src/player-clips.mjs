// Separate from the render mesh grid: player clips never stop bullets or sight rays.
const cell = n => Math.floor(n / 8);
const key = (x, z) => x * 4096 + z;

export async function loadPlayerClips(file, code, hash) {
  if (!(file instanceof Blob) || file.size > 4 * 1024 ** 2 || !/^[a-f0-9]{64}$/.test(hash)) return;
  const bytes = await file.arrayBuffer();
  const { scene, codename, walls, version } = JSON.parse(new TextDecoder().decode(bytes));
  if (version !== 1 || scene !== hash || codename !== code ||
      !Array.isArray(walls) || !walls.length || walls.length > 60000) return;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const grid = new Map();
  const all = [];
  let entries = 0;
  for (const bounds of walls) {
    if (!Array.isArray(bounds) || bounds.length !== 6 ||
        !bounds.every(n => Number.isFinite(n) && Math.abs(n) < 10000)) return;
    const [x,y,z,X,Y,Z] = bounds;
    if (X < x || Z < z || Y <= y || (X === x && Z === z)) return;
    const solid = { x:(x+X)/2, y:(y+Y)/2, z:(z+Z)/2,
      w:Math.max(.002,X-x), h:Y-y, d:Math.max(.002,Z-z), playerClip:true };
    all.push(solid);
    // Pad buckets for the movement hull so ordinary queries need one lookup.
    for (let i=cell(x-2); i<=cell(X+2); i++) for (let j=cell(z-2); j<=cell(Z+2); j++) {
      if (++entries > 180000) return;
      const id = key(i,j);
      if (!grid.has(id)) grid.set(id, []);
      grid.get(id).push(solid);
    }
  }
  return {
    cacheKey: Array.from(new Uint8Array(digest)).join('.'),
    wrap: query => (x,z,r,low=-Infinity,high=Infinity) => {
      const base = query(x,z,r,low,high);
      let result = base;
      const candidates = r <= 2 ? grid.get(key(cell(x),cell(z))) : all;
      if (candidates) for (const s of candidates) {
        if (Math.abs(x-s.x) <= r+s.w/2 && Math.abs(z-s.z) <= r+s.d/2 &&
            s.y+s.h/2 >= low && s.y-s.h/2 <= high) {
          if (result === base) result = [...base];
          result.push(s);
        }
      }
      return result;
    },
  };
}
