# Gestion des repos d'astreinte — Pays Voironnais

Remplacement du classeur `Suivi_Astreintes_V4.ods` par une application web/mobile.

## État : phases 1 (moteur), 2 (base de données) et 3 (application) terminées

| Élément | Fichier |
|---|---|
| Moteur de règles (sans dépendance, navigateur + Node) | `src/moteur.js` |
| Tests (exemples du document « Situations types d'astreinte ») | `tests/moteur.test.js` |
| Simulateur autonome | `demo/index.html` (généré depuis `demo/demo.template.html`) |

| Schéma de la base | `supabase/migrations/001_schema.sql` |
| Droits d'accès, déclencheurs, fériés, journal | `supabase/migrations/002_fonctions_securite.sql` |
| Référentiel (unités, régimes, profils, horaires, sites, communes, types) | `supabase/seed/01_referentiel.sql` |
| Agents réels (**non versionné**, données nominatives) | `supabase/seed/02_agents.local.sql` |
| Tests des droits sur un Postgres local | `tests/sql/` |

```bash
npm test                      # tests du moteur (fuseau Europe/Paris)
tests/sql/lancer.sh "psql -U postgres"   # tests des droits sur un Postgres 15+ local (jamais en production)
python3 scripts/generer_seed.py ref.json # régénère les seeds depuis le classeur V4
node scripts/build-demo.mjs   # régénère demo/index.html après modification du moteur
```

## Niveaux d'astreinte
- **Encadrant d'astreinte** : reçoit les alarmes et gère à distance ; il note ses périodes de gestion longues comme des interventions.
- **Astreinte technique** : intervient sur le terrain.
- L'astreinte de direction n'est pas suivie. L'électroméca n'a pas d'encadrant propre (gérée par les encadrants AEP et EU).
- Le niveau d'un agent est défini par unité (Administration → Personnes) ; chaque unité indique combien d'encadrants et de techniciens sont d'astreinte par semaine (Planning).
- Mêmes règles de repos pour les deux niveaux.

## Postes et planning annuel
- Chaque unité a ses **postes** (Administration → Unités et postes) : encadrement AEP / EU / abonnés, STEU, réseau EU, agent exploitation eau, électroméca, agents travaux (2), agent compteur. Chaque poste a un niveau, un nombre de personnes par semaine et l'intitulé de sa colonne dans le listing annuel.
- L'agent **réseau EU** sert aussi l'astreinte abonnés (boîtes de branchement) : les encadrants abonnés gèrent donc aussi l'assainissement, comme les encadrants AEP et EU l'électroméca.
- Chaque unité a une **couleur**, modifiable au même endroit.
- **Planning** : une année entière par unité, une colonne par poste, ouverture sur la semaine en cours.
- **Import annuel** (Administration → Planning annuel) : enregistrer l'onglet `Listing_Astreintes` du classeur de planning en CSV, le charger, vérifier l'aperçu, associer les noms non reconnus (mémorisés pour la suite), importer. Les semaines validées ou contenant des interventions ne sont jamais écrasées.
- **Export** au même format : sert de modèle vide pour une nouvelle année.
- Limite : une personne n'a qu'un poste par semaine (une semaine où un encadrant fait aussi « agents travaux » est signalée à l'import).

## Sites et ouvrages
- Chaque ouvrage a un domaine (eau potable / assainissement), un type (PR, Usine, Bassin d'orage / Regard, Réservoir, Source, Station, Usine), un secteur facultatif (UD en assainissement) et un nom.
- Saisie d'une intervention : listes en cascade domaine → type → secteur → ouvrage, filtrées selon l'unité (AEP : eau potable ; EU : assainissement ; abonnés et électroméca : les deux), plus la commune et un champ libre.
- Administration → Sites et types → Sites : ajout, renommage, changement de type ou de secteur, désactivation.

## Équipe d'astreinte
L'accueil affiche les personnes d'astreinte de la semaine dans les unités qui travaillent ensemble : deux unités sont liées quand un même encadrant les gère (ex. électroméca ↔ AEP et EU, abonnés ↔ EU). Un agent n'y voit que les noms et postes (fonction `equipe_astreinte`), jamais les interventions des autres.

## Interventions en cours
- L'agent note son départ d'un bouton (« Je pars en intervention ») ; l'heure de retour reste vide jusqu'à « Je suis rentré(e) ».
- L'encadrant voit les interventions en cours de son unité sur l'accueil (rafraîchi chaque minute). Au-delà du délai d'alerte (règles, 4 h par défaut), l’intervention passe en alerte : appeler l'agent, puis noter l'heure.
- Une semaine ne peut pas être validée tant qu'une intervention est en cours.
- Cette alerte est un outil de suivi, pas un dispositif de protection du travailleur isolé (PTI/DATI).

## Règles appliquées

- **Fenêtre de semaine** : de la fin de poste à la prise de poste du jour travaillé suivant.
- **Fenêtre de week-end** : de la fin de poste du vendredi à la prise de poste du lundi.
- **Cas 2** (prioritaire) : en semaine, repos continu max < 7 h → 11 h de repos.
- **Cas 1** : en semaine, heures de nuit (22h–7h) **cumulées** sur la fenêtre > 4 h → 11 h.
- **Cas 3** : en semaine, 2e fenêtre de la semaine avec repos max dans [7 h ; 9 h[ → 11 h.
- **Pause déjeuner** (si définie pour le profil et le régime) : période d'astreinte ; une intervention y est payée mais n'intervient pas dans les repos.
- **Cas 4** : le week-end, pas de repos continu de 24 h entre fin de poste du vendredi et prise de poste du lundi → 35 h.
- Le repos court à partir de la fin de la dernière intervention de la fenêtre.
- Une intervention = départ du domicile → retour au domicile.
- Ventilation paie sans double compte : dimanche/férié > nuit > jour.
- Fériés calculés (Pâques, Ascension, Pentecôte) ; un férié en semaine allonge la fenêtre jusqu'au jour travaillé suivant.
- Tous les seuils sont des paramètres (`PARAMS_DEFAUT`), destinés à être stockés en base avec une date d'effet.

## Base de données (phase 2)

**Rôles**
| Rôle | Peut |
|---|---|
| admin | tout, y compris rouvrir une semaine validée et modifier les règles |
| encadrant | planifier, saisir, corriger et valider les semaines de **ses** unités |
| paie | tout lire (bilans), rien modifier |
| agent | voir ses semaines, son bilan et l'équipe d'astreinte de la semaine ; saisir départ/retour et un commentaire ; pas le site, le type ni le motif ; pas d'accès au planning ni à l'administration |

**Garde-fous intégrés à la base** (impossible à contourner depuis l'interface) :
- connexion réservée aux personnes enregistrées par un admin, adresse `@paysvoironnais.com` obligatoire ;
- une semaine d'astreinte commence un vendredi ; un agent ne peut pas avoir deux interventions qui se chevauchent ; retour après départ, 24 h maximum ;
- une semaine validée est figée avec l'instantané du calcul et la version des règles ; seul un admin peut la rouvrir ;
- deux périodes de régime (classique / orange / rouge) ne peuvent pas se chevaucher ;
- toute création, modification ou suppression est tracée dans `journal` (qui, quand, avant, après).

**Installation sur Supabase**
1. Créer le projet en région **eu-west-3 (Paris)**.
2. Dans l’éditeur SQL, exécuter dans l’ordre : `001_schema.sql`, `002_fonctions_securite.sql`, `seed/01_referentiel.sql`, puis `003_durcissement.sql`, `004_comptes_manuels.sql`, `005_pause_dejeuner.sql`, `006_agents_par_semaine.sql`, `007_niveaux_astreinte.sql`, `008_sorties_en_cours_droits.sql`, `009_postes_couleurs.sql`, `010_sites_cascade.sql` et `011_equipe_astreinte.sql`.
3. Compléter `02_agents.local.sql` (noms, emails), vérifier les homonymes signalés, puis l'exécuter.
4. Se déclarer admin : `update personnes set role = 'admin', email = 'prenom.nom@paysvoironnais.com' where …;`
5. Authentication : activer la connexion par lien magique (email), garder les inscriptions ouvertes (le déclencheur refuse toute adresse non enregistrée), renseigner l'URL du site.

**Dépôt privé, hébergement Cloudflare Pages** : le dépôt GitHub est privé ; Cloudflare Pages (gratuit) le publie à chaque `git push` sur `main`. Le `.gitignore` exclut `*.local.sql` et `.env*`. La clé « anon » de Supabase peut être publique : ce sont les règles RLS qui protègent les données. La clé « service_role » ne doit **jamais** apparaître dans le code.

**Données reprises de la V4** : 4 unités, 3 régimes (prise d'astreinte du vendredi à 15h01 / 14h11 / 13h41), 4 profils × 3 régimes, périodes de régime 2026, 31 communes, 83 sites, 39 types d'intervention, 50 agents. Corrections faites au passage : chevauchement des périodes de régime au 28/08/2026 ; fériés 2026 faux dans la V4 (lundi de Pâques, Ascension, Pentecôte).

## Application (phase 3)

Application web statique, sans compilation ni dépendance à installer : `index.html` + `app/` + `src/moteur.js`.
Elle s'installe sur téléphone comme une appli (menu du navigateur → « Ajouter à l'écran d'accueil »).

| Écran | Pour qui | Contenu |
|---|---|---|
| Aujourd'hui | tous | agent d'astreinte de la semaine, « disponible » ou « en repos jusqu'à… » |
| Planning | encadrant, admin | 17 semaines (4 passées, 12 à venir) par unité, choix de l'agent |
| Semaine | tous (selon droits) | frise, cas déclenchés, heures de reprise, saisie des interventions, validation |
| Mes astreintes | tous | historique personnel |
| Bilans | encadrant, paie, admin | heures par mois, camembert des cas de repos et des types d'intervention, par unité, par agent, export CSV pour la paie |
| Administration | admin | personnes et unités, horaires par profil et régime, calendrier canicule, règles versionnées, fériés, sites/communes/types |

Fichiers :
- `app/config.js` : adresse du projet Supabase et clé publique ;
- `app/api.js` : **seul** fichier qui parle à Supabase ;
- `app/main.js` : écrans ;
- `tests/app/mock-api.js` : fausse base en mémoire pour tester l'interface sans serveur.

### Comptes par mot de passe (sans serveur d'envoi)
1. Exécuter `supabase/migrations/004_comptes_manuels.sql` une fois.
2. Enregistrer la personne dans l'appli (Administration → Personnes) avec son email.
3. Supabase → Authentication → Users → **Add user → Create new user** : email, mot de passe provisoire, cocher **Auto Confirm User**. Le compte est rattaché automatiquement à la fiche.
4. Communiquer le mot de passe provisoire de vive voix ; l'agent le change via le bouton « Mot de passe ».

### Réglages Supabase pour la connexion par code (nécessite un SMTP)
1. **Authentication → Emails → Templates** : dans les modèles **Magic Link** et **Confirm signup**, ajouter le code à 6 chiffres, par exemple
   `<p>Votre code : <b>{{ .Token }}</b></p>` (le code fonctionne aussi sur un autre appareil, contrairement au lien).
2. **Authentication → URL Configuration** : *Site URL* = adresse de l'appli (ex. `https://astreintes-capv.pages.dev/`), et l'ajouter dans *Redirect URLs*.
3. **SMTP** : configurer un serveur d'envoi (celui de la collectivité ou un prestataire) avant la mise en service.

### Mise en ligne
- **Cloudflare Pages** : *Workers & Pages → Create → Pages → Connect to Git* → choisir le dépôt, *Framework preset* : None, *Build command* : vide, *Build output directory* : `/`. Chaque push sur `main` redéploie l'appli en une minute environ.
- **Cloudflare Pages** (alternative, dépôt pouvant rester privé) : *Create project → Connect to Git*, aucune commande de build, dossier de sortie `/`.

## Phases suivantes

5. Extensions : heures supplémentaires hors astreinte, reprise de l'historique de la V4.
