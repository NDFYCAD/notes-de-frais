# Notes de frais - Cartesyane Conseil

Appli web (GitHub Pages) pour scanner les tickets de restaurant et alimenter le Google Sheet
« Notes de frais - Carteseyane Conseil » : une ligne par ticket, avec HT (625115), TVA (445661) et TTC (455100).

## Fonctionnement

- **Deux scans** :
  - **Scan sûr** : la photo (ou le PDF) est envoyée au script Google, qui la fait lire par Gemini (`gemini_`, réponse JSON
    imposée : enseigne, date, totaux HT / TVA / TTC, détail par taux, type repas / péage / hôtel / avion). Clé dans les
    propriétés du script (menu **Notes de frais > Définir la clé Gemini**), modèle dans Paramètres B8, avec repli sur
    `gemini-flash-latest` puis `gemini-2.5-flash` si ce modèle n'existe pas.
  - **Scan rapide** : lecture sur l'appareil avec Tesseract.js, sans envoi. Les lignes TOTAL HT / TOTAL TVA / TOTAL TTC
    font foi quand elles sont cohérentes, puis le total confirmé par le détail de TVA.
- **Apprentissage** : un nom corrigé à la main (à la validation, ou avec ✏️ dans la Synthèse) est retenu dans l'onglet
  « Apprentissage » (nom lu -> bon nom) et appliqué aux scans suivants, avec les restaurants déjà connus (lecture proche
  ou nom présent dans le texte du ticket). Gemini reçoit aussi cette liste.
- **Photo** à l'unité (appareil photo direct), **plusieurs photos** d'un coup, ou **PDF** de plusieurs pages (pdf.js),
  avec un ou plusieurs tickets par page (découpage automatique de la page en tickets).
- **Écran de validation** : date, catégorie, restaurant, HT / TVA / TTC modifiables, doublons signalés et décochés.
- **Saisie directe dans le classeur** : dans l'onglet Tickets, taper la date, le nom et le TTC (colonnes A, B, F) suffit ;
  `onEdit` complète la catégorie, le taux, le HT, la TVA, les comptes et le justificatif. Menu **Compléter les lignes
  saisies à la main** pour un collage en série. L'appli lit ces lignes comme les autres (synthèse, export).
- **Enregistrement** par le script Google (dossier `serveur/`) : lignes dans l'onglet Tickets, justificatif (photo ou PDF)
  rangé une seule fois dans Drive (`Notes de frais - Justificatifs/AAAA-MM`), lien « Voir » ou « Voir p. N ».
- **Accueil** : un bouton par action (photo, plusieurs photos ou PDF, ticket sans justificatif, indemnités kilométriques,
  jours manquants, synthèse, lien vers le Google Sheet). Le bouton retour du téléphone ramène à l'accueil.
- **Déplacements** :
  - **Indemnités kilométriques** : un trajet (date, trajet, km, aller-retour, commentaire) ou un global du mois.
    Onglet « Indemnités km » créé automatiquement. Taux (€/km) et compte réglables dans Paramètres, lignes 11 et 12
    (0,636 €/km et 625150 par défaut).
  - **Péage, hôtel, billet d'avion** : date, TTC, taux de TVA (20 %, 10 %, 10 % proposés), libellé, commentaire,
    photo du justificatif facultative. Enregistrés dans l'onglet Tickets avec leur catégorie ; catégories et comptes
    ajoutés dans Paramètres D:E s'ils manquent (Péage 625130, Hôtel 625105, Billet d'avion 625100).
- **Manquants** : jours ouvrés sans ticket de repas, par semaine, avec ajout direct (photo ou saisie).
- **Synthèse** d'un mois ou d'une année : repas, péage / hôtel / avion, indemnités kilométriques, total à rembourser,
  graphique des 12 mois, total par restaurant (repas seulement, variantes d'écriture regroupées), écriture comptable,
  et correction du nom d'un ticket (un seul, ou tous ceux qui portent le même nom).
- **Export JePilote** (Synthèse d'un mois) : fichier Excel à importer dans JePilote, Export / Import > Import > Documents.
  Un document par mois, référence `NDF-AAAA-MM` (puis `-2`, `-3` pour un complément), daté du dernier jour du mois,
  journal d'achat. Lignes : charges HT par compte, TVA par taux (colonne TVA renseignée ; tickets à deux taux ventilés),
  indemnités km, et crédit du compte d'associé 455100 avec le tiers (échéance = date de pièce).
  Les tickets et indemnités exportés sont marqués (colonne « Exporté JePilote ») et ne repartent pas au prochain export ;
  une case permet de les réexporter. Copie de chaque export dans l'onglet « Export JePilote ».
  Code du journal (HA par défaut) et tiers (CHOUILLOU) réglables dans Paramètres, lignes 13 et 14.

## Structure

```
docs/            appli publiée sur GitHub Pages (dossier /docs de la branche main)
  index.html, app.css, app.js
  lecture.js     lecture des tickets à partir du texte reconnu (fonctions pures, testées)
  config.js      adresse du script Google (application web)
  sw.js          service worker (réseau d'abord) : changer VERSION à chaque publication
  manifest.webmanifest, icons/
serveur/
  Code.gs        script Google lié au classeur (API appelée par l'appli)
  appsscript.json
outils/          banc d'essai local (non publié sur GitHub Pages)
  Serveur-Local.ps1  serveur web local sur http://localhost:8766/
  banc.html      la vraie appli, branchée sur le vrai Code.gs exécuté contre un faux classeur (mock-gas.js, Gemini imité)
  test-lecture.html  scan rapide sur de vrais tickets gardés hors Git (outils/echantillons/)
```

## Publier une nouvelle version de l'appli

1. Modifier les fichiers de `docs/`.
2. Augmenter `VERSION` dans `docs/app.js` (affichée en haut à droite) et dans `docs/sw.js`.
3. `git commit` puis `git push` : GitHub Pages republie en une à deux minutes.

## Script Google (une seule fois, puis seulement si `serveur/Code.gs` change)

Dans le classeur : Extensions > Apps Script.
1. Remplacer tout le contenu de `Code.gs` par `serveur/Code.gs`. Supprimer le fichier `Index.html` s'il existe. Enregistrer.
2. Première installation seulement : recharger le classeur, menu **Notes de frais > Définir le code d'accès** (6 caractères au moins).
3. Déployer > Gérer les déploiements > déploiement existant > crayon :
   Exécuter en tant que **Moi**, Accès **Tout le monde**, Version **Nouvelle version** > Déployer.
   L'adresse (`.../exec`) ne change pas ; elle est dans `docs/config.js`.
4. Scan sûr : créer une clé sur https://aistudio.google.com (Get API key), puis menu **Notes de frais > Définir la clé
   Gemini** et **Tester Gemini**. Le premier test demande d'autoriser le script à se connecter à un service externe.

Le code d'accès est demandé une fois sur chaque appareil, puis gardé dans le navigateur.
