// CS2 buy-menu prices keyed by armory slot.
//
// Only the slots that ship in the installed Counter-Strike map packs have an entry here:
// 0, 1, 12, 32-90 (62 slots, matching the 34 guns, 22 knives and 6 grenades in every pack).
// A slot with no installed model has no real price, so the lookup returns null instead of
// making one up. Strings that name a slot are accepted because buy rows read `data-slot`.
//
// Prices are the real Counter-Strike 2 values from weapons.vdata, checked 2026-12-14 with the
// buy-menu tables at cs2.mgame.gg (last checked 2026-12-07), strikeistan.com (2026-11-01) and
// replaydojo.com (client 2000935, 2026-10-22). A few CS:GO prices were higher (M4A4 $3100,
// FAMAS $2050, MP7/MP5-SD $1500, PP-Bizon $1400); this table follows the current game.
// Knives cannot be bought in CS2: the player always carries one, so every knife is $0.
//
// Keep this table keyed by the stable armory slot IDs, not by name. Saved takes and pack
// manifests reference the slots directly.
export const ARMORY_PRICES = Object.freeze({
  // Rifles and sniper rifles.
  0: 2700, // AK-47
  43: 4750, // AWP
  51: 2900, // M4A4
  52: 2900, // M4A1-S
  53: 1800, // Galil AR
  54: 1950, // FAMAS
  55: 3000, // SG 553
  56: 3300, // AUG
  57: 1700, // SSG 08
  58: 5000, // G3SG1
  59: 5000, // SCAR-20

  // Pistols.
  1: 200, // Glock-18
  32: 300, // P250
  44: 700, // Desert Eagle
  45: 200, // USP-S
  46: 500, // Five-SeveN
  47: 500, // Tec-9
  48: 500, // CZ75-Auto
  49: 200, // P2000
  50: 600, // R8 Revolver
  71: 300, // Dual Berettas

  // SMGs.
  60: 1250, // MP9
  61: 1050, // MAC-10
  62: 1400, // MP7
  63: 1400, // MP5-SD
  64: 1200, // UMP-45
  65: 2350, // P90
  66: 1300, // PP-Bizon

  // Shotguns and machine guns.
  67: 1050, // Nova
  68: 2000, // XM1014
  69: 1100, // Sawed-Off
  70: 1300, // MAG-7
  72: 5200, // M249
  73: 1700, // Negev

  // Grenades.
  37: 300, // HE Grenade
  38: 200, // Flashbang
  39: 300, // Smoke Grenade
  40: 400, // Molotov
  41: 500, // Incendiary Grenade
  42: 50, // Decoy Grenade

  // Knives: carried by default, never purchased.
  12: 0, // Karambit
  33: 0, // M9 Bayonet
  34: 0, // T Default Knife
  35: 0, // CT Default Knife
  36: 0, // Butterfly Knife
  74: 0, // Bayonet
  75: 0, // Flip Knife
  76: 0, // Gut Knife
  77: 0, // Huntsman Knife
  78: 0, // Falchion Knife
  79: 0, // Bowie Knife
  80: 0, // Shadow Daggers
  81: 0, // Ursus Knife
  82: 0, // Navaja Knife
  83: 0, // Stiletto Knife
  84: 0, // Talon Knife
  85: 0, // Classic Knife
  86: 0, // Paracord Knife
  87: 0, // Survival Knife
  88: 0, // Nomad Knife
  89: 0, // Skeleton Knife
  90: 0, // Kukri Knife
});

function slotKey(slot) {
  if (typeof slot === 'number') return Number.isInteger(slot) ? slot : null;
  if (typeof slot === 'string' && /^\d+$/.test(slot.trim())) return Number(slot);
  return null;
}

/**
 * Returns the real CS2 buy price for an installed armory slot, or null when the slot has no
 * installed model/price. Numeric strings such as `"51"` are accepted; every other value is null.
 */
export function getArmoryPrice(slot) {
  const key = slotKey(slot);
  if (key == null || !Object.hasOwn(ARMORY_PRICES, key)) return null;
  return ARMORY_PRICES[key];
}

/**
 * Formats the price for a buy row, for example `$2700`. Returns null for an unknown slot so
 * callers can render an empty price cell instead of a made-up cost.
 */
export function getArmoryPriceLabel(slot) {
  const price = getArmoryPrice(slot);
  return price == null ? null : `$${price}`;
}
