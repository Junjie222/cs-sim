import * as THREE from 'three';

// Matches the knife rig's root orientation (Skeleton -> Root where -Z is blade tip, +Y is edge, X is thickness).
const SKELETON_QUATERNION = new THREE.Quaternion(-0.5, -0.5, 0.5, -0.5);

export const CSGO_KNIFE_ROUTES = Object.freeze({
  butterfly: '3b8e5479cb7c8814bb69', // Native articulated Butterfly Balisong flip arms + gun clips
  karambit: '55b2298bc113ac480ab2',  // VCT26Season reverse-grip claw spin & twirl animations
  bayonet: '0e0fc3af35ad98679ff4',   // S0_Aggressive heavy combat knife animations
  dagger: '9cf46b44e9173dcc7488',    // HypeBeast2 nimble dagger flip & inspect animations
  classic: 'e4070dabf5266ef3b846',   // Standard tactical knife animations
});

export const CSGO_KNIVES = Object.freeze([
  // Karambits
  { key: 'csgo:karambit-vanilla', name: 'Karambit | Vanilla', model: 'karambit', finish: 'vanilla', routeKey: 'karambit', tag: 'CS:GO KARAMBIT' },
  { key: 'csgo:karambit-sapphire', name: 'Karambit | Doppler Sapphire', model: 'karambit', finish: 'sapphire', routeKey: 'karambit', tag: 'CS:GO KARAMBIT' },
  { key: 'csgo:karambit-fade', name: 'Karambit | Fade', model: 'karambit', finish: 'fade', routeKey: 'karambit', tag: 'CS:GO KARAMBIT' },
  { key: 'csgo:karambit-crimson', name: 'Karambit | Crimson Web', model: 'karambit', finish: 'crimson', routeKey: 'karambit', tag: 'CS:GO KARAMBIT' },
  { key: 'csgo:karambit-tiger', name: 'Karambit | Tiger Tooth', model: 'karambit', finish: 'tiger', routeKey: 'karambit', tag: 'CS:GO KARAMBIT' },
  // M9 Bayonets
  { key: 'csgo:m9-vanilla', name: 'M9 Bayonet | Vanilla', model: 'm9', finish: 'vanilla', routeKey: 'bayonet', tag: 'CS:GO M9' },
  { key: 'csgo:m9-ruby', name: 'M9 Bayonet | Doppler Ruby', model: 'm9', finish: 'ruby', routeKey: 'bayonet', tag: 'CS:GO M9' },
  { key: 'csgo:m9-fade', name: 'M9 Bayonet | Fade', model: 'm9', finish: 'fade', routeKey: 'bayonet', tag: 'CS:GO M9' },
  { key: 'csgo:m9-lore', name: 'M9 Bayonet | Lore', model: 'm9', finish: 'lore', routeKey: 'bayonet', tag: 'CS:GO M9' },
  { key: 'csgo:m9-crimson', name: 'M9 Bayonet | Crimson Web', model: 'm9', finish: 'crimson', routeKey: 'bayonet', tag: 'CS:GO M9' },
  // Butterfly Knives (Articulated with native butterfly flip animations!)
  { key: 'csgo:butterfly-vanilla', name: 'Butterfly Knife | Vanilla', model: 'butterfly', finish: 'vanilla', routeKey: 'butterfly', tag: 'CS:GO BUTTERFLY' },
  { key: 'csgo:butterfly-fade', name: 'Butterfly Knife | Fade', model: 'butterfly', finish: 'fade', routeKey: 'butterfly', tag: 'CS:GO BUTTERFLY' },
  { key: 'csgo:butterfly-sapphire', name: 'Butterfly Knife | Doppler Sapphire', model: 'butterfly', finish: 'sapphire', routeKey: 'butterfly', tag: 'CS:GO BUTTERFLY' },
  { key: 'csgo:butterfly-crimson', name: 'Butterfly Knife | Crimson Web', model: 'butterfly', finish: 'crimson', routeKey: 'butterfly', tag: 'CS:GO BUTTERFLY' },
  // Skeleton, Stiletto & Talon
  { key: 'csgo:skeleton-fade', name: 'Skeleton Knife | Fade', model: 'skeleton', finish: 'fade', routeKey: 'dagger', tag: 'CS:GO SKELETON' },
  { key: 'csgo:skeleton-slaughter', name: 'Skeleton Knife | Slaughter', model: 'skeleton', finish: 'slaughter', routeKey: 'dagger', tag: 'CS:GO SKELETON' },
  { key: 'csgo:stiletto-marble', name: 'Stiletto Knife | Marble Fade', model: 'stiletto', finish: 'marble', routeKey: 'dagger', tag: 'CS:GO STILETTO' },
  { key: 'csgo:stiletto-tiger', name: 'Stiletto Knife | Tiger Tooth', model: 'stiletto', finish: 'tiger', routeKey: 'dagger', tag: 'CS:GO STILETTO' },
  { key: 'csgo:talon-sapphire', name: 'Talon Knife | Doppler Sapphire', model: 'talon', finish: 'sapphire', routeKey: 'karambit', tag: 'CS:GO TALON' },
  { key: 'csgo:talon-fade', name: 'Talon Knife | Fade', model: 'talon', finish: 'fade', routeKey: 'karambit', tag: 'CS:GO TALON' },
].map(Object.freeze));

const finishTextureCache = new Map();

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

function sampleStops(stops, t) {
  const u = clamp01(t);
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (u <= t1) {
      const f = (u - t0) / Math.max(1e-5, t1 - t0);
      return [lerp(c0[0], c1[0], f), lerp(c0[1], c1[1], f), lerp(c0[2], c1[2], f)];
    }
  }
  return stops.at(-1)[1];
}

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function makeFinishTexture(finish) {
  if (finishTextureCache.has(finish)) return finishTextureCache.get(finish);
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const fadeStops = [[0, [88, 66, 214]], [0.38, [196, 56, 178]], [0.74, [242, 112, 74]], [1, [248, 206, 94]]];
  const marbleStops = [[0, [218, 42, 54]], [0.35, [244, 198, 62]], [0.7, [38, 92, 224]], [1, [212, 46, 70]]];
  const sapphireStops = [[0, [14, 24, 96]], [0.4, [22, 66, 198]], [0.75, [48, 132, 245]], [1, [118, 198, 255]]];
  const rubyStops = [[0, [72, 6, 18]], [0.42, [168, 14, 34]], [0.78, [232, 34, 62]], [1, [255, 112, 128]]];

  for (let py = 0; py < size; py++) {
    const v = py / (size - 1);
    for (let px = 0; px < size; px++) {
      const u = px / (size - 1);
      const grain = (hash2(px, Math.floor(py / 2)) - 0.5) * 14;
      let r = 150, g = 158, b = 166;
      if (finish === 'vanilla') {
        const brushed = Math.sin(u * 28 + v * 4) * 10 + (1 - v) * 24;
        r = 148 + brushed + grain * 0.6;
        g = 156 + brushed + grain * 0.6;
        b = 166 + brushed + grain * 0.6;
      } else if (finish === 'fade') {
        const wave = Math.sin(v * Math.PI * 2 + u * 2.5) * 0.04;
        [r, g, b] = sampleStops(fadeStops, u * 0.85 + v * 0.15 + wave);
        r += grain * 0.4; g += grain * 0.4; b += grain * 0.4;
      } else if (finish === 'marble') {
        const swirl = Math.sin(u * 7.5 + Math.cos(v * 5.2)) * 0.12;
        [r, g, b] = sampleStops(marbleStops, clamp01(u * 0.85 + swirl + 0.08));
      } else if (finish === 'sapphire') {
        const smoke = 0.5 + 0.35 * Math.sin(u * 10 + Math.sin(v * 8) * 1.4) + 0.15 * Math.cos(v * 14 - u * 6);
        [r, g, b] = sampleStops(sapphireStops, smoke);
      } else if (finish === 'ruby') {
        const smoke = 0.5 + 0.35 * Math.sin(u * 9 + Math.cos(v * 7) * 1.5) + 0.15 * Math.sin(v * 13 + u * 5);
        [r, g, b] = sampleStops(rubyStops, smoke);
      } else if (finish === 'crimson') {
        const webA = Math.abs(Math.sin((u * 5.5 + v * 3.5) * Math.PI));
        const webB = Math.abs(Math.sin((u * 3.2 - v * 6.0) * Math.PI));
        const webC = Math.abs(Math.sin((Math.hypot(u - 0.55, v - 0.45) * 10) * Math.PI));
        const line = webA < 0.06 || webB < 0.06 || webC < 0.055;
        r = line ? 26 : 162 + grain * 0.5;
        g = line ? 14 : 24 + grain * 0.2;
        b = line ? 18 : 30 + grain * 0.2;
      } else if (finish === 'tiger') {
        const stripe = Math.sin(u * 26 + Math.sin(v * 12) * 1.6);
        const dark = stripe > 0.58;
        r = dark ? 118 : 228 + grain * 0.4;
        g = dark ? 76 : 172 + grain * 0.35;
        b = dark ? 22 : 44 + grain * 0.2;
      } else if (finish === 'lore') {
        const knot = Math.abs(Math.sin(u * 22) * Math.cos(v * 14));
        const band = v > 0.22 && v < 0.62 && knot > 0.42;
        r = band ? 132 : 212 + grain * 0.4;
        g = band ? 104 : 176 + grain * 0.35;
        b = band ? 38 : 66 + grain * 0.2;
      } else if (finish === 'slaughter') {
        const diamond = Math.abs(((u * 4) % 1) - 0.5) + Math.abs(((v * 4) % 1) - 0.5);
        const hi = diamond < 0.24 || (diamond > 0.44 && diamond < 0.54);
        r = hi ? 215 : 138;
        g = hi ? 56 : 22;
        b = hi ? 64 : 28;
      }
      const idx = (py * size + px) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  finishTextureCache.set(finish, tex);
  return tex;
}

function makeBladeMaterial(finish) {
  const map = makeFinishTexture(finish);
  const emissiveTint = finish === 'sapphire' ? 0x0c2c7a
    : finish === 'ruby' ? 0x5c0918
    : finish === 'fade' ? 0x2a1428
    : finish === 'tiger' || finish === 'lore' ? 0x2a1e04
    : finish === 'marble' ? 0x1a1428
    : 0x080a0c;
  return new THREE.MeshStandardMaterial({
    name: `CSGOBlade_${finish}`,
    map,
    metalness: finish === 'crimson' ? 0.48 : 0.84,
    roughness: finish === 'crimson' ? 0.36 : 0.22,
    emissive: emissiveTint,
    emissiveIntensity: 0.22,
    toneMapped: false,
  });
}

function makeHandleMaterial(color = 0x1b1e23, roughness = 0.68, metalness = 0.16) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, toneMapped: false });
}

function makeHardwareMaterial(color = 0x454d58) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.82, toneMapped: false });
}

/**
 * Extrude a 2D silhouette defined in (zAlongBlade, yWidth) into a beveled 3D mesh
 * oriented in the knife rig's root bone space:
 *   -Z = toward blade tip, +Z = toward pommel
 *   +Y = cutting edge side, -Y = spine side
 *    X = blade thickness (centered on 0)
 */
function extrudeKnifeShape(points, thickness, bevel, material) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.9,
    bevelSegments: 2,
    curveSegments: 10,
  });
  // Center along Z of extrusion, then rotate so extrusion axis -> X, shape X -> -Z, shape Y -> +Y.
  geo.translate(0, 0, -thickness / 2);
  geo.rotateY(Math.PI / 2);
  // Normalize UVs smoothly across blade length & width so Fade/Doppler/Tiger patterns sweep naturally.
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (pos && uv) {
    geo.computeBoundingBox();
    const minZ = geo.boundingBox.min.z;
    const maxZ = geo.boundingBox.max.z;
    const minY = geo.boundingBox.min.y;
    const maxY = geo.boundingBox.max.y;
    const spanZ = Math.max(1e-4, maxZ - minZ);
    const spanY = Math.max(1e-4, maxY - minY);
    for (let i = 0; i < pos.count; i++) {
      const u = (maxZ - pos.getZ(i)) / spanZ;
      const v = (pos.getY(i) - minY) / spanY;
      uv.setXY(i, u, v);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

function addFingerRing(parent, zPos, yPos, outerRadius, tubeRadius, material) {
  const ring = new THREE.Mesh(new THREE.TorusGeometry(outerRadius, tubeRadius, 12, 24), material);
  ring.rotation.y = Math.PI / 2;
  ring.position.set(0, yPos, zPos);
  parent.add(ring);
  return ring;
}

function buildKarambit(rootBone, finish, serrated = false) {
  const bladeMat = makeBladeMaterial(finish);
  const handleMat = serrated
    ? makeHandleMaterial(0xd8ceb8, 0.56, 0.08) // Ivory Talon scales
    : makeHandleMaterial(0x1a1e24, 0.72, 0.14); // Matte black G10 Karambit grip
  const steelMat = makeHardwareMaterial(0x525a66);

  // Curved hawkbill claw blade sweeping forward (-Z) and curving sharply toward +Y (inner claw edge)
  const bladePts = serrated
    ? [
      [0.012, -0.014], [0.075, -0.022], [0.138, -0.015], [0.195, 0.012], [0.236, 0.062],
      [0.244, 0.095], // Razor tip
      [0.214, 0.070], [0.196, 0.056], [0.184, 0.062], [0.165, 0.042], [0.152, 0.046],
      [0.130, 0.026], [0.096, 0.014], [0.045, 0.012], [0.012, 0.016],
    ]
    : [
      [0.010, -0.014], [0.065, -0.024], [0.128, -0.018], [0.186, 0.008], [0.228, 0.052],
      [0.242, 0.092], // Iconic Karambit talon tip
      [0.204, 0.064], [0.162, 0.036], [0.114, 0.018], [0.062, 0.012], [0.010, 0.017],
    ];
  rootBone.add(extrudeKnifeShape(bladePts, 0.0042, 0.0018, bladeMat));

  // Ergonomic curved grip with finger grooves sweeping back toward +Z (pommel ring)
  const handlePts = [
    [-0.098, -0.012], [-0.052, -0.020], [0.014, -0.018], [0.016, 0.018],
    [-0.016, 0.017], [-0.034, 0.012], [-0.052, 0.018], [-0.072, 0.013], [-0.098, 0.015],
  ];
  rootBone.add(extrudeKnifeShape(handlePts, 0.0165, 0.0028, handleMat));

  // Finger choil bolster & rivets
  const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.038, 0.016), steelMat);
  bolster.position.set(0, 0.001, -0.012);
  rootBone.add(bolster);
  for (const [z, y] of [[0.026, -0.002], [0.068, -0.003]]) {
    const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.0036, 0.0036, 0.022, 10), steelMat);
    rivet.rotation.z = Math.PI / 2;
    rivet.position.set(0, y, z);
    rootBone.add(rivet);
  }

  // Iconic Karambit pinky safety ring at pommel
  addFingerRing(rootBone, 0.114, 0.003, 0.018, 0.0042, steelMat);
}

function buildM9Bayonet(rootBone, finish) {
  const bladeMat = makeBladeMaterial(finish);
  const handleMat = makeHandleMaterial(finish === 'lore' ? 0x2c3224 : 0x242923, 0.78, 0.1);
  const steelMat = makeHardwareMaterial(0x3a4048);

  // Heavy clip-point bayonet blade with serrated sawback spine along -Y edge
  const bladePts = [
    [0.020, -0.019], [0.055, -0.019],
    // Sawback spine teeth
    [0.068, -0.023], [0.078, -0.018], [0.092, -0.023], [0.102, -0.018],
    [0.116, -0.023], [0.126, -0.018], [0.140, -0.023], [0.150, -0.018],
    [0.168, -0.019], [0.228, -0.014], // Clip-point drop
    [0.292, 0.004], // Heavy bayonet point
    [0.246, 0.022], [0.165, 0.023], [0.020, 0.022],
  ];
  rootBone.add(extrudeKnifeShape(bladePts, 0.0052, 0.0022, bladeMat));

  // Fuller (blood groove) machined dark channel on both faces of blade
  const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.0098, 0.007, 0.14), steelMat);
  fuller.position.set(0, -0.004, -0.13);
  rootBone.add(fuller);

  // Wire-cutter slot hole near tip
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.0102, 0.0055, 0.026), makeHandleMaterial(0x111418, 0.9, 0.2));
  slot.position.set(0, 0.006, -0.215);
  rootBone.add(slot);

  // Heavy steel crossguard + barrel muzzle lug ring
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.068, 0.012), steelMat);
  guard.position.set(0, -0.004, -0.016);
  rootBone.add(guard);
  addFingerRing(rootBone, -0.016, -0.044, 0.0125, 0.0032, steelMat);

  // Ribbed cylindrical tactical grip
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0155, 0.125, 14), handleMat);
  grip.rotation.x = Math.PI / 2;
  grip.scale.set(0.84, 1, 1.15);
  grip.position.set(0, 0.001, 0.052);
  rootBone.add(grip);
  for (let i = 0; i < 6; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0022, 6, 14), steelMat);
    rib.scale.set(0.84, 1.15, 1);
    rib.position.set(0, 0.001, 0.005 + i * 0.017);
    rootBone.add(rib);
  }

  // Heavy steel pommel cap
  const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.032, 0.018), steelMat);
  pommel.position.set(0, 0.001, 0.120);
  rootBone.add(pommel);
}

function buildButterflyKnife(rootBone, finish) {
  const bladeMat = makeBladeMaterial(finish);
  const handleMat = makeHandleMaterial(0x1e232a, 0.52, 0.45);
  const accentMat = makeHardwareMaterial(finish === 'fade' ? 0x6f5ea8 : finish === 'crimson' ? 0x8b1e28 : 0x5c6674);

  // Exact butterfly bone hierarchy so native balisong flip clips articulate blade + both handles!
  const centerMass = new THREE.Bone();
  centerMass.name = 'Center_Mass';
  centerMass.position.set(0, 0, -0.1194);
  rootBone.add(centerMass);

  const handleBlade = new THREE.Bone();
  handleBlade.name = 'Handle_Blade';
  handleBlade.position.set(0, -0.01111, 0.00109);
  centerMass.add(handleBlade);

  const handleL = new THREE.Bone();
  handleL.name = 'Handle_L';
  handleL.position.set(0, 0.0223, 0);
  handleBlade.add(handleL);

  const handleR = new THREE.Bone();
  handleR.name = 'Handle_R';
  handleR.position.set(0, -0.01111, 0.00109);
  centerMass.add(handleR);

  const handleLock = new THREE.Bone();
  handleLock.name = 'Handle_Lock';
  handleLock.position.set(0, 0.0009, 0.20838);
  handleR.add(handleLock);

  // Iconic curved CS:GO Butterfly clip-point blade extending along -Z from Handle_Blade pivot
  const bladePts = [
    [-0.008, -0.006], [0.035, -0.012], [0.115, -0.009], [0.162, -0.002],
    [0.202, 0.012], // Sharp tip
    [0.168, 0.024], [0.112, 0.024], [0.048, 0.021], [0.004, 0.019], [-0.008, 0.012],
  ];
  const bladeMesh = extrudeKnifeShape(bladePts, 0.0042, 0.0016, bladeMat);
  bladeMesh.position.set(0, 0.008, 0);
  handleBlade.add(bladeMesh);

  // Twin-channel curved skeletonized balisong handles extending from pivot (z = 0) to pommel (z = +0.205)
  const makeBalisongHandle = (parent, sideSign) => {
    const pts = [
      [-0.206, -0.009], [-0.145, -0.011], [-0.055, -0.010], [0.004, -0.008],
      [0.004, 0.009], [-0.055, 0.010], [-0.145, 0.011], [-0.206, 0.009],
    ];
    const body = extrudeKnifeShape(pts, 0.012, 0.0016, handleMat);
    body.position.set(0, sideSign * 0.001, 0);
    parent.add(body);
    // Machined pivot screw & weight-reduction slot accents
    const pivot = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.016, 10), accentMat);
    pivot.rotation.z = Math.PI / 2;
    pivot.position.set(0, 0, 0.004);
    parent.add(pivot);
    for (let i = 0; i < 4; i++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.0145, 0.006, 0.024), accentMat);
      slot.position.set(0, 0, 0.045 + i * 0.036);
      parent.add(slot);
    }
  };
  makeBalisongHandle(handleL, 1);
  makeBalisongHandle(handleR, -1);

  // Latch at Handle_Lock
  const latch = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.008, 0.022), accentMat);
  latch.position.set(0, 0, 0.008);
  handleLock.add(latch);
}

function buildSkeletonKnife(rootBone, finish) {
  const bladeMat = makeBladeMaterial(finish);
  const wrapMat = makeHandleMaterial(0x1c1d20, 0.85, 0.05);

  // Full-tang blade + skeletonized tail extending from pommel (+0.115) to sharp dagger tip (-0.255)
  const bladePts = [
    [0.010, -0.014], [0.110, -0.017], [0.190, -0.012], [0.252, 0.001],
    [0.195, 0.017], [0.110, 0.019], [0.010, 0.015],
  ];
  rootBone.add(extrudeKnifeShape(bladePts, 0.0042, 0.0018, bladeMat));

  // Skeletonized full-tang steel frame around central finger hole
  const upperRail = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.0065, 0.115), bladeMat);
  upperRail.position.set(0, 0.012, 0.048);
  const lowerRail = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.0065, 0.115), bladeMat);
  lowerRail.position.set(0, -0.012, 0.048);
  rootBone.add(upperRail, lowerRail);

  // Iconic CS:GO Skeleton central spin ring + paracord grip wrap
  addFingerRing(rootBone, 0.052, 0, 0.0165, 0.0038, bladeMat);
  for (let i = 0; i < 4; i++) {
    const cord = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.028, 0.007), wrapMat);
    cord.position.set(0, 0, 0.088 + i * 0.0085);
    rootBone.add(cord);
  }
}

function buildStilettoKnife(rootBone, finish) {
  const bladeMat = makeBladeMaterial(finish);
  const woodMat = makeHandleMaterial(0x3a2518, 0.52, 0.12);
  const brassMat = makeHardwareMaterial(0xc8a45c);

  // Sleek needle-thin Italian stiletto spear blade
  const bladePts = [
    [0.012, -0.0085], [0.145, -0.0075], [0.258, 0.0], [0.145, 0.0085], [0.012, 0.0095],
  ];
  rootBone.add(extrudeKnifeShape(bladePts, 0.0034, 0.0014, bladeMat));

  // Classic S-curved switchblade crossguard bolsters
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.056, 0.009), brassMat);
  guard.rotation.x = 0.22;
  guard.position.set(0, 0, -0.012);
  rootBone.add(guard);

  // Slim tapered handle with brass bolster, release button, and rivets
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.021, 0.132), woodMat);
  handle.position.set(0, 0, 0.056);
  rootBone.add(handle);

  const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.022, 0.018), brassMat);
  pommel.position.set(0, 0, 0.124);
  rootBone.add(pommel);

  const button = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.016, 10), brassMat);
  button.rotation.z = Math.PI / 2;
  button.position.set(0, 0.002, 0.026);
  rootBone.add(button);
}

/**
 * Construct a procedural CS:GO-style 3D knife scene using the knife rig's bone contract
 * so it mounts seamlessly onto the first-person hands and plays native knife animations.
 */
export function buildCsgoKnifeScene(knifeKey) {
  const def = CSGO_KNIVES.find(item => item.key === knifeKey);
  if (!def) throw new Error(`Unknown CS:GO knife "${knifeKey}".`);

  const container = new THREE.Group();
  container.name = `CSGOKnife_${def.model}_${def.finish}`;

  const skeleton = new THREE.Group();
  skeleton.name = 'Skeleton';
  skeleton.quaternion.copy(SKELETON_QUATERNION);
  container.add(skeleton);

  const rootBone = new THREE.Bone();
  rootBone.name = 'Root';
  skeleton.add(rootBone);

  if (def.model === 'karambit') buildKarambit(rootBone, def.finish, false);
  else if (def.model === 'talon') buildKarambit(rootBone, def.finish, true);
  else if (def.model === 'm9') buildM9Bayonet(rootBone, def.finish);
  else if (def.model === 'butterfly') buildButterflyKnife(rootBone, def.finish);
  else if (def.model === 'skeleton') buildSkeletonKnife(rootBone, def.finish);
  else if (def.model === 'stiletto') buildStilettoKnife(rootBone, def.finish);

  container.updateMatrixWorld(true);
  return { def, scene: container };
}

export function isCsgoKnifeKey(key) {
  return typeof key === 'string' && key.startsWith('csgo:');
}
