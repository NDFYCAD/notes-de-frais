/* Banc d'essai : imitation du classeur Google et des services Apps Script, pour exécuter le vrai serveur/Code.gs
   dans le navigateur. Données fictives. L'appli appelle l'adresse « mock://api » au lieu du script Google. */
(function () {
  'use strict';
  const D = (s) => { const [j, m, a] = s.split('/').map(Number); return new Date(a, m - 1, j); };

  /* ---------- Feuilles ---------- */
  function Feuille(nom, lignes) { this.nom = nom; this.data = lignes || []; this.liens = {}; }
  Feuille.prototype.getLastRow = function () {
    for (let r = this.data.length; r > 0; r--) if ((this.data[r - 1] || []).some(v => v !== '' && v != null)) return r;
    return 0;
  };
  Feuille.prototype.getRange = function (a, b, c, d) {
    if (typeof a === 'string') {
      const m = a.match(/^([A-Z])(\d+)(?::([A-Z])(\d+))?$/);
      const c1 = m[1].charCodeAt(0) - 64, r1 = +m[2], c2 = m[3] ? m[3].charCodeAt(0) - 64 : c1, r2 = m[4] ? +m[4] : r1;
      return new Plage(this, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }
    return new Plage(this, a, b, c || 1, d || 1);
  };
  Feuille.prototype.setFrozenRows = function () { return this; };

  function Plage(f, r, c, nr, nc) { Object.assign(this, { f, r, c, nr, nc }); }
  Plage.prototype.cellule = function (i, j) { const l = this.f.data[this.r - 1 + i] || []; const v = l[this.c - 1 + j]; return v == null ? '' : v; };
  Plage.prototype.getValues = function () {
    const out = [];
    for (let i = 0; i < this.nr; i++) { const l = []; for (let j = 0; j < this.nc; j++) l.push(this.cellule(i, j)); out.push(l); }
    return out;
  };
  Plage.prototype.getDisplayValues = function () {
    return this.getValues().map(l => l.map(v => v instanceof Date
      ? String(v.getDate()).padStart(2, '0') + '/' + String(v.getMonth() + 1).padStart(2, '0') + '/' + v.getFullYear()
      : String(v).replace(/^'/, '')));
  };
  Plage.prototype.setValues = function (v) {
    v.forEach((l, i) => { const ri = this.r - 1 + i; this.f.data[ri] = this.f.data[ri] || []; l.forEach((x, j) => this.f.data[ri][this.c - 1 + j] = typeof x === 'string' ? x.replace(/^'/, '') : x); });
    return this;
  };
  Plage.prototype.getRichTextValues = function () {
    const out = [];
    for (let i = 0; i < this.nr; i++) { const lien = this.f.liens[this.r + i] || ''; out.push([{ getLinkUrl: () => lien }]); }
    return out;
  };
  Plage.prototype.setRichTextValues = function (v) {
    v.forEach((l, i) => { this.f.liens[this.r + i] = l[0].url; this.f.data[this.r - 1 + i][this.c - 1] = l[0].texte; });
    return this;
  };
  Plage.prototype.setFontWeight = Plage.prototype.setBackground = function () { return this; };

  const params = new Feuille('Paramètres', [
    ['Paramètres'], ['Les cellules sur fond jaune sont modifiables.'],
    ['Paramètre', 'Valeur', '', 'Catégorie', 'Compte de charge', '', 'Jours exclus (fériés, congés)', 'Motif'],
    ['Compte de charge par défaut', '625115', '', 'Repas', '625115', '', D('25/12/2026'), 'Noël'],
    ['Compte de TVA déductible', '445661', '', 'Repas avec client', '625115', '', D('01/01/2027'), 'Jour de l’an'],
    ["Compte tiers (compte courant d'associé)", '455100'],
    ["Libellé de l'écriture", 'Note de frais'],
    ['Modèle Gemini', 'gemini'],
    ['Dossier Drive des justificatifs', 'Notes de frais - Justificatifs']
  ]);
  const tk = (d, nom, ttc, justif) => { const ht = Math.round(ttc / 1.1 * 100) / 100; return [D(d), nom, 'Repas', ht, Math.round((ttc - ht) * 100) / 100, ttc, '10 %', '625115', '445661', justif === false ? 'Non' : 'Oui', justif === false ? '' : 'Voir', '', new Date()]; };
  const tickets = new Feuille('Tickets', [
    ['Date', 'Restaurant', 'Catégorie', 'HT', 'TVA', 'TTC', 'Taux TVA', 'Compte de charge', 'Compte de TVA', 'Justificatif', 'Photo', 'Commentaire', 'Saisi le'],
    tk('12/03/2026', 'Le Petit Bistrot', 18.5), tk('20/03/2026', 'Chez Paulette', 22.0), tk('15/05/2026', 'Le Petit Bistrot', 16.9),
    tk('03/06/2026', 'Brasserie du Port', 31.4), tk('18/06/2026', 'Chez Paulette', 19.0), tk('09/09/2026', 'le petit bistrot ', 17.2),
    tk('22/09/2026', 'Sushi Gare', 24.8), tk('29/09/2026', 'Eat salad', 13.9), tk('14/10/2026', 'Brasserie du Port', 28.6), tk('02/11/2026', 'Le Petit Bistrot', 18.0),
    tk('05/11/2026', 'Chez Paulette', 21.5), tk('12/11/2026', 'Sushi Gare', 26.3), tk('19/11/2026', 'Brasserie du Port', 33.1, false),
    tk('24/11/2026', 'Le Petit Bistrot', 14.22), tk('26/11/2026', 'Café Mériadeck', 14.9), tk('01/12/2026', 'Chez Paulette', 20.4),
    // ticket à deux taux : 20 € HT à 10 % et 10 € HT à 20 %
    [D('27/11/2026'), 'Brasserie du Port', 'Repas avec client', 30, 4, 34, '10 % / 20 %', '625115', '445661', 'Oui', '', 'Client Martin', new Date()],
    // lignes tapées à la main dans la feuille : date en texte, seulement le nom et le TTC
    ['28/11/2026', 'Rare Ue', '', '', '', '14,90', '', '', '', '', '', '', ''],
    [D('25/11/2026'), 'A63 Bordeaux Bayonne', 'Péage', '', '', 12.4, '', '', '', '', '', '', '']
  ]);
  tickets.data.forEach((l, i) => { if (i && l[10] === 'Voir') tickets.liens[i + 1] = 'https://drive.google.com/fictif/' + i; });
  const apprentissage = new Feuille('Apprentissage', [['Nom lu par le scan', 'Bon nom', 'Appris le'], ['Rare Ue', 'SuandShi', new Date()]]);
  const feuilles = { 'Paramètres': params, 'Tickets': tickets, 'Apprentissage': apprentissage };
  window.BANC = { feuilles };

  window.SpreadsheetApp = {
    getActive: () => ({
      getSheetByName: n => feuilles[n] || null,
      insertSheet: n => (feuilles[n] = new Feuille(n, [])),
      getUrl: () => 'https://docs.google.com/spreadsheets/d/fictif/edit'
    }),
    newRichTextValue: () => { const o = {}; const b = { setText: t => (o.texte = t, b), setLinkUrl: u => (o.url = u, b), build: () => o }; return b; },
    getUi: () => { throw new Error('pas d’interface dans le banc'); }
  };
  window.Utilities = {
    formatDate: (d, tz, f) => {
      const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), j = String(d.getDate()).padStart(2, '0');
      return f === 'yyyy-MM' ? y + '-' + m : f === 'dd/MM/yyyy' ? j + '/' + m + '/' + y : y + '-' + m + '-' + j;
    },
    base64Decode: s => s, newBlob: (b, t, n) => ({ n })
  };
  window.Session = { getScriptTimeZone: () => 'Europe/Paris' };
  window.PropertiesService = { getScriptProperties: () => ({ getProperty: k => (window.BANC.props && k in window.BANC.props ? window.BANC.props[k] : (k === 'GEMINI_MODELE_OK' ? null : 'banc-essai')), setProperty: (k, v) => { (window.BANC.props = window.BANC.props || {})[k] = v; }, deleteProperty: k => { if (window.BANC.props) delete window.BANC.props[k]; } }) };
  window.LockService = { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) };
  const dossier = { getName: () => 'dossier', getFoldersByName: () => ({ hasNext: () => false }), createFolder: () => dossier,
    createFile: b => ({ getUrl: () => 'https://drive.google.com/fictif/' + b.n }) };
  window.DriveApp = { getFoldersByName: () => ({ hasNext: () => false }), createFolder: () => dossier };
  // Gemini imité : le modèle « gemini » de Paramètres n'existe pas (404) -> repli sur le suivant, qui lit un ticket
  window.BANC.appelsGemini = [];
  // Comme chez Yann le 02/12/2026 : tous les noms connus répondent 404, seul un modèle de la liste de Google marche
  window.UrlFetchApp = { fetch: (url, opt) => {
    const rep = (code, o) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(o) });
    if (/\/models\?/.test(url)) {
      window.BANC.appelsGemini.push({ url, corps: { generationConfig: {} } });
      return rep(200, { models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash-image', 'text-embedding-004', 'gemini-3.6-flash']
        .map(n => ({ name: 'models/' + n, supportedGenerationMethods: /embed/.test(n) ? ['embedContent'] : ['generateContent'] })) });
    }
    const corps = JSON.parse(opt.payload); window.BANC.appelsGemini.push({ url, corps });
    if (!/models\/gemini-3\.8-flash:/.test(url)) return rep(404, { error: { message: 'models/x is not found for API version v1beta' } });
    const lu = corps.contents[0].parts.length > 1
      ? { tickets: [{ etablissement: 'Rare Ue', date: '2026-11-26', type: 'repas', total_ttc: 14.9, total_ht: 13.55, total_tva: 1.35, tva_par_taux: [{ taux: 10, ht: 13.55, tva: 1.35 }] }] }
      : null;
    return rep(200, { candidates: [{ content: { parts: [{ text: lu ? JSON.stringify(lu) : 'OK' }] } }] });
  } };
  window.ContentService ={ MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; } }) };

  /* ---------- Le vrai serveur ---------- */
  const x = new XMLHttpRequest(); x.open('GET', '/serveur/Code.gs', false); x.send();
  (0, eval)(x.responseText);

  window.NDF_CONFIG = { url: 'mock://api' };
  localStorage.setItem('ndf_code', 'banc-essai');
  const vraiFetch = window.fetch.bind(window);
  window.fetch = async (url, opt) => {
    if (url !== 'mock://api') return vraiFetch(url, opt);
    await new Promise(r => setTimeout(r, 150));
    const rep = window.doPost({ postData: { contents: opt.body } });
    return new Response(rep.s, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
})();
