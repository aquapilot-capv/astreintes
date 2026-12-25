// Application « Repos d'astreinte » — vues et logique d'écran
import { api } from './api.js';
import * as M from '../src/moteur.js';

// ---------------------------------------------------------------- utilitaires
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtJ = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtHeure = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fmtL = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtH = (h) => { const m = Math.round((h || 0) * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const isoLocal = (d) => new Date(d).toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T');
const hm = (t) => (t || '').slice(0, 5);
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const NIV = { encadrant: 'Encadrant d’astreinte', technique: 'Astreinte technique' };
const NIV_COURT = { encadrant: 'encadrant', technique: 'technique' };
const ROLES = { admin: 'Administrateur', encadrant: 'Encadrant', paie: 'Direction / Paie / RH', agent: 'Agent' };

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
const estDirection = () => !!E.moi?.recoit_escalade;
const peutGerer = (uniteId) => estAdmin() || (role() === 'encadrant' && E.affect.some((a) => a.personne_id === E.moi.id && a.unite_id === uniteId && a.est_encadrant));
const unitesGerables = () => E.ref.unites.filter((u) => peutGerer(u.id));
const unitesVisibles = () => (['admin', 'paie'].includes(role()) ? E.ref.unites : unitesGerables());
const nomP = (id) => { const p = E.personnes.get(id); return p ? `${p.prenom} ${p.nom || ''}`.trim() : '—'; };
const nomU = (id) => E.ref.unites.find((u) => u.id === id)?.nom || '—';
const coulU = (id) => E.ref.unites.find((u) => u.id === id)?.couleur || '#5c6066';
const posteDe = (a) => E.ref.postes.find((p) => p.id === a.poste_id);
const libPoste = (a) => posteDe(a)?.libelle || NIV[a.niveau || 'technique'];
const DOMAINES = { AEP: 'Eau potable', EU: 'Assainissement' };
const libSite = (st) => st ? [st.nom?.toLowerCase().startsWith((st.categorie || '~').toLowerCase()) ? null : st.categorie, st.secteur, st.nom].filter(Boolean).join(' · ') : '';
const pastille = (uid, txt) => `<span class="pastille" style="--u:${coulU(uid)}">${esc(txt ?? nomU(uid))}</span>`;

async function chargerTout() {
  const uid = E.session.user.id;
  E.moi = (await api.liste('personnes', { eq: { auth_user_id: uid } }))[0] || null;
  if (!E.moi) return;
  const tables = ['unites', 'postes', 'regimes', 'periodes_regime', 'profils_horaires', 'horaires_profil', 'jours_feries', 'regles_versions', 'communes', 'sites', 'types_intervention'];
  const res = await Promise.all(tables.map((t) => api.liste(t)));
  tables.forEach((t, i) => (E.ref[t] = res[i]));
  E.ref.unites.sort((a, b) => a.id - b.id);
  E.ref.postes.sort((a, b) => a.ordre - b.ordre);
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
    const badge = !f.interventions.length ? '<span class="badge b-gris">aucune intervention</span>'
      : f.cas ? `<span class="badge b-cas">${esc(f.cas.libelle.split(' — ')[0])} · ${f.dureeRepos} h</span>` : '<span class="badge b-ok">reprise normale</span>';
    const jourNom = f.debut.toLocaleDateString('fr-FR', { weekday: 'long' });
    const titre = f.type === 'weekend' ? 'Week-end' : f.type === 'pause' ? `Pause déjeuner du ${jourNom}` : `Nuit du ${jourNom}`;
    return `<div class="row"><div class="lab"><b>${esc(titre)}${f.ferie ? ' · férié' : ''}</b><span>${esc(fmt(f.debut))} → ${esc(fmt(f.fin))}</span></div>
      <div class="bar">${nuits}${retard}${sorties}</div>
      <div class="res">${badge}<div>Reprise : <b>${esc(fmt(f.reprise))}</b></div></div></div>`;
  }).join('');
}
const kpis = (t) => `<div class="kpis">${[[t.nbSorties, 'interventions'], [fmtH(t.heures), 'heures'], [fmtH(t.jour), 'jour'], [fmtH(t.nuit), 'nuit'], [fmtH(t.dimFerie), 'dimanche / férié'], [t.nbRepos, 'repos obligatoires']]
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
  const CLE_VU = 'retours-confirmes';
  const vus = (() => { try { return JSON.parse(localStorage.getItem(CLE_VU)) || []; } catch { return []; } })();
  const estimes = inters.filter((i) => {
    const a = as.find((x) => x.id === i.astreinte_id);
    return a && a.personne_id === E.moi.id && a.statut !== 'validee' && i.retour && i.retour_par && i.retour_par !== E.moi.id
      && Date.now() - new Date(i.retour).getTime() < 12 * 3600000 && !vus.includes(i.id);
  });

  // Mon astreinte en cours : départ / retour en un geste
  const miennes = as.filter((a) => a.personne_id === E.moi.id && a.statut !== 'validee'
    && (a.semaine_debut === semaines[1] || ouvertes.some((i) => i.astreinte_id === a.id)));
  const blocMoi = miennes.map((a) => {
    const o = ouvertes.find((i) => i.astreinte_id === a.id);
    const enc = a.niveau === 'encadrant';
    const terrain = !enc || o?.sur_place === true;
    return o ? `<section class="carte" style="border:2px solid var(--acc)"><h2>${terrain ? 'Intervention en cours' : 'Gestion en cours'}</h2>
        <div class="statut-repos repos">Partie le ${esc(fmt(o.depart))} · depuis ${esc(fmtH(dureeDepuis(o.depart)))}</div>
        ${o.confirme_le ? `<div class="mute petit">Toujours ${enc ? 'en gestion' : 'en intervention'} confirmé à ${esc(fmtHeure(o.confirme_le))}</div>` : ''}
        ${o.prochain_rappel && new Date(o.prochain_rappel) > now ? `<div class="mute petit">Prochain rappel vers ${esc(fmtHeure(o.prochain_rappel))} si vous n’avez pas noté votre retour.</div>` : ''}
        <label class="f">Commentaire (facultatif)<textarea id="com-${o.id}">${esc(o.commentaire_agent || '')}</textarea></label>
        <p class="ligne" style="gap:8px"><button class="pri" data-rentre="${o.id}" style="font-size:18px;min-height:56px">${terrain ? 'Je suis rentré(e) chez moi' : 'J’ai terminé'}</button>
          <button data-confirme="${o.id}" style="min-height:56px">${enc ? 'Toujours en gestion' : 'Toujours en intervention'} (+${seuil} h)</button></p></section>`
      : `<section class="carte" style="border-left:6px solid ${coulU(a.unite_id)}"><h2>${esc(libPoste(a))} — ${esc(nomU(a.unite_id))}</h2>
        <label class="f">Commentaire (facultatif)<input id="com-part-${a.id}" placeholder="ex. appel supervision, PR Volouise"></label>
        ${enc ? `<p class="ligne" style="gap:8px"><button class="pri" data-part="${a.id}" data-terrain="1" style="font-size:18px;min-height:56px">Je pars sur le terrain</button>
          <button data-part="${a.id}" data-terrain="0" style="font-size:18px;min-height:56px">Je gère à distance</button></p>
        <p class="mute petit">Sur le terrain : réenclenchement, apport d’ATU ou de plans, ravitaillement de l’équipe… À distance : téléphone, supervision, coordination devenue longue ou contraignante. L’heure de début est notée maintenant.</p></section>`
        : `<p><button class="pri" data-part="${a.id}" style="font-size:18px;min-height:56px">Je pars en intervention</button></p>
        <p class="mute petit">L’heure de départ est notée maintenant. Vous noterez l’heure de retour en rentrant.</p></section>`}`;
  }).join('') + estimes.map((i) => `<section class="carte" style="border:2px solid var(--acc)"><h2>Votre retour a été noté par ${esc(nomP(i.retour_par))}</h2>
      <p>Intervention partie le ${esc(fmt(i.depart))} · retour estimé à <b>${esc(fmtHeure(i.retour))}</b>.</p>
      <p class="mute petit">Si vous êtes rentré(e) plus tard, notez votre heure réelle : c’est elle qui compte.</p>
      <p class="ligne" style="gap:8px"><button class="pri" data-reel="${i.id}" style="min-height:56px">Je suis rentré(e) maintenant</button>
        <a class="btn" href="#/semaine/${i.astreinte_id}" style="min-height:56px">Corriger l’heure</a>
        <button data-ok="${i.id}" style="min-height:56px">L’heure est juste</button></p></section>`).join('');

  // Interventions en cours des agents que je gère
  const aSurveiller = ouvertes.map((i) => ({ i, a: as.find((x) => x.id === i.astreinte_id) }))
    .filter(({ a }) => a && a.personne_id !== E.moi.id && (peutGerer(a.unite_id) || estDirection()))
    .sort((x, y) => new Date(x.i.depart) - new Date(y.i.depart));
  const blocSurv = aSurveiller.length ? `<section class="carte"><h2>Interventions en cours</h2>
    ${aSurveiller.map(({ i, a }) => { const h = dureeDepuis(i.depart), alerte = dureeDepuis(i.confirme_le || i.depart) >= seuil;
      return `<div class="sortie"${alerte ? ' style="background:color-mix(in srgb,var(--acc) 12%,transparent);padding:10px;border-radius:6px"' : ''}><div>
        <b>${esc(nomP(a.personne_id))}</b> — ${esc(nomU(a.unite_id))} · depuis le ${esc(fmt(i.depart))} (${esc(fmtH(h))})
        ${i.confirme_le ? `<div class="mute petit">L’agent a confirmé être toujours en intervention à ${esc(fmtHeure(i.confirme_le))}</div>` : ''}
        ${alerte ? `<div style="color:var(--acc);font-weight:500">Ni retour ni confirmation depuis plus de ${seuil} h : appelez l’agent pour vous assurer que tout va bien, puis notez l’heure de retour.</div>` : ''}
        ${i.prise_par ? `<div class="petit" style="font-weight:500">✔ Pris en charge par ${esc(i.prise_par === E.moi.id ? 'vous' : nomP(i.prise_par))} à ${esc(fmtHeure(i.prise_le))}</div>`
          : i.escalade_le ? `<div class="petit" style="color:var(--acc);font-weight:500">⚠ Escaladé à la direction à ${esc(fmtHeure(i.escalade_le))}</div>` : ''}
        ${i.commentaire_agent ? `<div class="mute petit">${esc(i.commentaire_agent)}</div>` : ''}</div>
        <div class="act">${i.alerte_le && !i.prise_par ? `<button class="pri" data-prendre="${i.id}">Je m’en occupe</button>` : ''}
          ${peutGerer(a.unite_id) ? `<button data-rentre="${i.id}">Noter le retour maintenant</button>` : ''}<a class="btn" href="#/semaine/${a.id}">Ouvrir</a></div></div>`; }).join('')}
    </section>` : '';

  // Équipe d'astreinte de la semaine (unités qui travaillent avec les miennes)
  let equipe = [];
  try { equipe = (await api.rpc('equipe_astreinte', { vendredi: semaines[1] })) || []; } catch (e) { console.warn(e); }
  const parUnite = new Map();
  for (const x of equipe) { if (!parUnite.has(x.unite_id)) parUnite.set(x.unite_id, []); parUnite.get(x.unite_id).push(x); }
  const blocEquipe = equipe.length ? `<section class="carte"><div class="ligne" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Équipe d’astreinte cette semaine</h2>
    ${role() !== 'agent' ? `<a class="btn" href="#/bilan-astreinte?v=${M.ymd(v)}">✉ Rédiger le bilan d’astreinte</a>` : ''}</div>
    <div class="grille">${[...parUnite.entries()].map(([uid, gens]) => `<div style="border-left:6px solid ${gens[0].couleur};padding-left:12px">
      <h3>${esc(gens[0].unite)}</h3>
      ${gens.map((x) => `<div style="margin:4px 0"><b${x.est_moi ? ' style="color:var(--acc)"' : ''}>${esc(`${x.prenom} ${x.nom || ''}`.trim())}${x.est_moi ? ' (vous)' : ''}</b>
        <div class="mute petit">${esc(x.poste)}${x.niveau === 'encadrant' ? ' · reçoit les alarmes' : ''}</div></div>`).join('')}</div>`).join('')}</div></section>` : '';

  const cartes = (role() === 'agent' ? [] : as).map((a) => {
    const r = calculer(a, inters.filter((i) => i.astreinte_id === a.id));
    const rep = reposEnCours(r, now);
    const courante = a.semaine_debut === semaines[1];
    if (!courante && !rep) return '';
    const enSortie = ouvertes.some((i) => i.astreinte_id === a.id);
    return `<a class="carte" style="display:block;text-decoration:none;border-left:6px solid ${coulU(a.unite_id)}" href="#/semaine/${a.id}">
      <div class="mute petit">${pastille(a.unite_id)} ${esc(libPoste(a))} · semaine du ${esc(fmtJ(a.semaine_debut))}</div>
      <h2 style="margin:2px 0">${esc(nomP(a.personne_id))}</h2>
      <div class="statut-repos ${rep || enSortie ? 'repos' : ''}">${enSortie ? 'En intervention' : rep ? `En repos jusqu’à ${esc(fmt(rep.reprise))}` : 'Disponible'}</div>
      <div class="mute petit">${r.totaux.nbSorties} intervention(s) · ${esc(fmtH(r.totaux.heures))} · ${a.statut === 'validee' ? 'semaine validée' : 'en cours'}</div></a>`;
  }).join('');
  const mesFutures = (await api.liste('astreintes', { eq: { personne_id: E.moi.id }, gte: { semaine_debut: semaines[1] }, order: 'semaine_debut' })).slice(0, 6);
  $('#vue').innerHTML = `<h1>Aujourd’hui</h1><p class="mute">Semaine d’astreinte du ${esc(fmtL(v))} au ${esc(fmtL(M.ajouterJours(v, 7)))}</p>
    <div id="alertes"></div>${blocMoi}${blocSurv}${blocEquipe}
    ${role() === 'agent' ? (blocMoi || blocEquipe ? '' : '<div class="carte mute">Vous n’êtes pas d’astreinte cette semaine.</div>')
      : `<div class="grille">${cartes || '<div class="carte mute">Aucune astreinte planifiée cette semaine dans vos unités.</div>'}</div>`}
    ${mesFutures.length ? `<div class="carte"><h2>Mes prochaines astreintes</h2>${mesFutures.map((a) => `<div><a href="#/semaine/${a.id}">${esc(fmtL(a.semaine_debut))} — ${esc(nomU(a.unite_id))} (${esc(NIV_COURT[a.niveau || 'technique'])})</a></div>`).join('')}</div>` : ''}`;
  for (const b of document.querySelectorAll('[data-part]')) b.onclick = async () => {
    b.disabled = true;
    const com = $(`#com-part-${b.dataset.part}`)?.value.trim() || null;
    const ligne = { astreinte_id: b.dataset.part, depart: new Date().toISOString(), retour: null, commentaire_agent: com };
    if (b.dataset.terrain !== undefined) ligne.sur_place = b.dataset.terrain === '1';
    if (await tenter(() => api.inserer('interventions', ligne), ligne.sur_place === false ? 'Début de gestion enregistré.' : 'Départ enregistré. Bonne intervention.')) vueAccueil();
    else b.disabled = false;
  };
  for (const b of document.querySelectorAll('[data-confirme]')) b.onclick = async () => {
    b.disabled = true;
    if (await tenter(() => api.maj('interventions', { id: b.dataset.confirme }, { confirme_le: new Date().toISOString() }), `C’est noté : prochain rappel dans ${seuil} h.`)) vueAccueil();
    else b.disabled = false;
  };
  afficherAlertes();
  for (const b of document.querySelectorAll('[data-reel]')) b.onclick = async () => {
    b.disabled = true;
    if (await tenter(() => api.maj('interventions', { id: b.dataset.reel }, { retour: new Date().toISOString() }), 'Heure de retour enregistrée.')) vueAccueil();
    else b.disabled = false;
  };
  for (const b of document.querySelectorAll('[data-ok]')) b.onclick = () => {
    try { localStorage.setItem(CLE_VU, JSON.stringify([...vus, b.dataset.ok].slice(-50))); } catch {}
    vueAccueil();
  };
  for (const b of document.querySelectorAll('[data-prendre]')) b.onclick = async () => {
    b.disabled = true;
    if (await tenter(() => api.rpc('prendre_alerte', { i: b.dataset.prendre }), 'Alerte prise en charge : les répétitions s’arrêtent.')) vueAccueil();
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

// ---------------------------------------------------------------- alertes (notifications push)
const pushPossible = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const estIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const estInstallee = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const b64VersOctets = (b64) => { const p = '='.repeat((4 - (b64.length % 4)) % 4); const s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
async function abonnementActuel() {
  if (!pushPossible() || Notification.permission !== 'granted') return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function enregistrerAbonnement(sub) {
  const j = sub.toJSON();
  const deja = await api.liste('push_abonnements', { eq: { endpoint: j.endpoint } });
  if (!deja.length) await api.inserer('push_abonnements', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, appareil: navigator.userAgent.slice(0, 200) });
}
async function activerAlertes() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Les notifications sont bloquées pour ce site : autorisez-les dans les réglages du navigateur, puis réessayez.');
  const cle = await api.rpc('cle_push_publique');
  if (!cle) throw new Error('Le service d’alertes démarre : réessayez dans 5 minutes.');
  const reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64VersOctets(cle) });
  await enregistrerAbonnement(sub);
}
async function desactiverAlertes() {
  const sub = await abonnementActuel();
  if (sub) { await api.suppr('push_abonnements', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
}
async function afficherAlertes() {
  const zone = $('#alertes'); if (!zone) return;
  let sub = null; try { sub = await abonnementActuel(); if (sub) await enregistrerAbonnement(sub); } catch (e) { console.warn(e); }
  if (sub) { zone.innerHTML = `<p class="mute petit">🔔 Alertes activées sur cet appareil · <button class="lien" id="alertes-off">désactiver</button></p>`; }
  else if (!pushPossible()) {
    zone.innerHTML = estIOS() && !estInstallee()
      ? `<div class="carte petit">🔔 Pour recevoir les alertes d’intervention sur iPhone, installez d’abord l’application : bouton Partager → <i>Sur l’écran d’accueil</i>, puis ouvrez-la depuis l’icône.</div>` : '';
  } else {
    zone.innerHTML = `<div class="carte" style="border-left:6px solid var(--acc)"><b>🔔 Recevoir les alertes sur cet appareil</b>
      <p class="mute petit" style="margin:4px 0 8px">Rappel si une intervention reste ouverte plus de ${M.PARAMS_DEFAUT.alerteRetourHeures} h sans retour ni confirmation (à l’agent et à ses encadrants).</p>
      <button class="pri" id="alertes-on">Activer les alertes</button></div>`;
  }
  const on = $('#alertes-on'), off = $('#alertes-off');
  if (on) on.onclick = async () => { on.disabled = true; if (await tenter(activerAlertes, 'Alertes activées sur cet appareil.')) afficherAlertes(); else on.disabled = false; };
  if (off) off.onclick = async () => { if (await tenter(desactiverAlertes, 'Alertes désactivées sur cet appareil.')) afficherAlertes(); };
}

// ---------------------------------------------------------------- vues : planning
function semainesDeLAnnee(an) {
  const out = []; const fin = new Date(an, 11, 31);
  for (let d = vendrediDe(new Date(an, 0, 1)); d <= fin; d = M.ajouterJours(d, 7)) out.push(M.ymd(d));
  return out;
}
async function vuePlanning(params) {
  const us = unitesGerables();
  if (!us.length) return ($('#vue').innerHTML = '<p>Vous ne gérez aucune unité.</p>');
  const uid = Number(params.get('u')) || us[0].id;
  const v = vendrediDe(new Date());
  const an = Number(params.get('y')) || new Date().getFullYear();
  const semaines = semainesDeLAnnee(an);
  const as = await api.liste('astreintes', { eq: { unite_id: uid }, gte: { semaine_debut: semaines[0] }, lte: { semaine_debut: semaines.at(-1) } });
  const postes = E.ref.postes.filter((p) => p.unite_id === uid && (p.actif || as.some((a) => a.poste_id === p.id)));
  const sansPoste = as.some((a) => !a.poste_id);
  const agentsUnite = E.affect.filter((a) => a.unite_id === uid && a.fait_astreinte).map((a) => ({ p: E.personnes.get(a.personne_id), niv: a.niveau || 'technique' }))
    .filter((x) => x.p?.actif).sort((a, b) => nomP(a.p.id).localeCompare(nomP(b.p.id)));
  const opts = (poste, sel, pris) => {
    const o = (x) => `<option value="${x.p.id}" ${x.p.id === sel ? 'selected' : ''} ${pris.includes(x.p.id) && x.p.id !== sel ? 'disabled' : ''}>${esc(nomP(x.p.id))}</option>`;
    const memes = agentsUnite.filter((x) => x.niv === poste.niveau), autres = agentsUnite.filter((x) => x.niv !== poste.niveau);
    return `<option value="">— personne —</option><optgroup label="${esc(NIV[poste.niveau])}">${memes.map(o).join('')}</optgroup>`
      + (autres.length ? `<optgroup label="Autres agents de l’unité">${autres.map(o).join('')}</optgroup>` : '')
      + (sel && !agentsUnite.some((x) => x.p.id === sel) ? `<option value="${sel}" selected>${esc(nomP(sel))}</option>` : '');
  };
  const colonnes = postes.map((p) => ({ id: p.id, titre: p.libelle, poste: p, nb: p.actif ? p.nb : 0 }))
    .concat(sansPoste ? [{ id: null, titre: 'Sans poste', poste: { niveau: 'technique' }, nb: 0 }] : []);
  $('#vue').innerHTML = `<div class="tete-fixe"><h1>Planning d’astreinte</h1>
    <div class="onglets">${us.map((u) => `<a href="#/planning?u=${u.id}&y=${an}" class="${u.id === uid ? 'on' : ''}" style="border-left:6px solid ${coulU(u.id)}">${esc(u.nom)}</a>`).join('')}</div>
    <div class="ligne" style="margin-bottom:12px"><label class="f" style="flex:0 0 140px">Année<select id="an">${[an - 1, an, an + 1].map((y) => `<option ${y === an ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <button type="button" id="ici">Semaine en cours</button>
      ${estAdmin() ? '<a class="btn" href="#/admin/planning">Importer / exporter un planning (CSV)</a>' : ''}</div></div>
    <div class="carte scroll" style="border-top:6px solid ${coulU(uid)}"><table class="stack"><thead><tr><th>Semaine</th>${colonnes.map((c) => `<th>${esc(c.titre)}${c.poste.niveau === 'encadrant' ? ' <span class="mute petit">(encadrant)</span>' : ''}</th>`).join('')}<th>État</th><th></th></tr></thead><tbody>
    ${semaines.map((s) => {
      const liste = as.filter((x) => x.semaine_debut === s);
      const pris = liste.map((x) => x.personne_id);
      const cellule = (c) => {
        const ici = liste.filter((x) => (x.poste_id ?? null) === c.id).sort((x, y) => nomP(x.personne_id).localeCompare(nomP(y.personne_id)));
        const places = Array.from({ length: Math.max(c.nb, ici.length) }, (_, k) => ici[k] || null);
        return `<td><div class="ligne" style="gap:6px">${places.map((a, k) => `<select data-s="${s}" data-p="${c.id ?? ''}" data-a="${a?.id || ''}" ${a?.statut === 'validee' || c.id === null ? 'disabled' : ''} aria-label="${esc(c.titre)} ${k + 1} semaine du ${esc(s)}">${opts(c.poste, a?.personne_id, pris)}</select>`).join('') || '<span class="mute">—</span>'}</div></td>`;
      };
      const toutes = liste.length && liste.every((x) => x.statut === 'validee');
      return `<tr id="sem-${s}"${s === M.ymd(v) ? ' style="background:var(--rest);box-shadow:inset 4px 0 0 var(--acc)"' : ''}><td>${esc(fmtJ(s))} → ${esc(fmtJ(M.ajouterJours(M.parseLocal(s), 7)))}</td>
        ${colonnes.map(cellule).join('')}
        <td>${liste.length ? (toutes ? '<span class="badge b-val">validée</span>' : liste.some((x) => x.statut === 'validee') ? '<span class="badge b-gris">en partie validée</span>' : '<span class="badge b-gris">planifiée</span>') : ''}</td>
        <td><div class="ligne" style="gap:6px">${liste.map((a) => `<a class="btn" href="#/semaine/${a.id}">${liste.length > 1 ? esc(E.personnes.get(a.personne_id)?.prenom || 'Ouvrir') : 'Ouvrir'}</a>`).join('')}</div></td></tr>`;
    }).join('')}</tbody></table></div>`;
  $('#an').onchange = () => (location.hash = `#/planning?u=${uid}&y=${$('#an').value}`);
  const ligneIci = document.getElementById('sem-' + M.ymd(v));
  const allerIci = (doux) => ligneIci?.scrollIntoView({ block: 'center', behavior: doux ? 'smooth' : 'auto' });
  // Bouton : on défile sur place, sans recharger la page (évite le saut en haut de liste)
  $('#ici').onclick = () => {
    if (ligneIci) return allerIci(true);
    location.hash = `#/planning?u=${uid}&y=${v.getFullYear()}`;   // autre année affichée : on bascule, le défilement suit
  };
  if (ligneIci) requestAnimationFrame(() => allerIci(false));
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
      $('#valres').innerHTML = refus.length ? `<p>À corriger avant validation (intervention en dehors des périodes d’astreinte, ou intervention sans heure de retour) :</p><ul>${refus.map((a) => `<li><a href="#/semaine/${a.id}">${esc(nomP(a.personne_id))} — semaine du ${esc(fmtJ(a.semaine_debut))}</a></li>`).join('')}</ul>` : '';
      b.textContent = 'Terminé';
    };
  }
  for (const sel of document.querySelectorAll('select[data-s]')) {
    sel.onchange = async () => {
      const id = sel.dataset.a, pid = sel.value;
      let ok;
      if (id && !pid) {
        const n = await api.liste('interventions', { eq: { astreinte_id: id } });
        if (n.length) { toast('Des interventions sont saisies sur cette semaine : supprimez-les d’abord.', true); return vuePlanning(params); }
        ok = await tenter(() => api.suppr('astreintes', { id }), 'Semaine libérée.');
      } else if (id) ok = await tenter(() => api.maj('astreintes', { id }, { personne_id: pid }), 'Planning mis à jour.');
      else if (pid) { const po = E.ref.postes.find((p) => p.id === Number(sel.dataset.p));
        ok = await tenter(() => api.inserer('astreintes', { personne_id: pid, unite_id: uid, semaine_debut: sel.dataset.s, poste_id: po?.id ?? null, niveau: po?.niveau || 'technique' }), 'Astreinte planifiée.'); }
      vuePlanning(params);
    };
  }
}

// Listes en cascade : domaine → type d'ouvrage → secteur → ouvrage
function cascadeSites(siteId, domaines) {
  const sites = E.ref.sites.filter((x) => x.actif && domaines.includes(x.domaine));
  const actuel = E.ref.sites.find((x) => x.id === siteId);
  const tri = (t) => [...new Set(t.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  const remplir = (sel, valeurs, choisi, vide = '—') => { sel.innerHTML = `<option value="">${vide}</option>` + valeurs.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(choisi ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join(''); };
  const dom = $('#dom'), cat = $('#cat'), sect = $('#sect'), site = $('#site');
  remplir(dom, domaines.map((d) => [d, DOMAINES[d]]), actuel?.domaine || (domaines.length === 1 ? domaines[0] : ''), 'Choisir…');
  $('#l-dom').hidden = domaines.length === 1;
  const majCat = (choisi) => { remplir(cat, tri(sites.filter((x) => x.domaine === dom.value).map((x) => x.categorie)).map((c) => [c, c]), choisi, dom.value ? 'Choisir…' : '—'); majSect(actuel?.categorie === cat.value ? actuel?.secteur : null); };
  const majSect = (choisi) => {
    const secteurs = tri(sites.filter((x) => x.domaine === dom.value && x.categorie === cat.value).map((x) => x.secteur));
    $('#l-sect').hidden = !secteurs.length;
    remplir(sect, secteurs.map((x) => [x, x]), choisi, 'Tous les secteurs');
    majSite(actuel?.id);
  };
  const majSite = (choisi) => {
    const liste = sites.filter((x) => x.domaine === dom.value && x.categorie === cat.value && (!sect.value || x.secteur === sect.value))
      .sort((x, y) => (x.secteur || '').localeCompare(y.secteur || '', 'fr') || x.nom.localeCompare(y.nom, 'fr'));
    const com = (x) => { const c = E.ref.communes.find((k) => k.id === x.commune_id)?.nom; return c ? ` (${c})` : ''; };
    remplir(site, liste.map((x) => [x.id, (sect.value || !x.secteur ? x.nom : `${x.secteur} · ${x.nom}`) + com(x)]), choisi, cat.value ? 'Choisir…' : '—');
  };
  dom.onchange = () => majCat(null); cat.onchange = () => majSect(null); sect.onchange = () => majSite(null);
  // l'ouvrage choisi renseigne sa commune
  site.onchange = () => { const x = E.ref.sites.find((k) => k.id === Number(site.value)); if (x?.commune_id && $('#com')) $('#com').value = String(x.commune_id); };
  majCat(actuel?.categorie);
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
  const nomSite = (i) => libSite(E.ref.sites.find((s) => s.id === i.site_id)) || i.site_libre;
  const nomCommune = (cid) => E.ref.communes.find((c) => c.id === cid)?.nom;
  const erreurs = r.anomalies.filter((x) => x.niveau === 'erreur');
  const rep = reposEnCours(r);

  $('#vue').innerHTML = `
    <div class="mute">${pastille(a.unite_id)} semaine du ${esc(fmtL(a.semaine_debut))} au ${esc(fmtL(M.ajouterJours(M.parseLocal(a.semaine_debut), 7)))}</div>
    <h1>${esc(nomP(a.personne_id))} <span class="badge b-gris">${esc(libPoste(a))}</span> ${a.statut === 'validee' ? '<span class="badge b-val">validée</span>' : ''}</h1>
    ${a.niveau === 'encadrant' ? '<p class="mute petit">Encadrant d’astreinte : notez ici les périodes de gestion (téléphone, supervision, coordination) quand elles deviennent longues ou contraignantes. Elles comptent pour les repos et le paiement comme une intervention.</p>' : ''}
    ${rep ? `<div class="statut-repos repos">En repos obligatoire jusqu’à ${esc(fmt(rep.reprise))}</div>` : ''}
    ${a.statut === 'validee' ? `<p class="mute petit">Validée par ${esc(nomP(a.valide_par))} le ${esc(fmt(a.valide_le))}</p>` : ''}
    <section class="carte">${frise(r)}</section>
    ${kpis(r.totaux)}
    ${r.anomalies.map((x) => `<div class="anom">${x.index != null ? `Intervention ${x.index + 1} : ` : ''}${esc(x.message)}</div>`).join('')}
    <section class="carte"><div class="ligne" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Interventions</h2>
      ${peutSaisir ? '<button class="pri" id="ajout" style="flex:none">Ajouter une intervention</button>' : ''}</div>
      <div id="form"></div>
      ${inters.map((i, n) => `<div class="sortie"><div>
          <b>${n + 1}. ${esc(fmt(i.depart))} → ${i.retour ? esc(fmt(i.retour)) : '<span style="color:var(--acc)">en cours</span>'}</b> <span class="mute">(${esc(fmtH(((i.retour ? new Date(i.retour) : new Date()) - new Date(i.depart)) / 36e5))}${i.retour ? '' : ' à ce jour'})</span>
          ${a.niveau === 'encadrant' && i.sur_place != null ? `<div class="petit"><b>${i.sur_place ? 'Sur le terrain' : 'À distance'}</b></div>` : ''}
          <div>${esc([nomType(i.type_id), nomSite(i), nomCommune(i.commune_id)].filter(Boolean).join(' · ') || 'Site et motif à compléter par l’encadrant')}</div>
          ${i.abonne ? `<div class="petit">Abonné : ${esc([i.abonne.nom, i.abonne.adresse, i.abonne.telephone, i.abonne.compteur && `compteur ${i.abonne.compteur}`, i.abonne.appels > 1 && `${i.abonne.appels} appels`, i.abonne.suite, i.abonne.report && 'report'].filter(Boolean).join(' · '))}</div>` : ''}
          ${i.motif ? `<div class="mute">${esc(i.motif)}</div>` : ''}
          ${i.commentaire_agent ? `<div class="mute petit">Agent : ${esc(i.commentaire_agent)}</div>` : ''}</div>
        <div class="act">${peutSaisir && !i.retour ? `<button class="pri" data-ret="${i.id}">Noter le retour</button>` : ''}${peutSaisir ? `<button data-edit="${i.id}" aria-label="Modifier l’intervention ${n + 1}">Modifier</button>${gere || i.saisi_par === E.moi.id ? `<button class="dang" data-del="${i.id}" aria-label="Supprimer l’intervention ${n + 1}">✕</button>` : ''}` : ''}</div></div>`).join('') || '<p class="mute">Aucune intervention.</p>'}
    </section>
    <div class="ligne">
      ${gere && a.statut !== 'validee' ? `<button class="pri" id="valider" ${erreurs.length || inters.some((i) => !i.retour) ? 'disabled' : ''}>Valider la semaine</button>` : ''}
      ${estAdmin() && a.statut === 'validee' ? '<button id="rouvrir">Rouvrir la semaine</button>' : ''}
      ${gere ? `<a class="btn" href="#/planning?u=${a.unite_id}">Retour au planning</a>` : ''}
    </div>
    ${erreurs.length && gere ? '<p class="mute petit">Corrigez les erreurs avant de valider.</p>' : ''}
    ${inters.some((i) => !i.retour) && gere ? '<p class="mute petit">Une intervention est en cours : notez l’heure de retour avant de valider.</p>' : ''}`;

  const formulaire = (i = null) => {
    const v0 = M.parseLocal(a.semaine_debut), maintenant = new Date(); maintenant.setSeconds(0, 0);
    const depNeuf = maintenant >= v0 && maintenant < M.ajouterJours(v0, 7) ? maintenant : M.aHeure(M.ajouterJours(v0, 3), 22);
    const plus1h = (d) => new Date(new Date(d).getTime() + 3600000);
    const defDep = i ? isoLocal(i.depart) : isoLocal(depNeuf);
    const defRet = i?.retour ? isoLocal(i.retour) : i ? '' : isoLocal(plus1h(depNeuf));
    const ouverte = i && !i.retour;
    const ab = i?.abonne || {};
    const uniteAbo = E.ref.unites.find((u) => u.id === a.unite_id)?.code === 'ABONNE';
    const aboVisible = !!i?.abonne || (!i && uniteAbo);
    const typesG = ['abonne', 'technique'].map((c) => `<optgroup label="${c === 'abonne' ? 'Abonnés' : 'Technique'}">${E.ref.types_intervention.filter((t) => t.categorie === c && t.actif).map((t) => `<option value="${t.id}" ${i?.type_id === t.id ? 'selected' : ''}>${esc(t.libelle)}</option>`).join('')}</optgroup>`).join('');
    $('#form').innerHTML = `<form id="fs" class="carte" style="background:var(--rest)">
      <h3>${i ? 'Modifier l’intervention' : 'Nouvelle intervention'}</h3>
      <div class="ligne"><label class="f">Départ du domicile<input type="datetime-local" id="dep" value="${defDep}" required></label>
      <label class="f">Retour au domicile<input type="datetime-local" id="ret" value="${defRet}" ${ouverte ? 'disabled' : 'required'}></label></div>
      ${i?.retour && i.retour_par && i.retour_par === a.personne_id && !sienne ? `<p class="mute petit" style="margin:6px 0 0">Heure de retour saisie par l’agent lui-même.</p>` : ''}
      <label class="c" style="margin-top:8px"><input type="checkbox" id="encours" ${ouverte ? 'checked' : ''}> Retour pas encore connu (intervention en cours)</label>
      ${gere ? `<div class="ligne" style="margin-top:10px"><label class="f">Commune<select id="com"><option value=""></option>${E.ref.communes.map((c) => `<option value="${c.id}" ${i?.commune_id === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></label>
        <label class="f">Autre lieu (champ libre)<input id="libre" value="${esc(i?.site_libre || '')}" placeholder="adresse, abonné, multi-sites…"></label></div>
        <div class="ligne" id="cascade" style="margin-top:10px">
          <label class="f" id="l-dom">Domaine<select id="dom"></select></label>
          <label class="f">Type d’ouvrage<select id="cat"></select></label>
          <label class="f" id="l-sect">Secteur<select id="sect"></select></label>
          <label class="f">Ouvrage<select id="site"></select></label></div>
        <div class="ligne" style="margin-top:10px"><label class="f">Type d’intervention<select id="type"><option value=""></option>${typesG}</select></label></div>
        <label class="f" style="margin-top:10px">Motif / compte rendu<textarea id="motif">${esc(i?.motif || '')}</textarea></label>` : ''}
      ${a.niveau === 'encadrant' ? `<label class="f" style="margin-top:10px">Mode<select id="surplace">
        ${i && i.sur_place == null ? '<option value="">Non précisé</option>' : ''}<option value="1" ${i?.sur_place === true ? 'selected' : ''}>Sur le terrain (sortie)</option>
        <option value="0" ${i ? (i.sur_place === false ? 'selected' : '') : 'selected'}>À distance (téléphone, supervision)</option></select></label>` : ''}
      <label class="c" style="margin-top:10px"><input type="checkbox" id="abo-on" ${aboVisible ? 'checked' : ''}> Intervention chez un abonné (fiche usager)</label>
      <fieldset id="abo" class="carte" style="margin-top:6px;background:var(--bg)" ${aboVisible ? '' : 'hidden'}><legend class="petit">Abonné</legend>
        <div class="ligne"><label class="f">Nom de l’abonné<input id="abo-nom" value="${esc(ab.nom || '')}" autocomplete="off"></label>
          <label class="f">Téléphone<input id="abo-tel" type="tel" value="${esc(ab.telephone || '')}" autocomplete="off"></label>
          <label class="f">N° de compteur<input id="abo-cpt" value="${esc(ab.compteur || '')}" autocomplete="off"></label></div>
        <label class="f" style="margin-top:8px">Adresse<input id="abo-adr" value="${esc(ab.adresse || '')}" autocomplete="off" placeholder="n° et rue (la commune se choisit plus haut)"></label>
        <div class="ligne" style="margin-top:8px"><label class="f" style="flex:0 0 150px">Nombre d’appels<input id="abo-app" type="number" min="1" value="${esc(ab.appels ?? '')}"></label>
          <label class="f" style="flex:0 0 200px">Suite donnée<select id="abo-suite"><option value=""></option>${['Dépannage', 'Travaux'].map((x) => `<option ${ab.suite === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
          <label class="c" style="align-self:end"><input type="checkbox" id="abo-rep" ${ab.report ? 'checked' : ''}> Report (à reprendre en heures ouvrées)</label></div>
        <p class="mute petit" style="margin:6px 0 0">Données personnelles : visibles seulement par l’agent, les encadrants de l’unité et la direction. Jamais reprises dans le bilan envoyé par mail.</p></fieldset>
      <label class="f" style="margin-top:10px">Commentaire de l’agent<textarea id="comag" ${gere && !sienne ? 'readonly' : ''}>${esc(i?.commentaire_agent || '')}</textarea></label>
      <p class="ligne"><button class="pri" type="submit">Enregistrer</button><button type="button" id="annul">Annuler</button></p></form>`;
    $('#annul').onclick = () => ($('#form').innerHTML = '');
    $('#fs').onsubmit = async (e) => {
      e.preventDefault();
      const ligne = { depart: new Date($('#dep').value).toISOString(), retour: $('#encours').checked || !$('#ret').value ? null : new Date($('#ret').value).toISOString() };
      if (!gere || sienne) ligne.commentaire_agent = $('#comag').value.trim() || null;
      if (gere) Object.assign(ligne, { commune_id: Number($('#com').value) || null, site_id: Number($('#site').value) || null,
        site_libre: $('#libre').value.trim() || null, type_id: Number($('#type').value) || null, motif: $('#motif').value.trim() || null });
      if ($('#surplace')) ligne.sur_place = $('#surplace').value === '' ? null : $('#surplace').value === '1';
      if (gere || sienne) {
        const v = (id) => $(id).value.trim() || null;
        const f = { nom: v('#abo-nom'), adresse: v('#abo-adr'), telephone: v('#abo-tel'), compteur: v('#abo-cpt'),
          appels: Number($('#abo-app').value) || null, suite: v('#abo-suite'), report: $('#abo-rep').checked || null };
        const rempli = $('#abo-on').checked && Object.values(f).some((x) => x !== null);
        ligne.abonne = rempli ? Object.fromEntries(Object.entries(f).filter(([, x]) => x !== null)) : null;
      }
      const ok = i ? await tenter(() => api.maj('interventions', { id: i.id }, ligne), 'Intervention modifiée.')
        : await tenter(() => api.inserer('interventions', { ...ligne, astreinte_id: a.id }), 'Intervention ajoutée.');
      if (ok) vueSemaine(id);
    };
    if (gere) cascadeSites(i?.site_id, ({ AEP: ['AEP'], EU: ['EU'] })[E.ref.unites.find((u) => u.id === a.unite_id)?.code] || ['AEP', 'EU']);
    // le retour suit le départ (+1 h) tant qu'on ne l'a pas réglé à la main
    $('#abo-on').onchange = () => { $('#abo').hidden = !$('#abo-on').checked; };
    if ($('#type')) $('#type').addEventListener('change', () => {
      const t = E.ref.types_intervention.find((x) => x.id === Number($('#type').value));
      if (t?.categorie === 'abonne' && !$('#abo-on').checked) { $('#abo-on').checked = true; $('#abo').hidden = false; }
    });
    let retTouche = !!i?.retour;
    $('#ret').oninput = () => { retTouche = true; };
    $('#dep').onchange = () => { if (!retTouche && $('#dep').value) $('#ret').value = isoLocal(plus1h($('#dep').value)); };
    $('#encours').onchange = () => { $('#ret').disabled = $('#encours').checked; $('#ret').required = !$('#encours').checked; if (!$('#encours').checked && !$('#ret').value) $('#ret').value = isoLocal(new Date()); };
    $('#dep').focus();
  };
  $('#ajout')?.addEventListener('click', () => formulaire());
  for (const b of document.querySelectorAll('[data-edit]')) b.onclick = () => formulaire(inters.find((i) => i.id === b.dataset.edit));
  for (const b of document.querySelectorAll('[data-ret]')) b.onclick = async () => { b.disabled = true; if (await noterRetour(b.dataset.ret)) vueSemaine(id); else b.disabled = false; };
  for (const b of document.querySelectorAll('[data-del]')) b.onclick = async () => {
    if (b.dataset.conf !== '1') { b.dataset.conf = '1'; b.textContent = 'Confirmer ?'; return; }
    if (await tenter(() => api.suppr('interventions', { id: b.dataset.del }), 'Intervention supprimée.')) vueSemaine(id);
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
  $('#vue').innerHTML = `<h1>Mes astreintes</h1><div class="carte scroll"><table class="stack"><thead><tr><th>Semaine</th><th>Unité</th><th>Niveau</th><th>État</th><th class="n">Interventions</th><th class="n">Repos</th></tr></thead><tbody>
    ${as.map((a) => `<tr class="clic" data-go="${a.id}"><td><a href="#/semaine/${a.id}">${esc(fmtL(a.semaine_debut))}</a></td><td>${esc(nomU(a.unite_id))}</td><td>${esc(NIV_COURT[a.niveau || 'technique'])}</td>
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
  const agent = role() === 'agent';
  const perso = agent || params.get('vue') === 'moi';
  as = perso ? as.filter((a) => a.personne_id === E.moi.id)
    : as.filter((a) => (uSel ? a.unite_id === uSel : us.some((u) => u.id === a.unite_id)) && (!nSel || (a.niveau || 'technique') === nSel));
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
  $('#vue').innerHTML = `<h1>${perso ? 'Mon bilan' : 'Bilans'} ${annee}</h1>
    ${agent ? '' : `<div class="onglets" style="margin-bottom:10px"><a href="#/bilans?a=${annee}&vue=moi" class="${perso ? 'on' : ''}">Mon bilan</a><a href="#/bilans?a=${annee}" class="${perso ? '' : 'on'}">Mes unités</a></div>`}
    <div class="ligne carte"><label class="f">Année<select id="an">${[annee + 1, annee, annee - 1, annee - 2].map((y) => `<option ${y === annee ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <span ${perso ? 'hidden' : 'style="display:contents"'}><label class="f">Niveau<select id="niv"><option value="">Tous niveaux</option>${Object.entries(NIV).map(([k, l]) => `<option value="${k}" ${k === nSel ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Unité<select id="un"><option value="0">Toutes mes unités</option>${us.map((u) => `<option value="${u.id}" ${u.id === uSel ? 'selected' : ''}>${esc(u.nom)}</option>`).join('')}</select></label>
      </span><button id="csv" class="pri">${perso ? 'Télécharger mon relevé (CSV)' : 'Exporter pour la paie (CSV)'}</button></div>
    <p class="mute petit">Calculé à partir des semaines validées (${as.length}).</p>
    <div class="kpis">${[[tot.sorties, 'interventions'], [fmtH(tot.jour + tot.nuit + tot.dimFerie), 'heures'], [fmtH(tot.nuit), 'nuit'], [fmtH(tot.dimFerie), 'dimanche / férié'], [tot.repos, 'repos obligatoires']].map(([v, l]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>
    <div class="grille" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))">
      <section class="carte"><h2>Heures d’intervention par mois</h2>${barresEmpilees(parMois, ['jour', 'nuit', 'dimFerie'])}</section>
      <section class="carte"><h2>Repos déclenchés</h2>${camembert([{ l: 'Cas 1 — nuit > 4 h', v: cas.CAS_1, c: 'var(--c1)' }, { l: 'Cas 2 — repos < 7 h', v: cas.CAS_2, c: 'var(--c2)' }, { l: 'Cas 3 — 2e repos réduit', v: cas.CAS_3, c: 'var(--c4)' }, { l: 'Cas 4 — week-end', v: cas.CAS_4, c: '#3d6fb6' }, { l: 'Interventions sans repos', v: cas.sans, c: 'var(--c3)' }])}
        <p class="mute petit">Nombre de nuits ou week-ends avec au moins une intervention.</p></section>
      <section class="carte"><h2>Types d’intervention</h2>${camembert(types.slice(0, 7).map(([l, v], i) => ({ l, v, c: pal[i] })).concat(types.length > 7 ? [{ l: 'Autres', v: types.slice(7).reduce((s, x) => s + x[1], 0), c: '#999' }] : []))}</section>
      ${!uSel && us.length > 1 ? `<section class="carte"><h2>Par unité</h2>${barresEmpilees([...parUnite.entries()].map(([u, v]) => ({ label: nomU(u), ...v })), ['jour', 'nuit', 'dimFerie'])}</section>` : ''}
    </div>
    <section class="carte scroll" ${perso ? 'hidden' : ''}><h2>Par agent</h2><table class="stack"><thead><tr><th>Agent</th><th class="n">Interventions</th><th class="n">Jour</th><th class="n">Nuit</th><th class="n">Dim./férié</th><th class="n">Repos</th></tr></thead><tbody>
      ${[...parAgent.entries()].sort((a, b) => b[1].sorties - a[1].sorties).map(([p, v]) => `<tr><td>${esc(nomP(p))}</td><td class="n">${v.sorties}</td><td class="n">${fmtH(v.jour)}</td><td class="n">${fmtH(v.nuit)}</td><td class="n">${fmtH(v.dimFerie)}</td><td class="n">${v.repos}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">Aucune semaine validée.</td></tr>'}
    </tbody></table></section>
    <div id="finances"></div>`;
  if (perso) bilanFinancier(annee).catch((e) => console.warn(e));
  const go = () => (location.hash = `#/bilans?a=${$('#an').value}&u=${$('#un').value}&n=${$('#niv').value}${perso && !agent ? '&vue=moi' : ''}`);
  $('#niv').onchange = go;
  $('#an').onchange = go; $('#un').onchange = go;
  $('#csv').onclick = () => {
    const dec = (h) => (Math.round(h * 100) / 100).toString().replace('.', ',');
    const rows = [['Agent', 'Unité', 'Niveau', 'Mois', 'Interventions', 'Heures jour', 'Heures nuit', 'Heures dimanche/férié'].join(';')]
      .concat([...lignesCsv.values()].sort((x, y) => x.m - y.m || nomP(x.p).localeCompare(nomP(y.p)))
        .map((c) => [nomP(c.p), nomU(c.u), NIV_COURT[c.n], `${annee}-${String(c.m + 1).padStart(2, '0')}`, c.sorties, dec(c.jour), dec(c.nuit), dec(c.dimFerie)].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(';')));
    const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = `astreintes_${annee}${uSel ? '_' + nomU(uSel) : ''}.csv`; l.click();
    setTimeout(() => URL.revokeObjectURL(l.href), 1000);
  };
}

// ---------------------------------------------------------------- bilan financier personnel (estimation)
// Les taux horaires restent sur l'appareil de l'agent (jamais envoyés à la base).
const CLE_TAUX = () => `taux-horaires:${E.moi.id}`;
const lireTaux = () => { try { return JSON.parse(localStorage.getItem(CLE_TAUX())) || {}; } catch { return {}; } };
const ecrireTaux = (t) => { try { localStorage.setItem(CLE_TAUX(), JSON.stringify(t)); return true; } catch { return false; } };
const euros = (x) => (Math.round(x * 100) / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

async function bilanFinancier(annee) {
  const zone = $('#finances'); if (!zone) return;
  // mes semaines de l'année (commencées), validées ou non
  const mes = (await api.liste('astreintes', { eq: { personne_id: E.moi.id }, gte: { semaine_debut: `${annee - 1}-12-25` }, lte: { semaine_debut: `${annee}-12-31` } }))
    .filter((a) => M.parseLocal(a.semaine_debut) <= new Date());
  if (!mes.length) { zone.innerHTML = ''; return; }
  const aCalculer = mes.filter((a) => a.statut !== 'validee' || !a.resultat);
  const inters = aCalculer.length ? await api.liste('interventions', { in: { astreinte_id: aCalculer.map((a) => a.id) } }) : [];
  const t = lireTaux();
  const tx = { jour: Number(t.jour) || 0, nuit: Number(t.nuit) || 0, dimFerie: Number(t.dimFerie) || 0 };
  const mois = MOIS.map((m) => ({ label: m, semaines: 0, feries: 0, astreinte: 0, jour: 0, nuit: 0, dimFerie: 0, nuitDim: 0, interventions: 0 }));
  let nonValidees = 0;
  for (const a of mes) {
    const v = M.parseLocal(a.semaine_debut);
    const regles = { ...M.PARAMS_DEFAUT, ...(reglesPour(a.semaine_debut)?.params || {}) };
    // forfait : rattaché au mois du vendredi de prise
    if (v.getFullYear() === annee) {
      const m = mois[v.getMonth()];
      // jours fériés couverts : du samedi au vendredi suivant inclus
      let nf = 0; for (let k = 1; k <= 7; k++) if (E.ref.feries.has(M.ymd(M.ajouterJours(v, k)))) nf++;
      m.semaines++; m.feries += nf; m.astreinte += regles.indemniteSemaine + nf * regles.indemniteFerie;
    }
    if (a.statut !== 'validee') nonValidees++;
    const res = a.statut === 'validee' && a.resultat ? a.resultat : calculer(a, inters.filter((i) => i.astreinte_id === a.id));
    for (const i of res.interventions || []) {
      const d = new Date(i.debut); if (d.getFullYear() !== annee || !i.ventilation) continue;
      const m = mois[d.getMonth()], vt = i.ventilation;
      // heures de nuit tombant un dimanche / férié : majorations non cumulables, on retient la plus favorable
      const hn = M.heuresNuit(new Date(i.debut), new Date(i.fin), regles);
      const nuitDim = Math.max(0, Math.min(vt.dimFerie, hn - vt.nuit));
      m.jour += vt.jour; m.nuit += vt.nuit; m.dimFerie += vt.dimFerie - nuitDim; m.nuitDim += nuitDim;
      m.interventions += vt.jour * tx.jour + vt.nuit * tx.nuit + (vt.dimFerie - nuitDim) * tx.dimFerie + nuitDim * Math.max(tx.nuit, tx.dimFerie);
    }
  }
  const tot = mois.reduce((s, m) => { for (const k of Object.keys(s)) s[k] += m[k]; return s; }, { semaines: 0, feries: 0, astreinte: 0, jour: 0, nuit: 0, dimFerie: 0, nuitDim: 0, interventions: 0 });
  const sansTaux = !tx.jour && !tx.nuit && !tx.dimFerie;
  const rAuj = { ...M.PARAMS_DEFAUT, ...(reglesPour(M.ymd(new Date()))?.params || {}) };
  const max = Math.max(1, ...mois.map((m) => m.astreinte + m.interventions));
  zone.innerHTML = `<section class="carte" id="bilan-financier"><h2>Mon bilan financier ${annee} <span class="mute petit">(estimation)</span></h2>
    <p class="mute petit">Estimation indicative en euros bruts, calculée sur vos propres semaines d’astreinte${nonValidees ? ` (dont ${nonValidees} pas encore validée${nonValidees > 1 ? 's' : ''})` : ''}. Seul votre bulletin de paie fait foi.</p>
    <div class="kpis">${[[euros(tot.astreinte + tot.interventions), 'total estimé'], [euros(tot.astreinte), `astreintes (${tot.semaines} sem.${tot.feries ? `, ${tot.feries} férié${tot.feries > 1 ? 's' : ''}` : ''})`], [sansTaux ? '—' : euros(tot.interventions), 'interventions']].map(([v, l]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>
    <details ${sansTaux ? 'open' : ''} style="margin:10px 0"><summary><b>Mes taux horaires d’heures supplémentaires</b> ${sansTaux ? '<span style="color:var(--acc)">— à renseigner pour estimer les interventions</span>' : ''}</summary>
      <p class="mute petit">Indiqués sur votre bulletin de paie (lignes IHTS). Ils restent <b>uniquement sur cet appareil</b> : personne d’autre ne les voit.</p>
      <form id="ftaux" class="ligne">
        <label class="f">Heure sup. de jour (avant 14 h/mois) €<input type="number" step="0.01" min="0" id="tx-jour" value="${t.jour ?? ''}" placeholder="ex. 17,68"></label>
        <label class="f">Heure de nuit €<input type="number" step="0.01" min="0" id="tx-nuit" value="${t.nuit ?? ''}" placeholder="ex. 35,36"></label>
        <label class="f">Heure dimanche / férié €<input type="number" step="0.01" min="0" id="tx-dim" value="${t.dimFerie ?? ''}" placeholder="ex. 29,46"></label>
        <button class="pri">Enregistrer sur cet appareil</button></form></details>
    <div class="scroll"><table class="stack"><thead><tr><th>Mois</th><th class="n">Semaines</th><th class="n">Fériés</th><th class="n">Astreinte</th><th class="n">H. jour</th><th class="n">H. nuit</th><th class="n">H. dim./férié</th><th class="n">Interventions</th><th class="n">Total</th><th style="width:30%"></th></tr></thead><tbody>
      ${mois.map((m) => (m.semaines || m.jour + m.nuit + m.dimFerie + m.nuitDim) ? `<tr><td>${m.label}</td><td class="n">${m.semaines}</td><td class="n">${m.feries || ''}</td><td class="n">${euros(m.astreinte)}</td>
        <td class="n">${fmtH(m.jour)}</td><td class="n">${fmtH(m.nuit + m.nuitDim)}</td><td class="n">${fmtH(m.dimFerie)}</td><td class="n">${sansTaux ? '—' : euros(m.interventions)}</td><td class="n"><b>${euros(m.astreinte + m.interventions)}</b></td>
        <td><div style="display:flex;height:12px;border-radius:3px;overflow:hidden"><span style="width:${(m.astreinte / max) * 100}%;background:var(--c1)"></span><span style="width:${(m.interventions / max) * 100}%;background:var(--c2)"></span></div></td></tr>` : '').join('')}
    </tbody></table></div>
    <p class="mute petit">Barres : <span style="color:var(--c1)">■</span> indemnités d’astreinte · <span style="color:var(--c2)">■</span> interventions. Indemnité : ${euros(rAuj.indemniteSemaine)} par semaine + ${euros(rAuj.indemniteFerie)} par jour férié (montants en vigueur réglés par l’administrateur).
      Les heures de nuit tombant un dimanche ou un férié sont comptées au taux le plus favorable (majorations non cumulables). Le taux au-delà de 14 h sup. par mois n’est pas appliqué.</p></section>`;
  $('#ftaux').onsubmit = (e) => {
    e.preventDefault();
    const n = (id) => { const x = parseFloat(String($(id).value).replace(',', '.')); return Number.isFinite(x) && x > 0 ? x : null; };
    if (ecrireTaux({ jour: n('#tx-jour'), nuit: n('#tx-nuit'), dimFerie: n('#tx-dim') })) { toast('Taux enregistrés sur cet appareil.'); bilanFinancier(annee); }
    else toast('Impossible d’enregistrer sur cet appareil (navigation privée ?).', true);
  };
}

// ---------------------------------------------------------------- vues : administration
const ongletsAdmin = (on) => `<h1>Administration</h1><div class="onglets">${[['personnes', 'Personnes'], ['planning', 'Planning annuel (CSV)'], ['postes', 'Unités et postes'], ['horaires', 'Horaires et régimes'], ['regles', 'Règles'], ['feries', 'Jours fériés'], ['referentiels', 'Sites et types']]
  .map(([k, l]) => `<a href="#/admin/${k}" class="${k === on ? 'on' : ''}">${l}</a>`).join('')}</div>`;

async function vueAdminPersonnes(params) {
  await chargerPersonnes();
  const sel = params.get('id');
  const q = (params.get('q') || '').toLowerCase();
  const ps = [...E.personnes.values()].filter((p) => !q || `${p.prenom} ${p.nom} ${p.email || ''} ${(p.alias || []).join(' ')}`.toLowerCase().includes(q));
  const p = sel === 'nouveau' ? { prenom: '', nom: '', email: '', role: 'agent', actif: true } : E.personnes.get(sel);
  const af = (pid) => E.affect.filter((a) => a.personne_id === pid);
  const form = p ? `<form id="fp" class="carte"><h2>${p.id ? esc(nomP(p.id)) : 'Nouvelle personne'}</h2>
    <div class="ligne"><label class="f">Prénom<input id="prenom" value="${esc(p.prenom)}" required></label><label class="f">Nom<input id="nom" value="${esc(p.nom)}"></label>
      <label class="f">Email<input id="email" type="email" value="${esc(p.email || '')}" placeholder="@paysvoironnais.com"></label></div>
    <div class="ligne" style="margin-top:10px"><label class="f">Rôle<select id="role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${p.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Profil horaire<select id="profil"><option value="">—</option>${E.ref.profils_horaires.map((x) => `<option value="${x.id}" ${p.profil_id === x.id ? 'selected' : ''}>${esc(x.code + ' — ' + x.nom)}</option>`).join('')}</select></label>
      <label class="f">Prise de poste spécifique<input type="time" id="hd" value="${hm(p.prise_poste_specifique)}"></label><label class="f">Fin de poste spécifique<input type="time" id="hf" value="${hm(p.fin_poste_specifique)}"></label></div>
    <label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="escalade" ${p.recoit_escalade ? 'checked' : ''}> Reçoit les escalades d’alerte (encadrement de direction : alerté si personne ne prend une alerte en charge sous ${M.PARAMS_DEFAUT.alerteEscaladeMinutes} min)</label>
    <label class="f" style="margin-top:10px">Variantes du nom (séparées par des virgules)<input id="alias" value="${esc((p.alias || []).join(', '))}" placeholder="ex. Boubou, JPJB, Pat"></label>
    <p class="mute petit" style="margin-top:4px">Surnoms ou autres écritures utilisés dans les plannings : ils permettent de reconnaître la personne à l’import CSV. Si vous changez le prénom ou le nom, l’ancienne écriture est ajoutée ici automatiquement.</p>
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
    ${ps.map((x) => `<tr class="clic" data-id="${x.id}" style="${x.actif ? '' : 'opacity:.5'}"><td><a href="#/admin/personnes?id=${x.id}">${esc(nomP(x.id))}</a><div class="mute petit">${esc(x.email || 'pas d’email')}${(x.alias || []).length ? ' · aussi : ' + esc(x.alias.join(', ')) : ''}</div></td>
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
      profil_id: Number($('#profil').value) || null, prise_poste_specifique: hd || null, fin_poste_specifique: hf || null, actif: $('#actif').checked, recoit_escalade: $('#escalade').checked };
    // variantes du nom : saisies + ancienne écriture si le prénom ou le nom change
    const variantes = $('#alias').value.split(',').map((x) => x.trim()).filter(Boolean);
    if (p.id) {
      const ancien = `${p.prenom} ${p.nom || ''}`.trim(), nouveau = `${ligne.prenom} ${ligne.nom}`.trim();
      if (ancien && normCle(ancien) !== normCle(nouveau)) { variantes.push(ancien); if (p.prenom && normCle(p.prenom) !== normCle(ligne.prenom)) variantes.push(p.prenom); }
    }
    ligne.alias = [...new Map(variantes.filter((v) => normCle(v) && normCle(v) !== normCle(`${ligne.prenom} ${ligne.nom}`)).map((v) => [normCle(v), v])).values()];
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
    </tbody></table><p class="mute petit">Pause déjeuner : laissez vide si le profil n’en a pas (journée continue). Une intervention pendant la pause est une intervention d’astreinte : payée, sans effet sur les repos. Chaque modification est enregistrée immédiatement et tracée dans le journal.</p></section>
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
  reposHebdoHeures: 'Durée du repos cas 4 (h)', alerteRetourHeures: 'Rappel si ni retour ni confirmation après (h), renouvelé', indemniteSemaine: 'Indemnité d’astreinte par semaine (€ brut)', indemniteFerie: 'Supplément par jour férié dans la semaine (€ brut)', alerteRepetitionMinutes: 'Répétition de l’alerte tant que personne ne la prend en charge (min)', alerteEscaladeMinutes: 'Escalade vers la direction sans prise en charge après (min)', ferieCommeWeekend: 'Férié en semaine traité comme un week-end', lundiPentecoteFerie: 'Lundi de Pentecôte férié',
};
async function vueAdminRegles() {
  const v = E.ref.regles_versions[0];
  const p = { ...M.PARAMS_DEFAUT, ...(v?.params || {}) };
  $('#vue').innerHTML = ongletsAdmin('regles') + `<form id="fr" class="carte"><h2>Nouvelle version des règles</h2>
    <p class="mute">Une nouvelle version s’applique aux semaines qui commencent à partir de sa date d’effet. Les semaines déjà validées gardent leur calcul.</p>
    <div class="grille">${Object.entries(LIB_PARAMS).map(([k, l]) => typeof M.PARAMS_DEFAUT[k] === 'boolean'
      ? `<label class="c"><input type="checkbox" data-k="${k}" ${p[k] ? 'checked' : ''}>${esc(l)}</label>`
      : `<label class="f">${esc(l)}<input type="number" step="${k.startsWith('indemnite') ? '0.01' : '0.25'}" min="0" data-k="${k}" value="${p[k]}"></label>`).join('')}</div>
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

async function vueAdminSites(params) {
  const dom = params.get('d') || 'EU';
  const q = (params.get('q') || '').toLowerCase();
  const tous = E.ref.sites.filter((x) => x.domaine === dom || (!x.domaine && dom === 'AUTRE'));
  const liste = tous.filter((x) => !q || libSite(x).toLowerCase().includes(q))
    .sort((a, b) => (a.categorie || '').localeCompare(b.categorie || '', 'fr') || (a.secteur || '').localeCompare(b.secteur || '', 'fr') || a.nom.localeCompare(b.nom, 'fr'));
  const dl = (id, vals) => `<datalist id="${id}">${[...new Set(vals.filter(Boolean))].sort().map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;
  const champ = (x, k, lst) => `<input data-s="${x.id}" data-k="${k}" value="${esc(x[k] || '')}" ${lst ? `list="${lst}"` : ''} aria-label="${k}">`;
  const autres = E.ref.sites.some((x) => !x.domaine);
  $('#vue').innerHTML = ongletsAdmin('referentiels') + `<div class="onglets">${[['sites', 'Sites'], ['communes', 'Communes'], ['types_intervention', 'Types']].map(([k, l]) => `<a href="#/admin/referentiels?t=${k}" class="${k === 'sites' ? 'on' : ''}">${l}</a>`).join('')}</div>
    <div class="onglets">${Object.entries(DOMAINES).concat(autres ? [['AUTRE', 'Sans domaine']] : []).map(([k, l]) => `<a href="#/admin/referentiels?t=sites&d=${k}" class="${k === dom ? 'on' : ''}">${l} (${E.ref.sites.filter((x) => (x.domaine || 'AUTRE') === k).length})</a>`).join('')}</div>
    ${dl('l-cat', E.ref.sites.filter((x) => x.domaine === dom).map((x) => x.categorie))}${dl('l-sect', E.ref.sites.filter((x) => x.domaine === dom).map((x) => x.secteur))}
    <section class="carte"><h2>Nouvel ouvrage — ${esc(DOMAINES[dom] || 'sans domaine')}</h2>
      <form id="fn" class="ligne"><label class="f">Type d’ouvrage<input id="n-cat" list="l-cat" required placeholder="${dom === 'EU' ? 'PR, Usine…' : 'Réservoir, Source…'}"></label>
        <label class="f">Secteur (facultatif)<input id="n-sect" list="l-sect" placeholder="${dom === 'EU' ? 'ex. Chartreuse' : ''}"></label>
        <label class="f">Nom<input id="n-nom" required></label><button class="pri">Ajouter</button></form></section>
    <section class="carte"><div class="ligne" style="justify-content:space-between"><h2 style="margin:0">${liste.length} ouvrage(s)</h2><label class="f" style="flex:0 0 260px">Rechercher<input id="q" value="${esc(q)}"></label></div>
      <div class="scroll" style="margin-top:10px"><table><thead><tr><th>Domaine</th><th>Type d’ouvrage</th><th>Secteur</th><th>Nom</th><th>Commune</th><th>Actif</th></tr></thead><tbody>
      ${liste.map((x) => `<tr><td><select data-s="${x.id}" data-k="domaine" aria-label="domaine">${Object.entries(DOMAINES).map(([k, l]) => `<option value="${k}" ${x.domaine === k ? 'selected' : ''}>${l}</option>`).join('')}${x.domaine ? '' : '<option selected value="">—</option>'}</select></td>
        <td>${champ(x, 'categorie', 'l-cat')}</td><td>${champ(x, 'secteur', 'l-sect')}</td><td>${champ(x, 'nom')}</td>
        <td><select data-s="${x.id}" data-k="commune_id" aria-label="commune"><option value="">—</option>${E.ref.communes.map((c) => `<option value="${c.id}" ${x.commune_id === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></td>
        <td><input type="checkbox" data-s="${x.id}" data-k="actif" ${x.actif ? 'checked' : ''} aria-label="actif"></td></tr>`).join('')}
      </tbody></table></div>
      <p class="mute petit">Les listes de saisie se construisent à partir de ces champs : domaine → type d’ouvrage → secteur → ouvrage. Décochez « Actif » pour retirer un ouvrage des listes sans perdre l’historique.</p></section>`;
  const recharger = async () => { E.ref.sites = await api.liste('sites'); };
  $('#q').onchange = () => (location.hash = `#/admin/referentiels?t=sites&d=${dom}&q=${encodeURIComponent($('#q').value)}`);
  for (const el of document.querySelectorAll('[data-s]')) el.onchange = async () => {
    const k = el.dataset.k; let v = el.type === 'checkbox' ? el.checked : el.value.trim() || null;
    if (k === 'commune_id') v = v ? Number(v) : null;
    if (k === 'nom' && !v) return toast('Le nom est obligatoire.', true);
    if (await tenter(() => api.maj('sites', { id: Number(el.dataset.s) }, { [k]: v }), 'Enregistré.')) await recharger();
  };
  $('#fn').onsubmit = async (e) => {
    e.preventDefault();
    const ligne = { domaine: dom === 'AUTRE' ? null : dom, categorie: $('#n-cat').value.trim(), secteur: $('#n-sect').value.trim() || null, nom: $('#n-nom').value.trim() };
    if (await tenter(() => api.inserer('sites', ligne), 'Ouvrage ajouté.')) { await recharger(); vueAdminSites(params); }
  };
}

async function vueAdminReferentiels(params) {
  const t = params.get('t') || 'sites';
  if (t === 'sites') return vueAdminSites(params);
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


// ---------------------------------------------------------------- administration : unités et postes
async function vueAdminPostes() {
  const champ = (p, k, type = 'text', extra = '') => `<input type="${type}" data-po="${p.id}" data-k="${k}" value="${esc(p[k] ?? '')}" ${extra} aria-label="${k}">`;
  $('#vue').innerHTML = ongletsAdmin('postes') + E.ref.unites.map((u) => `<section class="carte" style="border-left:6px solid ${u.couleur}">
    <div class="ligne" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(u.nom)}</h2>
      <label class="f" style="flex:0 0 140px">Couleur<input type="color" data-uc="${u.id}" value="${u.couleur}" style="padding:2px;height:44px"></label></div>
    <div class="scroll"><table><thead><tr><th>Poste</th><th>Niveau</th><th class="n">Personnes / semaine</th><th>Intitulé de colonne dans le listing CSV</th><th class="n">Ordre</th><th>Actif</th></tr></thead><tbody>
    ${E.ref.postes.filter((p) => p.unite_id === u.id).map((p) => `<tr><td>${champ(p, 'libelle')}</td>
      <td><select data-po="${p.id}" data-k="niveau" aria-label="niveau">${Object.entries(NIV).map(([k, l]) => `<option value="${k}" ${p.niveau === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td>${champ(p, 'nb', 'number', 'min="0" max="6" style="max-width:90px"')}</td><td>${champ(p, 'entete_csv')}</td><td>${champ(p, 'ordre', 'number', 'style="max-width:80px"')}</td>
      <td><input type="checkbox" data-po="${p.id}" data-k="actif" ${p.actif ? 'checked' : ''} aria-label="actif"></td></tr>`).join('') || '<tr><td colspan="6" class="mute">Aucun poste.</td></tr>'}
    </tbody></table></div>
    <form class="ligne" data-ajout="${u.id}" style="margin-top:10px"><label class="f">Nouveau poste<input name="libelle" required placeholder="ex. Agent réseau AEP"></label>
      <label class="f" style="flex:0 0 190px">Niveau<select name="niveau">${Object.entries(NIV).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label><button class="pri">Ajouter</button></form>
  </section>`).join('') + `<p class="mute petit">L’intitulé de colonne doit correspondre exactement à l’en-tête de la colonne dans l’onglet Listing_Astreintes (majuscules et accents indifférents). Désactivez un poste plutôt que de le supprimer : l’historique est conservé.</p>`;
  const recharger = async () => { E.ref.postes = (await api.liste('postes')).sort((a, b) => a.ordre - b.ordre); E.ref.unites = (await api.liste('unites')).sort((a, b) => a.id - b.id); };
  for (const el of document.querySelectorAll('[data-po]')) el.onchange = async () => {
    const k = el.dataset.k; const val = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value.trim() || null;
    if (k === 'libelle' && !val) return toast('Le libellé est obligatoire.', true);
    if (await tenter(() => api.maj('postes', { id: Number(el.dataset.po) }, { [k]: val }), 'Enregistré.')) await recharger();
  };
  for (const el of document.querySelectorAll('[data-uc]')) el.onchange = async () => {
    if (await tenter(() => api.maj('unites', { id: Number(el.dataset.uc) }, { couleur: el.value }), 'Couleur enregistrée.')) { await recharger(); vueAdminPostes(); }
  };
  for (const f of document.querySelectorAll('form[data-ajout]')) f.onsubmit = async (e) => {
    e.preventDefault();
    const ordre = Math.max(0, ...E.ref.postes.map((p) => p.ordre)) + 1;
    const code = 'P_' + Date.now().toString(36).toUpperCase();
    if (await tenter(() => api.inserer('postes', { unite_id: Number(f.dataset.ajout), code, libelle: f.libelle.value.trim(), niveau: f.niveau.value, nb: 1, ordre }), 'Poste ajouté.')) { await recharger(); vueAdminPostes(); }
  };
}

// ---------------------------------------------------------------- administration : planning annuel (CSV)
const normTxt = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const normCle = (t) => normTxt(t).replace(/ /g, '');
function lireCsv(texte) {
  const premiere = texte.split(/\r?\n/)[0] || '';
  const sep = [';', '\t', ','].sort((a, b) => premiere.split(b).length - premiere.split(a).length)[0];
  const lignes = []; let ligne = [], champ = '', guil = false;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (guil) { if (c === '"') { if (texte[i + 1] === '"') { champ += '"'; i++; } else guil = false; } else champ += c; }
    else if (c === '"') guil = true;
    else if (c === sep) { ligne.push(champ); champ = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && texte[i + 1] === '\n') i++; ligne.push(champ); lignes.push(ligne); ligne = []; champ = ''; }
    else champ += c;
  }
  if (champ || ligne.length) { ligne.push(champ); lignes.push(ligne); }
  return lignes.map((l) => l.map((x) => x.trim()));
}
function lireDate(t) {
  let m = String(t).match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = String(t).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) return new Date(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]);
  return null;
}
const decouperNoms = (cell) => String(cell || '').split(/\s*(?:,|;|_\s|_|\/|\s+et\s+)\s*/).map((x) => x.trim()).filter(Boolean);

function indexNoms() {
  const idx = new Map(); const ajoute = (k, id) => { k = normCle(k); if (!k) return; if (!idx.has(k)) idx.set(k, new Set()); idx.get(k).add(id); };
  for (const p of E.personnes.values()) {
    if (!p.actif) continue;
    ajoute(`${p.prenom} ${p.nom}`, p.id); ajoute(`${p.nom} ${p.prenom}`, p.id); ajoute(p.prenom, p.id);
    for (const a of p.alias || []) ajoute(a, p.id);
  }
  return idx;
}
function resoudre(nom, uniteId, idx) {
  const cands = [...(idx.get(normCle(nom)) || [])];
  if (cands.length === 1) return cands[0];
  const dansUnite = cands.filter((id) => E.affect.some((a) => a.personne_id === id && a.unite_id === uniteId));
  return dansUnite.length === 1 ? dansUnite[0] : null;
}

async function vueAdminPlanning(params) {
  const an = Number(params.get('y')) || new Date().getFullYear() + 1;
  await chargerPersonnes();
  $('#vue').innerHTML = ongletsAdmin('planning') + `
    <section class="carte"><h2>Importer un planning annuel</h2>
      <p>Dans le classeur du planning, ouvrez l’onglet <b>Listing_Astreintes</b>, puis <i>Fichier → Enregistrer sous… → Texte CSV</i> (séparateur « ; », jeu de caractères UTF-8 de préférence). Chargez ce fichier ci-dessous : rien n’est enregistré avant votre confirmation.</p>
      <p class="mute petit">Colonnes attendues : « Date début » (le samedi ou le vendredi de la semaine), puis une colonne par poste dont l’intitulé correspond à la colonne « Intitulé CSV » de l’onglet Unités et postes. Plusieurs noms dans une case : séparez-les par une virgule. Les autres colonnes (ex. Direction Service) sont ignorées.</p>
      <label class="f">Fichier CSV<input type="file" id="fic" accept=".csv,text/csv,text/plain"></label>
      <div id="apercu"></div></section>
    <section class="carte"><h2>Exporter un planning</h2>
      <p>Produit un fichier au même format, à rouvrir dans le tableur ou à réimporter. Pour une année vide, il sert de modèle.</p>
      <div class="ligne"><label class="f" style="flex:0 0 140px">Année<select id="anx">${[an - 2, an - 1, an, an + 1].map((y) => `<option ${y === an - 1 ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <button class="pri" id="exp">Télécharger le CSV</button></div></section>`;

  $('#exp').onclick = async () => {
    const y = Number($('#anx').value), sems = semainesDeLAnnee(y);
    const postes = E.ref.postes.filter((p) => p.actif);
    const as = await api.liste('astreintes', { gte: { semaine_debut: sems[0] }, lte: { semaine_debut: sems.at(-1) } });
    const fr = (d) => d.toLocaleDateString('fr-FR');
    const cel = (x) => `"${String(x).replace(/"/g, '""')}"`;
    const lignes = [['Semaine', 'Date début', 'Date fin', ...postes.map((p) => p.entete_csv || p.libelle)].map(cel).join(';')];
    sems.forEach((s, i) => {
      const v = M.parseLocal(s);
      lignes.push([i + 1, fr(M.ajouterJours(v, 1)), fr(M.ajouterJours(v, 7)),
        ...postes.map((p) => as.filter((a) => a.semaine_debut === s && a.poste_id === p.id).map((a) => nomP(a.personne_id)).join(', '))].map(cel).join(';'));
    });
    const blob = new Blob(['﻿' + lignes.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = `Planning_astreintes_${y}.csv`; l.click();
    setTimeout(() => URL.revokeObjectURL(l.href), 1000);
  };

  $('#fic').onchange = async () => {
    const f = $('#fic').files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    let texte; try { texte = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { texte = new TextDecoder('windows-1252').decode(buf); }
    texte = texte.replace(/^﻿/, '');
    const lignes = lireCsv(texte);
    const iEntete = lignes.findIndex((l) => l.some((c) => normCle(c) === 'datedebut'));
    if (iEntete < 0) return ($('#apercu').innerHTML = '<div class="anom">Colonne « Date début » introuvable : est-ce bien l’onglet Listing_Astreintes ?</div>');
    const entete = lignes[iEntete]; const colDate = entete.findIndex((c) => normCle(c) === 'datedebut');
    const colonnes = entete.map((c, j) => ({ j, titre: c, poste: E.ref.postes.find((p) => p.actif && normCle(p.entete_csv || p.libelle) === normCle(c)) }));
    const ignorees = colonnes.filter((c) => !c.poste && c.j !== colDate && c.titre && !['semaine', 'datefin'].includes(normCle(c.titre)));
    const idx = indexNoms();
    const affect = []; const inconnus = new Map(); const semainesVues = new Set();
    for (const l of lignes.slice(iEntete + 1)) {
      const d = lireDate(l[colDate]); if (!d) continue;
      const sem = M.ymd(vendrediDe(d)); semainesVues.add(sem);
      for (const c of colonnes.filter((x) => x.poste)) for (const nom of decouperNoms(l[c.j])) {
        const pid = resoudre(nom, c.poste.unite_id, idx);
        affect.push({ sem, poste: c.poste, nom, pid });
        if (!pid) { const k = nom + '|' + c.poste.unite_id; inconnus.set(k, { nom, unite: c.poste.unite_id, n: (inconnus.get(k)?.n || 0) + 1 }); }
      }
    }
    const sems = [...semainesVues].sort();
    if (!sems.length) return ($('#apercu').innerHTML = '<div class="anom">Aucune semaine lue : vérifiez le format des dates (jj/mm/aaaa).</div>');
    const choixPers = (uid) => `<option value="">— ignorer ce nom —</option>` + [...E.personnes.values()].filter((p) => p.actif)
      .sort((a, b) => (E.affect.some((x) => x.personne_id === b.id && x.unite_id === uid) - E.affect.some((x) => x.personne_id === a.id && x.unite_id === uid)) || nomP(a.id).localeCompare(nomP(b.id)))
      .map((p) => `<option value="${p.id}">${esc(nomP(p.id))}</option>`).join('');
    $('#apercu').innerHTML = `<h3 style="margin-top:14px">Aperçu</h3>
      <p>${sems.length} semaines, du ${esc(fmtJ(sems[0]))} au ${esc(fmtJ(sems.at(-1)))} · ${affect.length} affectations lues.</p>
      <div class="scroll"><table><thead><tr><th>Colonne du fichier</th><th>Poste</th><th class="n">Affectations</th></tr></thead><tbody>
      ${colonnes.filter((c) => c.poste).map((c) => `<tr><td>${esc(c.titre)}</td><td>${pastille(c.poste.unite_id, c.poste.libelle)}</td><td class="n">${affect.filter((a) => a.poste === c.poste).length}</td></tr>`).join('')}
      </tbody></table></div>
      ${ignorees.length ? `<p class="mute petit">Colonnes ignorées : ${ignorees.map((c) => esc(c.titre)).join(', ')}.</p>` : ''}
      ${inconnus.size ? `<h3>Noms non reconnus (${inconnus.size})</h3><p class="mute petit">Choisissez la personne correspondante. Cochez « mémoriser » pour que ce nom soit reconnu aux prochains imports.</p>
        <div class="scroll"><table><thead><tr><th>Nom dans le fichier</th><th>Unité</th><th class="n">Fois</th><th>Personne</th><th>Mémoriser</th></tr></thead><tbody>
        ${[...inconnus.entries()].map(([k, x]) => `<tr><td>${esc(x.nom)}</td><td>${pastille(x.unite)}</td><td class="n">${x.n}</td><td><select data-inc="${esc(k)}">${choixPers(x.unite)}</select></td><td><input type="checkbox" data-mem="${esc(k)}" checked aria-label="mémoriser ${esc(x.nom)}"></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="badge b-ok">Tous les noms sont reconnus.</p>'}
      <label class="c" style="margin-top:12px"><input type="checkbox" id="rempl" checked> Remplacer le planning existant de ces semaines pour ces postes (les semaines validées ou avec des interventions sont toujours conservées)</label>
      <p><button class="pri" id="go">Importer le planning</button></p><div id="res"></div>`;

    $('#go').onclick = async () => {
      const b = $('#go'); b.disabled = true; b.textContent = 'Import en cours…';
      // correspondances choisies à la main (et mémorisées en alias si demandé)
      for (const sel of document.querySelectorAll('[data-inc]')) {
        if (!sel.value) continue;
        const k = sel.dataset.inc;
        for (const a of affect) if (!a.pid && a.nom + '|' + a.poste.unite_id === k) a.pid = sel.value;
        if (document.querySelector(`[data-mem="${CSS.escape(k)}"]`)?.checked) {
          const p = E.personnes.get(sel.value), nom = k.split('|')[0];
          if (p && !(p.alias || []).includes(nom)) await tenter(() => api.maj('personnes', { id: p.id }, { alias: [...(p.alias || []), nom] }));
        }
      }
      const aFaire = affect.filter((a) => a.pid);
      const existantes = await api.liste('astreintes', { gte: { semaine_debut: sems[0] }, lte: { semaine_debut: sems.at(-1) } });
      const rapport = []; let crees = 0, maj = 0, suppr = 0;
      const voulu = new Set(aFaire.map((a) => `${a.pid}|${a.sem}`));
      if ($('#rempl').checked) {
        const postesFichier = new Set(colonnes.filter((c) => c.poste).map((c) => c.poste.id));
        const candidates = existantes.filter((x) => postesFichier.has(x.poste_id) && semainesVues.has(x.semaine_debut) && x.statut !== 'validee' && !voulu.has(`${x.personne_id}|${x.semaine_debut}`));
        const avecSorties = candidates.length ? new Set((await api.liste('interventions', { in: { astreinte_id: candidates.map((x) => x.id) } })).map((i) => i.astreinte_id)) : new Set();
        for (const x of candidates) {
          if (avecSorties.has(x.id)) { rapport.push(`Conservée (interventions saisies) : ${nomP(x.personne_id)}, semaine du ${fmtJ(x.semaine_debut)}`); continue; }
          if (await tenter(() => api.suppr('astreintes', { id: x.id }))) { suppr++; existantes.splice(existantes.indexOf(x), 1); }
        }
      }
      const nouvelles = []; const dejaVu = new Set();
      for (const a of aFaire) {
        const cle = `${a.pid}|${a.sem}`; if (dejaVu.has(cle)) { rapport.push(`Doublon dans le fichier : ${nomP(a.pid)}, semaine du ${fmtJ(a.sem)}`); continue; } dejaVu.add(cle);
        const ex = existantes.find((x) => x.personne_id === a.pid && x.semaine_debut === a.sem);
        if (!ex) nouvelles.push({ personne_id: a.pid, unite_id: a.poste.unite_id, semaine_debut: a.sem, poste_id: a.poste.id, niveau: a.poste.niveau, commentaire: 'Import planning CSV' });
        else if (ex.unite_id !== a.poste.unite_id) rapport.push(`Conflit : ${nomP(a.pid)} est déjà d’astreinte en ${nomU(ex.unite_id)} la semaine du ${fmtJ(a.sem)} (fichier : ${a.poste.libelle})`);
        else if (ex.poste_id !== a.poste.id) { if (await tenter(() => api.maj('astreintes', { id: ex.id }, { poste_id: a.poste.id, niveau: a.poste.niveau }))) maj++; }
      }
      for (let i = 0; i < nouvelles.length; i += 200) {
        const lot = nouvelles.slice(i, i + 200);
        if (await tenter(() => api.insererPlusieurs('astreintes', lot))) crees += lot.length;
      }
      const ignores = affect.filter((a) => !a.pid).length;
      toast(`Planning importé : ${crees} créées, ${maj} mises à jour, ${suppr} retirées.`);
      $('#res').innerHTML = `<div class="carte" style="background:var(--rest)"><b>${crees}</b> semaines créées · <b>${maj}</b> mises à jour · <b>${suppr}</b> retirées${ignores ? ` · ${ignores} noms ignorés` : ''}.
        ${rapport.length ? `<ul>${rapport.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}</div>`;
      b.textContent = 'Terminé';
    };
  };
}

// ---------------------------------------------------------------- routeur
// ---------------------------------------------------------------- vue : bilan d'astreinte à envoyer par mail
const JOURS_L = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const jourTxt = (d) => `${JOURS_L[d.getDay()]} ${d.getDate()} ${d.toLocaleDateString('fr-FR', { month: 'long' })}`;
const hTxt = (d) => { const h = d.getHours(), m = d.getMinutes(); return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`; };
const dureeTxt = (h) => { const m = Math.round(h * 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`; };
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function periodeTxt(du, au) {
  const j1 = M.jour(du), j2 = M.jour(au.getHours() === 0 && au.getMinutes() === 0 ? new Date(au.getTime() - 1) : au);
  const nbJ = Math.round((j2 - j1) / 86400000);
  const mois = (d) => d.toLocaleDateString('fr-FR', { month: 'long' });
  if (nbJ === 0) return `de la journée du ${jourTxt(du)}`;
  if (nbJ === 1 && du.getHours() >= 12 && au.getHours() <= 12) return `de la nuit du ${JOURS_L[du.getDay()]} ${du.getDate()} au ${jourTxt(au)}`;
  if (du.getDay() === 5 && nbJ <= 3 && [0, 1].includes(j2.getDay())) return `du week-end du ${du.getDate()}${mois(du) !== mois(j2) ? ` ${mois(du)}` : ''} au ${j2.getDate()} ${mois(j2)}`;
  return `du ${jourTxt(du)} au ${jourTxt(j2)}`;
}

async function vueBilanAstreinte(params) {
  if (role() === 'agent') return ($('#vue').innerHTML = '<p>Réservé aux encadrants.</p>');
  const v = params.get('v') ? M.parseLocal(params.get('v')) : vendrediDe(new Date());
  // Les semaines chargées suivent la période choisie (pas seulement la semaine affichée)
  let as = [], inters = [];
  const dejaCharge = new Set();
  const charger = async (du, au) => {
    const semaines = [];
    for (let w = M.ajouterJours(vendrediDe(du), -7); w <= vendrediDe(au); w = M.ajouterJours(w, 7)) if (!dejaCharge.has(M.ymd(w))) semaines.push(M.ymd(w));
    if (!semaines.length) return;
    const nv = await api.liste('astreintes', { in: { semaine_debut: semaines } });
    const ni = nv.length ? await api.liste('interventions', { in: { astreinte_id: nv.map((a) => a.id) }, order: 'depart' }) : [];
    as = as.concat(nv); inters = inters.concat(ni); semaines.forEach((w) => dejaCharge.add(w));
  };
  await charger(M.aHeure(v, 12), M.aHeure(M.ajouterJours(v, 7), 12));
  // unités proposées : celles que je peux voir ; cochées par défaut : celles que je gère (ou toutes pour la direction)
  const unites = E.ref.unites.filter((u) => u.actif !== false && (estAdmin() || estDirection() || peutGerer(u.id))).map((u) => u.id)
    .sort((x, y) => nomU(x).localeCompare(nomU(y), 'fr'));
  const parDefaut = (u) => (estAdmin() ? as.some((a) => a.unite_id === u && a.personne_id === E.moi.id) || E.affect.some((f) => f.personne_id === E.moi.id && f.unite_id === u && f.est_encadrant) : peutGerer(u) || estDirection());
  const maintenant = new Date(); maintenant.setSeconds(0, 0);
  const fin = new Date(Math.min(maintenant.getTime(), M.aHeure(M.ajouterJours(v, 7), 12).getTime()));
  const raccourcis = [
    ['Toute la semaine', M.aHeure(v, 12), fin],
    ['Ce week-end', M.aHeure(v, 12), new Date(Math.min(fin.getTime(), M.aHeure(M.ajouterJours(v, 3), 8).getTime()))],
    ['La nuit dernière', M.aHeure(M.ajouterJours(M.jour(maintenant), -1), 16), new Date(Math.min(maintenant.getTime(), M.aHeure(M.jour(maintenant), 8).getTime()))],
  ];
  $('#vue').innerHTML = `<h1>Bilan d’astreinte</h1>
    <p class="mute">Semaine du ${esc(fmtL(v))} au ${esc(fmtL(M.ajouterJours(v, 7)))} · <a href="#/bilan-astreinte?v=${M.ymd(M.ajouterJours(v, -7))}">semaine précédente</a>${M.ajouterJours(v, 7) <= new Date() ? ` · <a href="#/bilan-astreinte?v=${M.ymd(M.ajouterJours(v, 7))}">semaine suivante</a>` : ''}</p>
    <section class="carte">
      <div class="ligne">${raccourcis.map(([l], k) => `<button type="button" data-r="${k}">${l}</button>`).join('')}</div>
      <div class="ligne" style="margin-top:10px"><label class="f">Du<input type="datetime-local" id="du" value="${isoLocal(raccourcis[0][1])}"></label>
        <label class="f">Au<input type="datetime-local" id="au" value="${isoLocal(raccourcis[0][2])}"></label></div>
      <div class="ligne" style="margin-top:10px">${unites.map((u) => `<label class="c"><input type="checkbox" data-u="${u}" ${parDefaut(u) ? 'checked' : ''}> ${pastille(u)}</label>`).join('') || '<span class="mute">Aucune astreinte visible cette semaine.</span>'}</div>
      <div class="ligne" style="margin-top:6px"><label class="c"><input type="checkbox" id="o-motif" checked> Détail (type, lieu, compte rendu)</label>
        <label class="c"><input type="checkbox" id="o-repos" checked> Repos compensateurs</label></div></section>
    <section class="carte"><label class="f">Destinataires<input id="dest" autocomplete="off"></label>
      <label class="f" style="margin-top:8px">Objet<input id="objet"></label>
      <label class="f" style="margin-top:8px">Message (modifiable avant envoi)<textarea id="texte" rows="18" style="font-family:inherit"></textarea></label>
      <p class="ligne" style="gap:8px"><button class="pri" id="copier">Copier le message</button><button id="copier-dest">Copier les destinataires</button><a class="btn" id="mailto" href="#">Ouvrir dans ma messagerie</a></p>
      <p class="petit" id="long" hidden style="color:var(--acc)">Message long : certaines messageries le coupent à l’ouverture. Si c’est le cas, utilisez « Copier le message » puis collez-le dans votre mail.</p>
      <p class="mute petit">Les informations personnelles des abonnés (nom, adresse, téléphone) ne sont jamais reprises dans ce message.</p></section>`;

  const nomType = (tid) => E.ref.types_intervention.find((t) => t.id === tid)?.libelle;
  const nomSite = (i) => libSite(E.ref.sites.find((x) => x.id === i.site_id)) || i.site_libre;
  const nomCommune = (cid) => E.ref.communes.find((c) => c.id === cid)?.nom;
  const generer = async () => {
    const du = new Date($('#du').value), au = new Date($('#au').value);
    if (isNaN(du) || isNaN(au) || au <= du) { $('#texte').value = 'Choisissez une période valide (la fin doit être après le début).'; return; }
    try { await charger(du, au); } catch (e) { toast(e.message, true); return; }
    const us = [...document.querySelectorAll('[data-u]')].filter((x) => x.checked).map((x) => Number(x.dataset.u));
    const asSel = as.filter((a) => us.includes(a.unite_id));
    const prenoms = new Map();
    for (const a of asSel) { const p = E.personnes.get(a.personne_id); if (p) prenoms.set(a.personne_id, p); }
    const nomCourt = (id) => { const p = prenoms.get(id) || E.personnes.get(id); if (!p) return '—';
      const homonyme = [...prenoms.values()].some((q) => q.id !== p.id && q.prenom === p.prenom);
      return homonyme && p.nom ? `${p.prenom} ${p.nom.charAt(0)}.` : p.prenom; };
    const liste = inters.filter((i) => asSel.some((a) => a.id === i.astreinte_id) && new Date(i.depart) < au && (!i.retour || new Date(i.retour) > du))
      .sort((x, y) => new Date(x.depart) - new Date(y.depart));
    const detail = $('#o-motif').checked;
    let t = `Bonjour,\n\nVoici le bilan de l’astreinte ${periodeTxt(du, au)}${us.length ? ` (${us.map(nomU).join(', ')})` : ''}.\n`;
    if (!liste.length) t += `\nAucune intervention à signaler.\n`;
    let jourCourant = '';
    let total = 0, nuit = 0;
    for (const i of liste) {
      const a = as.find((x) => x.id === i.astreinte_id); const d = new Date(i.depart), r = i.retour ? new Date(i.retour) : null;
      const j = majuscule(jourTxt(d));
      if (j !== jourCourant) { t += `\n${j}\n`; jourCourant = j; }
      const qui = nomCourt(a.personne_id), enc = a.niveau === 'encadrant';
      const quand = r ? `de ${hTxt(d)} à ${hTxt(r)}${M.jour(r).getTime() !== M.jour(d).getTime() ? ` le ${jourTxt(r)}` : ''} (${dureeTxt((r - d) / 3600000)})` : `depuis ${hTxt(d)} (toujours en cours)`;
      const lieu = [nomCommune(i.commune_id), nomSite(i)].filter(Boolean).join(', ');
      const quoi = nomType(i.type_id);
      let ligne = !enc ? `- Intervention de ${qui} ${quand}`
        : i.sur_place === true ? `- Intervention de ${qui} sur le terrain ${quand}`
        : i.sur_place === false ? `- ${qui} a assuré une gestion à distance ${quand}`
        : `- Intervention de ${qui} (encadrement) ${quand}`;
      if (detail) {
        const quoiLieu = [quoi && `« ${quoi} »`, lieu].filter(Boolean).join(', ');
        if (quoiLieu) ligne += ` — ${quoiLieu}`;
        if (i.motif) ligne += ` : ${i.motif.replace(/\s+/g, ' ').trim()}`;
        if (i.abonne?.suite || i.abonne?.report) ligne += ` (${[i.abonne.suite, i.abonne.report && 'report en heures ouvrées'].filter(Boolean).join(', ')})`;
      }
      t += ligne.replace(/\s*\.?$/, '.') + '\n';
      if (r) { total += (r - d) / 3600000; nuit += M.heuresNuit(d, r, M.PARAMS_DEFAUT); }
    }
    if (liste.length) t += `\nAu total : ${liste.length} intervention${liste.length > 1 ? 's' : ''}, ${dureeTxt(total)}${nuit > 0.01 ? ` dont ${dureeTxt(nuit)} de nuit` : ''}.\n`;
    if ($('#o-repos').checked) {
      const repos = [];
      for (const a of asSel) {
        const res = calculer(a, inters.filter((i) => i.astreinte_id === a.id));
        for (const f of res.fenetres || []) if (f.cas && f.debut < au && f.fin > du) repos.push(`- ${nomCourt(a.personne_id)} : ${f.dureeRepos} h de repos (${f.cas.libelle.split(' — ')[0].toLowerCase()}), reprise au plus tôt ${jourTxt(f.reprise)} à ${hTxt(f.reprise)}.`);
      }
      if (repos.length) t += `\nRepos compensateurs :\n${repos.join('\n')}\n`;
    }
    t += `\nBonne journée,\n${E.moi.prenom} ${E.moi.nom || ''}`.trimEnd() + '\n';
    $('#texte').value = t;
    $('#objet').value = `Bilan d’astreinte ${periodeTxt(du, au)}`.replace('Bilan d’astreinte de la', 'Bilan d’astreinte — la').replace('Bilan d’astreinte du', 'Bilan d’astreinte —').replace('Bilan d’astreinte de', 'Bilan d’astreinte —');
    // destinataires : encadrants des unités cochées + direction, sauf moi
    const ids = new Set([
      ...E.affect.filter((f) => us.includes(f.unite_id) && f.est_encadrant).map((f) => f.personne_id),
      ...[...E.personnes.values()].filter((p) => p.recoit_escalade).map((p) => p.id)]);
    ids.delete(E.moi.id);
    $('#dest').value = [...ids].map((id) => E.personnes.get(id)).filter((p) => p?.actif && p.email).map((p) => p.email).sort().join('; ');
    majMailto();
  };
  const majMailto = () => {
    const to = $('#dest').value.split(/[;,\s]+/).filter(Boolean).join(',');
    $('#mailto').href = `mailto:${to}?subject=${encodeURIComponent($('#objet').value)}&body=${encodeURIComponent($('#texte').value)}`;
    $('#long').hidden = $('#mailto').href.length < 1800;
  };
  const copier = async (txt, msg) => { try { await navigator.clipboard.writeText(txt); toast(msg); } catch { toast('Copie impossible : sélectionnez le texte et faites Ctrl+C.', true); } };
  for (const b of document.querySelectorAll('[data-r]')) b.onclick = () => { const [, d, f] = raccourcis[Number(b.dataset.r)]; $('#du').value = isoLocal(d); $('#au').value = isoLocal(f); generer(); };
  for (const el of document.querySelectorAll('#du, #au, [data-u], #o-motif, #o-repos')) el.onchange = generer;
  for (const el of document.querySelectorAll('#dest, #objet, #texte')) el.oninput = majMailto;
  $('#copier').onclick = () => copier($('#texte').value, 'Message copié : collez-le dans votre mail.');
  $('#copier-dest').onclick = () => copier($('#dest').value, 'Destinataires copiés.');
  generer();
}

// ---------------------------------------------------------------- vue : aide
function vueAide() {
  const r = role(), gere = r === 'admin' || r === 'encadrant';
  const bloc = (titre, html, ouvert = false) => `<details class="aide"${ouvert ? ' open' : ''}><summary>${titre}</summary><div>${html}</div></details>`;
  $('#vue').innerHTML = `<h1>Aide</h1>
    <p class="mute" style="max-width:75ch">Cette application remplace le classeur Suivi_Astreintes : on y note les interventions d’astreinte, et elle calcule automatiquement les repos compensateurs dus, les heures payées (jour, nuit, dimanche et férié) et les bilans.</p>
    <div class="onglets" style="margin:12px 0"><a href="#aide-guide" class="on">Guide d’utilisation</a><a href="#aide-simu">Simulateur de repos</a></div>

    <section id="aide-guide" class="carte">
    ${bloc('Le principe en 30 secondes', `<ul>
      <li>Une <b>semaine d’astreinte</b> va du vendredi (prise d’astreinte) au vendredi suivant.</li>
      <li>Pour chaque intervention, on note l’<b>heure de départ du domicile</b> et l’<b>heure de retour au domicile</b>.</li>
      <li>L’application en déduit le <b>repos obligatoire</b> (11 h ou 35 h selon le cas) et l’<b>heure de reprise au plus tôt</b>.</li>
      <li>En fin de semaine, l’encadrant <b>valide</b> : la semaine est alors figée pour la paie.</li></ul>`, true)}

    ${bloc('Pendant mon astreinte : « Je pars en intervention » / « Je suis rentré(e) chez moi »', `<ol>
      <li>Ouvrez <a href="#/">Aujourd’hui</a> au moment de partir et appuyez sur <b>Je pars en intervention</b>. Ajoutez un commentaire si besoin (site, motif).</li>
      <li>De retour chez vous, appuyez sur <b>Je suis rentré(e) chez moi</b>. L’heure est notée automatiquement, vous pouvez la corriger.</li>
      <li>Oublié sur le moment ? Ouvrez votre semaine dans <a href="#/mes">Mes astreintes</a> et utilisez <b>Ajouter une intervention</b> avec les bonnes heures.</li></ol>
      <p>Une intervention sans heure de retour reste « en cours ». Toutes les ${M.PARAMS_DEFAUT.alerteRetourHeures} h sans retour ni confirmation, vous recevez un rappel et vos encadrants une alerte. Sur une intervention longue (casse, réparation), appuyez sur <b>Toujours en intervention</b> : le délai repart pour ${M.PARAMS_DEFAUT.alerteRetourHeures} h et vos encadrants voient l’heure de votre confirmation.</p>
      <p>La carte <b>Équipe d’astreinte cette semaine</b> indique qui est d’astreinte avec vous (elle bascule sur la nouvelle semaine le vendredi à minuit).</p>`)}

    ${bloc('Lire le résultat d’une semaine', `<ul>
      <li>La <b>frise</b> montre chaque nuit et le week-end : en gris les heures de poste, en couleur les interventions, en orange les repos dus.</li>
      <li><b>Cas 1</b> : plus de 4 h d’intervention entre 22 h et 7 h dans la nuit → 11 h de repos.</li>
      <li><b>Cas 2</b> : moins de 7 h de repos continu dans la nuit → 11 h de repos.</li>
      <li><b>Cas 3</b> : deuxième nuit de la semaine avec un repos entre 7 h et 9 h → 11 h de repos.</li>
      <li><b>Cas 4</b> : pas 24 h de repos continu sur le week-end → 35 h de repos.</li>
      <li>Le repos se compte à partir de la fin de la dernière intervention. Les jours fériés sont pris en compte automatiquement.</li></ul>
      <p class="mute">Pour tester une situation sans rien enregistrer, utilisez le <a href="#aide-simu">simulateur</a> plus bas.</p>`)}

    ${bloc('Mes astreintes et mon bilan', `<ul>
      <li><a href="#/mes">Mes astreintes</a> liste toutes vos semaines, avec le nombre d’interventions et de repos ; cliquez sur une semaine pour le détail.</li>
      <li><a href="#/bilans">${r === 'agent' ? 'Mon bilan' : 'Bilans'}</a> totalise les heures (jour, nuit, dimanche/férié), les interventions et les repos sur l’année, avec graphiques et export CSV.</li>
      <li><b>Mon bilan financier</b> (en bas du bilan) : estimation en euros bruts de vos indemnités d’astreinte et de vos interventions. Saisissez vos taux d’heures supplémentaires (bulletin de paie, lignes IHTS) : ils restent sur votre appareil uniquement.</li></ul>`)}

    ${gere ? bloc('Encadrants : planning, saisie et validation', `<ul>
      <li><a href="#/planning">Planning</a> : choisissez l’unité puis l’agent de chaque poste, semaine par semaine. Le bouton <b>Semaine en cours</b> vous ramène à la semaine actuelle.</li>
      <li>Vous ne voyez et ne modifiez que les unités que vous encadrez.</li>
      <li>Dans une semaine, vous pouvez ajouter, corriger ou supprimer les interventions (site, type d’intervention, commentaire). Pour un appel d’abonné, cochez <b>Intervention chez un abonné</b> : nom, adresse, téléphone, n° de compteur, nombre d’appels, suite (dépannage / travaux) et report.</li>
      <li><b>Bilan d’astreinte par mail</b> : bouton <b>✉ Rédiger le bilan d’astreinte</b> sur la page Aujourd’hui. Choisissez la période (semaine, week-end, nuit dernière) et les unités : le message est rédigé automatiquement (interventions jour par jour, total, repos compensateurs), modifiable, avec les destinataires (encadrants et direction). Copiez-le dans votre mail ou ouvrez directement votre messagerie. Les données personnelles des abonnés n’y figurent jamais.</li>
      <li><b>Interventions en cours</b> (page Aujourd’hui) : une intervention sans retour ni confirmation de l’agent depuis plus de ${M.PARAMS_DEFAUT.alerteRetourHeures} h s’affiche en alerte, et vous recevez une notification (renouvelée toutes les ${M.PARAMS_DEFAUT.alerteRetourHeures} h). Appuyez sur <b>Je m’en occupe</b> : les autres voient qui a pris l’alerte et les répétitions s’arrêtent. Sans prise en charge, l’alerte est répétée toutes les ${M.PARAMS_DEFAUT.alerteRepetitionMinutes} min, puis transmise à l’encadrement de direction au bout de ${M.PARAMS_DEFAUT.alerteEscaladeMinutes} min. Appelez l’agent, puis <b>Noter le retour maintenant</b>.</li>
      <li><b>Valider</b> une semaine la fige pour la paie (impossible tant qu’une intervention est en cours ou hors période d’astreinte). Dans le Planning, <b>Valider les semaines sans erreur</b> valide d’un coup toutes les semaines terminées.</li></ul>`) : ''}

    ${r === 'admin' ? bloc('Administrateur', `<ul>
      <li><b>Nouvel agent</b> : <a href="#/admin/personnes">Administration → Personnes</a>, créez la fiche avec son adresse <i>prenom.nom@paysvoironnais.com</i>, son unité, son niveau et son profil horaire. Puis dans Supabase : Authentication → Users → <i>Add user</i> avec la même adresse, un mot de passe provisoire et « Auto confirm ». Il changera son mot de passe via le bouton <b>Mot de passe</b>.</li>
      <li><b>Planning de l’année suivante</b> : <a href="#/admin/planning">Importer / exporter un planning (CSV)</a>, au même format que l’onglet Listing_Astreintes.</li>
      <li><b>Horaires et régimes</b> (classique / orange / rouge, pauses déjeuner), <b>Règles</b> (versionnées par date d’effet : une nouvelle règle ne modifie pas le passé), <b>Fériés</b> (ponts à ajouter), <b>Sites</b>, <b>Unités et postes</b>.</li>
      <li>Ne jamais mettre la clé secrète (« service_role ») dans l’application : seule la clé publique y figure.</li></ul>`) : ''}

    ${bloc('Recevoir les alertes sur mon téléphone', `<ol>
      <li>Sur la page <a href="#/">Aujourd’hui</a>, appuyez sur <b>Activer les alertes</b> et acceptez les notifications.</li>
      <li>À faire sur chaque appareil (téléphone, PC). Sur <b>iPhone</b>, installez d’abord l’application sur l’écran d’accueil (rubrique suivante) et ouvrez-la depuis l’icône.</li>
      <li>Vous recevez ensuite un rappel si votre intervention reste ouverte ${M.PARAMS_DEFAUT.alerteRetourHeures} h sans retour ni confirmation ; les encadrants reçoivent l’alerte des agents de leurs unités, répétée toutes les ${M.PARAMS_DEFAUT.alerteRepetitionMinutes} min tant que personne ne l’a prise en charge, puis la direction au bout de ${M.PARAMS_DEFAUT.alerteEscaladeMinutes} min.</li>
      <li><b>La nuit</b> : dans les réglages Android → Applications → Chrome (ou l’application installée) → Notifications, choisissez un son fort et activez <i>Ignorer Ne pas déranger</i>.</li></ol>
      <p class="mute">Pour arrêter : lien « désactiver » sur la page Aujourd’hui. La déconnexion coupe aussi les alertes de l’appareil : après reconnexion, réactivez-les.</p>`)}

    ${bloc('Installer l’application sur un téléphone', `<ul>
      <li><b>Android (Chrome)</b> : menu ⋮ → <i>Ajouter à l’écran d’accueil</i>.</li>
      <li><b>iPhone (Safari)</b> : bouton Partager → <i>Sur l’écran d’accueil</i>.</li>
      <li>L’application s’ouvre alors comme une appli classique, sans passer par Citrix.</li></ul>`)}

    ${bloc('Problèmes fréquents', `<ul>
      <li><b>Mot de passe oublié</b> : demandez à un administrateur de vous en redonner un provisoire.</li>
      <li><b>L’affichage ne change pas après une mise à jour</b> : rechargez la page (Ctrl+F5 sur ordinateur), ou fermez puis rouvrez l’application.</li>
      <li><b>« Semaine validée, modification impossible »</b> : demandez à l’administrateur de la rouvrir.</li>
      <li><b>Une intervention est refusée car elle en chevauche une autre</b> : deux interventions d’un même agent ne peuvent pas se superposer ; corrigez les heures.</li></ul>`)}
    </section>

    <section id="aide-simu" class="carte" style="margin-top:16px">
      <div class="ligne" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Simulateur de repos</h2>
        <a class="btn" href="demo/index.html" target="_blank" rel="noopener">Ouvrir en plein écran</a></div>
      <p class="mute">Testez une semaine fictive : rien n’est enregistré. Les boutons d’exemple chargent les situations types.</p>
      <iframe id="simu" src="demo/index.html" title="Simulateur de repos d’astreinte" style="width:100%;height:1400px;border:1px solid var(--line);border-radius:6px;background:var(--bg)"></iframe>
    </section>`;
  // Liens internes (#aide-…) : défilement sans changer de route
  for (const a of document.querySelectorAll('a[href^="#aide-"]')) a.onclick = (e) => { e.preventDefault(); document.querySelector(a.getAttribute('href')).scrollIntoView({ behavior: 'smooth' }); };
  // Hauteur du simulateur ajustée à son contenu
  const f = $('#simu');
  const ajuste = () => { try { f.style.height = (f.contentDocument.documentElement.scrollHeight + 4) + 'px'; } catch {} };
  f.onload = () => { ajuste(); try { new ResizeObserver(ajuste).observe(f.contentDocument.body); } catch {} };
}

const ROUTES = [
  { re: /^#\/?$/, vue: vueAccueil, nav: 'Aujourd’hui', lien: '#/' },
  { re: /^#\/planning/, vue: vuePlanning, nav: 'Planning', lien: '#/planning', si: () => unitesGerables().length > 0 },
  { re: /^#\/semaine\/([\w-]+)/, vue: (p, m) => vueSemaine(m[1]) },
  { re: /^#\/mes/, vue: vueMes, nav: 'Mes astreintes', lien: '#/mes' },
  { re: /^#\/mot-de-passe/, vue: vueMotDePasse },
  { re: /^#\/bilans/, vue: vueBilans, nav: 'Bilans', lien: '#/bilans' },
  { re: /^#\/admin\/horaires/, vue: vueAdminHoraires, si: estAdmin },
  { re: /^#\/admin\/regles/, vue: vueAdminRegles, si: estAdmin },
  { re: /^#\/admin\/feries/, vue: vueAdminFeries, si: estAdmin },
  { re: /^#\/admin\/referentiels/, vue: vueAdminReferentiels, si: estAdmin },
  { re: /^#\/admin\/planning/, vue: vueAdminPlanning, si: estAdmin },
  { re: /^#\/admin\/postes/, vue: vueAdminPostes, si: estAdmin },
  { re: /^#\/admin/, vue: vueAdminPersonnes, nav: 'Administration', lien: '#/admin/personnes', si: estAdmin },
  { re: /^#\/aide/, vue: vueAide, nav: 'Aide', lien: '#/aide' },
  { re: /^#\/bilan-astreinte/, vue: vueBilanAstreinte },
];
const majHauteurBarre = () => document.documentElement.style.setProperty('--barre-h', ($('.barre')?.offsetHeight || 0) + 'px');
addEventListener('resize', majHauteurBarre);
async function router() {
  majHauteurBarre();
  const h = location.hash || '#/';
  const [chemin, qs] = h.split('?');
  const r = ROUTES.find((x) => x.re.test(chemin) && (!x.si || x.si())) || ROUTES[0];
  $('#nav').innerHTML = ROUTES.filter((x) => x.nav && (!x.si || x.si())).map((x) => `<a href="${x.lien}" class="${x === r || (x.lien.startsWith('#/admin') && chemin.startsWith('#/admin')) ? 'on' : ''}">${x.nav === 'Bilans' && role() === 'agent' ? 'Mon bilan' : x.nav}</a>`).join('');
  $('#vue').innerHTML = '<p class="mute">Chargement…</p>';
  window.scrollTo(0, 0);
  try { await r.vue(new URLSearchParams(qs || ''), chemin.match(r.re)); }
  catch (e) { console.error(e); $('#vue').innerHTML = `<div class="anom">Erreur : ${esc(e.message)}</div>`; }
}

async function demarrer() {
  try {
    try { E.session = await api.session(); }
    catch (e) {
      if (e.message !== 'DELAI_SESSION') throw e;
      // Session bloquée (souvent après une déconnexion interrompue) : on repart propre
      try { localStorage && Object.keys(localStorage).filter((k) => k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k)); } catch (_) {}
      if (!sessionStorage.getItem('reinitSession')) { sessionStorage.setItem('reinitSession', '1'); return location.reload(); }
      sessionStorage.removeItem('reinitSession');
      return vueConnexion('Le serveur met du temps à répondre. Vérifiez votre connexion puis reconnectez-vous.');
    }
    sessionStorage.removeItem('reinitSession');
    if (!E.session) return vueConnexion();
    await chargerTout();
    if (!E.moi) { await api.deconnexion(); return vueConnexion('Votre compte n’est pas enregistré ou a été désactivé. Contactez un administrateur.'); }
    $('#qui').innerHTML = `<span>${esc(nomP(E.moi.id))} · ${esc(ROLES[role()])}</span><a class="btn" href="#/mot-de-passe" style="min-height:36px;border-color:#555;background:transparent;color:inherit">Mot de passe</a><button id="deco">Déconnexion</button>`;
    $('#deco').onclick = async () => { try { await desactiverAlertes(); } catch (e) { console.warn(e); } await api.deconnexion(); location.hash = ''; location.reload(); };
    if (pushPossible()) navigator.serviceWorker.register('sw.js').catch((e) => console.warn(e));
    window.onhashchange = router;
    router();
  } catch (e) { console.error(e); $('#vue').innerHTML = `<div class="anom">Impossible de se connecter au serveur : ${esc(e.message)}</div>`; }
}
demarrer();
