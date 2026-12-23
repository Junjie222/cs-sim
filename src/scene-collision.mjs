// Collision geometry carried by a map scene. Converters that know the game's own collision (tools/csgo) put it into
// scene.glb as nodes marked { "collision": "only" }: brushes, displacements and prop hulls, never drawn. They are taken out
// of the drawn scene here and collision is built from them instead of from what is drawn. Scenes without them are untouched.
import { Group } from 'three';

/** Moves the collision-only nodes out of `scene` into a group of their own; undefined when it has none. */
export function takeSceneCollision(scene) {
  scene.updateMatrixWorld(true);
  const nodes = [];
  scene.traverse(node => { if (node.userData?.collision === 'only') nodes.push(node); });
  if (!nodes.length) return undefined;
  const group = new Group();
  group.name = 'collision';
  // `attach` keeps each node where it stands, whatever it was parented to.
  for (const node of nodes) group.attach(node);
  return group;
}
