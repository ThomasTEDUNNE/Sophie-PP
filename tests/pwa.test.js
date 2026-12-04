import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('PWA autonome avec icônes PNG et portée locale',()=>{const m=JSON.parse(read('public/manifest.webmanifest'));assert.equal(m.display,'standalone');assert.equal(m.scope,'./');assert.equal(m.theme_color,'#176275');assert.deepEqual(m.icons.map(i=>i.sizes),['192x192','512x512']);assert.match(read('index.html'),/rel="manifest"/);assert.match(read('src/main.ts'),/serviceWorker.register/);});
test('service worker limité aux fichiers statiques, aucun appel IA en cache',()=>{const s=read('scripts/build-pwa.mjs');assert.match(s,/req.method!=='GET'/);assert.match(s,/url.origin!==self.location.origin/);assert.match(s,/!allowed.has\(url.href\)/);assert.doesNotMatch(s,/cache\.put\(/);assert.match(s,/sophie-pp-/);});
