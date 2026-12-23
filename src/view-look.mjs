// The view's side of the look settings that need to know who is where: focus on somebody, the highlighted players, what is hidden, the
// feel of the camera, and the passes that change the world (world-style.mjs). view.mjs asks for each at its place in the frame; with a
// look that uses none of them nothing here allocates or draws.
import * as THREE from 'three';
import { BONE_NAMES, BONE_HEIGHTS } from './camera-subject.mjs';
import { feelIsNeutral, worldStyleIsNeutral } from './look-extra.mjs';
import { joltAt, killShakeAt, killZoomAt, sinceKill } from './look-cues.mjs';
import { feelOffset } from './look-feel.mjs';
import { focusDistance, lensBlur } from './look-focus.mjs';
import { createWorldStyle } from './world-style.mjs';

const GUN_IN_HAND = 0.55;   // metres from the eye to the gun, which is drawn over the world and never blurs
const spot = new THREE.Vector3(), ahead = new THREE.Vector3();
const botOf = subject => subject?.startsWith?.('bot:') ? Number(subject.slice(4)) : -1;

/**
 * `runner` is the recorded player's model, `bots` the bots' and `mate()` the runboost teammate's, if there is one. `staged` are the film's
 * actors and whoever stands in for somebody recorded (staged-actors.mjs): modelOf(who), -1 for the player, and `models`, all in the picture.
 */
export function createViewLook({ runner, bots, mate = () => undefined, staged = { modelOf: () => null, models: [] } }) {
  let style;
  const lens = { perDioptre: 0, blades: 0, squeeze: 1, glow: 0, aid: 0 };
  const moment = { take: 0, sinceKill: Infinity };
  const player = { x: 0, y: 0, z: 0, yaw: 0 };
  const actors = [];

  /** Where a subject's body part is, into `spot`: the drawn bone, or that height on somebody standing there. Null when nobody is there. */
  function placeOf(subject, bone, pose) {
    const bot = botOf(subject);
    const actor = staged.modelOf(bot), row = bot >= 0 && !actor ? pose.bots?.[bot] : null;
    if (bot >= 0 && !row && !actor) return null;
    const model = actor ?? (bot >= 0 ? bots[bot] : runner);
    const name = subject === 'weapon' ? 'handR' : bone;
    const node = model?.visible ? model.userData.localActor?.model?.getObjectByName(BONE_NAMES[name]) : null;
    if (node) {
      node.updateWorldMatrix(true, false);
      return spot.setFromMatrixPosition(node.matrixWorld);
    }
    const [x, y, z] = actor?.position.toArray() ?? row ?? [pose.x, pose.y, pose.z];
    return spot.set(x, y + (BONE_HEIGHTS[name] ?? 1.4), z);
  }

  return {
    hides: (look, what) => Boolean(look.hide) && look.hide.split(',').includes(what),
    /** Takes the hidden players off the picture. */
    hidePlayers(look) {
      if (!look.hide) return;
      for (const token of look.hide.split(',')) {
        const who = botOf(token), model = token === 'player' ? runner : bots[who];
        if (model) model.visible = false;
        const actor = token === 'player' || who >= 0 ? staged.modelOf(who) : null;
        if (actor) actor.visible = false;
      }
    },
    /** Turns a camera that has just been put at the player's eyes, by what the look adds to the recorded view. */
    feel(camera, look, pose, scoped) {
      if (!pose.takeFx || feelIsNeutral(look)) return;
      const add = feelOffset(look, pose, { replay: pose.takeFx.replay, film: pose.cameraTime ?? pose.replayTime, scoped });
      if (!add) return;
      const { rotation } = camera;
      rotation.set(THREE.MathUtils.clamp(rotation.x + add.pitch, -1.55, 1.55), rotation.y + add.yaw, rotation.z + add.roll, 'YXZ');
      camera.translateX(add.x);
      camera.translateY(add.y);
      camera.translateZ(add.z);
    },
    /** Shakes any camera by the shots around it. The player's own shots are left out of his own view: that has their recoil. */
    jolt(camera, look, pose, mode) {
      if (!(look.jolt > 0) || !pose.takeFx) return;
      const move = joltAt(pose.shots?.rows, camera.position, pose.replayTime, look.jolt, { own: mode !== 'pov' });
      if (!move) return;
      camera.rotateY(move.yaw);
      camera.rotateX(move.pitch);
      camera.rotateZ(move.roll);
    },
    /** What a kill does to any camera's lens: what the width of the picture is multiplied by. 1 is the lens as it is. */
    punch(look, pose) {
      if (!(look.killZoom > 0) || !pose.takeFx) return 1;
      return killZoomAt(sinceKill(pose.takeFx.kills, look.killCue, pose.cameraTime ?? pose.replayTime), look.killZoom);
    },
    /** Shakes any camera with a kill. Film time, like the flash: a freeze on the kill does not hold the shake. */
    shake(camera, look, pose) {
      if (!(look.killShake > 0) || !pose.takeFx) return;
      const film = pose.cameraTime ?? pose.replayTime, since = sinceKill(pose.takeFx.kills, look.killCue, film);
      const move = killShakeAt(film - since, since, look.killShake);
      if (!move) return;
      camera.rotateY(move.yaw);
      camera.rotateX(move.pitch);
      camera.rotateZ(move.roll);
    },
    /** What the effects on kills and the rain on the lens go by. */
    moment(look, pose, time) {
      moment.take = pose.replayTime ?? time;
      moment.sinceKill = pose.takeFx ? sinceKill(pose.takeFx.kills, look.killCue, pose.cameraTime ?? moment.take) : Infinity;
      return moment;
    },
    /** Metres to the focus plane for this frame; 0 is the middle of the picture. */
    focus(look, pose, camera, firstPerson) {
      return focusDistance(look, subject => {
        if (subject === 'weapon' && firstPerson) return GUN_IN_HAND;
        // From his own eyes there is nothing of the player to be sharp: the plain distance is used.
        if (subject === 'player' && firstPerson) return null;
        const place = placeOf(subject, look.focusBone, pose);
        if (!place) return null;
        camera.getWorldDirection(ahead);
        // Somebody beside or behind the camera has no distance along the view: how far away he is stands in for it.
        const metres = place.sub(camera.position).length();
        return Math.max(0.3, metres * 0.5, place.dot(ahead));
      });
    },
    /** The lens for depth-of-field.mjs. `aid` is the editor's own overlay. */
    lens(look, camera, aid = 0) {
      lens.perDioptre = lensBlur({ strength: look.dof, fstop: look.fstop, halfWidth: Math.tan(camera.fov * Math.PI / 360) * camera.aspect, height: 1080, aspect: camera.aspect });
      lens.blades = look.bokeh === 'round' ? 0 : Number(look.bokeh) || 0;
      lens.squeeze = look.bokehSqueeze || 1;
      lens.glow = look.bokehGlow || 0;
      lens.aid = aid;
      return lens;
    },
    styled: look => !worldStyleIsNeutral(look),
    /** Draws the look's part of the world into the bound surface (world-style.mjs). */
    style(renderer, { scene, camera, source, look, pose, time, sun }) {
      const { cast } = look;
      const chosen = cast === 'focus' ? botOf(look.focusOn) : -1;
      actors.length = 0;
      const mateModel = mate();
      if (runner.visible && (cast === 'all' || cast === 'player' || (cast === 'focus' && chosen < 0))) actors.push(runner);
      if (cast === 'all' && mateModel?.visible) actors.push(mateModel);
      bots.forEach((model, index) => { if (model.visible && (cast === 'all' || cast === 'bots' || index === chosen)) actors.push(model); });
      if (staged.models.length) {
        const own = staged.modelOf(-1), picked = cast === 'focus' ? staged.modelOf(chosen) : null;
        for (const model of staged.models) if (model.visible && (cast === 'all' || cast === 'player' && model === own || cast === 'bots' && model !== own || model === picked)) actors.push(model);
      }
      player.x = pose.x; player.y = pose.y; player.z = pose.z; player.yaw = pose.yaw;
      const { take, sinceKill: since } = this.moment(look, pose, time);
      (style ??= createWorldStyle()).apply(renderer, { scene, camera, source, look, actors, take, film: pose.cameraTime ?? time, cues: pose.takeFx, player, sun, sinceKill: since });
    },
    dispose() { style?.dispose(); style = undefined; },
  };
}
