// "Discard" on the screen after a recording: asks once more on the button itself, then the take and the copy kept under Recent takes go.
const ASK_MS = 4000;

/** Moves the automatically kept copy `name` to the Recycle Bin. False when there was none. */
export async function removeKeptTake(api, name) {
  if (!api || !name) return false;
  const { rows } = await api.list();
  const row = rows.find(entry => entry.recent && entry.name === name);
  if (!row) return false;
  await api.remove(row.id);
  return true;
}

/** A button that has to be pressed twice. `ask` is its text in between. */
export function pressTwice(button, ask, run, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const text = button.textContent;
  let timer = null;
  const reset = () => { clearTimer(timer); timer = null; button.textContent = text; };
  button.addEventListener('click', () => {
    if (timer !== null) { reset(); run(); return; }
    button.textContent = ask;
    timer = setTimer(reset, ASK_MS);
  });
  button.addEventListener('blur', () => { if (timer !== null) reset(); });
  return reset;
}
