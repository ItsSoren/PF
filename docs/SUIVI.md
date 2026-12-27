# ASTRAEA · Journal de bord
[Jeu](https://itssoren.github.io/PF/) · [Historique de ce suivi](https://github.com/ItsSoren/PF/commits/main/docs/SUIVI.md) · [Déploiements](https://github.com/ItsSoren/PF/actions)

## 27 décembre 2026

### Aurore et poste de pilotage VR

- Le croiseur rebelle appelé en renfort arrive de trois quarts. Sa coque de 288 m intègre des galeries éclairées, deux baies, six tuyères et des batteries jumelées. Les adversaires de classe croiseur utilisent une variante à la taille de leur collision. Les plans personnels sont conservés.
- En VR, le siège, les poignées et le réticule partagent le même recentrage. Y recentre le siège. Le stick gauche règle la vitesse et la dérive, le droit oriente le nez. La gâchette gauche avec poussée avant active le boost. Le grip gauche hors manche freine. Le stick doit revenir au neutre entre deux crans.
- Vérification automatisée du centrage à 72, 90 et 120 Hz simulés. À valider dans le casque avec une rotation physique, une saisie des deux manches et un combat rapproché.

### Matières et lumière

- Bruit périodique pour métal, pierre et ponts. Deux textures linéaires de 128 × 128 par famille, partagées et filtrées à distance. Les normales donnent le relief, les canaux rouge et vert de la seconde carte pilotent occlusion et rugosité. Les finitions détaillées existantes sont conservées.
- Ombres directionnelles PCF recadrées selon la coque, liseré de Fresnel et transmission diffuse dans la glace depuis l’orbite. Les anneaux filtrent les reflets marins et la lumière diffusée.
- Sur le pont inférieur, brume intégrée le long du rayon jusqu’aux surfaces métalliques près du cœur. En rendu HDR sur PC, une seule réflexion plane de 384 × 256 couvre le chemin central. Le halo des sources brillantes précède la conversion ACES Filmic. Les modes légers gardent les matériaux, sans passe de miroir ni bloom HDR.
- Recette à poursuivre sur GPU physique avec une grosse flotte, en VR et lors des rotations en cours de chargement.

### À bord · première version des ponts

- En vol, touche 5 ou menu Options. Un petit appareil donne accès à la simulation Atlas hors combat. Aucun gain ni déblocage pendant cette visite.
- Les croiseurs, destroyers, porte-aéronefs et dreadnoughts partagent deux ponts. Le combat continue quand on quitte le siège. Le bouton Reprendre la barre rend immédiatement les commandes.
- Marche au clavier ou au joystick tactile, regard par glissement. Choisir une destination lance le guidage, tout mouvement manuel l’interrompt. E ou bouton dans la cabine pour changer de pont.
- La baie commande les chasseurs embarqués. Un chasseur pilotable de la flotte permet un transfert, puis 5 rappelle le bâtiment d’origine durant la session. Le réacteur pilote la répartition d’énergie.
- Le niveau inférieur est construit à la première descente. Les ponts masqués sont exclus du rendu. Le poste VR reste en mode pilotage.
- [Campagne et critères de sortie](CAMPAGNE.md). Les temps de jeu sont à mesurer sur des parties complètes.

## 26 décembre 2026

### [924d944](https://github.com/ItsSoren/PF/commit/924d944) · Les voix du Silence · [Plan de production](CAMPAGNE.md)

- La touche 0 ouvre les ordres. Quarante opérations en huit actes, deux itinéraires possibles à chaque embranchement. Les objectifs utilisent les événements du jeu. Le compteur de vol actif est local au navigateur et exclut les menus. Le temps de jeu total reste à mesurer.
- Au chantier, 17 modèles répartis en huit classes. Au hangar, retouche du modèle ou construction à partir d'une quille. Les modules et les grilles détaillées restent dans la sauvegarde locale. Le réseau conserve son format compact, sans les modules individuels.
- Le bouclier épouse les surfaces solides. L'opacité du joueur reste à 20 % tant que le bouclier est alimenté. Les tirs et la lumière des moteurs sont exclus.
- Contrôles effectués sur la logique de progression, la sérialisation des modèles, deux parcours simulés, les modules et la géométrie des boucliers. À valider en sessions réelles, sur mobile et en casque. Les escortes civiles et les intérieurs de croiseurs figurent encore au programme.


| Version | Changements | Vérifications |
| --- | --- | --- |
| [dbb8073](https://github.com/ItsSoren/PF/commit/dbb8073) | Canon lourd à trajectoire annoncée, esquive légère, défense à basse vitesse. Cockpit WebXR avec deux manches et six boutons. | Commandes simulées et dégâts. Essai en casque à faire. |
| [7c80b68](https://github.com/ItsSoren/PF/commit/7c80b68) et [92d402e](https://github.com/ItsSoren/PF/commit/92d402e) | Guide dans les options, alertes regroupées, cadrage adapté. Plafond de pixels, rendu allégé au repos et reprise WebGL hors VR. | 18 cas de résolution. Premier contrôle en portrait, paysage et PC. Refaire les captures après le recadrage. |
| Orbites et chantier · livraison de ce commit | Fonds côtiers, fractures de glace, dépôts salins, œil de tempête par géante, crépuscule et relief à distance. Finitions de série par rôle. | Contrôler les transitions sol/orbite et les couleurs en Éco et Auto. |
| Progression · même livraison | Le chantier fournit les coques préfabriquées. Le hangar conserve la classe, plafonne la taille et vérifie la compatibilité des baies. | Huit plafonds et correspondances de plans contrôlés. Rejouer une campagne et vérifier les anciennes sauvegardes. |
| Caméra de poursuite | Distance divisée par deux, angle conservé. Cockpit, VR et mode photo inchangés. | Vérifier le cadrage des grandes coques en portrait. |
| Démarrage et approche | Compteur 0–1 000 % par étapes. Calcul des textures par zones, subdivision du sol plafonnée, chargement différé des systèmes traversés à très grande vitesse. | Graine 42 en Auto PC, 107 200 comparaisons de cratères contre 11 010 048 initialement. Mesurer les temps sur appareil. |
| Pilotage et lumière | Direction progressive à la souris et au tactile, halo réduit, éclairage indirect coloré, étoiles stabilisées, bouclier joueur élargi à 20 % d’opacité en vue extérieure. | Tester la visée, les impacts et les passages au-delà de 1 c sur appareil. |
| Combats · traînées et explosions | Tirs effilés à cœur blanc, échappement des missiles, flash horizontal, feu turbulent et gerbes de braises. Un seul rendu instancié pour les traînées. | Simulation CPU avec 480 tirs et 960 particules, retour à vide et limites de 128 traînées de braises en Haute et 12 en Éco. Rendu et FPS sur appareil à vérifier. |
| Relance après le gel à 940 % | Retrait de la précompilation globale. En Auto et Éco, un volume de 64 000 octets partagé entre les planètes remplace le calcul détaillé des surfaces. Contre-jour atmosphérique, reflet solaire, filaments nuageux et relief. Haute conserve le shader détaillé. | Le bouton de secours après 15 s ouvre [?boot=eco](https://itssoren.github.io/PF/?boot=eco) sans changer le réglage sauvegardé. Vérifier les démarrages à froid et les approches sur chaque GPU. |
| Bouclier et cadrage | Enveloppe unique du joueur pour éviter le cumul de lumière. Cadrage décentré à l’arrivée sur écran large. | Démarrage normal et bascule du HUD validés sur la version 9537ccf. Surexposition observée avant ce correctif. |
| Vol cinématique · H | En poursuite sur écran large, H masque l’interface et passe progressivement en trois quarts. Retour dans l’axe au tir ou au combat. Le cockpit, le mode de mouvement réduit et la VR gardent leur cadrage. | Vérifier le retour au tir et le défilement sur plusieurs formats. |
| Lumière et profondeur | Tuyères réactives groupées par coque, ciel précalculé, couches atmosphériques alignées, hauts-fonds et strates. Éclats décoratifs non minables en un seul rendu instancié, de 48 en Éco à 360 au maximum. | À mesurer sur GPU mobile en approche et en casque. |
| Instruments de bord | NAV affiche cap, assiette, planète et atmosphère. ÉCHO compte les contacts radar. SYST localise les avaries sur sept modules. TIR suit chaleur, acquisition et missiles. Écrans repliables sur grand écran, accessibles dans Options sur petit écran. En VR, approcher le contrôleur d’un écran latéral et presser la gâchette pour changer de page. | Six commandes, deux manches, les deux écrans et le blocage du tir pendant la sélection testés par simulation. Contrôler le confort et la portée en casque. |
| Mise en scène orbitale | Arrivée privilégiant les planètes océaniques et les anneaux du système. Ombre des anneaux sur le globe, lumière des tirs sur la coque et rémanence brève à la bouche des canons. [Démarrer en mode cinéma](https://itssoren.github.io/PF/?cinema=1). | Vol, cadrage et recentrage au tir observés en ligne sur b3b20e3. Tester le mode Haute qualité sur GPU dédié. |
| Éole-X · refonte de la coque | Fuselage effilé, ailes à double flèche, verrière facettée, dérives inclinées et tuyères à volets. Deux échappements et huit jets de manœuvre regroupés. Les canons gardent leurs points de tir. Bouclier décalé vers la poupe, verrière réfléchissante, trappes numérotées et grille arrière renforcée. | Cinq objets de rendu, 9 530 triangles sur PC et 7 294 sur mobile, hors bouclier. Verrière dégagée sur 250 rayons de visée par modèle et sommets de coque à l’intérieur du bouclier au repos. Le modèle précédent comptait 28 322 triangles, accessoires compris. |
| Coques de l’atelier et flottes | Joints et trappes métalliques sur les coques allégées, bandes thermiques sur les nacelles, hublots sur les flancs des grands bâtiments. Calcul d’occlusion réutilisé pour les sommets communs aux deux triangles de chaque face. | Six plans et onze types d’ennemis testés dans leur version allégée. Vérifier les reflets en casque et les grandes flottes sur GPU mobile. |

## Du chasseur au croiseur

1. Garder le chasseur de départ, gagner des combats, fouiller des épaves et explorer.
2. Dans l’atelier, débloquer les plans. Le croiseur exige une flotte de niveau 4, 12 victoires, 3 épaves et 3 systèmes. Son plan coûte 180 alliages, 110 composants, 4 quantiques et 1 500 crédits.
3. Construire au chantier avec les ressources de la coque et une baie libre. Le destroyer partage provisoirement le plan du croiseur. L’achat reste séparé.
4. Modifier au hangar la silhouette, les modules et la livrée dans les limites du châssis. Les anciennes coques restent en sauvegarde. Un modèle hors limites doit être adapté avant une nouvelle application.

## À venir

| Priorité | Comment | Critère de validation |
| --- | --- | --- |
| 1 · Stabilité | Journaliser temps d’image, mémoire GPU estimée et pertes WebGL sur le même trajet avant et après combat. | Trois sessions de 20 min, changement de système et retour au hangar. Comparer les temps d’image et les ressources encore allouées. |
| 2 · Plans de pont | Définir des points de montage par coque, avec masse, puissance et refroidissement. Afficher les conflits avant fabrication. | Un cube plein ne doit pas cumuler vitesse, blindage et armement maximal. Vérifier import, revente et sauvegarde. |
| 3 · Croiseur de 600 m | Décliner les deux ponts par coque, ajouter une approche d’appontage manuelle et la marche confortable en XR. | Faire le trajet pendant un virage, décoller et revenir. Tester PC, tactile et casque avec une flotte débloquée. |
| 4 · Sortie Nullship | Départ depuis le hangar industriel, escorte, pirates et récupération d’une épave. Donner aux factions des silhouettes reconnaissables. | Ramener du butin et financer une amélioration visible. |
| 5 · Front local | Enchaîner bunker, garnison et bastion avant capture. Sauvegarder les territoires adjacents. | Recharger une partie et retrouver la ligne de front. |

À chaque livraison, ajouter la date, la référence Git, les changements et les essais effectués. Déplacer une ligne du planning dans le journal une fois intégrée et garder tout contrôle restant visible. Suivi manuel.
