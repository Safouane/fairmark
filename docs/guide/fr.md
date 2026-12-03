# Fairmark — guide de l’enseignant

*Des notes justes. Des preuves claires.*

Fairmark fonctionne entièrement sur votre ordinateur, sans internet ni compte. Ce guide suit une année scolaire : installer, préparer, enseigner chaque jour, évaluer, corriger, accompagner les élèves et présenter son travail à l’inspection.

## 1. Installer

1. Lancez `Fairmark_<version>_x64-setup.exe` (depuis une clé USB, par exemple). Aucun droit administrateur n’est nécessaire.
2. Si Windows affiche « Windows a protégé votre ordinateur », cliquez sur **Informations complémentaires → Exécuter quand même** (le programme n’est pas encore signé).
3. Vos données sont dans `%APPDATA%\app.fairmark.teacher\` : la base, une sauvegarde automatique par jour (dossier `backups`) et les modèles d’IA. Désinstaller ou mettre à jour Fairmark ne les efface pas.

**Changer d’ordinateur :** installez Fairmark sur le nouveau PC, puis copiez-y le dossier `%APPDATA%\app.fairmark.teacher\` de l’ancien. Fairmark crée alors une nouvelle clé de signature et l’inscrit dans le journal : c’est normal.

## 2. Premier démarrage (environ 15 minutes)

1. **Paramètres** : choisissez la langue (français, العربية, English) et le thème.
2. **Vous utilisiez ExamForger ?** Dans **Paramètres → Importer depuis ExamForger v1**, choisissez le dossier qui contient `ExamForger.exe` et `db.sqlite3`. Banques, questions, images, classes, examens et résultats sont repris en une fois, avec toutes les notes inchangées. Lisez le rapport : il signale les questions non reprises (par exemple un QCM sans bonne réponse cochée).
3. **Élèves → Importer depuis Massar** : choisissez l’export Excel de Massar (une feuille par classe). Les élèves sont reconnus par leur code Massar ; réimporter plus tard met la liste à jour sans doublon.
4. **Planification → Programme** : créez la matière, ses unités, leçons et objectifs (ou complétez ceux importés). Les objectifs servent à mesurer la maîtrise des élèves.
5. **Planification → Emploi du temps** : indiquez la rentrée, la fin d’année, les vacances, puis vos créneaux (classe, jour, heures).
6. **Planification → Progression** : pour chaque classe, choisissez la matière puis la semaine prévue de chaque leçon. **Remplir** répartit les leçons automatiquement ; **Copier depuis…** reprend la progression d’une autre classe du même niveau ; **Importer (Excel)** lit un tableau « leçon / semaine ».

## 3. Chaque jour : l’écran Aujourd’hui

- Les séances du jour apparaissent avec la leçon prévue par la progression.
  - **Fait** : la séance a eu lieu, la leçon continue à la prochaine séance.
  - **Fait · leçon terminée** : la leçon est finie.
  - **…** : choisir une autre leçon, ajouter une note (activités, devoirs), ou marquer la séance **reportée** ou **annulée** avec un motif.
- Un bandeau signale les séances récentes non renseignées : un clic sur **Renseigner** suffit.
- Une erreur ? Ouvrez la séance et cliquez sur **Corriger** : elle revient à « prévue » et la correction est conservée dans le journal.
- La carte **Couverture du programme** compare, pour chaque classe, les leçons terminées à ce qui était prévu à cette date (le trait).
- **Code du jour** (carte Journal d’activité) : recopiez-le de temps en temps dans votre cahier de textes papier. Il « ancre » votre journal hors de l’ordinateur.

## 4. Questions et examens

- **Banque de questions** : QCM (une ou plusieurs réponses), vrai/faux, appariement, texte à trous (saisie ou banque de mots), réponse courte, rédaction, code. Formules mathématiques et images sont possibles. Rattachez chaque question à un ou plusieurs objectifs.
- **Examens → Nouvel examen** : ajoutez des questions, réglez la durée, le mode, la langue, le mélange, le travail en binôme et, pour les questions ouvertes, la correction par IA.
- **Publier la version** fige l’examen : les fichiers distribués restent valables même si vous modifiez les questions ensuite.
- **Série (sujets parallèles)** : donnez le même nom de série aux sujets A, B… d’un même devoir. Leurs notes pourront être exportées ensemble, une note par élève.
- **Exporter pour** une classe produit un seul fichier `.html` à copier sur les postes des élèves. **Imprimer** donne une version papier.

### Importer des questions depuis un fichier (ou une IA)

**Dans une banque → Importer dans cette banque…** ajoute la liste de questions à cette banque, à la suite de celles qui y sont déjà. **Banque → Importer…** ajoute d’un coup autant de questions que vous voulez, depuis un fichier JSON au format `fairmark-questions/1`.

1. **Copier les instructions pour l’IA**, collez-les dans ChatGPT, Claude ou Gemini, puis écrivez votre demande à la suite (« 20 questions sur la dérivation, 2BAC, avec un examen de 55 minutes »). Cochez « Ajouter mes objectifs » pour que l’IA utilise vos codes.
2. Collez la réponse de l’IA dans la case, ou choisissez le fichier `.json` avec ses images (ou un `.zip` qui contient le tout).
3. L’aperçu montre chaque question telle qu’elle apparaîtra, formules comprises. Les questions avec une erreur sont décochées, avec la raison ; celles déjà présentes dans vos banques aussi. Choisissez la banque, et éventuellement un examen brouillon, puis **Importer**.

Les formules dont l’IA a oublié de doubler les barres obliques inverses (`\frac` au lieu de `\\frac`) sont réparées et signalées. Une image absente reste un cadre « Image manquante » : ajoutez-la dans l’aperçu ou plus tard dans l’éditeur (**Choisir l’image…**) ; l’examen ne peut pas être publié avant. Les questions écrites par une IA sont des brouillons : relisez-les avant de publier.

**Programme et plusieurs examens dans un fichier.** Un fichier peut aussi apporter une partie du programme (matière, unité, leçon, objectif, par code) et plusieurs examens, par exemple les sujets A et B d’une même série. L’aperçu montre alors **Programme apporté par le fichier** (éléments nouveaux, déjà présents, titres à mettre à jour) et **Examens brouillons à créer**. Si un code du fichier contredit votre programme (autre type, autre place), l’import est bloqué avec l’explication. Réimporter le même fichier ne crée rien de nouveau.

**Exporter en JSON** produit le même format, images incluses : la banque ouverte, ou **toutes les banques** quand aucune n’est choisie. **Importer une banque…** recrée alors chaque banque sous son nom (une banque du même nom est complétée).

## 5. Le jour de l’examen

1. Copiez le fichier `.html` sur chaque poste (clé USB) et ouvrez-le dans le navigateur. Aucune connexion n’est nécessaire.
2. L’élève choisit son nom (et son binôme si l’examen le permet), répond, puis enregistre ses réponses : le fichier est sauvegardé sur le poste. En cas de coupure, les réponses sont conservées dans le navigateur.
3. Récupérez les fichiers de réponses par clé USB, ou avec **LocalSend** : activez le réseau seulement après l’examen.

## 6. Ramasser et corriger

- **Résultats → Importer un dossier (clé USB)…** : Fairmark vérifie chaque fichier (copie modifiée après l’examen, doublon, mauvais examen, élève inconnu) et explique tout refus dans le rapport d’import.
- **Recevoir via LocalSend** : choisissez le dossier de réception de LocalSend ; les copies sont importées automatiquement à leur arrivée.
- Les questions fermées sont corrigées immédiatement. La liste de ramassage indique qui n’a pas encore rendu sa copie.
- **Ajuster** une note demande toujours un motif ; il figure dans le dossier d’inspection.
- **Exports** : Excel (résultats et analyse) et **Notes pour Massar** (une feuille par classe, dans l’ordre de la liste).
- **Analyse** : difficulté et discrimination de chaque question, distribution des notes, maîtrise de chaque objectif.
- **Série** : si l’examen fait partie d’une série, cochez **Toute la série « … »** avant d’exporter : une seule liste, une note par élève, quel que soit le sujet qu’il a eu.

### Copies papier

Pour un examen passé sur papier, choisissez l’examen et la classe dans **Résultats**, puis **Copies papier** (l’examen doit être publié). Une grille montre une ligne par élève et une colonne par question ; tapez ce qui est écrit sur chaque copie :

- un nombre : les points obtenus (`1,5` ou `1.5`, par quarts de point) ;
- `-` : rien d’écrit ; `=` : tous les points ;
- `a`, `b`, `c`… : la case cochée par l’élève (`a` = la 1re option de la question dans Fairmark) ; Fairmark corrige alors lui-même ;
- sur une question à critères, **Entrée** ouvre les critères à cocher.

**Entrée** ou les flèches passent à la case suivante. Les erreurs (note trop haute, case inconnue…) s’affichent sur la ligne. **Enregistrer** crée ou met à jour les copies, marquées **Papier** dans les résultats. Ces notes comptent dans l’analyse des questions et la maîtrise des objectifs, ne passent jamais par la correction par IA, et chaque saisie est inscrite au journal d’activité. Une note déjà ajustée à la main garde son ajustement.

### Correction des réponses ouvertes par IA

1. **Paramètres → Correction par IA** : ajoutez un modèle (fichier `.gguf` depuis une clé USB, ou un modèle déjà présent dans Ollama). Fairmark indique s’il tient dans la mémoire de l’ordinateur.
   - Recommandé, même sur un portable de 4 Go : **Gemma 4 E2B** (fichier `gemma-4-E2B-it-Q4_K_M.gguf`, ≈ 27 s par réponse sur un i5 de 4 Go). Fermez les autres programmes pendant la correction.
   - Évitez les modèles de 1 B : rapides, mais ils notent mal.
   - Cliquez sur **Vérifier la qualité** : le modèle corrige 8 réponses de référence et Fairmark indique s’il « note comme l’enseignant », s’il est « correct, à vérifier » ou « peu fiable », avec sa vitesse sur votre PC.
   - Vous pouvez changer de modèle à tout moment.
2. **Résultats → Correction IA → Corriger avec l’IA** : la correction tourne en arrière-plan (pause et reprise possibles). Comptez 20 à 60 secondes par réponse selon le PC.
3. La liste **À revoir** rassemble les cas douteux (modèle peu sûr, 0 point sur une réponse rédigée, réponse inutilisable). Ouvrez la copie, lisez les critères et l’extrait cité, ajustez si besoin.
4. **Comparer avec un autre modèle** fait corriger les mêmes réponses par un second modèle sans toucher aux notes ; vous adoptez ses notes ou non. Vos propres ajustements restent prioritaires.

## 7. Soutien

- Après une évaluation, Fairmark propose des groupes : « 6 élèves sous 50 % sur AN.2.2 ». **Créer le groupe** le prépare en un clic.
- Sur la page du groupe : notez chaque séance de soutien, choisissez l’**évaluation de suivi**, puis **Clôturez** avec un bilan. La maîtrise avant / après est calculée automatiquement.

## 8. Dossier d’inspection

1. **Dossier** : vérifiez l’état (journal intègre, séances renseignées).
2. Indiquez l’enseignant, l’établissement, la matière, la période et les classes. Option : remplacer les noms des élèves par S-001, S-002… dans le rapport.
3. **Aperçu et impression (PDF)** : choisissez « Microsoft Print to PDF » pour obtenir le PDF.
4. **Exporter (.zip)** produit le dossier complet : rapport, journal signé, copies des élèves, et `verify.html`. L’inspecteur ouvre `verify.html` (sans internet), y dépose le `.zip` et obtient un résultat vert ou rouge.
5. Si l’inspecteur note le **code de la dernière entrée** sur son rapport de visite, enregistrez ce code dans **Dossier → Points de contrôle et ancrages**.

## 9. Sauvegardes

- Une sauvegarde est faite automatiquement chaque jour au premier démarrage (les 14 dernières sont gardées) dans `%APPDATA%\app.fairmark.teacher\backups\`.
- **Paramètres → Sauvegarder maintenant** en fait une tout de suite. Copiez régulièrement ce dossier sur une clé USB.

## 10. En cas de problème

| Problème | Que faire |
|---|---|
| « Fichier modifié après l’examen » à l’import | La copie a été modifiée après avoir été enregistrée par l’élève : elle n’est pas importée. |
| « Copie déjà reçue pour cet élève » | Fairmark garde la première copie. Pour la remplacer : supprimez-la (motif journalisé) puis importez la nouvelle. |
| « Mémoire insuffisante pour ce modèle » | Fermez les autres programmes ou choisissez un modèle plus léger. |
| L’IA est lente | Normal sur un petit PC : laissez-la tourner (pause possible) ou utilisez un modèle plus léger. |
| « Le journal ne se vérifie pas » | N’exportez pas de dossier ; restaurez la dernière sauvegarde et demandez de l’aide. |
