// Application « Repos d'astreinte » — vues et logique d'écran
import { api } from './api.js';
import * as M from '../src/moteur.js';

// ---------------------------------------------------------------- utilitaires
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtJ = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtH = (h) => { const m = Math.round((h || 0) * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const isoLocal = (d) => new Date(d).toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T');
const hm = (t) => (t || '').slice(0, 5);
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const NIV = { encadrant: 'Encadrant d’astreinte', technique: 'Astreinte technique' };
const NIV_COURT = { encadrant: 'encadrant', technique: 'technique' };
const ROLES = { admin: 'Administrateur', encadrant: 'Encadrant', paie: 'Paie / RH', agent: 'Agent' };

function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'vis' + (err ? ' err' : '');
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = ''), err ? 6000 : 2500);
}
async function tenter(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r ?? true; }
  catch (e) { console.error(e); toast(e.message || String(e), true); return null; }
}
/** vendredi de la semaine d'astreinte contenant la date d */
function vendrediDe(d) { const j = M.jour(d); return M.ajouterJours(j, -((j.getDay() + 2) % 7)); }

// ---------------------------------------------------------------- état
const E = { session: null, moi: null, ref: {}, personnes: new Map(), affect: [] };
const role = () => E.moi?.role;
const estAdmin = () => role() === 'admin';
const peutGerer = (uniteId) => estAdmin() || (role() === 'encadrant' && E.affect.some((a) => a.personne_id === E.moi.id && a.unite_id === uniteId && a.est_encadrant));
const unitesGerables = () => E.ref.unites.filter((u) => peutGerer(u.id));
const unitesVisibles = () => (['admin', 'paie'].includes(role()) ? E.ref.unites : unitesGerables());
const nomP = (id) => { const p = E.personnes.get(id); return p ? `${p.prenom} ${p.nom || ''}`.trim() : '—'; };
const nomU = (id) => E.ref.unites.find((u) => u.id === id)?.nom || '—';

async function chargerTout() {
  const uid = E.session.user.id;
  E.moi = (await api.liste('personnes', { eq: { auth_user_id: uid } }))[0] || null;
  if (!E.moi) return;
  const tables = ['unites', 'regimes', 'periodes_regime', 'profils_horaires', 'horaires_profil', 'jours_feries', 'regles_versions', 'communes', 'sites', 'types_intervention'];
  const res = await Promise.all(tables.map((t) => api.liste(t)));
  tables.forEach((t, i) => (E.ref[t] = res[i]));
  E.ref.unites.sort((a, b) => a.id - b.id);
  E.ref.regles_versions.sort((a, b) => (a.date_effet < b.date_effet ? 1 : -1));
  E.ref.feries = new Set(E.ref.jours_feries.map((f) => f.jour));
  await chargerPersonnes();
}
async function chargerPersonnes() {
  const [ps, af] = await Promise.all([api.liste('personnes', { order: 'prenom' }), api.liste('affectations')]);
  E.personnes = new Map(ps.map((p) => [p.id, p])); E.affect = af;
}

// ---------------------------------------------------------------- calcul
function regimeDe(d) {
  const k = M.ymd(d);
  const p = E.ref.periodes_regime.find((x) => x.du <= k && k <= x.au);
  return E.ref.regimes.find((r) => r.id === p?.regime_id) || [...E.ref.regimes].sort((a, b) => a.ordre - b.ordre)[0];
}
function horairesPour(p) {
  return (d) => {
    if (p?.prise_poste_specifique) return { debut: hm(p.prise_poste_specifique), fin: hm(p.fin_poste_specifique) };
    const h = E.ref.horaires_profil.find((x) => x.profil_id === p?.profil_id && x.regime_id === regimeDe(d)?.id);
    return h ? { debut: hm(h.prise_poste), fin: hm(h.fin_poste), pauseDebut: h.pause_debut ? hm(h.pause_debut) : null, pauseFin: h.pause_fin ? hm(h.pause_fin) : null }
      : { debut: '07:50', fin: '16:30' };
  };
}
const reglesPour = (semaine) => E.ref.regles_versions.find((r) => r.date_effet <= semaine) || E.ref.regles_versions.at(-1);

function calculer(a, inters) {
  const p = E.personnes.get(a.personne_id);
  const regles = reglesPour(a.semaine_debut);
  const r = M.evaluerSemaine({
    semaineDebut: a.semaine_debut,
    horaires: horairesPour(p),
    priseAstreinte: (v) => hm(regimeDe(v)?.prise_astreinte_vendredi) || horairesPour(p)(v).fin,
    interventions: inters.filter((i) => i.retour).map((i) => ({ debut: new Date(i.depart), fin: new Date(i.retour), id: i.id, type_id: i.type_id })),
    feries: E.ref.feries,
    params: regles?.params,
  });
  if (!p?.profil_id && !p?.prise_poste_specifique) r.anomalies.unshift({ niveau: 'alerte', message: 'Agent sans profil horaire : horaires 07h50–16h30 utilisés par défaut.' });
  r.reglesId = regles?.id;
  return r;
}
/** Instantané stocké à la validation (sert aux bilans et à la paie) */
function instantane(r) {
  return {
    totaux: r.totaux,
    fenetres: r.fenetres.map((f) => ({ debut: f.debut, fin: f.fin, type: f.type, nbSorties: f.interventions.length,
      reposMax: f.reposMax ?? null, heuresNuit: f.heuresNuit ?? 0, cas: f.cas?.code || null, reprise: f.reprise })),
    interventions: r.interventions.filter((i) => i.ventilation).map((i) => ({ id: i.id, debut: i.debut, fin: i.fin, type_id: i.type_id, ventilation: i.ventilation })),
  };
}
/** repos obligatoire en cours ou à venir */
function reposEnCours(r, now = new Date()) {
  return r.fenetres.filter((f) => f.cas && f.reprise > now).sort((a, b) => a.reprise - b.reprise)[0] || null;
}

function frise(r) {
  const nd = r.params.nuitDebut, nf = r.params.nuitFin;
  return r.fenetres.filter((f) => f.type !== 'pause' || f.interventions.length).map((f) => {
    const t0 = +f.debut, t1 = Math.max(+f.fin, +f.reprise), span = t1 - t0 || 1;
    const pct = (a, b) => `left:${((Math.max(a, t0) - t0) / span * 100).toFixed(2)}%;width:${((Math.min(b, t1) - Math.max(a, t0)) / span * 100).toFixed(2)}%`;
    let nuits = '';
    for (let d = M.ajouterJours(M.jour(f.debut), -1); d <= new Date(t1); d = M.ajouterJours(d, 1)) {
      const a = +M.aHeure(d, nd), b = +M.aHeure(M.ajouterJours(d, 1), nf);
      if (b > t0 && a < t1) nuits += `<i style="${pct(a, b)}"></i>`;
    }
    const sorties = f.interventions.map((it) => `<em style="${pct(+it.debut, +it.fin)}" title="${esc(fmt(it.debut) + ' → ' + fmt(it.fin))}"></em>`).join('');
    const retard = f.reprise > f.fin ? `<s style="${pct(+f.fin, +f.reprise)}"></s>` : '';
    const badge = !f.interventions.length ? '<span class="badge b-gris">aucune sortie</span>'
      : f.cas ? `<span class="badge b-cas">${esc(f.cas.libelle.split(' — ')[0])} · ${f.dureeRepos} h</span>` : '<span class="badge b-ok">reprise normale</span>';
    const jourNom = f.debut.toLocaleDateString('fr-FR', { weekday: 'long' });
    const titre = f.type === 'weekend' ? 'Week-end' : f.type === 'pause' ? `Pause déjeuner du ${jourNom}` : `Nuit du ${jourNom}`;
    return `<div class="row"><div class="lab"><b>${esc(titre)}${f.ferie ? ' · férié' : ''}</b><span>${esc(fmt(f.debut))} → ${esc(fmt(f.fin))}</span></div>
      <div class="bar">${nuits}${retard}${sorties}</div>
      <div class="res">${badge}<div>Reprise : <b>${esc(fmt(f.reprise))}</b></div></div></div>`;
  }).join('');
}
const kpis = (t) => `<div class="kpis">${[[t.nbSorties, 'sorties'], [fmtH(t.heures), 'heures'], [fmtH(t.jour), 'jour'], [fmtH(t.nuit), 'nuit'], [fmtH(t.dimFerie), 'dimanche / férié'], [t.nbRepos, 'repos obligatoires']]
  .map(([v, l]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>`;

// ---------------------------------------------------------------- vues : connexion
function vueConnexion(msg = '') {
  $('#nav').innerHTML = ''; $('#qui').innerHTML = '';
  $('#vue').innerHTML = `<div class="connexion carte"><h1>Connexion</h1>
    ${msg ? `<div class="anom">${esc(msg)}</div>` : ''}
    <form id="fm"><label class="f">Adresse email<input type="email" id="email" required autocomplete="username" placeholder="prenom.nom@paysvoironnais.com"></label>
    <label class="f" style="margin-top:10px">Mot de passe<input type="password" id="mdp" required autocomplete="current-password"></label>
    <p><button class="pri" type="submit">Se connecter</button></p></form>
    <details><summary class="mute">Pas de mot de passe ? Recevoir un code par email</summary>
    <form id="f1"><p><button type="submit">Recevoir un code à 6 chiffres</button></p></form>
    <form id="f2" hidden><label class="f">Code reçu par email<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>
    <p><button class="pri" type="submit">Valider le code</button></p></form></details>
    <p class="mute petit">Compte créé par un administrateur. Mot de passe oublié : contactez-le.</p></div>`;
  const email = () => $('#email').value.trim().toLowerCase();
  const verifEmail = () => { if (/@paysvoironnais\.com$/.test(email())) return true; toast('Utilisez votre adresse @paysvoironnais.com.', true); return false; };
  $('#fm').onsubmit = async (e) => {
    e.preventDefault(); if (!verifEmail()) return;
    if (await tenter(() => api.connexionMotDePasse(email(), $('#mdp').value))) demarrer();
  };
  $('#f1').onsubmit = async (e) => {
    e.preventDefault(); if (!verifEmail()) return;
    if (await tenter(() => api.envoyerCode(email()), 'Code envoyé.')) { $('#f1').hidden = true; $('#f2').hidden = false; $('#code').focus(); }
  };
  $('#f2').onsubmit = async (e) => { e.preventDefault(); if (await tenter(() => api.verifierCode(email(), $('#code').value.trim()))) demarrer(); };
}

function vueMotDePasse() {
  $('#vue').innerHTML = `<form id="fp" class="connexion carte"><h1>Mon mot de passe</h1>
    <p class="mute">10 caractères minimum, avec des lettres et des chiffres.</p>
    <label class="f">Nouveau mot de passe<input type="password" id="m1" required minlength="10" autocomplete="new-password"></label>
    <label class="f" style="margin-top:10px">Confirmer<input type="password" id="m2" required minlength="10" autocomplete="new-password"></label>
    <p class="ligne"><button class="pri" type="submit">Enregistrer</button><a class="btn" href="#/">Annuler</a></p></form>`;
  $('#fp').onsubmit = async (e) => {
    e.preventDefault();
    const m1 = $('#m1').value;
    if (m1 !== $('#m2').value) return toast('Les deux mots de passe sont différents.', true);
    if (m1.length < 10 || !/[a-z]/i.test(m1) || !/\d/.test(m1)) return toast('10 caractères minimum, avec des lettres et des chiffres.', true);
    if (await tenter(() => api.changerMotDePasse(m1), 'Mot de passe modifié.')) location.hash = '#/';
  };
}

// ---------------------------------------------------------------- vues : accueil
const dureeDepuis = (d) => (Date.now() - new Date(d)) / 36e5;
async function noterRetour(id, commentaire) {
  const patch = { retour: new Date().toISOString() };
  if (commentaire) patch.commentaire_agent = commentaire;
  return tenter(() => api.maj('interventions', { id }, patch), 'Heure de retour enregistrée.');
}

async function vueAccueil() {
  const now = new Date(), v = vendrediDe(now);
  const semaines = [M.ymd(M.ajouterJours(v, -7)), M.ymd(v)];
  let as = await api.liste('astreintes', { in: { semaine_debut: semaines } });
  if (role() === 'agent') as = as.filter((a) => a.personne_id === E.moi.id);
  const inters = as.length ? await api.liste('interventions', { in: { astreinte_id: as.map((a) => a.id) } }) : [];
  const seuil = reglesPour(semaines[1])?.params?.alerteRetourHeures ?? M.PARAMS_DEFAUT.alerteRetourHeures;
  const ouvertes = inters.filter((i) => !i.retour);

  // Mon astreinte en cours : départ / retour en un geste
  const miennes = as.filter((a) => a.personne_id === E.moi.id && a.statut !== 'validee'
    && (a.semaine_debut === semaines[1] || ouvertes.some((i) => i.astreinte_id === a.id)));
  const blocMoi = miennes.map((a) => {
    const o = ouvertes.find((i) => i.astreinte_id === a.id);
    const enc = a.niveau === 'encadrant';
    return o ? `<section class="carte" style="border:2px solid var(--acc)"><h2>${enc ? 'Gestion en cours' : 'Sortie en cours'}</h2>
        <div class="statut-repos repos">Partie le ${esc(fmt(o.depart))} · depuis ${esc(fmtH(dureeDepuis(o.depart)))}</div>
        <label class="f">Commentaire (facultatif)<textarea id="com-${o.id}">${esc(o.commentaire_agent || '')}</textarea></label>
        <p><button class="pri" data-rentre="${o.id}" style="font-size:18px;min-height:56px">${enc ? 'J’ai terminé' : 'Je suis rentré(e) chez moi'}</button></p></section>`
      : `<section class="carte"><h2>${esc(NIV[a.niveau || 'technique'])} — ${esc(nomU(a.unite_id))}</h2>
        <label class="f">Commentaire (facultatif)<input id="com-part-${a.id}" placeholder="ex. appel supervision, PR Volouise"></label>
        <p><button class="pri" data-part="${a.id}" style="font-size:18px;min-height:56px">${enc ? 'Je commence une gestion d’intervention' : 'Je pars en intervention'}</button></p>
        <p class="mute petit">${enc ? 'À utiliser quand la gestion à distance (téléphone, supervision, coordination) devient longue ou contraignante. L’heure de début est notée maintenant.' : 'L’heure de départ est notée maintenant. Vous noterez l’heure de retour en rentrant.'}</p></section>`;
  }).join('');

  // Sorties en cours des agents que je gère
  const aSurveiller = ouvertes.map((i) => ({ i, a: as.find((x) => x.id === i.astreinte_id) }))
    .filter(({ a }) => a && a.personne_id !== E.moi.id && peutGerer(a.unite_id))
    .sort((x, y) => new Date(x.i.depart) - new Date(y.i.depart));
  const blocSurv = aSurveiller.length ? `<section class="carte"><h2>Sorties en cours</h2>
    ${aSurveiller.map(({ i, a }) => { const h = dureeDepuis(i.depart), alerte = h >= seuil;
      return `<div class="sortie"${alerte ? ' style="background:color-mix(in srgb,var(--acc) 12%,transparent);padding:10px;border-radius:6px"' : ''}><div>
        <b>${esc(nomP(a.personne_id))}</b> — ${esc(nomU(a.unite_id))} · depuis le ${esc(fmt(i.depart))} (${esc(fmtH(h))})
        ${alerte ? `<div style="color:var(--acc);font-weight:500">Pas d’heure de retour depuis plus de ${seuil} h : appelez l’agent pour vous assurer qu’il est bien rentré, puis notez l’heure.</div>` : ''}
        ${i.commentaire_agent ? `<div class="mute petit">${esc(i.commentaire_agent)}</div>` : ''}</div>
        <div class="act"><button data-rentre="${i.id}">Noter le retour maintenant</button><a class="btn" href="#/semaine/${a.id}">Ouvrir</a></div></div>`; }).join('')}
    </section>` : '';

  const cartes = as.map((a) => {
    const r = calculer(a, inters.filter((i) => i.astreinte_id === a.id));
    const rep = reposEnCours(r, now);
    const courante = a.semaine_debut === semaines[1];
    if (!courante && !rep) return '';
    const enSortie = ouvertes.some((i) => i.astreinte_id === a.id);
    return `<a class="carte" style="display:block;text-decoration:none" href="#/semaine/${a.id}">
      <div class="mute petit">${esc(nomU(a.unite_id))} · ${esc(NIV[a.niveau || 'technique'])} · semaine du ${esc(fmtJ(a.semaine_debut))}</div>
      <h2 style="margin:2px 0">${esc(nomP(a.personne_id))}</h2>
      <div class="statut-repos ${rep || enSortie ? 'repos' : ''}">${enSortie ? 'En intervention' : rep ? `En repos jusqu’à ${esc(fmt(rep.reprise))}` : 'Disponible'}</div>
      <div class="mute petit">${r.totaux.nbSorties} sortie(s) · ${esc(fmtH(r.totaux.heures))} · ${a.statut === 'validee' ? 'semaine validée' : 'en cours'}</div></a>`;
  }).join('');
  const mesFutures = (await api.liste('astreintes', { eq: { personne_id: E.moi.id }, gte: { semaine_debut: semaines[1] }, order: 'semaine_debut' })).slice(0, 6);
  $('#vue').innerHTML = `<h1>Aujourd’hui</h1><p class="mute">Semaine d’astreinte du ${esc(fmtJ(v))} au ${esc(fmtJ(M.ajouterJours(v, 7)))}</p>
    ${blocMoi}${blocSurv}
    <div class="grille">${cartes || '<div class="carte mute">Aucune astreinte planifiée cette semaine dans vos unités.</div>'}</div>
    ${mesFutures.length ? `<div class="carte"><h2>Mes prochaines astreintes</h2>${mesFutures.map((a) => `<div><a href="#/semaine/${a.id}">${esc(fmtJ(a.semaine_debut))} — ${esc(nomU(a.unite_id))} (${esc(NIV_COURT[a.niveau || 'technique'])})</a></div>`).join('')}</div>` : ''}`;
  for (const b of document.querySelectorAll('[data-part]')) b.onclick = async () => {
    b.disabled = true;
    const com = $(`#com-part-${b.dataset.part}`)?.value.trim() || null;
    if (await tenter(() => api.inserer('interventions', { astreinte_id: b.dataset.part, depart: new Date().toISOString(), retour: null, commentaire_agent: com }), 'Départ enregistré. Bonne intervention.')) vueAccueil();
    else b.disabled = false;
  };
  for (const b of document.querySelectorAll('[data-rentre]')) b.onclick = async () => {
    b.disabled = true;
    const com = $(`#com-${b.dataset.rentre}`)?.value.trim();
    if (await noterRetour(b.dataset.rentre, com)) vueAccueil(); else b.disabled = false;
  };
  // rafraîchissement automatique de l'accueil (alertes de retour)
  clearTimeout(E.rafraich);
  E.rafraich = setTimeout(() => { if ((location.hash || '#/').split('?')[0] === '#/' || location.hash === '') vueAccueil(); }, 60000);
}

// ---------------------------------------------------------------- vues : planning
async function vuePlanning(params) {
  const us = unitesGerables();
  if (!us.length) return ($('#vue').innerHTML = '<p>Vous n’encadrez aucune unité.</p>');
  const uid = Number(params.get('u')) || us[0].id;
  const v = vendrediDe(new Date());
  const semaines = Array.from({ length: 17 }, (_, i) => M.ymd(M.ajouterJours(v, 7 * (i - 4))));
  const as = await api.liste('astreintes', { eq: { unite_id: uid }, gte: { semaine_debut: semaines[0] }, lte: { semaine_debut: semaines.at(-1) } });
  const agentsNiv = (niv) => E.affect.filter((a) => a.unite_id === uid && a.fait_astreinte && (a.niveau || 'technique') === niv)
    .map((a) => E.personnes.get(a.personne_id)).filter((p) => p?.actif).sort((a, b) => a.prenom.localeCompare(b.prenom));
  const unite = E.ref.unites.find((u) => u.id === uid);
  const NB = { encadrant: unite?.nb_encadrants ?? 1, technique: unite?.nb_techniques ?? 1 };
  const niveaux = ['encadrant', 'technique'].filter((n) => NB[n] > 0 || as.some((x) => x.niveau === n));
  const opts = (liste, sel, pris) => `<option value="">— personne —</option>` + liste.map((p) =>
    `<option value="${p.id}" ${p.id === sel ? 'selected' : ''} ${pris.includes(p.id) && p.id !== sel ? 'disabled' : ''}>${esc(nomP(p.id))}</option>`).join('')
    + (sel && !liste.some((p) => p.id === sel) ? `<option value="${sel}" selected>${esc(nomP(sel))}</option>` : '');
  const nbSel = (k, val) => `<label class="f" style="flex:0 0 220px">${k === 'nb_encadrants' ? 'Encadrants d’astreinte' : 'Agents d’astreinte technique'} par semaine<select data-nb="${k}">${[0, 1, 2, 3, 4].map((n) => `<option ${n === val ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  $('#vue').innerHTML = `<h1>Planning d’astreinte</h1>
    <div class="onglets">${us.map((u) => `<a href="#/planning?u=${u.id}" class="${u.id === uid ? 'on' : ''}">${esc(u.nom)}</a>`).join('')}</div>
    ${estAdmin() ? `<div class="ligne carte">${nbSel('nb_encadrants', NB.encadrant)}${nbSel('nb_techniques', NB.technique)}</div>` : ''}
    <div class="carte scroll"><table class="stack"><thead><tr><th>Semaine</th>${niveaux.map((n) => `<th>${NIV[n]}</th>`).join('')}<th>État</th><th></th></tr></thead><tbody>
    ${semaines.map((s) => {
      const liste = as.filter((x) => x.semaine_debut === s);
      const pris = liste.map((x) => x.personne_id);
      const cellule = (niv) => {
        const deCeNiveau = liste.filter((x) => (x.niveau || 'technique') === niv).sort((x, y) => nomP(x.personne_id).localeCompare(nomP(y.personne_id)));
        const places = Array.from({ length: Math.max(NB[niv], deCeNiveau.length) }, (_, k) => deCeNiveau[k] || null);
        return `<td><div class="ligne" style="gap:6px">${places.map((a, k) => `<select data-s="${s}" data-n="${niv}" data-a="${a?.id || ''}" ${a?.statut === 'validee' ? 'disabled' : ''} aria-label="${NIV[niv]} ${k + 1} semaine du ${esc(s)}">${opts(agentsNiv(niv), a?.personne_id, pris)}</select>`).join('') || '<span class="mute">—</span>'}</div></td>`;
      };
      const toutes = liste.length && liste.every((x) => x.statut === 'validee');
      return `<tr${s === M.ymd(v) ? ' style="background:var(--rest)"' : ''}><td>${esc(fmtJ(s))} → ${esc(fmtJ(M.ajouterJours(M.parseLocal(s), 7)))}</td>
        ${niveaux.map(cellule).join('')}
        <td>${liste.length ? (toutes ? '<span class="badge b-val">validée</span>' : liste.some((x) => x.statut === 'validee') ? '<span class="badge b-gris">en partie validée</span>' : '<span class="badge b-gris">planifiée</span>') : ''}</td>
        <td><div class="ligne" style="gap:6px">${liste.map((a) => `<a class="btn" href="#/semaine/${a.id}">${liste.length > 1 ? esc(E.personnes.get(a.personne_id)?.prenom || 'Ouvrir') : 'Ouvrir'}</a>`).join('')}</div></td></tr>`;
    }).join('')}</tbody></table></div>`;
  for (const sel of document.querySelectorAll('select[data-nb]')) sel.onchange = async () => {
    if (await tenter(() => api.maj('unites', { id: uid }, { [sel.dataset.nb]: Number(sel.value) }), 'Enregistré.')) { E.ref.unites = (await api.liste('unites')).sort((a, b) => a.id - b.id); vuePlanning(params); }
  };
  // Validation groupée des semaines terminées de l'unité
  const limite = M.ymd(M.ajouterJours(v, -7));   // semaines dont le vendredi de fin est passé
  const aValider = await api.liste('astreintes', { eq: { unite_id: uid, statut: 'planifiee' }, lte: { semaine_debut: limite } });
  if (aValider.length) {
    $('#vue').insertAdjacentHTML('beforeend', `<section class="carte"><h2>Semaines terminées à valider</h2>
      <p>${aValider.length} semaine(s) terminée(s) de ${esc(nomU(uid))} ne sont pas encore validées. Les bilans et l’export paie ne comptent que les semaines validées.</p>
      <p class="ligne"><button class="pri" id="valtout">Valider les semaines sans erreur</button></p><div id="valres"></div></section>`);
    $('#valtout').onclick = async (ev) => {
      const b = ev.currentTarget;
      if (b.dataset.conf !== '1') { b.dataset.conf = '1'; b.textContent = `Confirmer : figer ${aValider.length} semaine(s) au plus`; return; }
      b.disabled = true; b.textContent = 'Validation en cours…';
      const inters = await api.liste('interventions', { in: { astreinte_id: aValider.map((a) => a.id) } });
      let ok = 0; const refus = [];
      for (const a of aValider) {
        const lesSiennes = inters.filter((i) => i.astreinte_id === a.id);
        if (lesSiennes.some((i) => !i.retour)) { refus.push(a); continue; }
        const r = calculer(a, lesSiennes);
        const err = r.anomalies.filter((x) => x.niveau === 'erreur');
        if (err.length) { refus.push(a); continue; }
        if (await tenter(() => api.maj('astreintes', { id: a.id }, { statut: 'validee', resultat: JSON.parse(JSON.stringify(instantane(r))), regles_id: r.reglesId }))) ok++;
      }
      toast(`${ok} semaine(s) validée(s).`);
      $('#valres').innerHTML = refus.length ? `<p>À corriger avant validation (sortie en dehors des périodes d’astreinte, ou sortie sans heure de retour) :</p><ul>${refus.map((a) => `<li><a href="#/semaine/${a.id}">${esc(nomP(a.personne_id))} — semaine du ${esc(fmtJ(a.semaine_debut))}</a></li>`).join('')}</ul>` : '';
      b.textContent = 'Terminé';
    };
  }
  for (const sel of document.querySelectorAll('select[data-s]')) {
    sel.onchange = async () => {
      const id = sel.dataset.a, pid = sel.value;
      let ok;
      if (id && !pid) {
        const n = await api.liste('interventions', { eq: { astreinte_id: id } });
        if (n.length) { toast('Des sorties sont saisies sur cette semaine : supprimez-les d’abord.', true); return vuePlanning(params); }
        ok = await tenter(() => api.suppr('astreintes', { id }), 'Semaine libérée.');
      } else if (id) ok = await tenter(() => api.maj('astreintes', { id }, { personne_id: pid }), 'Planning mis à jour.');
      else if (pid) ok = await tenter(() => api.inserer('astreintes', { personne_id: pid, unite_id: uid, semaine_debut: sel.dataset.s, niveau: sel.dataset.n }), 'Astreinte planifiée.');
      vuePlanning(params);
    };
  }
}

// ---------------------------------------------------------------- vues : semaine
async function vueSemaine(id) {
  const a = (await api.liste('astreintes', { eq: { id } }))[0];
  if (!a) return ($('#vue').innerHTML = '<p>Semaine introuvable ou non autorisée.</p>');
  const inters = (await api.liste('interventions', { eq: { astreinte_id: id }, order: 'depart' }));
  const r = calculer(a, inters);
  const gere = peutGerer(a.unite_id), sienne = a.personne_id === E.moi.id;
  const modifiable = a.statut !== 'validee' || estAdmin();
  const peutSaisir = modifiable && (gere || sienne);
  const nomType = (tid) => E.ref.types_intervention.find((t) => t.id === tid)?.libelle;
  const nomSite = (i) => E.ref.sites.find((s) => s.id === i.site_id)?.nom || i.site_libre;
  const nomCommune = (cid) => E.ref.communes.find((c) => c.id === cid)?.nom;
  const erreurs = r.anomalies.filter((x) => x.niveau === 'erreur');
  const rep = reposEnCours(r);

  $('#vue').innerHTML = `
    <div class="mute">${esc(nomU(a.unite_id))} · semaine du ${esc(fmtJ(a.semaine_debut))} au ${esc(fmtJ(M.ajouterJours(M.parseLocal(a.semaine_debut), 7)))}</div>
    <h1>${esc(nomP(a.personne_id))} <span class="badge b-gris">${esc(NIV[a.niveau || 'technique'])}</span> ${a.statut === 'validee' ? '<span class="badge b-val">validée</span>' : ''}</h1>
    ${a.niveau === 'encadrant' ? '<p class="mute petit">Encadrant d’astreinte : notez ici les périodes de gestion (téléphone, supervision, coordination) quand elles deviennent longues ou contraignantes. Elles comptent pour les repos et le paiement comme une sortie.</p>' : ''}
    ${rep ? `<div class="statut-repos repos">En repos obligatoire jusqu’à ${esc(fmt(rep.reprise))}</div>` : ''}
    ${a.statut === 'validee' ? `<p class="mute petit">Validée par ${esc(nomP(a.valide_par))} le ${esc(fmt(a.valide_le))}</p>` : ''}
    <section class="carte">${frise(r)}</section>
    ${kpis(r.totaux)}
    ${r.anomalies.map((x) => `<div class="anom">${x.index != null ? `Sortie ${x.index + 1} : ` : ''}${esc(x.message)}</div>`).join('')}
    <section class="carte"><div class="ligne" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Sorties</h2>
      ${peutSaisir ? '<button class="pri" id="ajout" style="flex:none">Ajouter une sortie</button>' : ''}</div>
      <div id="form"></div>
      ${inters.map((i, n) => `<div class="sortie"><div>
          <b>${n + 1}. ${esc(fmt(i.depart))} → ${i.retour ? esc(fmt(i.retour)) : '<span style="color:var(--acc)">en cours</span>'}</b> <span class="mute">(${esc(fmtH(((i.retour ? new Date(i.retour) : new Date()) - new Date(i.depart)) / 36e5))}${i.retour ? '' : ' à ce jour'})</span>
          <div>${esc([nomType(i.type_id), nomSite(i), nomCommune(i.commune_id)].filter(Boolean).join(' · ') || 'Site et motif à compléter par l’encadrant')}</div>
          ${i.motif ? `<div class="mute">${esc(i.motif)}</div>` : ''}
          ${i.commentaire_agent ? `<div class="mute petit">Agent : ${esc(i.commentaire_agent)}</div>` : ''}</div>
        <div class="act">${peutSaisir && !i.retour ? `<button class="pri" data-ret="${i.id}">Noter le retour</button>` : ''}${peutSaisir ? `<button data-edit="${i.id}" aria-label="Modifier la sortie ${n + 1}">Modifier</button>${gere || i.saisi_par === E.moi.id ? `<button class="dang" data-del="${i.id}" aria-label="Supprimer la sortie ${n + 1}">✕</button>` : ''}` : ''}</div></div>`).join('') || '<p class="mute">Aucune sortie.</p>'}
    </section>
    <div class="ligne">
      ${gere && a.statut !== 'validee' ? `<button class="pri" id="valider" ${erreurs.length || inters.some((i) => !i.retour) ? 'disabled' : ''}>Valider la semaine</button>` : ''}
      ${estAdmin() && a.statut === 'validee' ? '<button id="rouvrir">Rouvrir la semaine</button>' : ''}
      ${gere ? `<a class="btn" href="#/planning?u=${a.unite_id}">Retour au planning</a>` : ''}
    </div>
    ${erreurs.length && gere ? '<p class="mute petit">Corrigez les erreurs avant de valider.</p>' : ''}
    ${inters.some((i) => !i.retour) && gere ? '<p class="mute petit">Une sortie est en cours : notez l’heure de retour avant de valider.</p>' : ''}`;

  const formulaire = (i = null) => {
    const defDep = i ? isoLocal(i.depart) : isoLocal(M.aHeure(M.ajouterJours(M.parseLocal(a.semaine_debut), 3), 22));
    const defRet = i?.retour ? isoLocal(i.retour) : i ? '' : isoLocal(M.aHeure(M.ajouterJours(M.parseLocal(a.semaine_debut), 4), 0));
    const ouverte = i && !i.retour;
    const typesG = ['abonne', 'technique'].map((c) => `<optgroup label="${c === 'abonne' ? 'Abonnés' : 'Technique'}">${E.ref.types_intervention.filter((t) => t.categorie === c && t.actif).map((t) => `<option value="${t.id}" ${i?.type_id === t.id ? 'selected' : ''}>${esc(t.libelle)}</option>`).join('')}</optgroup>`).join('');
    $('#form').innerHTML = `<form id="fs" class="carte" style="background:var(--rest)">
      <h3>${i ? 'Modifier la sortie' : 'Nouvelle sortie'}</h3>
      <div class="ligne"><label class="f">Départ du domicile<input type="datetime-local" id="dep" value="${defDep}" required></label>
      <label class="f">Retour au domicile<input type="datetime-local" id="ret" value="${defRet}" ${ouverte ? 'disabled' : 'required'}></label></div>
      <label class="c" style="margin-top:8px"><input type="checkbox" id="encours" ${ouverte ? 'checked' : ''}> Retour pas encore connu (sortie en cours)</label>
      ${gere ? `<div class="ligne" style="margin-top:10px"><label class="f">Commune<select id="com"><option value=""></option>${E.ref.communes.map((c) => `<option value="${c.id}" ${i?.commune_id === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></label>
        <label class="f">Site / ouvrage<select id="site"><option value=""></option>${E.ref.sites.filter((s) => s.actif).map((s) => `<option value="${s.id}" ${i?.site_id === s.id ? 'selected' : ''}>${esc(s.nom)}</option>`).join('')}</select></label>
        <label class="f">Autre lieu<input id="libre" value="${esc(i?.site_libre || '')}" placeholder="adresse, abonné…"></label></div>
        <div class="ligne" style="margin-top:10px"><label class="f">Type d’intervention<select id="type"><option value=""></option>${typesG}</select></label></div>
        <label class="f" style="margin-top:10px">Motif / compte rendu<textarea id="motif">${esc(i?.motif || '')}</textarea></label>` : ''}
      <label class="f" style="margin-top:10px">Commentaire de l’agent<textarea id="comag" ${gere && !sienne ? 'readonly' : ''}>${esc(i?.commentaire_agent || '')}</textarea></label>
      <p class="ligne"><button class="pri" type="submit">Enregistrer</button><button type="button" id="annul">Annuler</button></p></form>`;
    $('#annul').onclick = () => ($('#form').innerHTML = '');
    $('#fs').onsubmit = async (e) => {
      e.preventDefault();
      const ligne = { depart: new Date($('#dep').value).toISOString(), retour: $('#encours').checked || !$('#ret').value ? null : new Date($('#ret').value).toISOString() };
      if (!gere || sienne) ligne.commentaire_agent = $('#comag').value.trim() || null;
      if (gere) Object.assign(ligne, { commune_id: Number($('#com').value) || null, site_id: Number($('#site').value) || null,
        site_libre: $('#libre').value.trim() || null, type_id: Number($('#type').value) || null, motif: $('#motif').value.trim() || null });
      const ok = i ? await tenter(() => api.maj('interventions', { id: i.id }, ligne), 'Sortie modifiée.')
        : await tenter(() => api.inserer('interventions', { ...ligne, astreinte_id: a.id }), 'Sortie ajoutée.');
      if (ok) vueSemaine(id);
    };
    $('#encours').onchange = () => { $('#ret').disabled = $('#encours').checked; $('#ret').required = !$('#encours').checked; if (!$('#encours').checked && !$('#ret').value) $('#ret').value = isoLocal(new Date()); };
    $('#dep').focus();
  };
  $('#ajout')?.addEventListener('click', () => formulaire());
  for (const b of document.querySelectorAll('[data-edit]')) b.onclick = () => formulaire(inters.find((i) => i.id === b.dataset.edit));
  for (const b of document.querySelectorAll('[data-ret]')) b.onclick = async () => { b.disabled = true; if (await noterRetour(b.dataset.ret)) vueSemaine(id); else b.disabled = false; };
  for (const b of document.querySelectorAll('[data-del]')) b.onclick = async () => {
    if (b.dataset.conf !== '1') { b.dataset.conf = '1'; b.textContent = 'Confirmer ?'; return; }
    if (await tenter(() => api.suppr('interventions', { id: b.dataset.del }), 'Sortie supprimée.')) vueSemaine(id);
  };
  $('#valider')?.addEventListener('click', async (ev) => {
    const b = ev.currentTarget;
    if (b.dataset.conf !== '1') { b.dataset.conf = '1'; b.textContent = 'Confirmer la validation (la semaine sera figée)'; return; }
    if (await tenter(() => api.maj('astreintes', { id }, { statut: 'validee', resultat: JSON.parse(JSON.stringify(instantane(r))), regles_id: r.reglesId }), 'Semaine validée.')) vueSemaine(id);
  });
  $('#rouvrir')?.addEventListener('click', async () => {
    if (await tenter(() => api.maj('astreintes', { id }, { statut: 'planifiee', resultat: null }), 'Semaine rouverte.')) vueSemaine(id);
  });
}

// ---------------------------------------------------------------- vues : mes astreintes
async function vueMes() {
  const as = await api.liste('astreintes', { eq: { personne_id: E.moi.id }, order: 'semaine_debut', desc: true });
  $('#vue').innerHTML = `<h1>Mes astreintes</h1><div class="carte scroll"><table class="stack"><thead><tr><th>Semaine</th><th>Unité</th><th>Niveau</th><th>État</th><th class="n">Sorties</th><th class="n">Repos</th></tr></thead><tbody>
    ${as.map((a) => `<tr class="clic" data-go="${a.id}"><td><a href="#/semaine/${a.id}">${esc(fmtJ(a.semaine_debut))}</a></td><td>${esc(nomU(a.unite_id))}</td><td>${esc(NIV_COURT[a.niveau || 'technique'])}</td>
      <td>${a.statut === 'validee' ? '<span class="badge b-val">validée</span>' : '<span class="badge b-gris">en cours</span>'}</td>
      <td class="n">${a.resultat?.totaux?.nbSorties ?? ''}</td><td class="n">${a.resultat?.totaux?.nbRepos ?? ''}</td></tr>`).join('') || '<tr><td colspan="5" class="mute">Aucune astreinte.</td></tr>'}
    </tbody></table></div>`;
  for (const tr of document.querySelectorAll('tr[data-go]')) tr.onclick = () => (location.hash = '#/semaine/' + tr.dataset.go);
}

// ---------------------------------------------------------------- vues : bilans
const COUL = { jour: 'var(--c3)', nuit: 'var(--c2)', dimFerie: 'var(--c1)' };
const LIB = { jour: 'Jour', nuit: 'Nuit', dimFerie: 'Dimanche / férié' };
function camembert(parts) {
  const total = parts.reduce((s, p) => s + p.v, 0);
  if (!total) return '<p class="mute">Pas de données.</p>';
  let a0 = -Math.PI / 2, arcs = '';
  for (const p of parts.filter((x) => x.v)) {
    const a1 = a0 + (p.v / total) * 2 * Math.PI;
    if (p.v === total) arcs += `<circle cx="50" cy="50" r="45" fill="${p.c}"/>`;
    else arcs += `<path d="M50 50 L${50 + 45 * Math.cos(a0)} ${50 + 45 * Math.sin(a0)} A45 45 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${50 + 45 * Math.cos(a1)} ${50 + 45 * Math.sin(a1)}Z" fill="${p.c}"/>`;
    a0 = a1;
  }
  return `<div class="camembert"><svg viewBox="0 0 100 100" role="img" aria-label="Répartition">${arcs}<circle cx="50" cy="50" r="22" fill="var(--card)"/></svg>
    <div>${parts.map((p) => `<div class="leg" style="margin:4px 0"><span style="--c:${p.c}">${esc(p.l)} : <b>${p.v}</b> (${Math.round(p.v / total * 100)} %)</span></div>`).join('')}</div></div>`;
}
function barresEmpilees(lignes, cles) {
  const max = Math.max(1e-9, ...lignes.map((l) => cles.reduce((s, k) => s + l[k], 0)));
  return `<div class="leg">${cles.map((k) => `<span style="--c:${COUL[k]}">${LIB[k]}</span>`).join('')}</div><div class="barres">
    ${lignes.map((l) => { const t = cles.reduce((s, k) => s + l[k], 0);
      return `<div class="r"><span>${esc(l.label)}</span><div class="pile">${cles.map((k) => `<span style="width:${(l[k] / max * 100).toFixed(2)}%;background:${COUL[k]}" title="${LIB[k]} : ${fmtH(l[k])}"></span>`).join('')}</div><span class="n">${t ? esc(fmtH(t)) : ''}</span></div>`; }).join('')}</div>`;
}
async function vueBilans(params) {
  const annee = Number(params.get('a')) || new Date().getFullYear();
  const uSel = Number(params.get('u')) || 0;
  const nSel = params.get('n') || '';
  const us = unitesVisibles();
  let as = await api.liste('astreintes', { eq: { statut: 'validee' }, gte: { semaine_debut: `${annee - 1}-12-25` }, lte: { semaine_debut: `${annee}-12-31` } });
  as = as.filter((a) => (uSel ? a.unite_id === uSel : us.some((u) => u.id === a.unite_id)) && (!nSel || (a.niveau || 'technique') === nSel));
  const zero = () => ({ jour: 0, nuit: 0, dimFerie: 0, sorties: 0, repos: 0 });
  const parMois = MOIS.map((m) => ({ label: m, ...zero() }));
  const parAgent = new Map(), parUnite = new Map(), parType = new Map(), cas = { CAS_1: 0, CAS_2: 0, CAS_3: 0, CAS_4: 0, sans: 0 };
  const lignesCsv = new Map();
  for (const a of as) {
    const res = a.resultat || {};
    for (const i of res.interventions || []) {
      const d = new Date(i.debut); if (d.getFullYear() !== annee) continue;
      const mo = parMois[d.getMonth()], ag = parAgent.get(a.personne_id) || zero(), un = parUnite.get(a.unite_id) || zero();
      for (const k of ['jour', 'nuit', 'dimFerie']) { mo[k] += i.ventilation[k]; ag[k] += i.ventilation[k]; un[k] += i.ventilation[k]; }
      mo.sorties++; ag.sorties++; un.sorties++;
      parAgent.set(a.personne_id, ag); parUnite.set(a.unite_id, un);
      const tl = E.ref.types_intervention.find((t) => t.id === i.type_id)?.libelle || 'Non renseigné';
      parType.set(tl, (parType.get(tl) || 0) + 1);
      const niv = a.niveau || 'technique';
      const cle = `${a.personne_id}|${a.unite_id}|${niv}|${d.getMonth()}`;
      const c = lignesCsv.get(cle) || { p: a.personne_id, u: a.unite_id, n: niv, m: d.getMonth(), ...zero() };
      c.sorties++; for (const k of ['jour', 'nuit', 'dimFerie']) c[k] += i.ventilation[k]; lignesCsv.set(cle, c);
    }
    for (const f of res.fenetres || []) {
      if (!f.nbSorties || new Date(f.debut).getFullYear() !== annee) continue;
      if (f.cas) { cas[f.cas]++; const ag = parAgent.get(a.personne_id); if (ag) ag.repos++; parMois[new Date(f.debut).getMonth()].repos++; }
      else cas.sans++;
    }
  }
  const tot = parMois.reduce((t, m) => ({ jour: t.jour + m.jour, nuit: t.nuit + m.nuit, dimFerie: t.dimFerie + m.dimFerie, sorties: t.sorties + m.sorties, repos: t.repos + m.repos }), zero());
  const types = [...parType.entries()].sort((a, b) => b[1] - a[1]);
  const pal = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', '#3d6fb6', '#7a5cc9', '#2e9e8f', '#b3872e'];
  $('#vue').innerHTML = `<h1>Bilans ${annee}</h1>
    <div class="ligne carte"><label class="f">Année<select id="an">${[annee + 1, annee, annee - 1, annee - 2].map((y) => `<option ${y === annee ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <label class="f">Niveau<select id="niv"><option value="">Tous niveaux</option>${Object.entries(NIV).map(([k, l]) => `<option value="${k}" ${k === nSel ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Unité<select id="un"><option value="0">Toutes mes unités</option>${us.map((u) => `<option value="${u.id}" ${u.id === uSel ? 'selected' : ''}>${esc(u.nom)}</option>`).join('')}</select></label>
      <button id="csv" class="pri">Exporter pour la paie (CSV)</button></div>
    <p class="mute petit">Calculé à partir des semaines validées (${as.length}).</p>
    <div class="kpis">${[[tot.sorties, 'sorties'], [fmtH(tot.jour + tot.nuit + tot.dimFerie), 'heures'], [fmtH(tot.nuit), 'nuit'], [fmtH(tot.dimFerie), 'dimanche / férié'], [tot.repos, 'repos obligatoires']].map(([v, l]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>
    <div class="grille" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))">
      <section class="carte"><h2>Heures d’intervention par mois</h2>${barresEmpilees(parMois, ['jour', 'nuit', 'dimFerie'])}</section>
      <section class="carte"><h2>Repos déclenchés</h2>${camembert([{ l: 'Cas 1 — nuit > 4 h', v: cas.CAS_1, c: 'var(--c1)' }, { l: 'Cas 2 — repos < 7 h', v: cas.CAS_2, c: 'var(--c2)' }, { l: 'Cas 3 — 2e repos réduit', v: cas.CAS_3, c: 'var(--c4)' }, { l: 'Cas 4 — week-end', v: cas.CAS_4, c: '#3d6fb6' }, { l: 'Sorties sans repos', v: cas.sans, c: 'var(--c3)' }])}
        <p class="mute petit">Nombre de nuits ou week-ends avec au moins une sortie.</p></section>
      <section class="carte"><h2>Types d’intervention</h2>${camembert(types.slice(0, 7).map(([l, v], i) => ({ l, v, c: pal[i] })).concat(types.length > 7 ? [{ l: 'Autres', v: types.slice(7).reduce((s, x) => s + x[1], 0), c: '#999' }] : []))}</section>
      ${!uSel && us.length > 1 ? `<section class="carte"><h2>Par unité</h2>${barresEmpilees([...parUnite.entries()].map(([u, v]) => ({ label: nomU(u), ...v })), ['jour', 'nuit', 'dimFerie'])}</section>` : ''}
    </div>
    <section class="carte scroll"><h2>Par agent</h2><table class="stack"><thead><tr><th>Agent</th><th class="n">Sorties</th><th class="n">Jour</th><th class="n">Nuit</th><th class="n">Dim./férié</th><th class="n">Repos</th></tr></thead><tbody>
      ${[...parAgent.entries()].sort((a, b) => b[1].sorties - a[1].sorties).map(([p, v]) => `<tr><td>${esc(nomP(p))}</td><td class="n">${v.sorties}</td><td class="n">${fmtH(v.jour)}</td><td class="n">${fmtH(v.nuit)}</td><td class="n">${fmtH(v.dimFerie)}</td><td class="n">${v.repos}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">Aucune semaine validée.</td></tr>'}
    </tbody></table></section>`;
  const go = () => (location.hash = `#/bilans?a=${$('#an').value}&u=${$('#un').value}&n=${$('#niv').value}`);
  $('#niv').onchange = go;
  $('#an').onchange = go; $('#un').onchange = go;
  $('#csv').onclick = () => {
    const dec = (h) => (Math.round(h * 100) / 100).toString().replace('.', ',');
    const rows = [['Agent', 'Unité', 'Niveau', 'Mois', 'Sorties', 'Heures jour', 'Heures nuit', 'Heures dimanche/férié'].join(';')]
      .concat([...lignesCsv.values()].sort((x, y) => x.m - y.m || nomP(x.p).localeCompare(nomP(y.p)))
        .map((c) => [nomP(c.p), nomU(c.u), NIV_COURT[c.n], `${annee}-${String(c.m + 1).padStart(2, '0')}`, c.sorties, dec(c.jour), dec(c.nuit), dec(c.dimFerie)].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(';')));
    const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = `astreintes_${annee}${uSel ? '_' + nomU(uSel) : ''}.csv`; l.click();
    setTimeout(() => URL.revokeObjectURL(l.href), 1000);
  };
}

// ---------------------------------------------------------------- vues : administration
const ongletsAdmin = (on) => `<h1>Administration</h1><div class="onglets">${[['personnes', 'Personnes'], ['horaires', 'Horaires et régimes'], ['regles', 'Règles'], ['feries', 'Jours fériés'], ['referentiels', 'Sites et types']]
  .map(([k, l]) => `<a href="#/admin/${k}" class="${k === on ? 'on' : ''}">${l}</a>`).join('')}</div>`;

async function vueAdminPersonnes(params) {
  await chargerPersonnes();
  const sel = params.get('id');
  const q = (params.get('q') || '').toLowerCase();
  const ps = [...E.personnes.values()].filter((p) => !q || `${p.prenom} ${p.nom} ${p.email || ''}`.toLowerCase().includes(q));
  const p = sel === 'nouveau' ? { prenom: '', nom: '', email: '', role: 'agent', actif: true } : E.personnes.get(sel);
  const af = (pid) => E.affect.filter((a) => a.personne_id === pid);
  const form = p ? `<form id="fp" class="carte"><h2>${p.id ? esc(nomP(p.id)) : 'Nouvelle personne'}</h2>
    <div class="ligne"><label class="f">Prénom<input id="prenom" value="${esc(p.prenom)}" required></label><label class="f">Nom<input id="nom" value="${esc(p.nom)}"></label>
      <label class="f">Email<input id="email" type="email" value="${esc(p.email || '')}" placeholder="@paysvoironnais.com"></label></div>
    <div class="ligne" style="margin-top:10px"><label class="f">Rôle<select id="role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${p.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Profil horaire<select id="profil"><option value="">—</option>${E.ref.profils_horaires.map((x) => `<option value="${x.id}" ${p.profil_id === x.id ? 'selected' : ''}>${esc(x.code + ' — ' + x.nom)}</option>`).join('')}</select></label>
      <label class="f">Prise de poste spécifique<input type="time" id="hd" value="${hm(p.prise_poste_specifique)}"></label><label class="f">Fin de poste spécifique<input type="time" id="hf" value="${hm(p.fin_poste_specifique)}"></label></div>
    <h3 style="margin-top:14px">Unités</h3>
    <div class="scroll"><table><thead><tr><th>Unité</th><th>Fait l’astreinte</th><th>Niveau d’astreinte</th><th>Gère l’unité dans l’appli</th></tr></thead><tbody>
      ${E.ref.unites.map((u) => { const x = af(p.id).find((a) => a.unite_id === u.id); return `<tr><td>${esc(u.nom)}</td>
        <td><input type="checkbox" data-u="${u.id}" data-k="fait_astreinte" ${x?.fait_astreinte ? 'checked' : ''} aria-label="${esc(u.nom)} astreinte"></td>
        <td><select data-u="${u.id}" data-k="niveau" aria-label="${esc(u.nom)} niveau" style="min-width:170px">${Object.entries(NIV).map(([k, l]) => `<option value="${k}" ${(x?.niveau || 'technique') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        <td><input type="checkbox" data-u="${u.id}" data-k="est_encadrant" ${x?.est_encadrant ? 'checked' : ''} aria-label="${esc(u.nom)} gère"></td></tr>`; }).join('')}
    </tbody></table></div>
    <p class="mute petit">« Gère l’unité » donne le droit de planifier, saisir et valider pour cette unité (rôle Encadrant ou Administrateur requis).</p>
    <label class="c" style="margin-top:10px"><input type="checkbox" id="actif" ${p.actif ? 'checked' : ''}> Actif (décocher plutôt que supprimer : l’historique est conservé)</label>
    <p class="ligne"><button class="pri" type="submit">Enregistrer</button><a class="btn" href="#/admin/personnes">Fermer</a></p></form>` : '';
  $('#vue').innerHTML = ongletsAdmin('personnes') + form + `<div class="carte"><div class="ligne"><label class="f">Rechercher<input id="q" value="${esc(q)}"></label><a class="btn pri" href="#/admin/personnes?id=nouveau">Nouvelle personne</a></div>
    <div class="scroll" style="margin-top:10px"><table class="stack"><thead><tr><th>Nom</th><th>Rôle</th><th>Profil</th><th>Unités</th><th>Compte</th></tr></thead><tbody>
    ${ps.map((x) => `<tr class="clic" data-id="${x.id}" style="${x.actif ? '' : 'opacity:.5'}"><td><a href="#/admin/personnes?id=${x.id}">${esc(nomP(x.id))}</a><div class="mute petit">${esc(x.email || 'pas d’email')}</div></td>
      <td>${ROLES[x.role]}</td><td>${esc(E.ref.profils_horaires.find((y) => y.id === x.profil_id)?.code || '')}</td>
      <td>${af(x.id).map((a) => esc(E.ref.unites.find((u) => u.id === a.unite_id)?.code) + (a.niveau === 'encadrant' ? ' encadrant' : '') + (a.est_encadrant ? ' (gère)' : '')).join(', ')}</td>
      <td>${x.auth_user_id ? '<span class="badge b-ok">activé</span>' : '<span class="badge b-gris">jamais connecté</span>'}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  $('#q').onchange = () => (location.hash = '#/admin/personnes?q=' + encodeURIComponent($('#q').value));
  for (const tr of document.querySelectorAll('tr[data-id]')) tr.onclick = (e) => { if (!e.target.closest('a')) location.hash = '#/admin/personnes?id=' + tr.dataset.id; };
  $('#fp')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const hd = $('#hd').value, hf = $('#hf').value;
    if (!!hd !== !!hf) return toast('Renseignez les deux horaires spécifiques, ou aucun.', true);
    const ligne = { prenom: $('#prenom').value.trim(), nom: $('#nom').value.trim(), email: $('#email').value.trim().toLowerCase() || null, role: $('#role').value,
      profil_id: Number($('#profil').value) || null, prise_poste_specifique: hd || null, fin_poste_specifique: hf || null, actif: $('#actif').checked };
    const r = await tenter(() => (p.id ? api.maj('personnes', { id: p.id }, ligne).then((x) => x[0]) : api.inserer('personnes', ligne)));
    if (!r) return;
    const pid = p.id || r.id;
    const voulu = E.ref.unites.map((u) => ({ unite_id: u.id, fait_astreinte: $(`[data-u="${u.id}"][data-k=fait_astreinte]`).checked, est_encadrant: $(`[data-u="${u.id}"][data-k=est_encadrant]`).checked, niveau: $(`[data-u="${u.id}"][data-k=niveau]`).value }));
    for (const v of voulu) {
      const x = af(pid).find((a) => a.unite_id === v.unite_id);
      const garde = v.fait_astreinte || v.est_encadrant;
      if (x && !garde) await tenter(() => api.suppr('affectations', { personne_id: pid, unite_id: v.unite_id }));
      else if (x && (x.fait_astreinte !== v.fait_astreinte || x.est_encadrant !== v.est_encadrant || x.niveau !== v.niveau)) await tenter(() => api.maj('affectations', { personne_id: pid, unite_id: v.unite_id }, { fait_astreinte: v.fait_astreinte, est_encadrant: v.est_encadrant, niveau: v.niveau }));
      else if (!x && garde) await tenter(() => api.inserer('affectations', { personne_id: pid, ...v }));
    }
    toast('Fiche enregistrée.');
    location.hash = '#/admin/personnes?id=' + pid; vueAdminPersonnes(new URLSearchParams('id=' + pid));
  });
}

async function vueAdminHoraires(params) {
  const annee = Number(params.get('a')) || new Date().getFullYear();
  const per = E.ref.periodes_regime.filter((p) => p.au >= `${annee}-01-01` && p.du <= `${annee}-12-31`).sort((a, b) => (a.du < b.du ? -1 : 1));
  const R = [...E.ref.regimes].sort((a, b) => a.ordre - b.ordre);
  const nomR = (id) => R.find((r) => r.id === id)?.nom;
  $('#vue').innerHTML = ongletsAdmin('horaires') + `
    <section class="carte scroll"><h2>Horaires de poste par profil et par régime</h2><table><thead><tr><th>Profil</th>${R.map((r) => `<th>${esc(r.nom)}</th>`).join('')}</tr></thead><tbody>
      ${E.ref.profils_horaires.map((p) => `<tr><td>${esc(p.code + ' — ' + p.nom)}</td>${R.map((r) => { const h = E.ref.horaires_profil.find((x) => x.profil_id === p.id && x.regime_id === r.id);
        const champ = (c, lib) => `<label class="f petit">${lib}<input type="time" data-p="${p.id}" data-r="${r.id}" data-c="${c}" value="${hm(h?.[c])}" aria-label="${lib} ${esc(p.code)} ${esc(r.nom)}"></label>`;
        return `<td><div class="ligne" style="flex-wrap:nowrap">${champ('prise_poste', 'Prise')}${champ('fin_poste', 'Fin')}</div>
          <div class="ligne" style="flex-wrap:nowrap;margin-top:6px">${champ('pause_debut', 'Pause de')}${champ('pause_fin', 'à')}</div></td>`; }).join('')}</tr>`).join('')}
      <tr><td><b>Prise d’astreinte du vendredi</b></td>${R.map((r) => `<td><input type="time" data-reg="${r.id}" value="${hm(r.prise_astreinte_vendredi)}" aria-label="prise astreinte ${esc(r.nom)}"></td>`).join('')}</tr>
    </tbody></table><p class="mute petit">Pause déjeuner : laissez vide si le profil n’en a pas (journée continue). Une sortie pendant la pause est une sortie d’astreinte : payée, sans effet sur les repos. Chaque modification est enregistrée immédiatement et tracée dans le journal.</p></section>
    <section class="carte"><div class="ligne" style="justify-content:space-between"><h2 style="margin:0">Calendrier des régimes ${annee}</h2>
      <label class="f" style="flex:0 0 120px">Année<select id="an">${[annee - 1, annee, annee + 1].map((y) => `<option ${y === annee ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div>
      <table class="stack"><thead><tr><th>Du</th><th>Au</th><th>Régime</th><th></th></tr></thead><tbody>
      ${per.map((p) => `<tr><td>${esc(fmtJ(p.du))}</td><td>${esc(fmtJ(p.au))}</td><td>${esc(nomR(p.regime_id))}</td><td><button class="dang" data-delp="${p.id}">Supprimer</button></td></tr>`).join('') || '<tr><td colspan="4" class="mute">Aucune période : le régime classique s’applique.</td></tr>'}
      </tbody></table>
      <form id="fper" class="ligne" style="margin-top:12px"><label class="f">Du<input type="date" id="du" required></label><label class="f">Au<input type="date" id="au" required></label>
        <label class="f">Régime<select id="reg">${R.map((r) => `<option value="${r.id}">${esc(r.nom)}</option>`).join('')}</select></label><button class="pri">Ajouter la période</button></form>
      <p class="mute petit">Les jours sans période suivent le régime classique. Une alerte canicule : ajoutez une période « Été rouge » sur les dates concernées.</p></section>`;
  for (const i of document.querySelectorAll('input[data-p]')) i.onchange = async () => {
    const eq = { profil_id: Number(i.dataset.p), regime_id: Number(i.dataset.r) };
    const existe = E.ref.horaires_profil.find((x) => x.profil_id === eq.profil_id && x.regime_id === eq.regime_id);
    const v = (c) => $(`input[data-p="${i.dataset.p}"][data-r="${i.dataset.r}"][data-c="${c}"]`).value || null;
    const val = { prise_poste: v('prise_poste'), fin_poste: v('fin_poste'), pause_debut: v('pause_debut'), pause_fin: v('pause_fin') };
    if (!val.prise_poste || !val.fin_poste) return;
    if (!!val.pause_debut !== !!val.pause_fin) return;   // attendre les deux heures de pause
    if (val.pause_debut && !(val.prise_poste < val.pause_debut && val.pause_debut < val.pause_fin && val.pause_fin < val.fin_poste))
      return toast('La pause doit être comprise entre la prise et la fin de poste.', true);
    const r = await tenter(() => (existe ? api.maj('horaires_profil', eq, val) : api.inserer('horaires_profil', { ...eq, ...val })), 'Horaire enregistré.');
    if (r) E.ref.horaires_profil = await api.liste('horaires_profil');
  };
  for (const i of document.querySelectorAll('input[data-reg]')) i.onchange = async () => {
    if (await tenter(() => api.maj('regimes', { id: Number(i.dataset.reg) }, { prise_astreinte_vendredi: i.value }), 'Heure enregistrée.')) E.ref.regimes = await api.liste('regimes');
  };
  for (const b of document.querySelectorAll('[data-delp]')) b.onclick = async () => {
    if (await tenter(() => api.suppr('periodes_regime', { id: Number(b.dataset.delp) }), 'Période supprimée.')) { E.ref.periodes_regime = await api.liste('periodes_regime'); vueAdminHoraires(params); }
  };
  $('#an').onchange = () => (location.hash = '#/admin/horaires?a=' + $('#an').value);
  $('#fper').onsubmit = async (e) => {
    e.preventDefault();
    if ($('#au').value < $('#du').value) return toast('La date de fin est avant la date de début.', true);
    if (await tenter(() => api.inserer('periodes_regime', { du: $('#du').value, au: $('#au').value, regime_id: Number($('#reg').value) }), 'Période ajoutée.')) {
      E.ref.periodes_regime = await api.liste('periodes_regime'); vueAdminHoraires(params);
    }
  };
}

const LIB_PARAMS = {
  nuitDebut: 'Début de la plage de nuit (heure)', nuitFin: 'Fin de la plage de nuit (heure)', seuilNuitHeures: 'Cas 1 : seuil d’heures de nuit cumulées',
  seuilNuitStrict: 'Cas 1 : strictement supérieur au seuil', reposMinHeures: 'Cas 2 : repos continu minimal (h)', reposReduitMaxHeures: 'Cas 3 : repos réduit si inférieur à (h)',
  nbReposReduitsDeclencheur: 'Cas 3 : déclenché à la N-ième occurrence', reposCompensateurHeures: 'Durée du repos cas 1 à 3 (h)', rhcHeures: 'Cas 4 : repos hebdomadaire continu exigé (h)',
  reposHebdoHeures: 'Durée du repos cas 4 (h)', alerteRetourHeures: 'Alerte si pas d’heure de retour après (h)', ferieCommeWeekend: 'Férié en semaine traité comme un week-end', lundiPentecoteFerie: 'Lundi de Pentecôte férié',
};
async function vueAdminRegles() {
  const v = E.ref.regles_versions[0];
  const p = { ...M.PARAMS_DEFAUT, ...(v?.params || {}) };
  $('#vue').innerHTML = ongletsAdmin('regles') + `<form id="fr" class="carte"><h2>Nouvelle version des règles</h2>
    <p class="mute">Une nouvelle version s’applique aux semaines qui commencent à partir de sa date d’effet. Les semaines déjà validées gardent leur calcul.</p>
    <div class="grille">${Object.entries(LIB_PARAMS).map(([k, l]) => typeof M.PARAMS_DEFAUT[k] === 'boolean'
      ? `<label class="c"><input type="checkbox" data-k="${k}" ${p[k] ? 'checked' : ''}>${esc(l)}</label>`
      : `<label class="f">${esc(l)}<input type="number" step="0.25" min="0" data-k="${k}" value="${p[k]}"></label>`).join('')}</div>
    <div class="ligne" style="margin-top:12px"><label class="f">Date d’effet<input type="date" id="de" required></label><label class="f" style="flex:3 1 300px">Commentaire<input id="com" placeholder="ex. note de service du …"></label><button class="pri">Créer la version</button></div></form>
    <section class="carte scroll"><h2>Historique</h2><table class="stack"><thead><tr><th>Date d’effet</th><th>Commentaire</th><th>Paramètres modifiés</th></tr></thead><tbody>
    ${E.ref.regles_versions.map((x, i) => { const prev = E.ref.regles_versions[i + 1]?.params || M.PARAMS_DEFAUT;
      const diff = Object.keys(x.params).filter((k) => x.params[k] !== prev[k]).map((k) => `${LIB_PARAMS[k] || k} : ${x.params[k]}`);
      return `<tr><td>${esc(fmtJ(x.date_effet))}</td><td>${esc(x.commentaire || '')}</td><td class="petit">${esc(diff.join(' · ') || (i === E.ref.regles_versions.length - 1 ? 'version initiale' : 'aucun'))}</td></tr>`; }).join('')}
    </tbody></table></section>`;
  $('#fr').onsubmit = async (e) => {
    e.preventDefault();
    const params = {};
    for (const el of document.querySelectorAll('[data-k]')) params[el.dataset.k] = el.type === 'checkbox' ? el.checked : Number(el.value);
    if (await tenter(() => api.inserer('regles_versions', { date_effet: $('#de').value, params, commentaire: $('#com').value.trim() || null, cree_par: E.moi.id }), 'Nouvelle version créée.')) {
      E.ref.regles_versions = (await api.liste('regles_versions')).sort((a, b) => (a.date_effet < b.date_effet ? 1 : -1)); vueAdminRegles();
    }
  };
}

async function vueAdminFeries(params) {
  const annee = Number(params.get('a')) || new Date().getFullYear();
  const fs = E.ref.jours_feries.filter((f) => f.jour.startsWith(String(annee))).sort((a, b) => (a.jour < b.jour ? -1 : 1));
  $('#vue').innerHTML = ongletsAdmin('feries') + `<section class="carte"><div class="ligne" style="justify-content:space-between"><h2 style="margin:0">Jours fériés ${annee}</h2>
    <label class="f" style="flex:0 0 120px">Année<select id="an">${[annee - 1, annee, annee + 1, annee + 2].map((y) => `<option ${y === annee ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div>
    <table class="stack"><thead><tr><th>Date</th><th>Nom</th><th>Origine</th><th></th></tr></thead><tbody>
    ${fs.map((f) => `<tr><td>${esc(new Date(f.jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</td><td>${esc(f.nom)}</td><td>${f.source === 'auto' ? 'calculé' : 'ajouté'}</td><td><button class="dang" data-del="${f.jour}">Supprimer</button></td></tr>`).join('')}
    </tbody></table>
    ${fs.length ? '' : `<p><button class="pri" id="gen">Générer les fériés ${annee}</button></p>`}
    <form id="ff" class="ligne" style="margin-top:12px"><label class="f">Date<input type="date" id="j" required></label><label class="f">Nom<input id="n" required placeholder="ex. pont exceptionnel"></label><button class="pri">Ajouter</button></form></section>`;
  const recharger = async () => { E.ref.jours_feries = await api.liste('jours_feries'); E.ref.feries = new Set(E.ref.jours_feries.map((f) => f.jour)); vueAdminFeries(params); };
  $('#an').onchange = () => (location.hash = '#/admin/feries?a=' + $('#an').value);
  $('#gen')?.addEventListener('click', async () => { if (await tenter(() => api.rpc('generer_feries', { annee }), 'Fériés générés.')) recharger(); });
  for (const b of document.querySelectorAll('[data-del]')) b.onclick = async () => { if (await tenter(() => api.suppr('jours_feries', { jour: b.dataset.del }), 'Supprimé.')) recharger(); };
  $('#ff').onsubmit = async (e) => { e.preventDefault(); if (await tenter(() => api.inserer('jours_feries', { jour: $('#j').value, nom: $('#n').value.trim(), source: 'manuel' }), 'Ajouté.')) recharger(); };
}

async function vueAdminReferentiels(params) {
  const t = params.get('t') || 'sites';
  const conf = { sites: ['Sites / ouvrages', 'nom'], communes: ['Communes', 'nom'], types_intervention: ['Types d’intervention', 'libelle'] }[t];
  const lignes = [...E.ref[t]].sort((a, b) => (a.categorie || '').localeCompare(b.categorie || '') || a[conf[1]].localeCompare(b[conf[1]]));
  $('#vue').innerHTML = ongletsAdmin('referentiels') + `<div class="onglets">${[['sites', 'Sites'], ['communes', 'Communes'], ['types_intervention', 'Types']].map(([k, l]) => `<a href="#/admin/referentiels?t=${k}" class="${k === t ? 'on' : ''}">${l}</a>`).join('')}</div>
    <section class="carte"><h2>${conf[0]}</h2>
    <form id="fa" class="ligne">${t === 'types_intervention' ? '<label class="f" style="flex:0 0 160px">Catégorie<select id="cat"><option value="abonne">Abonnés</option><option value="technique">Technique</option></select></label>' : ''}
      <label class="f">Nouveau<input id="lib" required></label><button class="pri">Ajouter</button></form>
    <div class="scroll" style="margin-top:12px"><table><thead><tr>${t === 'types_intervention' ? '<th>Catégorie</th>' : ''}<th>Libellé</th><th>Actif</th></tr></thead><tbody>
    ${lignes.map((x) => `<tr>${t === 'types_intervention' ? `<td>${x.categorie === 'abonne' ? 'Abonnés' : 'Technique'}</td>` : ''}<td>${esc(x[conf[1]])}</td><td><input type="checkbox" data-id="${x.id}" ${x.actif ? 'checked' : ''} aria-label="actif ${esc(x[conf[1]])}"></td></tr>`).join('')}
    </tbody></table></div><p class="mute petit">Décochez « Actif » pour retirer un élément des listes de saisie sans perdre l’historique.</p></section>`;
  const recharger = async () => { E.ref[t] = await api.liste(t); vueAdminReferentiels(params); };
  for (const c of document.querySelectorAll('[data-id]')) c.onchange = async () => { if (await tenter(() => api.maj(t, { id: Number(c.dataset.id) }, { actif: c.checked }), 'Enregistré.')) E.ref[t] = await api.liste(t); };
  $('#fa').onsubmit = async (e) => {
    e.preventDefault();
    const ligne = { [conf[1]]: $('#lib').value.trim() };
    if (t === 'types_intervention') ligne.categorie = $('#cat').value;
    if (await tenter(() => api.inserer(t, ligne), 'Ajouté.')) recharger();
  };
}

// ---------------------------------------------------------------- routeur
const ROUTES = [
  { re: /^#\/?$/, vue: vueAccueil, nav: 'Aujourd’hui', lien: '#/' },
  { re: /^#\/planning/, vue: vuePlanning, nav: 'Planning', lien: '#/planning', si: () => unitesGerables().length > 0 },
  { re: /^#\/semaine\/([\w-]+)/, vue: (p, m) => vueSemaine(m[1]) },
  { re: /^#\/mes/, vue: vueMes, nav: 'Mes astreintes', lien: '#/mes' },
  { re: /^#\/mot-de-passe/, vue: vueMotDePasse },
  { re: /^#\/bilans/, vue: vueBilans, nav: 'Bilans', lien: '#/bilans', si: () => role() !== 'agent' },
  { re: /^#\/admin\/horaires/, vue: vueAdminHoraires, si: estAdmin },
  { re: /^#\/admin\/regles/, vue: vueAdminRegles, si: estAdmin },
  { re: /^#\/admin\/feries/, vue: vueAdminFeries, si: estAdmin },
  { re: /^#\/admin\/referentiels/, vue: vueAdminReferentiels, si: estAdmin },
  { re: /^#\/admin/, vue: vueAdminPersonnes, nav: 'Administration', lien: '#/admin/personnes', si: estAdmin },
];
async function router() {
  const h = location.hash || '#/';
  const [chemin, qs] = h.split('?');
  const r = ROUTES.find((x) => x.re.test(chemin) && (!x.si || x.si())) || ROUTES[0];
  $('#nav').innerHTML = ROUTES.filter((x) => x.nav && (!x.si || x.si())).map((x) => `<a href="${x.lien}" class="${x === r || (x.lien.startsWith('#/admin') && chemin.startsWith('#/admin')) ? 'on' : ''}">${x.nav}</a>`).join('');
  $('#vue').innerHTML = '<p class="mute">Chargement…</p>';
  try { await r.vue(new URLSearchParams(qs || ''), chemin.match(r.re)); }
  catch (e) { console.error(e); $('#vue').innerHTML = `<div class="anom">Erreur : ${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
}

async function demarrer() {
  try {
    E.session = await api.session();
    if (!E.session) return vueConnexion();
    await chargerTout();
    if (!E.moi) { await api.deconnexion(); return vueConnexion('Votre compte n’est pas enregistré ou a été désactivé. Contactez un administrateur.'); }
    $('#qui').innerHTML = `<span>${esc(nomP(E.moi.id))} · ${esc(ROLES[role()])}</span><a class="btn" href="#/mot-de-passe" style="min-height:36px;border-color:#555;background:transparent;color:inherit">Mot de passe</a><button id="deco">Déconnexion</button>`;
    $('#deco').onclick = async () => { await api.deconnexion(); location.hash = ''; location.reload(); };
    window.onhashchange = router;
    router();
  } catch (e) { console.error(e); $('#vue').innerHTML = `<div class="anom">Impossible de se connecter au serveur : ${esc(e.message)}</div>`; }
}
demarrer();
