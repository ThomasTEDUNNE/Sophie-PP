import {readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
const dist='dist';
const svg=await readFile(join(dist,'sophie-logo.svg'),'utf8');
const embedded=svg.match(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/);
if(!embedded)throw Error('Logo SOPHIE absent');
const source=Buffer.from(embedded[1],'base64');
for(const size of [192,512]){
  await sharp(source).recomb([[.88,.12,0],[.49,.51,0],[0,.18,.82]]).resize(size,size,{fit:'contain',background:'#176275'}).png().toFile(join(dist,'icon-'+size+'.png'));
}
async function walk(dir,prefix=''){
  const files=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const relative=prefix+entry.name;
    if(entry.isDirectory())files.push(...await walk(join(dir,entry.name),relative+'/'));
    else if(entry.name!=='sw.js'&&!entry.name.endsWith('.map'))files.push(relative);
  }
  return files;
}
const assets=(await walk(dist)).sort();
const hash=createHash('sha256');
for(const asset of assets)hash.update(asset).update(await readFile(join(dist,asset)));
const version=hash.digest('hex').slice(0,16);
const worker = [
  "'use strict';",
  'const CACHE = '+JSON.stringify('sophie-pp-'+version)+';',
  'const ASSETS = '+JSON.stringify(assets)+';',
  "const absolute = path => new URL(path,self.registration.scope).href;",
  "const allowed = new Set(ASSETS.map(absolute));",
  "self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS.map(absolute)))));",
  "self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('sophie-pp-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));",
  "self.addEventListener('fetch',event=>{const req=event.request,url=new URL(req.url);if(req.method!=='GET'||url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;",
  "if(req.mode==='navigate'&&(url.pathname===new URL(self.registration.scope).pathname||url.pathname===new URL('index.html',self.registration.scope).pathname)){event.respondWith(fetch(req).catch(()=>caches.open(CACHE).then(cache=>cache.match(absolute('index.html'))).then(response=>response||Response.error())));return;}",
  "if(!allowed.has(url.href))return;event.respondWith(caches.open(CACHE).then(cache=>cache.match(req)).then(response=>response||fetch(req)));});"
].join('\n')+'\n';
await writeFile(join(dist,'sw.js'),worker);
console.log('PWA générée : '+assets.length+' fichiers statiques, version '+version);
