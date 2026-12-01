# Notes de frais - Cartesyane Conseil

Appli web (GitHub Pages) pour scanner les tickets de restaurant et alimenter le Google Sheet
« Notes de frais - Carteseyane Conseil » : une ligne par ticket, avec HT (625115), TVA (445661) et TTC (455100).

## Fonctionnement

- **Lecture sur l'appareil** avec Tesseract.js : aucun service extérieur, aucun quota.
- **Photo** à l'unité (appareil photo direct), **plusieurs photos** d'un coup, ou **PDF** de plusieurs pages (pdf.js),
  avec un ou plusieurs tickets par page (découpage automatique de la page en tickets).
- **Écran de validation** : date, restaurant, HT / TVA / TTC modifiables, doublons signalés et décochés.
- **Enregistrement** par le script Google (dossier `serveur/`) : lignes dans l'onglet Tickets, justificatif (photo ou PDF)
  rangé une seule fois dans Drive (`Notes de frais - Justificatifs/AAAA-MM`), lien « Voir » ou « Voir p. N ».
- **Accueil** : un bouton par action (photo, plusieurs photos ou PDF, ticket sans justificatif, indemnités kilométriques,
  jours manquants, synthèse, lien vers le Google Sheet). Le bouton retour du téléphone ramène à l'accueil.
- **Indemnités kilométriques** : un trajet (date, trajet, km, aller-retour, commentaire) ou un global du mois (km, commentaire).
  Onglet « Indemnités km » créé automatiquement. Taux (€/km) et compte réglables dans Paramètres, lignes 11 et 12
  (0,636 €/km et 625100 par défaut).
- **Manquants** : jours ouvrés sans ticket, par semaine, avec ajout direct (photo ou saisie).
- **Synthèse** d'un mois ou d'une année : totaux, indemnités kilométriques, total à rembourser, graphique des 12 mois
  (tickets et indemnités), total par restaurant (variantes d'écriture regroupées) et écriture comptable
  (débit 625115, 445661 et 625100, crédit 455100).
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
  banc.html      la vraie appli, branchée sur le vrai Code.gs exécuté contre un faux classeur (mock-gas.js)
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

Le code d'accès est demandé une fois sur chaque appareil, puis gardé dans le navigateur.
