/**
 * Notes de frais - Carteseyane Conseil : serveur du Google Sheet.
 * Script Apps Script lié au classeur « Notes de frais - Carteseyane Conseil ».
 * Il reçoit les tickets envoyés par l'appli (GitHub Pages) et les écrit dans l'onglet Tickets,
 * range les justificatifs dans Drive, et renvoie les jours manquants et la synthèse du mois.
 *
 * Installation (une seule fois) : voir README.md, partie « Script Google ».
 */
var VERSION_SERVEUR = '2.2.0';
var SHEET_TICKETS = 'Tickets';
var SHEET_PARAMS = 'Paramètres';
var SHEET_IK = 'Indemnités km';
var SHEET_EXPORT = 'Export JePilote';
var ENTETE_IK = ['Date', 'Type', 'Trajet', 'Km', 'Taux (€/km)', 'Montant (€)', 'Compte', 'Commentaire', 'Saisi le', 'Exporté JePilote'];
// Colonnes de l'export JePilote, dans l'ordre attendu par l'import (Export / Import > Import > Documents)
var ENTETE_EXPORT = ['Code journal', 'Exercice', 'Date', 'Référence', 'Libellé', 'Compte', 'Code tiers', 'Tiers',
  'Débit', 'Crédit', 'TVA', 'Échéance', 'Mode de paiement', 'Lettrage'];
// Réglages ajoutés dans Paramètres (lignes 11 à 14, colonnes A-B) s'ils manquent ; modifiables ensuite
var PARAMS_SUPP = [
  ['Taux des indemnités kilométriques (€/km)', 0.636],
  ['Compte des indemnités kilométriques', '625100'],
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
    .addItem('Tester l’installation', 'testerInstallation')
    .addToUi();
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
    return { ok: false, error: 'Action inconnue : ' + p.action };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

/* ---------- Paramètres ---------- */
function getParams_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_PARAMS);
  var v = sh.getRange('B4:B9').getDisplayValues().map(function (r) { return String(r[0]).trim(); });
  var cats = sh.getRange('D4:E20').getDisplayValues()
    .filter(function (r) { return r[0]; })
    .map(function (r) { return { nom: r[0].trim(), compte: (r[1] || v[0]).trim() }; });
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
  return {
    compteCharge: v[0], compteTva: v[1], compteTiers: v[2],
    libelle: v[3] || 'Note de frais',
    dossier: v[5] || 'Notes de frais - Justificatifs',
    categories: cats.length ? cats : [{ nom: 'Repas', compte: v[0] }],
    exclus: exclus,
    tauxIk: Number(val(0).replace(',', '.')) || PARAMS_SUPP[0][1], compteIk: val(1),
    journal: val(2), tiersAssocie: val(3)
  };
}

function config_() {
  var p = getParams_();
  // Restaurants déjà saisis, du plus fréquent au moins fréquent : proposés à la saisie pour garder le même nom
  var freq = {};
  tickets_().forEach(function (t) { var n = String(t.fournisseur || '').trim(); if (n) freq[n] = (freq[n] || 0) + 1; });
  var restaurants = Object.keys(freq).sort(function (a, b) { return freq[b] - freq[a] || (a < b ? -1 : 1); }).slice(0, 80);
  return {
    categories: p.categories, compteCharge: p.compteCharge, compteTva: p.compteTva, compteTiers: p.compteTiers,
    tauxIk: p.tauxIk, compteIk: p.compteIk, restaurants: restaurants,
    urlClasseur: SpreadsheetApp.getActive().getUrl(),
    moisCourant: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM')
  };
}

/* ---------- Tickets ---------- */
function tickets_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TICKETS);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var vals = sh.getRange(2, 1, n, COL.exporte).getValues();
  var links = sh.getRange(2, COL.photo, n, 1).getRichTextValues();
  return vals.map(function (r, i) {
    return {
      ligne: i + 2,
      date: r[0] instanceof Date ? ymd_(r[0]) : '',
      fournisseur: r[1], categorie: r[2],
      ht: Number(r[3]) || 0, tva: Number(r[4]) || 0, ttc: Number(r[5]) || 0, taux: r[6],
      compteCharge: String(r[7]), compteTva: String(r[8]),
      justificatif: r[9] !== 'Non', photo: (links[i][0] && links[i][0].getLinkUrl()) || '', commentaire: r[11],
      exporte: String(r[13] || '')
    };
  }).filter(function (t) { return t.date; });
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

  var lignes = liste.map(function (t) {
    var cat = p.categories.filter(function (c) { return c.nom === t.categorie; })[0] || p.categories[0];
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
  tickets_().forEach(function (t) { if (t.date.slice(0, 7) === ym) (parJour[t.date] = parJour[t.date] || []).push(t); });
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

  var tot = { ht: 0, tva: 0, ttc: 0, sansJustif: 0 }, parCompte = {}, restos = {};
  liste.forEach(function (t) {
    tot.ht += t.ht; tot.tva += t.tva; tot.ttc += t.ttc;
    if (!t.justificatif) tot.sansJustif++;
    var c = t.compteCharge || p.compteCharge;
    parCompte[c] = (parCompte[c] || 0) + t.ht;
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
  for (var m = 1; m <= 12; m++) parMois.push({ mois: annee + '-' + (m < 10 ? '0' : '') + m, tickets: 0, ik: 0 });
  tousTk.forEach(function (t) { if (t.date.slice(0, 4) === annee) parMois[Number(t.date.slice(5, 7)) - 1].tickets += t.ttc; });
  tousIk.forEach(function (k) { if (k.date.slice(0, 4) === annee) parMois[Number(k.date.slice(5, 7)) - 1].ik += k.montant; });
  parMois.forEach(function (x) { x.tickets = round2_(x.tickets); x.ik = round2_(x.ik); });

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
    charges[c] = charges[c] || { ht: 0, nb: 0 }; charges[c].ht += t.ht; charges[c].nb++;
    ventilerTva_(t).forEach(function (v) {
      var k = (t.compteTva || p.compteTva) + '|' + v.taux;
      tvas[k] = (tvas[k] || 0) + v.tva;
    });
  });
  Object.keys(charges).forEach(function (c) {
    var d = round2_(charges[c].ht); totalDebit += d;
    ajouter(lib + ' - ' + charges[c].nb + ' ticket' + (charges[c].nb > 1 ? 's' : ''), c, d);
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
    '\nCode d’accès défini : ' + (code ? 'oui' : 'NON (menu Notes de frais > Définir le code d’accès)') +
    '\nDossier des justificatifs : ' + dossier.getName();
  console.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* lancé depuis l'éditeur */ }
}
