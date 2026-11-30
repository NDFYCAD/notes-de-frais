/* Notes de frais - Carteseyane Conseil
   Lecture des tickets de restaurant à partir du texte reconnu par Tesseract (format TSV).
   Fonctions pures, sans dépendance : utilisées par l'appli et par les tests. */
(function (global) {
  'use strict';

  /* TSV Tesseract -> lignes de texte avec leur position */
  function tsvToLines(tsv) {
    const map = new Map();
    String(tsv || '').split('\n').forEach(row => {
      const c = row.split('\t');
      if (c.length < 12 || c[0] !== '5') return;              // niveau 5 = mot
      const txt = (c[11] || '').trim();
      if (!txt) return;
      const conf = Number(c[10]);
      if (conf >= 0 && conf < 15) return;                     // mot très douteux
      const key = c[1] + '|' + c[2] + '|' + c[3] + '|' + c[4]; // page|bloc|paragraphe|ligne
      const x = +c[6], y = +c[7], w = +c[8], h = +c[9];
      let l = map.get(key);
      if (!l) { l = { mots: [], x0: x, y0: y, x1: x + w, y1: y + h }; map.set(key, l); }
      l.mots.push({ x, txt });
      l.x0 = Math.min(l.x0, x); l.y0 = Math.min(l.y0, y);
      l.x1 = Math.max(l.x1, x + w); l.y1 = Math.max(l.y1, y + h);
    });
    return [...map.values()].map(l => ({
      text: l.mots.sort((a, b) => a.x - b.x).map(m => m.txt).join(' '),
      x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1, h: l.y1 - l.y0
    })).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  }

  const FIN = /TOTAL|T\.?\s?T\.?\s?C|A PAYER|À PAYER|NET A PAYER|\bCB\b|CARTE|ESPECES|ESPÈCES|MERCI|REGLEMENT|RÈGLEMENT/i;
  const mediane = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

  /* Découpe en colonnes : cherche une bande verticale vide entre deux groupes de lignes */
  function colonnes(lines, profondeur) {
    if (lines.length < 6 || profondeur > 2) return [lines];
    const minX = Math.min(...lines.map(l => l.x0)), maxX = Math.max(...lines.map(l => l.x1));
    const W = maxX - minX; if (W <= 0) return [lines];
    const N = 200, occ = new Array(N).fill(0);
    lines.forEach(l => {
      const a = Math.floor((l.x0 - minX) / W * (N - 1)), b = Math.ceil((l.x1 - minX) / W * (N - 1));
      for (let i = a; i <= b; i++) occ[i]++;
    });
    let best = null, debut = -1;
    for (let i = Math.floor(N * 0.08); i <= Math.ceil(N * 0.92); i++) {
      if (occ[i] === 0 && debut < 0) debut = i;
      if ((occ[i] !== 0 || i === Math.ceil(N * 0.92)) && debut >= 0) {
        const lg = i - debut;
        if (lg >= 3 && (!best || lg > best.lg)) best = { debut, lg };
        debut = -1;
      }
    }
    if (!best) return [lines];
    const xCoupe = minX + (best.debut + best.lg / 2) / (N - 1) * W;
    const g = lines.filter(l => (l.x0 + l.x1) / 2 < xCoupe), d = lines.filter(l => (l.x0 + l.x1) / 2 >= xCoupe);
    if (g.length < 3 || d.length < 3) return [lines];
    return colonnes(g, profondeur + 1).concat(colonnes(d, profondeur + 1));
  }

  /* Découpe verticale d'une colonne : un grand espace après une ligne de total = ticket suivant */
  function blocs(lines) {
    const L = lines.slice().sort((a, b) => a.y0 - b.y0);
    if (!L.length) return [];
    const medH = mediane(L.map(l => l.h)) || 20;
    const res = []; let cur = [L[0]], finVue = FIN.test(L[0].text);
    for (let i = 1; i < L.length; i++) {
      const ecart = L[i].y0 - Math.max(...cur.map(l => l.y1));
      if ((ecart > 2.2 * medH && finVue) || ecart > 6 * medH) { res.push(cur); cur = []; finVue = false; }
      cur.push(L[i]); if (FIN.test(L[i].text)) finVue = true;
    }
    res.push(cur);
    return res;
  }

  /* Texte d'un ticket -> date, restaurant, HT, TVA, TTC */
  function ticketParse(txt) {
    const brut = String(txt || '');
    const T = brut.toUpperCase()
      .replace(/(\d)\s*,\s*(\d)/g, '$1.$2')
      .replace(/(\d)\s+\.(\d)/g, '$1.$2')
      .replace(/€/g, ' EUR ');
    const lignes = T.split(/\n/).map(l => l.trim()).filter(Boolean);
    const montants = l => (l.match(/\d{1,4}\.\d{2}(?!\d)/g) || []).map(Number);
    const r2 = x => Math.round(x * 100) / 100;

    let date = '';
    const md = T.match(/\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})\b/g) || [];
    for (const s of md) {
      let [j, m, a] = s.split(/\s*[\/.\-]\s*/).map(Number);
      if (a < 100) a += 2000;
      if (j >= 1 && j <= 31 && m >= 1 && m <= 12 && a >= 2015 && a <= 2035) {
        date = a + '-' + String(m).padStart(2, '0') + '-' + String(j).padStart(2, '0'); break;
      }
    }

    const HT = /\bH\.?\s?T\.?\b|HORS\s*TAXE|TVA/;
    let ttc = 0;
    lignes.forEach(l => { if (/T\.?\s?T\.?\s?C/.test(l)) montants(l).forEach(v => { if (v > ttc && v < 2000) ttc = v; }); });
    if (!ttc) lignes.forEach(l => {
      if (/TOTAL|MONTANT|PAYER|NET\b|CB\b|CARTE|ESPECES|ESPÈCES|REGLEMENT|RÈGLEMENT|SOLDE/.test(l) && !HT.test(l))
        montants(l).forEach(v => { if (v > ttc && v < 2000) ttc = v; });
    });
    if (!ttc) lignes.forEach(l => montants(l).forEach(v => { if (v > ttc && v < 2000) ttc = v; }));

    const parTaux = {};
    lignes.forEach(l => {
      const mt = l.match(/(?:^|[^\d.])(5\.5|10|20)(?:\.0{1,2})?\s*%/) || (/TVA/.test(l) && l.match(/TVA\D{0,6}(5\.5|10|20)(?:\.0{1,2})?\b/));
      if (!mt) return;
      const taux = Number(mt[1]), k = taux / 100;
      const nb = montants(l.replace(mt[0], ' ')).filter(v => v > 0);
      let ht = 0, tva = 0, ok = false;
      for (let i = 0; i + 2 < nb.length && !ok; i++) {
        const [a, b, c] = nb.slice(i, i + 3);
        if (Math.abs(a + b - c) <= 0.03 && Math.abs(a * k - b) <= 0.05) { ht = a; tva = b; ok = true; }
      }
      for (let i = 0; i + 1 < nb.length && !ok; i++) {
        const [a, b] = nb.slice(i, i + 2);
        if (Math.abs(a * k - b) <= 0.05) { ht = a; tva = b; ok = true; }
        else if (Math.abs(b * k - a) <= 0.05) { ht = b; tva = a; ok = true; }
        else if (Math.abs(a / (1 + k) * k - b) <= 0.05) { ht = r2(a - b); tva = b; ok = true; }
        else if (Math.abs(b / (1 + k) * k - a) <= 0.05) { ht = r2(b - a); tva = a; ok = true; }
      }
      if (!ok && nb.length === 1 && /TVA/.test(l)) { tva = nb[0]; ht = r2(tva / k); ok = true; }
      if (ok && !parTaux[taux]) parTaux[taux] = { taux, ht: r2(ht), tva: r2(tva) };
    });
    const det = Object.values(parTaux);
    let ht, tva, taux, estime = false;
    if (det.length) {
      ht = r2(det.reduce((s, d) => s + d.ht, 0));
      tva = r2(det.reduce((s, d) => s + d.tva, 0));
      taux = det.map(d => String(d.taux).replace('.', ',') + ' %').join(' / ');
      if (!ttc) ttc = r2(ht + tva);
      if (Math.abs(ht + tva - ttc) > 0.009) ht = r2(ttc - tva);   // le TTC du ticket fait foi
    } else {
      ht = r2(ttc / 1.1); tva = r2(ttc - ht); taux = '10 % (estimé)'; estime = true;
    }

    const exclus = /TICKET|FACTURE|NOTE|TABLE|SERVEUR|SERVI|CAISSE|DATE|TEL|TÉL|SIRET|SIREN|TVA|RCS|RUE|AVENUE|AV\.|BD|BOULEVARD|PLACE|ROUTE|CHEMIN|QUAI|COPIE|CLIENT|BIENVENUE|MERCI|WWW|HTTP|@/;
    let fournisseur = '';
    for (const l of brut.split(/\n/).map(x => x.trim()).filter(Boolean).slice(0, 6)) {
      const lettres = (l.match(/[A-Za-zÀ-ÿ]/g) || []).length;
      if (lettres >= 3 && lettres >= l.replace(/\s/g, '').length * 0.6 && !exclus.test(l.toUpperCase()) && !/\d{5}/.test(l)) {
        fournisseur = l.replace(/[^A-Za-zÀ-ÿ0-9'&\- ]/g, ' ').replace(/\s+/g, ' ').trim()
          .toLowerCase().replace(/(^|[\s'\-])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
        break;
      }
    }

    if (!(ttc > 0.5 && ttc < 2000)) ttc = 0;
    return { date, fournisseur, ht: ttc ? ht : 0, tva: ttc ? tva : 0, ttc, taux, estime };
  }

  /* Page entière -> liste de tickets (un ou plusieurs) */
  function lirePage(tsv, texteSecours) {
    const lines = tsvToLines(tsv);
    let tickets = [];
    if (lines.length) {
      colonnes(lines, 0).forEach(col => blocs(col).forEach(b => {
        const t = ticketParse(b.map(l => l.text).join('\n'));
        if (t.ttc > 0) tickets.push(t);
      }));
    }
    if (tickets.length <= 1) {
      // Un seul ticket (ou découpage inutile) : lecture du texte complet, plus fiable
      const t = ticketParse(texteSecours || lines.map(l => l.text).join('\n'));
      tickets = [t];
    }
    return tickets;
  }

  global.Lecture = { tsvToLines, ticketParse, lirePage, colonnes, blocs };
  if (typeof module !== 'undefined') module.exports = global.Lecture;
})(typeof window !== 'undefined' ? window : globalThis);
