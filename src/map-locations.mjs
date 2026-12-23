// What a map pack says about its own places (source-sites/sites.json): bomb sites, the areas bots hold on maps without
// them, spawns, start points, hostage, rescue and buy zones, deathmatch spawns and Valve's names for each area.
//
// tools/cs2/extract-map-zones.py reads them out of the game's own map files. Every part is optional: a part that is
// missing or damaged is left out and the rest still loads, so packs made before a part existed work as they did.
import { formatCalloutName } from './scaleform-hud.mjs';

export const MAP_LOCATIONS_LIMIT = 256 * 1024;
const UNITS_PER_METER = 1 / 0.0254;
const IDENTIFIER = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SITE_IDS = 'abc';
const PLACE_LIMIT = 2048;

const plainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
const isPoint = p => plainObject(p) && [p.x, p.y, p.z].every(value => finite(value, 10000));
const isVector = (values, length, limit) => Array.isArray(values) && values.length === length && values.every(value => finite(value, limit));
const isBox = box => plainObject(box) && isVector(box.min, 3, 10000) && isVector(box.max, 3, 10000);
const isName = name => typeof name === 'string' && name.trim().length > 0 && name.length <= 80;
const list = (rows, limit, valid) => Array.isArray(rows) && rows.length > 0 && rows.length <= limit && rows.every(valid);

const point = ({ x, y, z }) => ({ x, y, z });
const pose = ({ x, y, z, yaw }) => ({ x, y, z, yaw: finite(yaw, 2 * Math.PI) ? yaw : 0 });
const box = ({ min, max }) => ({ min: [...min], max: [...max] });

/** The usable parts of a sites.json document. Empty when it belongs to another revision of the scene. */
export function parseMapLocations(document, sceneSha256) {
  if (!plainObject(document) || (sceneSha256 && document.scene !== sceneSha256)) return {};
  const { sites, objectives, checkpoints, teams, hostages, rescue, buy, deathmatch, places } = document;
  const locations = {};
  const lettered = rows => list(rows, SITE_IDS.length, (row, index) => isPoint(row) && row.id === SITE_IDS[index]);
  if (lettered(sites)) {
    locations.sites = sites.map(site => ({ id: site.id, name: `${site.id.toUpperCase()} Site`, ...point(site),
      ...(isBox(site.box) && { box: box(site.box) }) }));
  } else if (lettered(objectives) && objectives.every(row => isName(row.name))) {
    locations.objectives = objectives.map(row => ({ id: row.id, name: row.name, kind: row.kind === 'hostage' ? 'hostage' : 'area', ...point(row) }));
  }
  if (list(checkpoints, 12, row => isPoint(row) && typeof row.id === 'string' && row.id.length <= 60 && IDENTIFIER.test(row.id) && isName(row.name)) &&
      new Set(checkpoints.map(row => row.id)).size === checkpoints.length) {
    locations.checkpoints = checkpoints.map(row => ({ id: row.id, name: row.name, ...point(row) }));
  }
  if (plainObject(teams) && ['t', 'ct'].every(side => list(teams[side], 12, row => isPoint(row) && finite(row.yaw, 2 * Math.PI)) && teams[side].length >= 5)) {
    locations.teams = { t: teams.t.map(pose), ct: teams.ct.map(pose) };
  }
  if (list(hostages, 32, isPoint)) locations.hostages = hostages.map(pose);
  if (list(rescue, 16, isBox)) locations.rescue = rescue.map(box);
  if (plainObject(buy)) {
    const zones = Object.fromEntries(['t', 'ct'].filter(side => list(buy[side], 16, isBox)).map(side => [side, buy[side].map(box)]));
    if (Object.keys(zones).length) locations.buy = zones;
  }
  if (list(deathmatch, 256, isPoint)) locations.deathmatch = deathmatch.map(pose);
  if (list(places, PLACE_LIMIT, place => plainObject(place) && isName(place.name) &&
      (isVector(place.box, 6, 1e6) || list(place.planes, 64, plane => isVector(plane, 4, 1e6))))) {
    locations.places = places.map(({ name, box: bounds, planes }) => bounds ? { name, box: [...bounds] } : { name, planes: planes.map(plane => [...plane]) });
  }
  return locations;
}

const insideHull = (planes, x, y, z) => {
  for (let i = 0; i < planes.length; i += 1) {
    const plane = planes[i];
    if (plane[0] * x + plane[1] * y + plane[2] * z > plane[3] + 1e-3) return false;
  }
  return true;
};

/**
 * Returns a function that names the place a position (scene metres) is in, or gives '' outside every place.
 * CS2 maps mark their places with hulls: the first one that holds the point wins, as in the game. CS:GO names the areas of
 * its nav mesh, whose boxes overlap on stairs and between floors: there the highest floor under the point wins.
 */
export function createPlaceFinder(places) {
  if (!places?.length) return () => '';
  const rows = places.map(place => ({ ...place, label: formatCalloutName(place.name) }));
  return position => {
    const x = position.z * UNITS_PER_METER, y = position.x * UNITS_PER_METER, z = position.y * UNITS_PER_METER;
    let label = '', floor = -Infinity;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i], bounds = row.box;
      if (!bounds) {
        if (insideHull(row.planes, x, y, z)) return row.label;
      } else if (bounds[2] > floor && x >= bounds[0] && x <= bounds[3] && y >= bounds[1] && y <= bounds[4] && z >= bounds[2] && z <= bounds[5]) {
        label = row.label;
        floor = bounds[2];
      }
    }
    return label;
  };
}

/** Puts a pack's places on the loaded course. A course keeps only what its pack has, so callers can fall back. */
export function attachMapLocations(course, { sites, objectives, hostages, rescue, buy, deathmatch, places } = {}) {
  if (sites) course.sites = sites;
  if (objectives) course.objectives = objectives;
  if (hostages || rescue || buy) course.zones = { hostages: hostages ?? [], rescue: rescue ?? [], buy: { t: buy?.t ?? [], ct: buy?.ct ?? [] } };
  if (deathmatch) course.deathmatch = deathmatch;
  if (places) course.placeAt = createPlaceFinder(places);
  return course;
}
