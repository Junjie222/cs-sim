import { HE, FLASH, SMOKE, MOLOTOV, INCENDIARY, DECOY } from './utility.mjs';

// The local equipment library has classic icons alongside the HUD's numbered variants.
const icons = new Map([
  [HE, 'hegrenade'],
  [FLASH, 'flashbang'],
  [SMOKE, 'smokegrenade'],
  [MOLOTOV, 'molotov'],
  [INCENDIARY, 'incgrenade'],
  [DECOY, 'decoy'],
]);

export function grenadeBuyIcon(slot) {
  const id = icons.get(slot);
  return id && `assets/scaleform/equipment/${id}.svg`;
}
