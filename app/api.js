// Seul fichier qui parle à Supabase. Pour les tests, window.__API_MOCK__ le remplace.
import { SUPABASE_URL, SUPABASE_CLE } from './config.js';

// Efface la session Supabase gardée dans le navigateur (clés sb-…-auth-token)
export function purgerSession() {
  try { Object.keys(localStorage).filter((k) => k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k)); } catch (_) {}
}

function creerApiSupabase() {
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_CLE, {
    auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: true },
  });
  const ok = ({ data, error }) => { if (error) throw new Error(traduire(error)); return data; };

  function filtrer(q, f = {}) {
    for (const [k, v] of Object.entries(f.eq || {})) q = v === null ? q.is(k, null) : q.eq(k, v);
    for (const [k, v] of Object.entries(f.gte || {})) q = q.gte(k, v);
    for (const [k, v] of Object.entries(f.lte || {})) q = q.lte(k, v);
    for (const [k, v] of Object.entries(f.in || {})) q = q.in(k, v);
    return q;
  }

  return {
    async session() {
      const delai = new Promise((_, ko) => setTimeout(() => ko(new Error('DELAI_SESSION')), 8000));
      return ok(await Promise.race([sb.auth.getSession(), delai])).session;
    },
    onAuth(cb) { sb.auth.onAuthStateChange((_e, s) => cb(s)); },
    async envoyerCode(email) {
      ok(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } }));
    },
    async verifierCode(email, token) { ok(await sb.auth.verifyOtp({ email, token, type: 'email' })); },
    async connexionMotDePasse(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async changerMotDePasse(password) { ok(await sb.auth.updateUser({ password })); },
    // Déconnexion locale, bornée dans le temps, puis purge de la session stockée :
    // évite de rester bloqué si le serveur ne répond pas ou si un verrou reste pris.
    async deconnexion() {
      try { await Promise.race([sb.auth.signOut({ scope: 'local' }), new Promise((r) => setTimeout(r, 3000))]); } catch (_) {}
      purgerSession();
    },

    async liste(table, f = {}) {
      let q = filtrer(sb.from(table).select(f.select || '*'), f);
      if (f.order) q = q.order(f.order, { ascending: !f.desc });
      return ok(await q);
    },
    async inserer(table, ligne) { return ok(await sb.from(table).insert(ligne).select().single()); },
    async insererPlusieurs(table, lignes) { return ok(await sb.from(table).insert(lignes).select()); },
    async maj(table, eq, patch) { return ok(await filtrer(sb.from(table).update(patch), { eq }).select()); },
    async suppr(table, eq) { return ok(await filtrer(sb.from(table).delete(), { eq })); },
    async rpc(fn, args) { return ok(await sb.rpc(fn, args)); },
  };
}

function traduire(e) {
  const m = e.message || String(e);
  if (/Database error saving new user|non autorisée/i.test(m)) return 'Adresse non enregistrée : demandez à un administrateur de vous ajouter.';
  if (/Invalid login credentials/i.test(m)) return 'Adresse ou mot de passe incorrect.';
  if (/Password should be|weak/i.test(m)) return 'Mot de passe trop faible : 10 caractères minimum, avec lettres et chiffres.';
  if (/should be different/i.test(m)) return 'Le nouveau mot de passe doit être différent de l’ancien.';
  if (/rate limit/i.test(m)) return 'Trop de demandes de code : réessayez dans quelques minutes.';
  if (/expired|invalid/i.test(m) && /otp|token/i.test(m)) return 'Code invalide ou expiré.';
  if (/row-level security/i.test(m)) return 'Action non autorisée pour votre rôle.';
  if (/exclusion constraint.*interventions/i.test(m)) return 'Cette intervention chevauche une autre intervention du même agent.';
  if (/exclusion constraint.*periodes_regime/i.test(m)) return 'Cette période chevauche une période existante.';
  if (/astreintes_personne_id_semaine_debut_key/.test(m)) return 'Cet agent est déjà d’astreinte cette semaine (dans une autre unité ?).';
  if (/duplicate key/i.test(m)) return 'Cette valeur existe déjà.';
  if (/personnes_email_check/.test(m)) return 'L’adresse doit se terminer par @paysvoironnais.com.';
  if (/horaires_profil_pause_check/.test(m)) return 'La pause doit être comprise entre la prise et la fin de poste.';
  if (/interventions_check/.test(m)) return 'Le retour doit être après le départ, et une intervention dure 24 h au plus.';
  if (/Une sortie est encore en cours/i.test(m)) return 'Une intervention est encore en cours : notez l’heure de retour avant de valider.';
  if (/supprimer une sortie/i.test(m)) return 'Seul l’encadrant peut supprimer une intervention qu’il a saisie.';
  return m;
}

export const api = window.__API_MOCK__ || creerApiSupabase();
