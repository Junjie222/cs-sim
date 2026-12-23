// Flying with weight: the camera picks up speed and rolls to a stop instead of starting and stopping with the keys, and a jerky hand on
// the mouse is evened out. `amount` 0 leaves the input alone; 1 takes about a second to get going.
const AXES = ['forward', 'right', 'up', 'roll', 'boost'];
const STILL = 1e-3;

export function createGlide() {
  let amount = 0;
  const speed = { forward: 0, right: 0, up: 0, roll: 0, boost: 1 };
  // The part of the mouse's movement that has not reached the camera yet.
  let lookX = 0, lookY = 0;
  function stop() {
    speed.forward = speed.right = speed.up = speed.roll = lookX = lookY = 0;
    speed.boost = 1;
  }
  return {
    get amount() { return amount; },
    set amount(next) { amount = Math.min(1, Math.max(0, Number(next) || 0)); if (!amount) stop(); },
    stop,
    /** Changes the input of one step (editor-camera.mjs stepFreeCamera) in place. */
    apply(input, dt) {
      if (!amount) return input;
      const part = 1 - Math.exp(-Math.min(0.5, Math.max(0, dt)) / (0.02 + 0.33 * amount * amount));
      // Boost and precision change the speed, so they glide like the rest and are folded into the axes.
      const goal = { forward: input.forward, right: input.right, up: input.up, roll: input.roll, boost: input.fast ? 2.6 : input.slow ? 0.3 : 1 };
      for (const axis of AXES) { speed[axis] += (goal[axis] - speed[axis]) * part; if (Math.abs(speed[axis]) < STILL && goal[axis] === 0) speed[axis] = 0; }
      input.fast = true;
      input.slow = false;
      const unit = speed.boost / 2.6;
      for (const axis of ['forward', 'right', 'up']) input[axis] = speed[axis] * unit;
      input.roll = speed.roll;
      // The mouse loses nothing: what is held back now arrives over the next steps.
      lookX += input.lookX;
      lookY += input.lookY;
      const look = 1 - Math.exp(-dt / (0.005 + 0.12 * amount));
      input.lookX = lookX * look;
      input.lookY = lookY * look;
      lookX -= input.lookX;
      lookY -= input.lookY;
      if (Math.abs(lookX) + Math.abs(lookY) < 1e-5) { input.lookX += lookX; input.lookY += lookY; lookX = lookY = 0; }
      return input;
    },
  };
}
