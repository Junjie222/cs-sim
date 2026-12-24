// Every text in the shipped code: what stands between quotes in a script, without the comments. esbuild prints each file in one fixed
// form first (a division always has spaces around it), so a short reader is enough.
import { readdirSync, readFileSync } from 'node:fs';
import { transform } from 'esbuild';

const root = new URL('../', import.meta.url);
export const readShipped = file => readFileSync(new URL(file, root), 'utf8').replace(/^\uFEFF/, '');

/** The scripts of src/, with the Tauri ones. */
export const shippedScripts = () => readdirSync(new URL('src/', root), { recursive: true }).map(file => `src/${file.replaceAll('\\', '/')}`)
  .filter(file => /\.[cm]js$/.test(file));

/** The strings of printed code `text`; the parts of a template come one by one. */
function stringsOf(text) {
  const found = [];
  const templates = []; // the depth of braces in each open ${ }
  let at = 0, depth = 0;
  const quoted = end => {
    let value = '';
    for (at += 1; at < text.length && text[at] !== end; at += 1) {
      if (end === '`' && text[at] === '$' && text[at + 1] === '{') { found.push(value); templates.push(depth); at += 2; return; }
      if (text[at] === '\\') at += 1;
      value += text[at];
    }
    at += 1;
    found.push(value);
  };
  while (at < text.length) {
    const char = text[at];
    if (char === '/' && text[at + 1] === '/') at = (text.indexOf('\n', at) + 1) || text.length;
    else if (char === '/' && text[at + 1] === '*') at = text.indexOf('*/', at + 2) + 2;
    else if (char === '"' || char === "'" || char === '`') quoted(char);
    else if (char === '/' && !(text[at - 1] === ' ' && /[ =]/.test(text[at + 1]))) {
      for (let group = false; ;) {
        at += 1;
        if (text[at] === '\\') at += 1;
        else if (text[at] === '[') group = true;
        else if (text[at] === ']') group = false;
        else if (text[at] === '/' && !group) break;
        else if (text[at] === '\n' || at >= text.length) throw new Error(`Not a regular expression: ${text.slice(at - 60, at)}`);
      }
      at += 1;
    } else if (char === '{') { depth += 1; at += 1; }
    else if (char === '}' && templates.at(-1) === depth) { templates.pop(); quoted('`'); }
    else { if (char === '}') depth -= 1; at += 1; }
  }
  return found;
}

/** The strings of one script, except the names of the modules it uses. */
export async function scriptStrings(file) {
  const { code } = await transform(readShipped(file), { loader: 'js', charset: 'utf8', legalComments: 'none' });
  return stringsOf(code.replace(/^((?:import|export)\b[^;"]*?(?:from )?)"[^"\n]*";$/gm, '$1"";').replace(/\b(require|import)\("[^"\n]*"\)/g, '$1("")'));
}

/** The texts and attribute values of the page, without its comments. */
export const pageTexts = () => [...readShipped('index.html').replace(/<!--[\s\S]*?-->/g, '').matchAll(/"([^"]*)"|>([^<>]+)</g)].map(match => (match[1] ?? match[2]).trim()).filter(Boolean);
