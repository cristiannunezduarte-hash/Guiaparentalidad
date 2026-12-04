// Empaqueta public/ dentro del Worker (src/assets.gen.js).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
const out = {};
for (const f of readdirSync('public')) {
  const ext = f.split('.').pop();
  if (types[ext]) out['/' + f] = { type: types[ext], body: readFileSync('public/' + f, 'utf8') };
}
writeFileSync('src/assets.gen.js', 'export default ' + JSON.stringify(out) + ';\n');
console.log('assets:', Object.keys(out).join(', '));
