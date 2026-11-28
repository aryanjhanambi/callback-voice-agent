import {mkdir, readFile, writeFile} from 'node:fs/promises';

const file = (path) => new URL(path, import.meta.url);
const paths = [
  ['/', 'index.html', 'text/html'],
  ['/style.css', 'style.css', 'text/css'],
  ['/app.js', 'app.js', 'text/javascript'],
  ['/vault.js', 'vault.js', 'text/javascript'],
  ['/speech.js', 'speech.js', 'text/javascript'],
  ['/workflow.js', 'workflow.js', 'text/javascript'],
];
const assets = await Promise.all(paths.map(async ([route, name, type]) => [
  route, [type, await readFile(file('web/' + name), 'utf8')],
]));
const mascot = await readFile(file('web/mic-mascot.png'));
const worker = await readFile(file('src/worker.js'), 'utf8');
const embeddedMascot = JSON.stringify(mascot.toString('base64'));
const imageAsset = `assets.set('/mic-mascot.png', ['image/png', Uint8Array.from(atob(${embeddedMascot}), (character) => character.charCodeAt(0))]);\n`;
await mkdir(file('dist/server/'), {recursive: true});
await mkdir(file('dist/.openai/'), {recursive: true});
await writeFile(file('dist/server/index.js'), 'const assets = new Map(' + JSON.stringify(assets) + ');\n' + imageAsset + worker);
await writeFile(file('dist/.openai/hosting.json'), await readFile(file('.openai/hosting.json')));
