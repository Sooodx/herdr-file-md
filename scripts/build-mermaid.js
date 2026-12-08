// Exact-source patches for beautiful-mermaid 1.1.3 / elkjs 0.11.1.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

function patch(source, anchor, replacement) {
  const matches = source.match(new RegExp(anchor.source, 'g'));
  if (matches?.length !== 1) throw new Error(`Expected exactly one match for ${anchor}`);
  return source.replace(anchor, () => replacement);
}

await build({
  entryPoints: ['scripts/mermaid-entry.js'], bundle: true, format: 'esm', platform: 'neutral',
  conditions: ['import'], target: 'es2020', minify: true, legalComments: 'inline',
  outfile: 'mods/file-enhance-md/beautiful-mermaid.js', logLevel: 'info',
  plugins: [{
    name: 'herdr-elk', setup(b) {
      b.onLoad({ filter: /[\\/]beautiful-mermaid[\\/]dist[\\/]index\.js$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8');
        const adapter = fileURLToPath(new URL('elk-sync.js', import.meta.url));
        return { contents: patch(source, /\/\/ src\/elk-instance\.ts\n[\s\S]*?(?=\/\/ src\/shape-clipping\.ts)/,
          `import { elkLayoutSync } from ${JSON.stringify(adapter)};\n`) };
      });
      b.onLoad({ filter: /[\\/]elkjs[\\/]lib[\\/]elk-worker\.min\.js$/ }, async ({ path }) => {
        let source = await readFile(path, 'utf8');
        // Keep the GWT shim module-local. Herdr's globals must not be mutated.
        source = patch(source, /var \$wnd;[\s\S]*?(?=var \$moduleName)/,
          `var $wnd = { Math, Array, Date, Error, Function,
            setTimeout(fn, delay) { if (delay === 0) fn(); else throw new Error('ELK requested an async timer'); },
            clearTimeout() {} };
          `);
        // Inherited Object.prototype.toString is read-only in the Herdr realm.
        source = patch(source, /_\.toString=function\(\)\{return this\.Ib\(\)\};/,
          `Object.defineProperty(_, 'toString', { value: function() { return this.Ib(); }, writable: true, configurable: true, enumerable: true });`);
        // Always choose the local dispatcher, not the browser worker branch.
        source = patch(source, /if\(typeof document===Yve&&typeof self!==Yve\)\{[^}]+\}else if\(typeof module!==Yve&&module\.exports\)\{[^}]+\}\);module\.exports=\{'default':j,Worker:j\}\}/,
          'module.exports = j;');
        source = patch(source, /this\.postMessage=function\(a\)\{setTimeout\(function\(\)\{c\.dispatcher\.saveDispatch\(\{data:a\}\)\},0\)\}/,
          'this.postMessage = function(a) { c.dispatcher.saveDispatch({data:a}); }');
        return { contents: source };
      });
    },
  }],
});

const licenses = [
  ['beautiful-mermaid 1.1.3 (MIT)', 'beautiful-mermaid/LICENSE'],
  ['entities 7.0.1 (BSD-2-Clause)', 'entities/LICENSE'],
  ['elkjs 0.11.1 (EPL-2.0) — Copyright (c) 2017 Kiel University and others.\nSource: https://www.npmjs.com/package/elkjs/v/0.11.1\nLocal changes are applied by scripts/build-mermaid.js and scripts/elk-sync.js.', 'elkjs/LICENSE.md'],
];
await writeFile('mods/file-enhance-md/THIRD-PARTY-NOTICES.txt', (await Promise.all(licenses.map(async ([title, path]) =>
  `${title}\n${'='.repeat(60)}\n${await readFile(`node_modules/${path}`, 'utf8')}`))).join('\n\n'));
