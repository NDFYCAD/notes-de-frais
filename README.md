# Notes de frais - Carteseyane Conseil

Appli web (GitHub Pages) pour scanner les tickets de restaurant et alimenter le Google Sheet
« Notes de frais - Carteseyane Conseil » : une ligne par ticket, avec HT (625115), TVA (445661) et TTC (455100).

## Fonctionnement

- **Lecture sur l'appareil** avec Tesseract.js : aucun service extérieur, aucun quota.
- **Photo** à l'unité (appareil photo direct), **plusieurs photos** d'un coup, ou **PDF** de plusieurs pages (pdf.js),
  avec un ou plusieurs tickets par page (découpage automatique de la page en tickets).
- **Écran de validation** : date, restaurant, HT / TVA / TTC modifiables, doublons signalés et décochés.
- **Enregistrement** par le script Google (dossier `serveur/`) : lignes dans l'onglet Tickets, justificatif (photo ou PDF)
  rangé une seule fois dans Drive (`Notes de frais - Justificatifs/AAAA-MM`), lien « Voir » ou « Voir p. N ».
- **Manquants** : jours ouvrés sans ticket, par semaine, avec ajout direct (photo ou saisie).
- **Synthèse** : totaux du mois et écriture comptable (débit 625115 et 445661, crédit 455100).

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
```

## Publier une nouvelle version de l'appli

1. Modifier les fichiers de `docs/`.
2. Augmenter `VERSION` dans `docs/app.js` (affichée en haut à droite) et dans `docs/sw.js`.
3. `git commit` puis `git push` : GitHub Pages republie en une à deux minutes.

## Script Google (une seule fois, puis seulement si `serveur/Code.gs` change)

Dans le classeur : Extensions > Apps Script.
1. Remplacer tout le contenu de `Code.gs` par `serveur/Code.gs`. Supprimer le fichier `Index.html` s'il existe. Enregistrer.
2. Recharger le classeur : menu **Notes de frais > Définir le code d'accès** (6 caractères au moins).
3. Déployer > Gérer les déploiements > déploiement existant > crayon :
   Exécuter en tant que **Moi**, Accès **Tout le monde**, Version **Nouvelle version** > Déployer.
   L'adresse (`.../exec`) ne change pas ; elle est dans `docs/config.js`.

Le code d'accès est demandé une fois sur chaque appareil, puis gardé dans le navigateur.
