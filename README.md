# Gestion des repos d'astreinte — Pays Voironnais

Remplacement du classeur `Suivi_Astreintes_V4.ods` par une application web/mobile.

## État : phase 1 — moteur de règles

| Élément | Fichier |
|---|---|
| Moteur de règles (sans dépendance, navigateur + Node) | `src/moteur.js` |
| Tests (exemples du document « Situations types d'astreinte ») | `tests/moteur.test.js` |
| Simulateur autonome | `demo/index.html` (généré depuis `demo/demo.template.html`) |

```bash
npm test                      # lance les tests (fuseau Europe/Paris)
node scripts/build-demo.mjs   # régénère demo/index.html après modification du moteur
```

## Règles appliquées

- **Fenêtre de semaine** : de la fin de poste à la prise de poste du jour travaillé suivant.
- **Fenêtre de week-end** : de la fin de poste du vendredi à la prise de poste du lundi.
- **Cas 2** (prioritaire) : en semaine, repos continu max < 7 h → 11 h de repos.
- **Cas 1** : en semaine, heures de nuit (22h–7h) **cumulées** sur la fenêtre > 4 h → 11 h.
- **Cas 3** : en semaine, 2e fenêtre de la semaine avec repos max dans [7 h ; 9 h[ → 11 h.
- **Cas 4** : le week-end, pas de repos continu de 24 h entre fin de poste du vendredi et prise de poste du lundi → 35 h.
- Le repos court à partir de la fin de la dernière sortie de la fenêtre.
- Une sortie = départ du domicile → retour au domicile.
- Ventilation paie sans double compte : dimanche/férié > nuit > jour.
- Fériés calculés (Pâques, Ascension, Pentecôte) ; un férié en semaine allonge la fenêtre jusqu'au jour travaillé suivant.
- Tous les seuils sont des paramètres (`PARAMS_DEFAUT`), destinés à être stockés en base avec une date d'effet.

## Phases suivantes

2. Base Supabase (région UE) : unités, agents, profils horaires et régimes (année / orange / canicule rouge), fériés, planning d'astreinte, paramètres versionnés, sorties. Accès par rôle (encadrant, agent, paie, admin).
3. Application mobile (PWA) : saisie des sorties par l'encadrant, départ/retour par l'agent, tableau « qui est en repos et jusqu'à quand ».
4. Bilans et graphiques, export pour le paiement des heures.
5. Extensions : heures supplémentaires hors astreinte, reprise de l'historique de la V4.
