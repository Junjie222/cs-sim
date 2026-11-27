import { Group, Matrix4, Quaternion, Vector3 } from 'three';

function localTransform(position = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1]) {
  return new Matrix4().compose(new Vector3(position[0], position[2], position[1]).multiplyScalar(.01),
    new Quaternion(rotation[0], rotation[2], rotation[1], -rotation[3]).normalize(), new Vector3(scale[0], scale[2], scale[1]));
}

/** Resolve a native socket or its reference bone, then apply the per-view component transform. */
export function mountCosmeticPart(parent, part, model, boneName = name => name) {
  const exact = parent.getObjectByName(boneName(part.socket));
  const fallback = part.referenceBone ?? (part.socket === 'L_WeaponPointSocket' ? 'L_WeaponPoint' : undefined);
  const joint = exact ?? (fallback && parent.getObjectByName(boneName(fallback)));
  if (!joint) return null;
  const holder = new Group();
  holder.name = 'DirectorMountedPart';
  holder.matrixAutoUpdate = false;
  if (!exact && part.referenceBone) holder.matrix.copy(localTransform(part.referenceTranslation, part.referenceRotation, part.referenceScale));
  holder.matrix.multiply(localTransform(part.translation, part.rotation, part.scale));
  holder.matrixWorldNeedsUpdate = true;
  holder.add(model);
  joint.add(holder);
  return holder;
}

/** The GLB's Skeleton node converts export axes. Socket TRS is already in the arm rig's local basis. */
export function nativeComponentModel(model) {
  const basis = model.getObjectByName('Skeleton');
  if (!basis?.isBone) return model;
  basis.updateWorldMatrix(true, false);
  const holder = new Group();
  holder.matrixAutoUpdate = false;
  holder.matrix.copy(basis.matrixWorld).invert();
  holder.matrixWorldNeedsUpdate = true;
  holder.add(model);
  return holder;
}

const partBone = (component, name) => `DirectorPart_${component.length}_${component}_${name}`;

/** Keep identical bone names on independently animated components from colliding in the mixer. */
export function nameCosmeticPart(model, component) {
  if (!component) return;
  model.userData.directorMeleeComponent = component;
  model.traverse(node => { if (node.isBone) node.name = partBone(component, node.name); });
}

export function cosmeticClipComponents(main, primaryComponent, armParts = []) {
  const components = new Map();
  if (primaryComponent) components.set(primaryComponent, { model: main });
  for (const branch of [main, ...armParts]) branch.traverse(node => {
    const component = node.userData.directorMeleeComponent;
    if (component) components.set(component, { model: node, boneName: name => partBone(component, name) });
  });
  return components;
}
