/* Notes de frais - Cartesyane Conseil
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
  const MOIS_NOMS = { JAN: 1, FEV: 2, FÉV: 2, MAR: 3, AVR: 4, MAI: 5, JUIN: 6, JUIL: 7, AOU: 8, AOÛ: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12, DÉC: 12 };
  // Lignes de total (le lecteur confond souvent L avec 1, I ou !) ; « JUSTIFICATIF 14.22 » sert de total sur certains tickets
  const TOTAL = /TOTA[L1I!|]|T\.?\s?T\.?\s?C|A\s?PAYER|À\s?PAYER|MONTANT|SOLDE|JUSTIFICATIF\b|\bCB\b|CARTE|ESP[EÈ]CES|R[EÈ]GLEMENT/;
  const LIGNE_HT = /\bH\.?\s?T\.?\b|HORS\s*TAXE|HTVA|T[VUY]A|TOTA\S*\s*[:.\-]?\s*(?:H|IT|1T|NT|HT)\b/;

  /* Nom de l'établissement : une des premières lignes, qui n'est ni une adresse, ni une ville, ni une mention légale.
     Avec les positions (pos), la ligne imprimée en plus gros est préférée (l'enseigne l'est souvent). */
  const EXCLUS_NOM = /TICKET|FACTURE|NOTE|TABLE|SERVEUR|SERVI|CAISSE|DATE|\bTEL|TÉL|PHONE|SIRET|SIREN|\bAPE\b|\bNAF\b|T[VUY]A|RCS|\bRUE\b|AVENUE|\bAV\b|\bBD\b|BOULEVARD|\bPLACE\b|\bPL\b|ROUTE|\bRTE\b|CHEMIN|\bQUAI\b|\bCOURS\b|ALL[EÉ]ES?\b|IMPASSE|PARVIS|ESPLANADE|\bZA\b|\bZI\b|\bZAC\b|CEDEX|\bBP\b|CENTRE\s*COM|COPIE|CLIENT|BIENVENUE|MERCI|WWW|HTTP|\.COM|\.FR|@|COMMANDE|COUVERTS?\b|OUVERT|HORAIRE/;
  function estNom(l) {
    const u = l.toUpperCase();
    const lettres = (l.match(/[A-Za-zÀ-ÿ]/g) || []).length;
    return lettres >= 2 && lettres >= l.replace(/\s/g, '').length * 0.6 && /[A-Za-zÀ-ÿ]{2,}/.test(l) &&
      !EXCLUS_NOM.test(u) && !/\d{5}/.test(l);   // adresse (rue, cours, code postal…) écartée par les mots ci-dessus
  }
  const propreNom = l => l.replace(/[^A-Za-zÀ-ÿ0-9'&\- ]/g, ' ').replace(/^[\s\d\-]+/, '').replace(/\s+/g, ' ').trim()
    .toLowerCase().replace(/(^|[\s'\-])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
  // pos (positions des lignes) est accepté pour plus tard ; la taille des lettres trompait (logos mal lus)
  function nomEtablissement(brut, pos) {
    for (const l of String(brut || '').split(/\n/).map(x => x.trim()).filter(Boolean).slice(0, 8)) {
      if (estNom(l) && /[A-Za-zÀ-ÿ]{4,}/.test(l)) return propreNom(l);
    }
    return '';
  }

  function ticketParse(txt, pos) {
    const brut = String(txt || '');
    const T = brut.toUpperCase()
      .replace(/€/g, ' EUR ')
      // montants : « 14,90 », « 14 . 65 », « 14, 90 » -> 14.90 (sans toucher aux heures « 13:31 »)
      .replace(/(\d)\s?[,.]\s?(\d{2})(?![\d:])/g, '$1.$2');
    const lignes = T.split(/\n/).map(l => l.trim()).filter(Boolean);
    const montants = l => (l.match(/\d{1,4}\.\d{2}(?!\d)(?!\s?%)/g) || []).map(Number);   // un pourcentage n'est pas un montant
    const r2 = x => Math.round(x * 100) / 100;
    const tous = [].concat(...lignes.map(montants));
    const present = v => tous.some(x => Math.abs(x - v) < 0.011);
    const lignesTaux = new Set();

    /* Date : 24/11/2026, 24-11-26, 24.11.2026 ou « 20 nov. 26 » */
    let date = '';
    const md = T.match(/\b(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})\b/g) || [];
    for (const s of md) {
      let [j, m, a] = s.split(/\s*[\/.\-]\s*/).map(Number);
      if (a < 100) a += 2000;
      if (j >= 1 && j <= 31 && m >= 1 && m <= 12 && a >= 2015 && a <= 2035) {
        date = a + '-' + String(m).padStart(2, '0') + '-' + String(j).padStart(2, '0'); break;
      }
    }
    if (!date) {
      const mn = T.match(/\b(\d{1,2})\s+(JANV?|F[EÉ]VR?|MARS?|AVR|MAI|JUIN|JUIL|AO[UÛ]T?|SEPT?|OCT|NOV|D[EÉ]C)[A-ZÉÛ.]*\s+(20\d{2}|\d{2})\b/);
      if (mn) {
        const j = +mn[1], m = MOIS_NOMS[mn[2].slice(0, mn[2].startsWith('JUI') ? 4 : 3)], a = +mn[3] < 100 ? 2000 + +mn[3] : +mn[3];
        if (j >= 1 && j <= 31 && m && a >= 2015 && a <= 2035) date = a + '-' + String(m).padStart(2, '0') + '-' + String(j).padStart(2, '0');
      }
    }

    /* TTC : la ligne de total fait foi (« TOTAL », « TTC », « À PAYER », carte…), pas les lignes de détail */
    const DETAIL = /%|\bH\.?T\b|T[VUY]A/;
    const surLigneTotal = (l, i) => {
      // « Total 14-65 » : tiret lu à la place du point ; montant parfois sur la ligne suivante (sauf ligne de détail TVA)
      let m = montants(l.replace(/(\d{1,4})\s*[-–·]\s*(\d{2})\b/g, '$1.$2'));
      const suiv = lignes[i + 1];
      if (!m.length && suiv && !TOTAL.test(suiv) && !DETAIL.test(suiv)) m = montants(suiv);
      return m.filter(v => v > 0.5 && v < 2000);
    };
    let candidats = [];
    lignes.forEach((l, i) => { if (/T\.?\s?T\.?\s?C/.test(l) && !/HT\b.*TVA/.test(l)) candidats.push(...surLigneTotal(l, i)); });
    if (!candidats.length) lignes.forEach((l, i) => { if (TOTAL.test(l) && !LIGNE_HT.test(l)) candidats.push(...surLigneTotal(l, i)); });
    let ttcCle = candidats.length ? Math.max(...candidats) : 0;

    /* Détail de TVA par taux : « 10.00% 1.27 12.68 13.95 », « TVA 10.00 12.93 1.29 14.22 », « @10.00% 13,55 HT 1,35 TVA »… */
    const tauxDe = s => { s = s.replace(',', '.'); return s.startsWith('5') ? 5.5 : s.startsWith('2.1') || s === '21' ? 2.1 : s.startsWith('10') ? 10 : s.startsWith('20') ? 20 : 0; };
    const parTaux = {};
    lignes.forEach((l, li) => {
      const mt = l.match(/(?:^|[^\d])(5[.,]?50?|10(?:[.,]0{1,2})?|20(?:[.,]0{1,2})?|2[.,]10?)\s*%/) ||
        l.match(/(?:T[VUY]A|IVA|\bJA)\D{0,6}(5[.,]50?|5[.,]5|10[.,]00?|20[.,]00?|10|20)\b/) ||
        l.match(/(5\.50|10\.00|20\.00)(?=[\s%])/);   // « 810.00% » : le @ lu comme un 8
      if (!mt) return;
      lignesTaux.add(li);
      const taux = tauxDe(mt[1]), k = taux / 100;
      if (!taux) return;
      // valeurs : montants à 2 décimales, et nombres de 3-4 chiffres dont le point a sauté (« 127 » pour 1.27)
      const reste = l.slice(mt.index + mt[0].length);
      const nb = (reste.match(/\d{1,4}\.\d{2}(?!\d)|\b\d{3,4}\b/g) || []).map(s => s.indexOf('.') < 0 ? Number(s) / 100 : Number(s)).filter(v => v > 0);
      const tol = h => Math.max(0.05, h * 0.006);
      let best = null;
      const essai = (ht, tva, bonus) => {
        ht = r2(ht); tva = r2(tva);
        if (!(ht > 0 && tva > 0 && tva < ht)) return;
        const err = Math.abs(ht * k - tva);
        if (err > tol(ht)) return;
        const score = err - bonus - (nb.some(v => Math.abs(v - (ht + tva)) < 0.011) ? 0.02 : 0);
        if (!best || score < best.score) best = { taux, ht, tva, score };
      };
      for (let i = 0; i + 2 < nb.length; i++) {
        const [a, b, c] = nb.slice(i, i + 3);
        if (Math.abs(a + b - c) <= 0.03) { essai(a, b, 0.03); essai(b, a, 0.03); }
        // TVA, HT, TTC (ou HT, TVA, TTC) dont la valeur du milieu est mal lue : on repart du TTC
        essai(c - a, a, 0.01); essai(a, c - a, 0.01); essai(c - b, b, 0.005); essai(b, c - b, 0.005);
      }
      for (let i = 0; i + 1 < nb.length; i++) {
        const [a, b] = nb.slice(i, i + 2);
        essai(a, b, 0); essai(b, a, 0);          // HT puis TVA, ou TVA puis HT
        essai(b - a, a, 0); essai(a, b - a, 0);  // TVA puis TTC, ou HT puis TTC
        essai(a - b, b, 0);                      // TTC puis TVA
      }
      if (!best && nb.length === 1 && /T[VUY]A/.test(l)) best = { taux, ht: r2(nb[0] / k), tva: nb[0], score: 1 };
      if (best && (!parTaux[taux] || best.score < parTaux[taux].score)) parTaux[taux] = best;
    });
    const det = Object.values(parTaux).sort((a, b) => a.taux - b.taux);
    const S = det.length ? r2(det.reduce((s, d) => s + d.ht + d.tva, 0)) : 0;

    // Le détail TVA confirme un des totaux lus ? Ou le total ne diffère du détail que d'un chiffre mal lu (« 44.90 » pour 14.90) ?
    const unChiffre = (a, b) => { const x = a.toFixed(2), y = b.toFixed(2); return x.length === y.length && [...x].filter((c, i) => c !== y[i]).length === 1; };
    let confirme = false;
    if (S && candidats.some(v => Math.abs(v - S) < 0.011)) { ttcCle = S; confirme = true; }
    else if (S && ttcCle && present(S) && unChiffre(S, ttcCle)) { ttcCle = S; confirme = true; }
    let ttc = ttcCle || (S && present(S) ? S : 0) || S;
    if (!ttc) tous.forEach(v => { if (v > ttc && v < 1000) ttc = v; });   // dernier recours : le plus grand montant

    /* Lignes étiquetées « TOTAL HT », « TOTAL TVA », « TOTAL TTC » : prioritaires sur le détail (plusieurs taux, plusieurs articles) */
    const etiquette = (re) => {
      for (let i = 0; i < lignes.length; i++) {
        const l = lignes[i];
        if (!re.test(l) || /%/.test(l)) continue;
        const m = surLigneTotal(l, i);
        if (m.length) return m[m.length - 1];
      }
      return 0;
    };
    const tTTC = etiquette(/TOTA\S*\s*[:.\-]?\s*T\.?\s?T\.?\s?C|NET\s*[AÀ]\s*PAYER|MONTANT\s*T\.?\s?T\.?\s?C|T\.?\s?T\.?\s?C\s*TOTAL/);
    const tHT = etiquette(/TOTA\S*\s*[:.\-]?\s*(?:H\.?\s?T|HORS|IT|1T|NT)\b|MONTANT\s*H\.?\s?T|\bH\.?T\.?\s*TOTAL/);
    const tTVA = etiquette(/TOTA\S*\s*[:.\-]?\s*T[VUY]A|MONTANT\s*(?:DE\s*LA\s*)?T[VUY]A|T[VUY]A\s*TOTAL/);
    const plausible = (h, v) => h > 0 && v >= 0 && v <= h * 0.201 + 0.01;
    let lab = null;
    if (tHT && tTVA && tTTC && Math.abs(tHT + tTVA - tTTC) <= 0.02 && plausible(tHT, tTVA)) lab = { ht: tHT, tva: tTVA, ttc: tTTC };
    else if (tTTC && tHT && plausible(tHT, r2(tTTC - tHT))) lab = { ht: tHT, tva: r2(tTTC - tHT), ttc: tTTC };
    else if (tTTC && tTVA && plausible(r2(tTTC - tTVA), tTVA)) lab = { ht: r2(tTTC - tTVA), tva: tTVA, ttc: tTTC };
    else if (tHT && tTVA && plausible(tHT, tTVA)) lab = { ht: tHT, tva: tTVA, ttc: r2(tHT + tTVA) };
    if (lab && !(lab.ttc > 0.5 && lab.ttc < 2000)) lab = null;

    let ht, tva, taux, estime = false, coherent = false;
    if (lab) {
      // Totaux étiquetés cohérents entre eux : ils font foi. Taux : ceux du détail s'ils sont lus, sinon déduits du rapport TVA / HT
      ttc = lab.ttc; ht = lab.ht; tva = lab.tva; coherent = true;
      const eff = ht ? tva / ht : 0;
      const proche = [5.5, 10, 20].find(x => Math.abs(eff * 100 - x) < 0.5);
      taux = det.length ? det.map(d => String(d.taux).replace('.', ',') + ' %').join(' / ') :
        !tva ? '0 %' : proche ? String(proche).replace('.', ',') + ' %' : eff < 0.1 ? '5,5 % / 10 %' : '10 % / 20 %';
    } else if (det.length) {
      ht = r2(det.reduce((s, d) => s + d.ht, 0));
      tva = r2(det.reduce((s, d) => s + d.tva, 0));
      taux = det.map(d => String(d.taux).replace('.', ',') + ' %').join(' / ');
      // cohérent = le total vient d'une ligne de total et le détail TVA le retrouve (ou, sans ligne de total, le total du détail est imprimé)
      coherent = confirme || (!ttcCle && lignes.some((l, i) => !lignesTaux.has(i) && montants(l).some(v => Math.abs(v - S) < 0.011)));
      if (!coherent) ht = r2(ttc - tva);   // le total du ticket fait foi ; un taux a pu échapper à la lecture
    } else {
      ht = r2(ttc / 1.1); tva = r2(ttc - ht); taux = '10 % (estimé)'; estime = true;
    }

    const fournisseur = nomEtablissement(brut, pos);

    if (!(ttc > 0.5 && ttc < 2000)) ttc = 0;
    if (ht < 0) { ht = r2(ttc / 1.1); tva = r2(ttc - ht); taux = '10 % (estimé)'; estime = true; coherent = false; }
    return { date, fournisseur, ht: ttc ? ht : 0, tva: ttc ? tva : 0, ttc, taux, estime, coherent, partiel: !!det.length && !coherent };
  }

  /* Page entière -> liste de tickets (un ou plusieurs) */
  function lirePage(tsv, texteSecours) {
    const lines = tsvToLines(tsv);
    let tickets = [];
    if (lines.length) {
      colonnes(lines, 0).forEach(col => blocs(col).forEach(b => {
        const t = ticketParse(b.map(l => l.text).join('\n'), b);
        if (t.ttc > 0) tickets.push(t);
      }));
    }
    // Plusieurs tickets seulement si chaque morceau ressemble à un ticket complet (date ou TVA confirmée) :
    // une photo mal lue ne doit pas se transformer en plusieurs faux tickets
    if (tickets.length > 1 && !tickets.every(t => t.date || t.coherent)) tickets = [];
    if (tickets.length <= 1) {
      // Un seul ticket (ou découpage inutile) : lecture du texte complet, plus fiable
      const t = ticketParse(texteSecours || lines.map(l => l.text).join('\n'), lines);
      tickets = [t];
    }
    return tickets;
  }

  /* ---------- Préparation des images (navigateur) : partagée par l'appli et le banc de lecture ---------- */
  function redimensionner(src, max) {
    const k = Math.min(1, max / Math.max(src.width, src.height));
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  /* Nettoyage avant lecture.
     'adaptatif' (par défaut) : noir et blanc selon la luminosité de chaque zone (moyenne locale) ;
     les ombres et les plis d'un ticket froissé ne noircissent plus des pans entiers de la photo.
     'contraste' : niveaux de gris contrastés (ancien réglage). */
  function pourLecture(src, mode) {
    // 2400 px sur le plus grand côté (photo agrandie au besoin) : des caractères assez hauts pour le lecteur
    const k0 = Math.min(1.6, (global.NDF_TAILLE || 2400) / Math.max(src.width, src.height));
    const c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = Math.round(src.width * k0); c.height = Math.round(src.height * k0);
    x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height);
    try {
      const W = c.width, H = c.height, d = x.getImageData(0, 0, W, H), p = d.data;
      const g = new Float32Array(W * H);
      for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2];
      if (mode === 'contraste') {
        for (let i = 0, j = 0; j < g.length; i += 4, j++) p[i] = p[i + 1] = p[i + 2] = Math.max(0, Math.min(255, (g[j] - 128) * 1.6 + 128));
      } else {
        // Somme cumulée (image intégrale) : moyenne de n'importe quel carré en 4 lectures
        const S = new Float64Array((W + 1) * (H + 1));
        for (let y = 1; y <= H; y++) {
          let ligne = 0;
          for (let xx = 1; xx <= W; xx++) { ligne += g[(y - 1) * W + xx - 1]; S[y * (W + 1) + xx] = S[(y - 1) * (W + 1) + xx] + ligne; }
        }
        const r = Math.max(8, Math.round(Math.min(W, H) / 40));
        for (let y = 0; y < H; y++) {
          const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
          for (let xx = 0; xx < W; xx++) {
            const x0 = Math.max(0, xx - r), x1 = Math.min(W, xx + r + 1);
            const somme = S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0];
            const moy = somme / ((x1 - x0) * (y1 - y0)), i = (y * W + xx) * 4;
            p[i] = p[i + 1] = p[i + 2] = g[y * W + xx] < moy * 0.86 - 4 ? 0 : 255;
          }
        }
      }
      x.putImageData(d, 0, 0);
    } catch (e) { /* lecture telle quelle */ }
    return c;
  }
  /* rotation d'un quart de tour (90 = sens horaire) ou demi-tour */
  function tourner(src, angle) {
    if (!angle) return src;
    const c = document.createElement('canvas'), q = angle % 180 !== 0;
    c.width = q ? src.height : src.width; c.height = q ? src.width : src.height;
    const x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2); x.rotate(angle * Math.PI / 180);
    x.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }
  /* Ordre des sens à essayer pour une photo : un ticket est plus haut que large ;
     une photo en largeur a donc probablement été prise de côté. */
  function sensAEssayer(w, h) { return w > h * 1.15 ? [90, 270] : [0]; }
  /* Note d'une lecture : un montant trouvé compte d'abord, puis la confiance moyenne du lecteur */
  function note(tickets, confiance) {
    const t = tickets.filter(x => x.ttc > 0);
    return (t.length ? 1000 : 0) + (t.length && t.every(x => x.coherent) ? 400 : 0) + (t.some(x => !x.estime) ? 100 : 0) +
      (t.some(x => x.date) ? 50 : 0) + (Number(confiance) || 0);
  }
  /* Lecture jugée sûre : total trouvé et confirmé par le détail de TVA (inutile d'essayer un autre réglage) */
  const sure = tickets => tickets.length > 0 && tickets.every(x => x.ttc > 0 && x.coherent && x.date);

  /* Meilleure lecture d'une image : réglage adaptatif puis contrasté, et pour une photo en largeur les deux sens.
     S'arrête dès qu'une lecture est sûre. reconnaitre(canvas, essai) -> résultat Tesseract { data: { text, tsv, confidence } }. */
  async function meilleureLecture(src, reconnaitre, photo) {
    const sens = photo ? sensAEssayer(src.width, src.height) : [0];
    let best = null, essai = 0;
    for (const mode of ['adaptatif', 'contraste']) {
      const base = pourLecture(src, mode);
      for (const a of sens) {
        const r = await reconnaitre(tourner(base, a), ++essai);
        const tickets = lirePage(r.data.tsv, r.data.text);
        const n = note(tickets, r.data.confidence);
        if (!best || n > best.note) best = { tickets, note: n, sens: a, mode, texte: r.data.text, confiance: Math.round(r.data.confidence) };
        if (sure(tickets)) return best;
      }
    }
    return best;
  }

  /* Restaurant déjà connu dont le nom apparaît dans le texte lu (« EAT SALAD BASSIN FLOT » -> « Eat salad ») : le plus long gagne */
  const cle = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  function restaurantConnu(texte, connus) {
    const t = ' ' + cle(texte) + ' ';
    return (connus || []).filter(n => cle(n).length >= 4 && t.indexOf(' ' + cle(n) + ' ') >= 0)
      .sort((a, b) => cle(b).length - cle(a).length)[0] || '';
  }

  /* ---------- Apprentissage : les noms corrigés à la main servent aux lectures suivantes ----------
     alias = [{ lu: 'Rare Ue', nom: 'SuandShi' }] (onglet « Apprentissage » du classeur). */
  function ecart(a, b) {   // distance d'édition (Levenshtein)
    const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
    let prec = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prec[j] + 1, cur[j - 1] + 1, prec[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prec = cur;
    }
    return prec[n];
  }
  function corrigerNom(nomLu, texte, connus, alias) {
    connus = connus || []; alias = (alias || []).filter(a => a && a.lu && a.nom);
    const k = cle(nomLu), t = ' ' + cle(texte) + ' ';
    // 1. ce nom a déjà été corrigé
    const exact = alias.find(a => cle(a.lu) === k && k);
    if (exact) return exact.nom;
    // 2. un nom déjà corrigé, ou un restaurant connu, apparaît dans le texte du ticket (le plus long gagne)
    const dansTexte = alias.map(a => ({ k: cle(a.lu), nom: a.nom })).concat(connus.map(n => ({ k: cle(n), nom: n })))
      .filter(c => c.k.length >= 4 && t.indexOf(' ' + c.k + ' ') >= 0).sort((a, b) => b.k.length - a.k.length)[0];
    if (dansTexte) return dansTexte.nom;
    // 3. lecture proche d'un nom connu ou déjà corrigé (une ou deux lettres mal lues)
    let best = null;
    if (k.length >= 4) alias.map(a => ({ k: cle(a.lu), nom: a.nom })).concat(connus.map(n => ({ k: cle(n), nom: n }))).forEach(c => {
      if (c.k.length < 4) return;
      let s = 1 - ecart(k, c.k) / Math.max(k.length, c.k.length);
      // « Suandshl Bordeaux » pour « SuandShi » : le début de la lecture ressemble au nom connu, suivi d'un mot entier
      if (c.k.length >= 5 && k.length > c.k.length && k[c.k.length] === ' ') s = Math.max(s, 1 - ecart(k.slice(0, c.k.length), c.k) / c.k.length);
      if (s >= 0.75 && (!best || s > best.s)) best = { s, nom: c.nom };
    });
    return best ? best.nom : nomLu;
  }

  /* ---------- Réponse de Gemini (scan sûr) -> même forme qu'une lecture locale ---------- */
  function depuisGemini(g) {
    const r2 = x => Math.round(x * 100) / 100, n = v => (v == null || isNaN(Number(v)) ? 0 : r2(Number(v)));
    let ttc = n(g.total_ttc), ht = n(g.total_ht), tva = n(g.total_tva), estime = false;
    const det = (g.tva_par_taux || []).filter(d => d && d.taux != null).map(d => ({ taux: Number(d.taux), ht: n(d.ht), tva: n(d.tva) }));
    const tauxLus = [...new Set(det.map(d => d.taux).filter(x => [0, 2.1, 5.5, 10, 20].indexOf(x) >= 0))].sort((a, b) => a - b);
    if (!ttc && ht) ttc = r2(ht + tva);
    if (ttc && !ht && !tva && det.length) { ht = r2(det.reduce((s, d) => s + d.ht, 0)); tva = r2(det.reduce((s, d) => s + d.tva, 0)); }
    if (ttc && ht && !tva && ttc >= ht) tva = r2(ttc - ht);
    if (ttc && tva && !ht) ht = r2(ttc - tva);
    if (ttc && !ht) {
      const k = tauxLus.length === 1 ? tauxLus[0] / 100 : 0.1; estime = tauxLus.length !== 1;
      ht = r2(ttc / (1 + k)); tva = r2(ttc - ht);
    }
    if (ttc && Math.abs(ht + tva - ttc) > 0.02) ht = r2(ttc - tva);   // le total TTC fait foi
    const eff = ht ? tva / ht : 0, proche = [5.5, 10, 20].find(x => Math.abs(eff * 100 - x) < 0.5);
    const taux = tauxLus.length ? tauxLus.map(x => String(x).replace('.', ',') + ' %').join(' / ') :
      estime ? '10 % (estimé)' : !tva ? '0 %' : proche ? String(proche).replace('.', ',') + ' %' : eff < 0.1 ? '5,5 % / 10 %' : '10 % / 20 %';
    let date = String(g.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || +date.slice(0, 4) < 2015 || +date.slice(0, 4) > 2035) date = '';
    if (!(ttc > 0 && ttc < 100000)) { ttc = ht = tva = 0; }
    return { date, fournisseur: String(g.etablissement || '').trim(), ht, tva, ttc, taux, estime, coherent: ttc > 0 && !estime,
      partiel: false, type: g.type || 'repas', page: Number(g.page) || 1 };
  }

  global.Lecture = { tsvToLines, ticketParse, lirePage, colonnes, blocs, redimensionner, pourLecture, tourner, sensAEssayer, note, sure,
    meilleureLecture, restaurantConnu, corrigerNom, depuisGemini, nomEtablissement };
  if (typeof module !== 'undefined') module.exports = global.Lecture;
})(typeof window !== 'undefined' ? window : globalThis);
