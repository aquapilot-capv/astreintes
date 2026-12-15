// Lancer avec : TZ=Europe/Paris node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluerSemaine, horairesFixes, horairesParRegime, joursFeries, ventilation, heuresNuit, parseLocal,
} from '../src/moteur.js';

const CONTINUE = horairesFixes('08:00', '15:00');   // Profil 1 — journée continue
const CLASSIQUE = horairesFixes('08:00', '16:30');  // Profil 2 — journée classique
// Semaine d'astreinte du vendredi 8 janvier 2027 au vendredi 15 janvier 2027
const VENDREDI = '2027-01-08';
const fen = (r, debutIso) => r.fenetres.find((f) => +f.debut === +parseLocal(debutIso));
const iso = (d) => d.toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T');

test('PDF Cas 1 — journée continue, intervention 1h45 → 6h00 : repos 11 h, reprise 17h00', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE,
    interventions: [{ debut: '2027-01-12T01:45', fin: '2027-01-12T06:00' }] });
  const f = fen(r, '2027-01-11T15:00');
  assert.equal(f.cas.code, 'CAS_1');
  assert.equal(f.heuresNuit, 4.25);
  assert.equal(iso(f.reprise), '2027-01-12T17:00');
});

test('PDF Cas 2 — journée continue, intervention 21h → 1h30 : reprise 12h30', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE,
    interventions: [{ debut: '2027-01-11T21:00', fin: '2027-01-12T01:30' }] });
  const f = fen(r, '2027-01-11T15:00');
  assert.equal(f.cas.code, 'CAS_2');
  assert.equal(f.reposMax, 6.5);
  assert.equal(iso(f.reprise), '2027-01-12T12:30');
});

test('PDF Cas 3 — journée classique : 22h→1h (OK, 7 h de repos) puis 21h→0h (Cas 3, reprise 11h)', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CLASSIQUE, interventions: [
    { debut: '2027-01-11T22:00', fin: '2027-01-12T01:00' },
    { debut: '2027-01-13T21:00', fin: '2027-01-14T00:00' },
  ] });
  const f1 = fen(r, '2027-01-11T16:30');
  const f2 = fen(r, '2027-01-13T16:30');
  assert.equal(f1.cas, null);
  assert.equal(f1.reposMax, 7);
  assert.equal(iso(f1.reprise), '2027-01-12T08:00');
  assert.equal(f2.cas.code, 'CAS_3');
  assert.equal(iso(f2.reprise), '2027-01-14T11:00');
});

test('PDF exemple sans droit — journée continue, intervention 3h → 6h : reprise 8h', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE,
    interventions: [{ debut: '2027-01-12T03:00', fin: '2027-01-12T06:00' }] });
  const f = fen(r, '2027-01-11T15:00');
  assert.equal(f.cas, null);
  assert.equal(f.reposMax, 12);
  assert.equal(iso(f.reprise), '2027-01-12T08:00');
});

test('PDF Cas 4 — week-end : samedi 10h→12h, dimanche 8h→9h : 35 h, reprise lundi 20h', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE, interventions: [
    { debut: '2027-01-09T10:00', fin: '2027-01-09T12:00' },
    { debut: '2027-01-10T08:00', fin: '2027-01-10T09:00' },
  ] });
  const f = fen(r, '2027-01-08T15:00');
  assert.equal(f.type, 'weekend');
  assert.equal(f.rhcRespecte, false);
  assert.equal(f.cas.code, 'CAS_4');
  assert.equal(iso(f.reprise), '2027-01-11T20:00');
});

test('Week-end avec un repos de 24 h : pas de Cas 4', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE, interventions: [
    { debut: '2027-01-08T18:00', fin: '2027-01-08T20:00' },
    { debut: '2027-01-10T08:00', fin: '2027-01-10T09:00' },
  ] });
  assert.equal(fen(r, '2027-01-08T15:00').cas, null);
});

test('Le week-end, ni Cas 1 ni Cas 2 (seul le RHC 24 h compte)', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE,
    interventions: [{ debut: '2027-01-09T00:00', fin: '2027-01-09T06:00' }] });
  assert.equal(fen(r, '2027-01-08T15:00').cas, null);
});

test('Cas 1 — heures de nuit cumulées sur deux sorties de la même nuit', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE, interventions: [
    { debut: '2027-01-11T22:00', fin: '2027-01-12T00:30' },
    { debut: '2027-01-12T02:00', fin: '2027-01-12T04:00' },
  ] });
  const f = fen(r, '2027-01-11T15:00');
  assert.equal(f.heuresNuit, 4.5);
  assert.equal(f.reposMax, 7);
  assert.equal(f.cas.code, 'CAS_1');
  assert.equal(iso(f.reprise), '2027-01-12T15:00');
});

test('Cas 1 — exactement 4 h de nuit : non déclenché (> 4 h), déclenché si seuil non strict', () => {
  const it = [{ debut: '2027-01-12T01:00', fin: '2027-01-12T05:00' }];
  const strict = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE, interventions: it });
  assert.equal(fen(strict, '2027-01-11T15:00').cas, null);
  const large = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE, interventions: it,
    params: { seuilNuitStrict: false } });
  assert.equal(fen(large, '2027-01-11T15:00').cas.code, 'CAS_1');
});

test('Priorité : Cas 2 avant Cas 1', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE,
    interventions: [{ debut: '2027-01-11T21:30', fin: '2027-01-12T03:00' }] });
  assert.equal(fen(r, '2027-01-11T15:00').cas.code, 'CAS_2');
});

test('Jours fériés 2027 (Pâques le 28 mars)', () => {
  const f = joursFeries(2027);
  assert.equal(f.get('2027-03-29'), 'Lundi de Pâques');
  assert.equal(f.get('2027-05-06'), 'Ascension');
  assert.equal(f.get('2027-05-17'), 'Lundi de Pentecôte');
  assert.equal(f.size, 11);
});

test('Férié en semaine (mercredi 14 juillet 2027) : fenêtre mardi → jeudi, heures en dimanche/férié', () => {
  const r = evaluerSemaine({ semaineDebut: '2027-07-09', horaires: CONTINUE,
    interventions: [{ debut: '2027-07-14T10:00', fin: '2027-07-14T12:00' }] });
  const f = fen(r, '2027-07-13T15:00');
  assert.equal(iso(f.fin), '2027-07-15T08:00');
  assert.equal(f.type, 'semaine');
  assert.equal(f.ferie, true);
  assert.equal(r.totaux.dimFerie, 2);
  assert.equal(f.cas, null);
});

test('Férié en semaine traité comme un week-end si le paramètre est activé', () => {
  const r = evaluerSemaine({ semaineDebut: '2027-07-09', horaires: CONTINUE, params: { ferieCommeWeekend: true },
    interventions: [{ debut: '2027-07-14T10:00', fin: '2027-07-14T12:00' }] });
  assert.equal(fen(r, '2027-07-13T15:00').type, 'weekend');
});

test('Ventilation sans double compte : dimanche 21h → lundi 1h', () => {
  const v = ventilation(parseLocal('2027-01-10T21:00'), parseLocal('2027-01-11T01:00'));
  assert.deepEqual(v, { jour: 0, nuit: 1, dimFerie: 3 });
});

test('Heures de nuit : 20h → 8h = 9 h', () => {
  assert.equal(heuresNuit(parseLocal('2027-01-11T20:00'), parseLocal('2027-01-12T08:00')), 9);
});

test("Changement d'heure (28 mars 2027) : 1h → 4h ne dure que 2 h réelles", () => {
  const r = evaluerSemaine({ semaineDebut: '2027-03-26', horaires: CONTINUE,
    interventions: [{ debut: '2027-03-28T01:00', fin: '2027-03-28T04:00' }] });
  assert.equal(r.totaux.heures, 2);
});

test('Intervention pendant les horaires de travail : anomalie', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE,
    interventions: [{ debut: '2027-01-12T10:00', fin: '2027-01-12T11:00' }] });
  assert.equal(r.anomalies.length, 1);
  assert.equal(r.totaux.nbSorties, 1);
});

test('Fin avant début : anomalie bloquante', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CONTINUE,
    interventions: [{ debut: '2027-01-12T03:00', fin: '2027-01-12T02:00' }] });
  assert.equal(r.anomalies[0].niveau, 'erreur');
});

test('Régime canicule : horaires 6h → 13h sur la période, fenêtres décalées', () => {
  const h = horairesParRegime([{ du: '2027-07-01', au: '2027-08-31', debut: '06:00', fin: '13:00' }],
    { debut: '08:00', fin: '16:30' });
  const r = evaluerSemaine({ semaineDebut: '2027-07-23', horaires: h,
    interventions: [{ debut: '2027-07-26T23:00', fin: '2027-07-27T02:00' }] });
  const f = fen(r, '2027-07-26T13:00');
  assert.equal(iso(f.fin), '2027-07-27T06:00');
  assert.equal(f.reposMax, 10);
  assert.equal(f.cas, null);
});

test("Prise d'astreinte du vendredi à l'heure de référence du régime (15h01), agent en 16h30", () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: CLASSIQUE, priseAstreinte: () => '15:01',
    interventions: [{ debut: '2027-01-08T15:30', fin: '2027-01-08T16:00' }] });
  assert.equal(iso(r.fenetres[0].debut), '2027-01-08T15:01');
  assert.equal(r.anomalies.length, 0);
  assert.equal(iso(r.fenetres[1].debut), '2027-01-11T16:30');
});

const AVEC_PAUSE = () => ({ debut: '07:50', fin: '16:30', pauseDebut: '12:00', pauseFin: '13:30' });
test('Pause déjeuner : sortie de 12h à 12h45 = astreinte, sans anomalie ni repos', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: AVEC_PAUSE, priseAstreinte: () => '15:01',
    interventions: [{ debut: '2027-01-13T12:00', fin: '2027-01-13T12:45' }] });
  assert.equal(r.anomalies.length, 0);
  const p = r.fenetres.find((f) => f.type === 'pause' && f.interventions.length);
  assert.equal(iso(p.debut), '2027-01-13T12:00');
  assert.equal(p.cas, null);
  assert.equal(r.totaux.jour, 0.75);
});
test('Pause déjeuner : le vendredi de début appartient à la semaine précédente, celui de fin à la semaine', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: AVEC_PAUSE, priseAstreinte: () => '15:01', interventions: [] });
  const pauses = r.fenetres.filter((f) => f.type === 'pause').map((f) => iso(f.debut).slice(0, 10));
  assert.deepEqual(pauses, ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']);
});
test('Pause déjeuner : sortie qui déborde sur l\'après-midi = alerte', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: AVEC_PAUSE, priseAstreinte: () => '15:01',
    interventions: [{ debut: '2027-01-13T12:30', fin: '2027-01-13T14:00' }] });
  assert.equal(r.anomalies[0].niveau, 'alerte');
});
test('Pause déjeuner : sans effet sur le Cas 3 (les pauses ne comptent pas comme repos réduit)', () => {
  const r = evaluerSemaine({ semaineDebut: VENDREDI, horaires: AVEC_PAUSE, priseAstreinte: () => '15:01', interventions: [
    { debut: '2027-01-11T22:00', fin: '2027-01-12T00:30' }, { debut: '2027-01-12T12:00', fin: '2027-01-12T12:30' }] });
  assert.equal(r.fenetres.filter((f) => f.cas).length, 0);
});
