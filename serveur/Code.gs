/**
 * Notes de frais - Carteseyane Conseil : serveur du Google Sheet.
 * Script Apps Script lié au classeur « Notes de frais - Carteseyane Conseil ».
 * Il reçoit les tickets envoyés par l'appli (GitHub Pages) et les écrit dans l'onglet Tickets,
 * range les justificatifs dans Drive, et renvoie les jours manquants et la synthèse du mois.
 *
 * Installation (une seule fois) : voir README.md, partie « Script Google ».
 */
var VERSION_SERVEUR = '2.0.0';
var SHEET_TICKETS = 'Tickets';
var SHEET_PARAMS = 'Paramètres';
// Colonnes de l'onglet Tickets (1 = A)
var COL = { date: 1, fournisseur: 2, categorie: 3, ht: 4, tva: 5, ttc: 6, taux: 7,
  compteCharge: 8, compteTva: 9, justificatif: 10, photo: 11, commentaire: 12, saisiLe: 13 };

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
    if (p.action === 'synthese') return getSynthese_(p.mois);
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
  return {
    compteCharge: v[0], compteTva: v[1], compteTiers: v[2],
    libelle: v[3] || 'Note de frais',
    dossier: v[5] || 'Notes de frais - Justificatifs',
    categories: cats.length ? cats : [{ nom: 'Repas', compte: v[0] }],
    exclus: exclus
  };
}

function config_() {
  var p = getParams_();
  return {
    categories: p.categories, compteCharge: p.compteCharge, compteTva: p.compteTva, compteTiers: p.compteTiers,
    moisCourant: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM')
  };
}

/* ---------- Tickets ---------- */
function tickets_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TICKETS);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var vals = sh.getRange(2, 1, n, 13).getValues();
  var links = sh.getRange(2, COL.photo, n, 1).getRichTextValues();
  return vals.map(function (r, i) {
    return {
      date: r[0] instanceof Date ? ymd_(r[0]) : '',
      fournisseur: r[1], categorie: r[2],
      ht: Number(r[3]) || 0, tva: Number(r[4]) || 0, ttc: Number(r[5]) || 0, taux: r[6],
      compteCharge: String(r[7]), compteTva: String(r[8]),
      justificatif: r[9] !== 'Non', photo: (links[i][0] && links[i][0].getLinkUrl()) || '', commentaire: r[11]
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

/* ---------- Synthèse et écriture mensuelle ---------- */
function getSynthese_(ym) {
  if (!/^\d{4}-\d{2}$/.test(ym || '')) throw new Error('Mois invalide.');
  var p = getParams_();
  var liste = tickets_().filter(function (t) { return t.date.slice(0, 7) === ym; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var tot = { ht: 0, tva: 0, ttc: 0, sansJustif: 0 }, parCompte = {};
  liste.forEach(function (t) {
    tot.ht += t.ht; tot.tva += t.tva; tot.ttc += t.ttc;
    if (!t.justificatif) tot.sansJustif++;
    var c = t.compteCharge || p.compteCharge;
    parCompte[c] = (parCompte[c] || 0) + t.ht;
  });
  var lib = p.libelle + ' ' + ym.slice(5, 7) + '/' + ym.slice(0, 4);
  var ecriture = Object.keys(parCompte).map(function (c) { return { compte: c, libelle: lib, debit: round2_(parCompte[c]), credit: 0 }; });
  if (liste.length) {
    ecriture.push({ compte: p.compteTva, libelle: lib, debit: round2_(tot.tva), credit: 0 });
    ecriture.push({ compte: p.compteTiers, libelle: lib, debit: 0, credit: round2_(tot.ttc) });
  }
  return { ok: true, nb: liste.length, ht: round2_(tot.ht), tva: round2_(tot.tva), ttc: round2_(tot.ttc),
    sansJustif: tot.sansJustif, ecriture: ecriture, tickets: liste };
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
    '\nCode d’accès défini : ' + (code ? 'oui' : 'NON (menu Notes de frais > Définir le code d’accès)') +
    '\nDossier des justificatifs : ' + dossier.getName();
  console.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* lancé depuis l'éditeur */ }
}
