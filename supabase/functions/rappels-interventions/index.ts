// Fonction Edge « rappels-interventions »
// Appelée toutes les 5 min par pg_cron (en-tête x-cron-secret).
// Envoie une notification push :
//   - à l'agent dont l'intervention est ouverte depuis 2 h sans confirmation ;
//   - aux encadrants de l'unité.
// Génère les clés VAPID au premier appel (stockées dans config_push, illisibles par l'appli).
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import webpush from 'npm:web-push@3.6.7';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const APPLI = 'https://aquapilot-capv.github.io/astreintes/';
const heure = (d: string) => new Date(d).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const duree = (d: string) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

async function cles() {
  const { data } = await sb.from('config_push').select('*').eq('id', 1).maybeSingle();
  if (data) return data;
  const k = webpush.generateVAPIDKeys();
  const ligne = { id: 1, cle_publique: k.publicKey, cle_privee: k.privateKey };
  const { error } = await sb.from('config_push').insert(ligne);
  if (error) throw error;
  return { ...ligne, sujet: 'mailto:astreintes@paysvoironnais.com' };
}

Deno.serve(async (req) => {
  const secret = req.headers.get('x-cron-secret') || '';
  const { data: ok } = await sb.rpc('secret_cron_ok', { s: secret });
  if (!ok) return json({ erreur: 'non autorisé' }, 401);

  const k = await cles();
  webpush.setVapidDetails(k.sujet, k.cle_publique, k.cle_privee);

  const { data: dus, error } = await sb.rpc('rappels_dus');
  if (error) return json({ erreur: error.message }, 500);
  if (!dus?.length) return json({ rappels: 0 });

  const ids = [...new Set(dus.flatMap((r: any) => [r.agent_id, ...(r.encadrants || [])]))];
  const { data: abos } = await sb.from('push_abonnements').select('*').in('personne_id', ids);
  const parPersonne = new Map<string, any[]>();
  for (const a of abos || []) { if (!parPersonne.has(a.personne_id)) parPersonne.set(a.personne_id, []); parPersonne.get(a.personne_id)!.push(a); }

  let envoyes = 0; const morts: number[] = [];
  const envoyer = async (pid: string, msg: object) => {
    for (const a of parPersonne.get(pid) || []) {
      try {
        await webpush.sendNotification({ endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } }, JSON.stringify(msg), { TTL: 3600, urgency: 'high' });
        envoyes++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) morts.push(a.id);   // appareil désabonné
        else console.error('push', e?.statusCode, e?.body);
      }
    }
  };

  for (const r of dus as any[]) {
    const enc = r.niveau === 'encadrant';
    const url = `${APPLI}#/`;
    await envoyer(r.agent_id, {
      title: enc ? 'Gestion toujours en cours ?' : 'Toujours en intervention ?',
      body: `Départ à ${heure(r.depart)} (${duree(r.depart)}). Note ton retour, ou confirme que tu es toujours ${enc ? 'en gestion' : 'sur place'}.`,
      tag: `rappel-${r.intervention_id}`, url,
    });
    for (const e of r.encadrants || []) {
      await envoyer(e, {
        title: `Intervention en cours — ${r.agent}`,
        body: `${r.unite} · départ à ${heure(r.depart)} (${duree(r.depart)})${r.confirme_le ? `, dernière confirmation à ${heure(r.confirme_le)}` : ', aucune confirmation'}. Vérifie que tout va bien.`,
        tag: `alerte-${r.intervention_id}`, url,
      });
    }
  }
  if (morts.length) await sb.from('push_abonnements').delete().in('id', morts);
  return json({ rappels: dus.length, envoyes, abonnements_supprimes: morts.length });
});
