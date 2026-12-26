# SOPHIE PP — 0.3.10 Glass

Nouvelle référence : App.vue et main.ts fournis par l'auteur le 4 décembre 2026. La version Vue/Vite remplace la migration du Python. L'ancienne version reste dans l'historique Git.

## Fonctionnement
- **Découpe stable (par défaut)** : celle de la 0.3.6, inchangée : automatique, manuelle et via mémoire, avec une mémoire de session.
- **Découpe bêta** : activée par le bouton « Bêta » du bandeau (choix conservé sur l'appareil). Le texte collé est redécoupé à chaque bascule pour comparer ; les deux mémoires sont séparées. Les quatre points suivants ne concernent que la bêta.
- Découpe locale (`src/decoupe.js`) : chaque bloc commence par une matière, reconnue par le professeur ou les chiffres qui la suivent, un dictionnaire et la mémoire de classe. Notes, classements, compétences et professeurs sont écartés ; les cas douteux sont signalés.
- Co-enseignement : les appréciations de plusieurs professeurs sont réunies sous leur matière, séparées par « / ». Les noms des professeurs sont affichés localement, jamais envoyés.
- Correction manuelle unique, réappliquée automatiquement aux bulletins suivants de la classe.
- Nom de l'élève facultatif, masqué dans les appréciations avant l'envoi à l'IA.
- Cases Spé, mémorisées entre élèves ; prompt personnalisé, mode élève/classe.
- IA personnelle Gemini, OpenAI, Mistral : détection dynamique et test technique, identifiants stables, spécialités transmises, validation du JSON.
- Appréciations détaillées/courtes, mentions, copie, matrice et PDF A4 via jsPDF et AutoTable ; élève suivant.
- Le guide Drive d'origine est conservé. Le PDF aide_api.pdf n'était pas fourni ; accès direct aux fournisseurs. Le module fusion PDF de la migration précédente n'est pas dans la source Vue et ne fait pas partie de cette version.

Les clés ne sont pas persistées ; le prompt reste local. En stable, la mémoire de classe reste en session. En bêta, les noms de matières (reconnues, écartées, spécialités) sont conservés sur l'appareil jusqu'à « Réinitialiser la mémoire » ; les textes ignorés restent en session, car ils peuvent concerner un élève. Les textes doivent être vérifiés avant tout envoi à un fournisseur autorisé. Aucun appel IA ne garantit à lui seul l'anonymisation ou la conformité RGPD.

## Développement et déploiement
Node 22+, npm install, npm test, npm run build. Cloudflare Pages : main, npm run build, dist. Les tests simulent les API ; tester avec des bulletins fictifs avant usage.

## Installation PWA
La compilation génère deux icônes PNG et un service worker versionné qui précache exclusivement les fichiers statiques de la version. Les clés API, bulletins et appels aux fournisseurs ne sont jamais mis en cache par ce service worker. Après une première ouverture réussie en ligne, les fonctions locales restent accessibles hors ligne ; l'IA exige Internet. Le guide et l'assistance sont accessibles dans le bandeau. Pour installer : bouton Installer ou menu du navigateur ; sur iOS, Safari > Partager > Sur l'écran d'accueil.
