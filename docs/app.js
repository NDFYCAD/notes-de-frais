/* Notes de frais - Carteseyane Conseil : appli web (GitHub Pages).
   Lecture des tickets sur l'appareil (Tesseract.js), PDF page par page (pdf.js),
   puis envoi au script Google qui écrit dans le classeur. */
(function () {
  'use strict';
  const VERSION = '1.0.0';
  const TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const PDFJS_URL = window.NDF_TEST_PDFJS || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/legacy/build/pdf.min.mjs';
  const PDFJS_WORKER = window.NDF_TEST_PDFJS_WORKER || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/legacy/build/pdf.worker.min.mjs';
  const URL_API = (window.NDF_CONFIG || {}).url || '';

  const $ = id => document.getElementById(id);
  const montrer = (id, oui) => $(id).classList.toggle('cache', !oui);
  const eur = n => (Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const num = s => { const v = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return isNaN(v) ? 0 : Math.round(v * 100) / 100; };
  const fx = n => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace('.', ',');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const auj = () => { const n = new Date(); return new Date(n - n.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

  let CONF = null;                 // paramètres renvoyés par le script Google (catégories, comptes)
  let CODE = localStorage.getItem('ndf_code') || '';
  let LOT = [], SOURCES = [];      // tickets lus et fichiers d'origine (photo ou PDF)
  let JOUR_CIBLE = '';             // jour visé depuis l'onglet Manquants

  /* ---------- Bandeau d'erreur et écran d'attente ---------- */
  function erreur(msg) { const b = $('bandeau'); b.textContent = msg + ' (toucher pour fermer)'; montrer('bandeau', true); window.scrollTo(0, 0); }
  $('bandeau').onclick = () => montrer('bandeau', false);
  function attente(oui, txt, pct, detail) {
    $('attente').classList.toggle('on', !!oui);
    if (!oui) return;
    if (txt != null) $('attTxt').textContent = txt;
    $('attBarre').style.width = (pct == null ? 0 : Math.max(0, Math.min(100, pct))) + '%';
    $('attDetail').textContent = detail || '';
  }

  /* ---------- Script Google ---------- */
  async function api(action, data) {
    if (!URL_API) throw new Error('adresse du script Google absente (config.js)');
    const r = await fetch(URL_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action, code: CODE }, data || {})) });
    if (!r.ok) throw new Error('script Google indisponible (' + r.status + ')');
    const j = await r.json();
    if (!j.ok) {
      if (/code d.accès incorrect/i.test(j.error || '')) { localStorage.removeItem('ndf_code'); CODE = ''; afficherAcces(); }
      throw new Error(j.error || 'erreur du script Google');
    }
    return j;
  }

  /* ---------- Démarrage ---------- */
  $('version').textContent = 'v' + VERSION;
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => onglet(b.dataset.onglet));

  function afficherAcces() { ['ajout', 'manq', 'synth'].forEach(s => montrer(s, false)); montrer('acces', true); }
  $('codeOk').onclick = async () => {
    CODE = $('code').value.trim();
    if (!CODE) return;
    await demarrer(true);
  };
  async function demarrer(nouveauCode) {
    attente(true, 'Connexion au classeur…', 30);
    try {
      const r = await api('ping');
      CONF = r.config;
      if (nouveauCode) localStorage.setItem('ndf_code', CODE);
      $('mMois').value = $('sMois').value = CONF.moisCourant;
      montrer('acces', false); montrer('bandeau', false); onglet('ajout');
    } catch (e) {
      erreur('Connexion impossible : ' + e.message);
      if (!CODE) afficherAcces(); else if (!CONF) afficherAcces();
    } finally { attente(false); }
  }
  if (CODE) demarrer(false); else afficherAcces();

  function onglet(nom) {
    if (!CONF) return;
    ['ajout', 'manq', 'synth'].forEach(n => montrer(n, n === nom));
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.onglet === nom));
    if (nom === 'manq') chargerManquants();
    if (nom === 'synth') chargerSynthese();
  }

  /* ---------- Chargement des bibliothèques ---------- */
  function chargerScript(src) {
    return new Promise((ok, ko) => {
      const s = document.createElement('script'); s.src = src;
      s.onload = ok; s.onerror = () => ko(new Error('lecteur non chargé (vérifie la connexion)'));
      document.head.appendChild(s);
    });
  }
  let pdfjs = null;
  async function chargerPdfjs() {
    if (pdfjs) return pdfjs;
    pdfjs = await import(PDFJS_URL);
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    return pdfjs;
  }

  /* ---------- Lecteur de texte (Tesseract), créé une fois et réutilisé ---------- */
  let WORKER = null, onLog = () => {};
  const ETAPES = {
    'loading tesseract core': 'Chargement du lecteur de tickets',
    'initializing tesseract': 'Préparation du lecteur',
    'loading language traineddata': 'Téléchargement du français (première fois seulement)',
    'initializing api': 'Préparation de la lecture'
  };
  async function lecteur() {
    if (WORKER) return WORKER;
    if (!window.Tesseract) await chargerScript(TESS_URL);
    WORKER = await window.Tesseract.createWorker('fra', 1, { logger: m => onLog(m) });
    return WORKER;
  }
  /* Lecture d'une image avec garde-fou : sans progrès pendant 90 secondes, on abandonne cette page */
  function lireCanvas(w, canvas, avance) {
    let dernier = Date.now(), fini = false;
    onLog = m => { dernier = Date.now(); if (m && m.status === 'recognizing text') avance(m.progress || 0); };
    const garde = new Promise((ok, ko) => {
      const t = setInterval(() => {
        if (fini) return clearInterval(t);
        if (Date.now() - dernier > 90000) { clearInterval(t); ko(new Error('la lecture ne progresse plus')); }
      }, 2000);
    });
    return Promise.race([w.recognize(canvas, {}, { text: true, tsv: true }), garde]).finally(() => { fini = true; });
  }

  /* ---------- Préparation des images ---------- */
  function chargerImage(file) {
    return new Promise((ok, ko) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => { URL.revokeObjectURL(url); ok(im); };
      im.onerror = () => { URL.revokeObjectURL(url); ko(new Error('photo illisible (' + file.name + ')')); };
      im.src = url;
    });
  }
  function redimensionner(src, max) {
    const k = Math.min(1, max / Math.max(src.width, src.height));
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  /* niveaux de gris contrastés : lecture plus sûre des tickets thermiques */
  function pourLecture(src) {
    const c = redimensionner(src, 2000), x = c.getContext('2d');
    try {
      const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
      for (let i = 0; i < p.length; i += 4) {
        let g = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2];
        g = Math.max(0, Math.min(255, (g - 128) * 1.6 + 128));
        p[i] = p[i + 1] = p[i + 2] = g;
      }
      x.putImageData(d, 0, 0);
    } catch (e) { /* lecture telle quelle */ }
    return c;
  }
  function enBase64(file) {
    return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => ko(r.error); r.readAsDataURL(file); });
  }

  /* ---------- Scan : une photo, plusieurs photos ou des PDF ---------- */
  $('inPhoto').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) traiter(f); };
  $('inFichiers').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) traiter(f); };

  async function traiter(files) {
    montrer('msgOk', false); montrer('bandeau', false);
    attente(true, 'Préparation…', 0);
    SOURCES = []; const unites = [];   // une unité = une image à lire (photo ou page de PDF)
    try {
      for (const f of files) {
        const estPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        if (estPdf) {
          attente(true, 'Ouverture du PDF…', 0, f.name);
          const lib = await chargerPdfjs();
          const doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
          const src = SOURCES.push({ nom: f.name, type: 'pdf', fichier: f.size <= 20 * 1024 * 1024 ? { base64: await enBase64(f), mimeType: 'application/pdf', nom: f.name } : null }) - 1;
          for (let p = 1; p <= doc.numPages; p++) unites.push({ src, page: p, doc, pages: doc.numPages });
        } else {
          const im = await chargerImage(f);
          const archive = redimensionner(im, 1600).toDataURL('image/jpeg', 0.7).split(',')[1];
          const src = SOURCES.push({ nom: f.name, type: 'photo', fichier: { base64: archive, mimeType: 'image/jpeg', nom: f.name } }) - 1;
          unites.push({ src, page: 1, image: im });
        }
      }

      attente(true, 'Chargement du lecteur de tickets…', 0);
      onLog = m => { if (m && ETAPES[m.status]) attente(true, ETAPES[m.status] + '…', Math.round((m.progress || 0) * 100)); };
      const w = await lecteur();

      const tickets = [];
      for (let i = 0; i < unites.length; i++) {
        const u = unites[i], s = SOURCES[u.src];
        const libelle = unites.length > 1 ? ('Document ' + (i + 1) + ' sur ' + unites.length) : 'Lecture du ticket';
        const detail = s.type === 'pdf' ? s.nom + ' · page ' + u.page + '/' + u.pages : s.nom;
        const avance = p => attente(true, libelle + '… ' + Math.round(p * 100) + ' %', ((i + p) / unites.length) * 100, detail);
        avance(0);
        let canvas;
        if (u.doc) {
          const page = await u.doc.getPage(u.page);
          const vp0 = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: Math.min(3, 2000 / Math.max(vp0.width, vp0.height)) });
          const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
          const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
          canvas = pourLecture(c);
        } else {
          canvas = pourLecture(u.image);
        }
        try {
          const res = await lireCanvas(w, canvas, avance);
          const lus = window.Lecture.lirePage(res.data.tsv, res.data.text);
          lus.forEach(t => tickets.push(Object.assign(t, { src: u.src, page: u.page, multiple: lus.length > 1 })));
        } catch (e) {
          tickets.push({ date: '', fournisseur: '', ht: 0, tva: 0, ttc: 0, taux: '10 %', src: u.src, page: u.page, echec: e.message });
        }
      }

      tickets.forEach(t => {
        if (!t.date && JOUR_CIBLE && unites.length === 1) t.date = JOUR_CIBLE;
        t.alerte = t.echec ? 'Lecture impossible (' + t.echec + ') : saisis les montants, le justificatif sera gardé.' :
          !t.ttc ? 'Montant non trouvé : saisis-le, ou reprends la photo bien à plat.' :
          !t.date ? 'Date non trouvée : saisis-la.' :
          t.estime ? 'TVA absente du ticket : calculée à 10 %, à vérifier.' : '';
        t.categorie = CONF.categories[0].nom; t.commentaire = ''; t.justificatif = true;
      });
      JOUR_CIBLE = '';

      attente(true, 'Vérification des doublons…', 100);
      let marques = tickets;
      try { marques = (await api('doublons', { tickets: tickets.map(t => ({ date: t.date, ttc: t.ttc })) })).tickets.map((d, i) => Object.assign(tickets[i], { doublon: d.doublon })); }
      catch (e) { /* sans réseau : pas de contrôle des doublons */ }
      // Doublons dans le même envoi (même ticket scanné deux fois)
      const vus = {};
      marques.forEach(t => { const k = t.date + '|' + t.ttc; if (t.date && t.ttc) { if (vus[k]) t.doublon = true; vus[k] = true; } });
      afficherLot(marques);
    } catch (e) {
      erreur('Lecture impossible : ' + e.message);
    } finally { attente(false); }
  }

  /* ---------- Saisie sans justificatif ---------- */
  $('manuel').onclick = () => saisieManuelle('');
  function saisieManuelle(jour) {
    SOURCES = [];
    afficherLot([{ date: jour || auj(), fournisseur: '', ht: 0, tva: 0, ttc: 0, taux: '10 %', src: -1, page: 1,
      categorie: CONF.categories[0].nom, commentaire: '', justificatif: false, alerte: '' }]);
  }

  /* ---------- Écran de validation ---------- */
  function afficherLot(tickets) {
    LOT = tickets.map(t => Object.assign(t, { inclus: !t.doublon }));
    montrer('choix', false); montrer('lot', true); montrer('lotErr', false);
    const cats = CONF.categories.map(c => '<option>' + esc(c.nom) + '</option>').join('');
    $('lotTitre').textContent = LOT.length === 1 ? '1 ticket' : LOT.length + ' tickets';
    $('lotListe').innerHTML = LOT.map((t, i) => {
      const s = SOURCES[t.src];
      const origine = !s ? 'Sans justificatif' : s.type === 'pdf' ? 'PDF page ' + t.page : (SOURCES.length > 1 ? 'Photo ' + (t.src + 1) : 'Photo');
      return '<div class="tk' + (t.inclus ? '' : ' off') + '" data-i="' + i + '">' +
        '<div class="tk-tete"><label><input type="checkbox" data-k="inclus"' + (t.inclus ? ' checked' : '') + '> Ticket ' + (i + 1) + '</label>' +
        '<span>' + esc(origine) + ' · ' + esc(t.taux || '') + '</span></div>' +
        (t.doublon ? '<div class="doublon">Déjà enregistré ? Un ticket du même jour et du même montant existe. Décoché par défaut.</div>' : '') +
        (t.alerte ? '<div class="alerte">' + esc(t.alerte) + '</div>' : '') +
        '<div class="ligne2"><div><label class="champ">Date</label><input type="date" data-k="date" value="' + esc(t.date) + '"></div>' +
        '<div><label class="champ">Catégorie</label><select data-k="categorie">' + cats + '</select></div></div>' +
        '<label class="champ">Nom du restaurant</label><input data-k="fournisseur" placeholder="À compléter si non lu" value="' + esc(t.fournisseur) + '">' +
        '<div class="ligne3">' +
        '<div><label class="champ">HT <span class="compte">' + esc(CONF.compteCharge) + '</span></label><input inputmode="decimal" data-k="ht" value="' + fx(t.ht) + '"></div>' +
        '<div><label class="champ">TVA <span class="compte">' + esc(CONF.compteTva) + '</span></label><input inputmode="decimal" data-k="tva" value="' + fx(t.tva) + '"></div>' +
        '<div><label class="champ">TTC <span class="compte">' + esc(CONF.compteTiers) + '</span></label><input inputmode="decimal" data-k="ttc" value="' + fx(t.ttc) + '"></div>' +
        '</div><label class="champ">Commentaire (invités, objet…)</label><input data-k="commentaire" value="' + esc(t.commentaire) + '"></div>';
    }).join('');
    $('lotListe').querySelectorAll('select[data-k="categorie"]').forEach((sel, i) => sel.value = LOT[i].categorie);
    totalLot();
    window.scrollTo(0, 0);
  }
  $('lotListe').addEventListener('change', e => {
    const el = e.target, carte = el.closest('.tk'); if (!carte || !el.dataset.k) return;
    const t = LOT[+carte.dataset.i], k = el.dataset.k;
    if (k === 'inclus') { t.inclus = el.checked; carte.classList.toggle('off', !el.checked); }
    else if (k === 'ht' || k === 'tva' || k === 'ttc') {
      t[k] = num(el.value); el.value = fx(t[k]);
      // TTC modifié : HT et TVA recalculés si le ticket n'a qu'un seul taux
      const m = String(t.taux || '').match(/^(\d+(?:,\d+)?) %/);
      if (k === 'ttc' && m && !/\//.test(t.taux)) {
        const r = Number(m[1].replace(',', '.')) / 100;
        t.ht = Math.round(t.ttc / (1 + r) * 100) / 100; t.tva = Math.round((t.ttc - t.ht) * 100) / 100;
        carte.querySelector('[data-k="ht"]').value = fx(t.ht); carte.querySelector('[data-k="tva"]').value = fx(t.tva);
      }
    } else t[k] = el.value;
    totalLot();
  });
  function totalLot() {
    const sel = LOT.filter(t => t.inclus);
    $('lotTotal').textContent = sel.length + ' sélectionné(s) · HT ' + eur(sel.reduce((s, t) => s + t.ht, 0)) +
      ' · TVA ' + eur(sel.reduce((s, t) => s + t.tva, 0)) + ' · TTC ' + eur(sel.reduce((s, t) => s + t.ttc, 0));
    $('lotSave').textContent = sel.length > 1 ? 'Enregistrer les ' + sel.length + ' tickets' : 'Enregistrer';
  }
  $('lotAnnuler').onclick = () => { LOT = []; SOURCES = []; montrer('lot', false); montrer('choix', true); };

  $('lotSave').onclick = async () => {
    const sel = LOT.filter(t => t.inclus);
    let err = sel.length ? '' : 'Aucun ticket sélectionné.';
    sel.forEach(t => {
      const n = LOT.indexOf(t) + 1;
      if (!err && !t.date) err = 'Ticket ' + n + ' : indique la date.';
      if (!err && !t.ttc) err = 'Ticket ' + n + ' : indique le montant TTC.';
      if (!err && Math.abs(t.ht + t.tva - t.ttc) > 0.02) err = 'Ticket ' + n + ' : HT + TVA doit être égal au TTC.';
    });
    $('lotErr').textContent = err; montrer('lotErr', !!err);
    if (err) { $('lotErr').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    // Un envoi par fichier d'origine : le justificatif n'est enregistré qu'une fois dans Drive
    const groupes = new Map();
    sel.forEach(t => { if (!groupes.has(t.src)) groupes.set(t.src, []); groupes.get(t.src).push(t); });
    let n = 0, envoyes = 0, ttc = 0;
    try {
      for (const [src, liste] of groupes) {
        n++; attente(true, 'Enregistrement dans le classeur…', (n - 1) / groupes.size * 100, 'Envoi ' + n + ' sur ' + groupes.size);
        const s = SOURCES[src];
        const r = await api('enregistrer', {
          tickets: liste.map(t => ({ date: t.date, fournisseur: (t.fournisseur || '').trim(), categorie: t.categorie, ht: t.ht, tva: t.tva, ttc: t.ttc,
            taux: t.taux, commentaire: (t.commentaire || '').trim(), justificatif: t.justificatif !== false, page: t.page })),
          fichier: s ? s.fichier : null
        });
        envoyes += r.nb; ttc += liste.reduce((a, t) => a + t.ttc, 0);
        liste.forEach(t => t.inclus = false);   // déjà envoyés : pas de double envoi si un envoi suivant échoue
      }
      LOT = []; SOURCES = []; montrer('lot', false); montrer('choix', true);
      $('msgOk').textContent = envoyes + ' ticket(s) enregistré(s) dans le classeur, ' + eur(ttc) + ' TTC.'; montrer('msgOk', true);
    } catch (e) {
      erreur('Enregistrement interrompu : ' + e.message + (envoyes ? ' (' + envoyes + ' ticket(s) déjà enregistré(s), décochés)' : ''));
      afficherLot(LOT);
    } finally { attente(false); }
  };

  /* ---------- Manquants ---------- */
  $('mMois').onchange = () => chargerManquants();
  async function chargerManquants() {
    const ym = $('mMois').value; if (!ym) return;
    attente(true, 'Chargement…', 50);
    try {
      const r = await api('manquants', { mois: ym });
      $('mNb').textContent = r.manquants;
      $('mListe').innerHTML = r.semaines.map(s => '<div class="carte sem"><h3>Semaine ' + s.semaine + '</h3>' + s.jours.map(j =>
        '<div class="jour"><span>' + esc(j.libelle) + (j.motif ? ' · ' + esc(j.motif) : '') + (j.nb ? ' · ' + eur(j.ttc) : '') + '</span><span>' +
        '<span class="pastille ' + esc(j.statut.replace(/\s/g, '')) + '">' + esc(j.statut) + '</span>' +
        (j.statut === 'Manquant' ? '<label class="mini">📷<input type="file" accept="image/*" capture="environment" hidden data-jour="' + j.jour + '"></label>' +
          '<button class="mini" data-manuel="' + j.jour + '">✍️</button>' : '') +
        '</span></div>').join('') + '</div>').join('');
    } catch (e) { erreur('Chargement impossible : ' + e.message); }
    finally { attente(false); }
  }
  $('mListe').addEventListener('change', e => {
    const jour = e.target.dataset.jour; if (!jour) return;
    const f = [...e.target.files]; if (!f.length) return;
    JOUR_CIBLE = jour; onglet('ajout'); traiter(f);
  });
  $('mListe').addEventListener('click', e => {
    const jour = e.target.dataset.manuel; if (!jour) return;
    onglet('ajout'); saisieManuelle(jour);
  });

  /* ---------- Synthèse ---------- */
  $('sMois').onchange = () => chargerSynthese();
  async function chargerSynthese() {
    const ym = $('sMois').value; if (!ym) return;
    attente(true, 'Chargement…', 50);
    try {
      const r = await api('synthese', { mois: ym });
      $('sChiffres').innerHTML = '<div>Tickets<b>' + r.nb + '</b></div><div>Sans justificatif<b>' + r.sansJustif + '</b></div>' +
        '<div>HT<b>' + eur(r.ht) + '</b></div><div>TVA<b>' + eur(r.tva) + '</b></div>' +
        '<div style="grid-column:1/3">TTC à rembourser<b>' + eur(r.ttc) + '</b></div>';
      $('sEcr').innerHTML = r.ecriture.length
        ? '<tr><th>Compte</th><th class="n">Débit</th><th class="n">Crédit</th></tr>' +
          r.ecriture.map(e => '<tr><td>' + esc(e.compte) + '</td><td class="n">' + (e.debit ? eur(e.debit) : '') + '</td><td class="n">' + (e.credit ? eur(e.credit) : '') + '</td></tr>').join('') +
          '<tr><td colspan="3" class="petit">' + esc(r.ecriture[0].libelle) + '</td></tr>'
        : '<tr><td>Aucun ticket ce mois-ci.</td></tr>';
      $('sTk').innerHTML = r.tickets.map(t => '<tr><td>' + t.date.slice(8) + '/' + t.date.slice(5, 7) + '</td><td>' + esc(t.fournisseur) +
        (t.justificatif ? '' : ' <span style="color:#c0392b">(sans justif.)</span>') +
        (t.photo ? ' · <a href="' + esc(t.photo) + '" target="_blank" rel="noopener">voir</a>' : '') + '</td><td class="n">' + eur(t.ttc) + '</td></tr>').join('');
    } catch (e) { erreur('Chargement impossible : ' + e.message); }
    finally { attente(false); }
  }
})();
