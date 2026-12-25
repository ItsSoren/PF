# Proposition technique — Coopération à 2 joueurs (AISPACESLOP)

> Document d'étude et d'architecture réalisé à partir du code existant (`src/firebase.ts`, `src/multiplayer/firebaseSync.ts`, `firestore.rules`, `firebase-blueprint.json`, `src/multiplayer/turbowarpCloud.ts`, `src/components/NetworkPanel.tsx`).

---

## 1. Audit de l'existant : Firebase vs TurboWarp

### Firebase (Auth Google + Cloud Firestore)
- **Rôle actuel** : persistance longue durée strictement plafonnée pour protéger les quotas gratuits (`pilots/{uid}` et `discoveries/{discoveryId}`).
- **Points solides** :
  - `firestore.rules` refuse tout par défaut (`allow read, write: if false`).
  - Authentification vérifiée (`email_verified == true`) requise pour toute écriture.
  - Compteurs de progression monotones (`jumps`, `discoveredCount`, `kills`, `wrecksLooted` ne peuvent que croître lors d'une sauvegarde).
  - Journaux de découvertes immuables (`allow update, delete: if false`).
  - Aucune écriture de position temps réel, aucun listener `onSnapshot` permanent, cache mémoire + anti-spam (`AUTO_SAVE_COOLDOWN_MS = 10 min`, cache découvertes `5 min`).
- **Conformité des formats `shipCode` (harmonisée)** : la regex unifiée `^(0|1[0-9]{107}|2[0-9]{371}|3[0-9]{111}|4[0-9]{389}|5[0-9]{129})$` est désormais partagée entre `firestore.rules`, `firebase-blueprint.json`, `src/engine/shipBlueprint.ts`, `src/multiplayer/firebaseSync.ts` et `src/multiplayer/turbowarpCloud.ts` sans invalider aucun code existant (sur le paquet live TurboWarp de 256 chiffres, seuls les codes de longueur ≤ 130 — `0`, `v1`, `v3`, `v5` — sont embarqués).
- **Quota quotidien de référence** : conformément à `src/multiplayer/firebaseSync.ts` (l. 29), les calculs ci-dessous utilisent le plafond gratuit de **50 000 lectures/jour** et **20 000 écritures/jour** (réinitialisation à minuit Pacific).
- **Absence de backend serveur Admin** : en hébergement client/Starter sans serveur autoritaire dédié, toute validation critique passe par les règles Firestore ou par un serveur externe futur.

### TurboWarp Cloud (`wss://clouddata.turbowarp.org`)
- **Rôle actuel** : relais WebSocket public gratuit sur l'espace de projet `935722940000 + room` (`room` 0..999).
- **Capacités** : 10 variables cloud (`☁ p0`..`☁ p9`), chaînes **purement numériques de 256 chiffres maximum**. Cadence d'envoi : `SEND_INTERVAL_MS = 160 ms` (~6,25 Hz en mouvement), battement de cœur `HEARTBEAT_MS = 2 000 ms`, expiration locale `LOCAL_STALE_MS = 7 500 ms`.
- **Limites structurelles majeures** :
  - **Aucune authentification, aucune autorité serveur, aucun contrôle d'accès**.
  - N'importe quel client connecté à la même salle peut écraser n'importe quel emplacement `☁ p0`..`☁ p9`, usurper un `clientId`, se téléporter instantanément ou forger des champs `hitDmg` / `pvpEnabled`.
  - Le paquet v3 (`'7'`, 256 chiffres max) mélange identité, coordonnées, modèle de vaisseau (130 chiffres) et données de combat/PvP (6 chiffres), ce qui est inutile et risqué pour une simple synchronisation coopérative.

---

## 2. Proposition d'architecture : coopération à 2 joueurs

### A. Autorité
**Modèle recommandé (sans serveur payant immédiat) : Hôte de session + Firestore en persistance.**
- **Positions et orientations visuelles (temps réel)** : échangées via TurboWarp en mode **positions uniquement** (paquet `'6'`, 120 chiffres). Aucune donnée de dégâts, de butin ou de PvP n'est crue depuis ce canal.
- **Simulation coopérative (PNJ, vagues, épaves, stations)** : un seul des deux pilotes est désigné **Hôte** de la session de secteur (par ex. le créateur de la salle `coopSessions/{sessionId}`). L'invité reçoit les états de combat clés et lui transmet ses *intentions* (tir, cible, demande de pillage), pas le résultat final.
- **Persistance durable & bilan** : **Firestore** stocke uniquement les profils, les premières découvertes et, plus tard si la coop complète est activée, un document `coopSessions/{sessionId}` (graine du secteur, membres autorisés `[hostUid, guestUid]`, statut, épaves déjà pillées).
- **Évolution future (si jeu compétitif ou public)** : remplacer le relais TurboWarp par un petit serveur WebSocket Node.js autoritaire (20 Hz max, boucle physique serveur, aucune confiance client).

### B. Anti-triche
En distinguant ce qui est **fiable** et ce qui ne l'est **pas** :
1. **Canal temps réel TurboWarp (non fiable par nature)** :
   - **Filtrage anti-téléportation côté récepteur** (`isPlausiblePositionStep`) : rejette les sauts de position impossibles entre deux paquets dans un même secteur (plafonds de vitesse différenciés entre `manœuvre/frein` et `croisière` ; exceptions pour l'apparition initiale, le changement de système et le mode `hypersaut`).
   - **Zéro impact économique ou combat** : le paquet `'6'` supprime totalement `shipCode`, `pvpEnabled`, `fireSeq`, `hitSlot` et `hitDmg`. Un paquet falsifié ne peut donc plus infliger de dégâts ni déclencher de PvP.
2. **Canal Firestore (fiable sous contraintes)** :
   - Règles strictes : identité vérifiée (`request.auth.uid`), membres limités à 2 UID dans une session coop, schémas bornés et monotones (déjà en place sur `pilots/{uid}`).
   - **Limitation à connaître** : sans serveur autoritaire, un joueur déterminé peut toujours modifier son propre client local avant d'envoyer une sauvegarde `pilots/{uid}` (sauf si un serveur calcule les récompenses). Les règles Firestore bloquent les écritures aberrantes (valeurs négatives, plafonds dépassés, modification d'autrui, régression de compteurs).
   - La regex `shipCode` est harmonisée entre `firestore.rules`, `firebase-blueprint.json`, `firebaseSync.ts`, `shipBlueprint.ts` et `turbowarpCloud.ts` (`0`, `v1`, `v2`, `v3`, `v4`, `v5`).

### C. Coûts et quotas (base **20 000 écritures/jour** et **50 000 lectures/jour**, pour 2 joueurs)

| Scénario | Fréquence / volume | Unités / heure (2 joueurs) | Impact quota gratuit Firestore / jour |
| :--- | :--- | :--- | :--- |
| **Mauvaise idée** : positions temps réel dans Firestore | 6,25 Hz × 2 joueurs (1 écriture + 1 lecture temps réel chacune) | **45 000 écritures** + **45 000 lectures** | **Dépasse les 20 000 écritures en ~26 min 40 s !** (225 % du quota en 1 h) |
| Positions temps réel à cadence réduite dans Firestore | 1 Hz × 2 joueurs | **7 200 écritures** + **7 200 lectures** | **36 % du quota** pour 1 h (non viable dès 3 binômes en parallèle) |
| **Solution retenue** : positions sur TurboWarp + Firestore pour profil/découvertes | TurboWarp : 6,25 Hz max (2 Hz au repos) · Firestore : auto-save 10 min | **0 écriture temps réel** · ~12 écritures profil/h | **0,06 % du quota** (`< 0,1 %`) |
| Coop complète future (épaves + session) via Firestore | ~10 épaves/h × 1 transaction + création/fin de session | ~15–25 écritures + ~25–40 lectures | **0,08 % à 0,13 % du quota** (`< 0,2 %`) |

**Coût financier estimé** : **0 €/mois** sur les paliers gratuits tant que les positions passent par TurboWarp. Seul un serveur WebSocket autoritaire dédié (nécessaire uniquement si le projet grossit vers du PvP compétitif ou des centaines de salles) introduirait un coût d'hébergement fixe (quelques euros/mois).

### D. Pillage d'épaves à 2 (éviter la duplication de butin)
Une épave ne doit **jamais** pouvoir être pillée deux fois en même temps par les deux joueurs.

**Règle recommandée (identifiant déterministe + revendication atomique)** :
1. Chaque épave reçoit un **ID déterministe** dérivé de la graine du secteur (ou `destroyerId` / `wreckIndex`).
2. **En coop complète avec Firestore (transaction atomique recommandée)** :
   - Collection `coopSessions/{sessionId}/wrecks/{wreckId}` contenant `{ state: 'open' | 'claimed', claimedByUid, claimedAt }`.
   - Règle Firestore : `create` autorisé uniquement si le document n'existe pas encore, par un des 2 UID membres de la session, `update` et `delete` interdits.
   - Le premier client dont la transaction/création réussit obtient le droit de distribuer le butin ; le second reçoit `permission-denied` / déjà existant et marque l'épave comme vide immédiatement.
3. **Mode de partage du butin** :
   - **Option recommandée en coop rebel** : **Partage 50/50** (ou 60 % pour celui qui remorque/pille, 40 % pour l'allié proche présent dans le secteur) afin d'encourager le vol en formation sans course au clic.
   - **Option simple alternative** : **Premier arrivé, premier servi** (plus proche d'un pillage individuel, mais moins coopératif).
4. **Hors-ligne / sans session Firestore (état actuel)** : chaque client conserve sa propre épave locale. Pour cette raison, **le pillage d'épaves n'est PAS synchronisé sur TurboWarp** (où un tricheur ou deux requêtes simultanées dupliqueraient facilement la cargaison).

---

## 3. Ce qui est implémenté dans cette étape

- **Mode standard rétabli par défaut (paquet TurboWarp v3 `'7'`, 256 chiffres max)** :
  - Transmet `shipCode` (codes `v0`/`v1`/`v3`/`v5`, ≤ 130 chiffres), `pvpEnabled`, `fireSeq`, `hitSlot`, `hitDmg` et positions `xyz` / orientation.
  - Le **duel PvP entre deux joueurs** est actif dès que les deux pilotes activent **PvP ON** dans le panneau **Pilote & Réseau**.
- **Option facultative « Positions du secteur seules » (désactivée par défaut)** :
  - Paquet TurboWarp **`'6'` de 120 chiffres exacts** (positions + orientation + indicatif + coordonnées de secteur, sans `shipCode`, `pvpEnabled`, `fireSeq`, `hitSlot` ni `hitDmg`).
  - Active le filtrage strict au secteur courant (`filterSameSectorPilots`) et le garde-fou anti-téléportation (`isPlausiblePositionStep`).
- **Zéro écriture Firestore temps réel** : la persistance Firestore reste strictement réservée aux profils et aux découvertes.
