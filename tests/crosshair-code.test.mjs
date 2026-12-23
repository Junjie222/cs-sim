import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeCrosshairCode, encodeCrosshairCode, findCrosshairCode } from '../src/crosshair-code.mjs';

// Real codes made by the game with the settings they stand for (sample table of the MIT-licensed csgo-sharecode project).
const SAMPLES = [
  ['CSGO-Cn37R-YE7vo-pLCAL-aURmZ-z6zkG', {
    format: 'legacy-v1', gap: -1.3, outline: 2, red: 175, green: 81, blue: 213, alpha: 137, splitDistance: 6, fixedCrosshairGap: 3,
    color: 5, innerSplitAlpha: 0.6, outlineEnabled: true, outerSplitAlpha: 0.4, splitSizeRatio: 0.5, thickness: 1.2,
    centerDotEnabled: true, alphaEnabled: true, tStyleEnabled: true, style: 2, length: 4.6, deployedWeaponGapEnabled: true,
    followRecoil: false }],
  ['CSGO-LibdP-VCVEd-ESayK-rSivi-2UBtG', {
    format: 'legacy-v1', gap: 1, outline: 1, red: 50, green: 250, blue: 50, alpha: 200, splitDistance: 7, fixedCrosshairGap: 3,
    color: 1, innerSplitAlpha: 1, outlineEnabled: false, outerSplitAlpha: 0.5, splitSizeRatio: 0.3, thickness: 0.5,
    centerDotEnabled: false, alphaEnabled: false, tStyleEnabled: false, style: 3, length: 5, deployedWeaponGapEnabled: false,
    followRecoil: false }],
  ['CSGO-9JzcN-4dZtA-DdXis-8qz5T-rCnkP', {
    format: 'legacy-v1', gap: 1, outline: 1, red: 50, green: 250, blue: 50, alpha: 200, splitDistance: 7, fixedCrosshairGap: 4.3,
    color: 5, innerSplitAlpha: 1, outlineEnabled: false, outerSplitAlpha: 0.5, splitSizeRatio: 0.3, thickness: 0.5,
    centerDotEnabled: true, alphaEnabled: true, tStyleEnabled: false, style: 1, length: 5, deployedWeaponGapEnabled: true,
    followRecoil: false }],
  ['CSGO-fCUBz-CBHss-a74RP-SEdO8-mvZpG', {
    format: 'legacy-v1', gap: 1, outline: 1, red: 50, green: 250, blue: 50, alpha: 200, splitDistance: 7, fixedCrosshairGap: 4.3,
    color: 5, innerSplitAlpha: 1, outlineEnabled: false, outerSplitAlpha: 0.5, splitSizeRatio: 0.3, thickness: 0.5,
    centerDotEnabled: true, alphaEnabled: true, tStyleEnabled: false, style: 2, length: 5, deployedWeaponGapEnabled: true,
    followRecoil: true }],
  ['CSGO-WsnnD-eHaMw-QNDf9-oxuDh-ydOUD', {
    format: 'legacy-v1', gap: -2.2, outline: 1, red: 50, green: 250, blue: 50, alpha: 200, splitDistance: 3, fixedCrosshairGap: 3,
    color: 1, innerSplitAlpha: 0, outlineEnabled: true, outerSplitAlpha: 1, splitSizeRatio: 1, thickness: 0.6, centerDotEnabled: false,
    alphaEnabled: true, tStyleEnabled: false, style: 2, length: 10, deployedWeaponGapEnabled: true, followRecoil: true }],
  ['CSGO-ZrEjo-yASEP-OAdce-Sf44w-rhK5O', {
    format: 'legacy-v1', gap: -1.2, outline: 1, red: 232, green: 88, blue: 227, alpha: 136, splitDistance: 7, fixedCrosshairGap: 3,
    color: 5, innerSplitAlpha: 0.5, outlineEnabled: false, outerSplitAlpha: 0.6, splitSizeRatio: 0.5, thickness: 1.5,
    centerDotEnabled: true, alphaEnabled: false, tStyleEnabled: true, style: 2, length: 7.2, deployedWeaponGapEnabled: false,
    followRecoil: true }],
  ['CSGO-MnUCC-89iG7-2cVar-wy7Yn-amCpF', {
    format: 'legacy-v3', style: 6, followRecoil: false, outlineMode: 1, centerDotEnabled: true, tStyleEnabled: false, red: 252,
    green: 15, blue: 192, alpha: 255, gap: 4, length: 8, thickness: 3, dynamicSpreadLimit: 255, splitDistance: 7, innerSplitAlpha: 1,
    outerSplitAlpha: 0.45, splitSizeRatio: 0.3, screenHeight: 1080 }],
  ['CSGO-tsJdC-2PFX6-fw8qD-6GDaX-rYCUM', {
    format: 'legacy-v3', style: 4, followRecoil: false, outlineMode: 0, centerDotEnabled: true, tStyleEnabled: false, red: 0,
    green: 40, blue: 255, alpha: 255, gap: 0, length: 0, thickness: 3, dynamicSpreadLimit: 181, splitDistance: 4, innerSplitAlpha: 1,
    outerSplitAlpha: 0.3, splitSizeRatio: 0, screenHeight: 768 }],
  ['CSGO-vcmKL-TWb8f-ddSDD-qM2Xx-T66VH', {
    format: 'legacy-v3', style: 4, followRecoil: true, outlineMode: 1, centerDotEnabled: true, tStyleEnabled: false, red: 172,
    green: 14, blue: 61, alpha: 255, gap: 0, length: 4, thickness: 5, dynamicSpreadLimit: 255, splitDistance: 3, innerSplitAlpha: 0,
    outerSplitAlpha: 1, splitSizeRatio: 1, screenHeight: 1080 }],
  ['CSGO-cA4U9-hiJwT-Wo9NA-YmTS8-WfH4C', {
    format: 'legacy-v3', style: 6, followRecoil: false, outlineMode: 1, centerDotEnabled: false, tStyleEnabled: false, red: 0,
    green: 255, blue: 14, alpha: 255, gap: 2, length: 2, thickness: 2, dynamicSpreadLimit: 227, splitDistance: 6, innerSplitAlpha: 1,
    outerSplitAlpha: 0.4, splitSizeRatio: 0.3, screenHeight: 960 }],
  ['CSGO-p4NqQ-mV2es-p2UF3-Q9HWe-fVmoE', {
    format: 'legacy-v3', style: 3, followRecoil: false, outlineMode: 1, centerDotEnabled: false, tStyleEnabled: false, red: 0,
    green: 255, blue: 0, alpha: 255, gap: 4, length: 8, thickness: 1, dynamicSpreadLimit: 255, splitDistance: 7, innerSplitAlpha: 1,
    outerSplitAlpha: 0.45, splitSizeRatio: 0.3, screenHeight: 1080 }],
  ['CSGO-hLbCn-69VT6-Bok83-9MOqW-SWzwQ', {
    format: 'legacy-v3', style: 4, followRecoil: false, outlineMode: 0, centerDotEnabled: false, tStyleEnabled: false, red: 50,
    green: 250, blue: 50, alpha: 255, gap: 4, length: 8, thickness: 2, dynamicSpreadLimit: 255, splitDistance: 7, innerSplitAlpha: 1,
    outerSplitAlpha: 0.4, splitSizeRatio: 0.3, screenHeight: 1080 }],
  ['CSGO-G8oAC-RyvWc-Hi3CZ-voSwn-QJbfE', {
    format: 'legacy-v4', style: 8, followRecoil: false, outlineMode: 1, centerDotEnabled: true, tStyleEnabled: false, red: 124,
    green: 57, blue: 57, alpha: 255, gap: 25, length: 7, thickness: 20, dynamicSpreadLimit: 181, splitDistance: 3, innerSplitAlpha: 1,
    outerSplitAlpha: 0.35, splitSizeRatio: 0, screenHeight: 768 }],
  ['CSGO-sP6xU-TSyN9-sZcO5-2D48M-UppkP', {
    format: 'legacy-v4', style: 2, followRecoil: true, centerDotEnabled: true, tStyleEnabled: false, red: 255, green: 0, blue: 0,
    alpha: 255, gap: 0, length: 5, dynamicSpreadLimit: 255, splitDistance: 3, innerSplitAlpha: 1, outerSplitAlpha: 0.3,
    splitSizeRatio: 0, thickness: 1, screenHeight: 768, outlineMode: 0 }],
  ['CSvbPubOq37zTGqtsPTP5QTrp5CB4xFXiKRLfzJsm49ZRe', {
    format: 'cs2-v1', style: 2, followRecoil: false, centerDotEnabled: true, tStyleEnabled: false, outlineMode: 0, red: 255, green: 0,
    blue: 0, alpha: 255, outlineRed: 0, outlineGreen: 0, outlineBlue: 0, outlineAlpha: 255, gap: 0, length: 5, thickness: 1,
    dynamicSpreadLimit: 181, splitDistance: 3, innerSplitAlpha: 1, outerSplitAlpha: 0.35, splitSizeRatio: 0, screenHeight: 768,
    scopeDotScale: 1, scopeDotUseCrosshairColor: false }],
  ['CSoYQNXCQtL5b44fPZKwPPZZCUpsywopyvJW3koh75uFih', {
    format: 'cs2-v1', style: 2, followRecoil: false, centerDotEnabled: true, tStyleEnabled: false, outlineMode: 0, red: 255, green: 0,
    blue: 0, alpha: 255, outlineRed: 0, outlineGreen: 0, outlineBlue: 0, outlineAlpha: 255, gap: 0, length: 5, thickness: 1,
    dynamicSpreadLimit: 181, splitDistance: 3, innerSplitAlpha: 1, outerSplitAlpha: 0.35, splitSizeRatio: 0, screenHeight: 768,
    scopeDotScale: 1, scopeDotUseCrosshairColor: true }],
  ['CSHt3ObzKS3ikGJLRBVrKjPUrhOCikyke53na8cJFtNZKa', {
    format: 'cs2-v1', style: 2, followRecoil: false, centerDotEnabled: true, tStyleEnabled: false, outlineMode: 0, red: 255, green: 0,
    blue: 0, alpha: 255, outlineRed: 0, outlineGreen: 0, outlineBlue: 0, outlineAlpha: 255, gap: 0, length: 5, thickness: 1,
    dynamicSpreadLimit: 181, splitDistance: 3, innerSplitAlpha: 1, outerSplitAlpha: 0.35, splitSizeRatio: 0, screenHeight: 768,
    scopeDotScale: 0.55, scopeDotUseCrosshairColor: true }],
  ['CSAB6Oby2JUDOrBRy4jRcsR6JOQdhbszKF9GuKQGhKVwAc', {
    format: 'cs2-v1', style: 9, followRecoil: true, centerDotEnabled: false, tStyleEnabled: true, outlineMode: 2, red: 10, green: 20,
    blue: 30, alpha: 200, outlineRed: 40, outlineGreen: 50, outlineBlue: 60, outlineAlpha: 128, gap: -7, length: 255, thickness: 12,
    dynamicSpreadLimit: 64, splitDistance: 127, innerSplitAlpha: 0.29, outerSplitAlpha: 0.97, splitSizeRatio: 0.63, screenHeight: 1440,
    scopeDotScale: 2, scopeDotUseCrosshairColor: true }],
];

test('real Counter-Strike codes of every format decode to the settings the game made them from', () => {
  assert.equal(SAMPLES.length, 18);
  for (const [code, settings] of SAMPLES) assert.deepEqual(decodeCrosshairCode(code), settings, code);
});

test('the CS2 and the CS:GO format encode back to the same code', () => {
  let checked = 0;
  for (const [code, settings] of SAMPLES) {
    if (settings.format !== 'cs2-v1' && settings.format !== 'legacy-v1') continue;
    assert.equal(encodeCrosshairCode(settings), code);
    checked += 1;
  }
  assert.equal(checked, 10);
  const far = { ...SAMPLES.at(-1)[1], gap: -3000 };
  assert.deepEqual(decodeCrosshairCode(encodeCrosshairCode(far)), far);
});

test('values past the game\'s limits are clamped the way CS2 clamps them', () => {
  const extreme = decodeCrosshairCode('CS7uw3wMkJBJ4rMDLEaYbyfTJFFPvkLAhOmBFi8zOM6H2d');
  assert.equal(extreme.gap, -3840);
  assert.equal(extreme.screenHeight, 240);
  assert.equal(extreme.thickness, 32);
  assert.equal(extreme.style, 9);
  assert.equal(extreme.scopeDotScale, 2);
  assert.equal(decodeCrosshairCode('CSDfPcMpj4e9NRxx6SGiVoFCHzYRYGmb34WHpbYHy6E6id').gap, 3840);
});

test('a code is found inside pasted text, and other text is refused with a reason', () => {
  const [legacy] = SAMPLES[0];
  const cs2 = SAMPLES.at(-1)[0];
  assert.equal(findCrosshairCode(`apply_crosshair_code ${legacy}`), legacy);
  assert.equal(findCrosshairCode(legacy.replaceAll('-', '')), legacy, 'dashes are optional');
  assert.equal(findCrosshairCode(`  "${cs2}"\n`), cs2);
  for (const text of ['', 'hello', 'CSGO-12345-12345-12345-12345-12345', `${legacy}x`, null]) {
    assert.throws(() => decodeCrosshairCode(text), /not a crosshair code/);
  }
});

test('a damaged code, a match code and an unknown version are refused', () => {
  const cs2 = SAMPLES.at(-1)[0];
  assert.throws(() => decodeCrosshairCode(`${cs2.slice(0, -1)}d`), /checksum/);
  assert.throws(() => decodeCrosshairCode('CSGO-L9spZ-ihuov-cyhtE-kxbqa-FkBAA'), /checksum/, 'a match share code');
  assert.throws(() => decodeCrosshairCode('CSkSCHQKunGr2yPsJr2U3RTd8ycMA2pEs9jWnxK5KjMmWL'), /checksum/);
  for (const code of ['CSGO-eRqP8-AkrwM-3Wsqh-pKDTh-eAPtQ', 'CSuZhVyU8icUwjTjopBSVi6ctEbq5GiOXJBRdC6LNLKaFL', 'CSoQhciXBHZUKAbfexZBeMWFKxkrXL5MLumDLj3JYW4snP']) {
    assert.throws(() => decodeCrosshairCode(code), /newer or unknown/);
  }
});
