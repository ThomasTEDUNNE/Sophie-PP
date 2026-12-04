<script setup>
import { ref, computed, watch, nextTick} from 'vue';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { PROVIDERS, autoConnect, analyze } from './personalAI.js';

// --- CONFIGURATION PAR DÉFAUT DU PROMPT ---
const defaultInstructions = `1. [CONSIGNE_MODE]
2. Ne citez JAMAIS le nom des matières, globalisez le propos. Ne mettez AUCUN chiffre.
3. Produisez DEUX appréciations générales :
   - "appreciation_detaillee" : Constat de la période, puis Attitude/Investissement, puis un Conseil.
   - "appreciation_synthetique" : Très courte, 1 ou 2 phrases maximum, allant à l'essentiel.

Extrayez également les matières (en minuscules) où sont mentionnés spécifiquement : des bavardages, un problème de comportement, un manque de travail, des encouragements ou des félicitations.`;

const rawText = ref('');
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
  customInstructions.value = localStorage.getItem('gemini_prompt') || defaultInstructions;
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
const onKeyPaste = () => nextTick(() => { if (apiKey.value.trim()) loadModels(); });
const typeAnalyse = ref('Élève');
const targetName = ref('');
const appreciationStyle = ref('Détaillée');

const parsedData = ref([]);
const showExtractedData = ref(false); // Contrôle l'affichage du tableau de vérification
const analysisResult = ref(null);
const customAppreciation = ref('');
const loading = ref(false);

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
    aiStatus.value = 'Connexion réussie : ' + result.model;
  } catch (error) {
    if(seq===connectSequence){aiStatus.value=error.message;aiError.value=true;}
  } finally {
    if(seq===connectSequence){isFetchingModels.value=false;connectController=undefined;}
  }
};

// Confidentialité : l'envoi du bulletin vérifié reste une action volontaire.
const approved = ref(false);
watch(parsedData, () => { approved.value = false; }, {deep:true,flush:'sync'});
watch(provider, () => { approved.value=false; });
watch(apiKey, () => { approved.value=false; });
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
  if (loading.value || isFetchingModels.value || !approved.value || !parsedData.value.length) return;
  if (!apiKey.value.trim()) { alert('Veuillez renseigner votre clé API.'); return; }
  if (!selectedModel.value) await loadModels();
  if (!selectedModel.value || !approved.value) return;
  loading.value = true;
  try {
    const data = parsedData.value.map(item => ({matiere:item.matiere,appreciation:item.appreciation,isSpecialite:!!item.isSpecialite}));
    analysisResult.value = await analyze({provider:provider.value,key:apiKey.value.trim(),model:selectedModel.value},data,typeAnalyse.value,customInstructions.value);
    updateAppreciationText();
    showExtractedData.value = false;
  } catch (error) {
    alert("Erreur d'analyse : " + error.message);
  } finally {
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
    let status = '⚪ Neutre';
    if (posMats.includes(matNorm)) status = '🟢 Positif';
    else if (negMats.includes(matNorm)) status = '🔴 Négatif';

    return {
      ...item,
      status,
      bav: bav.includes(matNorm) ? '❌' : '',
      cpt: cpt.includes(matNorm) ? '❌' : '',
      trv: trv.includes(matNorm) ? '❌' : '',
      enc: enc.includes(matNorm) ? '❌' : '',
      fel: fel.includes(matNorm) ? '❌' : '',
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
      if (row.status === '🟢 Positif') stats.positif++;
      else if (row.status === '🔴 Négatif') stats.negatif++;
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
      item.bav ? 'X' : '', // On remplace la croix rouge ❌ par un 'X' simple pour le PDF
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
          if (rowData.status === '🟢 Positif') {
            data.cell.styles.fillColor = [204, 255, 204];
          } else if (rowData.status === '🔴 Négatif') {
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
      <div class="banner-copy"><h1>SOPHIE PP</h1><p>Système Optimisé Pour Harmoniser les Interactions Éducatives</p></div><div class="banner-meta"><span>PROFESSEUR PRINCIPAL · V0.3.0</span><a href="mailto:thomas.te-dunne@ac-poitiers.fr">Assistance</a></div>
    </header>

    <div class="main-layout" :class="{ analyzing: loading }">
      <aside class="sidebar">
        <div class="flex-between">
          <h3 style="margin: 0;">⚙️ Configuration</h3>
          <a :href="aiProvider.url" target="_blank" rel="noopener noreferrer" class="btn-outline help-link">Aide API</a>
        </div>
        
        <div class="ai-status" :class="{ 'ai-error': aiError, 'ai-ready': selectedModel && !aiError }" role="status">{{ aiStatus || 'IA non connectée · collez votre clé' }}</div>
        <label>Fournisseur IA</label>
        <select v-model="provider" :disabled="loading || isFetchingModels">
          <option v-for="p in PROVIDERS" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <label>Clé API personnelle</label>
        <div class="key-line">
          <input :type="showKey ? 'text' : 'password'" v-model="apiKey" placeholder="Votre clé API" autocomplete="off" spellcheck="false" :disabled="loading" @paste="onKeyPaste" @change="loadModels" />
          <button class="btn-outline" @click="showKey = !showKey">{{ showKey ? 'Masquer' : 'Afficher' }}</button>
        </div>
        <a class="provider-link" :href="aiProvider.url" target="_blank" rel="noopener noreferrer">Obtenir une clé chez {{ aiProvider.name }}</a>
        <label>Modèle sélectionné automatiquement</label>
        <select v-model="selectedModel" :disabled="!modelsList.length || isFetchingModels || loading">
          <option value="" disabled>Détecté automatiquement</option>
          <option v-for="model in modelsList" :key="model" :value="model">{{ model }}</option>
        </select>
        <div class="ai-buttons">
          <button @click="loadModels" class="btn-primary" :disabled="isFetchingModels || loading || !apiKey.trim()">{{ isFetchingModels ? 'Connexion…' : 'Tester / reconnecter' }}</button>
          <button @click="forgetKey" class="btn-outline" :disabled="loading">Effacer</button>
        </div>
        <details class="privacy"><summary>Confidentialité et quotas</summary><p>La clé reste en mémoire et disparaît au rechargement. Les appréciations envoyées peuvent rester identifiantes même après anonymisation. Utilisez un fournisseur autorisé par votre établissement et vérifiez les données avant transmission. Les appels API peuvent être facturés.</p></details>
        <hr />
        
        <div class="flex-between" style="align-items: center; margin-bottom: 5px;">
          <h3 style="margin: 0;">🤖 Consignes IA</h3>
          <button @click="resetPrompt" :disabled="loading" class="btn-secondary" style="padding: 2px 6px; font-size: 0.7em; width: auto;" title="Remettre le prompt par défaut">🔄 Reset</button>
        </div>
        
        <textarea 
          v-model="customInstructions" :disabled="loading" 
          style="height: 180px; font-size: 0.85em; font-family: monospace; background: #fff; margin-bottom: 5px; width: 100%; padding: 8px; border: 1px solid #ccc; border-radius: 4px; resize: vertical; box-sizing: border-box;"
          placeholder="Modifiez les règles de rédaction ici...">
        </textarea>
        
        <p style="font-size: 0.75em; color: #666; margin-top: 0;">
          ⚠️ Laissez <code>[CONSIGNE_MODE]</code> pour que l'outil gère automatiquement l'alternance Mode Élève / Mode Classe.
        </p>
        
        <hr />
        
        <button @click="resetAll" :disabled="loading" class="btn-secondary">🗑️ Remise à zéro totale</button>
      </aside>

      <main class="content"><fieldset :disabled="loading" class="work-fieldset">
        <section class="card">
         <div class="flex-between" style="align-items: center; margin-bottom: 15px;">
            <h3 style="margin: 0;">1. Import et Découpage des données</h3>
            <a href="https://drive.google.com/file/d/1XOz-qY7tRsDpbQAs8dUwY10certqZkrK/view?usp=sharing" target="_blank" rel="noopener noreferrer" class="btn-outline" style="padding: 4px 8px; font-size: 0.8em; text-decoration: none;" title="Ouvrir le guide sur Google Drive">❓ Aide Drive</a>
          </div>
          <textarea v-model="rawText" placeholder="Collez ici le texte brut du bulletin..."></textarea>
          
<div class="tools-box">
            <span class="tools-box-title">🛠️ Assistant de Découpe & Mémoire de classe</span>
            
            <p style="font-size: 0.85em; color: #555; margin-top: 5px; margin-bottom: 15px; line-height: 1.4;">
              <i>
                <strong>Mode d'emploi :</strong> Cliquez d'abord sur <strong>⚡ Découpe automatique</strong>. 
                Si le texte brut de Pronote a été mal découpé (par exemple si des lignes sautent ou s'associent mal), utilisez alors le bouton <strong>🛠️ Découpe manuelle</strong> pour ajuster le tableau ligne par ligne. 
                Une fois vos corrections validées, l'outil les gardera en mémoire pour les bulletins suivants !
              </i>
            </p>

            <div class="actions-row" style="margin-bottom: 0; flex-wrap: wrap;">
              <button @click="extractData" class="btn-primary">⚡ Découpe automatique</button>
              <button @click="prepareManualMode" class="btn-outline">🛠️ Découpe manuelle</button>
              
              <button 
                v-if="savedMatieres.size > 0 || savedIgnored.size > 0 || savedSpecialites.size > 0" 
                @click="extractDataWithMemory" 
                class="btn-success">
                🧠 Découpe via Mémoire
              </button>

              <button 
                @click="clearMemory" 
                class="btn-danger-outline"
                title="Effacer l'historique des matières de cette classe">
                🗑️ Réinitialiser la mémoire
              </button>
            </div>
          </div>
        </section>

<section v-if="isManualMode" class="card" style="border: 2px solid #3498db; background-color: #f7fbfe;">
          
          <div class="flex-between" style="align-items: center; margin-bottom: 15px;">
            <h3 style="margin: 0;">🛠️ Ajustement manuel (Mémoire active)</h3>
            <div style="display: flex; gap: 10px;">
              <button @click="isManualMode = false" class="btn-secondary" style="width: auto;">❌ Annuler</button>
              <button @click="validateManualMode" class="btn-success">✅ Confirmer les choix</button>
            </div>
          </div>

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
                    <button v-if="row.memorized" @click="forgetRow(row)" title="Oublier ce choix définitivement" style="margin-left:5px; background: transparent; border: none; cursor: pointer;">🗑️</button>
                  </td>
                  <td>
                    <select v-model="row.type" :disabled="!row.checked">
                      <option value="matiere">📖 Matière</option>
                      <option value="appreciation">📝 Appréciation</option>
                    </select>
                  </td>
                  <td class="text-left">
                    {{ row.text }}
                    <span v-if="row.memorized && row.checked" style="font-size: 0.8em; background: #ffeaa7; padding: 2px 5px; border-radius: 4px; margin-left: 5px;">⚡ Mémoire</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

       <section id="validation-section" v-if="parsedData.length > 0 && !isManualMode" class="card">
          <div class="flex-between" style="align-items: center; margin-bottom: 10px;">
            <h3 style="margin: 0;">2. Validation des données anonymisées ({{ parsedData.length }} matières)</h3>
            <button @click="showExtractedData = !showExtractedData" class="btn-outline">
              {{ showExtractedData ? 'Masquer la liste' : '👁️ Re-vérifier les lignes' }}
            </button>
          </div>
          
          <div v-if="showExtractedData">
            <div style="background-color: #fff3cd; border-left: 4px solid #ffc107; padding: 10px; margin-bottom: 15px; font-size: 0.85em; border-radius: 4px;">
              ℹ️ <strong>Lycée :</strong> Cochez la case <strong>⭐ Spé</strong> pour les Enseignements de Spécialité (EDS). L'IA comprendra qu'ils ont un fort coefficient et leur donnera plus de poids dans sa synthèse !
            </div>

            <div class="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th style="width: 25%;">Matière</th>
                    <th style="width: 10%; text-align: center;">⭐ Spé</th>
                    <th style="width: 65%;">Appréciation (Anonymisée)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(item, idx) in parsedData" :key="idx">
                    <td class="font-bold">{{ item.matiere }}</td>
                    <td style="text-align: center;">
                      <input type="checkbox" 
                      v-model="item.isSpecialite" 
                      @change="updateSpecialiteMemory(item)" 
                      style="transform: scale(1.3); cursor: pointer;" 
                      title="Marquer comme Spécialité"/>
                    </td>
                    <td class="text-left">{{ item.appreciation }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          
          <label class="approval"><input type="checkbox" v-model="approved" /> J’ai vérifié les données, retiré les informations identifiantes et je suis autorisé à les transmettre à ce fournisseur.</label>
          <hr style="margin: 15px 0; border-top: 1px dashed #ccc;" />

          <div class="actions-row">
            <div class="radio-group">
              <label><input type="radio" value="Élève" v-model="typeAnalyse" /> 👤 Mode Élève</label>
              <label><input type="radio" value="Classe" v-model="typeAnalyse" /> 👥 Mode Classe</label>
            </div>
            <button @click="runGeminiAnalysis" :disabled="loading || isFetchingModels || !approved || !apiKey.trim()" class="btn-success">
              <span v-if="loading" class="spinner"></span> 🚀 Envoyer à l'IA pour analyse globale
            </button>
          </div>
        </section>

<section v-if="analysisResult && !isManualMode" class="card">
          <h3>3. Analyse de l'IA & Restitution</h3>
          
          <div style="margin-bottom: 30px;">
            <div class="flex-between" style="align-items: center; margin-bottom: 10px; flex-wrap: wrap;">
              
              <div class="style-selector" style="margin-bottom: 0;">
                <label style="font-weight: bold; font-size: 0.9em;">Style :</label>
                <label style="font-size: 0.9em;"><input type="radio" value="Détaillée" v-model="appreciationStyle" @change="updateAppreciationText" /> Détaillé</label>
                <label style="font-size: 0.9em;"><input type="radio" value="Synthétique" v-model="appreciationStyle" @change="updateAppreciationText" /> Court</label>
              </div>

              <div class="mentions-row" style="margin-bottom: 0;">
                <button @click="addMention('Félicitations du conseil de classe.')" class="btn-badge gold">🏅 + Félicitations</button>
                <button @click="addMention('Encouragements du conseil de classe.')" class="btn-badge silver">👏 + Encouragements</button>
              </div>

              <button @click="copyAppreciation" :class="isCopied ? 'btn-success' : 'btn-outline'" style="padding: 6px 12px;">
                {{ isCopied ? '✅ Copié !' : '📋 Copier le texte' }}
              </button>
              
            </div>

            <textarea v-model="customAppreciation" class="appreciation-output" placeholder="L'appréciation générée apparaîtra ici..." style="min-height: 120px; height: auto; resize: vertical; width: 100%; box-sizing: border-box;"></textarea>
          </div>

          <div>
            <div class="flex-between" style="align-items: baseline; margin-bottom: 10px;">
              <h4 style="margin: 0; font-size: 1.1em;">👁️ Matrice Finale d'Analyse</h4>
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
                    <td :class="['font-bold', row.status === '🟢 Positif' ? 'bg-green' : row.status === '🔴 Négatif' ? 'bg-red' : '']" style="width: 15%;">
                      {{ row.matiere }}
                    </td>
                    <td style="white-space: nowrap; width: 10%;">{{ row.status }}</td>
                    <td class="text-left text-muted" style="width: 45%;">{{ row.appreciation }}</td>
                    <td class="alert-cell">{{ row.bav ? '❌' : '' }}</td>
                    <td class="alert-cell">{{ row.cpt ? '❌' : '' }}</td>
                    <td class="alert-cell">{{ row.trv ? '❌' : '' }}</td>
                    <td class="alert-cell">{{ row.enc ? '❌' : '' }}</td>
                    <td class="alert-cell">{{ row.fel ? '❌' : '' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="export-zone" style="margin-top: 30px; padding-top: 15px; border-top: 1px solid #eee;">
            <input type="text" v-model="targetName" :placeholder="typeAnalyse === 'Classe' ? 'Nom de la classe (ex: 3ème A)' : 'Nom de l\'élève'" style="flex: 1; max-width: 400px;" />
            <button @click="downloadPDF" class="btn-pdf">📄 Télécharger le Rapport PDF</button>
            <button @click="nextStudent" class="btn-secondary" style="width: auto;" title="Passer au bulletin suivant en gardant la mémoire">
              👤 Élève suivant
            </button>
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
</style>
<style>
html{min-height:100%;scrollbar-gutter:stable}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 5% 0%,#a9c5cc9c,transparent 58%),radial-gradient(ellipse at 96% 12%,#b5c3d6a0,transparent 56%),radial-gradient(ellipse at 70% 95%,#c9e0de8c,transparent 62%),#edf2f5;background-attachment:fixed}*{box-sizing:border-box}
</style>
