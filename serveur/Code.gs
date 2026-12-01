/**
 * Notes de frais - Carteseyane Conseil : serveur du Google Sheet.
 * Script Apps Script lié au classeur « Notes de frais - Carteseyane Conseil ».
 * Il reçoit les tickets envoyés par l'appli (GitHub Pages) et les écrit dans l'onglet Tickets,
 * range les justificatifs dans Drive, et renvoie les jours manquants et la synthèse du mois.
 *
 * Installation (une seule fois) : voir README.md, partie « Script Google ».
 */
var VERSION_SERVEUR = '2.3.1';
var SHEET_TICKETS = 'Tickets';
var SHEET_PARAMS = 'Paramètres';
var SHEET_IK = 'Indemnités km';
var SHEET_EXPORT = 'Export JePilote';
var SHEET_APPRENTISSAGE = 'Apprentissage';
// Frais de déplacement : catégories ajoutées dans Paramètres (colonnes D-E) si elles manquent ; comptes modifiables ensuite
var CATS_SUPP = [['Péage', '625130'], ['Hôtel', '625105'], ['Billet d\'avion', '625100']];
// Modèles Gemini essayés après celui de Paramètres (B8), si celui-ci n'existe pas ou est surchargé
var GEMINI_SECOURS = ['gemini-flash-latest', 'gemini-2.5-flash'];
var ENTETE_IK = ['Date', 'Type', 'Trajet', 'Km', 'Taux (€/km)', 'Montant (€)', 'Compte', 'Commentaire', 'Saisi le', 'Exporté JePilote'];
// Colonnes de l'export JePilote, dans l'ordre attendu par l'import (Export / Import > Import > Documents)
var ENTETE_EXPORT = ['Code journal', 'Exercice', 'Date', 'Référence', 'Libellé', 'Compte', 'Code tiers', 'Tiers',
  'Débit', 'Crédit', 'TVA', 'Échéance', 'Mode de paiement', 'Lettrage'];
// Réglages ajoutés dans Paramètres (lignes 11 à 14, colonnes A-B) s'ils manquent ; modifiables ensuite
var PARAMS_SUPP = [
  ['Taux des indemnités kilométriques (€/km)', 0.636],
  ['Compte des indemnités kilométriques', '625150'],
  ['Code du journal d’achat (JePilote)', 'HA'],
  ['Tiers du compte d’associé (JePilote)', 'CHOUILLOU']
];
// Colonnes de l'onglet Tickets (1 = A)
var COL = { date: 1, fournisseur: 2, categorie: 3, ht: 4, tva: 5, ttc: 6, taux: 7,
  compteCharge: 8, compteTva: 9, justificatif: 10, photo: 11, commentaire: 12, saisiLe: 13, exporte: 14 };
var COL_IK_EXPORTE = 10;

/* ---------- Menu dans le Google Sheet ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Notes de frais')
    .addItem('Définir le code d’accès', 'definirCode')
    .addItem('Définir la clé Gemini (scan sûr)', 'definirCleGemini')
    .addItem('Tester Gemini', 'testerGemini')
    .addItem('Compléter les lignes saisies à la main', 'completerTout')
    .addItem('Tester l’installation', 'testerInstallation')
    .addToUi();
}

function definirCleGemini() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Clé Gemini', 'Colle la clé créée sur aistudio.google.com (Get API key). Elle reste dans le script, pas dans le classeur.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var cle = r.getResponseText().trim();
  if (cle.length < 20) { ui.alert('Clé trop courte : recopie-la en entier.'); return; }
  PropertiesService.getScriptProperties().setProperty('GEMINI_CLE', cle);
  ui.alert('Clé enregistrée. Lance maintenant Notes de frais > Tester Gemini.');
}

/** Saisie directe dans l'onglet Tickets : dès que la date, le nom et le TTC sont tapés, le reste de la ligne est complété. */
function onEdit(e) {
  try {
    var sh = e && e.range && e.range.getSheet();
    if (!sh || sh.getName() !== SHEET_TICKETS) return;
    var r1 = e.range.getRow(), r2 = e.range.getLastRow();
    if (r2 < 2) return;
    completerLignes_(sh, r1, Math.min(r2, r1 + 300));
  } catch (err) { /* saisie laissée telle quelle */ }
}

function completerTout() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TICKETS);
  var n = completerLignes_(sh, 2, sh.getLastRow());
  try { SpreadsheetApp.getUi().alert(n ? n + ' ligne(s) complétée(s).' : 'Rien à compléter : chaque ligne a déjà ses montants et ses comptes.'); } catch (e) { console.log(n); }
}

function definirCode() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Code d’accès', 'Choisis un code (au moins 6 caractères). Il sera demandé une fois sur chaque téléphone ou ordinateur.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var code = r.getResponseText().trim();
  if (code.length < 6) { ui.alert('Le code doit faire au moins 6 caractères.'); return; }
  PropertiesService.getScriptProperties().setProperty('CODE_ACCES', code);
  ui.alert('Code d’accès enregistré.');
}

/* ---------- Application web (API) ---------- */
function doGet(e) { return repondre_(traiter_((e && e.parameter) || {})); }

function doPost(e) {
  var p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { return repondre_({ ok: false, error: 'Requête illisible.' }); }
  return repondre_(traiter_(p));
}

function repondre_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function traiter_(p) {
  var code = PropertiesService.getScriptProperties().getProperty('CODE_ACCES');
  if (!code) return { ok: false, error: 'Code d’accès non défini : dans le classeur, menu Notes de frais > Définir le code d’accès.' };
  if (p.code !== code) return { ok: false, error: 'Code d’accès incorrect.' };
  try {
    if (p.action === 'ping') return { ok: true, version: VERSION_SERVEUR, config: config_() };
    if (p.action === 'doublons') return { ok: true, tickets: marquerDoublons_(p.tickets || []) };
    if (p.action === 'enregistrer') return enregistrer_(p.tickets || [], p.fichier || null);
    if (p.action === 'manquants') return getManquants_(p.mois);
    if (p.action === 'synthese') return getSynthese_(p.periode || p.mois);
    if (p.action === 'ik') return { ok: true, liste: ik_().filter(function (k) { return k.date.slice(0, 7) === p.mois; }) };
    if (p.action === 'enregistrerIk') return enregistrerIk_(p.ik || {});
    if (p.action === 'exportJePilote') return exportJePilote_(p.mois, !!p.inclureExportes);
    if (p.action === 'deplacements') return deplacements_(p.mois);
    if (p.action === 'renommer') return renommer_(p);
    if (p.action === 'lire') return lireGemini_(p.fichier || null);
    return { ok: false, error: 'Action inconnue : ' + p.action };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

/* ---------- Paramètres ---------- */
var PARAMS_ = null;   // lus une fois par appel
function getParams_() {
  if (PARAMS_) return PARAMS_;
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_PARAMS);
  var v = sh.getRange('B4:B9').getDisplayValues().map(function (r) { return String(r[0]).trim(); });
  var plageCats = sh.getRange('D4:E20').getDisplayValues();
  // Catégories de frais de déplacement absentes : ajoutées dans les premières lignes libres
  CATS_SUPP.forEach(function (c) {
    if (plageCats.some(function (r) { return cleNom_(r[0]) === cleNom_(c[0]); })) return;
    for (var i = 0; i < plageCats.length; i++) {
      if (plageCats[i][0] || plageCats[i][1]) continue;
      sh.getRange(4 + i, 4, 1, 2).setValues([[c[0], "'" + c[1]]]);
      sh.getRange(4 + i, 5).setBackground('#fff2cc');
      plageCats[i] = [c[0], c[1]];
      return;
    }
  });
  var cats = plageCats
    .filter(function (r) { return r[0]; })
    .map(function (r) { return { nom: r[0].trim(), compte: (r[1] || v[0]).trim(), type: typeCategorie_(r[0]) }; });
  var exclus = sh.getRange('G4:H60').getValues()
    .filter(function (r) { return r[0] instanceof Date; })
    .map(function (r) { return { jour: ymd_(r[0]), motif: r[1] || '' }; });
  var supp = sh.getRange('A11:B14').getValues();
  supp.forEach(function (r, i) {          // première utilisation : réglage par défaut, modifiable ensuite
    if (r[0]) return;
    sh.getRange(11 + i, 1, 1, 2).setValues([PARAMS_SUPP[i]]);
    sh.getRange(11 + i, 2).setBackground('#fff2cc');
    supp[i] = PARAMS_SUPP[i];
  });
  var val = function (i) { return String(supp[i][1] === '' || supp[i][1] == null ? PARAMS_SUPP[i][1] : supp[i][1]).trim(); };
  PARAMS_ = {
    compteCharge: v[0], compteTva: v[1], compteTiers: v[2],
    libelle: v[3] || 'Note de frais',
    modeleGemini: v[4] || '',
    dossier: v[5] || 'Notes de frais - Justificatifs',
    categories: cats.length ? cats : [{ nom: 'Repas', compte: v[0], type: 'repas' }],
    exclus: exclus,
    tauxIk: Number(val(0).replace(',', '.')) || PARAMS_SUPP[0][1], compteIk: val(1),
    journal: val(2), tiersAssocie: val(3)
  };
  return PARAMS_;
}

/* Type d'une catégorie d'après son nom : repas (par défaut) ou frais de déplacement */
function typeCategorie_(nom) {
  var k = cleNom_(nom);
  return /peage/.test(k) ? 'peage' : /hotel/.test(k) ? 'hotel' : /avion|vol\b|train|billet/.test(k) ? 'avion' : 'repas';
}
function categorie_(p, nom) {
  var k = cleNom_(nom);
  return p.categories.filter(function (c) { return cleNom_(c.nom) === k; })[0] || p.categories[0];
}
var TAUX_DEFAUT = { repas: 10, peage: 20, hotel: 10, avion: 10 };

function config_() {
  var p = getParams_();
  // Restaurants déjà saisis, du plus fréquent au moins fréquent : proposés à la saisie pour garder le même nom
  var freq = {};
  tickets_().forEach(function (t) { var n = String(t.fournisseur || '').trim(); if (n && t.type === 'repas') freq[n] = (freq[n] || 0) + 1; });
  var restaurants = Object.keys(freq).sort(function (a, b) { return freq[b] - freq[a] || (a < b ? -1 : 1); }).slice(0, 80);
  return {
    categories: p.categories, compteCharge: p.compteCharge, compteTva: p.compteTva, compteTiers: p.compteTiers,
    tauxIk: p.tauxIk, compteIk: p.compteIk, restaurants: restaurants, alias: alias_(),
    gemini: !!PropertiesService.getScriptProperties().getProperty('GEMINI_CLE'),
    urlClasseur: SpreadsheetApp.getActive().getUrl(),
    moisCourant: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM')
  };
}

/* ---------- Tickets ---------- */
function tickets_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TICKETS);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var p = getParams_();
  var vals = sh.getRange(2, 1, n, COL.exporte).getValues();
  var links = sh.getRange(2, COL.photo, n, 1).getRichTextValues();
  return vals.map(function (r, i) {
    // Les lignes tapées directement dans la feuille sont lues aussi : montants manquants déduits du TTC
    var d = dateCellule_(r[0]), cat = categorie_(p, r[2]);
    var m = montants_(nombre_(r[3]), nombre_(r[4]), nombre_(r[5]), r[6], cat.type);
    return {
      ligne: i + 2,
      date: d ? ymd_(d) : '',
      fournisseur: String(r[1] || '').trim(), categorie: r[2] ? String(r[2]) : cat.nom, type: cat.type,
      ht: m.ht, tva: m.tva, ttc: m.ttc, taux: r[6] ? String(r[6]) : m.taux,
      compteCharge: String(r[7] || '').replace(/^'/, '') || cat.compte, compteTva: String(r[8] || '').replace(/^'/, '') || p.compteTva,
      justificatif: r[9] !== 'Non', photo: (links[i][0] && links[i][0].getLinkUrl()) || '', commentaire: r[11],
      exporte: String(r[13] || '')
    };
  }).filter(function (t) { return t.date && (t.ttc || t.fournisseur); });
}

/* HT, TVA, TTC d'une ligne : ce qui manque est calculé (taux de la ligne, sinon taux habituel de la catégorie) */
function montants_(ht, tva, ttc, tauxTexte, type) {
  var t = (String(tauxTexte || '').match(/\d+(?:[.,]\d+)?/) || [])[0];
  var taux = t != null ? Number(t.replace(',', '.')) : TAUX_DEFAUT[type || 'repas'];
  if (!ttc && ht) ttc = round2_(ht + tva);
  if (ttc && !ht && !tva) { ht = round2_(ttc / (1 + taux / 100)); tva = round2_(ttc - ht); }
  else if (ttc && ht && !tva) tva = round2_(ttc - ht);
  else if (ttc && tva && !ht) ht = round2_(ttc - tva);
  return { ht: round2_(ht), tva: round2_(tva), ttc: round2_(ttc), taux: String(taux).replace('.', ',') + ' %' };
}
function nombre_(v) {
  if (typeof v === 'number') return v;
  var x = parseFloat(String(v == null ? '' : v).replace(/[\s€ ]/g, '').replace(',', '.'));
  return isNaN(x) ? 0 : x;
}
function dateCellule_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  var m = String(v || '').trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (!m) return null;
  var a = Number(m[3]); if (a < 100) a += 2000;
  var d = new Date(a, Number(m[2]) - 1, Number(m[1]));
  return d.getMonth() === Number(m[2]) - 1 ? d : null;
}

/* Complète les lignes tapées à la main (date, nom et TTC remplis) : catégorie, taux, HT, TVA, comptes, justificatif.
   Seules les lignes modifiées sont réécrites, et jamais la colonne Photo (lien vers le justificatif). Renvoie le nombre de lignes complétées. */
function completerLignes_(sh, r1, r2) {
  r1 = Math.max(2, r1);
  if (r2 < r1) return 0;
  var p = getParams_(), n = 0;
  var v = sh.getRange(r1, 1, r2 - r1 + 1, COL.saisiLe).getValues();
  v.forEach(function (r, i) {
    var d = dateCellule_(r[0]), ttc = nombre_(r[5]);
    if (!d || !String(r[1]).trim() || !(ttc > 0)) return;
    var vide = function (x) { return x === '' || x == null; };
    if (!vide(r[3]) && !vide(r[4]) && !vide(r[6]) && !vide(r[7]) && !vide(r[8]) && !vide(r[9]) && r[0] instanceof Date) return;
    var cat = categorie_(p, r[2]);
    var m = montants_(vide(r[3]) ? 0 : nombre_(r[3]), vide(r[4]) ? 0 : nombre_(r[4]), ttc, r[6], cat.type);
    var ligne = [d, String(r[1]).trim(), r[2] || cat.nom, m.ht, m.tva, m.ttc, r[6] || m.taux,
      "'" + (String(r[7] || '').replace(/^'/, '') || cat.compte), "'" + (String(r[8] || '').replace(/^'/, '') || p.compteTva),
      vide(r[9]) ? 'Oui' : r[9]];
    sh.getRange(r1 + i, 1, 1, 10).setValues([ligne]);
    if (vide(r[12])) sh.getRange(r1 + i, COL.saisiLe).setValues([[new Date()]]);
    n++;
  });
  return n;
}

function marquerDoublons_(liste) {
  var existants = {};
  tickets_().forEach(function (t) { existants[t.date + '|' + t.ttc.toFixed(2)] = true; });
  return liste.map(function (t) {
    var o = JSON.parse(JSON.stringify(t));
    o.doublon = !!(t.date && t.ttc && existants[t.date + '|' + round2_(t.ttc).toFixed(2)]);
    return o;
  });
}

/**
 * tickets = [{date:'AAAA-MM-JJ', fournisseur, categorie, ht, tva, ttc, taux, commentaire, justificatif, page}]
 * fichier = {base64, mimeType, nom} ou null : photo ou PDF, enregistré une seule fois dans Drive
 */
function enregistrer_(liste, fichier) {
  if (!liste.length) throw new Error('Aucun ticket à enregistrer.');
  var p = getParams_();
  liste.forEach(function (t, i) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date || '')) throw new Error('Ticket ' + (i + 1) + ' : date manquante ou invalide.');
    if (Math.abs(round2_(t.ht) + round2_(t.tva) - round2_(t.ttc)) > 0.02) throw new Error('Ticket ' + (i + 1) + ' : HT + TVA doit être égal au TTC.');
  });

  var lien = '', estPdf = false;
  if (fichier && fichier.base64) {
    estPdf = fichier.mimeType === 'application/pdf';
    var dates = liste.map(function (t) { return t.date; }).sort();
    var dossier = sousDossier_(p.dossier, dates[0].slice(0, 7));
    var nom;
    if (liste.length === 1) {
      var t0 = liste[0];
      nom = t0.date + '_' + String(t0.fournisseur || 'ticket').replace(/[\\\/:*?"<>|]/g, '').slice(0, 40) + '_' + round2_(t0.ttc).toFixed(2);
    } else {
      nom = dates[0] + '_au_' + dates[dates.length - 1] + '_' + liste.length + '_tickets';
    }
    nom += estPdf ? '.pdf' : '.jpg';
    var blob = Utilities.newBlob(Utilities.base64Decode(fichier.base64), fichier.mimeType || 'image/jpeg', nom);
    lien = dossier.createFile(blob).getUrl();
  }

  // Apprentissage : nom lu par le scan puis corrigé à la main -> retenu pour les lectures suivantes
  liste.forEach(function (t) {
    if (t.nomLu && t.fournisseur && cleNom_(t.nomLu) !== cleNom_(t.fournisseur)) apprendre_(t.nomLu, t.fournisseur);
  });

  var lignes = liste.map(function (t) {
    var cat = categorie_(p, t.categorie);
    var d = t.date.split('-').map(Number);
    return [
      new Date(d[0], d[1] - 1, d[2]), t.fournisseur || '', cat.nom, round2_(t.ht), round2_(t.tva), round2_(t.ttc), t.taux || '',
      "'" + cat.compte, "'" + p.compteTva, t.justificatif === false ? 'Non' : 'Oui', '',
      t.commentaire || '', new Date()
    ];
  });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TICKETS);
    var debut = sh.getLastRow() + 1;
    sh.getRange(debut, 1, lignes.length, lignes[0].length).setValues(lignes);
    if (lien) {
      var plusieurs = liste.length > 1;
      sh.getRange(debut, COL.photo, liste.length, 1).setRichTextValues(liste.map(function (t) {
        return [SpreadsheetApp.newRichTextValue().setText(estPdf && plusieurs ? 'Voir p. ' + (t.page || 1) : 'Voir').setLinkUrl(lien).build()];
      }));
    }
  } finally {
    lock.releaseLock();
  }
  return { ok: true, nb: liste.length };
}

function sousDossier_(nomRacine, ym) {
  var it = DriveApp.getFoldersByName(nomRacine);
  var racine = it.hasNext() ? it.next() : DriveApp.createFolder(nomRacine);
  var sub = racine.getFoldersByName(ym);
  return sub.hasNext() ? sub.next() : racine.createFolder(ym);
}

/* ---------- Indemnités kilométriques ---------- */
function feuilleIk_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SHEET_IK);
  if (!sh) {
    sh = ss.insertSheet(SHEET_IK);
    sh.getRange(1, 1, 1, ENTETE_IK.length).setValues([ENTETE_IK]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function ik_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_IK);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, ENTETE_IK.length).getValues().map(function (r, i) {
    return { ligne: i + 2, date: r[0] instanceof Date ? ymd_(r[0]) : '', type: String(r[1]), trajet: String(r[2]),
      km: Number(r[3]) || 0, taux: Number(r[4]) || 0, montant: Number(r[5]) || 0, compte: String(r[6]), commentaire: String(r[7] || ''),
      exporte: String(r[9] || '') };
  }).filter(function (k) { return k.date; });
}

/** ik = {type: 'trajet' | 'mois', date: 'AAAA-MM-JJ', mois: 'AAAA-MM', trajet, km, allerRetour, commentaire} */
function enregistrerIk_(k) {
  var p = getParams_(), global = k.type === 'mois', date, trajet;
  var km = round2_(k.km) * (k.allerRetour && !global ? 2 : 1);
  if (!(km > 0)) throw new Error('Indique le nombre de kilomètres.');
  if (km > (global ? 20000 : 3000)) throw new Error('Nombre de kilomètres trop élevé : vérifie la saisie.');
  if (global) {
    if (!/^\d{4}-\d{2}$/.test(k.mois || '')) throw new Error('Mois invalide.');
    var y = Number(k.mois.slice(0, 4)), m = Number(k.mois.slice(5, 7));
    date = new Date(y, m, 0);
    trajet = 'Global du mois ' + k.mois.slice(5, 7) + '/' + k.mois.slice(0, 4);
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k.date || '')) throw new Error('Date invalide.');
    if (!String(k.trajet || '').trim()) throw new Error('Indique le trajet (départ, arrivée ou objet).');
    var d = k.date.split('-').map(Number);
    date = new Date(d[0], d[1] - 1, d[2]);
    trajet = String(k.trajet).trim() + (k.allerRetour ? ' (aller-retour)' : '');
  }
  var montant = round2_(km * p.tauxIk);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = feuilleIk_();
    sh.getRange(sh.getLastRow() + 1, 1, 1, ENTETE_IK.length).setValues([[
      date, global ? 'Global du mois' : 'Trajet', trajet, km, p.tauxIk, montant, "'" + p.compteIk, String(k.commentaire || '').trim(), new Date(), ''
    ]]);
  } finally {
    lock.releaseLock();
  }
  return { ok: true, km: km, montant: montant };
}

/* ---------- Jours sans ticket ---------- */
function getManquants_(ym) {
  if (!/^\d{4}-\d{2}$/.test(ym || '')) throw new Error('Mois invalide.');
  var p = getParams_();
  var exclus = {};
  p.exclus.forEach(function (e) { exclus[e.jour] = e.motif || 'Exclu'; });
  var parJour = {};
  // Seuls les repas comptent : un péage ou un hôtel ne remplace pas le ticket du midi
  tickets_().forEach(function (t) { if (t.type === 'repas' && t.date.slice(0, 7) === ym) (parJour[t.date] = parJour[t.date] || []).push(t); });
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  var nb = new Date(y, m, 0).getDate(), aujourdhui = ymd_(new Date()), semaines = {}, ordre = [], manquants = 0;
  var noms = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  for (var d = 1; d <= nb; d++) {
    var dt = new Date(y, m - 1, d), jour = ymd_(dt), dow = dt.getDay(), tk = parJour[jour] || [], statut;
    if (tk.length) statut = 'OK';
    else if (dow === 0 || dow === 6) statut = 'Week-end';
    else if (exclus[jour]) statut = 'Exclu';
    else if (jour > aujourdhui) statut = 'À venir';
    else { statut = 'Manquant'; manquants++; }
    var sem = isoWeek_(dt);
    if (!semaines[sem]) { semaines[sem] = []; ordre.push(sem); }
    semaines[sem].push({ jour: jour, libelle: noms[dow] + ' ' + d, statut: statut, motif: exclus[jour] || '',
      nb: tk.length, ttc: round2_(tk.reduce(function (s, t) { return s + t.ttc; }, 0)) });
  }
  return { ok: true, manquants: manquants, semaines: ordre.map(function (k) { return { semaine: k, jours: semaines[k] }; }) };
}

/* ---------- Synthèse et écriture (un mois 'AAAA-MM' ou une année 'AAAA') ---------- */
function getSynthese_(periode) {
  if (!/^\d{4}(-\d{2})?$/.test(periode || '')) throw new Error('Période invalide.');
  var p = getParams_();
  var parDate = function (a, b) { return a.date < b.date ? -1 : 1; };
  var tousTk = tickets_(), tousIk = ik_();
  var liste = tousTk.filter(function (t) { return t.date.indexOf(periode) === 0; }).sort(parDate);
  var listeIk = tousIk.filter(function (k) { return k.date.indexOf(periode) === 0; }).sort(parDate);

  var tot = { ht: 0, tva: 0, ttc: 0, sansJustif: 0, nbRepas: 0, repas: 0, nbFrais: 0, frais: 0 }, parCompte = {}, restos = {}, parType = {};
  liste.forEach(function (t) {
    tot.ht += t.ht; tot.tva += t.tva; tot.ttc += t.ttc;
    if (!t.justificatif) tot.sansJustif++;
    var c = t.compteCharge || p.compteCharge;
    parCompte[c] = (parCompte[c] || 0) + t.ht;
    parType[t.type] = round2_((parType[t.type] || 0) + t.ttc);
    if (t.type !== 'repas') { tot.nbFrais++; tot.frais += t.ttc; return; }   // péage, hôtel, avion : hors total par restaurant
    tot.nbRepas++; tot.repas += t.ttc;
    // Total par restaurant : les variantes d'écriture (majuscules, accents, espaces) sont regroupées
    var nom = String(t.fournisseur || '').trim(), cle = cleNom_(nom) || '-';
    var r = restos[cle] || (restos[cle] = { noms: {}, nb: 0, ttc: 0 });
    r.nb++; r.ttc += t.ttc; r.noms[nom || '(sans nom)'] = (r.noms[nom || '(sans nom)'] || 0) + 1;
  });
  var parRestaurant = Object.keys(restos).map(function (k) {
    var r = restos[k], noms = Object.keys(r.noms).sort(function (a, b) { return r.noms[b] - r.noms[a]; });
    return { nom: noms[0], nb: r.nb, ttc: round2_(r.ttc) };
  }).sort(function (a, b) { return b.ttc - a.ttc; });

  var ik = { nb: listeIk.length, km: 0, montant: 0 }, ikParCompte = {};
  listeIk.forEach(function (k) {
    ik.km += k.km; ik.montant += k.montant;
    var c = k.compte || p.compteIk;
    ikParCompte[c] = (ikParCompte[c] || 0) + k.montant;
  });
  ik.km = round2_(ik.km); ik.montant = round2_(ik.montant);

  var lib = p.libelle + ' ' + (periode.length === 7 ? periode.slice(5, 7) + '/' + periode.slice(0, 4) : periode);
  var ecriture = Object.keys(parCompte).map(function (c) { return { compte: c, libelle: lib, debit: round2_(parCompte[c]), credit: 0 }; });
  if (liste.length) ecriture.push({ compte: p.compteTva, libelle: lib, debit: round2_(tot.tva), credit: 0 });
  Object.keys(ikParCompte).forEach(function (c) { ecriture.push({ compte: c, libelle: lib, debit: round2_(ikParCompte[c]), credit: 0 }); });
  if (liste.length || listeIk.length) ecriture.push({ compte: p.compteTiers, libelle: lib, debit: 0, credit: round2_(tot.ttc + ik.montant) });

  // Graphique : les 12 mois de l'année de la période
  var annee = periode.slice(0, 4), parMois = [];
  for (var m = 1; m <= 12; m++) parMois.push({ mois: annee + '-' + (m < 10 ? '0' : '') + m, tickets: 0, frais: 0, ik: 0 });
  tousTk.forEach(function (t) { if (t.date.slice(0, 4) === annee) parMois[Number(t.date.slice(5, 7)) - 1][t.type === 'repas' ? 'tickets' : 'frais'] += t.ttc; });
  tousIk.forEach(function (k) { if (k.date.slice(0, 4) === annee) parMois[Number(k.date.slice(5, 7)) - 1].ik += k.montant; });
  parMois.forEach(function (x) { x.tickets = round2_(x.tickets); x.frais = round2_(x.frais); x.ik = round2_(x.ik); });

  // État de l'export JePilote (sur un mois seulement : un document par mois)
  var exportJp = null;
  if (periode.length === 7) {
    var refs = {};
    liste.concat(listeIk).forEach(function (x) { if (x.exporte) refs[x.exporte.split(' ')[0]] = true; });
    exportJp = { tickets: liste.filter(function (t) { return !t.exporte; }).length, ik: listeIk.filter(function (k) { return !k.exporte; }).length,
      dejaTickets: liste.filter(function (t) { return t.exporte; }).length, dejaIk: listeIk.filter(function (k) { return k.exporte; }).length,
      references: Object.keys(refs), journal: p.journal, tiers: p.tiersAssocie };
  }

  return { ok: true, periode: periode, nb: liste.length, exportJp: exportJp, ht: round2_(tot.ht), tva: round2_(tot.tva), ttc: round2_(tot.ttc),
    sansJustif: tot.sansJustif, ik: ik, total: round2_(tot.ttc + ik.montant),
    nbRepas: tot.nbRepas, repas: round2_(tot.repas), nbFrais: tot.nbFrais, frais: round2_(tot.frais), parType: parType,
    ecriture: ecriture, tickets: liste, listeIk: listeIk, parRestaurant: parRestaurant, parMois: parMois };
}

/* ---------- Export vers JePilote (journal d'achat, un document par mois) ----------
   Écriture datée du dernier jour du mois : débit des charges (HT) et de la TVA par taux, débit des indemnités km,
   crédit du compte d'associé avec le tiers. Les tickets et indemnités exportés sont marqués pour ne pas les passer deux fois. */
function exportJePilote_(mois, inclureExportes) {
  if (!/^\d{4}-\d{2}$/.test(mois || '')) throw new Error('Mois invalide.');
  var p = getParams_(), tz = Session.getScriptTimeZone();
  var tousTk = tickets_().filter(function (t) { return t.date.slice(0, 7) === mois; });
  var tousIk = ik_().filter(function (k) { return k.date.slice(0, 7) === mois; });
  var tk = tousTk.filter(function (t) { return inclureExportes || !t.exporte; });
  var ik = tousIk.filter(function (k) { return inclureExportes || !k.exporte; });
  if (!tk.length && !ik.length) throw new Error('Rien à exporter sur ' + mois.slice(5, 7) + '/' + mois.slice(0, 4) + ' : tout a déjà été exporté.');

  // Référence du document : NDF-AAAA-MM, puis NDF-AAAA-MM-2… pour un complément du même mois
  var base = 'NDF-' + mois, refs = {};
  tousTk.concat(tousIk).forEach(function (x) { if (x.exporte) refs[x.exporte.split(' ')[0]] = true; });
  var ref = base, n = 1;
  while (refs[ref]) ref = base + '-' + (++n);

  var y = Number(mois.slice(0, 4)), m = Number(mois.slice(5, 7));
  var date = Utilities.formatDate(new Date(y, m, 0), tz, 'dd/MM/yyyy');
  var lib = p.libelle + ' ' + mois.slice(5, 7) + '/' + mois.slice(0, 4);
  var lignes = [], totalDebit = 0;
  var ajouter = function (libelle, compte, debit, credit, tva, tiers) {
    lignes.push([p.journal, '', date, ref, libelle, String(compte), '', tiers || '', debit || '', credit || '', tva || '', tiers ? date : '', '', '']);
  };

  var charges = {}, tvas = {};
  tk.forEach(function (t) {
    var c = t.compteCharge || p.compteCharge;
    charges[c] = charges[c] || { ht: 0, nb: 0, cats: {} }; charges[c].ht += t.ht; charges[c].nb++; charges[c].cats[t.categorie] = true;
    ventilerTva_(t).forEach(function (v) {
      var k = (t.compteTva || p.compteTva) + '|' + v.taux;
      tvas[k] = (tvas[k] || 0) + v.tva;
    });
  });
  Object.keys(charges).forEach(function (c) {
    var d = round2_(charges[c].ht); totalDebit += d;
    ajouter(lib + ' - ' + Object.keys(charges[c].cats).join(', ').toLowerCase() + ' (' + charges[c].nb + ' ticket' + (charges[c].nb > 1 ? 's' : '') + ')', c, d);
  });
  Object.keys(tvas).forEach(function (k) {
    var d = round2_(tvas[k]), part = k.split('|'); if (!d) return;
    totalDebit += d;
    ajouter(lib + ' - TVA ' + String(part[1]).replace('.', ',') + ' %', part[0], d, 0, Number(part[1]));
  });
  var ikc = {};
  ik.forEach(function (k) { var c = k.compte || p.compteIk; ikc[c] = ikc[c] || { m: 0, km: 0 }; ikc[c].m += k.montant; ikc[c].km += k.km; });
  Object.keys(ikc).forEach(function (c) {
    var d = round2_(ikc[c].m); totalDebit += d;
    ajouter(lib + ' - indemnités km (' + String(round2_(ikc[c].km)).replace('.', ',') + ' km)', c, d);
  });
  totalDebit = round2_(totalDebit);
  ajouter(lib, p.compteTiers, 0, totalDebit, 0, p.tiersAssocie);

  // Marquage et historique dans le classeur
  var marque = ref + ' le ' + Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SHEET_TICKETS);
    if (tk.length) {
      if (!sh.getRange(1, COL.exporte).getValues()[0][0]) sh.getRange(1, COL.exporte).setValues([['Exporté JePilote']]).setFontWeight('bold');
      tk.forEach(function (t) { sh.getRange(t.ligne, COL.exporte).setValues([[marque]]); });
    }
    if (ik.length) {
      var shIk = feuilleIk_();
      if (!shIk.getRange(1, COL_IK_EXPORTE).getValues()[0][0]) shIk.getRange(1, COL_IK_EXPORTE).setValues([['Exporté JePilote']]).setFontWeight('bold');
      ik.forEach(function (k) { shIk.getRange(k.ligne, COL_IK_EXPORTE).setValues([[marque]]); });
    }
    var shEx = ss.getSheetByName(SHEET_EXPORT);
    if (!shEx) {
      shEx = ss.insertSheet(SHEET_EXPORT);
      shEx.getRange(1, 1, 1, ENTETE_EXPORT.length + 1).setValues([ENTETE_EXPORT.concat(['Exporté le'])]).setFontWeight('bold');
      shEx.setFrozenRows(1);
    }
    var maintenant = new Date();
    shEx.getRange(shEx.getLastRow() + 1, 1, lignes.length, ENTETE_EXPORT.length + 1)
      .setValues(lignes.map(function (l) { return l.map(function (v) { return typeof v === 'string' && /^\d/.test(v) && v.indexOf('/') < 0 ? "'" + v : v; }).concat([maintenant]); }));
  } finally {
    lock.releaseLock();
  }
  return { ok: true, reference: ref, entete: ENTETE_EXPORT, lignes: lignes, nbTickets: tk.length, nbIk: ik.length, total: totalDebit };
}

/* TVA d'un ticket par taux. Deux taux (ex. 10 % / 20 %) : répartition déduite du HT et de la TVA totale. */
function ventilerTva_(t) {
  var taux = (String(t.taux || '').match(/\d+(?:[.,]\d+)?/g) || [])
    .map(function (x) { return Number(x.replace(',', '.')); })
    .filter(function (x, i, a) { return [2.1, 5.5, 10, 20].indexOf(x) >= 0 && a.indexOf(x) === i; })
    .sort(function (a, b) { return a - b; });
  if (!taux.length) taux = [10];
  if (taux.length !== 2) return [{ taux: taux[0], tva: t.tva }];
  var a = taux[0] / 100, b = taux[1] / 100;
  var htB = Math.max(0, Math.min(t.ht, (t.tva - a * t.ht) / (b - a)));
  var tvaB = round2_(htB * b), tvaA = round2_(t.tva - tvaB);
  return [{ taux: taux[0], tva: tvaA }, { taux: taux[1], tva: tvaB }].filter(function (v) { return v.tva; });
}

function cleNom_(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/* ---------- Déplacements d'un mois : indemnités km et frais (péage, hôtel, avion) ---------- */
function deplacements_(mois) {
  if (!/^\d{4}-\d{2}$/.test(mois || '')) throw new Error('Mois invalide.');
  var duMois = function (x) { return x.date.slice(0, 7) === mois; };
  var parDate = function (a, b) { return a.date < b.date ? -1 : 1; };
  return { ok: true, ik: ik_().filter(duMois).sort(parDate),
    frais: tickets_().filter(function (t) { return t.type !== 'repas' && duMois(t); }).sort(parDate) };
}

/* ---------- Correction du nom d'un ticket (un seul, ou tous ceux qui portent le même nom) ---------- */
function renommer_(q) {
  var nouveau = String(q.nouveau || '').trim(), ancien = String(q.ancien || '').trim(), k = cleNom_(ancien);
  if (!nouveau) throw new Error('Indique le nouveau nom.');
  var tous = !!q.tous && !!k;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TICKETS), n = sh.getLastRow() - 1, lignes = [];
    if (n < 1) throw new Error('Aucun ticket.');
    sh.getRange(2, COL.fournisseur, n, 1).getValues().forEach(function (r, i) {
      var l = i + 2, same = cleNom_(r[0]) === k;
      if (tous ? same : (l === Number(q.ligne) && same)) lignes.push(l);
    });
    if (!lignes.length) throw new Error('Ticket introuvable (le classeur a changé ?) : recharge la synthèse.');
    lignes.forEach(function (l) { sh.getRange(l, COL.fournisseur).setValues([[nouveau]]); });
  } finally {
    lock.releaseLock();
  }
  if (k && k !== cleNom_(nouveau)) apprendre_(ancien, nouveau);
  return { ok: true, nb: lignes.length };
}

/* ---------- Apprentissage : « nom lu » -> « bon nom », dans l'onglet Apprentissage (modifiable à la main) ---------- */
function feuilleApprentissage_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(SHEET_APPRENTISSAGE);
  if (!sh) {
    sh = ss.insertSheet(SHEET_APPRENTISSAGE);
    sh.getRange(1, 1, 1, 3).setValues([['Nom lu par le scan', 'Bon nom', 'Appris le']]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function alias_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_APPRENTISSAGE);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues()
    .filter(function (r) { return r[0] && r[1]; })
    .map(function (r) { return { lu: String(r[0]).trim(), nom: String(r[1]).trim() }; });
}
function apprendre_(lu, nom) {
  lu = String(lu || '').trim(); nom = String(nom || '').trim();
  if (!cleNom_(lu) || !nom || cleNom_(lu) === cleNom_(nom)) return;
  var sh = feuilleApprentissage_(), n = sh.getLastRow() - 1;
  var vals = n > 0 ? sh.getRange(2, 1, n, 2).getValues() : [];
  for (var i = 0; i < vals.length; i++) {
    if (cleNom_(vals[i][0]) === cleNom_(lu)) { sh.getRange(i + 2, 2, 1, 2).setValues([[nom, new Date()]]); return; }
  }
  sh.getRange(sh.getLastRow() + 1, 1, 1, 3).setValues([[lu, nom, new Date()]]);
}

/* ---------- Scan sûr : lecture du ticket par Gemini (IA de Google) ---------- */
var CONSIGNE_GEMINI = [
  'Tu lis des justificatifs de dépenses professionnelles français : tickets de restaurant, de péage, factures d’hôtel, billets de train ou d’avion.',
  'L’image (ou le PDF) peut contenir un ou plusieurs tickets : renvoie un élément par ticket, dans l’ordre de lecture, avec son numéro de page pour un PDF.',
  'etablissement : l’enseigne commerciale, en général imprimée en gros en haut du ticket. Jamais l’adresse, la ville, le téléphone ni le nom du serveur.',
  'Écris-la avec des majuscules normales (« Eat Salad », pas « EAT SALAD »). Si l’enseigne fait partie des noms connus ci-dessous, recopie exactement le nom connu.',
  'date : la date d’achat au format AAAA-MM-JJ.',
  'Montants : prends les lignes de TOTAL du ticket (TOTAL TTC, NET À PAYER, TOTAL HT, TOTAL TVA), jamais une ligne d’article.',
  'Le TTC est le montant payé. S’il y a plusieurs taux de TVA, donne le détail par taux (taux, base HT, TVA) d’après le tableau de TVA du ticket.',
  'Si une valeur est absente ou illisible, mets null plutôt que de deviner.',
  'type : repas, peage, hotel, avion (avion, train et autres billets de transport) ou autre.'
].join('\n');

var SCHEMA_GEMINI = {
  type: 'OBJECT', required: ['tickets'],
  properties: { tickets: { type: 'ARRAY', items: {
    type: 'OBJECT', required: ['etablissement', 'date', 'type', 'total_ttc', 'total_ht', 'total_tva', 'tva_par_taux'],
    properties: {
      etablissement: { type: 'STRING', nullable: true },
      date: { type: 'STRING', nullable: true, description: 'AAAA-MM-JJ' },
      type: { type: 'STRING', enum: ['repas', 'peage', 'hotel', 'avion', 'autre'] },
      total_ttc: { type: 'NUMBER', nullable: true },
      total_ht: { type: 'NUMBER', nullable: true },
      total_tva: { type: 'NUMBER', nullable: true },
      tva_par_taux: { type: 'ARRAY', items: { type: 'OBJECT', required: ['taux'], properties: {
        taux: { type: 'NUMBER' }, ht: { type: 'NUMBER', nullable: true }, tva: { type: 'NUMBER', nullable: true } } } },
      page: { type: 'INTEGER', nullable: true }
    } } } }
};

function lireGemini_(fichier) {
  if (!fichier || !fichier.base64) throw new Error('Aucune image reçue.');
  var c = config_();
  var connus = c.restaurants.slice(0, 60), corrections = c.alias.slice(-40);
  var consigne = CONSIGNE_GEMINI +
    (connus.length ? '\nNoms connus : ' + connus.join(' ; ') : '') +
    (corrections.length ? '\nCorrections déjà faites (lu -> bon nom) : ' + corrections.map(function (a) { return a.lu + ' -> ' + a.nom; }).join(' ; ') : '');
  var r = gemini_([{ text: consigne }, { inline_data: { mime_type: fichier.mimeType || 'image/jpeg', data: fichier.base64 } }], SCHEMA_GEMINI);
  var o;
  try { o = JSON.parse(r.texte.replace(/^\s*```(?:json)?|```\s*$/g, '')); } catch (e) { throw new Error('réponse de Gemini illisible'); }
  return { ok: true, tickets: (o && o.tickets) || [], modele: r.modele, ms: r.ms };
}

/* Appel de Gemini avec repli sur un autre modèle si celui de Paramètres n'existe pas ou est surchargé. Renvoie { texte, modele, ms }. */
function gemini_(parts, schema) {
  var cle = PropertiesService.getScriptProperties().getProperty('GEMINI_CLE');
  if (!cle) throw new Error('clé Gemini non définie : dans le classeur, menu Notes de frais > Définir la clé Gemini');
  var p = getParams_(), modeles = [], debut = Date.now(), dernier = '', props = PropertiesService.getScriptProperties(), liste = false;
  var ajouter = function (m) {
    m = String(m || '').trim().replace(/^models\//, '');
    if (/^gemini/i.test(m) && modeles.indexOf(m) < 0) modeles.push(m);
  };
  // D'abord le dernier modèle qui a marché, puis celui de Paramètres B8, puis les modèles de secours
  [props.getProperty('GEMINI_MODELE_OK'), p.modeleGemini].concat(GEMINI_SECOURS).forEach(ajouter);
  for (var i = 0; i < modeles.length; i++) {
    // Tous les noms connus refusés : on demande à Google la liste des modèles ouverts à cette clé
    if (i === modeles.length - 1 && !liste) { liste = true; modelesDisponibles_(cle).forEach(ajouter); }
    var m = modeles[i], gen = { temperature: 0 };
    if (schema) { gen.responseMimeType = 'application/json'; gen.responseSchema = schema; }
    // Réflexion réduite au minimum : réponse plus rapide (réglage ignoré si le modèle ne le connaît pas)
    var reflexion = /2\.5-flash/.test(m) ? { thinkingBudget: 0 } : /gemini-3|latest/.test(m) ? { thinkingLevel: 'minimal' } : null;
    var rep = appelGemini_(cle, m, parts, gen, reflexion);
    if (rep.code === 400 && reflexion && /think/i.test(rep.texte)) rep = appelGemini_(cle, m, parts, gen, null);
    if (rep.code === 200) {
      var j = JSON.parse(rep.texte), cand = (j.candidates || [])[0];
      if (!cand) throw new Error('Gemini n’a rien renvoyé' + (j.promptFeedback && j.promptFeedback.blockReason ? ' (' + j.promptFeedback.blockReason + ')' : ''));
      var texte = ((cand.content && cand.content.parts) || []).filter(function (x) { return x.text && !x.thought; })
        .map(function (x) { return x.text; }).join('');
      if (props.getProperty('GEMINI_MODELE_OK') !== m) props.setProperty('GEMINI_MODELE_OK', m);
      return { texte: texte, modele: m, ms: Date.now() - debut };
    }
    var msg = '';
    try { msg = JSON.parse(rep.texte).error.message || ''; } catch (e) { msg = rep.texte.slice(0, 200); }
    if (rep.code === 404 || rep.code === 500 || rep.code === 503) {
      if (props.getProperty('GEMINI_MODELE_OK') === m) props.deleteProperty('GEMINI_MODELE_OK');
      dernier = m + ' : ' + rep.code + ' ' + String(msg).slice(0, 120);
      continue;
    }
    if (rep.code === 429) throw new Error('quota Gemini atteint : réessaie dans une minute, ou utilise le scan rapide');
    if (/API key|API_KEY/i.test(msg)) throw new Error('clé Gemini refusée : vérifie-la (menu Notes de frais > Définir la clé Gemini)');
    throw new Error('Gemini a répondu ' + rep.code + ' : ' + msg);
  }
  throw new Error('Gemini indisponible (' + modeles.length + ' modèles essayés ; dernier : ' + dernier + ')');
}

/* Modèles « flash » ouverts à cette clé (liste demandée à Google), du plus récent au plus ancien, les « lite » en dernier. */
function modelesDisponibles_(cle) {
  var tous = [], jeton = '';
  for (var page = 0; page < 5; page++) {
    var rep = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200' + (jeton ? '&pageToken=' + encodeURIComponent(jeton) : ''),
      { headers: { 'x-goog-api-key': cle }, muteHttpExceptions: true });
    if (rep.getResponseCode() !== 200) break;
    var j = JSON.parse(rep.getContentText());
    tous = tous.concat(j.models || []);
    jeton = j.nextPageToken || '';
    if (!jeton) break;
  }
  var version = function (n) { var m = n.match(/gemini-(\d+(?:\.\d+)?)/); return m ? Number(m[1]) : 0; };
  return tous
    .filter(function (m) { return (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0; })
    .map(function (m) { return String(m.name || '').replace(/^models\//, ''); })
    .filter(function (n) { return /^gemini-.*flash/.test(n) && !/image|tts|audio|live|embed|thinking|exp|computer|robotics/.test(n); })
    .sort(function (a, b) {
      var la = /lite/.test(a) ? 1 : 0, lb = /lite/.test(b) ? 1 : 0;
      return la - lb || version(b) - version(a) || (/preview/.test(a) ? 1 : 0) - (/preview/.test(b) ? 1 : 0) || a.length - b.length;
    });
}
function appelGemini_(cle, modele, parts, gen, reflexion) {
  var g = JSON.parse(JSON.stringify(gen));
  if (reflexion) g.thinkingConfig = reflexion;
  var rep = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(modele) + ':generateContent', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-goog-api-key': cle },
    payload: JSON.stringify({ contents: [{ role: 'user', parts: parts }], generationConfig: g })
  });
  return { code: rep.getResponseCode(), texte: rep.getContentText() };
}

/** Menu : vérifie la clé et le modèle Gemini (et déclenche l'autorisation d'accès à internet la première fois). */
function testerGemini() {
  var msg;
  try {
    var r = gemini_([{ text: 'Réponds seulement : OK' }], null);
    msg = 'Gemini répond (' + r.modele + ', ' + (r.ms / 1000).toFixed(1) + ' s) : ' + r.texte.trim().slice(0, 40) +
      '\nLe scan sûr est prêt dans l’appli (recharge-la).';
  } catch (e) {
    msg = 'Gemini ne répond pas : ' + e.message;
    try {
      var dispo = modelesDisponibles_(PropertiesService.getScriptProperties().getProperty('GEMINI_CLE') || '');
      msg += '\n\nModèles « flash » ouverts à ta clé : ' + (dispo.length ? dispo.slice(0, 8).join(', ') : 'aucun (clé refusée ou API non activée ?)');
    } catch (e2) { /* liste indisponible */ }
  }
  console.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* lancé depuis l'éditeur */ }
}

/* ---------- Outils ---------- */
function round2_(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function ymd_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function isoWeek_(d) {
  var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  var day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  var y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 86400000 + 1) / 7);
}

/** Vérification depuis le menu : comptes, code d'accès, dossier des justificatifs. */
function testerInstallation() {
  var p = getParams_();
  var code = !!PropertiesService.getScriptProperties().getProperty('CODE_ACCES');
  var dossier = sousDossier_(p.dossier, Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM'));
  var msg = 'Version du serveur : ' + VERSION_SERVEUR +
    '\nComptes : ' + p.compteCharge + ' / ' + p.compteTva + ' / ' + p.compteTiers +
    '\nIndemnités kilométriques : ' + p.tauxIk + ' €/km, compte ' + p.compteIk +
    '\nExport JePilote : journal ' + p.journal + ', tiers ' + p.tiersAssocie +
    '\nFrais de déplacement : ' + p.categories.filter(function (c) { return c.type !== 'repas'; }).map(function (c) { return c.nom + ' ' + c.compte; }).join(', ') +
    '\nCode d’accès défini : ' + (code ? 'oui' : 'NON (menu Notes de frais > Définir le code d’accès)') +
    '\nClé Gemini (scan sûr) : ' + (PropertiesService.getScriptProperties().getProperty('GEMINI_CLE') ? 'oui, modèle ' + (p.modeleGemini || GEMINI_SECOURS[0]) : 'non (menu Notes de frais > Définir la clé Gemini)') +
    '\nDossier des justificatifs : ' + dossier.getName();
  console.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* lancé depuis l'éditeur */ }
}
