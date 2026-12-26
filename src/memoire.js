// Mémoire de classe conservée sur l'appareil : uniquement des noms de matières.
// Ni appréciation, ni texte ignoré, ni nom d'élève ou de professeur, ni clé.
const KEY = 'sophie.pp.classe';
const FIELDS = ['matieres', 'specialites', 'exclues'];
const clean = list => [...(list || [])].filter(x => typeof x === 'string' && x.trim() && x.length <= 60);

export function loadClassMemory(storage = globalThis.localStorage) {
  let saved = {};
  try { saved = JSON.parse(storage.getItem(KEY)) || {}; } catch {}
  return Object.fromEntries(FIELDS.map(f => [f, new Set(Array.isArray(saved[f]) ? clean(saved[f]) : [])]));
}

export function saveClassMemory(memory, storage = globalThis.localStorage) {
  try {
    const data = Object.fromEntries(FIELDS.map(f => [f, clean(memory[f])]));
    if (FIELDS.some(f => data[f].length)) storage.setItem(KEY, JSON.stringify(data));
    else storage.removeItem(KEY);
  } catch {}
}
