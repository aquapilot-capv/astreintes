"""Génère supabase/seed/*.sql à partir du référentiel extrait du classeur V4 (ref.json)."""
import json, sys, collections
ref = json.load(open(sys.argv[1]))
q = lambda s: "'" + str(s).replace("'", "''") + "'"
out = []
w = out.append
w("-- Référentiel issu de Suivi_Astreintes_V4.ods (onglet Données_techniques)\n")
w("insert into unites (code, nom) values ('EU','Assainissement'),('AEP','Eau potable'),('ABONNE','Abonnés'),('ELECTRO','Électromécanique');")
w("insert into regimes (code, nom, prise_astreinte_vendredi, ordre) values ('CLASSIQUE','Horaire classique','15:01',1),('ORANGE','Été orange','14:11',2),('ROUGE','Été rouge (canicule)','13:41',3);")
w("insert into profils_horaires (code, nom, ordre) values ('P1','Journée continue',1),('P2','Journée classique ATT',2),('P3','Journée classique sans ATT',3),('P4','Statut spécifique',4);")
H = {'CLASSIQUE': [('07:50','15:02'),('07:50','16:30'),('07:50','16:30'),('07:50','17:00')],
     'ORANGE':    [('07:00','14:12'),('07:00','15:30'),('07:00','14:12'),('07:50','17:00')],
     'ROUGE':     [('06:30','13:42'),('06:30','14:30'),('06:30','13:42'),('07:50','17:00')]}
w("insert into horaires_profil (profil_id, regime_id, prise_poste, fin_poste) select p.id, r.id, v.d::time, v.f::time from (values")
w(",\n".join(f"  ('P{i+1}','{reg}','{d}','{f}')" for reg, l in H.items() for i, (d, f) in enumerate(l)))
w(") as v(p, r, d, f) join profils_horaires p on p.code = v.p join regimes r on r.code = v.r;")
w("""insert into periodes_regime (regime_id, du, au) select r.id, v.du::date, v.au::date from (values
  ('CLASSIQUE','2026-01-01','2026-06-21'),('ROUGE','2026-06-22','2026-07-19'),('ORANGE','2026-07-20','2026-07-30'),
  ('ROUGE','2026-07-31','2026-08-28'),('CLASSIQUE','2026-08-29','2026-12-31')
) as v(r, du, au) join regimes r on r.code = v.r;""")
params = {"nuitDebut":22,"nuitFin":7,"seuilNuitHeures":4,"seuilNuitStrict":True,"reposMinHeures":7,"reposReduitMaxHeures":9,
          "nbReposReduitsDeclencheur":2,"reposCompensateurHeures":11,"rhcHeures":24,"reposHebdoHeures":35,"ferieCommeWeekend":False,"lundiPentecoteFerie":True}
w(f"insert into regles_versions (date_effet, params, commentaire) values ('2026-01-01', {q(json.dumps(params))}::jsonb, 'Règles initiales (document « Situations types d''astreinte »)');")
w("select generer_feries(a) from generate_series(2025, 2032) a;")
w("insert into communes (nom) values\n" + ",\n".join(f"  ({q(c)})" for c in ref['commune']) + ";")
w("insert into sites (nom) values\n" + ",\n".join(f"  ({q(s.rstrip(' -').strip())})" for s in dict.fromkeys(ref['site'])) + ";")
rows = [('abonne', t) for t in ref['type_abonne']] + [('technique', t) for t in ref['type_technique']]
w("insert into types_intervention (categorie, libelle, ordre) values\n" + ",\n".join(f"  ('{c}', {q(t)}, {i})" for i, (c, t) in enumerate(rows)) + ";")
open('supabase/seed/01_referentiel.sql', 'w').write("\n".join(out) + "\n")

# Agents : données nominatives → fichier exclu du dépôt Git
U = {'Suivi_Astreintes_EU':'EU','Suivi_Astreintes_AEP':'AEP','Suivi_Astreintes_Abonné':'ABONNE','Suivi_Astreintes_Electro':'ELECTRO'}
pers = collections.OrderedDict()
for a in ref['agents']:
    key = (a['nom'].replace('Jérémy','Jeremy'), a['profil'])   # même prénom + même profil = même personne
    pers.setdefault(key, set()).add(U[a['unite']])
ag = ["-- AGENTS — DONNÉES NOMINATIVES : NE PAS VERSIONNER (voir .gitignore)",
      "-- Fusion automatique : même prénom ET même profil = même personne. Homonymes à vérifier.",
      "-- Ajoutez nom de famille et email @paysvoironnais.com avant la mise en service."]
for i, ((nom, prof), unites) in enumerate(pers.items()):
    p = 'P' + prof.split()[-1]
    ag.append(f"with p as (insert into personnes (prenom, profil_id) select {q(nom)}, id from profils_horaires where code = '{p}' returning id)")
    ag.append(f"insert into affectations (personne_id, unite_id) select p.id, u.id from p, unites u where u.code in ({', '.join(q(x) for x in sorted(unites))});")
open('supabase/seed/02_agents.local.sql', 'w').write("\n".join(ag) + "\n")
homonymes = collections.Counter(k[0] for k in pers)
print(len(pers), 'personnes ; prénoms en double (profils différents) :', [k for k, v in homonymes.items() if v > 1])
print('multi-unités :', [(k[0], sorted(v)) for k, v in pers.items() if len(v) > 1])
