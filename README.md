# SOPHIE PP — 0.3.0 Glass

Nouvelle référence : App.vue et main.ts fournis par l'auteur le 4 décembre 2026. La version Vue/Vite remplace la migration du Python. L'ancienne version reste dans l'historique Git.

## Fonctionnement
- Découpe automatique, correction manuelle, mémoire de classe et découpe via mémoire.
- Cases Spé, mémorisées entre élèves ; prompt personnalisé, mode élève/classe.
- IA personnelle Gemini, OpenAI, Mistral : détection dynamique et test technique, identifiants stables, spécialités transmises, validation du JSON.
- Appréciations détaillées/courtes, mentions, copie, matrice et PDF A4 via jsPDF et AutoTable ; élève suivant.
- Le guide Drive d'origine est conservé. Le PDF aide_api.pdf n'était pas fourni ; accès direct aux fournisseurs. Le module fusion PDF de la migration précédente n'est pas dans la source Vue et ne fait pas partie de cette version.

Les clés ne sont pas persistées ; le prompt reste local. La mémoire de classe reste en session. Les textes doivent être vérifiés avant tout envoi à un fournisseur autorisé. Aucun appel IA ne garantit à lui seul l'anonymisation ou la conformité RGPD.

## Développement et déploiement
Node 22+, npm install, npm test, npm run build. Cloudflare Pages : main, npm run build, dist. Les tests simulent les API ; tester avec des bulletins fictifs avant usage.
