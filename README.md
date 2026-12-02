# Fairmark

**Français** · [English](README.en.md) · [العربية](README.ar.md)

*Des notes justes. Des preuves claires.*

Fairmark est une application d’enseignement et d’évaluation hors ligne, pour les établissements sans internet fiable. C’est la refonte d’ExamForger. L’enseignant planifie l’année, construit ses examens à partir d’une banque de questions et les distribue sous forme d’un seul fichier HTML (clé USB ou LocalSend). Les copies des élèves reviennent ; les questions fermées sont corrigées immédiatement, les réponses ouvertes par un petit modèle d’IA sur l’ordinateur de l’enseignant. Le cahier de textes, la couverture du programme, les groupes de soutien et chaque modification de note sont enregistrés dans un journal infalsifiable, prêt pour l’inspection.

Tout fonctionne en local : pas de compte, pas de cloud, pas d’internet après l’installation. L’interface est en français, en arabe (de droite à gauche) et en anglais.

## Ce qui fonctionne aujourd’hui

| Domaine | Ce que l’enseignant peut faire |
|---|---|
| **Aujourd’hui** | Voir les séances du jour et renseigner chacune en un clic, avec la leçon proposée par la progression. Voir les séances à renseigner, la couverture par classe, les corrections en attente et les groupes de soutien suggérés. |
| **Planification** | Emploi du temps et calendrier scolaire (vacances), progression annuelle par classe (répartition automatique, copie depuis une autre classe, import Excel), cahier de textes semaine par semaine, programme (matière → unité → leçon → objectif). |
| **Banque de questions** | Plus de 5 000 questions restent fluides : recherche, filtres, éditeur avec formules (KaTeX), images, textes à trous, objectifs. |
| **Import JSON / IA** | Importer d’un coup des dizaines de questions depuis un fichier JSON, par exemple écrit par ChatGPT, Claude ou Gemini à partir des instructions que Fairmark copie pour vous. Aperçu avant import, formules vérifiées (barres obliques réparées), images et dessins SVG, doublons écartés, examen brouillon en option. Une banque s’exporte dans le même format pour la partager. |
| **Examens** | Construire un examen, publier une version figée, exporter un fichier `exam.html` autonome par classe (fonctionne hors ligne sur d’anciens navigateurs, ES2017), imprimer une version papier. |
| **Résultats** | Importer les copies depuis un dossier ou une clé USB, ou laisser Fairmark surveiller le dossier de réception de LocalSend. Les fichiers modifiés, en double ou inconnus sont signalés, jamais importés. Analyse des questions, maîtrise des objectifs, ajustement de note avec motif obligatoire, exports Excel et Massar. |
| **Correction par IA** | Un modèle local corrige les réponses ouvertes critère par critère, avec extraits et commentaire. Les cas douteux vont dans une liste « à revoir ». L’enseignant peut changer de modèle à tout moment, et un bouton « Vérifier la qualité » mesure sur son PC si un modèle note comme lui. Gemma 4 E2B convient même aux portables de 4 Go. Un second modèle peut être comparé avant d’adopter ses notes. Les ajustements de l’enseignant priment toujours. |
| **Soutien** | Groupes suggérés d’après les résultats (« 6 élèves sous 50 % sur AN.2.2 »), séances de soutien, évaluation de suivi, maîtrise avant/après. |
| **Élèves** | Listes de classes importées depuis les exports Massar (en-têtes arabes reconnus). |
| **Journal d’activité** | En ajout seul, chaîné par hachage, vérifiable en un clic. Une clé de signature, conservée dans le Gestionnaire d’identification Windows, signe un point de contrôle chaque jour ; les codes notés hors de l’ordinateur (rapport d’inspection, cahier papier) sont enregistrés comme ancrages. |
| **Dossier d’inspection** | Un clic exporte un `.zip` : un rapport imprimable (couverture, cahier de textes, évaluations, soutien, notes ajustées, correction par IA, page d’intégrité), le journal complet signé, les copies des élèves comme preuves, et `verify.html`, que l’inspecteur ouvre hors ligne pour obtenir un verdict vert ou rouge. Les noms des élèves peuvent être remplacés par des codes dans le rapport. |
| **Depuis ExamForger v1** | Un seul import reprend banques, questions (formules et `[blancs]` convertis, images), listes de classes, examens et résultats, avec chaque note identique à la v1, depuis le dossier ExamForger (jamais modifié). |

État : version 0.10.0, prête pour un pilote avec quelques enseignants ([liste de contrôle](docs/08-pilot.md)). Restent ouverts : la signature de code de l’installateur et les retours du pilote.

**Guides de l’enseignant :** [Français](docs/guide/fr.md) · [العربية](docs/guide/ar.md) · [English](docs/guide/en.md)

## Installer sur le PC d’un enseignant

Fairmark est une application de bureau Windows distribuée sous forme d’**installateur** (`Fairmark_<version>_x64-setup.exe`, NSIS) :

- installation par utilisateur : **aucun droit administrateur** nécessaire ;
- fonctionne hors ligne : l’installateur de WebView2 est inclus pour les PC qui ne l’ont pas ;
- les données sont dans `%APPDATA%\app.fairmark.teacher\` (base, sauvegardes quotidiennes, modèles d’IA) : réinstaller ou mettre à jour les conserve.

Pour passer à un autre PC : copiez l’installateur, lancez-le, puis copiez le dossier `%APPDATA%\app.fairmark.teacher\` de l’ancien PC si vous voulez garder vos données.

L’installateur n’est pas encore signé : Windows SmartScreen peut avertir la première fois. Choisissez *Informations complémentaires → Exécuter quand même*.

### Modèle d’IA (facultatif)

Ollama n’est **pas** nécessaire : le moteur d’IA (llama.cpp) est inclus dans l’installateur. Il suffit d’un fichier de modèle `.gguf`, que Fairmark ne télécharge pas (il ne se connecte jamais à internet) :

1. Sur un PC connecté, téléchargez une fois un modèle au format GGUF, version **Q4_K_M** (avec LM Studio, ou sur huggingface.co en cherchant le nom du modèle suivi de « GGUF »).
2. Apportez-le sur le PC de l’enseignant (clé USB).
3. **Paramètres → Correction par IA → Ajouter un fichier .gguf…**, puis **Vérifier la qualité** (8 réponses de référence, quelques minutes).

| PC | Catégorie | Exemples | Taille |
|---|---|---|---|
| Portable de 4 Go | Léger | **Gemma 4 E2B** (recommandé) | fichier 3,2 Go, ≈ 1,5 Go en mémoire |
| 8 Go ou plus | Standard | Gemma 4 E4B, Qwen3 4B | ≈ 2,5–5 Go |

Mesuré sur le portable de référence (Acer Extensa, i5-10210U, 4 Go) : Gemma 4 E2B note ≈ 27 s par réponse avec un accord κ 0,91 avec l’enseignant ; Gemma 3 1B est plus rapide (17 s) mais note mal (κ 0,17), il est déconseillé.

Fairmark indique si chaque modèle tient dans la mémoire du PC. Si Ollama est déjà installé, **Chercher les modèles Ollama** ajoute ses modèles en un clic.

## L’essayer sur votre propre PC

**1. Aperçu dans le navigateur (le plus rapide, sans Rust)**

```bash
pnpm install
pnpm dev
```

Ouvrez http://localhost:5173. L’aperçu utilise SQLite en mémoire avec des données de démonstration (5 000 questions, un programme, une classe avec emploi du temps et un trimestre de séances). Les données sont effacées à chaque rechargement.

**2. Application de bureau en mode développement**

```bash
node tools/fetch-llama.mjs
pnpm tauri dev
```

Ouvre la vraie fenêtre de bureau avec la vraie base dans `%APPDATA%\app.fairmark.teacher\`.

**3. Construire l’installateur**

```bash
node tools/fetch-llama.mjs
pnpm tauri build
```

L’installateur est écrit dans `apps/teacher/src-tauri/target/release/bundle/nsis/`. Lancez-le comme n’importe quel programme d’installation.

### Prérequis pour construire

- Node 22.13+ (24 recommandé) et pnpm 12 (`corepack enable`)
- Rust stable avec la chaîne MSVC, et le SDK Windows (Visual Studio Build Tools)
- WebView2 (déjà présent sur Windows 10/11)

## Développement

| Commande | Rôle |
|---|---|
| `pnpm test` | Tous les tests unitaires (correction, journal, planification, base, scoring IA, contrastes) |
| `pnpm typecheck` | Vérification des types de chaque paquet et de l’application Svelte |
| `pnpm dev` | Aperçu navigateur avec données de démonstration (voir plus haut) |
| `pnpm tauri dev` / `pnpm tauri build` | Application de bureau / installateur Windows |
| `node tools/fetch-llama.mjs` | Récupère le moteur llama.cpp épinglé, vérifié par somme de contrôle, dans `apps/teacher/src-tauri/resources/llama` (hors git) |
| `node --experimental-strip-types tools/llm-eval/run.mts --url http://127.0.0.1:8080 --label <nom>` | Mesure à quel point un modèle corrige comme l’enseignant sur le jeu de référence |
| `pnpm --filter @fairmark/ui gen` | Régénère `tokens.css` après modification de `tokens.ts` |
| `node tools/release.mjs` | Après `pnpm tauri build` : rassemble l’installateur, un `verify.html` autonome, les guides et les sommes SHA-256 dans `release/<version>/` |
| `cd apps/teacher/src-tauri && cargo test` | Tests Rust (base, tableurs, fichiers, moteur d’IA, import v1) |

Correction par IA dans l’aperçu navigateur : lancez vous-même un `llama-server` et mettez `VITE_LLAMA_URL=http://127.0.0.1:8080` dans `apps/teacher/.env.development.local`.

### Organisation du code

```
packages/core          TypeScript pur : schémas, moteur de correction, prompts et scoring IA,
                       journal chaîné, planification et couverture, analyses, i18n (fr/ar/en),
                       dossier d'inspection, conversion ExamForger v1
packages/db            schéma SQLite, migrations, dépôts (testés sur node:sqlite)
packages/ui            jetons de design (clair/sombre, contrastes AA vérifiés), styles, polices
apps/teacher           SPA SvelteKit + coque Tauri 2 (src-tauri : pilote SQLite, fichiers,
                       tableurs, moteur llama-server, clé de signature, lecture v1)
apps/student-runtime   la page d'examen des élèves : un seul fichier HTML autonome
apps/dossier-verifier  verify.html, joint à chaque dossier : vérification hors ligne vert/rouge
tools/llm-eval         jeu de référence et outil de comparaison des modèles d'IA
tools/v1-fixture       construit une vraie base ExamForger v1 avec le code de la v1, pour les tests d'import
tools/bench-v1         mesures de performance d'ExamForger v1 (voir l'audit)
docs/                  documents de conception (ci-dessous)
```

## Documentation

Les documents de conception sont en anglais.

| Document | Contenu |
|---|---|
| [01 · Audit](docs/01-audit.md) | Constats sur ExamForger v1 et performances mesurées à 5 000 questions / 500 élèves |
| [02 · Architecture](docs/02-architecture.md) | Pile technique, modèle de données, formats de fichiers, chaîne de correction IA et bibliothèque de modèles |
| [03 · Traçabilité](docs/03-traceability.md) | Journal d’activité, chaîne de hachage, ancrages, dossier d’inspection, catalogue des événements |
| [04 · Fonctionnalités](docs/04-features.md) | Liste priorisée des fonctionnalités |
| [05 · Design](docs/05-design-system.md) | Jetons, RTL, structure de l’écran, règles d’interaction |
| [06 · Marque](docs/06-brand.md) | Nom, palette, typographie |
| [07 · Feuille de route](docs/07-roadmap.md) | Phases 0 à 8 et critères de sortie |
| [08 · Publication et pilote](docs/08-pilot.md) | Construction, listes de contrôle d’installation et de migration, plan du pilote |
| [09 · Fichiers de questions](docs/09-question-files.md) | Format `fairmark-questions/1`, contrôles à l’import, export |

## Licence

[GNU GPL v3](LICENSE), comme ExamForger.
