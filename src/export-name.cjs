// The names of exported files, shared by the page, which makes them, and the main process, which checks them: words as they were typed,
// without what Windows does not allow in a file name.
const LIMIT = 80;
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u007f]/;
const DEVICES = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** The text as a file name without its extension, or '' when nothing of it can be one. */
function cleanExportName(text, limit = LIMIT) {
  const name = String(text ?? '').replace(new RegExp(FORBIDDEN, 'g'), ' ').replace(/\s+/g, ' ').trim().slice(0, limit).replace(/^[. ]+|[. ]+$/g, '');
  return DEVICES.test(name) ? `${name.replace('.', ' ')} clip` : name;
}
/** Whether the main process may write a file of this name. */
const validExportName = name => typeof name === 'string' && name.length > 0 && name.length <= 115 && !FORBIDDEN.test(name) && !DEVICES.test(name) && !/^[. ]|[. ]$/.test(name);

/** A name that says what is in the clip: the map, its kills or its movement, and the day. "mirage 3k 2026-12-22". */
function exportNameFor({ map = '', kills = 0, movement = '', date = new Date() }) {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  const place = String(map).toLowerCase().replace(/^(?:local|csgo|cs2)[-_]/, '').replace(/^(?:de|cs|kz|bhop|surf)_/, '').replace(/[-_]+/g, ' ');
  return cleanExportName([place, kills > 4 ? 'ace' : kills ? `${kills}k` : movement, day].filter(Boolean).join(' ')) || day;
}

module.exports = { cleanExportName, exportNameFor, validExportName };
