<div align="center">

<p>
  <a href="README.md"><img src="docs/assets/lang-fr-active.svg" alt="Français" height="36"></a>
  <a href="README.ar.md"><img src="docs/assets/lang-ar.svg" alt="العربية" height="36"></a>
  <a href="README.en.md"><img src="docs/assets/lang-en.svg" alt="English" height="36"></a>
</p>

<img src="docs/assets/logo.svg" alt="Fairmark" width="72" height="72">

# Fairmark

**Des notes justes. Des preuves claires.**

*Application gratuite d’enseignement et d’évaluation **100 % hors ligne** pour les enseignants — sans compte, sans abonnement et sans connexion internet.*

<p>
  <a href="https://github.com/Safouane/fairmark/releases/latest/download/Fairmark-Setup-Windows-x64.exe">
    <img src="docs/assets/download-fr.svg" alt="Télécharger Fairmark pour Windows (Gratuit)" width="380">
  </a>
</p>

<p>
  <sub>Windows 10 / 11 (64 bits) · Aucun droit administrateur requis · <a href="https://github.com/Safouane/fairmark/releases/latest">Tous les fichiers &amp; vérificateur <code>verify.html</code></a></sub>
</p>

</div>

---

Fairmark est une application de bureau conçue pour les établissements sans internet fiable (refonte complète d’ExamForger). L’enseignant planifie son année, construit ses examens à partir d’une banque de questions et les distribue aux élèves sous forme d’un **seul fichier HTML** (clé USB ou LocalSend). Les copies reviennent : les questions fermées sont corrigées instantanément, et les réponses ouvertes peuvent être corrigées par un petit modèle d’IA directement sur l’ordinateur de l’enseignant. Le cahier de textes, la couverture du programme, les groupes de soutien et chaque ajustement de note sont conservés dans un **journal infalsifiable**, prêt pour l’inspection.

Interface disponible en **français**, **arabe (RTL)** et **anglais**.

**Guides complets de l’enseignant :** [Français](docs/guide/fr.md) · [العربية](docs/guide/ar.md) · [English](docs/guide/en.md)

---

## Installer Fairmark (en 3 étapes simples)

Vous n’avez besoin **d’aucun compte GitHub**, d’aucune connaissance informatique et d’aucun droit administrateur.

1. **Téléchargez l’installateur** en cliquant sur le bouton **« Télécharger Fairmark (Windows) »** ci-dessus.
   Votre navigateur enregistre le fichier **`Fairmark-Setup-Windows-x64.exe`** dans votre dossier *Téléchargements*.
2. **Double-cliquez** sur `Fairmark-Setup-Windows-x64.exe` pour lancer l’installation.
   - > **Avertissement Windows SmartScreen :** Fairmark est un logiciel libre dont l’installateur n’est pas encore signé numériquement. Si Windows affiche un écran bleu *« Windows a protégé votre ordinateur »*, cliquez sur **Informations complémentaires**, puis sur **Exécuter quand même**.
3. **Suivez l’assistant** (suivant → installer). L’icône **Fairmark** apparaît sur votre Bureau et dans le menu Démarrer. Après l’installation, **internet n’est plus jamais nécessaire** (le composant WebView2 est inclus pour les PC hors ligne).

> **Où sont mes données ?**
> Tout reste sur votre ordinateur, dans `%APPDATA%\app.fairmark.teacher\` (base de données, sauvegardes automatiques quotidiennes et modèles d’IA). Mettre à jour ou réinstaller Fairmark **n’efface jamais vos données**.

---

## Démarrage rapide (exemple en 5 minutes)

Voici comment faire passer votre premier contrôle sans connexion internet :

1. **Importer vos classes** : ouvrez **Élèves → Importer depuis Massar** et choisissez votre fichier Excel Massar (en-têtes arabes reconnus automatiquement).
2. **Ajouter des questions** : ouvrez **Banque de questions** et créez quelques questions (QCM, vrai/faux, texte à trous, formules mathématiques, images) — ou importez-en plusieurs dizaines d’un coup via **Importer…** (format JSON).
3. **Créer et distribuer l’examen** : ouvrez **Examens → Nouvel examen**, ajoutez vos questions, cliquez sur **Publier la version**, puis **Exporter pour une classe**. Fairmark crée un seul fichier `.html` autonome.
4. **Faire passer le contrôle** : copiez ce fichier `.html` sur les postes des élèves (clé USB) et ouvrez-le dans le navigateur. Chaque élève choisit son nom, répond, puis enregistre sa copie (`.efsub.json`).
5. **Corriger et exporter vers Massar** : récupérez les copies (clé USB ou **LocalSend**), cliquez sur **Résultats → Importer un dossier**, consultez les notes sur 20 et l’analyse des questions, puis cliquez sur **Notes pour Massar** pour obtenir votre feuille Excel prête à l’emploi.

---

## Fonctionnalités principales

| Domaine | Ce que l’enseignant peut faire |
|---|---|
| **Aujourd’hui** | Voir les séances du jour et renseigner chacune en un clic avec la leçon prévue, suivre la couverture par classe, les corrections en attente et les groupes de soutien suggérés. |
| **Planification** | Emploi du temps, calendrier scolaire (vacances), progression annuelle par classe (répartition automatique, copie, import Excel), cahier de textes hebdomadaire et programme (matière → unité → leçon → objectif). |
| **Banque de questions** | Fluide même avec plus de 5 000 questions : recherche instantanée, filtres, éditeur riche avec formules (KaTeX), images, textes à trous et objectifs. |
| **Import JSON / IA** | Importer des dizaines de questions en une fois depuis un fichier JSON (par exemple généré avec ChatGPT, Claude ou Gemini à l’aide des instructions copiées par Fairmark), avec aperçu, vérification des formules, images/SVG et détection des doublons. |
| **Examens hors ligne** | Publier une version figée, exporter un fichier `exam.html` autonome par classe (compatible avec d’anciens navigateurs, ES2017) ou imprimer une version papier. |
| **Résultats & Copies papier** | Importer par dossier/USB ou recevoir automatiquement via LocalSend (les copies modifiées ou en double sont refusées), saisir des copies papier en grille rapide, ajuster une note avec motif obligatoire, exporter vers Excel et Massar. |
| **Correction par IA locale (facultative)** | Un modèle hors ligne (via le moteur `llama.cpp` intégré, sans Ollama requis) corrige les réponses ouvertes critère par critère. Fonctionne dès 4 Go de RAM (ex. **Gemma 4 E2B**). Les ajustements de l’enseignant priment toujours. |
| **Soutien scolaire** | Groupes suggérés automatiquement selon les résultats (*« 6 élèves sous 50 % sur AN.2.2 »*), suivi des séances et comparaison de la maîtrise avant/après. |
| **Élèves (Massar)** | Import direct des listes de classes depuis les exports Excel Massar, avec mise à jour sans doublon par code Massar. |
| **Journal infalsifiable & Dossier d’inspection** | Journal chaîné par hachage avec clé de signature Windows et points de contrôle quotidiens. Un clic exporte un dossier `.zip` complet avec rapport imprimable, preuves et vérificateur autonome `verify.html` (verdict vert/rouge hors ligne). |
| **Migration ExamForger v1** | Import complet en un clic depuis votre ancien dossier ExamForger (jamais modifié), en conservant toutes les banques, images, classes, examens et notes à l’identique. |

---

## Questions fréquentes (FAQ)

**Fairmark est-il gratuit ? Faut-il un compte ?**
Oui, Fairmark est 100 % gratuit et open source (licence GNU GPL v3). Aucun compte, aucune inscription et aucune connexion internet ne sont requis.

**Pourquoi Windows affiche-t-il un avertissement bleu (SmartScreen) à l’installation ?**
Ce message apparaît pour tous les nouveaux logiciels gratuits qui n’ont pas acheté de certificat de signature payant auprès de Microsoft. Cliquez simplement sur **Informations complémentaires → Exécuter quand même**. Vous pouvez aussi vérifier l’empreinte du fichier avec `SHA256SUMS.txt` sur la [page des versions](https://github.com/Safouane/fairmark/releases/latest).

**La correction par IA est-elle obligatoire ? Faut-il installer Ollama ?**
Non. Fairmark fonctionne parfaitement sans IA (les QCM, vrai/faux, appariements, textes à trous et grilles papier fonctionnent immédiatement). Si vous souhaitez utiliser la correction par IA pour les réponses ouvertes, **Ollama n’est pas nécessaire** : le moteur `llama.cpp` est déjà inclus. Il suffit d’ajouter un fichier de modèle `.gguf` (recommandé : **Gemma 4 E2B Q4_K_M**, même sur un PC portable de 4 Go) depuis **Paramètres → Correction par IA**.

**Comment transférer mes données sur un autre ordinateur ?**
Installez Fairmark sur le nouveau PC, puis copiez le dossier `%APPDATA%\app.fairmark.teacher\` de l’ancien PC vers le nouveau.

**Fairmark existe-t-il sur macOS ou Linux ?**
L’installateur prêt à l’emploi est actuellement fourni pour **Windows 10/11 (64 bits)**, système le plus répandu dans les établissements. Les fichiers d’examen des élèves (`exam.html`) et le vérificateur d’inspection (`verify.html`) fonctionnent quant à eux sur **tout navigateur** (Windows, macOS, Linux, Chromebook).

---

<details>
<summary><strong>Pour les développeurs (compiler depuis les sources, tests et architecture)</strong></summary>

### Prérequis

- Node.js 22.13+ (24 recommandé) et pnpm 12 (`corepack enable`)
- Rust stable (chaîne MSVC + Windows SDK sur Windows)
- WebView2 (préinstallé sur Windows 10/11)

### Aperçu rapide dans le navigateur (sans Rust)

```bash
pnpm install
pnpm dev
```

Ouvrez `http://localhost:5173`. L’aperçu utilise SQLite WASM en mémoire avec des données de démonstration (5 000 questions, programme, classe et emploi du temps), réinitialisées à chaque rechargement.

### Application de bureau & installateur Windows

```bash
node tools/fetch-llama.mjs   # récupère le binaire llama.cpp épinglé et vérifié par SHA-256
pnpm tauri dev               # lance l’application de bureau en mode développement
pnpm tauri build             # construit l’installateur NSIS
node tools/release.mjs       # assemble Fairmark-Setup-Windows-x64.exe, verify.html, guides et SHA256SUMS.txt
```

### Commandes principales

| Commande | Rôle |
|---|---|
| `pnpm test` | Tous les tests unitaires (correction, journal, planification, base, scoring IA, contrastes WCAG AA) |
| `pnpm typecheck` | Vérification des types sur chaque paquet et l’application Svelte |
| `pnpm --filter @fairmark/teacher build` | Compile le runtime élève (ES2017), le vérificateur et l’interface enseignant |
| `pnpm --filter @fairmark/ui gen` | Régénère `tokens.css` après modification de `tokens.ts` |
| `cd apps/teacher/src-tauri && cargo test --locked` | Tests Rust (SQLite, tableurs, fichiers, runtime IA, import v1) |

### Organisation du dépôt

```text
packages/core          TypeScript pur : schémas, moteur de correction, prompts IA, journal chaîné,
                       planification, analyses, i18n (fr/ar/en), dossier d'inspection, import v1
packages/db            schéma SQLite, migrations, dépôts
packages/ui            jetons de design (clair/sombre, WCAG AA), styles, polices OFL
apps/teacher           SPA SvelteKit + coque Tauri 2 (src-tauri : SQLite, fichiers, Excel, llama-server)
apps/student-runtime   page d'examen élève autonome (un seul fichier HTML, ES2017)
apps/dossier-verifier  verify.html autonome pour la vérification hors ligne des dossiers
tools/                 fetch-llama.mjs, release.mjs, llm-eval, v1-fixture, bench-v1
docs/                  guides utilisateur (fr/ar/en) et documents de conception (01–09)
```

### Documents de conception (en anglais)

- [01 · Audit](docs/01-audit.md) · [02 · Architecture](docs/02-architecture.md) · [03 · Traçabilité](docs/03-traceability.md)
- [04 · Fonctionnalités](docs/04-features.md) · [05 · Design](docs/05-design-system.md) · [06 · Marque](docs/06-brand.md)
- [07 · Feuille de route](docs/07-roadmap.md) · [08 · Publication et pilote](docs/08-pilot.md) · [09 · Fichiers de questions](docs/09-question-files.md)

</details>

---

## Contact

[SAF1](mailto:safouane.boudakkou@taalim.ma)

## Licence

Distribué sous licence [GNU GPL v3](LICENSE).
