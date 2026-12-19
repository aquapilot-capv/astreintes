/**
 * Moteur de règles — Repos liés aux interventions d'astreinte
 * ------------------------------------------------------------
 * Module autonome, sans dépendance, utilisable dans le navigateur et dans Node.
 * Toutes les dates sont des objets Date en heure locale (Europe/Paris).
 * Les durées sont calculées en temps réel (changements d'heure inclus).
 *
 * Règles (référence : « Situations types d'astreinte : droits et repos associés ») :
 *  - Fenêtre de semaine = de la fin de poste d'un jour travaillé à la prise de poste
 *    du jour travaillé suivant (lun→mar, mar→mer, mer→jeu, jeu→ven).
 *  - Fenêtre de week-end = de la fin de poste du vendredi à la prise de poste du lundi.
 *  - CAS 2 : en semaine, plus long repos continu de la fenêtre < 7 h        → 11 h
 *  - CAS 1 : en semaine, heures de nuit (22h–7h) cumulées > 4 h              → 11 h
 *  - CAS 3 : en semaine, 2e fenêtre de la semaine avec repos max dans [7 h ; 9 h[ → 11 h
 *  - CAS 4 : en week-end, aucun repos continu ≥ 24 h entre fin de poste du
 *            vendredi et prise de poste du lundi                          → 35 h
 *  - Pause déjeuner (si définie pour le profil) : période d'astreinte ; une intervention y est
 *    payée comme les autres mais n'intervient pas dans le calcul des repos.
 *  Priorité : Cas 2 > Cas 1 > Cas 3. Le repos court à partir de la fin de la
 *  dernière intervention de la fenêtre.
 */

export const PARAMS_DEFAUT = Object.freeze({
  nuitDebut: 22,                 // heure de début de la plage de nuit
  nuitFin: 7,                    // heure de fin de la plage de nuit
  seuilNuitHeures: 4,            // Cas 1 : seuil d'heures de nuit cumulées
  seuilNuitStrict: true,         // true : > 4 h (PDF) ; false : ≥ 4 h
  reposMinHeures: 7,             // Cas 2 : repos continu minimal
  reposReduitMaxHeures: 9,       // Cas 3 : borne haute du repos réduit [7 ; 9[
  nbReposReduitsDeclencheur: 2,  // Cas 3 : déclenché à la Ne occurrence
  reposCompensateurHeures: 11,   // durée du repos Cas 1/2/3
  rhcHeures: 24,                 // Cas 4 : repos hebdomadaire continu exigé
  reposHebdoHeures: 35,          // durée du repos Cas 4
  ferieCommeWeekend: false,      // fenêtre contenant un férié en semaine → règle week-end ?
  lundiPentecoteFerie: true,     // journée de solidarité : férié ou travaillé selon la collectivité
  alerteRetourHeures: 2,         // rappel (agent + encadrants) si une intervention reste ouverte sans retour ni confirmation, renouvelé
  alerteRepetitionMinutes: 15,   // répétition de l'alerte (agent + encadrants) tant que personne ne l'a prise en charge
  alerteEscaladeMinutes: 30,     // escalade vers la direction sans prise en charge
  indemniteSemaine: 159.2,       // indemnité d'astreinte par semaine (€ brut) — bilan financier indicatif
  indemniteFerie: 46.55,         // supplément par jour férié compris dans la semaine (€ brut)
});

export const CAS = Object.freeze({
  CAS_1: { code: 'CAS_1', libelle: 'Cas 1 — nuit cumulée > 4 h' },
  CAS_2: { code: 'CAS_2', libelle: 'Cas 2 — repos continu < 7 h' },
  CAS_3: { code: 'CAS_3', libelle: 'Cas 3 — 2e repos réduit (7–9 h) de la semaine' },
  CAS_4: { code: 'CAS_4', libelle: 'Cas 4 — pas de repos de 24 h le week-end' },
});

const H = 3600e3;

// ---------- utilitaires de dates ----------
export function ymd(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function jour(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
export function ajouterJours(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
/** Date à une heure donnée ("HH:MM" ou nombre d'heures décimal) d'un jour */
export function aHeure(d, h) {
  let hh, mm;
  if (typeof h === 'number') { hh = Math.floor(h); mm = Math.round((h - hh) * 60); }
  else { [hh, mm] = h.split(':').map(Number); }
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm);
}
/** "2027-01-11T22:00" → Date locale */
export function parseLocal(s) {
  if (s instanceof Date) return new Date(s);
  const [dpart, tpart = '00:00'] = s.split('T');
  const [y, m, d] = dpart.split('-').map(Number);
  const [hh, mm] = tpart.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
}
const heures = (ms) => ms / H;
const chevauchement = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const estWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;

// ---------- jours fériés ----------
function paques(annee) {
  const a = annee % 19, b = Math.floor(annee / 100), c = annee % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31), j = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(annee, mois - 1, j);
}
/** Map 'YYYY-MM-DD' → nom, jours fériés légaux en France métropolitaine */
export function joursFeries(annee, params = PARAMS_DEFAUT) {
  const p = paques(annee);
  const liste = [
    [new Date(annee, 0, 1), "Jour de l'an"],
    [ajouterJours(p, 1), 'Lundi de Pâques'],
    [new Date(annee, 4, 1), 'Fête du Travail'],
    [new Date(annee, 4, 8), 'Victoire 1945'],
    [ajouterJours(p, 39), 'Ascension'],
    [new Date(annee, 6, 14), 'Fête nationale'],
    [new Date(annee, 7, 15), 'Assomption'],
    [new Date(annee, 10, 1), 'Toussaint'],
    [new Date(annee, 10, 11), 'Armistice 1918'],
    [new Date(annee, 11, 25), 'Noël'],
  ];
  if (params.lundiPentecoteFerie) liste.push([ajouterJours(p, 50), 'Lundi de Pentecôte']);
  return new Map(liste.map(([d, n]) => [ymd(d), n]));
}
/** Ensemble de fériés couvrant plusieurs années */
export function feriesPourAnnees(annees, params = PARAMS_DEFAUT, ajouts = []) {
  const s = new Set();
  for (const a of annees) for (const k of joursFeries(a, params).keys()) s.add(k);
  for (const k of ajouts) s.add(k);
  return s;
}

// ---------- découpage horaire ----------
/** Heures de nuit (plage nuitDebut → nuitFin) contenues dans [debut ; fin] */
export function heuresNuit(debut, fin, params = PARAMS_DEFAUT) {
  let total = 0;
  for (let d = ajouterJours(jour(debut), -1); d <= fin; d = ajouterJours(d, 1)) {
    const n0 = aHeure(d, params.nuitDebut), n1 = aHeure(ajouterJours(d, 1), params.nuitFin);
    total += chevauchement(+debut, +fin, +n0, +n1);
  }
  return heures(total);
}

/**
 * Ventilation d'une intervention pour la paie, en heures, sans double compte.
 * Priorité : dimanche/férié > nuit > jour.
 */
export function ventilation(debut, fin, feries = new Set(), params = PARAMS_DEFAUT) {
  const coupures = new Set([+debut, +fin]);
  for (let d = jour(debut); d <= fin; d = ajouterJours(d, 1)) {
    for (const t of [d, aHeure(d, params.nuitFin), aHeure(d, params.nuitDebut)]) {
      if (t > debut && t < fin) coupures.add(+t);
    }
  }
  const pts = [...coupures].sort((a, b) => a - b);
  const r = { jour: 0, nuit: 0, dimFerie: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const milieu = new Date((pts[i] + pts[i + 1]) / 2);
    const h = milieu.getHours() + milieu.getMinutes() / 60;
    const duree = heures(pts[i + 1] - pts[i]);
    if (milieu.getDay() === 0 || feries.has(ymd(milieu))) r.dimFerie += duree;
    else if (h >= params.nuitDebut || h < params.nuitFin) r.nuit += duree;
    else r.jour += duree;
  }
  return r;
}

// ---------- fenêtres d'astreinte ----------
/**
 * @param {Date} vendredi  premier jour de la semaine d'astreinte (vendredi)
 * @param {(d:Date)=>{debut:string,fin:string,pauseDebut?:string,pauseFin?:string}} horaires  horaires de l'agent pour un jour
 *        (dépend du régime : année, été orange, canicule rouge…)
 * @param {Set<string>} feries
 */
export function construireFenetres(vendredi, horaires, feries, params = PARAMS_DEFAUT, priseAstreinte = null) {
  const travaille = (d) => !estWeekend(d) && !feries.has(ymd(d));
  const finSemaine = ajouterJours(vendredi, 7);
  const fenetres = [];
  let d = jour(vendredi);
  while (d < finSemaine) {
    let n = ajouterJours(d, 1);
    const nonTravailles = [];
    while (!travaille(n)) { nonTravailles.push(ymd(n)); n = ajouterJours(n, 1); }
    const contientWE = nonTravailles.some((k) => estWeekend(parseLocal(k)));
    const contientFerie = nonTravailles.some((k) => feries.has(k));
    const type = contientWE || (contientFerie && params.ferieCommeWeekend) ? 'weekend' : 'semaine';
    const premiere = fenetres.length === 0;
    fenetres.push({
      debut: aHeure(d, premiere && priseAstreinte ? priseAstreinte(d) : horaires(d).fin),
      fin: aHeure(n, horaires(n).debut),
      type,
      joursNonTravailles: nonTravailles,
      ferie: contientFerie,
    });
    d = n;
  }
  // Pauses déjeuner des jours travaillés : période d'astreinte (intervention payée), sans effet sur les repos
  const debutSemaine = fenetres[0].debut;
  const finAstreinte = aHeure(finSemaine, priseAstreinte ? priseAstreinte(finSemaine) : horaires(finSemaine).fin);
  for (let j = jour(vendredi); j <= finSemaine; j = ajouterJours(j, 1)) {
    const h = horaires(j);
    if (!travaille(j) || !h.pauseDebut || !h.pauseFin) continue;
    const p0 = aHeure(j, h.pauseDebut), p1 = aHeure(j, h.pauseFin);
    if (p1 <= p0 || p0 < debutSemaine || p0 >= finAstreinte) continue;
    fenetres.push({ debut: p0, fin: p1, type: 'pause', joursNonTravailles: [], ferie: false });
  }
  return fenetres.sort((a, b) => a.debut - b.debut);
}

// ---------- évaluation ----------
/**
 * Évalue une semaine d'astreinte d'un agent.
 * @param {object} e
 * @param {Date|string} e.semaineDebut  vendredi de prise d'astreinte
 * @param {(d:Date)=>{debut:string,fin:string}} e.horaires
 * @param {{debut:Date|string, fin:Date|string, [k:string]:any}[]} e.interventions
 *        debut = départ du domicile, fin = retour au domicile
 * @param {Set<string>} [e.feries]
 * @param {object} [e.params]
 * @param {(vendredi:Date)=>string} [e.priseAstreinte]  heure de prise d'astreinte du vendredi
 *        (heure de référence du régime). Par défaut : fin de poste de l'agent.
 */
export function evaluerSemaine({ semaineDebut, horaires, interventions, feries, params, priseAstreinte }) {
  params = { ...PARAMS_DEFAUT, ...(params || {}) };
  const vendredi = jour(parseLocal(semaineDebut));
  if (!feries) feries = feriesPourAnnees([vendredi.getFullYear(), vendredi.getFullYear() + 1], params);
  const anomalies = [];
  if (vendredi.getDay() !== 5) anomalies.push({ niveau: 'erreur', message: "La semaine d'astreinte doit commencer un vendredi." });

  const fenetres = construireFenetres(vendredi, horaires, feries, params, priseAstreinte)
    .map((f) => ({ ...f, interventions: [] }));

  const inters = (interventions || [])
    .map((x, i) => ({ ...x, index: i, debut: parseLocal(x.debut), fin: parseLocal(x.fin) }))
    .sort((a, b) => a.debut - b.debut);

  for (const it of inters) {
    if (!(it.fin > it.debut)) {
      anomalies.push({ niveau: 'erreur', index: it.index, message: 'La fin est antérieure ou égale au début.' });
      continue;
    }
    it.dureeHeures = heures(it.fin - it.debut);
    it.heuresNuit = heuresNuit(it.debut, it.fin, params);
    it.ventilation = ventilation(it.debut, it.fin, feries, params);
    const f = fenetres.find((w) => chevauchement(+it.debut, +it.fin, +w.debut, +w.fin) > 0);
    if (!f) {
      anomalies.push({ niveau: 'erreur', index: it.index, message: "Intervention en dehors des périodes d'astreinte (pendant les horaires de travail ou hors de la semaine)." });
      continue;
    }
    if (it.debut < f.debut || it.fin > f.fin) {
      anomalies.push({ niveau: 'alerte', index: it.index, message: 'Intervention qui déborde sur les horaires de travail.' });
    }
    f.interventions.push(it);
  }

  let nbReposReduits = 0;
  for (const f of fenetres) {
    if (f.interventions.length === 0) { f.statut = 'aucune intervention'; f.cas = null; f.reprise = f.fin; continue; }
    if (f.type === 'pause') {
      f.statut = 'pause travaillée'; f.cas = null; f.reprise = f.fin; f.retardHeures = 0;
      f.heuresNuit = 0; f.heuresIntervention = f.interventions.reduce((s, it) => s + it.dureeHeures, 0);
      continue;
    }

    // fusion des chevauchements pour le calcul des repos
    const blocs = [];
    for (const it of f.interventions) {
      const last = blocs[blocs.length - 1];
      if (last && it.debut <= last.fin) {
        if (it.debut < last.fin) anomalies.push({ niveau: 'alerte', index: it.index, message: 'Interventions qui se chevauchent.' });
        if (it.fin > last.fin) last.fin = it.fin;
      } else blocs.push({ debut: it.debut, fin: it.fin });
    }
    const bornes = [{ fin: f.debut }, ...blocs, { debut: f.fin }];
    f.repos = [];
    for (let i = 0; i < bornes.length - 1; i++) {
      const a = bornes[i].fin, b = bornes[i + 1].debut;
      f.repos.push({ debut: a, fin: b, heures: Math.max(0, heures(b - a)) });
    }
    f.reposMax = Math.max(...f.repos.map((r) => r.heures));
    f.heuresNuit = f.interventions.reduce((s, it) => s + it.heuresNuit, 0);
    f.heuresIntervention = f.interventions.reduce((s, it) => s + it.dureeHeures, 0);
    const derniereFin = blocs[blocs.length - 1].fin;

    let cas = null, duree = 0;
    if (f.type === 'semaine') {
      const reduit = f.reposMax >= params.reposMinHeures && f.reposMax < params.reposReduitMaxHeures;
      if (reduit) nbReposReduits++;
      f.reposReduit = reduit;
      f.rangReposReduit = reduit ? nbReposReduits : null;
      const nuitDepasse = params.seuilNuitStrict
        ? f.heuresNuit > params.seuilNuitHeures + 1e-9
        : f.heuresNuit >= params.seuilNuitHeures - 1e-9;
      if (f.reposMax < params.reposMinHeures) cas = CAS.CAS_2;
      else if (nuitDepasse) cas = CAS.CAS_1;
      else if (reduit && nbReposReduits >= params.nbReposReduitsDeclencheur) cas = CAS.CAS_3;
      duree = params.reposCompensateurHeures;
    } else {
      f.rhcRespecte = f.reposMax >= params.rhcHeures;
      if (!f.rhcRespecte) cas = CAS.CAS_4;
      duree = params.reposHebdoHeures;
    }
    f.cas = cas;
    if (cas) {
      const finRepos = new Date(+derniereFin + duree * H);
      f.reprise = finRepos > f.fin ? finRepos : f.fin;
      f.dureeRepos = duree;
      f.retardHeures = Math.max(0, heures(f.reprise - f.fin));
      f.statut = 'repos obligatoire';
    } else {
      f.reprise = f.fin;
      f.retardHeures = 0;
      f.statut = 'reprise normale';
    }
  }

  const ok = inters.filter((x) => x.ventilation);
  const totaux = ok.reduce((t, it) => ({
    nbSorties: t.nbSorties + 1,
    heures: t.heures + it.dureeHeures,
    jour: t.jour + it.ventilation.jour,
    nuit: t.nuit + it.ventilation.nuit,
    dimFerie: t.dimFerie + it.ventilation.dimFerie,
  }), { nbSorties: 0, heures: 0, jour: 0, nuit: 0, dimFerie: 0 });
  totaux.nbRepos = fenetres.filter((f) => f.cas).length;

  return { semaineDebut: vendredi, params, fenetres, interventions: inters, anomalies, totaux };
}

/** Horaires fixes (cas simple) */
export const horairesFixes = (debut, fin) => () => ({ debut, fin });

/**
 * Horaires dépendant des régimes (année / été orange / canicule rouge…)
 * @param {{du:string, au:string, debut:string, fin:string}[]} periodes  dates 'YYYY-MM-DD' incluses
 * @param {{debut:string, fin:string}} defaut
 */
export function horairesParRegime(periodes, defaut) {
  return (d) => {
    const k = ymd(d);
    const p = periodes.find((x) => x.du <= k && k <= x.au);
    return p ? { debut: p.debut, fin: p.fin, pauseDebut: p.pauseDebut, pauseFin: p.pauseFin } : defaut;
  };
}
