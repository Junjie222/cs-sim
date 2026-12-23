// File > Discard take in the editor after a recording: asks once more on the item itself, then the take and the copy kept under Recent takes go.
const ASK_MS = 4000;

/** Moves the automatically kept copy `name` to the Recycle Bin. False when there was none. */
export async function removeKeptTake(api, name) {
  if (!api || !name) return false;
  const { rows } = await api.list(true);
  const row = rows.find(entry => entry.recent && entry.name === name);
  if (!row) return false;
  await api.remove(row.id);
  return true;
}

/** A button that has to be pressed twice. `ask` is its text in between, and a menu it is in stays open for the second press. */
export function pressTwice(button, ask, run, { onAsk = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const text = button.textContent;
  let timer = null;
  const reset = () => { clearTimer(timer); timer = null; button.textContent = text; };
  button.addEventListener('click', event => {
    if (timer !== null) { reset(); run(); return; }
    event?.stopPropagation();
    button.textContent = ask;
    onAsk();
    timer = setTimer(reset, ASK_MS);
  });
  button.addEventListener('blur', () => { if (timer !== null) reset(); });
  return reset;
}
