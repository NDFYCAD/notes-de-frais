/* Notes de frais - Cartesyane Conseil : appli web (GitHub Pages).
   Lecture des tickets sur l'appareil (Tesseract.js), PDF page par page (pdf.js),
   puis envoi au script Google qui écrit dans le classeur. */
(function () {
  'use strict';
  const VERSION = '1.3.2';
  const TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const PDFJS_URL = window.NDF_TEST_PDFJS || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/legacy/build/pdf.min.mjs';
  const PDFJS_WORKER = window.NDF_TEST_PDFJS_WORKER || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/legacy/build/pdf.worker.min.mjs';
  const URL_API = (window.NDF_CONFIG || {}).url || '';
  const SERVEUR_MIN = '2.3.0';   // version du script Google (serveur/Code.gs) attendue par cette appli

  const $ = id => document.getElementById(id);
  const montrer = (id, oui) => $(id).classList.toggle('cache', !oui);
  const eur = n => (Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const num = s => { const v = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return isNaN(v) ? 0 : Math.round(v * 100) / 100; };
  const fx = n => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace('.', ',');
  const fxv = n => Number(n) ? fx(n) : '';   // case de montant : vide plutôt que 0,00, plus simple à remplir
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

  const ECRANS = { accueil: 'Notes de frais', lot: 'Tickets à valider', ik: 'Déplacements', manq: 'Jours manquants', synth: 'Synthèse' };
  function afficherAcces() { Object.keys(ECRANS).forEach(s => montrer(s, false)); montrer('retour', false); montrer('acces', true); }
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
      $('mMois').value = $('sMois').value = $('ikMois').value = CONF.moisCourant;
      $('ikDate').value = $('frDate').value = auj();
      CONF.alias = CONF.alias || [];
      document.querySelector('.scan small').textContent = CONF.gemini ? 'lecture par l’IA de Google, plus fiable' : 'clé Gemini à définir dans le Google Sheet';
      const an = Number(CONF.moisCourant.slice(0, 4));
      $('sAnnee').innerHTML = [an, an - 1, an - 2, an - 3].map(a => '<option>' + a + '</option>').join('');
      $('dlResto').innerHTML = (CONF.restaurants || []).map(n => '<option value="' + esc(n) + '">').join('');
      ['lienClasseur', 'sClasseur'].forEach(id => { if (CONF.urlClasseur) $(id).href = CONF.urlClasseur; else montrer(id, false); });
      montrer('acces', false); montrer('bandeau', false); aller('accueil', true);
      // Script Google trop ancien : la synthèse, les indemnités km et l'export ne marcheraient pas
      const v = String(r.version || '0').split('.').map(Number), min = SERVEUR_MIN.split('.').map(Number);
      if (v[0] * 10000 + (v[1] || 0) * 100 + (v[2] || 0) < min[0] * 10000 + min[1] * 100 + min[2])
        erreur('Le script Google est en version ' + (r.version || '?') + ', il faut la ' + SERVEUR_MIN + ' : dans Apps Script, remplace tout Code.gs ' +
          'par la nouvelle version, enregistre, puis Déployer > Gérer les déploiements > crayon > Nouvelle version > Déployer.');
    } catch (e) {
      erreur('Connexion impossible : ' + e.message);
      if (!CODE) afficherAcces(); else if (!CONF) afficherAcces();
    } finally { attente(false); }
  }
  if (CODE) demarrer(false); else afficherAcces();

  /* ---------- Navigation : accueil et écrans (le bouton retour du téléphone ramène à l'accueil) ---------- */
  let ECRAN = '';
  function aller(nom, sansHistorique) {
    if (!CONF) return;
    Object.keys(ECRANS).forEach(n => montrer(n, n === nom));
    montrer('retour', nom !== 'accueil');
    $('titre').textContent = ECRANS[nom];
    if (nom !== 'accueil') montrer('msgOk', false);
    if (!sansHistorique && nom !== 'accueil' && ECRAN === 'accueil') history.pushState({ ecran: nom }, '');
    ECRAN = nom;
    window.scrollTo(0, 0);
    if (nom === 'manq') chargerManquants();
    if (nom === 'synth') chargerSynthese();
    if (nom === 'ik') { typeDep(TYPE_DEP); chargerIk(); }
  }
  function versAccueil() {
    if (ECRAN === 'lot' && LOT.some(t => t.inclus) && !confirm('Abandonner les tickets lus sans les enregistrer ?')) return false;
    if (ECRAN === 'lot') { LOT = []; SOURCES = []; }
    aller('accueil', true);
    return true;
  }
  function retourAccueil() { if (history.state && history.state.ecran) history.back(); else versAccueil(); }
  $('retour').onclick = retourAccueil;
  window.addEventListener('popstate', () => {
    if (ECRAN && ECRAN !== 'accueil' && !versAccueil()) history.pushState({ ecran: ECRAN }, '');
  });
  document.querySelectorAll('[data-aller]').forEach(b => b.onclick = () => aller(b.dataset.aller));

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
  function enBase64(file) {
    return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => ko(r.error); r.readAsDataURL(file); });
  }

  /* ---------- Scan : une photo, plusieurs photos ou des PDF ---------- */
  // Scan Gemini (via le script Google) ; scan rapide = Tesseract sur l'appareil
  const fichiersDe = e => { const f = [...e.target.files]; e.target.value = ''; return f; };
  $('inSur').onchange = e => { const f = fichiersDe(e); if (f.length) traiter(f, 'sur'); };
  $('inPhoto').onchange = e => { const f = fichiersDe(e); if (f.length) traiter(f, 'rapide'); };
  $('inFichiers').onchange = e => { const f = fichiersDe(e); if (f.length) traiter(f, CONF && CONF.gemini ? 'sur' : 'rapide'); };

  async function traiter(files, mode) {
    montrer('msgOk', false); montrer('bandeau', false);
    if (mode === 'sur' && !CONF.gemini) {
      erreur('Scan Gemini pas encore prêt : dans le Google Sheet, menu Notes de frais > Définir la clé Gemini, puis Tester Gemini. En attendant, utilise le scan rapide.');
      return;
    }
    attente(true, 'Préparation…', 0);
    SOURCES = []; const unites = [];   // une unité = une image à lire (photo ou page de PDF)
    try {
      for (const f of files) {
        const estPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        if (estPdf) {
          attente(true, 'Ouverture du PDF…', 0, f.name);
          const fichier = f.size <= 20 * 1024 * 1024 ? { base64: await enBase64(f), mimeType: 'application/pdf', nom: f.name } : null;
          const src = SOURCES.push({ nom: f.name, type: 'pdf', fichier }) - 1;
          if (mode === 'sur') { if (!fichier) throw new Error(f.name + ' : PDF trop lourd (20 Mo au plus)'); unites.push({ src, page: 1 }); continue; }
          const lib = await chargerPdfjs();
          const doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
          for (let p = 1; p <= doc.numPages; p++) unites.push({ src, page: p, doc, pages: doc.numPages });
        } else {
          const im = await chargerImage(f);
          const archive = redimensionner(im, 1600).toDataURL('image/jpeg', 0.75).split(',')[1];
          const src = SOURCES.push({ nom: f.name, type: 'photo', fichier: { base64: archive, mimeType: 'image/jpeg', nom: f.name } }) - 1;
          unites.push({ src, page: 1, image: im });
        }
      }
      const tickets = mode === 'sur' ? await lireAvecGemini(unites) : await lireSurAppareil(unites);
      await finirLecture(tickets, unites.length);
    } catch (e) {
      erreur('Lecture impossible : ' + e.message);
    } finally { attente(false); }
  }

  /* Scan Gemini : chaque photo ou PDF est envoyé au script Google, qui le fait lire par Gemini (3 envois à la fois) */
  async function lireAvecGemini(unites) {
    const res = new Array(unites.length); let fini = 0, suivant = 0;
    const libelle = () => unites.length > 1 ? 'Lecture par Gemini… ' + fini + ' sur ' + unites.length : 'Lecture par Gemini…';
    attente(true, libelle(), 5);
    const pousse = setInterval(() => { if (unites.length === 1) $('attBarre').style.width = Math.min(90, parseFloat($('attBarre').style.width) + 6) + '%'; }, 500);
    const ouvrier = async () => {
      while (suivant < unites.length) {
        const i = suivant++, u = unites[i], s = SOURCES[u.src];
        try {
          const r = await api('lire', { fichier: { base64: s.fichier.base64, mimeType: s.fichier.mimeType } });
          const lus = (r.tickets || []).map(g => window.Lecture.depuisGemini(g));
          res[i] = (lus.length ? lus : [{ date: '', fournisseur: '', ht: 0, tva: 0, ttc: 0, taux: '10 %', echec: 'aucun ticket trouvé sur l’image' }])
            .map(t => Object.assign(t, { src: u.src, page: t.page || 1, multiple: lus.length > 1, texte: '' }));
        } catch (e) {
          res[i] = [{ date: '', fournisseur: '', ht: 0, tva: 0, ttc: 0, taux: '10 %', src: u.src, page: 1, echec: e.message }];
        }
        fini++; attente(true, libelle(), fini / unites.length * 100);
      }
    };
    try { await Promise.all([ouvrier(), ouvrier(), ouvrier()]); } finally { clearInterval(pousse); }
    return [].concat(...res);
  }

  /* Scan rapide : Tesseract sur l'appareil */
  async function lireSurAppareil(unites) {
    {
      attente(true, 'Chargement du lecteur de tickets…', 0);
      onLog = m => { if (m && ETAPES[m.status]) attente(true, ETAPES[m.status] + '…', Math.round((m.progress || 0) * 100)); };
      const w = await lecteur();

      const tickets = [];
      for (let i = 0; i < unites.length; i++) {
        const u = unites[i], s = SOURCES[u.src];
        const libelle = unites.length > 1 ? ('Document ' + (i + 1) + ' sur ' + unites.length) : 'Lecture du ticket';
        const detail = s.type === 'pdf' ? s.nom + ' · page ' + u.page + '/' + u.pages : s.nom;
        let essai = 1;
        const avance = p => attente(true, libelle + (essai > 1 ? ' (vérification ' + essai + ')' : '') + '… ' + Math.round(p * 100) + ' %',
          ((i + p) / unites.length) * 100, detail);
        avance(0);
        let src;
        if (u.doc) {
          const page = await u.doc.getPage(u.page);
          const vp0 = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: Math.min(4, 2400 / Math.max(vp0.width, vp0.height)) });
          const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
          const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
          src = c;
        } else {
          src = u.image;
        }
        try {
          // Plusieurs essais si besoin (autre réglage d'image, photo prise de côté) ; arrêt dès que le total est confirmé par la TVA
          const best = await window.Lecture.meilleureLecture(src, (cv, n) => { essai = n; return lireCanvas(w, cv, avance); }, !u.doc);
          const lus = best.tickets;
          lus.forEach(t => tickets.push(Object.assign(t, { src: u.src, page: u.page, multiple: lus.length > 1, texte: lus.length === 1 ? best.texte : '' })));
        } catch (e) {
          tickets.push({ date: '', fournisseur: '', ht: 0, tva: 0, ttc: 0, taux: '10 %', src: u.src, page: u.page, echec: e.message });
        }
      }
      return tickets;
    }
  }

  /* Après lecture : noms corrigés grâce à l'apprentissage, catégorie, alertes, doublons, puis écran de validation */
  const categorieDuType = type => (CONF.categories.find(c => c.type === type) || CONF.categories.find(c => c.type === 'repas') || CONF.categories[0]).nom;
  async function finirLecture(tickets, nbUnites) {
    tickets.forEach(t => {
      if (!t.date && JOUR_CIBLE && nbUnites === 1) t.date = JOUR_CIBLE;
      t.nomLu = t.fournisseur || '';
      t.fournisseur = window.Lecture.corrigerNom(t.nomLu, t.texte || t.nomLu, CONF.restaurants, CONF.alias);
      t.alerte = t.echec ? 'Lecture impossible (' + t.echec + ') : saisis les montants, le justificatif sera gardé.' :
        !t.ttc ? 'Montant non trouvé : saisis-le, ou reprends la photo bien à plat.' :
        !t.date ? 'Date non trouvée : saisis-la.' :
        t.estime ? 'TVA non lue sur le ticket : calculée à 10 %, à vérifier.' :
        t.partiel ? 'Le détail de TVA lu ne retombe pas sur le total : vérifie HT et TVA.' : '';
      t.categorie = categorieDuType(t.type || 'repas'); t.commentaire = ''; t.justificatif = true;
      delete t.texte;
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
  }

  /* ---------- Saisie sans justificatif ---------- */
  $('manuel').onclick = () => saisieManuelle('');
  function saisieManuelle(jour) {
    SOURCES = [];
    afficherLot([{ date: jour || auj(), fournisseur: '', ht: 0, tva: 0, ttc: 0, taux: '10 %', src: -1, page: 1,
      categorie: CONF.categories[0].nom, commentaire: '', justificatif: false, alerte: '' }]);
  }

  /* ---------- Écran de validation ---------- */
  const compteDe = nom => (CONF.categories.find(c => c.nom === nom) || {}).compte || CONF.compteCharge;
  const apprisIci = (lu, nom) => {
    CONF.alias = (CONF.alias || []).filter(a => a.lu.toLowerCase() !== lu.toLowerCase());
    CONF.alias.push({ lu, nom });
  };
  function afficherLot(tickets) {
    LOT = tickets.map(t => Object.assign(t, { inclus: !t.doublon }));
    if (ECRAN !== 'lot') aller('lot');
    montrer('lotErr', false);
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
        '<label class="champ">Nom du restaurant</label><input data-k="fournisseur" list="dlResto" autocomplete="off" placeholder="À compléter si non lu" value="' + esc(t.fournisseur) + '">' +
        '<div class="ligne3">' +
        '<div><label class="champ">HT <span class="compte cc">' + esc(compteDe(t.categorie)) + '</span></label><input inputmode="decimal" placeholder="0,00" data-k="ht" value="' + fxv(t.ht) + '"></div>' +
        '<div><label class="champ">TVA <span class="compte">' + esc(CONF.compteTva) + '</span></label><input inputmode="decimal" placeholder="0,00" data-k="tva" value="' + fxv(t.tva) + '"></div>' +
        '<div><label class="champ">TTC <span class="compte">' + esc(CONF.compteTiers) + '</span></label><input inputmode="decimal" placeholder="0,00" data-k="ttc" value="' + fxv(t.ttc) + '"></div>' +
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
      t[k] = num(el.value); el.value = fxv(t[k]);
      // TTC modifié : HT et TVA recalculés si le ticket n'a qu'un seul taux
      const m = String(t.taux || '').match(/^(\d+(?:,\d+)?) %/);
      if (k === 'ttc' && m && !/\//.test(t.taux)) {
        const r = Number(m[1].replace(',', '.')) / 100;
        t.ht = Math.round(t.ttc / (1 + r) * 100) / 100; t.tva = Math.round((t.ttc - t.ht) * 100) / 100;
        carte.querySelector('[data-k="ht"]').value = fxv(t.ht); carte.querySelector('[data-k="tva"]').value = fxv(t.tva);
      }
    } else {
      t[k] = el.value;
      if (k === 'categorie') carte.querySelector('.cc').textContent = compteDe(t.categorie);
    }
    totalLot();
  });
  // En entrant dans une case de montant, son contenu est sélectionné : on tape directement le bon chiffre
  $('lotListe').addEventListener('focusin', e => { if (e.target.inputMode === 'decimal') setTimeout(() => e.target.select(), 0); });
  function totalLot() {
    const sel = LOT.filter(t => t.inclus);
    $('lotTotal').textContent = sel.length + ' sélectionné(s) · HT ' + eur(sel.reduce((s, t) => s + t.ht, 0)) +
      ' · TVA ' + eur(sel.reduce((s, t) => s + t.tva, 0)) + ' · TTC ' + eur(sel.reduce((s, t) => s + t.ttc, 0));
    $('lotSave').textContent = sel.length > 1 ? 'Enregistrer les ' + sel.length + ' tickets' : 'Enregistrer';
  }
  $('lotAnnuler').onclick = retourAccueil;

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
          tickets: liste.map(t => ({ date: t.date, fournisseur: (t.fournisseur || '').trim(), nomLu: t.nomLu || '', categorie: t.categorie, ht: t.ht, tva: t.tva, ttc: t.ttc,
            taux: t.taux, commentaire: (t.commentaire || '').trim(), justificatif: t.justificatif !== false, page: t.page })),
          fichier: s ? s.fichier : null
        });
        envoyes += r.nb; ttc += liste.reduce((a, t) => a + t.ttc, 0);
        liste.forEach(t => t.inclus = false);   // déjà envoyés : pas de double envoi si un envoi suivant échoue
      }
      // Nouveaux noms de restaurants : proposés dès la prochaine saisie
      sel.forEach(t => {
        const n = (t.fournisseur || '').trim();
        if (n && CONF.restaurants && CONF.restaurants.indexOf(n) < 0) CONF.restaurants.push(n);
        if (n && t.nomLu && t.nomLu !== n) apprisIci(t.nomLu, n);   // le script l'a retenu aussi
      });
      $('dlResto').innerHTML = (CONF.restaurants || []).map(n => '<option value="' + esc(n) + '">').join('');
      LOT = []; SOURCES = [];
      $('msgOk').textContent = envoyes + ' ticket(s) enregistré(s) dans le classeur, ' + eur(ttc) + ' TTC.'; montrer('msgOk', true);
      retourAccueil();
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
    JOUR_CIBLE = jour; traiter(f);
  });
  $('mListe').addEventListener('click', e => {
    const jour = e.target.dataset.manuel; if (!jour) return;
    saisieManuelle(jour);
  });

  /* ---------- Synthèse : un mois ou une année ---------- */
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const nomPeriode = p => p.length === 7 ? MOIS[+p.slice(5, 7) - 1] + ' ' + p.slice(0, 4) : 'l’année ' + p;
  const jjmm = d => d.slice(8) + '/' + d.slice(5, 7);
  const eur0 = n => Math.round(n).toLocaleString('fr-FR') + ' €';
  $('sType').onchange = () => {
    const annee = $('sType').value === 'annee';
    if (annee) $('sAnnee').value = ($('sMois').value || CONF.moisCourant).slice(0, 4);
    montrer('sMois', !annee); montrer('sAnnee', annee); chargerSynthese();
  };
  $('sMois').onchange = $('sAnnee').onchange = () => chargerSynthese();

  async function chargerSynthese() {
    const periode = $('sType').value === 'annee' ? $('sAnnee').value : $('sMois').value;
    if (!periode) return;
    attente(true, 'Chargement…', 50);
    try {
      const r = await api('synthese', { periode, mois: periode });
      const ik = r.ik || { nb: 0, km: 0, montant: 0 };
      const total = r.total != null ? r.total : r.ttc;
      const repas = r.repas != null ? r.repas : r.ttc, nbRepas = r.nbRepas != null ? r.nbRepas : r.nb;
      $('sChiffres').innerHTML = '<div>Repas<b>' + eur(repas) + '</b><span>' + nbRepas + ' ticket' + (nbRepas > 1 ? 's' : '') + '</span></div>' +
        '<div>Péage, hôtel, avion<b>' + eur(r.frais || 0) + '</b><span>' + (r.nbFrais || 0) + ' justificatif' + (r.nbFrais > 1 ? 's' : '') + '</span></div>' +
        '<div>Indemnités km<b>' + eur(ik.montant) + '</b><span>' + ik.km.toLocaleString('fr-FR') + ' km</span></div>' +
        '<div>Sans justificatif<b>' + r.sansJustif + '</b></div>' +
        '<div>HT<b>' + eur(r.ht) + '</b></div><div>TVA<b>' + eur(r.tva) + '</b></div>' +
        '<div class="total">Total à rembourser<b>' + eur(total) + '</b></div>';

      // Graphique des 12 mois de l'année
      $('sGraphTitre').textContent = 'Dépenses par mois – ' + periode.slice(0, 4);
      $('sGraph').innerHTML = r.parMois ? graphique(r.parMois, periode) : '<p class="petit">Disponible après la mise à jour du script Google.</p>';

      // Total par restaurant
      const restos = r.parRestaurant || [];
      const maxR = Math.max(1, ...restos.map(x => x.ttc));
      $('sResto').innerHTML = restos.length ? restos.slice(0, 15).map(x =>
        '<div class="resto"><div class="resto-tete"><span>' + esc(x.nom) + ' <i>' + x.nb + ' fois</i></span><b>' + eur(x.ttc) + '</b></div>' +
        '<div class="jauge"><div style="width:' + Math.max(2, x.ttc / maxR * 100).toFixed(1) + '%"></div></div></div>').join('') +
        (restos.length > 15 ? '<p class="petit">Et ' + (restos.length - 15) + ' autres restaurants (' + eur(restos.slice(15).reduce((s, x) => s + x.ttc, 0)) + ').</p>' : '')
        : '<p class="petit">Aucun ticket sur ' + esc(nomPeriode(periode)) + '.</p>';

      $('sEcrTitre').textContent = 'Écriture de ' + nomPeriode(periode);
      $('sEcr').innerHTML = r.ecriture.length
        ? '<tr><th>Compte</th><th class="n">Débit</th><th class="n">Crédit</th></tr>' +
          r.ecriture.map(e => '<tr><td>' + esc(e.compte) + '</td><td class="n">' + (e.debit ? eur(e.debit) : '') + '</td><td class="n">' + (e.credit ? eur(e.credit) : '') + '</td></tr>').join('') +
          '<tr><td colspan="3" class="petit">' + esc(r.ecriture[0].libelle) + '</td></tr>'
        : '<tr><td>Rien sur cette période.</td></tr>';
      afficherEtatExport(r.exportJp);
      const marque = x => x.exporte ? '<div class="exporte">✓ ' + esc(x.exporte.split(' ')[0]) + '</div>' : '';
      $('sTk').innerHTML = r.tickets.length ? r.tickets.map(t => '<tr><td>' + jjmm(t.date) + '</td><td>' + esc(t.fournisseur || '(sans nom)') +
        ' <button class="crayon" data-ligne="' + t.ligne + '" data-nom="' + esc(t.fournisseur) + '" aria-label="Corriger le nom">✏️</button>' +
        (t.type && t.type !== 'repas' ? ' <span class="etiquette">' + esc(t.categorie) + '</span>' : '') +
        (t.justificatif ? '' : ' <span class="rouge">(sans justif.)</span>') + marque(t) +
        (t.photo ? ' · <a href="' + esc(t.photo) + '" target="_blank" rel="noopener">voir</a>' : '') + '</td><td class="n">' + eur(t.ttc) + '</td></tr>').join('')
        : '<tr><td class="petit">Aucun ticket.</td></tr>';
      $('sIk').innerHTML = (r.listeIk || []).length ? r.listeIk.map(k => '<tr><td>' + jjmm(k.date) + '</td><td>' + esc(k.trajet) +
        (k.commentaire ? '<div class="petit">' + esc(k.commentaire) + '</div>' : '') + marque(k) + '</td><td class="n">' + k.km.toLocaleString('fr-FR') + ' km<div class="petit">' + eur(k.montant) + '</div></td></tr>').join('')
        : '<tr><td class="petit">Aucune indemnité kilométrique.</td></tr>';
    } catch (e) { erreur('Chargement impossible : ' + e.message); }
    finally { attente(false); }
  }

  /* Correction du nom d'un ticket enregistré ; l'ancien nom est retenu pour corriger les scans suivants */
  $('sTk').addEventListener('click', async e => {
    const b = e.target.closest('.crayon'); if (!b) return;
    const ancien = b.dataset.nom || '';
    const nouveau = (prompt('Nom du restaurant', ancien) || '').trim();
    if (!nouveau || nouveau === ancien) return;
    const tous = !!ancien && confirm('Renommer aussi tous les autres tickets nommés « ' + ancien + ' » (toutes périodes) ?\nOK : tous · Annuler : celui-ci seulement');
    attente(true, 'Correction…', 60);
    try {
      const r = await api('renommer', { ligne: +b.dataset.ligne, ancien, nouveau, tous });
      if (ancien) apprisIci(ancien, nouveau);
      if (CONF.restaurants.indexOf(nouveau) < 0) CONF.restaurants.push(nouveau);
      $('dlResto').innerHTML = CONF.restaurants.map(n => '<option value="' + esc(n) + '">').join('');
      await chargerSynthese();
      const ok = document.createElement('div'); ok.className = 'info ok'; ok.textContent = r.nb + ' ticket(s) renommé(s) en « ' + nouveau + ' ».';
      $('sChiffres').before(ok); setTimeout(() => ok.remove(), 4000);
    } catch (err) { erreur('Correction impossible : ' + err.message); }
    finally { attente(false); }
  });

  /* ---------- Export JePilote : fichier Excel du mois, à importer dans Export / Import > Import > Documents ---------- */
  let EXPORT_JP = null;
  function afficherEtatExport(x) {
    EXPORT_JP = x; montrer('sExport', !!x); $('sExpRes').innerHTML = '';
    if (!x) return;
    const reste = x.tickets + x.ik, deja = x.dejaTickets + x.dejaIk;
    const pl = (n, s) => n + ' ' + s + (n > 1 ? 's' : '');
    $('sExpEtat').innerHTML = (reste
      ? 'À exporter : <b>' + pl(x.tickets, 'ticket') + '</b> et <b>' + pl(x.ik, 'indemnité') + ' km</b>.'
      : (deja ? 'Tout ce mois a déjà été exporté.' : 'Rien à exporter ce mois-ci.')) +
      (x.references.length ? ' Déjà exporté : ' + x.references.map(esc).join(', ') + '.' : '') +
      '<br>Journal <b>' + esc(x.journal) + '</b>, tiers <b>' + esc(x.tiers) + '</b> (réglables dans Paramètres).';
    montrer('sExpToutBloc', deja > 0); $('sExpTout').checked = false;
    $('sExpBtn').disabled = !reste && !deja;
  }
  $('sExpTout').onchange = () => { $('sExpBtn').disabled = !$('sExpTout').checked && !(EXPORT_JP.tickets + EXPORT_JP.ik); };
  $('sExpBtn').onclick = async () => {
    const mois = $('sMois').value, tout = $('sExpTout').checked;
    const n = tout ? EXPORT_JP.tickets + EXPORT_JP.ik + EXPORT_JP.dejaTickets + EXPORT_JP.dejaIk : EXPORT_JP.tickets + EXPORT_JP.ik;
    if (!confirm('Préparer le fichier JePilote de ' + nomPeriode(mois) + ' (' + n + ' élément(s)) ?\nIls seront marqués « exportés » dans le classeur.')) return;
    attente(true, 'Préparation du fichier…', 60);
    try {
      const r = await api('exportJePilote', { mois, inclureExportes: tout });
      const blob = Xlsx.fichier([r.entete].concat(r.lignes), 'Import JePilote');
      const nom = r.reference + '.xlsx', a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = nom; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      await chargerSynthese();
      $('sExpRes').innerHTML = '<div class="info ok">Fichier <b>' + esc(nom) + '</b> : ' + r.nbTickets + ' ticket(s), ' + r.nbIk + ' indemnité(s) km, ' +
        eur(r.total) + ' au crédit du ' + esc(r.lignes[r.lignes.length - 1][5]) + '. Copie dans l’onglet « Export JePilote » du classeur.</div>' +
        '<table class="apercu"><tr><th>Compte</th><th>Libellé</th><th class="n">Débit</th><th class="n">Crédit</th></tr>' +
        r.lignes.map(l => '<tr><td>' + esc(l[5]) + '</td><td>' + esc(l[4]) + '</td><td class="n">' + (l[8] ? eur(l[8]) : '') + '</td><td class="n">' + (l[9] ? eur(l[9]) : '') + '</td></tr>').join('') + '</table>';
    } catch (e) { erreur('Export impossible : ' + e.message); }
    finally { attente(false); }
  };

  /* Barres empilées par mois : repas en bas, puis péage / hôtel / avion, puis indemnités km. SVG simple, sans bibliothèque.
     Couleurs : les trois premières teintes de la palette catégorielle de référence (contrôlée pour le daltonisme). */
  const SERIES = [
    { k: 'tickets', nom: 'Repas (TTC)', court: 'Repas', coul: '#2a78d6' },
    { k: 'frais', nom: 'Péage, hôtel, avion', court: 'Frais', coul: '#eb6834' },
    { k: 'ik', nom: 'Indemnités km', court: 'Ind. km', coul: '#1baf7a' }
  ];
  function graphique(parMois, periode) {
    // Dessiné à la largeur réelle de l'écran : les textes gardent leur taille sur téléphone
    const W = Math.max(280, Math.round($('sGraph').clientWidth || 340)), H = 210, g = 44, d = 4, h = 22, b = 24, pw = W - g - d, ph = H - h - b;
    parMois.forEach(m => SERIES.forEach(se => { m[se.k] = Number(m[se.k]) || 0; }));
    const totaux = parMois.map(m => SERIES.reduce((a, se) => a + m[se.k], 0)), max = Math.max(...totaux);
    const pas = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000].find(p => max / p <= 4) || 20000;
    const haut = Math.max(pas, Math.ceil(max / pas) * pas), y = v => h + ph - v / haut * ph;
    const bande = pw / 12, lb = Math.min(28, bande * 0.62);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Dépenses par mois">';
    for (let v = 0; v <= haut + 0.001; v += pas) {
      s += '<line x1="' + g + '" x2="' + (W - d) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="grille' + (v ? '' : ' base') + '"/>' +
        '<text x="' + (g - 6) + '" y="' + (y(v) + 4) + '" class="axe" text-anchor="end">' + eur0(v) + '</text>';
    }
    // Barre du haut d'une pile : coins supérieurs arrondis (4 px), base droite
    const barre = (x, y0, y1, coul, arrondi) => {
      const hh = y1 - y0; if (hh <= 0.5) return '';
      const r = arrondi ? Math.min(4, hh, lb / 2) : 0;
      return '<path fill="' + coul + '" d="M' + x + ' ' + y1 + 'V' + (y0 + r) + (r ? 'Q' + x + ' ' + y0 + ' ' + (x + r) + ' ' + y0 : '') +
        'H' + (x + lb - r) + (r ? 'Q' + (x + lb) + ' ' + y0 + ' ' + (x + lb) + ' ' + (y0 + r) : '') + 'V' + y1 + 'Z"/>';
    };
    parMois.forEach((m, i) => {
      const x = g + i * bande + (bande - lb) / 2, sel = m.mois === periode;
      // Segments empilés de bas en haut, 2 px d'écart entre deux segments, arrondi sur le dernier seulement
      const presents = SERIES.filter(se => m[se.k] > 0);
      let cumul = 0, yHaut = y(0);
      presents.forEach((se, j) => {
        const bas = cumul ? y(cumul) - 2 : y(0);
        cumul += m[se.k]; yHaut = y(cumul);
        s += barre(x, yHaut, bas, se.coul, j === presents.length - 1);
      });
      if (sel && totaux[i]) s += '<text x="' + (x + lb / 2) + '" y="' + (yHaut - 6) + '" class="val" text-anchor="middle">' + eur0(totaux[i]) + '</text>';
      s += '<text x="' + (g + i * bande + bande / 2) + '" y="' + (H - 7) + '" class="axe' + (sel ? ' sel' : '') + '" text-anchor="middle">' + MOIS[i].charAt(0).toUpperCase() + '</text>' +
        '<rect x="' + (g + i * bande) + '" y="' + h + '" width="' + bande + '" height="' + (ph + b) + '" class="zone" data-i="' + i + '"/>';
    });
    s += '</svg>';
    const legende = '<div class="legende">' + SERIES.map(se => '<span><i style="background:' + se.coul + '"></i>' + se.nom + '</span>').join('') + '</div>';
    const tableau = '<details><summary>Voir les chiffres</summary><table><tr><th>Mois</th>' + SERIES.map(se => '<th class="n">' + se.court + '</th>').join('') + '<th class="n">Total</th></tr>' +
      parMois.map((m, i) => '<tr><td>' + MOIS[i] + '</td>' + SERIES.map(se => '<td class="n">' + eur(m[se.k]) + '</td>').join('') + '<td class="n">' + eur(totaux[i]) + '</td></tr>').join('') + '</table></details>';
    GRAPH_DONNEES = parMois;
    return legende + '<div class="graph-zone">' + s + '<div class="bulle cache" id="bulle"></div></div>' + tableau;
  }
  let GRAPH_DONNEES = [];
  // Bulle d'information au survol (ordinateur) ou au toucher (téléphone)
  function bulle(e) {
    const z = e.target.closest && e.target.closest('.zone'); if (!z) return;
    const m = GRAPH_DONNEES[+z.dataset.i], el = $('bulle'), zone = z.closest('.graph-zone');
    if (!m || !el) return;
    zone.querySelectorAll('.zone').forEach(r => r.classList.toggle('on', r === z));
    el.innerHTML = '<b>' + MOIS[+m.mois.slice(5, 7) - 1] + ' ' + m.mois.slice(0, 4) + '</b>' +
      SERIES.map(se => '<div><i style="background:' + se.coul + '"></i>' + se.nom + ' <span>' + eur(m[se.k]) + '</span></div>').join('') +
      '<div class="t">Total <span>' + eur(SERIES.reduce((a, se) => a + (m[se.k] || 0), 0)) + '</span></div>';
    montrer('bulle', true);
    const rz = zone.getBoundingClientRect(), rr = z.getBoundingClientRect();
    const x = rr.left - rz.left + rr.width / 2, w = el.offsetWidth;
    el.style.left = Math.max(0, Math.min(rz.width - w, x - w / 2)) + 'px';
  }
  $('sGraph').addEventListener('pointerover', bulle);
  $('sGraph').addEventListener('click', bulle);
  $('sGraph').addEventListener('pointerleave', () => { montrer('bulle', false); $('sGraph').querySelectorAll('.zone.on').forEach(r => r.classList.remove('on')); });

  /* ---------- Déplacements : indemnités km (un trajet ou un global du mois), péage, hôtel, avion ---------- */
  let TYPE_DEP = 'km', MODE_IK = 'trajet', IK_MOIS = [], FRAIS_MOIS = [], FR_PHOTO = null;
  const FRAIS = {
    peage: { libelle: 'Trajet ou autoroute', exemple: 'Ex. A63 Bordeaux → Bayonne', taux: '20' },
    hotel: { libelle: 'Hôtel et ville', exemple: 'Ex. Ibis Toulouse centre, 2 nuits', taux: '10' },
    avion: { libelle: 'Vol ou trajet', exemple: 'Ex. Bordeaux → Paris Orly', taux: '10' }
  };
  const catFrais = type => CONF.categories.find(c => c.type === type) || { nom: { peage: 'Péage', hotel: 'Hôtel', avion: 'Billet d\'avion' }[type], compte: CONF.compteCharge };
  document.querySelectorAll('#typeDep button').forEach(b => b.onclick = () => { typeDep(b.dataset.type); chargerIk(); });
  document.querySelectorAll('#basculeKm button').forEach(b => b.onclick = () => { modeIk(b.dataset.mode); chargerIk(); });
  function typeDep(type) {
    TYPE_DEP = type;
    document.querySelectorAll('#typeDep button').forEach(b => b.classList.toggle('on', b.dataset.type === type));
    montrer('blocKm', type === 'km'); montrer('blocFrais', type !== 'km'); montrer('frErr', false);
    if (type === 'km') return modeIk(MODE_IK);
    const f = FRAIS[type];
    $('frLibelleTitre').textContent = f.libelle; $('frLibelle').placeholder = f.exemple; $('frTaux').value = f.taux;
    calculFrais();
  }
  function modeIk(mode) {
    MODE_IK = mode;
    document.querySelectorAll('#basculeKm button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    montrer('ikTrajet', mode === 'trajet'); montrer('ikMoisBloc', mode === 'mois'); montrer('ikErr', false);
    calculIk();
  }
  const kmSaisis = () => MODE_IK === 'mois' ? num($('ikKmMois').value) : num($('ikKm').value) * ($('ikAR').checked ? 2 : 1);
  const moisIk = () => TYPE_DEP !== 'km' ? ($('frDate').value || '').slice(0, 7) : MODE_IK === 'mois' ? $('ikMois').value : ($('ikDate').value || '').slice(0, 7);
  function calculIk() {
    const km = kmSaisis(), taux = CONF ? Number(CONF.tauxIk) || 0 : 0;
    $('ikCalcul').textContent = km.toLocaleString('fr-FR') + ' km × ' + taux.toLocaleString('fr-FR', { minimumFractionDigits: 3 }) + ' € · compte ' + (CONF ? CONF.compteIk : '');
    $('ikMontant').textContent = eur(Math.round(km * taux * 100) / 100);
  }
  ['ikKm', 'ikKmMois', 'ikAR'].forEach(id => $(id).addEventListener('input', calculIk));
  ['ikDate', 'ikMois', 'frDate'].forEach(id => $(id).addEventListener('change', () => chargerIk()));

  /* Péage, hôtel, avion : montant TTC et taux -> HT et TVA */
  function montantsFrais() {
    const ttc = num($('frTtc').value), r = Number($('frTaux').value) / 100;
    const ht = Math.round(ttc / (1 + r) * 100) / 100;
    return { ttc, ht, tva: Math.round((ttc - ht) * 100) / 100, taux: String($('frTaux').value).replace('.', ',') + ' %' };
  }
  function calculFrais() {
    if (!CONF || TYPE_DEP === 'km') return;
    const m = montantsFrais();
    $('frCalcul').textContent = 'HT ' + eur(m.ht) + ' · TVA ' + eur(m.tva) + ' · compte ' + catFrais(TYPE_DEP).compte;
    $('frMontant').textContent = eur(m.ttc);
  }
  ['frTtc', 'frTaux'].forEach(id => $(id).addEventListener('input', calculFrais));
  $('frTtc').addEventListener('focus', e => setTimeout(() => e.target.select(), 0));
  $('frPhoto').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      FR_PHOTO = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)
        ? { base64: await enBase64(f), mimeType: 'application/pdf', nom: f.name }
        : { base64: redimensionner(await chargerImage(f), 1600).toDataURL('image/jpeg', 0.75).split(',')[1], mimeType: 'image/jpeg', nom: f.name };
      $('frPhotoBtn').firstChild.textContent = '✓ Justificatif joint ';
    } catch (err) { erreur(err.message); }
  };

  async function chargerIk() {
    const ym = moisIk(); if (!/^\d{4}-\d{2}$/.test(ym)) return;
    $('ikListeTitre').textContent = 'Déplacements de ' + nomPeriode(ym);
    try {
      const r = await api('deplacements', { mois: ym });
      IK_MOIS = r.ik || []; FRAIS_MOIS = r.frais || [];
      const tot = IK_MOIS.reduce((a, k) => ({ km: a.km + k.km, m: a.m + k.montant }), { km: 0, m: 0 });
      const totF = FRAIS_MOIS.reduce((a, t) => a + t.ttc, 0);
      const lignes = IK_MOIS.map(k => ({ date: k.date, html: '<td>' + jjmm(k.date) + '</td><td>🚗 ' + esc(k.trajet) + (k.commentaire ? '<div class="petit">' + esc(k.commentaire) + '</div>' : '') +
          '</td><td class="n">' + k.km.toLocaleString('fr-FR') + ' km<div class="petit">' + eur(k.montant) + '</div></td>' }))
        .concat(FRAIS_MOIS.map(t => ({ date: t.date, html: '<td>' + jjmm(t.date) + '</td><td>' + ({ peage: '🛣️ ', hotel: '🏨 ', avion: '✈️ ' }[t.type] || '') + esc(t.fournisseur) +
          (t.commentaire ? '<div class="petit">' + esc(t.commentaire) + '</div>' : '') + '</td><td class="n">' + eur(t.ttc) + '<div class="petit">' + esc(t.categorie) + '</div></td>' })))
        .sort((a, b) => a.date < b.date ? -1 : 1);
      $('ikListe').innerHTML = lignes.length
        ? lignes.map(l => '<tr>' + l.html + '</tr>').join('') +
          '<tr class="tot"><td></td><td>Total</td><td class="n">' + (IK_MOIS.length ? tot.km.toLocaleString('fr-FR') + ' km · ' + eur(tot.m) : '') +
          (IK_MOIS.length && FRAIS_MOIS.length ? '<br>' : '') + (FRAIS_MOIS.length ? 'Frais ' + eur(totF) : '') + '</td></tr>'
        : '<tr><td class="petit">Rien de saisi ce mois-ci.</td></tr>';
      // Trajets et libellés déjà saisis : proposés pour aller plus vite
      const trajets = [...new Set(IK_MOIS.filter(k => k.type !== 'Global du mois').map(k => k.trajet.replace(/ \(aller-retour\)$/, '')))];
      $('dlTrajets').innerHTML = trajets.map(t => '<option value="' + esc(t) + '">').join('');
      $('dlFrais').innerHTML = [...new Set(FRAIS_MOIS.filter(t => t.type === TYPE_DEP).map(t => t.fournisseur))].map(t => '<option value="' + esc(t) + '">').join('');
    } catch (e) { $('ikListe').innerHTML = '<tr><td class="rouge">' + esc(e.message) + '</td></tr>'; }
  }

  $('frSave').onclick = async () => {
    const m = montantsFrais(), cat = catFrais(TYPE_DEP), date = $('frDate').value, lib = $('frLibelle').value.trim();
    const err = !date ? 'Indique la date.' : !(m.ttc > 0) ? 'Indique le montant TTC.' : !lib ? 'Indique le ' + FRAIS[TYPE_DEP].libelle.toLowerCase() + '.' : '';
    $('frErr').textContent = err; montrer('frErr', !!err);
    if (err) return;
    attente(true, 'Enregistrement…', 60);
    try {
      await api('enregistrer', { tickets: [{ date, fournisseur: lib, categorie: cat.nom, ht: m.ht, tva: m.tva, ttc: m.ttc, taux: m.taux,
        commentaire: $('frCom').value.trim(), justificatif: !!FR_PHOTO, page: 1 }], fichier: FR_PHOTO });
      $('frTtc').value = $('frLibelle').value = $('frCom').value = ''; FR_PHOTO = null; $('frPhotoBtn').firstChild.textContent = '📷 Photo';
      calculFrais();
      await chargerIk();
      attente(false);
      const ok = document.createElement('div'); ok.className = 'info ok'; ok.textContent = cat.nom + ' enregistré : ' + eur(m.ttc) + ' TTC, compte ' + cat.compte + '.';
      $('frSave').after(ok); setTimeout(() => ok.remove(), 4000);
    } catch (e) { $('frErr').textContent = 'Enregistrement impossible : ' + e.message; montrer('frErr', true); }
    finally { attente(false); }
  };

  $('ikSave').onclick = async () => {
    const global = MODE_IK === 'mois', km = kmSaisis();
    let err = !(km > 0) ? 'Indique le nombre de kilomètres.' :
      global && !$('ikMois').value ? 'Choisis le mois.' :
      !global && !$('ikDate').value ? 'Indique la date.' :
      !global && !$('ikLibelle').value.trim() ? 'Indique le trajet (départ → arrivée, ou objet).' : '';
    $('ikErr').textContent = err; montrer('ikErr', !!err);
    if (err) return;
    // Un global s'ajoute aux trajets déjà saisis : on prévient pour éviter de compter deux fois
    if (global) {
      const trajets = IK_MOIS.filter(k => k.type !== 'Global du mois').length, globaux = IK_MOIS.length - trajets;
      if ((trajets || globaux) && !confirm('Ce mois contient déjà ' + (trajets ? trajets + ' trajet(s)' : '') + (trajets && globaux ? ' et ' : '') +
        (globaux ? globaux + ' global(aux)' : '') + '. Le global s’ajoutera à ces saisies. Continuer ?')) return;
    }
    attente(true, 'Enregistrement…', 60);
    try {
      const r = await api('enregistrerIk', { ik: { type: global ? 'mois' : 'trajet', date: $('ikDate').value, mois: $('ikMois').value,
        trajet: $('ikLibelle').value.trim(), km: global ? num($('ikKmMois').value) : num($('ikKm').value), allerRetour: !global && $('ikAR').checked,
        commentaire: $('ikCom').value.trim() } });
      $('ikKm').value = $('ikKmMois').value = $('ikLibelle').value = $('ikCom').value = ''; $('ikAR').checked = false; calculIk();
      $('msgOk').textContent = 'Indemnité enregistrée : ' + r.km.toLocaleString('fr-FR') + ' km, ' + eur(r.montant) + '.';
      await chargerIk();
      attente(false);
      montrer('ikErr', false);
      const ok = document.createElement('div'); ok.className = 'info ok'; ok.textContent = $('msgOk').textContent;
      $('ikSave').after(ok); setTimeout(() => ok.remove(), 4000);
    } catch (e) { $('ikErr').textContent = 'Enregistrement impossible : ' + e.message; montrer('ikErr', true); }
    finally { attente(false); }
  };
})();
