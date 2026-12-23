// Owns the textures of the shared native models (weapons, agents, hands, gloves).
//
// Every CS first-person rig carries its own copy of the same arm and glove images, and many rifles, knives and pistols
// carry another weapon's default sheets: on Mirage 62 weapons decode to 3.4 GB of images, of which 1.6 GB are different.
// Models that hold an identical image therefore share one texture, so it is decoded once in memory and uploaded once,
// and it goes with the last model sampling it. Once the renderer has uploaded an image its decoded copy is closed: the
// GPU copy is the only one drawing reads.
const pooled = new WeakSet();

/** True for a texture a pool owns; whoever disposes a model must leave it to the pool. */
export const isPooledTexture = texture => pooled.has(texture);

// Two textures can only share a GPU copy when they sample it the same way (three keys its uploads by these).
function samplingKey(texture) {
  return [texture.name, texture.channel, texture.mapping, texture.wrapS, texture.wrapT, texture.magFilter, texture.minFilter,
    texture.anisotropy, texture.internalFormat, texture.format, texture.type, texture.generateMipmaps,
    texture.premultiplyAlpha, texture.flipY, texture.unpackAlignment, texture.colorSpace,
    texture.offset.x, texture.offset.y, texture.repeat.x, texture.repeat.y, texture.rotation, texture.center.x, texture.center.y].join('|');
}

// What the image shows: the hash of its encoded bytes, the size it was decoded to and any repacking of its channels.
function imageKey(textures, image) {
  let content = null, variant = '';
  for (const { userData } of textures) {
    content ??= userData?.contentKey ?? null;
    variant ||= userData?.variant ?? '';
  }
  return content && `${content}|${image.width}x${image.height}|${variant}`;
}

const isDecoded = image => typeof image?.close === 'function' && image.width > 0 && image.height > 0;
/** What an image takes on the GPU as RGBA with its mip levels. */
export const gpuBytes = image => Math.round((image?.width ?? 0) * (image?.height ?? 0) * 4 * 4 / 3);

export function createTexturePool() {
  const images = new Set();
  const byKey = new Map();
  let shared = 0;

  /**
   * Takes over the decoded textures under `roots`. `decoded` lists every image the loader produced; those no material
   * samples are closed at once. Returns { bytes, release }: call release once the model is gone.
   */
  function adopt(roots, decoded = []) {
    const slots = new Map();
    for (const root of roots) root?.traverse(node => {
      for (const material of node.material ? [node.material].flat() : []) {
        if (!material) continue;
        for (const [key, value] of Object.entries(material)) {
          // Reflection maps are shared fallbacks the armory owns.
          if (key === 'envMap' || !value?.isTexture || pooled.has(value) || !isDecoded(value.source?.data)) continue;
          let uses = slots.get(value);
          if (!uses) slots.set(value, uses = []);
          if (!uses.some(use => use.material === material && use.key === key)) uses.push({ material, key });
        }
      }
    });
    const bySource = new Map();
    for (const texture of slots.keys()) {
      if (!bySource.has(texture.source)) bySource.set(texture.source, []);
      bySource.get(texture.source).push(texture);
    }
    const held = new Set();
    const hold = record => { if (!held.has(record)) { held.add(record); record.references++; } };
    const kept = new Set();
    for (const [source, textures] of bySource) {
      const image = source.data;
      const key = imageKey(textures, image);
      const twin = key ? byKey.get(key) : null;
      // A twin whose decoded copy is already closed can only stand in for textures that sample it the same way.
      if (twin && (twin.image || textures.every(texture => twin.textures.has(samplingKey(texture))))) {
        for (const texture of textures) {
          const same = twin.textures.get(samplingKey(texture));
          if (same) {
            for (const { material, key: slot } of slots.get(texture)) material[slot] = same;
            texture.dispose();
          } else {
            texture.source = twin.source;
            twin.textures.set(samplingKey(texture), texture);
            pooled.add(texture);
          }
        }
        if (image !== twin.image) image.close();
        else kept.add(image);
        shared++;
        hold(twin);
        continue;
      }
      const record = { key: twin ? null : key, source, image, bytes: gpuBytes(image), references: 0,
        textures: new Map(textures.map(texture => [samplingKey(texture), texture])) };
      for (const texture of textures) {
        // Textures of one model that show and sample an image alike become one.
        const single = record.textures.get(samplingKey(texture));
        if (single === texture) pooled.add(texture);
        else for (const { material, key: slot } of slots.get(texture)) material[slot] = single;
      }
      if (record.key) byKey.set(record.key, record);
      images.add(record);
      kept.add(image);
      hold(record);
    }
    for (const image of decoded) if (!kept.has(image)) image.close?.();
    let bytes = 0;
    for (const record of held) bytes += record.bytes;
    return {
      bytes,
      release() {
        for (const record of held) {
          if (--record.references > 0) continue;
          for (const texture of record.textures.values()) texture.dispose();
          record.image?.close();
          record.image = null;
          images.delete(record);
          if (record.key && byKey.get(record.key) === record) byKey.delete(record.key);
        }
        held.clear();
      },
    };
  }

  /**
   * Closes the decoded copy of every image the renderer has uploaded. Closing can wait on the driver, so with
   * `nextFrame` the work is spread over frames, `budgetMs` at a time.
   */
  async function closeUploaded(isUploaded, { budgetMs = 2, nextFrame } = {}) {
    let closed = 0;
    let start = performance.now();
    for (const record of [...images]) {
      if (!record.image || !images.has(record) || ![...record.textures.values()].every(isUploaded)) continue;
      record.image.close();
      record.image = null;
      closed++;
      if (nextFrame && performance.now() - start >= budgetMs) {
        await nextFrame();
        start = performance.now();
      }
    }
    return closed;
  }

  return {
    adopt,
    closeUploaded,
    /** GPU bytes of every image, each counted once however many models sample it. */
    get bytes() {
      let total = 0;
      for (const record of images) total += record.bytes;
      return total;
    },
    /** True once a decoded copy was closed: a lost graphics context cannot upload it again. */
    get sourcesReleased() {
      for (const record of images) if (!record.image) return true;
      return false;
    },
    stats() {
      let bytes = 0, decodedBytes = 0;
      for (const record of images) {
        bytes += record.bytes;
        if (record.image) decodedBytes += record.bytes * 3 / 4;
      }
      return { images: images.size, bytes, decodedBytes, shared };
    },
  };
}
