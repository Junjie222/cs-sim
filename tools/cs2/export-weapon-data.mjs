// Writes src/cs2-weapon-data.mjs, the one table of CS2 weapon numbers, from the game's own weapons.vdata.
//
// Get the text first (Source2Viewer-CLI, from build/counter-strike-export/source2viewer-cli):
//   Source2Viewer-CLI.exe -i <game/csgo/pak01_dir.vpk> -f scripts/weapons.vdata_c -b DATA > weapons.vdata
// Then:
//   node tools/cs2/export-weapon-data.mjs weapons.vdata 2026-12-03 [out.mjs]
// tests/cs2-weapon-data.test.mjs checks the result.
import { readFileSync, writeFileSync } from 'node:fs';

// Strafe weapon name -> the game's weapon class.
export const CS2_WEAPON_CLASSES = {
  'AK-47': 'weapon_ak47', 'Glock-18': 'weapon_glock', 'USP-S': 'weapon_usp_silencer', 'Desert Eagle': 'weapon_deagle',
  M4A4: 'weapon_m4a1', AWP: 'weapon_awp', 'M4A1-S': 'weapon_m4a1_silencer', 'Galil AR': 'weapon_galilar', FAMAS: 'weapon_famas',
  MP9: 'weapon_mp9', 'MAC-10': 'weapon_mac10', 'Five-SeveN': 'weapon_fiveseven', P250: 'weapon_p250', 'Tec-9': 'weapon_tec9',
  'SSG 08': 'weapon_ssg08', P2000: 'weapon_hkp2000', 'Dual Berettas': 'weapon_elite', 'CZ75-Auto': 'weapon_cz75a',
  'R8 Revolver': 'weapon_revolver', MP7: 'weapon_mp7', 'MP5-SD': 'weapon_mp5sd', 'UMP-45': 'weapon_ump45', P90: 'weapon_p90',
  'PP-Bizon': 'weapon_bizon', Nova: 'weapon_nova', XM1014: 'weapon_xm1014', 'MAG-7': 'weapon_mag7', 'Sawed-Off': 'weapon_sawedoff',
  M249: 'weapon_m249', Negev: 'weapon_negev', 'SG 553': 'weapon_sg556', AUG: 'weapon_aug', G3SG1: 'weapon_g3sg1',
  'SCAR-20': 'weapon_scar20', Knife: 'weapon_knife',
};

/** Reads the KV3 text Source2Viewer prints (an optional `<!-- kv3 … -->` header, then one object). */
export function parseKv3(text) {
  let i = text.indexOf('{', Math.max(0, text.indexOf('-->')));
  const space = () => {
    for (;;) {
      while (i < text.length && /[\s,]/.test(text[i])) i += 1;
      if (!text.startsWith('//', i)) return;
      while (i < text.length && text[i] !== '\n') i += 1;
    }
  };
  const string = () => {
    let value = '';
    for (i += 1; text[i] !== '"'; i += 1) value += text[i] === '\\' ? text[i += 1] : text[i];
    i += 1;
    return value;
  };
  const token = pattern => { pattern.lastIndex = i; const match = pattern.exec(text); i += match[0].length; return match[0]; };
  const value = () => {
    space();
    if (text[i] === '{') {
      const object = {};
      for (i += 1; ;) {
        space();
        if (text[i] === '}') { i += 1; return object; }
        const key = text[i] === '"' ? string() : token(/[\w.-]+/y);
        space();
        if (text[i] !== '=') throw new Error(`Expected = after ${key}`);
        i += 1;
        object[key] = value();
      }
    }
    if (text[i] === '[') {
      const list = [];
      for (i += 1; ;) { space(); if (text[i] === ']') { i += 1; return list; } list.push(value()); }
    }
    if (text[i] === '"') return string();
    if (/\w+:"/y.test(text.slice(i, i + 40))) { token(/\w+:/y); return string(); }   // resource_name:"…" and the like
    const word = token(/[^\s,\]}]+/y);
    if (word === 'true' || word === 'false') return word === 'true';
    return word === 'null' ? null : Number.isNaN(Number(word)) ? word : Number(word);
  };
  return value();
}

const pair = value => Array.isArray(value) ? [value[0], value[1]] : [value ?? 0, value ?? 0];

/** One weapon's numbers. Pairs are [primary, alternate]: scoped, burst, silencer on or fanned. Lengths are Source units. */
export function weaponNumbers(data) {
  const clip = data.m_iMaxClip1;
  const levels = data.m_nZoomLevels ?? 0;
  const optional = value => value >= 0 ? value : null;
  return {
    damage: data.m_nDamage,
    headshot: data.m_flHeadshotMultiplier,
    armorRatio: data.m_flArmorRatio,
    range: data.m_flRange,
    rangeModifier: data.m_flRangeModifier,
    penetration: data.m_flPenetration,
    pellets: data.m_nNumBullets,
    automatic: data.m_bIsFullAuto,
    cycle: pair(data.m_flCycleTime),
    magazine: clip,
    reserve: data.m_bReserveAmmoAsClips ? data.m_nPrimaryReserveAmmoMax * clip : data.m_nPrimaryReserveAmmoMax,
    reload: data.m_flDisallowAttackAfterReloadStartDuration,
    deploy: data.m_flDeployDuration,
    speed: pair(data.m_flMaxSpeed),
    spread: pair(data.m_flSpread),
    stand: pair(data.m_flInaccuracyStand),
    crouch: pair(data.m_flInaccuracyCrouch),
    move: pair(data.m_flInaccuracyMove),
    jump: pair(data.m_flInaccuracyJump),
    land: pair(data.m_flInaccuracyLand),
    ladder: pair(data.m_flInaccuracyLadder),
    fire: pair(data.m_flInaccuracyFire),
    jumpInitial: data.m_flInaccuracyJumpInitial,
    jumpApex: data.m_flInaccuracyJumpApex,
    recoverStand: [data.m_flRecoveryTimeStand, optional(data.m_flRecoveryTimeStandFinal) ?? data.m_flRecoveryTimeStand],
    recoverCrouch: [data.m_flRecoveryTimeCrouch, optional(data.m_flRecoveryTimeCrouchFinal) ?? data.m_flRecoveryTimeCrouch],
    recoverShots: [data.m_nRecoveryTransitionStartBullet, data.m_nRecoveryTransitionEndBullet],
    recoilSeed: data.m_nRecoilSeed,
    recoilMagnitude: pair(data.m_flRecoilMagnitude),
    recoilMagnitudeVariance: pair(data.m_flRecoilMagnitudeVariance),
    recoilAngle: pair(data.m_flRecoilAngle),
    recoilAngleVariance: pair(data.m_flRecoilAngleVariance),
    flinchLarge: data.m_flFlinchVelocityModifierLarge,
    flinchSmall: data.m_flFlinchVelocityModifierSmall,
    zoomFov: [data.m_nZoomFOV1, data.m_nZoomFOV2].slice(0, levels),
    unzoomOnShot: data.m_bUnzoomsAfterShot,
    silencer: { WEAPONSILENCER_DETACHABLE: 'detachable', WEAPONSILENCER_INTEGRATED: 'integrated' }[data.m_eSilencerType] ?? null,
    burst: data.m_bHasBurstMode ? { cycle: data.m_flCycleTimeWhenInBurstMode, gap: data.m_flTimeBetweenBurstShots } : null,
  };
}

// Seven digits drop the float noise in the game file (48.200001).
const literal = value => typeof value === 'number' ? String(Number(value.toPrecision(7)))
  : value === null || typeof value !== 'object' ? (typeof value === 'string' ? `'${value}'` : String(value))
  : Array.isArray(value) ? `[${value.map(literal).join(', ')}]`
    : `{ ${Object.entries(value).map(([key, part]) => `${key}: ${literal(part)}`).join(', ')} }`;

export function weaponModule(text, date) {
  const data = parseKv3(text);
  const blocks = Object.entries(CS2_WEAPON_CLASSES).map(([name, id]) => {
    if (!data[id]) throw new Error(`weapons.vdata has no ${id}.`);
    const fields = Object.entries(weaponNumbers(data[id])).map(([key, value]) => `${key}: ${literal(value)}`);
    const lines = [];
    for (const field of fields) {
      if (lines.length && `${lines[lines.length - 1]} ${field},`.length < 116) lines[lines.length - 1] += ` ${field},`;
      else lines.push(`${field},`);
    }
    return `  '${name}': {\n${lines.map(line => `    ${line}`).join('\n')}\n  },`;
  });
  return `// Counter-Strike 2 weapon numbers, one table for damage, accuracy, recoil, speed, zoom and alternate fire.
// GENERATED by tools/cs2/export-weapon-data.mjs from the game's scripts/weapons.vdata (${date}); do not edit by hand.
// Pairs are [primary, alternate]: the alternate mode is scoped, burst, silencer on, or the R8's fanned shot.
// Distances and speeds are Source units (0.0254 m), times are seconds, inaccuracy and spread are tangents.
export const CS2_WEAPON_DATA_DATE = '${date}';
export const CS2_WEAPON_DATA = Object.freeze({
${blocks.join('\n')}
});
`;
}

if (process.argv[1]?.endsWith('export-weapon-data.mjs')) {
  const [source, date, out = new URL('../../src/cs2-weapon-data.mjs', import.meta.url)] = process.argv.slice(2);
  if (!source || !/^\d{4}-\d\d-\d\d$/.test(date ?? '')) {
    console.error('Usage: node tools/cs2/export-weapon-data.mjs <weapons.vdata text> <YYYY-MM-DD of the game build> [out.mjs]');
    process.exit(2);
  }
  writeFileSync(out, weaponModule(readFileSync(source, 'utf8'), date));
}
