import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');
function setup(text=''){
  const start=source.indexOf('const savedMatieres = ref'),end=source.indexOf('const loadModels = async');
  const extraction=source.slice(source.indexOf('// --- LOGIQUE 1 :'),source.indexOf('// --- LOGIQUE 2 :'));
  const ctx=vm.createContext({ref:value=>({value}),Set,alert:()=>{},nextTick:()=>{},rawText:{value:text},parsedData:{value:[]},manualRows:{value:[]},showExtractedData:{value:false},analysisResult:{value:null},isManualMode:{value:false}});
  vm.runInContext(source.slice(start,end)+extraction+'\nObject.assign(globalThis,{savedMatieres,savedIgnored,savedSpecialites,clearMemory,forgetRow,updateSpecialiteMemory,extractData,prepareManualMode,validateManualMode,extractDataWithMemory});',ctx);
  return ctx;
}
const bulletin='E. P. S.\nM. FICTIF\n12,5\nTravail sérieux et régulier tout au long du trimestre.\nMathématiques\nDes efforts réguliers et un travail de qualité.';
test('découpe automatique originale et spécialité mémorisée',()=>{const c=setup(bulletin);c.savedSpecialites.value.add('Mathématiques');c.extractData();assert.deepEqual(Array.from(c.parsedData.value,x=>[x.matiere,x.isSpecialite]),[['E. P. S.',false],['Mathématiques',true]]);});
test('découpe manuelle : garder, catégoriser, réunir et mémoriser',()=>{const c=setup('Mathématiques\nBon trimestre.\nIl faut poursuivre les efforts régulièrement.\nTexte inutile');c.prepareManualMode();c.manualRows.value[1].type='appreciation';c.manualRows.value[3].checked=false;c.savedSpecialites.value.add('Mathématiques');c.validateManualMode();assert.equal(c.parsedData.value[0].appreciation,'Bon trimestre. Il faut poursuivre les efforts régulièrement.');assert.equal(c.parsedData.value[0].isSpecialite,true);assert.ok(c.savedIgnored.value.has('Texte inutile'));assert.ok(c.savedMatieres.value.has('Mathématiques'));});
test('mémoire de classe réutilisée sur le bulletin suivant',()=>{const c=setup(bulletin);c.extractData();c.parsedData.value[1].isSpecialite=true;c.updateSpecialiteMemory(c.parsedData.value[1]);c.savedMatieres.value.add('Mathématiques');c.savedIgnored.value.add('Texte inutile');c.rawText.value='Mathématiques\nTexte inutile\nUn ensemble satisfaisant et des progrès réguliers.';c.extractDataWithMemory();assert.equal(c.parsedData.value.length,1);assert.equal(c.parsedData.value[0].isSpecialite,true);assert.doesNotMatch(c.parsedData.value[0].appreciation,/Texte inutile/);c.clearMemory();assert.equal(c.savedSpecialites.value.size,0);assert.equal(c.parsedData.value[0].isSpecialite,false);});
test('interface Vue conserve tous les points de contrôle de la version fournie',()=>{for(const token of ['@click="extractData"','@click="prepareManualMode"','@click="extractDataWithMemory"','@click="validateManualMode"','@click="clearMemory"','v-model="item.isSpecialite"','@change="updateSpecialiteMemory(item)"','@click="nextStudent"','@click="downloadPDF"','v-model="customInstructions"','v-model="customAppreciation"','@click="copyAppreciation"','v-model="row.checked"','v-model="row.type"'])assert.ok(source.includes(token),token);});

test('configuration rétractable : conserve le formulaire et toutes ses valeurs',()=>{for(const token of ['@click="toggleConfiguration"','aria-controls="configuration-body"','v-show="!configCollapsed"','sophie.pp.config.collapsed','v-model="apiKey"','v-model="selectedModel"'])assert.ok(source.includes(token),token);});
test('restitution : copie latérale, modes et mentions conservés',()=>{for(const token of ['class="appreciation-editor"','@click="copyAppreciation"','v-model="typeAnalyse"','Mode Élève','Mode Classe',"addMention('Félicitations du conseil de classe.')","addMention('Encouragements du conseil de classe.')","row.status === 'Positif'","row.status === 'Négatif'"])assert.ok(source.includes(token),token);});
