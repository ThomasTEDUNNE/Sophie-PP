# SOPHIE PP — version web 0.2.0

Migration de `legacy/PP.py` (Streamlit) vers une application web statique Vite/JavaScript. Le fichier Python original est conservé sans modification. Aucun serveur Python requis.

## Installation locale

Node.js 22 ou supérieur.

```sh
npm install
npm test
npm run dev
npm run build
```

## Cloudflare Pages

Créer un dépôt GitHub `Sophie-PP` (privé conseillé pendant le développement), importer le contenu de ce dossier, puis le connecter à Cloudflare Pages :
- branche de production : `main` ;
- commande : `npm run build` ;
- répertoire de sortie : `dist` ;
- Node.js : 22 ;
- nom de projet suggéré : `sophie-pp` (selon disponibilité).

Après validation du déploiement, ajouter son URL confirmée au HUB. Aucune clé API dans le dépôt, ni dans les variables de build.

## IA et confidentialité

Même logique de configuration que SOPHIE Appréciations (`v2-glass`) : Gemini, OpenAI, Mistral ; liens officiels ; détection et test automatique sur un exemple fictif ; priorité aux modèles légers stables ; gestion des quotas et erreurs. Adaptation du format à l'analyse PP. Le prompt de rédaction est modifiable en session ; le contrat JSON technique est fixe. Les clés restent en mémoire, jamais dans le stockage local ni dans les fichiers. Chaque origine web a sa configuration séparée ; le partage inter-applications des clés n'est pas implémenté. Le service historique d'humanisation d'Appréciations n'est pas appelé : il ne fournit pas la matrice PP.

L'extraction par longueur et ponctuation reste heuristique. Vérifiez et corrigez chaque ligne avant transmission ; le masquage par civilités ne suffit pas à anonymiser. Le nom utilisé sur le PDF n'est jamais envoyé. Les données restent en mémoire tant qu'aucune analyse n'est lancée ; l'envoi à un fournisseur externe nécessite l'accord de l'établissement. Les réponses IA doivent être relues. Le prompt ne doit pas contenir d'informations personnelles. Le PDF et la fusion sont calculés localement via pdf-lib. Aucune garantie de conformité réglementaire par le seul usage de cette application.

## État de vérification

Tests Node sur extraction, prompt, validation JSON, classement, alertes, choix de modèle, tri et appels API simulés. L'installation des dépendances npm a échoué dans l'environnement de création (DNS inaccessible) : build Vite, PDF réels et essais navigateur/API restent à valider après installation. Pas de service worker à ce stade. Ne pas utiliser de données réelles avant recette et validation institutionnelle.

## Interface Glass 0.2.0
Navigation latérale rétractable, importation, vérification, appréciations, configuration IA avec prompt modifiable et fusion PDF. La seule préférence persistée est l'état du menu latéral. Les clés et bulletins restent en mémoire, hors envoi IA explicitement autorisé.

Déploiement Cloudflare Pages : commande `npm run build`, sortie `dist`, branche `main`.
