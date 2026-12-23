// Ready-made ways of holding the camera: how much it moves and how quickly. "Custom" is anything the two sliders say besides these.
export const HANDHELD_STYLES = Object.freeze({
  off: { name: 'Off', handheld: 0, handheldPace: 1 },
  subtle: { name: 'Subtle', handheld: 0.15, handheldPace: 0.8 },
  floaty: { name: 'Floaty', handheld: 0.5, handheldPace: 0.45 },
  action: { name: 'Action', handheld: 0.5, handheldPace: 1.7 },
  bodycam: { name: 'Bodycam', handheld: 0.9, handheldPace: 1.25 },
});
/** The style these two values are, or 'custom'. Without any shake the pace says nothing. */
export const handheldStyle = ({ handheld, handheldPace = 1 }) => Object.keys(HANDHELD_STYLES).find(id => {
  const style = HANDHELD_STYLES[id];
  return Math.abs(style.handheld - handheld) < 0.005 && (!style.handheld || Math.abs(style.handheldPace - handheldPace) < 0.026);
}) ?? 'custom';
