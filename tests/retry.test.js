import {test} from 'node:test';
import assert from 'node:assert/strict';
import {retryUnavailable} from '../src/retry.js';
const err=status=>Object.assign(new Error('HTTP '+status),{status});
test('succès immédiat : un seul appel',async()=>{let calls=0;assert.equal(await retryUnavailable(async()=>{calls++;return 'ok';},{wait:()=>assert.fail('attente inattendue')}),'ok');assert.equal(calls,1);});
test('deux 503 : 2 puis 5 secondes, compte à rebours exact et succès',async()=>{let calls=0;const progress=[],waits=[];const result=await retryUnavailable(async()=>{if(++calls<3)throw err(503);return 'ok';},{onProgress:p=>progress.push(p),wait:async ms=>waits.push(ms)});assert.equal(result,'ok');assert.equal(calls,3);assert.deepEqual(waits,[1000,1000,1000,1000,1000,1000,1000]);assert.deepEqual(progress.filter(p=>p.phase==='waiting').map(p=>[p.attempt,p.remaining]),[[1,2],[1,1],[2,5],[2,4],[2,3],[2,2],[2,1]]);assert.deepEqual(progress.filter(p=>p.phase==='request').map(p=>p.attempt),[1,2,3]);});
test('trois 503 : pas de quatrième tentative',async()=>{let calls=0;await assert.rejects(retryUnavailable(async()=>{calls++;throw err(503);},{wait:async()=>{}}),e=>e.status===503);assert.equal(calls,3);});
test('429, 401, 400 ou erreur de format : aucune relance automatique',async()=>{for(const status of [429,401,400,undefined]){let calls=0;await assert.rejects(retryUnavailable(async()=>{calls++;throw err(status);},{wait:()=>assert.fail('attente inattendue')}));assert.equal(calls,1);}});
test('annulation pendant le délai : aucun nouvel appel',async()=>{const controller=new AbortController();let calls=0;await assert.rejects(retryUnavailable(async()=>{calls++;throw err(503);},{signal:controller.signal,wait:async()=>controller.abort()}),/Interrompu/);assert.equal(calls,1);});
