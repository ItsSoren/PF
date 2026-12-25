# Architecture — AISPACESLOP

Document de référence technique établi par lecture complète du dépôt (sans modification de code).
Il recense le rôle de chaque fichier, les systèmes existants, les écarts par rapport à `REGLES.md`, ainsi que les bugs probables et fragilités identifiés avec leurs références `fichier:ligne`.

---

## 1. Vue d'ensemble & pile technique

- **Frontend** : React 19, TypeScript 5.8, Tailwind CSS v4 (`@tailwindcss/vite`), icônes `lucide-react`.
- **Moteur 3D** : Three.js (`WebGLRenderer`, `ACESFilmicToneMapping`, `VSMShadowMap`, `RoomEnvironment` IBL, `Reflector` dans le hangar 3D, Web Workers pour le maillage quadtree planétaire).
- **Build & vérification** : Vite 6 (`base: './'` pour compatibilité GitHub Pages en sous-dossier), `npm run lint` (`tsc --noEmit`), `npm run build` (`vite build`).
- **Audio** : synthèse 100 % procédurale via Web Audio API (aucun fichier audio externe).
- **Multijoueur & persistance** :
  - Temps réel léger via relais WebSocket TurboWarp Cloud (jusqu'à 10 slots par salle).
  - Sauvegarde locale (`localStorage`) + authentification Google et profil/journal cloud optionnels via Firebase Auth & Firestore.

---

## 2. Rôle de chaque fichier du dépôt

### Racine du projet
| Fichier | Rôle |
| --- | --- |
| `REGLES.md` | Règles métier, méthode de travail et piliers de gameplay du projet AISPACESLOP. |
| `ARCHITECTURE.md` | Cartographie complète du dépôt, systèmes existants et audit des bugs probables (ce document). |
| `package.json` | Dépendances (`react`, `three`, `firebase`, `lucide-react`, `tailwindcss`, `vite`, `typescript`) et scripts (`dev`, `build`, `preview`, `lint`, `clean`). |
| `bun.lock` | Fichier de verrouillage Bun des dépendances. |
| `tsconfig.json` | Configuration TypeScript (ES2022, JSX `react-jsx`, `noEmit`, `isolatedModules`). |
| `vite.config.ts` | Configuration Vite (`base: './'`, plugins React + Tailwind, découpage de bundles `three-vendor` et `firebase-vendor`). |
| `eslint.config.mjs` | Configuration ESLint dédiée à l'audit des règles Firebase (`@firebase/eslint-plugin-security-rules`), non reliée à `npm run lint`. |
| `index.html` | Point d'entrée HTML : métadonnées PWA/iOS (`viewport-fit=cover`, `apple-touch-icon`, `manifest.webmanifest`, favicons), polices Google Fonts (`Orbitron`, `Plus Jakarta Sans`, `IBM Plex Mono`) et conteneur `#root`. |
| `metadata.json` | Métadonnées AI Studio de l'application (`AiSpaceSlop`). |
| `firebase-applet-config.json` | Configuration publique du projet Firebase (auth, Firestore, `firestoreDatabaseId`). |
| `firebase-blueprint.json` | Schéma déclaratif des collections Firestore (`pilots`, `discoveries`). |
| `firestore.rules` | Règles de sécurité Firestore : profil privé par `uid`, découvertes publiques en lecture et créables une seule fois (immuables) par utilisateur connecté. |
| `.env.example` | Exemple de variables d'environnement (`GEMINI_API_KEY`, `APP_URL`, non utilisées par le jeu actuellement). |
| `.gitignore` | Exclusions Git (`node_modules`, `dist`, `.env*`, logs). |

### Déploiement CI/CD (`.github/workflows/`)
| Fichier | Rôle |
| --- | --- |
| `.github/workflows/deploy.yml` | Workflow GitHub Actions qui installe les dépendances, compile `dist/` via Vite et déploie sur GitHub Pages. |

### Ressources publiques & PWA (`public/`)
| Fichier | Rôle |
| --- | --- |
| `public/manifest.webmanifest` | Manifeste PWA (`AiSpaceSlop`, `display: standalone`, icônes 192/512 en chemins relatifs `./`). |
| `public/apple-touch-icon.png` | Icône 180×180 pour l'ajout à l'écran d'accueil iOS. |
| `public/icon-192.png` | Icône PWA 192×192. |
| `public/icon-512.png` | Icône PWA 512×512. |
| `public/favicon-32x32.png` | Favicon PNG 32×32. |
| `public/favicon.ico` | Favicon multi-résolution classique. |
| `public/.nojekyll` | Désactive le traitement Jekyll sur GitHub Pages. |

### Application React & utilitaires (`src/`, `src/hooks/`, `src/utils/`)
| Fichier | Rôle |
| --- | --- |
| `src/main.tsx` | Point d'entrée React : monte `<App />` dans `#root` (`StrictMode`). |
| `src/index.css` | Styles globaux Tailwind v4, variables CSS de zones sûres iPhone (`--safe-*`, `--hud-edge-*`), thèmes HUD holographiques et scrollbars/sliders personnalisés. |
| `src/firebase.ts` | Initialise Firebase App, Auth (`GoogleAuthProvider`) et Firestore (avec `firestoreDatabaseId` si présent). |
| `src/App.tsx` | Orchestrateur principal : cycle de vie de `SpaceEngine`, synchronisation React de la télémétrie, état de progression/flotte (`localStorage` + Firestore), relais multijoueur TurboWarp, raccourcis clavier globaux, mode photo, `CloudErrorBoundary` et branchement de toutes les modales. |
| `src/hooks/useViewportMode.ts` | Détecte et maintient le mode de viewport (`desktop`, `mobile-portrait`, `mobile-landscape`) avec `visualViewport`, orientation et capacité tactile. |
| `src/utils/tap.ts` | Utilitaire `tapProps()` pour déclenchement tactile immédiat sur `pointerup` (élimine le délai 300 ms sur iOS/Android en annulant le `click` synthétique). |

### Multijoueur & synchronisation (`src/multiplayer/`)
| Fichier | Rôle |
| --- | --- |
| `src/multiplayer/turbowarpCloud.ts` | Client WebSocket vers `wss://clouddata.turbowarp.org` : encodage/décodage décimal compact de 10 slots par salle (position, vitesse, quaternion, mode, indicatif, couleur, `shipCode`, tir, PvP), gestion des collisions de slots, reconnexion avec backoff et filtrage de paquets périmés. |
| `src/multiplayer/firebaseSync.ts` | Persistance cloud Firestore : lecture/écriture du profil pilote (`pilots/{uid}`), journal partagé des découvertes (`discoveries/{id}`), cache `localStorage` et garde-fous de quota quotidien. |

### Interface & modales (`src/components/`)
| Fichier | Rôle |
| --- | --- |
| `src/components/FlightHud.tsx` | HUD principal adaptatif (desktop, mobile portrait, mobile paysage) : vitesse/mode actif/ETA, barre de navigation compacte, barres bouclier/coque/chaleur, sélecteur d'armes, confirmation et compte à rebours de fuite, écran de destruction/respawn, tiroir Options (audio, qualité, télémétrie perf) et Destinations. |
| `src/components/MobileFlightControls.tsx` | Contrôles tactiles iPhone/mobile : 2 joysticks analogiques progressifs dans les coins inférieurs (pilotés par refs DOM sans re-rendu React), sélecteur `Lent` / `Rapide` au-dessus du joystick gauche, bloc combat/frein/chasseurs/poursuite au-dessus du joystick droit sans recouvrement. |
| `src/components/TacticalReticleOverlay.tsx` | Calque Canvas 2D haute fréquence (`useImperativeHandle`) : viseur central, arcs de chaleur et de poussée, vecteur prograde, convergence gimbal, point de visée prédictive (lead pip), marqueurs 3D des ennemis/points faibles/alliés/chasseurs/épaves/balises et chevrons hors-écran avec évitement de chevauchement d'étiquettes. |
| `src/components/MiniRadar.tsx` | Mini-radar circulaire Canvas 2D affichant l'étoile, les orbites planétaires, la cible sélectionnée, les pilotes alliés et les contacts tactiques locaux ; clic pour ouvrir la carte spatiale. |
| `src/components/SpaceMapModal.tsx` | Carte spatiale 3D interactive en Canvas 2D avec 4 échelles (`Système`, `Héliosphère`, `Secteur`, `Galaxies`), orbite/zoom tactile et souris, zone habitable, sélection et saut hyperespace. |
| `src/components/ShipStudioModal.tsx` | Hangar 3D de conception de vaisseau : éditeur 3 vues orthogonales (`Dessus`, `Côté`, `Face`) sur grille 24×24 à 36×36, contrôle de connexité voxel, préréglages, curseurs d'échelle/détails/textures/graine, aperçu Three.js temps réel avec sol réfléchissant planaire (`Reflector`) et ombres VSM. |
| `src/components/WorkshopModal.tsx` | Modale « Atelier & Flotte » à 3 onglets : `Améliorations` (6 branches niveaux 0–5), `Soute & Guide` (réparation instantanée de coque, détail des 5 ressources, statistiques), `Flotte` (explication, sélection/renommage/suppression/déblocage d'emplacements, accès Hangar 3D). |
| `src/components/NetworkPanel.tsx` | Panneau « Pilote & Réseau » à 3 onglets : `Réseau` (connexion TurboWarp, salle, indicatif, couleur, bascule PvP, liste des pilotes avec Cibler/Saut), `Profil` (connexion Google, stats, sauvegarde manuelle), `Journal` (25 dernières découvertes partagées). |

### Moteur 3D & simulation (`src/engine/`)
| Fichier | Rôle |
| --- | --- |
| `src/engine/types.ts` | Types centraux : configurations de vaisseau, états de télémétrie (`FlightTelemetry`, `CombatTelemetry`, `ReticleFrameData`), entrées tactiles, modes de vitesse (`slow`, `fast`), qualité (`high`, `auto`, `eco`), snapshots carte et marqueurs tactiques. |
| `src/engine/hash.ts` | Primitives déterministes (Murmur3 `hashInt`, `hashCoords`, `hashString`, `uintToFloat` / `hashToUnit`, PRNG `Mulberry32` via `createRng`). Aucun `Math.random()`. |
| `src/engine/coordinates.ts` | Système de coordonnées multi-échelles (`SectorCoord` galaxie/système + `LocalPos` en mètres, origine flottante), conversions `AU_METERS` / `LY_METERS` et formatage d'unités françaises. |
| `src/engine/spaceEngine.ts` | Cœur du moteur de vol et rendu Three.js : boucle `requestAnimationFrame`, résolution dynamique adaptative (DRS), physique de vol 6-DoF, modes `Lent` (≤ 1 km/s), `Rapide`, `Approche` (auto-freinage adaptatif + ETA) et `Hyperespace`, caméra poursuite/cockpit/photo, origine flottante, rendu des pilotes distants et pont avec `CombatWorld`, `StarSystemManager` et `SpaceAudioEngine`. |
| `src/engine/spaceEnvironment.ts` | Environnement spatial : champ d'étoiles multicouche, poussière cinétique en vol, Voie Lactée, nébuleuse de fond, galaxies lointaines cliquables et anneaux de repère. |
| `src/engine/hyperspaceEffect.ts` | Effet visuel de tunnel hyperespace (stries stellaires allongées + vortex) piloté par intensité. |
| `src/engine/starSystemGenerator.ts` | Générateur déterministe de systèmes stellaires : type spectral O/B/A/F/G/K/M, planètes (telluriques, océaniques, glacées, volcaniques, désertiques, géantes gazeuses), lunes, anneaux, atmosphères, étoiles voisines (`generateSectorStars`) et catalogue de galaxies. |
| `src/engine/starSystemManager.ts` | Gestionnaire du système stellaire courant : pool de Web Workers terrain (`planetWorker.ts`), instanciation des `ProceduralPlanet`, étoile hôte + couronne/flare, orbites, ombres d'éclipse et contexte atmosphérique/gravitaire local. |
| `src/engine/planetNoise.ts` | Bruit 3D cohérent (Simplex/Value/FBM/Ridged), champs de cratères multi-échelles variés (simples, complexes à pic central, bassins multi-anneaux), érosion et fonction d'altitude `samplePlanetElevation` partagée entre CPU, Worker et collisions. |
| `src/engine/planetPatchBuilder.ts` | Générateur de géométrie de patchs cubosphériques (avec jupes anti-fissures, normales analytiques, couleurs de biomes et attributs d'altitude/pente) exécuté dans le Worker ou en repli synchrone. |
| `src/engine/planetWorker.ts` | Web Worker qui reçoit les demandes de patchs quadtree et retourne les buffers transférables calculés via `planetPatchBuilder.ts`. |
| `src/engine/proceduralPlanet.ts` | Planète procédurale complète : maillage orbital GPU + quadtree CDLOD haute résolution à l'approche, couches nuageuses volumétriques/plongeantes sur géantes gazeuses, océans sphériques, anneaux planétaires avec ombres portées, diffusion atmosphérique Rayleigh/Mie et éclipses. |
| `src/engine/gpuPlanetShader.ts` | Shaders GLSL planétaires : relief orbital procédural, cratères, océans, diffusion atmosphérique, nuages et subsurface scattering simulé sur glace/nuages, avec `#include <tonemapping_fragment>` et `#include <colorspace_fragment>`. |
| `src/engine/planetTextures.ts` | Générateur de textures procédurales de planètes (`createPlanetTextures` pour anneaux/nuages/bruit ; contient aussi `createBakedPlanetMaps` non utilisé). |
| `src/engine/shipBlueprint.ts` | Modèle de données des plans de vaisseaux (`CustomShipBlueprint`), grille dynamique 24..36, peinture Bresenham, analyse de connexité voxel, préréglages (`Éole-X` à `Porte-Vaisseaux`), calcul des métriques physiques/armement (`computeShipMetrics`) et encodage/décodage compact `shipCode` (v1..v5). |
| `src/engine/shipBuilder.ts` | Constructeur du vaisseau par défaut `Éole-X` (`buildSpacecraft`), avec PBR, AO, cockpit, réacteurs animés et hardpoints. |
| `src/engine/customShipBuilder.ts` | Constructeur procédural des vaisseaux sculptés (`buildCustomSpacecraft`) : SDF 3D + lissage/biseaux, AO par sommet/matériau, verrière de cockpit, réacteurs/panaches shaders, greebles sans chevauchement (AABB), blasters (4 styles), tourelles rotatives 360° et baies de hangar porte-vaisseaux. |
| `src/engine/shipTextures.ts` | Textures PBR procédurales de coques (`createHullPbrTextures` : albedo, normal, roughness, metalness, AO) selon 6 livrées et 4 finitions, plus textures de tuiles thermiques et panneaux techniques. |
| `src/engine/textures.ts` | Textures utilitaires partagées (`createSpaceTextures` : panache réacteur, halo tuyère, flare stellaire, particules ; contient aussi `createHullTextures` obsolète). |
| `src/engine/enemyShipGenerator.ts` | Génère des plans déterministes de vaisseaux ennemis (`fighter`, `corvette`, `cruiser`, `aerial_drone`) réutilisant `buildCustomSpacecraft` avec livrées hostiles distinctes. |
| `src/engine/shieldDome.ts` | Bouclier énergétique sphérique/ellipsoïdal avec shader d'ondes d'impact localisées (jusqu'à 4 impacts simultanés) et fondu directionnel. |
| `src/engine/combatWorld.ts` | Monde de combat et entités dynamiques : vagues d'ennemis, IA de chasseurs/corvettes/croiseurs/drones atmosphériques, points faibles destructibles des croiseurs, tourelles défensives, escadrille de chasseurs alliés des porte-vaisseaux, pools instanciés (tirs, missiles, explosions, fumée, débris, conteneurs de butin), épaves spatiales, champs d'astéroïdes d'anneaux, système de fuite 60 s et PvP. |
| `src/engine/gameProgression.ts` | Persistance locale (`localStorage`), soute de 5 ressources (`titane`, `silicium`, `plasma`, `quantique`, `credits`), 6 branches d'améliorations (niveaux 0–5), calcul de stats, coûts de réparation/flotte, gestion multi-vaisseaux (`FleetState`) et codage compact `cargoCode` / `upgradesCode` pour Firestore. |
| `src/engine/audio.ts` | Synthétiseur Web Audio procédural (`SpaceAudioEngine`) : musique spatiale ambiante en boucle sans coupure avec couche tension en combat, moteurs modulés par poussée, tirs distincts (laser, rafale, lourd, missile), impacts bouclier/coque, explosions, saut, verrouillage, clics UI, limitation de polyphonie, déblocage au premier toucher iOS et mise en veille en arrière-plan. |

---

## 3. Systèmes existants

### 3.1 Moteur 3D, origine flottante et performance
- **Origine flottante** (`coordinates.ts`, `spaceEngine.ts`) : le vaisseau est recentré lorsque sa position locale dépasse le seuil, décalant l'ensemble des objets 3D (planètes, combat, pilotes distants) pour éviter toute perte de précision float32 à l'échelle astronomique.
- **Éclairage & ombres** : `ACESFilmicToneMapping`, `SRGBColorSpace`, `VSMShadowMap` avec `shadow.radius` et `blurSamples`, IBL `RoomEnvironment` dans le hangar 3D (`ShipStudioModal.tsx:718-721`) et réflexion planaire `Reflector` réservée au sol plat du hangar (`ShipStudioModal.tsx:734-809`).
- **Qualité adaptative (DRS)** (`spaceEngine.ts:3175-3240`) : trois profils (`high`, `auto`, `eco`) ajustant le DPR et la cadence cible selon le temps de frame réel.

### 3.2 Vol, modes de vitesse et caméra
- **Physique 6-DoF** avec mode stabilisé (`flightAssist`) ou dérive libre, gravité et traînée atmosphérique locales.
- **Modes de vitesse** :
  - `Lent` : plafonné à `1 km/s` (`1000 m/s`) à plein manche.
  - `Rapide` : accélération progressive longue portée sans limite pratique.
  - `Approche` (`autoCruiseActive`) : ajuste automatiquement la vitesse selon la distance restante à la cible, freine à l'arrivée et calcule un temps d'arrivée estimé (`targetEtaLabel`).
  - `Hyperespace` : saut interplanétaire, interstellaire ou intergalactique avec séquence visuelle dédiée.
- **Caméras** : poursuite tierce personne surélevée et reculée selon l'encombrement du vaisseau (`spaceEngine.ts`), vue cockpit, et mode photo orbital avec capture PNG.

### 3.3 Univers procédural, planètes et shaders
- Génération déterministe par coordonnées `(galaxy, system)` via `hash.ts` et `starSystemGenerator.ts`.
- **LOD planétaire hybride** (`proceduralPlanet.ts`, `planetPatchBuilder.ts`, `planetWorker.ts`) : rendu orbital par shader GPU à grande distance, puis subdivision quadtree CDLOD calculée en Web Workers à l'approche (cratères multi-échelles variés, relief fin).
- **Géantes gazeuses** : couches de nuages traversables à la plongée avec subsurface scattering simulé et transition de profondeur (`Alt.` → `Prof.`).
- **Atmosphère & ombres** : diffusion Rayleigh/Mie, terminateur, ombres d'éclipse et ombres portées des anneaux.
- **Astéroïdes** : générés uniquement en lien avec des anneaux planétaires visibles (`combatWorld.ts`).

### 3.4 Construction de vaisseaux & Flotte
- **Sculpture 3 vues** (`ShipStudioModal.tsx`, `shipBlueprint.ts`, `customShipBuilder.ts`) : intersection de 3 silhouettes orthogonales, lissage SDF, allongement cohérent lors du changement d'échelle (coque élancée plutôt que cubique), contrôle de connexité obligatoire (blocage si morceaux flottants), 6 curseurs de détails, 4 styles d'armes/réacteurs/cockpits/détails, 6 livrées, 4 finitions, AO sur les coques.
- **Flotte** (`gameProgression.ts`, `WorkshopModal.tsx`) : jusqu'à 8 emplacements (2 gratuits au départ, déblocables contre ressources). Un seul vaisseau est actif en vol à la fois ; les améliorations et la soute sont partagées entre tous les vaisseaux de la flotte.

### 3.5 Combat, IA et progression actuelle
- **Armement joueur** : 3 profils principaux (`Laser`, `Rafale`, `Lourd`) avec surchauffe, convergence gimbal et lead pip, plus missiles guidés verrouillables, tourelles défensives automatiques sur les gros vaisseaux et déploiement/rappel de chasseurs d'escorte sur les porte-vaisseaux (`combatWorld.ts`).
- **Ennemis** : chasseurs, corvettes, drones atmosphériques et croiseurs géants (dotés de 4 points faibles destructibles : générateur de bouclier, passerelle, etc.), équilibrés pour éviter la surpuissance des gros vaisseaux.
- **Fuite de combat** : confirmation affichant la perte estimée puis compte à rebours de 60 s (figé en cas de tir reçu ou de rapprochement).
- **Destruction actuelle** : explosion du vaisseau joueur, perte partielle de la soute (larguée dans une « Balise de soute » récupérable), réapparition automatique en orbite après un délai.
- **Économie actuelle** : 5 ressources (`titane`, `silicium`, `plasma`, `quantique`, `credits`) gagnées à la destruction d'ennemis/points faibles et par pillage d'épaves ; dépensées en améliorations (6 branches), réparation complète instantanée de coque et déblocage de slots de flotte.

### 3.6 Multijoueur, Audio & UI mobile
- **Multijoueur** : relais temps réel TurboWarp (10 pilotes/salle, visibilité dans le même système, rendez-vous hyperespace, PvP opt-in réciproque) + sauvegarde profil et journal de découvertes Firestore.
- **Audio** : `SpaceAudioEngine` Web Audio avec volumes musique/effets indépendants, bouton muet persisté dans `localStorage`, démarrage au premier geste tactile et suspension automatique sur `visibilitychange` / `pagehide`.
- **Ergonomie mobile/iPhone** : prise en compte `env(safe-area-inset-*)`, 2 joysticks dans les coins inférieurs, commandes de combat empilées au-dessus du joystick droit, barre de navigation compacte en haut, centre d'écran dégagé, manifeste PWA et icônes compatibles sous-dossier GitHub Pages.

### 3.7 Synthèse des écarts actuels par rapport à `REGLES.md`
Cette cartographie situe le point de départ avant les évolutions futures :
- **Commandement** : présence actuelle d'une auto-poursuite (`autoPursuitActive`, `spaceEngine.ts:3672`), de tourelles auto-tirantes (`combatWorld.ts:3529`) et de chasseurs d'escorte autonomes (`combatWorld.ts:3606`). Les autres vaisseaux de la flotte ne sont pas encore instanciés physiquement en vol (pour suivre ou garder leur distance).
- **Dégâts par fonction** : le vaisseau joueur ne possède aujourd'hui que deux jauges globales (`hull` et `shield`, `combatWorld.ts:550-551`). Aucun état par sous-système (propulsion, boucliers, hangars, cockpit, réacteur, alimentation, armes) n'est encore modélisé.
- **Réparations** : réparation globale instantanée depuis `WorkshopModal` (`App.tsx:785-797`), sans réparation fonction par fonction dans un croiseur.
- **Vaisseau / Croiseur à 0 %** : un vaisseau joueur à 0 % explose et réapparaît automatiquement (`combatWorld.ts:3138-3150`) ; il n'existe pas encore d'état « épave pillable / récupérable par croiseur proche » ni d'état « croiseur à 0 % jamais détruit, immobile, sans lancement, visible mais inattaquable jusqu'à réparation minimale ».
- **Économie** : les gains proviennent uniquement des destructions et épaves (pas encore directement des dégâts infligés) ; il n'existe pas encore de chaîne extraction / transformation / stockage plafonné / marché ni de réserve minimale requise pour entrer en combat.

---

## 4. Bugs probables, fragilités et code mort

Chaque entrée ci-dessous a été vérifiée directement dans le code source.

### 4.1 Critiques / Majeurs

1. **Corruption de la grille voxel des vaisseaux capitaux à l'encodage/rechargement (`src/engine/shipBlueprint.ts:1171, 1240-1264, 1324-1351` ; `src/engine/gameProgression.ts:522` ; `src/App.tsx:577`)**
   - **Cause** : `encodeShipCode` rééchantillonne systématiquement les 3 grilles `top`/`side`/`front` en `24×24` (`576` booléens). À l'inverse, `decodeShipCode` lit `576` booléens mais propage `gridSize: gridSizeForScale(scale)` depuis `popHeaderBitsV4` (`shipBlueprint.ts:1171`), qui vaut `26` à `36` dès que `scale >= 4` (ex. `Porte-Vaisseaux`, `scale = 20` ⇒ `gridSize = 34`, soit `1156` cases attendues).
   - **Impact** : `carveOccupancy` / `compute2dSdf` (`customShipBuilder.ts:249-251, 285`) accède à `bp.top[iz * 34 + ix]` et obtient `undefined` au-delà de l'index `575` : la moitié arrière/basse de tout grand vaisseau est tronquée ou déformée après sauvegarde/rechargement ou lors de son affichage chez les autres joueurs en multijoueur (`spaceEngine.ts:5186`). De plus, `isCarrier` n'est pas sérialisé dans l'en-tête v4/v5 (`shipBlueprint.ts:1172` le déduit uniquement de `scale >= 12`).

2. **Restauration cloud de la soute Firestore presque jamais appliquée (`src/App.tsx:605-610` ; `src/engine/gameProgression.ts:230-238`)**
   - **Cause** : à la connexion Google, `App.tsx:608` ne restaure `cloudCargo` que si `localCargoTotal <= 125`. Or `createStarterCargo()` (`gameProgression.ts:230-238`) initialise une soute neuve à `45 + 25 + 15 + 1 + 180 = 266` unités (`> 125`).
   - **Impact** : même sur un appareil vierge, la soute sauvegardée dans Firestore est ignorée au profit de la soute de départ locale.

3. **Restauration cloud du vaisseau pouvant écraser l'Éole-X de base ou être ignorée (`src/App.tsx:573-590` ; `src/engine/gameProgression.ts:253-289`)**
   - **Cause** : sur un profil local neuf, `activeId` pointe sur `'slot-eolex'` (`mode: 'default'`). À la connexion Google, `App.tsx:585` injecte le vaisseau custom cloud directement dans `prev.activeId`, écrasant le slot `'slot-eolex'` au lieu du slot personnalisé ou d'un slot libre. À l'inverse, si le joueur pilote déjà un vaisseau `'custom'` local, `localBp.mode !== 'custom'` (`App.tsx:576`) empêche toute restauration du plan cloud.
   - **Impact** : perte du modèle Éole-X dans la flotte ou impossibilité de récupérer son vaisseau cloud sur un second appareil.

4. **Double comptage possible d'un même coup PvP sur un tir suivant (`src/engine/spaceEngine.ts:998-1008, 2255-2265, 4993-5018`)**
   - **Cause** : quand le joueur touche un autre joueur en PvP, `outboxHitDmg` reste non nul pendant `480 ms` (`spaceEngine.ts:1002, 2256`). Si le joueur tire une nouvelle salve dans ces `480 ms` sans toucher, `onPlayerFiredLaser` (`spaceEngine.ts:1006`) incrémente `outboxFireSeq` sans remettre `outboxHitDmg` à zéro. Le destinataire voit un nouveau `peer.fireSeq` avec `peer.hitDmg > 0` (`spaceEngine.ts:4998-5018`) et applique une seconde fois les dégâts.
   - **Impact** : coups fantômes / dégâts doublés en duel PvP à haute cadence de tir (`Rafale`).

5. **Blocage permanent d'un patch quadtree planétaire en cas d'erreur Web Worker (`src/engine/starSystemManager.ts:72-76, 94` ; `src/engine/proceduralPlanet.ts:1619`)**
   - **Cause** : dans `w.onerror` (`starSystemManager.ts:72-76`), le worker est libéré (`workerBusy[idx] = false`, `inFlightCount--`), mais l'entrée correspondante dans `this.callbacks` n'est jamais supprimée et `onCancel` n'est pas appelé.
   - **Impact** : `this.callbacks.has(req.key)` (`starSystemManager.ts:94`) empêche ensuite toute nouvelle génération de ce patch, qui reste définitivement bloqué en `node.pending = true` (trou ou zone basse résolution permanente).

6. **Compteur Firestore `jumps` figé entre sessions (`src/App.tsx:632`)**
   - **Cause** : la sauvegarde écrit `Math.max(t.sectorJumpCount, profile?.jumps ?? 0)` alors que `t.sectorJumpCount` est un compteur de session remis à `0` au chargement de la page.
   - **Impact** : tant que le joueur ne dépasse pas en une seule session son record historique de sauts, le compteur de sauts en base n'augmente jamais.

### 4.2 Moyens

7. **Normal map désalignée sur le blindage thermique (`src/engine/shipTextures.ts:81, 557-563`)**
   - **Cause** : `buildThermalArmorMaps` configure `albedo`, `roughness`, `metalness` et `ao` avec `repeat = 1.4`, mais `buildNormalFromHeight(hCan, 2.2, maxAnisotropy)` (`shipTextures.ts:561`) appelle `configureTex` avec `repeat = 1` par défaut (`shipTextures.ts:81`).
   - **Impact** : le relief normal des tuiles thermiques ne coïncide pas avec les joints visuels de l'albedo et de l'AO.

8. **Son de clic UI en retard ou manqué sur mobile / iOS (`src/App.tsx:1022-1029` ; `src/utils/tap.ts:56-71`)**
   - **Cause** : `tapProps` exécute l'action immédiatement sur `pointerup` et bloque le `click` synthétique (`e.preventDefault()`). Or le son UI global est branché sur `document.addEventListener('click', ..., { capture: true })` (`App.tsx:1028`).
   - **Impact** : lorsqu'un bouton tactile ferme une modale ou change d'écran sur `pointerup`, l'événement `click` est annulé ou arrive sur un élément démonté, supprimant le retour sonore.

9. **Recompilation GLSL synchrone lors de l'entrée dans une géante gazeuse (`src/engine/proceduralPlanet.ts:1463-1472`)**
   - **Cause** : franchir le seuil d'altitude `camAlt < step * 0.92` bascule dynamiquement `orbitalMat.transparent`, `side` et `depthWrite` avec `orbitalMat.needsUpdate = true`.
   - **Impact** : peut provoquer une saccade/micro-gel à l'entrée ou à la sortie des couches nuageuses d'une géante gazeuse.

10. **Réinitialisation incomplète des entrées tactiles (`src/engine/spaceEngine.ts:1305-1316`)**
    - **Cause** : `resetTouchInput()` remet `fireLaser`, `brake`, `boost`, `moveX/Y`, `steerYaw/Pitch` à zéro, mais oublie `fireMissile` et `mineBeam`.
    - **Impact** : en cas de perte de focus (`blur`) ou changement d'onglet pendant un appui, un état résiduel peut persister.

11. **Plancher DPR incohérent entre resize et résolution dynamique (`src/engine/spaceEngine.ts:1397` vs `3210`)**
    - **Cause** : `handleResize` impose un plancher `this.isMobile ? 1.25 : 1.0`, alors que le DRS adaptatif descend jusqu'à `0.85` / `0.90` sous charge.
    - **Impact** : une rotation d'écran ou un redimensionnement force brutalement un DPR supérieur à la cible thermique/performance.

12. **Collision de slot TurboWarp sur réseau lent (`src/multiplayer/turbowarpCloud.ts:649-653`)**
    - **Cause** : `claimFreeSlot()` est déclenché après un délai fixe de `650 ms` après l'ouverture du WebSocket, sans attendre la réception effective du snapshot initial du relais.
    - **Impact** : sur connexion mobile lente, un pilote peut réclamer un slot déjà occupé et déclencher des évictions/reconnexions en cascade.

13. **Faux négatif de détection des modifications non sauvegardées dans le Hangar (`src/components/ShipStudioModal.tsx:531-532`)**
    - **Cause** : `hasUnsavedChanges` compare `encodeShipCode(draft) !== savedCode`. Comme `encodeShipCode` rééchantillonne en `24×24`, des retouches fines sur une grille `30×30` ou `34×34` (gros vaisseaux) peuvent ne pas modifier `shipCode`.
    - **Impact** : fermeture possible du Hangar sans avertissement alors que le brouillon 3D a été modifié.

14. **Graine de spawn initial et tirage de graine non strictement déterministes (`src/engine/spaceEngine.ts:1064-1075` ; `src/engine/shipBlueprint.ts:279-280`)**
    - **Cause** : aucun `Math.random()` n'est présent dans `src/`, mais `spaceEngine.ts:1064-1075` utilise `crypto.getRandomValues` (ou `Date.now()`/`performance.now()`) pour choisir le système et la planète de départ à chaque session, et `rollDeterministicSeed` (`shipBlueprint.ts:279-280`) mélange `Date.now()`/`performance.now()`.
    - **Impact** : le point de départ d'une nouvelle session varie à chaque rechargement au lieu d'être reproductible par graine fixe.

### 4.3 Mineurs & Code mort / inutilisé

15. **Densité de détails ennemis au-dessus de `DETAIL_MAX = 15` (`src/engine/enemyShipGenerator.ts:527, 531, 532`)**
    - `rng.int(12, 16)` sur les croiseurs produit occasionnellement `16` (clampé ensuite dans `customShipBuilder.ts:847-852`).
16. **Événement `onWheel` React appelant `e.preventDefault()` (`src/components/SpaceMapModal.tsx:1051-1055`)**
    - Peut émettre un avertissement navigateur sur écouteur passif lors du zoom à la molette sur la carte spatiale.
17. **Prop `onSelectAlly` non consommée dans `FlightHud` (`src/components/FlightHud.tsx:100, 116-156` ; `src/App.tsx:1174`)**
    - Déclarée dans `FlightHudProps` et passée depuis `App.tsx`, mais non déstructurée ni appelée dans `FlightHudInner`.
18. **Props inutilisées dans `MobileFlightControls` (`src/components/MobileFlightControls.tsx:43-44, 63-64`)**
    - `cruiseActive`, `activeInput`, `onTapCanvas` et `onToggleCruise` sont déclarées dans l'interface mais ignorées par le composant.
19. **Exports morts dans le moteur** :
    - `createBakedPlanetMaps` (`src/engine/planetTextures.ts:254`) : jamais importée.
    - `createHullTextures` (`src/engine/textures.ts:23`) : remplacée par `shipTextures.ts`, jamais importée.
    - `generateNeighborStars` (`src/engine/starSystemGenerator.ts:483`) : remplacée par `generateSectorStars`, jamais importée.
    - `export { hashToUnit }` (`src/engine/combatWorld.ts:5303`) : ré-export redondant jamais importé.
