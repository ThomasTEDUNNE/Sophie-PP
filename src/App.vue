<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PROVIDERS, autoConnect, analyze } from './personalAI.js';
import { DEFAULT_PROMPT, resolveStoredPrompt } from './core.js';
import { retryUnavailable } from './retry.js';
import { classifyBulletin, buildPairs, maskStudent } from './decoupe.js';
import { loadClassMemory, saveClassMemory } from './memoire.js';

// --- CONFIGURATION PAR DÉFAUT DU PROMPT ---
const defaultInstructions = DEFAULT_PROMPT;

const rawText = ref('');
// Préférence d'affichage uniquement : aucun bulletin ni clé n'est stocké.
const configCollapsed = ref(false);
try {
  const saved = localStorage.getItem('sophie.pp.config.collapsed');
  configCollapsed.value = saved === null ? window.matchMedia('(max-width: 780px)').matches : saved === '1';
} catch {}
const toggleConfiguration = () => {
  configCollapsed.value = !configCollapsed.value;
  try { localStorage.setItem('sophie.pp.config.collapsed', configCollapsed.value ? '1' : '0'); } catch {}
};
// Configuration IA commune SOPHIE : clés uniquement en mémoire.
const provider = ref('gemini');
const apiKey = ref('');
const selectedModel = ref('');
const modelsList = ref([]);
const isFetchingModels = ref(false);
const showKey = ref(false);
const aiStatus = ref('');
const aiError = ref(false);
const aiProvider = computed(() => PROVIDERS.find(p => p.id === provider.value));
const customInstructions = ref(defaultInstructions);
try {
  const storedPrompt = localStorage.getItem('gemini_prompt');
  customInstructions.value = resolveStoredPrompt(storedPrompt);
  if (storedPrompt !== null && storedPrompt !== customInstructions.value) localStorage.setItem('gemini_prompt', customInstructions.value);
  localStorage.removeItem('gemini_api_key');
  localStorage.removeItem('gemini_selected_model');
} catch {}
watch(customInstructions, value => { try { localStorage.setItem('gemini_prompt', value); } catch {} });
let connectController;
let connectSequence = 0;
const resetConnection = () => {
  connectSequence++;
  connectController?.abort();
  isFetchingModels.value = false;
  selectedModel.value = '';
  modelsList.value = [];
  aiStatus.value = '';
  aiError.value = false;
};
watch(apiKey, resetConnection, { flush: 'sync' });
watch(provider, () => { apiKey.value = ''; showKey.value = false; resetConnection(); }, { flush: 'sync' });
const forgetKey = () => { apiKey.value = ''; showKey.value = false; resetConnection(); };
// Deux étapes explicites : saisir la clé, puis lancer la connexion.
const connectedModel = ref('');
const connectionToast = ref(false);
let toastTimer;
const modelOverride = computed(() => !!selectedModel.value && selectedModel.value !== connectedModel.value);
watch(apiKey, () => { connectedModel.value=''; connectionToast.value=false; clearTimeout(toastTimer); }, {flush:'sync'});
const installHelp = ref(null);
const installed = ref(window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
const offline = ref(!navigator.onLine);
let deferredInstall = null;
const captureInstall = event => { event.preventDefault(); deferredInstall=event; };
const markInstalled = () => { installed.value=true; deferredInstall=null; installHelp.value?.close(); };
const refreshNetwork = () => { offline.value=!navigator.onLine; };
const installApp = async () => {
  if(!deferredInstall){installHelp.value?.showModal();return;}
  const event=deferredInstall;deferredInstall=null;
  try { await event.prompt(); const choice=await event.userChoice; if(choice.outcome==='accepted') installed.value=true; }
  catch { installHelp.value?.showModal(); }
};
onMounted(() => {
  window.addEventListener('beforeinstallprompt',captureInstall);
  window.addEventListener('appinstalled',markInstalled);
  window.addEventListener('online',refreshNetwork);
  window.addEventListener('offline',refreshNetwork);
});
onBeforeUnmount(() => {
  clearTimeout(toastTimer);connectController?.abort();analysisController?.abort();
  window.removeEventListener('beforeinstallprompt',captureInstall);
  window.removeEventListener('appinstalled',markInstalled);
  window.removeEventListener('online',refreshNetwork);
  window.removeEventListener('offline',refreshNetwork);
});
const typeAnalyse = ref('Élève');
const targetName = ref('');
const appreciationStyle = ref('Détaillée');

const parsedData = ref([]);
const showExtractedData = ref(false); // Contrôle l'affichage du tableau de vérification
const analysisResult = ref(null);
const customAppreciation = ref('');
const loading = ref(false);
const analysisProgress = ref(null);
const analysisFailure = ref('');
let analysisController;
watch(parsedData, () => { if (!loading.value) { analysisProgress.value=null; analysisFailure.value=''; } }, {deep:true});
watch(rawText, () => { if (!loading.value) { analysisProgress.value=null; analysisFailure.value=''; } });
const analysisButtonLabel = computed(() => {
  if (!loading.value) return analysisFailure.value ? 'Relancer l’analyse IA' : 'Lancer l’analyse IA';
  const p = analysisProgress.value;
  return p?.phase === 'waiting' ? 'Relance dans '+p.remaining+' s…' : 'Analyse '+(p?.attempt || 1)+'/3…';
});

// États pour le Mode Manuel
const isManualMode = ref(false);
const manualRows = ref([]);


// --- MÉMOIRE DE CLASSE (Persiste entre les élèves) ---
const savedMatieres = ref(new Set());
const savedIgnored = ref(new Set());
const savedSpecialites = ref(new Set()); // NOUVEAU : Mémoire des spés

const clearMemory = () => {
  savedMatieres.value.clear();
  savedIgnored.value.clear();
  savedSpecialites.value.clear(); // On vide aussi les spés
  parsedData.value.forEach(item => { item.isSpecialite = false; });
  manualRows.value.forEach(row => { row.memorized = false; });
  alert("Mémoire des matières et spécialités effacée ! Prêt pour une nouvelle classe.");
};
const forgetRow = (row) => {
  row.memorized = false;
  savedMatieres.value.delete(row.text);
  savedIgnored.value.delete(row.text);
  savedSpecialites.value.delete(row.text);
};

// NOUVELLE FONCTION : Met à jour la mémoire quand on clique sur une case
const updateSpecialiteMemory = (item) => {
  if (item.isSpecialite) {
    savedSpecialites.value.add(item.matiere);
  } else {
    savedSpecialites.value.delete(item.matiere);
  }
  parsedData.value.forEach(other => { if (other.matiere === item.matiere) other.isSpecialite = item.isSpecialite; });
};

const loadModels = async () => {
  if (isFetchingModels.value || loading.value || !apiKey.value.trim()) return;
  resetConnection();
  connectedModel.value=''; connectionToast.value=false; clearTimeout(toastTimer);
  const seq = connectSequence;
  const controller = new AbortController();
  connectController = controller;
  isFetchingModels.value = true;
  try {
    const result = await autoConnect({provider:provider.value,key:apiKey.value.trim(),model:''},controller.signal,
      message => { if(seq===connectSequence) aiStatus.value=message; });
    if(seq!==connectSequence) return;
    modelsList.value = result.models;
    selectedModel.value = result.model;
    connectedModel.value = result.model;
    aiStatus.value = 'IA connectée';
    connectionToast.value = true;
    toastTimer = setTimeout(() => { connectionToast.value = false; }, 4500);
  } catch (error) {
    if(seq===connectSequence){aiStatus.value=error.message;aiError.value=true;}
  } finally {
    if(seq===connectSequence){isFetchingModels.value=false;connectController=undefined;}
  }
};

// L'envoi du bulletin reste déclenché uniquement par le bouton d'analyse.
// --- LOGIQUE 1 : EXTRACTION & ANONYMISATION (AUTOMATIQUE DE BASE) ---
const extractData = () => {
  const text = rawText.value.trim();
  if (!text) {
    alert("Veuillez entrer du texte contenant un tableau.");
    return;
  }

  let lines = text.split('\n')
                  .map(line => line.trim())
                  .filter(line => line && (!/^\d+$/.test(line) || /[a-zA-Z]/.test(line)));

  const attributes = [];
  const validPairs = [];

  lines.forEach(line => {
      if (/^M\.|^Mme/.test(line)) {
          attributes.push("NOM");
      } else if (/[a-zA-Z]/.test(line) && line.length <= 20) {
          attributes.push("MATIERE");
      } else if (/[a-zA-Z]/.test(line) && line.length > 20) {
          attributes.push("APPRECIATION");
      } else {
          attributes.push("AUTRE");
      }
  });

  let i = 0;
  while (i < lines.length) {
      if (attributes[i] === "MATIERE") {
          let matiere = lines[i];
          let j = i + 1;

          while (j < lines.length && attributes[j] !== "MATIERE") {
              if (attributes[j] === "APPRECIATION") {
                  
                  if (
                    matiere.endsWith('*') || 
                    lines[j].includes("Le service ne sera pas imprimé") ||
                    lines[j].includes("Tout réduire / Tout déployer")
                  ) {
                      // Ignoré
                  } else {
                      // Correction EMC : On cible au moins 2 lettres après le titre civil
                      let anonymizedApp = lines[j].replace(/(M\.|Mme)\s+[A-ZÀ-ÖØ-Þ\-\']{2,}/g, '[PROFESSEUR]');
                      validPairs.push({ matiere: matiere, appreciation: anonymizedApp, isSpecialite: savedSpecialites.value.has(matiere) });
                  }
                  
              }
              j++;
          }
          i = j;
      } else {
          i++;
      }
  }

  parsedData.value = validPairs;
  showExtractedData.value = true;
  analysisResult.value = null;
// Défilement fluide vers la section de validation
  nextTick(() => {
    const section = document.getElementById('validation-section');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
};

// --- LOGIQUE 1B : PRÉ-TRI ET PRÉPARATION (MANUEL) ---
const prepareManualMode = () => {
  const text = rawText.value.trim();
  if (!text) { alert("Veuillez entrer du texte."); return; }

  let lines = text.split('\n').map(line => line.trim());
  let processedRows = [];

  lines.forEach(line => {
    if (!line) return;

    if (/^\d+(?:[.,]\d+)?$/.test(line) && !/[a-zA-Z]/.test(line)) return;
    if (line.includes('*')) return;

    // Correction EMC : Exclusion sécurisée
    if (/^(M\.|Mme|Mlle)\s+[A-Z]{2,}/.test(line) || 
        line.includes("Le service ne sera pas imprimé") || 
        line.includes("Tout réduire")) {
      return; 
    }

    let cleanText = line.replace(/(^|\s)(M\.|Mme|Mlle)\s+[A-ZÀ-ÖØ-Þ\-\']{2,}/g, '$1[PROFESSEUR]');

    let guessedType = cleanText.length <= 25 ? 'matiere' : 'appreciation';
    let isChecked = true;
    let isMemorized = false;

    if (savedMatieres.value.has(cleanText)) {
      guessedType = 'matiere';
      isChecked = true;
      isMemorized = true;
    } else if (savedIgnored.value.has(cleanText)) {
      isChecked = false;
      isMemorized = true;
    }

    processedRows.push({
      text: cleanText,
      type: guessedType,
      checked: isChecked,
      memorized: isMemorized
    });
  });

  if (processedRows.length === 0) {
    alert("Aucune donnée valide n'a pu être extraite.");
    return;
  }

  manualRows.value = processedRows;
  isManualMode.value = true;
  showExtractedData.value = false;
};

// --- LOGIQUE 1C : RECONSTRUCTION ET SAUVEGARDE EN MÉMOIRE ---
const validateManualMode = () => {
  const validPairs = [];
  let currentMatiere = "Matière inconnue";

  manualRows.value.forEach(row => {
    if (!row.checked) {
      savedIgnored.value.add(row.text);
      savedMatieres.value.delete(row.text);
      return;
    }

    savedIgnored.value.delete(row.text);
    if (row.type === 'matiere') {
      savedMatieres.value.add(row.text);
      currentMatiere = row.text;
    } else if (row.type === 'appreciation') {
      savedMatieres.value.delete(row.text);
      if (validPairs.length > 0 && validPairs[validPairs.length - 1].matiere === currentMatiere) {
        validPairs[validPairs.length - 1].appreciation += " " + row.text;
      } else {
        validPairs.push({
          matiere: currentMatiere,
          appreciation: row.text,
          isSpecialite: savedSpecialites.value.has(currentMatiere)
        });
      }
    }
  });

  parsedData.value = validPairs;
  showExtractedData.value = true;
  analysisResult.value = null;
  isManualMode.value = false; 
  nextTick(() => {
    const section = document.getElementById('validation-section');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
};

// --- LOGIQUE 1D : EXTRACTION AUTOMATIQUE (VIA MÉMOIRE MANUELLE) ---
const extractDataWithMemory = () => {
  const text = rawText.value.trim();
  if (!text) { alert("Veuillez entrer du texte."); return; }

  let lines = text.split('\n').map(line => line.trim());
  const validPairs = [];
  let currentMatiere = "Matière inconnue";

  lines.forEach(line => {
    if (!line) return;

    if (/^\d+(?:[.,]\d+)?$/.test(line) && !/[a-zA-Z]/.test(line)) return;
    if (line.includes('*')) return;
    if (/^(M\.|Mme|Mlle)\s+[A-Z]{2,}/.test(line) || 
        line.includes("Le service ne sera pas imprimé") || 
        line.includes("Tout réduire")) {
      return; 
    }

    let cleanText = line.replace(/(^|\s)(M\.|Mme|Mlle)\s+[A-ZÀ-ÖØ-Þ\-\']{2,}/g, '$1[PROFESSEUR]');

    if (savedIgnored.value.has(cleanText)) return;

    let type = cleanText.length <= 25 ? 'matiere' : 'appreciation';
    if (savedMatieres.value.has(cleanText)) {
      type = 'matiere';
    }

    if (type === 'matiere') {
      currentMatiere = cleanText;
    } else {
      if (validPairs.length > 0 && validPairs[validPairs.length - 1].matiere === currentMatiere) {
        validPairs[validPairs.length - 1].appreciation += " " + cleanText;
      } else {
        validPairs.push({
          matiere: currentMatiere,
          appreciation: cleanText,
          isSpecialite: savedSpecialites.value.has(currentMatiere)
        });
      }
    }
  });

  if (validPairs.length === 0) {
    alert("Aucune donnée n'a pu être extraite.");
    return;
  }

  parsedData.value = validPairs;
  showExtractedData.value = true;
  analysisResult.value = null;

  nextTick(() => {
    const section = document.getElementById('validation-section');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
};

// --- LOGIQUE 2 : APPEL API GEMINI ---
const runGeminiAnalysis = async () => {
  if (loading.value || isFetchingModels.value || !parsedData.value.length || offline.value) return;
  if (!apiKey.value.trim()) { alert('Veuillez renseigner votre clé API.'); return; }
  if (!selectedModel.value) await loadModels();
  if (!selectedModel.value || loading.value || offline.value) return;
  loading.value = true;
  analysisFailure.value = '';
  analysisProgress.value = null;
  const controller = new AbortController();
  analysisController = controller;
  try {
    const data = parsedData.value.map(item => ({matiere:item.matiere,appreciation:maskedAppreciation(item),isSpecialite:!!item.isSpecialite}));
    const config = {provider:provider.value,key:apiKey.value.trim(),model:selectedModel.value};
    const mode = typeAnalyse.value, prompt = customInstructions.value;
    analysisResult.value = await retryUnavailable(
      () => analyze(config,data,mode,prompt,controller.signal),
      {signal:controller.signal,onProgress: progress => { analysisProgress.value = progress; }}
    );
    updateAppreciationText();
    showExtractedData.value = false;
    connectionToast.value = false; // Ne pas masquer la barre d'export
    nextTick(() => document.getElementById('result-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  } catch (error) {
    if (!controller.signal.aborted) {
      if (error?.status === 503) {
        analysisFailure.value = 'Le service IA reste temporairement indisponible après trois tentatives. Vos données sont conservées. Patientez quelques instants, puis cliquez de nouveau sur « Relancer l’analyse IA ».';
      } else {
        analysisFailure.value = 'Erreur d’analyse : ' + error.message;
      }
    }
  } finally {
    analysisProgress.value = null;
    analysisController = undefined;
    loading.value = false;
  }
};

const updateAppreciationText = () => {
  if (!analysisResult.value) return;
  customAppreciation.value = appreciationStyle.value === 'Détaillée'
    ? analysisResult.value.appreciation_detaillee
    : analysisResult.value.appreciation_synthetique;
};

const addMention = (mention) => {
  if (!customAppreciation.value.includes(mention)) {
    customAppreciation.value = `${customAppreciation.value.trim()} ${mention}`;
  }
};

// --- BÊTA : NOUVELLE DÉCOUPE, À COMPARER AVEC LA VERSION STABLE ---
// Désactivée par défaut. Tout ce bloc est indépendant de la découpe stable, mémoire comprise.
const beta = ref(false);
try { beta.value = localStorage.getItem('sophie.pp.beta') === '1'; } catch {}
const storedMemory = loadClassMemory(); // Noms de matières seulement
const betaMatieres = ref(storedMemory.matieres);
const betaIgnored = ref(new Set());
const betaExcluded = ref(storedMemory.exclues);
const betaSpecialites = ref(storedMemory.specialites);
watch([betaMatieres, betaSpecialites, betaExcluded], () => saveClassMemory({
  matieres: betaMatieres.value, specialites: betaSpecialites.value, exclues: betaExcluded.value
}), { deep: true });
const hasBetaMemory = computed(() => [betaMatieres, betaIgnored, betaExcluded, betaSpecialites].some(m => m.value.size > 0));

const clearMemoryBeta = () => {
  for (const memory of [betaMatieres, betaIgnored, betaExcluded, betaSpecialites]) memory.value.clear();
  parsedData.value.forEach(item => { item.isSpecialite = false; });
  manualRows.value.forEach(row => { row.memorized = false; });
  alert('Mémoire de la découpe bêta effacée ! Prêt pour une nouvelle classe.');
};
const forgetRowBeta = (row) => {
  row.memorized = false;
  for (const memory of [betaMatieres, betaIgnored, betaExcluded, betaSpecialites]) memory.value.delete(row.text);
};
const updateSpecialiteMemoryBeta = (item) => {
  if (item.isSpecialite) betaSpecialites.value.add(item.matiere);
  else betaSpecialites.value.delete(item.matiere);
};

const missingSubjects = ref([]);
const discardedTexts = ref([]);

const classifyRawText = () => {
  if (!rawText.value.trim()) { alert('Veuillez coller le texte du bulletin.'); return null; }
  const rows = classifyBulletin(rawText.value, {
    matieres: betaMatieres.value, ignored: betaIgnored.value, excluded: betaExcluded.value
  });
  if (!rows.length) { alert("Aucune donnée valide n'a pu être extraite."); return null; }
  return rows;
};

const showPairs = (rows) => {
  const { pairs, missing } = buildPairs(rows, betaSpecialites.value);
  if (!pairs.length) return false;
  parsedData.value = pairs;
  missingSubjects.value = missing;
  // Seuls les textes écartés sans décision du professeur sont à signaler.
  discardedTexts.value = [...new Set(rows.filter(r => !r.checked && !r.memorized && !r.silent).map(r => r.text))];
  isManualMode.value = false;
  showExtractedData.value = true;
  analysisResult.value = null;
  nextTick(() => {
    document.getElementById('validation-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  return true;
};

const openCorrection = (rows) => {
  manualRows.value = rows;
  isManualMode.value = true;
  showExtractedData.value = false;
};

const extractDataBeta = () => {
  const rows = classifyRawText();
  // Structure non reconnue : on propose directement la correction plutôt qu'un résultat vide.
  if (rows && !showPairs(rows)) {
    openCorrection(rows);
    if (!rows.some(r => r.type === 'appreciation')) alert('Les matières sont reconnues, mais ce bulletin ne contient aucune appréciation.');
  }
};

// --- BÊTA : CORRECTION MANUELLE ---
const prepareManualModeBeta = () => {
  const rows = classifyRawText();
  if (rows) openCorrection(rows);
};

// --- BÊTA : VALIDATION ET MÉMOIRE DE CLASSE ---
const validateManualModeBeta = () => {
  const rows = manualRows.value.map(row => ({ ...row, doubt: false }));
  if (!buildPairs(rows).pairs.length) { alert('Indiquez au moins une matière et son appréciation.'); return; }
  rows.forEach(row => {
    for (const memory of [betaMatieres, betaIgnored, betaExcluded]) memory.value.delete(row.text);
  });
  rows.forEach(row => {
    if (row.type === 'matiere') (row.checked ? betaMatieres : betaExcluded).value.add(row.text);
    else if (!row.checked) betaIgnored.value.add(row.text);
    row.memorized = row.type === 'matiere' || !row.checked;
  });
  showPairs(rows);
};

// Le nom saisi est masqué dans l'aperçu et dans les données envoyées à l'IA.
const maskedAppreciation = (item) => !beta.value || typeAnalyse.value === 'Classe' ? item.appreciation : maskStudent(item.appreciation, targetName.value);

// Bascule stable / bêta : le texte collé est conservé et redécoupé pour comparer.
const toggleBeta = () => {
  if (loading.value) return;
  if (analysisResult.value && !confirm('Changer de découpe effacera l’analyse affichée. Le texte collé est conservé. Continuer ?')) return;
  const recut = parsedData.value.length > 0 || isManualMode.value;
  beta.value = !beta.value;
  try { localStorage.setItem('sophie.pp.beta', beta.value ? '1' : '0'); } catch {}
  parsedData.value = [];
  manualRows.value = [];
  missingSubjects.value = [];
  discardedTexts.value = [];
  analysisResult.value = null;
  customAppreciation.value = '';
  isManualMode.value = false;
  if (recut && rawText.value.trim()) (beta.value ? extractDataBeta : extractData)();
};

// --- LOGIQUE 3 : PRÉVISUALISATION MATRICE ---
const tablePreview = computed(() => {
  if (!analysisResult.value) return [];
  
  const res = analysisResult.value;
  const posMats = (res.positives || []).map(x => x.matiere.toLowerCase().trim());
  const negMats = (res.negatives || []).map(x => x.matiere.toLowerCase().trim());
  
  const alertes = res.alertes || {};
  const bav = (alertes.bavardages || []).map(m => m.toLowerCase().trim());
  const cpt = (alertes.probleme_comportement || []).map(m => m.toLowerCase().trim());
  const trv = (alertes.alerte_travail || []).map(m => m.toLowerCase().trim());
  const enc = (alertes.encouragements || []).map(m => m.toLowerCase().trim());
  const fel = (alertes.felicitations || []).map(m => m.toLowerCase().trim());

  return parsedData.value.map(item => {
    const matNorm = item.matiere.toLowerCase().trim();
    let status = 'Neutre';
    if (posMats.includes(matNorm)) status = 'Positif';
    else if (negMats.includes(matNorm)) status = 'Négatif';

    return {
      ...item,
      status,
      bav: bav.includes(matNorm) ? 'X' : '',
      cpt: cpt.includes(matNorm) ? 'X' : '',
      trv: trv.includes(matNorm) ? 'X' : '',
      enc: enc.includes(matNorm) ? 'X' : '',
      fel: fel.includes(matNorm) ? 'X' : '',
    };
  });
});

// Ajoute cette variable avec tes autres refs (vers le début)
const isCopied = ref(false);

// --- NOUVELLE FONCTION : COPIER L'APPRÉCIATION ---
const copyAppreciation = async () => {
  if (!customAppreciation.value) return;
  try {
    await navigator.clipboard.writeText(customAppreciation.value);
    isCopied.value = true;
    setTimeout(() => { isCopied.value = false; }, 2000); // Remet le bouton à la normale après 2s
  } catch (err) {
    console.error('Erreur lors de la copie :', err);
    alert("Impossible de copier le texte.");
  }
};

// --- NOUVELLES FONCTIONS : RESET PROMPT ET ÉLÈVE SUIVANT ---
const resetPrompt = () => {
  if(confirm("Voulez-vous vraiment remettre les consignes par défaut ?")) {
    customInstructions.value = defaultInstructions;
  }
};

const nextStudent = () => {
  if(loading.value) return;
  manualRows.value = [];
  rawText.value = '';
  parsedData.value = [];
  analysisResult.value = null;
  customAppreciation.value = '';
  targetName.value = '';
  showExtractedData.value = false;
  isManualMode.value = false;
  window.scrollTo({ top: 0, behavior: 'smooth' }); // Remonte en haut de la page
};

// --- LOGIQUE 4 MISE À JOUR : EXPORT PDF AVEC GRAPHIQUE ---
const downloadPDF = () => {
  try {
    const doc = new jsPDF();
    const name = targetName.value.trim() || (typeAnalyse.value === 'Classe' ? 'La Classe' : 'L\'élève');
    
    // 1. En-tête
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text(`Bilan des Appréciations - ${typeAnalyse.value} : ${name}`, 105, 15, { align: 'center' });
    
    // 2. Appréciation Générale (Choisie)
    doc.setFontSize(12);
    doc.text('Appréciation Générale :', 14, 28);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    
    // Découpage automatique du texte pour ne pas déborder du PDF
    const splitAppreciation = doc.splitTextToSize(customAppreciation.value, 182);
    doc.text(splitAppreciation, 14, 35);
    
    let currentY = 35 + (splitAppreciation.length * 6) + 10;

    // 3. GÉNÉRATION DU GRAPHIQUE DE SYNTHÈSE (Barres horizontales)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('Synthèse globale (Nombre de matières) :', 14, currentY);
    currentY += 8;

    const stats = { positif: 0, neutre: 0, negatif: 0 };
    tablePreview.value.forEach(row => {
      if (row.status === 'Positif') stats.positif++;
      else if (row.status === 'Négatif') stats.negatif++;
      else stats.neutre++;
    });

    const totalMats = stats.positif + stats.neutre + stats.negatif; // Calcul du total
    const maxVal = Math.max(stats.positif, stats.neutre, stats.negatif, 1);
    const barMaxWidth = 100;

    const drawBar = (label, value, color, yPos) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text(`${label}`, 14, yPos + 4);
      
      doc.setFillColor(...color);
      const barWidth = (value / maxVal) * barMaxWidth;
      doc.rect(45, yPos, barWidth || 1, 6, 'F');
    };

    // Suppression des émojis et ajout du format X/X
    drawBar(`Positifs (${stats.positif}/${totalMats})`, stats.positif, [46, 204, 113], currentY);
    drawBar(`Neutres (${stats.neutre}/${totalMats})`, stats.neutre, [189, 195, 199], currentY + 10);
    drawBar(`Négatifs (${stats.negatif}/${totalMats})`, stats.negatif, [231, 76, 60], currentY + 20);

    currentY += 35;

    // 4. Tableau Détaillé
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('Détail des Appréciations par Matière :', 14, currentY);

    const headers = [['Matière', 'Appréciation initiale', 'Bav', 'Cpt', 'Trv', 'Enc', 'Fel']];
    const rows = tablePreview.value.map(item => [
      item.matiere,
      item.appreciation,
      item.bav ? 'X' : '', // On remplace la croix rouge X par un 'X' simple pour le PDF
      item.cpt ? 'X' : '',
      item.trv ? 'X' : '',
      item.enc ? 'X' : '',
      item.fel ? 'X' : ''
    ]);

    autoTable(doc, {
      startY: currentY + 5,
      head: headers,
      body: rows,
      theme: 'grid',
      styles: { fontSize: 8, font: 'helvetica' },
      headStyles: { fillColor: [23, 98, 117] },
      columnStyles: {
        0: { cellWidth: 35 },
        1: { cellWidth: 110 },
        2: { halign: 'center' },
        3: { halign: 'center' },
        4: { halign: 'center' },
        5: { halign: 'center' },
        6: { halign: 'center' },
      },
      didParseCell: function (data) {
        if (data.section === 'body' && data.column.index === 0) {
          const rowData = tablePreview.value[data.row.index];
          if (rowData.status === 'Positif') {
            data.cell.styles.fillColor = [204, 255, 204];
          } else if (rowData.status === 'Négatif') {
            data.cell.styles.fillColor = [255, 204, 204];
          }
        }
      }
    });

    const finalYTable = doc.lastAutoTable.finalY + 10;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.text('* Légende : Bav = Bavardages | Cpt = Comportement | Trv = Alerte Travail | Enc = Encouragements | Fel = Félicitations', 14, finalYTable);

    doc.save(`bilan_${typeAnalyse.value.toLowerCase()}_${name.replace(/\s+/g, '_')}.pdf`);
  } catch (error) {
    console.error("Erreur lors de la génération du PDF :", error);
    alert("Une erreur est survenue lors de la création du PDF. Vérifiez la console.");
  }
};

const resetAll = () => {
  if(loading.value) return;
  if(!confirm('Effacer le bulletin en cours ? La mémoire de classe reste disponible.')) return;
  isManualMode.value = false;
  manualRows.value = [];
  rawText.value = '';
  parsedData.value = [];
  analysisResult.value = null;
  customAppreciation.value = '';
  targetName.value = '';
  showExtractedData.value = false;
};
</script>

<template>
  <div class="app-container">
    <header class="app-banner">
      <img src="/sophie-logo.svg" alt="Logo SOPHIE" class="app-logo" />
      <div class="banner-copy"><h1>SOPHIE PP</h1><p>Système Optimisé Pour Harmoniser les Interactions Éducatives</p></div><div class="banner-meta"><span>PROFESSEUR PRINCIPAL · V0.3.10</span><nav class="banner-links" aria-label="Aide et installation"><button type="button" role="switch" :aria-checked="beta" @click="toggleBeta" :disabled="loading" class="beta-switch" :class="{ active: beta }" title="Essayer la nouvelle découpe ou revenir à la version stable">Bêta {{ beta ? 'activée' : 'désactivée' }}</button><button v-if="!installed" @click="installApp" class="banner-install">Installer</button><a href="https://drive.google.com/file/d/1XOz-qY7tRsDpbQAs8dUwY10certqZkrK/view?usp=sharing" target="_blank" rel="noopener noreferrer">Guide d’utilisation</a><a href="mailto:thomas.te-dunne@ac-poitiers.fr">Assistance</a></nav></div>
    </header>
    <div v-if="offline" class="offline-notice" role="status">Mode hors connexion : la découpe et les outils locaux restent disponibles. La connexion IA nécessite Internet.</div>
    <Transition name="connection-toast"><div v-if="connectionToast" class="connected-toast" role="status"><span class="connection-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></span><div><strong>IA connectée</strong><small>Configuration terminée</small></div><button @click="connectionToast=false" type="button" aria-label="Fermer la notification">×</button></div></Transition>
    <dialog ref="installHelp" class="install-dialog"><h3>Installer SOPHIE PP</h3><p>Dans Chrome ou Edge, ouvrez le menu du navigateur et choisissez Installer l’application. Sur iPhone ou iPad, utilisez Safari, puis Partager et Sur l’écran d’accueil.</p><button @click="installHelp?.close()" class="btn-primary">Fermer</button></dialog>

    <div class="main-layout" :class="{ analyzing: loading, 'config-collapsed': configCollapsed }">
      <aside class="sidebar" aria-label="Configuration">
        <button type="button" class="config-toggle" @click="toggleConfiguration" :aria-expanded="!configCollapsed" aria-controls="configuration-body" :title="configCollapsed ? 'Développer la configuration' : 'Réduire la configuration'" :aria-label="configCollapsed ? 'Développer la configuration' : 'Réduire la configuration'">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-if="configCollapsed" d="m9 6 6 6-6 6"/><path v-else d="m15 6-6 6 6 6"/></svg>
        </button>
        <div v-if="configCollapsed" class="config-rail" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="#eaf3f6"/><circle cx="15" cy="17" r="2.5" fill="#eaf3f6"/></svg>
          <span class="rail-dot" :class="{ connected: selectedModel, failed: aiError }"></span>
        </div>
        <div id="configuration-body" v-show="!configCollapsed" class="config-body">
          <h3 class="config-title">Configuration</h3>
        
        <label for="ai-provider">Fournisseur IA</label>
        <select id="ai-provider" v-model="provider" :disabled="loading || isFetchingModels">
          <option v-for="p in PROVIDERS" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <label for="api-key" class="numbered-label"><span class="step-number">1</span> Clé API personnelle</label>
        <div class="key-line">
          <input id="api-key" :type="showKey ? 'text' : 'password'" v-model="apiKey" placeholder="Collez votre clé API" autocomplete="off" spellcheck="false" :disabled="loading" />
          <button class="btn-outline" @click="showKey = !showKey">{{ showKey ? 'Masquer' : 'Afficher' }}</button>
        </div>
        <div class="key-links"><a class="provider-link" :href="aiProvider.url" target="_blank" rel="noopener noreferrer">Obtenir une clé chez {{ aiProvider.name }}</a><button v-if="apiKey" @click="forgetKey" class="text-action" :disabled="loading">Effacer</button></div>
        <button @click="loadModels" class="btn-primary connect-action" :disabled="isFetchingModels || loading || !apiKey.trim() || offline"><span class="step-number step-on-dark">2</span><span>{{ isFetchingModels ? 'Connexion…' : 'Connexion à l’IA' }}</span><span v-if="isFetchingModels" class="spinner"></span></button>
        <div v-if="selectedModel && !aiError && !modelOverride" class="connection-success" role="status">
          <span class="connection-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></span>
          <div><strong>IA connectée</strong><small>Vous pouvez lancer vos analyses.</small></div>
        </div>
        <p v-else-if="aiError || isFetchingModels || modelOverride" class="ai-status" :class="{ 'ai-error': aiError }" role="status">{{ modelOverride ? 'Modèle choisi manuellement. Il sera utilisé pour la prochaine analyse.' : aiStatus }}</p>
        <details class="advanced-model">
          <summary>Modèle IA · réglages avancés</summary>
          <p>Le modèle est choisi automatiquement lors de la connexion. Vous pouvez le modifier si nécessaire.</p>
          <label for="ai-model">Modèle utilisé</label>
          <select id="ai-model" v-model="selectedModel" :disabled="!modelsList.length || isFetchingModels || loading">
            <option value="" disabled>Détecté automatiquement</option>
            <option v-for="model in modelsList" :key="model" :value="model">{{ model }}</option>
          </select>
          <button v-if="modelOverride" @click="selectedModel = connectedModel" class="text-action">Revenir au modèle automatique</button>
        </details>
        <details class="privacy"><summary>Confidentialité et quotas</summary><p>La clé reste en mémoire et disparaît au rechargement. Les appréciations envoyées peuvent rester identifiantes même après anonymisation. Utilisez un fournisseur autorisé par votre établissement et vérifiez les données avant transmission. Les appels API peuvent être facturés.</p></details>
        <hr />
        
        <div class="flex-between" style="align-items: center; margin-bottom: 5px;">
          <h3 style="margin: 0;">Consignes IA</h3>
          <button @click="resetPrompt" :disabled="loading" class="text-action" title="Remettre le prompt par défaut">Réinitialiser</button>
        </div>
        
        <textarea 
          v-model="customInstructions" :disabled="loading" 
          style="height: 180px; font-size: 0.85em; font-family: monospace; background: #fff; margin-bottom: 5px; width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px; resize: vertical; box-sizing: border-box;"
          placeholder="Modifiez les règles de rédaction ici...">
        </textarea>
        
        <p style="font-size: 0.75em; color: #666; margin-top: 0;">
          Laissez <code>[CONSIGNE_MODE]</code> pour que l'outil gère automatiquement l'alternance Mode Élève / Mode Classe.
        </p>
        
        <hr />
        
        <button @click="resetAll" :disabled="loading" class="text-action reset-session">Effacer le bulletin</button>
        </div>
      </aside>

      <main class="content"><fieldset :disabled="loading" class="work-fieldset">
        <section class="card">
         <div class="flex-between" style="align-items: center; margin-bottom: 15px;">
            <h3 style="margin: 0;">1. Import et découpage</h3>
            
          </div>
          <textarea v-model="rawText" placeholder="Collez ici le texte brut du bulletin..."></textarea>
          <template v-if="beta">
          <label for="student-name" class="student-label">{{ typeAnalyse === 'Classe' ? 'Nom de la classe (facultatif)' : 'Prénom et nom de l’élève (facultatif) : masqués avant l’envoi à l’IA' }}</label>
          <input id="student-name" type="text" v-model="targetName" autocomplete="off" class="student-input" />
          </template>
          
<div class="tools-box">
            <div class="tools-heading"><span class="tools-box-title">Découpage et mémoire de classe</span><button v-if="beta ? hasBetaMemory : (savedMatieres.size || savedIgnored.size || savedSpecialites.size)" @click="beta ? clearMemoryBeta() : clearMemory()" class="text-action memory-reset" title="Effacer l’historique des matières de cette classe">Réinitialiser la mémoire</button></div>
            
            <p v-if="beta" class="tool-hint">Notes, classements et noms des professeurs sont retirés sur votre ordinateur. Si besoin, corrigez la découpe sur le premier bulletin : vos choix sont réappliqués automatiquement à toute la classe. Les matières et spécialités restent mémorisées sur cet appareil ; réinitialisez la mémoire en changeant de classe.</p>
            <p v-else class="tool-hint">Commencez par la découpe automatique. Ajustez manuellement si nécessaire ; vos choix restent en mémoire pour les bulletins suivants.</p>

            <div v-if="beta" class="actions-row" style="margin-bottom: 0; flex-wrap: wrap;">
              <button @click="extractDataBeta" class="btn-primary">Découper le bulletin</button>
              <button @click="prepareManualModeBeta" class="btn-outline">Corriger la découpe</button>
            </div>
            <div v-else class="actions-row" style="margin-bottom: 0; flex-wrap: wrap;">
              <button @click="extractData" class="btn-primary">Découpe automatique</button>
              <button @click="prepareManualMode" class="btn-outline">Découpe manuelle</button>
              
              <button 
                v-if="savedMatieres.size > 0 || savedIgnored.size > 0 || savedSpecialites.size > 0" 
                @click="extractDataWithMemory" 
                class="btn-success">
                Découpe via mémoire
              </button>

              
            </div>
          </div>
        </section>

<section v-if="isManualMode" class="card manual-card">
          
          <div class="flex-between" style="align-items: center; margin-bottom: 15px;">
            <h3 style="margin: 0;">Ajustement manuel</h3>
            <div style="display: flex; gap: 10px;">
              <button @click="isManualMode = false" class="btn-secondary" style="width: auto;">Annuler</button>
              <button v-if="beta" @click="validateManualModeBeta" class="btn-success">Confirmer les choix</button>
              <button v-else @click="validateManualMode" class="btn-success">Confirmer les choix</button>
            </div>
          </div>

          <p v-if="beta" class="specialty-hint">Décochez ce qui ne doit pas être transmis (compétences, par exemple). Décocher une matière écarte toute sa ligne. Si un texte a été pris à tort pour une matière, changez sa nature en « Appréciation ».</p>
          <div class="table-wrapper" style="max-height: 500px; overflow-y: auto; position: relative;">
            <table>
              <thead>
                <tr>
                  <th>Garder ?</th>
                  <th>Nature</th>
                  <th>Texte (Aperçu)</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, idx) in manualRows" :key="idx" :style="!row.checked ? 'opacity: 0.4; text-decoration: line-through;' : ''">
                  <td style="text-align: center;">
                    <input type="checkbox" v-model="row.checked" />
                    <button v-if="row.memorized" @click="beta ? forgetRowBeta(row) : forgetRow(row)" title="Oublier ce choix définitivement" class="text-action forget-action">Oublier</button>
                  </td>
                  <td>
                    <select v-model="row.type" :disabled="!beta && !row.checked">
                      <option value="matiere">Matière</option>
                      <option value="appreciation">Appréciation</option>
                    </select>
                  </td>
                  <td class="text-left">
                    {{ row.text }}<small v-if="row.profs?.length" class="prof-names">{{ row.profs.join(', ') }}</small>
                    <span v-if="row.memorized && row.checked" class="memory-label">Mémorisé</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

       <section id="validation-section" v-if="parsedData.length > 0 && !isManualMode" class="card">
          <div class="flex-between" style="align-items: center; margin-bottom: 10px;">
            <h3 style="margin: 0;">2. Vérification des données ({{ parsedData.length }} matières)</h3>
            <button @click="showExtractedData = !showExtractedData" class="btn-outline">
              {{ showExtractedData ? 'Masquer la liste' : 'Afficher la liste' }}
            </button>
          </div>
          
          <div v-if="showExtractedData">
            <div v-if="beta && (missingSubjects.length || discardedTexts.length)" class="cut-warning" role="status">
              <p v-if="missingSubjects.length"><strong>Sans appréciation, non transmis :</strong> {{ missingSubjects.join(', ') }}</p>
              <details v-if="discardedTexts.length"><summary>{{ discardedTexts.length }} texte(s) écarté(s) à contrôler</summary><ul><li v-for="text in discardedTexts" :key="text">{{ text }}</li></ul></details>
              <button @click="prepareManualModeBeta" class="text-action">Corriger la découpe</button>
            </div>
            <p class="specialty-hint">Cochez les enseignements de spécialité : ils auront davantage de poids dans la synthèse, sans exclure les autres matières.</p>

            <div class="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th style="width: 25%;">Matière</th>
                    <th style="width: 10%; text-align: center;">Spécialité</th>
                    <th style="width: 65%;">Appréciation (Anonymisée)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(item, idx) in parsedData" :key="idx">
                    <td class="font-bold">{{ item.matiere }}<span v-if="item.aVerifier" class="check-label">À vérifier</span><small v-if="item.profs?.length" class="prof-names">{{ item.profs.join(', ') }}</small></td>
                    <td style="text-align: center;">
                      <input type="checkbox" 
                      v-model="item.isSpecialite" 
                      @change="beta ? updateSpecialiteMemoryBeta(item) : updateSpecialiteMemory(item)" 
                      style="transform: scale(1.3); cursor: pointer;" 
                      title="Marquer comme Spécialité"/>
                    </td>
                    <td class="text-left">{{ maskedAppreciation(item) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="analysis-toolbar">
            <div class="radio-group" aria-label="Type d’analyse">
              <label><input type="radio" value="Élève" v-model="typeAnalyse" /> Mode Élève</label>
              <label><input type="radio" value="Classe" v-model="typeAnalyse" /> Mode Classe</label>
            </div>
            <button @click="runGeminiAnalysis" :disabled="loading || isFetchingModels || !apiKey.trim() || offline" class="btn-primary analyze-action">
              <span v-if="loading" class="spinner"></span>
              {{ analysisButtonLabel }}
              <svg v-if="!loading" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
            </button>
          </div>
          <div v-if="analysisProgress" class="analysis-feedback" :class="{ 'retry-waiting': analysisProgress.phase === 'waiting' }" role="status" aria-live="polite">
            <div class="feedback-heading">
              <span class="feedback-spinner" aria-hidden="true"></span>
              <div><strong>{{ analysisProgress.phase === 'waiting' ? 'Service IA temporairement indisponible' : (analysisProgress.attempt > 1 ? 'Nouvelle tentative d’analyse' : 'Analyse du bulletin en cours') }}</strong>
              <p>{{ analysisProgress.phase === 'waiting' ? 'Relance automatique dans '+analysisProgress.remaining+' s. Vos données sont conservées.' : 'Le modèle sélectionné analyse les appréciations.' }}</p></div>
              <span class="attempt-label">Tentative {{ analysisProgress.attempt }}/3</span>
            </div>
            <div class="attempt-track" aria-hidden="true"><span v-for="n in 3" :key="n" :class="{ 'attempt-complete': n < analysisProgress.attempt, 'attempt-current': n === analysisProgress.attempt }"></span></div>
          </div>
          <div v-else-if="analysisFailure" class="analysis-feedback analysis-failure" role="alert">
            <strong>Analyse non terminée</strong><p>{{ analysisFailure }}</p>
          </div>
        </section>

<section id="result-section" v-if="analysisResult && !isManualMode" class="card">
          <h3>3. Analyse et restitution</h3>
          
          <div style="margin-bottom: 30px;">
            <div class="flex-between" style="align-items: center; margin-bottom: 10px; flex-wrap: wrap;">
              
              <div class="style-selector" style="margin-bottom: 0;">
                <label style="font-weight: bold; font-size: 0.9em;">Style :</label>
                <label style="font-size: 0.9em;"><input type="radio" value="Détaillée" v-model="appreciationStyle" @change="updateAppreciationText" /> Détaillé</label>
                <label style="font-size: 0.9em;"><input type="radio" value="Synthétique" v-model="appreciationStyle" @change="updateAppreciationText" /> Court</label>
              </div>

              <div class="mentions-row" style="margin-bottom: 0;">
                <button @click="addMention('Félicitations du conseil de classe.')" class="btn-outline mention-action">+ Félicitations</button>
                <button @click="addMention('Encouragements du conseil de classe.')" class="btn-outline mention-action">+ Encouragements</button>
              </div>

            </div>

            <div class="appreciation-editor">
              <textarea v-model="customAppreciation" class="appreciation-output" placeholder="L'appréciation générée apparaîtra ici..." aria-label="Appréciation générale modifiable"></textarea>
              <button @click="copyAppreciation" :class="['copy-action', isCopied ? 'copied' : '']" :disabled="!customAppreciation" aria-live="polite">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path v-if="isCopied" d="m5 12 4 4L19 6"/><template v-else><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></template></svg>
                <span>{{ isCopied ? 'Copié !' : 'Copier le texte' }}</span>
              </button>
            </div>
          </div>

          <!-- Une seule barre : au-dessus de la matrice, elle reste visible pendant le défilement. -->
          <div class="export-zone export-bar" role="group" aria-label="Exporter et continuer">
            <label class="export-name" for="export-name"><span>{{ typeAnalyse === 'Classe' ? 'Bilan de la classe' : 'Bilan de l’élève' }}</span>
              <input id="export-name" type="text" v-model="targetName" autocomplete="off" :placeholder="typeAnalyse === 'Classe' ? 'Nom de la classe (ex: 3ème A)' : 'Nom de l\'élève'" />
            </label>
            <button @click="downloadPDF" class="btn-pdf">Télécharger le PDF</button>
            <button @click="nextStudent" class="btn-secondary" title="Passer au bulletin suivant en gardant la mémoire">Élève suivant</button>
          </div>

          <div>
            <div class="flex-between" style="align-items: baseline; margin-bottom: 10px;">
              <h4 style="margin: 0; font-size: 1.1em;">Matrice finale d’analyse</h4>
              <span style="font-size: 0.85em; color: #666; font-style: italic;">
                Légende : Bav = Bavardages | Cpt = Comportement | Trv = Travail | Enc = Encouragements | Fel = Félicitations
              </span>
            </div>
            
            <div class="table-wrapper" style="margin-top: 0; overflow-x: auto;">
              <table>
                <thead>
                  <tr>
                    <th>Matière</th>
                    <th>Bilan IA</th>
                    <th>Appréciation Initiale</th>
                    <th>Bav</th>
                    <th>Cpt</th>
                    <th>Trv</th>
                    <th>Enc</th>
                    <th>Fel</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, idx) in tablePreview" :key="idx">
                    <td :class="['font-bold', row.status === 'Positif' ? 'bg-green' : row.status === 'Négatif' ? 'bg-red' : '']" style="width: 15%;">
                      {{ row.matiere }}
                    </td>
                    <td style="white-space: nowrap; width: 10%;"><span :class="['status-label', row.status === 'Positif' ? 'positive' : row.status === 'Négatif' ? 'negative' : 'neutral']">{{ row.status }}</span></td>
                    <td class="text-left text-muted" style="width: 45%;">{{ row.appreciation }}</td>
                    <td class="alert-cell alert-attention"><span v-if="row.bav" class="matrix-mark" aria-label="Bavardages">×</span></td>
                    <td class="alert-cell alert-attention"><span v-if="row.cpt" class="matrix-mark" aria-label="Comportement">×</span></td>
                    <td class="alert-cell alert-attention"><span v-if="row.trv" class="matrix-mark" aria-label="Travail">×</span></td>
                    <td class="alert-cell alert-positive"><span v-if="row.enc" class="matrix-mark" aria-label="Encouragements">×</span></td>
                    <td class="alert-cell alert-positive"><span v-if="row.fel" class="matrix-mark" aria-label="Félicitations">×</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </fieldset></main>
    </div>
  </div>
</template>

<style scoped>

/* --- LAYOUT SECTION 3 (DEUX COLONNES) --- */
.split-layout {
  display: flex;
  gap: 20px;
  align-items: flex-start;
  margin-top: 15px;
}

.left-panel {
  flex: 0 0 35%; /* Augmenté de 32% à 35% pour plus de place au texte */
  min-width: 300px; /* Augmenté pour éviter que le texte ne soit trop écrasé */
  
  position: sticky;
  top: 10px; 
}

.right-panel {
  flex: 1;
  min-width: 0;
}

/* Rendre le tout responsive sur petit écran */
@media (max-width: 950px) {
  .split-layout {
    flex-direction: column; /* Repasse l'un au-dessus de l'autre sur petit écran */
  }
  .left-panel {
    position: relative; /* Désactive le mode collant sur petit écran */
    width: 100%;
  }
}

/* --- BANDEAU PRINCIPAL (HEADER) --- */
.app-banner { 
  display: flex;
  align-items: center;
  gap: 20px; /* Espace entre le logo et le texte */
  background-color: #3f35c6; /* La couleur bleue/violette de ton logo */
  color: white; /* Texte en blanc */
  
  /* Astuce pour que le bandeau touche les bords de l'application */
  margin: -20px -20px 20px -20px; 
  padding: 15px 30px; 
  
  /* Petite ombre portée pour le style */
  box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
}

/* Force le titre à être bien blanc et sans marges parasites */
.app-banner h1 {
  color: white;
  margin: 0;
  font-size: 1.8em;
  font-weight: bold;
}

/* Taille du logo ajustée pour le bandeau */
.app-logo {
  height: 60px; /* Tu peux ajuster cette taille selon ton besoin */
  width: auto;
  object-fit: contain;
}

/* --- DESIGN SYSTEM --- */
.app-container { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #333; max-width: 98%; margin: 0 auto; padding: 20px; }
header { border-bottom: 2px solid #eee; margin-bottom: 20px; padding-bottom: 10px; }
.main-layout { display: flex; gap: 20px; }
.sidebar { width: 280px; background: #f8f9fa; padding: 20px; border-radius: 8px; border: 1px solid #e9ecef; height: fit-content; }
.sidebar label { display: block; margin: 10px 0 5px; font-weight: bold; font-size: 0.9em; }
.sidebar input, .sidebar select { width: 100%; padding: 8px; margin-bottom: 10px; border-radius: 4px; border: 1px solid #ccc; box-sizing: border-box; }
.content { flex: 1; display: flex; flex-direction: column; gap: 20px; }
.card { background: white; border: 1px solid #dee2e6; border-radius: 8px; padding: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }
textarea { width: 100%; height: 150px; padding: 12px; border-radius: 6px; border: 1px solid #ccc; font-family: inherit; resize: vertical; box-sizing: border-box; margin-bottom: 15px; }
.appreciation-output { height: 120px; font-size: 1.05em; border-color: #3498db; background-color: #f7fbfe; }
.actions-row, .style-selector, .export-zone { display: flex; align-items: center; gap: 20px; }
.radio-group label, .style-selector label { margin-right: 15px; cursor: pointer; font-weight: bold;}
.mentions-row { display: flex; gap: 10px; margin-bottom: 10px; }
.flex-between { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }

/* --- BOUTONS --- */
button { padding: 10px 20px; border: none; border-radius: 6px; cursor: pointer; font-weight: bold; transition: background 0.2s; }
button:disabled { opacity: 0.6; cursor: not-allowed; }
.btn-primary { background: #3498db; color: white; }
.btn-primary:hover:not(:disabled) { background: #2980b9; }
.btn-success { background: #2ecc71; color: white; display: flex; align-items: center; gap: 8px; }
.btn-success:hover:not(:disabled) { background: #27ae60; }
.btn-secondary { background: #e0e0e0; color: #333; width: 100%; }
.btn-secondary:hover:not(:disabled) { background: #d5d5d5; }
.btn-outline { background: transparent; border: 1px solid #3498db; color: #3498db; }
.btn-outline:hover { background: #f0f8ff; }
.btn-badge { padding: 6px 12px; font-size: 0.85em; border-radius: 20px; }
.gold { background: #f1c40f; color: #333; }
.silver { background: #bdc3c7; color: #333; }
.btn-pdf { background: #e74c3c; color: white; }
.btn-pdf:hover { background: #c0392b; }
.export-zone input { padding: 10px; border-radius: 6px; border: 1px solid #ccc; width: 250px; }

/* --- ENCADRÉ OUTILS ET BOUTON ROUGE --- */
.tools-box { background-color: #f8f9fa; border: 1px solid #e9ecef; border-radius: 6px; padding: 15px; margin-top: 10px; }
.tools-box-title { display: block; font-size: 0.85em; font-weight: bold; color: #495057; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 0.5px; }
.btn-danger-outline { background: transparent; border: 1px solid #e74c3c; color: #e74c3c; }
.btn-danger-outline:hover { background: #fdf2f2; }

/* --- TABLEAUX & COULEURS --- */
.table-wrapper { overflow-x: auto; margin-top: 10px; }
.table-wrapper th {
  position: sticky;
  top: 0;
  background-color: #f1f3f5; /* Garde la couleur de fond grise */
  z-index: 10; /* Assure que le texte qui scrolle passe bien en dessous */
  box-shadow: 0 2px 4px rgba(0,0,0,0.1); /* Petite ombre esthétique sous l'en-tête */
}
table { width: 100%; border-collapse: collapse; font-size: 0.9em; }
th, td { border: 1px solid #dee2e6; padding: 10px; text-align: center; }
th { background: #f1f3f5; font-weight: bold; }
.text-left { text-align: left; }
.text-muted { color: #666; font-size: 0.9em; }
.font-bold { font-weight: bold; }
.bg-green { background-color: #e2f7e2 !important; }
.bg-red { background-color: #ffe3e3 !important; }
.alert-cell { color: #e74c3c; font-weight: bold; font-size: 1.1em; }
.verification-table { max-height: 300px; overflow-y: auto; margin-bottom: 10px; border: 1px solid #ccc; border-radius: 4px;}

/* --- CHARGEMENT --- */
.spinner { width: 16px; height: 16px; border: 2px solid white; border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

/* SOPHIE Glass — mise en page originale conservée. */
.app-container{--ink:#20313e;--muted:#60717d;--accent:#176275;--line:#cbdce3;color:var(--ink);font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:none;width:100%;padding:18px;box-sizing:border-box}
.app-banner{margin:0 0 20px;padding:14px 20px;border-radius:20px;gap:15px;background:linear-gradient(135deg,#164e60e8,#257b87c9);border:1px solid #ffffffbd;box-shadow:0 12px 35px #203d5030,inset 0 1px 0 #ffffff46;backdrop-filter:blur(24px) saturate(145%);color:white}
.app-logo{height:58px;width:58px;border-radius:14px;box-shadow:0 5px 16px #0e334a36}.app-banner h1{font-size:1.75rem;letter-spacing:-.04em}.banner-copy{min-width:0;flex:1}.banner-copy p{font-size:.8rem;margin:5px 0 0;color:#e3f3f5}.banner-meta{display:grid;gap:5px;text-align:right;font-size:.7rem;letter-spacing:.045em}.banner-meta a{color:white;letter-spacing:0;font-size:.83rem}
.main-layout{gap:20px;align-items:flex-start}.sidebar{flex:0 0 306px;width:306px;position:sticky;top:16px;box-sizing:border-box;max-height:calc(100dvh - 32px);overflow:auto}.content{min-width:0;gap:18px}.work-fieldset{min-width:0;width:100%;border:0;margin:0;padding:0;display:grid;gap:18px}
.sidebar,.card{background:linear-gradient(145deg,#ffffffc2,#ffffff64)!important;border:1px solid #fffffff0!important;border-radius:20px;box-shadow:0 12px 35px #203d5018,inset 0 1px 0 #ffffffed;backdrop-filter:blur(24px) saturate(135%);-webkit-backdrop-filter:blur(24px) saturate(135%);padding:20px}
h3,h4{color:var(--ink);letter-spacing:-.025em}h3{font-size:1.12rem;margin:0 0 14px}hr{border:0;border-top:1px solid #cbdce3;margin:16px 0}
button,input,textarea,select{font:inherit}button{font-weight:650;font-size:.84rem;border-radius:10px;transition:background .18s,box-shadow .18s;line-height:1.35;padding:10px 13px}button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,a:focus-visible{outline:2px solid #176275;outline-offset:3px}
.sidebar input,.sidebar select,textarea,.export-zone input,select{border:1px solid #c8d8df!important;background:#ffffffb8!important;color:var(--ink);border-radius:10px!important;padding:10px!important;font-size:.87rem;box-sizing:border-box}
textarea{line-height:1.55}.sidebar textarea{font-family:inherit!important}.sidebar label{font-size:.8rem}.sidebar a{font-size:.8rem}
.btn-primary{background:linear-gradient(135deg,#217b8a,#124f60);color:white;box-shadow:0 4px 14px #17627525,inset 0 1px 0 #ffffff30}.btn-primary:hover:not(:disabled){background:#104c5d}.btn-outline,.btn-secondary,.help-link{color:#176275;background:#ffffffa8;border:1px solid #cbdce3;box-shadow:0 2px 6px #203d500a}.btn-outline:hover,.btn-secondary:hover:not(:disabled){background:#e5f0f3}.btn-success{background:linear-gradient(135deg,#378d74,#226753);box-shadow:0 4px 12px #22675320}.btn-success:hover:not(:disabled){background:#225e4e}.btn-pdf{background:#365668;color:white}.btn-pdf:hover{background:#254353}.btn-danger-outline{border-color:#d6b7b7;color:#9e3d3d}.tools-box{background:linear-gradient(145deg,#e1edf0a8,#ffffff50);border:1px solid #ffffffda;border-radius:14px;padding:16px}.tools-box-title{color:#315d6c}.actions-row,.export-zone,.style-selector,.mentions-row{gap:10px;flex-wrap:wrap}.flex-between{gap:10px;flex-wrap:wrap}.table-wrapper{border:1px solid #cbdce3;border-radius:12px;background:#ffffff70;max-width:100%}.table-wrapper th{background:#e2ebef;color:#304e5d;box-shadow:none}th,td{border:0;border-bottom:1px solid #d5e0e5;padding:9px 10px}tbody tr:nth-child(even){background:#edf3f5a8}.table-wrapper input[type=checkbox],.approval input[type=checkbox]{accent-color:#176275}.appreciation-output{background:#f8fbfcb8!important;border-color:#accbd3!important}
.ai-status{padding:10px 12px;margin:12px 0;background:#e6eff3;border:1px solid #ffffffd9;border-radius:11px;font-size:.79rem;line-height:1.5;overflow-wrap:anywhere}.ai-ready{background:#dcefe5;color:#205d46}.ai-error{background:#fff0ee;color:#a33b3b}.key-line,.ai-buttons{display:flex;align-items:center;gap:7px}.key-line input{flex:1;min-width:0;margin:0}.key-line button,.ai-buttons button{padding:8px;font-size:.75rem;white-space:nowrap}.ai-buttons button:first-child{flex:1}.provider-link{display:block;color:#176275;margin:8px 0 12px;text-decoration:none}.privacy{font-size:.76rem;line-height:1.55;color:#506572;margin-top:12px}.privacy summary{cursor:pointer;font-weight:650}.approval{display:flex;align-items:flex-start;gap:8px;font-size:.82rem;line-height:1.5;background:#f8f5e9b8;padding:10px;border-radius:10px;margin-top:12px}
@media(max-width:1050px){.sidebar{flex-basis:270px;width:270px;padding:15px}.main-layout{gap:14px}.card{padding:16px}}
@media(max-width:780px){.app-container{padding:10px}.main-layout{flex-direction:column}.sidebar{position:static;width:100%;max-height:none;flex-basis:auto}.content{width:100%}.app-banner{padding:12px;flex-wrap:wrap}.banner-meta{text-align:left}.banner-copy p{font-size:.72rem}.app-banner h1{font-size:1.4rem}.table-wrapper table{min-width:460px}.export-zone input{max-width:100%!important}.actions-row button{max-width:100%}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;scroll-behavior:auto!important}}

/* 0.3.1 — raffinement du système Glass, aucune nouvelle étape métier. */
.main-layout{gap:20px}.sidebar{position:sticky;overflow:visible;flex:0 0 306px;width:306px;padding:17px 15px;max-height:none;min-width:0;transition:width .22s ease,flex-basis .22s ease,padding .22s ease}
.config-body{max-height:calc(100dvh - 68px);overflow-y:auto;scrollbar-width:thin;padding:0 3px 4px;min-width:0}
.config-title{margin:4px 25px 14px 0;font-size:1.04rem;letter-spacing:-.025em}
.config-toggle{position:absolute;right:-13px;top:15px;z-index:2;width:31px;height:37px;padding:5px;display:grid;place-items:center;border:1px solid #ffffffef;border-radius:11px;background:linear-gradient(145deg,#fffffff0,#cddfe9dd);color:#205d6e;box-shadow:0 5px 16px #203d5030,inset 0 1px 0 white;backdrop-filter:blur(16px)}
.config-toggle svg{width:20px;height:20px}.config-toggle:hover{background:#f7fbfd}
.config-collapsed .sidebar{flex-basis:48px;width:48px;padding:12px 8px;min-height:101px}.config-rail{display:flex;flex-direction:column;align-items:center;gap:15px;padding-top:36px;color:#527682}.config-rail svg{width:22px;height:22px}.rail-dot{width:8px;height:8px;border-radius:50%;background:#a2afb8;box-shadow:0 0 0 3px #ffffff90}.rail-dot.connected{background:#39876c}.rail-dot.failed{background:#bb5960}
.card{min-width:0}.work-fieldset{gap:16px}.app-banner{box-shadow:0 12px 35px #203d5030,inset 0 1px 0 #ffffff46}.app-logo{box-shadow:0 5px 16px #0e334a36}
.text-action{padding:4px 0!important;min-height:26px;width:auto!important;font-size:.76rem!important;font-weight:600;background:none!important;border:0!important;box-shadow:none!important;color:#55747f;cursor:pointer}.text-action:hover:not(:disabled){color:#124f60;text-decoration:underline;text-underline-offset:3px}.reset-session{display:block;color:#805457}.tools-heading{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}.tools-box-title{margin:0;font-size:.78rem;letter-spacing:.07em}.tool-hint{margin:8px 0 13px;color:var(--muted);font-size:.82rem;line-height:1.55}.memory-reset{color:#7a595e}.forget-action{margin-left:8px}.memory-label{display:inline-block;font-size:.71rem;font-weight:600;color:#52727e;background:#dcebef;padding:3px 6px;border-radius:6px;margin-left:6px}
.banner-links .beta-switch{border:1px dashed #ffffff90;border-radius:14px;padding:4px 11px;background:transparent;color:#fff;font:inherit;cursor:pointer;width:auto;min-height:0}.banner-links .beta-switch.active{background:#f8ead0;border:1px solid #f8ead0;color:#6b4a12;font-weight:650}.banner-links .beta-switch:disabled{opacity:.55;cursor:default}
.student-label{display:block;margin:12px 0 5px;font-size:.82rem}.student-input{width:100%;max-width:440px;box-sizing:border-box;margin-bottom:12px;padding:9px 11px;border:1px solid #c5d6dd;border-radius:9px;background:#ffffffd9;font:inherit;font-size:.88rem}.prof-names{display:block;font-size:.74rem;font-weight:400;opacity:.75}.check-label{display:inline-block;margin-left:7px;padding:1px 7px;border-radius:8px;background:#f8ead0;color:#80550f;font-size:.7rem;font-weight:650}.cut-warning{margin:0 0 10px;padding:9px 11px;background:#fbf3e2;border:1px solid #ecd9b0;border-radius:9px;color:#6b4a12;font-size:.81rem;line-height:1.5}.cut-warning p{margin:0 0 4px}.cut-warning ul{margin:5px 0;padding-left:20px}
.specialty-hint{margin:0 0 10px;padding:9px 11px;background:#dfecef80;border:1px solid #ffffffc0;border-radius:9px;color:#416575;font-size:.81rem;line-height:1.5}.analysis-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:16px;padding-top:14px;border-top:1px solid #cbdce3}.radio-group{display:inline-flex;gap:4px;flex-wrap:wrap;padding:4px;border:1px solid #ffffffdb;background:#deeaee90;border-radius:12px}.radio-group label{display:flex;align-items:center;gap:6px;margin:0;padding:8px 11px;font-size:.84rem;font-weight:550;border:1px solid transparent;border-radius:8px;white-space:nowrap;cursor:pointer}.radio-group label:has(input:checked){background:#ffffffdb;box-shadow:0 2px 6px #203d5015;border-color:#fff;color:#155a6d;font-weight:650}.radio-group input{accent-color:#176275;margin:0}.analyze-action{display:inline-flex;align-items:center;justify-content:center;gap:9px;min-height:42px;padding:10px 17px;white-space:nowrap}.analyze-action svg{width:17px;height:17px}
.style-selector{gap:8px}.style-selector label{margin:0;white-space:nowrap}.style-selector input{accent-color:#176275}.mentions-row{gap:6px}.mention-action{min-height:30px;font-size:.77rem;padding:6px 10px;background:#ffffff75;border-color:#cddde3;color:#526c77}.mention-action:hover{background:#e5f0f3;color:#124f60}
.appreciation-editor{display:grid;grid-template-columns:minmax(0,1fr) 116px;align-items:stretch;gap:10px}.appreciation-editor .appreciation-output{min-height:120px;height:auto;resize:vertical;margin:0;line-height:1.65;font-size:.96rem;padding:12px!important}.copy-action{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9px;background:linear-gradient(145deg,#ffffffca,#d4e5e9a6);border:1px solid #ffffffeb;box-shadow:0 4px 16px #203d5010,inset 0 1px 0 white;color:#176275;min-height:70px;font-size:.79rem;line-height:1.3;text-align:center}.copy-action svg{width:22px;height:22px}.copy-action:hover:not(:disabled){background:linear-gradient(145deg,#eaf5f6,#c6dfe5);box-shadow:0 5px 14px #203d501c}.copy-action.copied{background:#dcefe5;color:#226753;border-color:#b2d8c3}
.status-label{display:inline-flex;align-items:center;gap:6px;font-size:.8rem;font-weight:650;white-space:nowrap}.status-label:before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor}.status-label.positive{color:#287453}.status-label.negative{color:#a34850}.status-label.neutral{color:#77858d}.matrix-mark{font-size:.96rem;font-weight:700}.alert-positive .matrix-mark{color:#287453}.alert-attention .matrix-mark{color:#a34850}.bg-green{background:#e1f0e7!important}.bg-red{background:#f6e5e7!important}
.export-zone.export-bar{position:sticky;top:12px;bottom:12px;z-index:5;gap:12px;margin:0 0 26px;padding:12px 14px;border:1px solid #fff;border-radius:14px;background:#f4f9fbf2;box-shadow:0 10px 30px #203d5033;backdrop-filter:blur(14px)}.export-name{flex:1;display:flex;align-items:center;gap:10px;min-width:0;margin:0;font-size:.82rem;font-weight:650}.export-name span{white-space:nowrap}.export-bar .export-name input{flex:1;width:auto;min-width:0;max-width:360px;font-weight:650}.export-bar button{width:auto;white-space:nowrap;margin:0}
@media(max-width:780px){.export-zone.export-bar{flex-wrap:wrap;gap:8px;padding:10px}.export-name{flex-basis:100%}.export-bar button{flex:1;padding-left:8px;padding-right:8px}}
.export-zone .btn-secondary{white-space:nowrap}.card .btn-success,.card .btn-primary,.card .btn-pdf{justify-content:center}.manual-card{border:1px solid #ffffffed!important}
@media(max-width:1050px){.sidebar{flex-basis:270px;width:270px}.config-collapsed .sidebar{flex-basis:48px;width:48px}}
@media(max-width:780px){.main-layout,.main-layout.config-collapsed{flex-direction:column;gap:12px}.sidebar,.config-collapsed .sidebar{width:100%;flex-basis:auto;position:relative;min-height:44px;padding:12px 14px}.config-toggle{right:10px;top:8px;width:31px;height:31px}.config-body{max-height:none;overflow:visible}.config-rail{flex-direction:row;padding:0;gap:10px;min-height:22px}.config-rail:after{content:'Configuration IA';font-size:.83rem;font-weight:600}.analysis-toolbar{flex-wrap:wrap;gap:10px}.analyze-action{flex:1}.appreciation-editor{grid-template-columns:minmax(0,1fr) 92px}.copy-action{font-size:.73rem}}
@media(max-width:420px){.appreciation-editor{grid-template-columns:minmax(0,1fr) 75px}.copy-action{padding:6px}.analysis-toolbar .radio-group{width:100%}.radio-group label{flex:1;justify-content:center}.analyze-action{width:100%}}

/* PP 0.3.3 : configuration en deux étapes, chevron circulaire et installation. */
.banner-links{display:flex;align-items:center;justify-content:flex-end;gap:12px;flex-wrap:wrap}.banner-links a,.banner-install{font-size:.77rem;line-height:1.4;font-weight:600;white-space:nowrap;letter-spacing:0}.banner-links a{text-decoration:none}.banner-links a:hover{text-decoration:underline;text-underline-offset:3px}.banner-install{border:1px solid #ffffff50;background:#ffffff18;color:white;border-radius:20px;padding:5px 10px}.banner-install:hover{background:#ffffff30}
.config-toggle{width:32px;height:32px;padding:6px;right:-14px;top:15px;border-radius:50%;border:1px solid #ffffffed;background:linear-gradient(145deg,#ffffffed,#dce8eea0);box-shadow:0 4px 14px #203d5030,inset 0 1px 0 #fff;color:#24596a}.config-toggle svg{width:18px;height:18px}.config-toggle:hover{background:#fff}
.config-body .numbered-label{display:flex;align-items:center;gap:7px;margin:12px 0 7px}.step-number{display:inline-grid;place-items:center;flex:none;width:20px;height:20px;border-radius:50%;background:#dcebef;color:#176275;font-size:.71rem;font-weight:750}.step-on-dark{background:#ffffff24;color:#fff;border:1px solid #ffffff44}.key-links{display:flex;justify-content:space-between;align-items:center;gap:6px;margin:5px 0 11px}.key-links .provider-link{margin:0;font-size:.76rem}.key-links button{flex:none}.connect-action{display:flex;align-items:center;justify-content:center;gap:9px;width:100%;min-height:43px;letter-spacing:-.01em}.connect-action .spinner{margin-left:auto}.advanced-model{margin-top:13px;border-top:1px solid #cbdce3;padding-top:10px;color:#52717e;font-size:.75rem;line-height:1.5}.advanced-model summary{cursor:pointer;font-weight:650}.advanced-model p{margin:8px 0 5px}.advanced-model select{margin-bottom:4px}.connection-success,.connected-toast{display:flex;align-items:center;gap:10px;color:#245d49;background:linear-gradient(135deg,#e1f3e8ec,#f7fcf8df);border:1px solid #c2e3cf;box-shadow:0 5px 15px #235e4910,inset 0 1px 0 #fff;border-radius:12px;padding:10px}.connection-success{margin-top:12px}.connection-check{width:29px;height:29px;flex:none;display:grid;place-items:center;background:#d1eadb;border-radius:50%;color:#277654}.connection-check svg{width:18px;height:18px}.connection-success strong,.connected-toast strong{display:block;font-size:.83rem}.connection-success small,.connected-toast small{display:block;font-size:.72rem;color:#507c67;margin-top:3px}.connected-toast{position:fixed;z-index:80;right:24px;bottom:24px;max-width:calc(100vw - 32px);padding:13px 15px;backdrop-filter:blur(20px);box-shadow:0 10px 32px #235e492b}.connected-toast button{margin-left:7px;border:0;background:transparent;color:#507c67;padding:5px;font-size:1.1rem}.connection-toast-enter-active,.connection-toast-leave-active{transition:opacity .2s,transform .2s}.connection-toast-enter-from,.connection-toast-leave-to{opacity:0;transform:translateY(8px)}
.offline-notice{margin:0 0 14px;padding:10px 14px;border:1px solid #ffffffdf;border-radius:12px;background:#fff3d8d0;color:#7a5a29;font-size:.82rem}.install-dialog{width:min(440px,calc(100% - 32px));padding:24px;border:1px solid white;border-radius:20px;background:#f4f9fa;color:#20313e;box-shadow:0 18px 60px #203d5045}.install-dialog::backdrop{background:#203d5050;backdrop-filter:blur(5px)}.install-dialog p{font-size:.9rem;line-height:1.6}.install-dialog button{float:right}
@media(max-width:780px){.config-toggle{right:10px;top:8px;width:30px;height:30px}.config-toggle svg{transform:rotate(90deg)}.banner-links{justify-content:flex-start;gap:10px}.connected-toast{bottom:16px;right:16px}}

/* PP 0.3.6 : retour visible de l'analyse et des relances 503. */
.analysis-feedback{margin-top:12px;padding:13px 15px;border-radius:13px;background:linear-gradient(145deg,#e1edf0db,#ffffff9c);border:1px solid #ffffffeb;box-shadow:0 4px 14px #203d5010,inset 0 1px 0 white;color:#315b69;font-size:.84rem;line-height:1.5}
.feedback-heading{display:flex;align-items:center;gap:12px}.feedback-heading>div{flex:1;min-width:0}.analysis-feedback strong{display:block;font-weight:650;font-size:.86rem}.analysis-feedback p{margin:3px 0 0;font-size:.79rem;line-height:1.5}.feedback-spinner{flex:none;width:19px;height:19px;border:2px solid #17627533;border-top-color:#176275;border-radius:50%;animation:spin .85s linear infinite}.attempt-label{flex:none;font-size:.75rem;font-weight:650;white-space:nowrap}.attempt-track{display:flex;gap:5px;margin-top:11px}.attempt-track span{height:4px;flex:1;border-radius:4px;background:#a9bec830}.attempt-track .attempt-complete{background:#17627577}.attempt-track .attempt-current{background:#176275}
.retry-waiting{background:linear-gradient(145deg,#fff1d9e8,#fff9eed0);border-color:#e8d4af;color:#775923}.retry-waiting .feedback-spinner{border-color:#b28b4533;border-top-color:#a17b36}.retry-waiting .attempt-track .attempt-current{background:#b18a48}.analysis-failure{background:linear-gradient(145deg,#fff2e1,#fff9f3);border-color:#e9d3b6;color:#815b37}
@media(max-width:520px){.feedback-heading{flex-wrap:wrap;gap:8px}.attempt-label{margin-left:31px}}
@media(prefers-reduced-motion:reduce){.feedback-spinner{animation:none}}
</style>
<style>
html{min-height:100%;scrollbar-gutter:stable}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 5% 0%,#a9c5cc9c,transparent 58%),radial-gradient(ellipse at 96% 12%,#b5c3d6a0,transparent 56%),radial-gradient(ellipse at 70% 95%,#c9e0de8c,transparent 62%),#edf2f5;background-attachment:fixed}*{box-sizing:border-box}
</style>
