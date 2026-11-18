const weaponFiles = ['viewmodel.glb', 'weapon.glb', 'model.glb'];
const assets = [
  { key: 'scene', label: 'Haven scene', names: ['haven.glb'], folders: ['haven'], folderNames: ['scene.glb', 'map.glb'], preparedPath: /\/packs\/(?:haven-\d{8}\/)?maps\/triad\/scene\.glb$/ },
  { key: 'manifest', label: 'Haven manifest', names: ['haven.scene.json', 'haven.json'], folders: ['haven'], folderNames: ['scene.json', 'scene.scene.json', 'manifest.json', 'map.scene.json'] },
  { key: 'vandal', label: 'Vandal model', names: ['vandal.glb'], folders: ['vandal'], folderNames: weaponFiles, preparedPath: /\/source-pov\/weapons\/ak\.glb$/ },
  { key: 'sheriff', label: 'Sheriff model', names: ['sheriff.glb', 'sherif.glb'], folders: ['sheriff', 'sherif'], folderNames: weaponFiles, preparedPath: /\/source-pov\/weapons\/revolver\.glb$/ },
];

export function resolveHavenPack(files) {
  const matches = new Map(assets.map(({ key }) => [key, []]));
  for (const file of files) {
    const name = file.name.toLowerCase();
    const path = `/${(file.webkitRelativePath ?? '').toLowerCase().replaceAll('\\', '/')}`;
    const parent = path.split('/').at(-2);
    const asset = assets.find(({ names, folders, folderNames, preparedPath }) =>
      names.includes(name) || (folders.includes(parent) && folderNames.includes(name)) ||
      preparedPath?.test(path));
    if (asset) matches.get(asset.key).push(file);
  }

  const result = { missing: [], ambiguous: [] };
  for (const { key, label } of assets) {
    const candidates = matches.get(key);
    result[key] = candidates.length === 1 ? candidates[0] : null;
    if (candidates.length === 0) result.missing.push(label);
    if (candidates.length > 1) result.ambiguous.push(label);
  }
  return result;
}
