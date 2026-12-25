/**
 * Simplified HUD mode definitions & short onboarding tutorial (Prompt 21).
 * Modes:
 * - exploration : minimalist flight, map, market, workshop, fleet
 * - corvette    : tactical combat, systems, repair bay, ship switch, cruiser call
 * - cruiser     : flagship command, hangar launch/orders, power rail, repair bay
 */

import type { ShipClassId } from './enemyShipGenerator';

export type UiHudMode = 'exploration' | 'corvette' | 'cruiser';

export interface UiHudModeMeta {
  id: UiHudMode;
  label: string;
  shortDesc: string;
  accentClass: string;
  showMarket: boolean;
  showWorkshop: boolean;
  showSystems: boolean;
  showRepairBay: boolean;
  showQuickSwitch: boolean;
  showCruiserCall: boolean;
  showHangar: boolean;
  showFactions: boolean;
  showNetwork: boolean;
}

export const UI_MODE_META: Record<UiHudMode, UiHudModeMeta> = {
  exploration: {
    id: 'exploration',
    label: 'Exploration',
    shortDesc: 'Navigation calme, carte stellaire, marché et atelier.',
    accentClass: 'border-sky-300/45 bg-sky-500/14 text-sky-100',
    showMarket: true,
    showWorkshop: true,
    showSystems: false,
    showRepairBay: false,
    showQuickSwitch: false,
    showCruiserCall: false,
    showHangar: false,
    showFactions: false,
    showNetwork: false,
  },
  corvette: {
    id: 'corvette',
    label: 'Corvette',
    shortDesc: 'Combat rapproché, systèmes de bord, changement rapide et appel du croiseur.',
    accentClass: 'border-amber-300/50 bg-amber-500/14 text-amber-100',
    showMarket: false,
    showWorkshop: false,
    showSystems: true,
    showRepairBay: true,
    showQuickSwitch: true,
    showCruiserCall: true,
    showHangar: false,
    showFactions: false,
    showNetwork: false,
  },
  cruiser: {
    id: 'cruiser',
    label: 'Croiseur',
    shortDesc: 'Commandement lourd, hangars, énergie et atelier de réparation.',
    accentClass: 'border-emerald-300/50 bg-emerald-500/14 text-emerald-100',
    showMarket: false,
    showWorkshop: false,
    showSystems: true,
    showRepairBay: true,
    showQuickSwitch: true,
    showCruiserCall: false,
    showHangar: true,
    showFactions: false,
    showNetwork: false,
  },
};

export function resolveUiHudMode(params: {
  shipClass?: ShipClassId;
  fighterBayCapacity?: number;
  inCombat?: boolean;
}): UiHudMode {
  const cls = params.shipClass;
  if (
    (params.fighterBayCapacity ?? 0) > 0 ||
    cls === 'cruiser' ||
    cls === 'carrier' ||
    cls === 'dreadnought' ||
    cls === 'destroyer'
  ) {
    return 'cruiser';
  }
  if (params.inCombat || cls === 'corvette' || cls === 'frigate' || cls === 'bomber') {
    return 'corvette';
  }
  return 'exploration';
}

export interface TutorialStep {
  id: string;
  title: string;
  body: string;
  inputs: string;
}

export const SHORT_TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 'flight',
    title: 'Vol et orientation',
    body: 'Accélérez et esquivez autour des astéroïdes. Utilisez le pilotage curseur ou le joystick tactile pour virer en douceur.',
    inputs: 'Clavier ZQSD · Souris (V) · Mobile Joystick',
  },
  {
    id: 'combat',
    title: 'Tir et cibles',
    body: 'Changez de cible avec Tab, tirez avec vos blasters et verrouillez un missile lourd pour briser les boucliers ennemis.',
    inputs: 'Clavier Tab / G / B · Souris Clic G / D · Mobile Boutons Tir',
  },
  {
    id: 'sectors',
    title: 'Secteurs et danger',
    body: 'Avant chaque saut, la carte indique si le secteur est Sûr, Disputé ou Ennemi, ainsi que les embuscades et bastions actifs.',
    inputs: 'Ouvrir Carte (M) puis Saut (J)',
  },
  {
    id: 'fleet',
    title: 'Flotte, changement et croiseur',
    body: 'Passez d’un vaisseau à l’autre en moins de 3 s, appelez le croiseur en renfort et réparez chaque fonction au hangar.',
    inputs: 'Changer (Y) · Croiseur (N) · Réparations (I)',
  },
];

export const TUTORIAL_STORAGE_KEY = 'aispaceslop_tutorial_done_v1';

export function readTutorialDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(TUTORIAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeTutorialDismissed(done: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (done) window.localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
    else window.localStorage.removeItem(TUTORIAL_STORAGE_KEY);
  } catch {
    // ignore quota errors
  }
}
