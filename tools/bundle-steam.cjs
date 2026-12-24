// Puts src/steam-fetch.cjs and what it uses of the package steam-user into one file, build/steam-fetch.cjs, because the packaged app has no
// node_modules. src/steam-source.cjs starts it as a thread. Run by hand or before packaging: node tools/bundle-steam.cjs
// It prints the packages that are in the file. Each of them must be in THIRD_PARTY_NOTICES.md; tests/steam-source.test.mjs looks.
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'build', 'steam-fetch.cjs');

/** What must be changed so that it works in one file. */
const inOneFile = { name: 'in-one-file', setup(build) {
  // This package reads its key from a file beside it.
  build.onLoad({ filter: /steam-crypto[\\/]index\.js$/ }, ({ path: file }) => {
    const text = fs.readFileSync(file, 'utf8'), from = "require('fs').readFileSync(__dirname + '/system.pem')";
    if (!text.includes(from)) throw new Error(`${file} has changed: ${from} is not in it any more.`);
    return { contents: text.replace(from, () => `Buffer.from(${JSON.stringify(fs.readFileSync(path.join(path.dirname(file), 'system.pem'), 'utf8'))})`), loader: 'js' };
  });
  // src/steam-fetch.cjs unpacks what it gets itself, faster. Without steam-user's way three more packages stay out.
  build.onLoad({ filter: /steam-user[\\/]components[\\/]cdn_compression\.js$/ }, () => ({ contents: '', loader: 'js' }));
} };

/** Writes the file and answers the packages in it: [{ name, version, license, folder }]. Without `target` nothing is written. */
async function bundle(target = out) {
  const { metafile } = await esbuild.build({ entryPoints: [path.join(root, 'src/steam-fetch.cjs')], outfile: target ?? out, write: Boolean(target), absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs',
    target: 'node22', minify: true, legalComments: 'eof', metafile: true, logLevel: 'warning', external: ['electron'], plugins: [inOneFile] });
  const folders = new Set(Object.keys(metafile.inputs).map(file => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0]).filter(Boolean));
  return [...folders].map(folder => {
    const { name, version, license } = JSON.parse(fs.readFileSync(path.join(root, folder, 'package.json'), 'utf8'));
    return { name, version, license, folder };
  }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

module.exports = { bundle };
if (require.main === module) {
  bundle().then(packages => {
    console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
    for (const { name, version, license } of packages) console.log(`  ${name} ${version} ${license}`);
  }, error => { console.error(error); process.exitCode = 1; });
}
