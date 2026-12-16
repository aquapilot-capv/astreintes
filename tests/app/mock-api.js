// Fausse API en mémoire, même interface que app/api.js — pour les tests d'interface uniquement.
(function () {
  const D = JSON.parse(JSON.stringify(window.__MOCK_DATA__));
  for (const t of ['astreintes', 'interventions', 'journal']) D[t] = D[t] || [];
  const uid = () => crypto.randomUUID();
  let seq = 100000;
  const match = (r, f = {}) =>
    Object.entries(f.eq || {}).every(([k, v]) => (v === null ? r[k] == null : r[k] === v)) &&
    Object.entries(f.gte || {}).every(([k, v]) => r[k] >= v) &&
    Object.entries(f.lte || {}).every(([k, v]) => r[k] <= v) &&
    Object.entries(f.in || {}).every(([k, v]) => v.includes(r[k]));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const overlap = (row, ignore) => (D.interventions || []).some((i) => i.id !== ignore && i.astreinte_id === row.astreinte_id &&
    new Date(i.depart) < (row.retour ? new Date(row.retour) : Infinity) && new Date(row.depart) < (i.retour ? new Date(i.retour) : Infinity));
  window.__API_LOG__ = [];
  window.__API_MOCK__ = {
    async session() { return window.__MOCK_UID__ ? { user: { id: window.__MOCK_UID__ } } : null; },
    onAuth() {},
    async envoyerCode() {}, async verifierCode() {}, async deconnexion() {}, async connexionMotDePasse() {}, async changerMotDePasse() {},
    async liste(t, f = {}) {
      let r = (D[t] || []).filter((x) => match(x, f));
      if (f.order) r.sort((a, b) => (a[f.order] < b[f.order] ? -1 : a[f.order] > b[f.order] ? 1 : 0) * (f.desc ? -1 : 1));
      return clone(r);
    },
    async inserer(t, l) {
      window.__API_LOG__.push(['inserer', t, l]);
      const row = { ...l };
      if (t === 'interventions') { if (row.retour && new Date(row.retour) <= new Date(row.depart)) throw new Error('Le retour doit être après le départ.'); if (overlap(row)) throw new Error('Cette sortie chevauche une autre sortie du même agent.'); }
      if (['astreintes', 'interventions', 'personnes'].includes(t)) row.id = uid();
      if (t === 'astreintes' && (D.astreintes || []).some((a) => a.personne_id === row.personne_id && a.semaine_debut === row.semaine_debut)) throw new Error('Cet agent est déjà d’astreinte cette semaine (dans une autre unité ?).');
      else if (!('id' in row) && t !== 'affectations' && t !== 'jours_feries' && t !== 'horaires_profil') row.id = seq++;
      if (t === 'astreintes') row.statut = row.statut || 'planifiee';
      if (t === 'personnes') row.actif = row.actif ?? true;
      if (t === 'interventions') row.saisi_par = D.personnes.find((p) => p.auth_user_id === window.__MOCK_UID__)?.id;
      if (['communes', 'sites', 'types_intervention'].includes(t)) row.actif = true;
      (D[t] = D[t] || []).push(row); return clone(row);
    },
    async insererPlusieurs(t, lignes) { const out = []; for (const l of lignes) out.push(await this.inserer(t, l)); return out; },
    async maj(t, eq, patch) {
      window.__API_LOG__.push(['maj', t, eq, patch]);
      const rows = (D[t] || []).filter((x) => match(x, { eq }));
      for (const r of rows) {
        if (t === 'interventions' && overlap({ ...r, ...patch }, r.id)) throw new Error('Cette sortie chevauche une autre sortie du même agent.');
        Object.assign(r, patch);
        if (t === 'astreintes' && patch.statut === 'validee') { r.valide_par = D.personnes.find((p) => p.auth_user_id === window.__MOCK_UID__)?.id; r.valide_le = new Date().toISOString(); }
      }
      return clone(rows);
    },
    async suppr(t, eq) { window.__API_LOG__.push(['suppr', t, eq]); D[t] = (D[t] || []).filter((x) => !match(x, { eq })); return []; },
    async rpc(fn, a) { window.__API_LOG__.push(['rpc', fn, a]); return null; },
  };
})();
