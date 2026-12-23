// More than one film of the same take: a short cut beside the long one, another camera, another look. `film.versions` is undefined until
// used; then it lists every version in order, [{ name, edit }], and the one being worked on has no `edit`: it is the film itself. The others
// lie there as the take saves them (take-edit.mjs), so a version is everything the editor changes about a take. Pure functions that answer
// the changed parts of the film for the editor's edit(), so switching is a step like any other.
import { editFromFilm, filmFromEdit } from './film-model.mjs';

export const VERSION_LIMIT = 12;
export const VERSION_NAME_LENGTH = 32;
export const cleanVersionName = name => typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, VERSION_NAME_LENGTH) : '';

const NONE = Object.freeze([Object.freeze({ name: 'Version 1' })]);
/** [{ name, edit }] with the one on screen without an edit; one row for a film that has no others. */
export const versionsOf = film => film.versions ?? NONE;
export const versionIndex = film => versionsOf(film).findIndex(row => !row.edit);
const packed = film => editFromFilm({ ...film, versions: undefined });
export function freeVersionName(film, base = 'Version') {
  const names = new Set(versionsOf(film).map(row => row.name));
  if (base !== 'Version' && !names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Leaves the film as it is under its name and goes on with a copy called `name`, or null when there are enough. */
export function addVersion(film, name = freeVersionName(film)) {
  const rows = versionsOf(film);
  if (rows.length >= VERSION_LIMIT) return null;
  return { versions: [...rows.map(row => row.edit ? row : { name: row.name, edit: packed(film) }), { name: cleanVersionName(name) || freeVersionName(film) }] };
}
/** Every part of version `index` in place of the film's, or null when it is on already. */
export function switchVersion(film, index) {
  const rows = versionsOf(film), chosen = rows[index];
  if (!chosen?.edit) return null;
  return { ...filmFromEdit(chosen.edit), versions: rows.map(row => row === chosen ? { name: row.name } : row.edit ? row : { name: row.name, edit: packed(film) }) };
}
export function renameVersion(film, index, name) {
  const clean = cleanVersionName(name), rows = versionsOf(film);
  if (!clean || !rows[index] || rows[index].name === clean) return null;
  return { versions: rows.map((row, i) => i === index ? { ...row, name: clean } : row) };
}
/** Without version `index`. The one on screen gives way to the one before it. */
export function dropVersion(film, index) {
  const rows = versionsOf(film);
  if (rows.length < 2 || !rows[index]) return null;
  const change = rows[index].edit ? {} : switchVersion(film, index ? index - 1 : 1);
  const left = (change.versions ?? rows).filter((_, i) => i !== index);
  return { ...change, versions: left.length > 1 ? left : undefined };
}
