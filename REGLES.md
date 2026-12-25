# Règles du projet — AISPACESLOP

## Projet
AISPACESLOP est un jeu spatial en TypeScript, React, Three.js et Vite.
Construire ses vaisseaux, gérer une flotte, explorer, combattre. Le joueur est un rebelle.

## Méthode
- Lire avant de modifier.
- Réutiliser l'existant.
- Faire uniquement la tâche demandée.
- Génération déterministe par graine.
- Textes de jeu naturels qui ne recopient pas les consignes.
- Finir avec `npm run lint` et `npm run build` sans erreur.
- Lister les fichiers modifiés et comment tester.

## Commandement
- Je pilote mon vaisseau.
- Les autres suivent ou gardent une distance.
- Pas de combat entièrement automatique.

## Dégâts
- Chaque fonction a son état :
  - propulsion
  - boucliers
  - hangars
  - cockpit
  - réacteur
  - alimentation
  - armes
- Un dégât baisse les stats ou coupe la fonction.

## Réparations
- Dans le croiseur, fonction par fonction, avec des ressources.

## Vaisseau à 0 %
- Épave pillable par un joueur ou récupérable par un croiseur proche.

## Croiseur à 0 %
- Jamais détruit.
- Immobile, sans lancement.
- Visible mais inattaquable jusqu'à un minimum de réparations.

## Économie
- Infliger des dégâts rapporte, réparer coûte.
- Plusieurs ressources, extraction, transformation, stockage, marché.
- Entrer en combat demande une réserve.
