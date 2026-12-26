// Découpe locale d'un bulletin collé. Aucun appel réseau, aucune donnée persistée.
// Principe : un bloc commence toujours par une matière. On repère les matières par la
// structure (professeur ou chiffres juste après), un dictionnaire et la mémoire de classe,
// jamais par la seule longueur du texte.
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim();

// --- Professeurs et anonymisation ---
const TITLE = "(?:MM\\.|M\\.|Mr\\.?|Mmes?\\.?|Mlles?\\.?|Monsieur|Madame|Mademoiselle)";
const PARTICLE = "(?:(?:de|du|des|la|le|les|van|von|el|ben)\\s+|[dl]['’])";
const WORD = "\\p{Lu}[\\p{L}\\p{M}'’]*(?:[-‐‑]\\p{Lu}[\\p{L}\\p{M}'’]*)*";
const NAME = `(?:\\p{Lu}\\.[ \\t]*)?${PARTICLE}*${WORD}(?:[ \\t]+${PARTICLE}*${WORD})*`;
const PROF = new RegExp(`(?<![\\p{L}]|(?<!\\p{L})\\p{Lu}\\.\\s?)${TITLE}\\s*${NAME}`, 'gu');
const PROF_LINE = new RegExp(`^${TITLE}\\s*${NAME}(?:[ \\t]*\\.)?(?:[ \\t]*[,/&][ \\t]*(?:${TITLE}\\s*)?${NAME}\\.?)*$`, 'u');
const SUBJECT_PROF = new RegExp(`^(.{2,60}?)\\s+(${TITLE}\\s*${NAME}\\.?)$`, 'u');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const maskWords = (text, words, label) => words.length
  ? text.replace(new RegExp(`(?<![\\p{L}])(?:${words.map(escapeRe).join('|')})(?![\\p{L}])`, 'gu'), label)
  : text;

export const maskTeachers = (text, surnames = []) => maskWords(text.replace(PROF, '[PROFESSEUR]'), surnames, '[PROFESSEUR]');

// Masque chaque partie du nom saisi, écrite avec une majuscule initiale ou en capitales.
export function maskStudent(text, name) {
  const words = (name || '').trim().split(/[\s-]+/).filter(w => w.length >= 3 && !/^(des|les|van|von|ben)$/i.test(w));
  const forms = words.flatMap(w => [w[0].toUpperCase() + w.slice(1).toLowerCase(), w.toUpperCase()]);
  return maskWords(text, [...new Set(forms)], '[ÉLÈVE]').replace(/\[ÉLÈVE\](?:[\s-]+\[ÉLÈVE\])+/g, '[ÉLÈVE]');
}

// --- Nature d'un fragment de texte ---
const VALUE = /^(?:[\d\s.,/+%()-]+|\d+(?:er|e|ème|eme)(?:\s*\/\s*\d+)?|abs\.?|disp\.?|n\.?\s?not[ée]?\.?|n\.?\s?[ée]v\.?|inapte|[A-E][+-]?|n\.?e\.?|n\/a|--?|–|—)$/i;
const LEVEL = /^(non acquis|en cours d acquisition|partiellement acquis|acquis|depasse|non atteints?|partiellement atteints?|atteints?|depasses?|(tres bonne |bonne )?maitrise( (insuffisante|fragile|satisfaisante|tres bonne|bonne))?|non evaluee?|absente?|dispensee?|tb|tbm|ms|mf|mi|ab|eca|na|pa)$/;
const HEADER = /^(matieres?|disciplines?|professeurs?|enseignants?|notes?|rang|classement|competences?|(liste des )?competences( evaluees)?|elements? (du programme|travailles?).*|positionnement|coef(ficient)?s?|moy(enne)?s?( (de l |de la |du )?(eleve|classe|groupe|generale|mini|maxi|min|max))?|eleve|classe|groupe|mini?|maxi?|appreciations?( (generales?|des professeurs|du professeur))?|nombre d eleves)$/;
const SERVICE = /^\*|Le service ne sera pas imprimé|Tout réduire/i;
// Titres de section et boutons de l'interface copiés avec le tableau.
const SECTION = /^((reduire|deployer) la ligne|tronc commun|(enseignements? (de |d )?)?(specialites?|options?|optionnels?|obligatoires?|facultatifs?|communs?))$/;
const SUBJECT = /^((tp|td|ap|groupe|option|spe|specialite) )?(math|francais|hist\b|histoire|geo\b|geographie|emc\b|ens(eignement)?s? (moral|scient)|anglais|espagnol|allemand|italien|portugais|chinois|japonais|arabe|russe|occitan|breton|basque|latin\b|grec\b|lv ?[abc123]\b|lca\b|llcer|langues? |e ?p ?s\b|education |ed (physique|musicale)|physique|phys\b|chimie|sciences? |sc |svt\b|s v t\b|s ?i\b|techno|ses\b|nsi\b|snt\b|philo|humanites|hlp\b|hggsp|arts?\b|musique|theatre|numerique|stmg|management|droit\b|economie|eco\b|biologie|vie de classe|vie scolaire)/;
const APPRECIATION_WORD = /\b(est|sont|ont|doit|doivent|faut|reste|restent|peut|peuvent|bon|bons|bonne|bonnes|bien|tres|trop|assez|manque|travail|resultats?|efforts?|trimestre|semestre|attention|serieux|serieuse|ensemble|progres|participation|investissement|attitude|poursuivre|continuer|insuffisante?s?|fragiles?|satisfaisante?s?|agreable|excellente?|eleves?|bravo|felicitations|encouragements)\b/g;
const INFINITIVE = /^(s |se )?[a-z]{2,}(er|ir|re|oir)\b/;
const ADVICE = /^(poursuivre|continuer|perseverer|maintenir|faire|travailler|gagner|veiller|participer|rester|se ressaisir|se mettre|s investir|s impliquer|premier|dernier)\b/;
const hits = s => (fold(s).match(APPRECIATION_WORD) || []).length;
const isKnownSubject = s => s.length <= 60 && SUBJECT.test(fold(s)) && !hits(s);
// Un infinitif initial signale en général un intitulé de compétence, sauf conseil courant.
const isSkill = s => INFINITIVE.test(fold(s)) && !ADVICE.test(fold(s));
const isSentence = s => !isSkill(s) && !LEVEL.test(fold(s)) && (/[.!?…]\s*$/.test(s) ? 2 : 0) + hits(s) + (s.length > 60 ? 1 : 0) >= 2;

const hasLetters = s => /\p{L}/u.test(s);

/** Découpe chaque ligne et cellule en fragments utiles. */
function tokenize(text) {
  const tokens = [];
  let gap = false; // vrai si des lignes vides précèdent le fragment
  const push = t => { tokens.push({ ...t, gap }); gap = false; };
  for (const line of text.replace(/\r\n?/g, '\n').replace(/\u00a0|\u202f/g, ' ').split('\n')) {
    if (!line.trim()) { gap = true; continue; }
    const cells = line.split('\t').map(c => c.trim());
    const tabular = cells.filter(Boolean).length >= 2;
    cells.forEach((cell, i) => {
      if (!cell) return;
      const first = tabular && i === 0;
      if (SERVICE.test(cell) || SECTION.test(fold(cell))) { push({ kind: 'service' }); return; }
      if (PROF_LINE.test(cell)) { push({ kind: 'prof', text: cell }); return; }
      if (!hasLetters(cell) || VALUE.test(cell)) { push({ kind: 'value' }); return; }
      if (HEADER.test(fold(cell))) return;
      const joined = cell.match(SUBJECT_PROF);
      if (joined && !hits(joined[1]) && (first || isKnownSubject(joined[1]))) {
        push({ kind: 'text', text: joined[1], first });
        push({ kind: 'prof', text: joined[2] });
      } else push({ kind: 'text', text: cell, first });
    });
  }
  return tokens;
}

/**
 * Transforme le texte brut en lignes classées :
 * { text, type: 'matiere'|'appreciation', checked, memorized, doubt, profs }.
 * `profs` sert uniquement à l'affichage local, jamais à l'envoi.
 * Rien de textuel ne disparaît : un fragment écarté reste présent avec checked=false.
 */
export function classifyBulletin(text, memory = {}) {
  const { matieres = new Set(), ignored = new Set(), excluded = new Set() } = memory;
  const tokens = tokenize(text);
  const surnames = [...new Set(tokens.filter(t => t.kind === 'prof')
    .flatMap(t => t.text.replace(new RegExp(TITLE, 'gu'), ' ').split(/[\s,/&.-]+/))
    .filter(w => w.length >= 4 && w === w.toUpperCase()))];
  for (const t of tokens) if (t.kind === 'text') {
    t.raw = t.text;
    t.text = maskTeachers(t.text, surnames);
  }
  const structured = tokens.some((t, i) => t.kind === 'text' && tokens[i + 1]?.kind === 'prof' && !hits(t.raw));

  const blocks = [];
  const orphans = { subject: null, texts: [] };
  let block = null;
  tokens.forEach((t, i) => {
    if (t.kind === 'service') { if (block) block.closed = true; return; }
    if (t.kind === 'value') { if (block) block.valued = true; return; }
    if (t.kind === 'prof') {
      if (!block) return;
      // Co-enseignement : plusieurs professeurs, chacun avec son appréciation éventuelle.
      if (!block.profs.includes(t.text)) block.profs.push(t.text);
      block.prof = t.text;
      block.closed = false;
      // Un texte court collé au professeur peut être une matière non reconnue.
      const prev = tokens[i - 1];
      if (prev.kind === 'text' && !t.gap && prev !== block.subject && !isSentence(prev.raw)) block.suspect = true;
      return;
    }
    const next = tokens[i + 1];
    const nextProf = next?.kind === 'prof';
    // Trois chiffres d'affilée ou plus : début d'une ligne de notes, donc d'une matière.
    const scores = [1, 2, 3].every(n => tokens[i + n]?.kind === 'value');
    // Un nouveau bloc n'est plausible qu'après une appréciation, une ligne sans
    // appréciation ou une fin de service.
    const ready = !block || block.closed || (block.texts.length ? block.texts.some(x => isSentence(x.raw)) : block.valued);
    const label = t.raw.length <= 60 && !hits(t.raw) && !LEVEL.test(fold(t.raw));
    const known = isKnownSubject(t.raw);
    const remembered = matieres.has(t.text) || excluded.has(t.text);
    const starts = remembered || (!ignored.has(t.text) && (
      (t.first && label) ||
      (nextProf && (label || known) && (!next.gap || ready)) ||
      (next?.kind === 'value' && (ready || scores) && label && !isSkill(t.raw)) ||
      (known && (ready || !structured))));
    if (starts) { block = { subject: t, texts: [], profs: [], prof: null, closed: false, valued: false }; blocks.push(block); }
    else {
      if (block?.closed) block.suspect = true;
      t.prof = block?.prof;
      (block || orphans).texts.push(t);
    }
  });

  const rows = orphans.texts.map(t => ({ text: t.text, type: 'appreciation', checked: false, memorized: ignored.has(t.text), doubt: false }));
  for (const b of blocks) {
    const name = b.subject.text;
    const keepBlock = !excluded.has(name) && !name.endsWith('*');
    const candidates = b.texts.filter(t => !ignored.has(t.text) && !LEVEL.test(fold(t.raw)));
    // Les compétences précèdent l'appréciation : on garde à partir de la première vraie phrase.
    // La sélection se fait professeur par professeur, pour n'en perdre aucun.
    const kept = new Set();
    let unsure = !candidates.length;
    for (const prof of new Set(candidates.map(t => t.prof))) {
      const group = candidates.filter(t => t.prof === prof);
      let start = group.findIndex(t => isSentence(t.raw));
      if (start < 0) {
        // Texte court placé avant les professeurs : sans doute une compétence.
        if (!prof && group.length < candidates.length) { unsure = true; continue; }
        start = group.length - 1;
        if (isSkill(group[start].raw)) unsure = true;
      }
      if (start > 0) unsure = true;
      group.slice(start).forEach(t => kept.add(t));
    }
    const doubt = keepBlock && (!!b.suspect || unsure);
    rows.push({ text: name, type: 'matiere', checked: keepBlock, memorized: matieres.has(name) || excluded.has(name), doubt,
      profs: b.profs, silent: !keepBlock && !b.texts.length });
    for (const t of b.texts) rows.push({ text: t.text, type: 'appreciation', checked: keepBlock && kept.has(t), memorized: ignored.has(t.text), doubt: false, prof: t.prof });
  }
  return rows;
}

/** Reconstruit les couples matière / appréciation et signale tout ce qui n'est pas transmis. */
export function buildPairs(rows, specialites = new Set()) {
  const pairs = [], missing = [], count = new Map();
  let current = null;
  const flush = () => {
    if (!current) return;
    const { base, parts, aVerifier, profs } = current;
    if (!parts.length) { missing.push(base); return; }
    // Deux groupes d'une même matière restent distincts pour l'IA et la matrice.
    const n = (count.get(base) || 0) + 1;
    count.set(base, n);
    const matiere = n > 1 ? `${base} (${n})` : base;
    pairs.push({ matiere, appreciation: parts.join(''), isSpecialite: specialites.has(matiere), aVerifier, profs });
  };
  let open = true;
  for (const row of rows) {
    if (row.type === 'matiere') {
      flush();
      open = row.checked;
      current = open ? { base: row.text, parts: [], aVerifier: !!row.doubt, profs: row.profs || [] } : null;
    } else if (row.checked && open) {
      if (!current) current = { base: 'Matière inconnue', parts: [], aVerifier: true, profs: [] };
      // « / » sépare les appréciations de professeurs différents.
      if (current.parts.length) current.parts.push(row.prof === current.last ? ' ' : ' / ');
      current.parts.push(row.text);
      current.last = row.prof;
    }
  }
  flush();
  return { pairs, missing };
}
