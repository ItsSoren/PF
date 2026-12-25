/**
 * Per-subsystem ship damage model for AISPACESLOP.
 *
 * Implements the 7 core ship functions defined in REGLES.md:
 * - propulsion  (Propulsion)
 * - shields     (Boucliers)
 * - hangars     (Hangars)
 * - cockpit     (Cockpit)
 * - reactor     (Réacteur)
 * - power       (Alimentation)
 * - weapons     (Armes)
 *
 * Every subsystem has an integrity value 0..100 and explicit gameplay effects
 * at 75%, 50%, 25%, and 0% (offline).
 * Zero Math.random() anywhere: hit routing is deterministic from impact direction & seed.
 */

import { hashInt } from './hash';

export type SubsystemId =
  | 'propulsion'
  | 'shields'
  | 'hangars'
  | 'cockpit'
  | 'reactor'
  | 'power'
  | 'weapons';

export type SubsystemTier = 'nominal' | 'tier75' | 'tier50' | 'tier25' | 'offline';

export interface ShipSubsystems {
  propulsion: number;
  shields: number;
  hangars: number;
  cockpit: number;
  reactor: number;
  power: number;
  weapons: number;
}

export interface SubsystemThresholdInfo {
  tier: Exclude<SubsystemTier, 'nominal'>;
  thresholdPct: 75 | 50 | 25 | 0;
  label: string;
  effect: string;
}

export interface SubsystemDefinition {
  id: SubsystemId;
  label: string;
  shortLabel: string;
  locationLabel: string;
  role: string;
  thresholds: readonly SubsystemThresholdInfo[];
  /** Schematic SVG anchor (viewBox 0 0 280 340) */
  svgX: number;
  svgY: number;
  /** Label callout side on the schematic */
  side: 'left' | 'right' | 'center';
}

export interface ComputedSubsystemEffects {
  // Flight & propulsion
  thrustMult: number;
  maxSpeedMult: number;
  turnMult: number;
  hyperspaceBlocked: boolean;
  // Shields
  shieldCapMult: number;
  shieldRegenMult: number;
  shieldDelayMult: number;
  shieldsOffline: boolean;
  // Weapons & targeting
  weaponDamageMult: number;
  weaponCooldownMult: number;
  weaponSpreadMult: number;
  weaponHeatGainMult: number;
  weaponCoolRateMult: number;
  lockTimeMult: number;
  gimbalMult: number;
  fireBlocked: boolean;
  missilesBlocked: boolean;
  lockBlocked: boolean;
  // Hangars
  hangarLaunchCooldownMult: number;
  hangarCapMult: number;
  hangarLaunchBlocked: boolean;
  // Core power / reactor
  reactorOutputMult: number;
  powerDistMult: number;
  powerCut: boolean;
  // Summary flags
  anyDamaged: boolean;
  damagedCount: number;
  offlineCount: number;
  worstTier: SubsystemTier;
}

export const SUBSYSTEM_ORDER: readonly SubsystemId[] = [
  'cockpit',
  'weapons',
  'shields',
  'hangars',
  'power',
  'reactor',
  'propulsion',
];

export const SUBSYSTEM_DEFS: Record<SubsystemId, SubsystemDefinition> = {
  cockpit: {
    id: 'cockpit',
    label: 'Cockpit',
    shortLabel: 'Cockpit',
    locationLabel: 'Proue supérieure',
    role: 'Pilotage, capteurs et aide à la visée.',
    svgX: 140,
    svgY: 74,
    side: 'right',
    thresholds: [
      { tier: 'tier75', thresholdPct: 75, label: '75 %', effect: 'Maniabilité −10 %, verrouillage missile +20 %.' },
      { tier: 'tier50', thresholdPct: 50, label: '50 %', effect: 'Maniabilité −25 %, verrouillage +50 %, aide à la visée réduite.' },
      { tier: 'tier25', thresholdPct: 25, label: '25 %', effect: 'Maniabilité −45 %, verrouillage ×2, visée assistée instable.' },
      { tier: 'offline', thresholdPct: 0, label: '0 %', effect: 'Verrouillage et aide à la visée coupés ; rotation de secours (35 %).' },
    ],
  },
  weapons: {
    id: 'weapons',
    label: 'Armes',
    shortLabel: 'Armes',
    locationLabel: 'Baies avant & ailes',
    role: 'Canons laser, rafales, artillerie lourde et missiles.',
    svgX: 100,
    svgY: 132,
    side: 'left',
    thresholds: [
      { tier: 'tier75', thresholdPct: 75, label: '75 %', effect: 'Dégâts −15 %, dispersion +15 %, cadence légèrement réduite.' },
      { tier: 'tier50', thresholdPct: 50, label: '50 %', effect: 'Dégâts −35 %, dispersion +40 %, cadence −20 %.' },
      { tier: 'tier25', thresholdPct: 25, label: '25 %', effect: 'Dégâts −60 %, dispersion +80 %, cadence −40 %, missiles bloqués.' },
      { tier: 'offline', thresholdPct: 0, label: '0 %', effect: 'Tir principal et lancement de missiles coupés.' },
    ],
  },
  shields: {
    id: 'shields',
    label: 'Boucliers',
    shortLabel: 'Boucliers',
    locationLabel: 'Émetteur dorsal',
    role: 'Projection énergétique et absorption des impacts.',
    svgX: 180,
    svgY: 132,
    side: 'right',
    thresholds: [
      { tier: 'tier75', thresholdPct: 75, label: '75 %', effect: 'Recharge −20 %, délai +15 %, capacité −5 %.' },
      { tier: 'tier50', thresholdPct: 50, label: '50 %', effect: 'Recharge −45 %, capacité −25 %, délai +35 %.' },
      { tier: 'tier25', thresholdPct: 25, label: '25 %', effect: 'Recharge −75 %, capacité −50 %, délai +70 %.' },
      { tier: 'offline', thresholdPct: 0, label: '0 %', effect: 'Bouclier coupé : aucune absorption ni recharge.' },
    ],
  },
  hangars: {
    id: 'hangars',
    label: 'Hangars',
    shortLabel: 'Hangars',
    locationLabel: 'Soutes latérales',
    role: 'Lancement et récupération des appareils embarqués.',
    svgX: 84,
    svgY: 196,
    side: 'left',
    thresholds: [
      { tier: 'tier75', thresholdPct: 75, label: '75 %', effect: 'Déploiement ralenti (+25 % temps de lancement).' },
      { tier: 'tier50', thresholdPct: 50, label: '50 %', effect: 'Baie partiellement condamnée (−25 % capacité, délai +60 %).' },
      { tier: 'tier25', thresholdPct: 25, label: '25 %', effect: 'Baie de secours seule (−50 % capacité, délai ×2).' },
      { tier: 'offline', thresholdPct: 0, label: '0 %', effect: 'Hangars verrouillés : aucun lancement ni appontage.' },
    ],
  },
  power: {
    id: 'power',
    label: 'Alimentation',
    shortLabel: 'Alim.',
    locationLabel: 'Bus énergétique central',
    role: 'Distribution électrique vers armes, boucliers et missiles.',
    svgX: 196,
    svgY: 196,
    side: 'right',
    thresholds: [
      { tier: 'tier75', thresholdPct: 75, label: '75 %', effect: 'Distribution −10 % vers boucliers et rechargement.' },
      { tier: 'tier50', thresholdPct: 50, label: '50 %', effect: 'Distribution −25 % : recharge et cadence affaiblies.' },
      { tier: 'tier25', thresholdPct: 25, label: '25 %', effect: 'Distribution −50 % : sous-alimentation critique.' },
      { tier: 'offline', thresholdPct: 0, label: '0 %', effect: 'Réseau coupé : boucliers, armes énergétiques et rechargement arrêtés.' },
    ],
  },
  reactor: {
    id: 'reactor',
    label: 'Réacteur',
    shortLabel: 'Réacteur',
    locationLabel: 'Cœur arrière',
    role: 'Génération thermique, poussée principale et saut hyperespace.',
    svgX: 140,
    svgY: 224,
    side: 'left',
    thresholds: [
      { tier: 'tier75', thresholdPct: 75, label: '75 %', effect: 'Production −10 %, chauffe armes +15 %.' },
      { tier: 'tier50', thresholdPct: 50, label: '50 %', effect: 'Production −25 %, chauffe +35 %, refroidissement −22 %.' },
      { tier: 'tier25', thresholdPct: 25, label: '25 %', effect: 'Production −45 %, chauffe +70 %, refroidissement −45 %.' },
      { tier: 'offline', thresholdPct: 0, label: '0 %', effect: 'Arrêt d’urgence : puissance 15 %, hyperespace bloqué, surchauffe rapide.' },
    ],
  },
  propulsion: {
    id: 'propulsion',
    label: 'Propulsion',
    shortLabel: 'Propulsion',
    locationLabel: 'Tuyères de poupe',
    role: 'Poussée, vitesse maximale et transition hyperespace.',
    svgX: 140,
    svgY: 282,
    side: 'right',
    thresholds: [
      { tier: 'tier75', thresholdPct: 75, label: '75 %', effect: 'Poussée −15 %, vitesse maximale −10 %.' },
      { tier: 'tier50', thresholdPct: 50, label: '50 %', effect: 'Poussée −35 %, vitesse maximale −25 %.' },
      { tier: 'tier25', thresholdPct: 25, label: '25 %', effect: 'Poussée −60 %, vitesse maximale −50 %.' },
      { tier: 'offline', thresholdPct: 0, label: '0 %', effect: 'Propulseurs coupés : dérive seule et saut hyperespace impossible.' },
    ],
  },
};

export function createFullSubsystems(): ShipSubsystems {
  return {
    propulsion: 100,
    shields: 100,
    hangars: 100,
    cockpit: 100,
    reactor: 100,
    power: 100,
    weapons: 100,
  };
}

export function cloneSubsystems(s: ShipSubsystems): ShipSubsystems {
  return {
    propulsion: s.propulsion,
    shields: s.shields,
    hangars: s.hangars,
    cockpit: s.cockpit,
    reactor: s.reactor,
    power: s.power,
    weapons: s.weapons,
  };
}

export function sanitizeSubsystems(raw: unknown, fallbackPct = 100): ShipSubsystems {
  const fb = Math.max(0, Math.min(100, Math.round(Number.isFinite(fallbackPct) ? fallbackPct : 100)));
  const clampPct = (v: unknown): number => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (!Number.isFinite(n)) return fb;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      propulsion: fb,
      shields: fb,
      hangars: fb,
      cockpit: fb,
      reactor: fb,
      power: fb,
      weapons: fb,
    };
  }
  const obj = raw as Record<string, unknown>;
  return {
    propulsion: clampPct(obj.propulsion),
    shields: clampPct(obj.shields),
    hangars: clampPct(obj.hangars),
    cockpit: clampPct(obj.cockpit),
    reactor: clampPct(obj.reactor),
    power: clampPct(obj.power),
    weapons: clampPct(obj.weapons),
  };
}

export function getSubsystemTier(pct: number): SubsystemTier {
  if (pct <= 0) return 'offline';
  if (pct <= 25) return 'tier25';
  if (pct <= 50) return 'tier50';
  if (pct <= 75) return 'tier75';
  return 'nominal';
}

export function getSubsystemTierMeta(tier: SubsystemTier): {
  label: string;
  color: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
} {
  switch (tier) {
    case 'offline':
      return {
        label: 'Hors service',
        color: '#F43F5E',
        textClass: 'text-rose-300',
        bgClass: 'bg-rose-500/18',
        borderClass: 'border-rose-400/65',
      };
    case 'tier25':
      return {
        label: 'Critique (≤25 %)',
        color: '#F97316',
        textClass: 'text-orange-300',
        bgClass: 'bg-orange-500/16',
        borderClass: 'border-orange-400/60',
      };
    case 'tier50':
      return {
        label: 'Dégradé (≤50 %)',
        color: '#F59E0B',
        textClass: 'text-amber-300',
        bgClass: 'bg-amber-500/14',
        borderClass: 'border-amber-400/55',
      };
    case 'tier75':
      return {
        label: 'Usé (≤75 %)',
        color: '#38BDF8',
        textClass: 'text-sky-300',
        bgClass: 'bg-sky-500/14',
        borderClass: 'border-sky-300/55',
      };
    default:
      return {
        label: 'Opérationnel',
        color: '#34D399',
        textClass: 'text-emerald-300',
        bgClass: 'bg-emerald-500/12',
        borderClass: 'border-emerald-300/45',
      };
  }
}

export function getActiveThresholdEffectText(id: SubsystemId, pct: number): string {
  const tier = getSubsystemTier(pct);
  if (tier === 'nominal') return 'Fonctionnement nominal (100 % des performances).';
  const def = SUBSYSTEM_DEFS[id];
  const hit = def.thresholds.find((t) => t.tier === tier);
  return hit ? hit.effect : 'Fonctionnement nominal.';
}

const TIER_SEVERITY: Record<SubsystemTier, number> = {
  nominal: 0,
  tier75: 1,
  tier50: 2,
  tier25: 3,
  offline: 4,
};

/**
 * Single source of truth translating all 7 subsystem percentages into
 * flight & combat performance multipliers and cut-off flags.
 */
export function computeSubsystemEffects(subsystems: ShipSubsystems): ComputedSubsystemEffects {
  const propT = getSubsystemTier(subsystems.propulsion);
  const shdT = getSubsystemTier(subsystems.shields);
  const hngT = getSubsystemTier(subsystems.hangars);
  const ckpT = getSubsystemTier(subsystems.cockpit);
  const rctT = getSubsystemTier(subsystems.reactor);
  const pwrT = getSubsystemTier(subsystems.power);
  const wpnT = getSubsystemTier(subsystems.weapons);

  // Reactor output (shared baseline for propulsion, shields & cooling)
  const reactorOutputMult =
    rctT === 'offline' ? 0.15 : rctT === 'tier25' ? 0.55 : rctT === 'tier50' ? 0.75 : rctT === 'tier75' ? 0.9 : 1.0;
  const heatGainMult =
    rctT === 'offline' ? 2.5 : rctT === 'tier25' ? 1.7 : rctT === 'tier50' ? 1.35 : rctT === 'tier75' ? 1.15 : 1.0;
  const coolRateMult =
    rctT === 'offline' ? 0.3 : rctT === 'tier25' ? 0.55 : rctT === 'tier50' ? 0.78 : rctT === 'tier75' ? 0.92 : 1.0;

  // Power distribution bus
  const powerDistMult =
    pwrT === 'offline' ? 0 : pwrT === 'tier25' ? 0.5 : pwrT === 'tier50' ? 0.75 : pwrT === 'tier75' ? 0.9 : 1.0;
  const powerCut = pwrT === 'offline';

  // Propulsion
  const baseThrust =
    propT === 'offline' ? 0 : propT === 'tier25' ? 0.4 : propT === 'tier50' ? 0.65 : propT === 'tier75' ? 0.85 : 1.0;
  const baseMaxSpeed =
    propT === 'offline' ? 0.08 : propT === 'tier25' ? 0.5 : propT === 'tier50' ? 0.75 : propT === 'tier75' ? 0.9 : 1.0;
  const thrustMult = propT === 'offline' ? 0 : baseThrust * (0.45 + 0.55 * reactorOutputMult);
  const maxSpeedMult = propT === 'offline' ? 0.08 : baseMaxSpeed * (0.5 + 0.5 * reactorOutputMult);
  const hyperspaceBlocked = propT === 'offline' || rctT === 'offline';

  // Cockpit
  const turnMult =
    ckpT === 'offline' ? 0.35 : ckpT === 'tier25' ? 0.55 : ckpT === 'tier50' ? 0.75 : ckpT === 'tier75' ? 0.9 : 1.0;
  const lockTimeMult =
    ckpT === 'offline' ? 99 : ckpT === 'tier25' ? 2.0 : ckpT === 'tier50' ? 1.5 : ckpT === 'tier75' ? 1.2 : 1.0;
  const gimbalMult =
    ckpT === 'offline' ? 0 : ckpT === 'tier25' ? 0.3 : ckpT === 'tier50' ? 0.65 : 1.0;
  const lockBlocked = ckpT === 'offline';

  // Shields
  const shieldsOffline = shdT === 'offline' || powerCut;
  const shieldCapMult = shieldsOffline
    ? 0
    : shdT === 'tier25'
      ? 0.5
      : shdT === 'tier50'
        ? 0.75
        : shdT === 'tier75'
          ? 0.95
          : 1.0;
  const baseRegen =
    shdT === 'offline' ? 0 : shdT === 'tier25' ? 0.25 : shdT === 'tier50' ? 0.55 : shdT === 'tier75' ? 0.8 : 1.0;
  const shieldRegenMult = shieldsOffline ? 0 : baseRegen * powerDistMult * reactorOutputMult;
  const shieldDelayMult =
    shdT === 'offline' ? 2.5 : shdT === 'tier25' ? 1.7 : shdT === 'tier50' ? 1.35 : shdT === 'tier75' ? 1.15 : 1.0;

  // Weapons
  const fireBlocked = wpnT === 'offline' || powerCut;
  const missilesBlocked = wpnT === 'offline' || wpnT === 'tier25' || powerCut;
  const weaponDamageMult = fireBlocked
    ? 0
    : wpnT === 'tier25'
      ? 0.4
      : wpnT === 'tier50'
        ? 0.65
        : wpnT === 'tier75'
          ? 0.85
          : 1.0;
  const weaponCooldownMult = fireBlocked
    ? 2.0
    : wpnT === 'tier25'
      ? 1.65
      : wpnT === 'tier50'
        ? 1.25
        : wpnT === 'tier75'
          ? 1.08
          : 1.0;
  const weaponSpreadMult =
    wpnT === 'offline' ? 2.0 : wpnT === 'tier25' ? 1.8 : wpnT === 'tier50' ? 1.4 : wpnT === 'tier75' ? 1.15 : 1.0;

  // Hangars
  const hangarLaunchBlocked = hngT === 'offline' || powerCut;
  const hangarLaunchCooldownMult = hangarLaunchBlocked
    ? 0
    : hngT === 'tier25'
      ? 2.0
      : hngT === 'tier50'
        ? 1.6
        : hngT === 'tier75'
          ? 1.25
          : 1.0;
  const hangarCapMult = hangarLaunchBlocked
    ? 0
    : hngT === 'tier25'
      ? 0.5
      : hngT === 'tier50'
        ? 0.75
        : 1.0;

  let damagedCount = 0;
  let offlineCount = 0;
  let worstTier: SubsystemTier = 'nominal';
  for (const id of SUBSYSTEM_ORDER) {
    const t = getSubsystemTier(subsystems[id]);
    if (t !== 'nominal') damagedCount += 1;
    if (t === 'offline') offlineCount += 1;
    if (TIER_SEVERITY[t] > TIER_SEVERITY[worstTier]) worstTier = t;
  }

  return {
    thrustMult,
    maxSpeedMult,
    turnMult,
    hyperspaceBlocked,
    shieldCapMult,
    shieldRegenMult,
    shieldDelayMult,
    shieldsOffline,
    weaponDamageMult,
    weaponCooldownMult,
    weaponSpreadMult,
    weaponHeatGainMult: heatGainMult,
    weaponCoolRateMult: coolRateMult * (powerCut ? 0.45 : 0.6 + 0.4 * powerDistMult),
    lockTimeMult,
    gimbalMult,
    fireBlocked,
    missilesBlocked,
    lockBlocked,
    hangarLaunchCooldownMult,
    hangarCapMult,
    hangarLaunchBlocked,
    reactorOutputMult,
    powerDistMult,
    powerCut,
    anyDamaged: damagedCount > 0,
    damagedCount,
    offlineCount,
    worstTier,
  };
}

/**
 * Deterministically routes unshielded hull damage to one subsystem based on
 * the local-space impact direction `(x, y, z)` (where `-z` is the bow / nose).
 */
export function selectSubsystemHit(
  localImpactX: number,
  localImpactY: number,
  localImpactZ: number,
  hitSeq: number,
): SubsystemId {
  const h = hashInt(hitSeq * 7919 + 0x9e3779b9) & 0xff;
  // Front hit (-z): cockpit or weapons
  if (localImpactZ < -0.45) {
    return h < 135 ? 'cockpit' : 'weapons';
  }
  // Rear hit (+z): propulsion or reactor
  if (localImpactZ > 0.45) {
    return h < 145 ? 'propulsion' : 'reactor';
  }
  // Lateral hit (|x| dominant): hangars, weapons, or power bus
  if (Math.abs(localImpactX) > Math.abs(localImpactY) * 1.1) {
    if (h < 105) return 'hangars';
    if (h < 190) return 'weapons';
    return 'power';
  }
  // Dorsal / ventral hit: shields, reactor, or power bus
  if (h < 120) return 'shields';
  if (h < 200) return 'power';
  return 'reactor';
}

export function applySubsystemDamage(
  current: ShipSubsystems,
  hullDamage: number,
  maxHull: number,
  localImpact: { x: number; y: number; z: number },
  hitSeq: number,
): { next: ShipSubsystems; hitId: SubsystemId; delta: number } {
  const hitId = selectSubsystemHit(localImpact.x, localImpact.y, localImpact.z, hitSeq);
  const ratio = hullDamage / Math.max(1, maxHull);
  const delta = Math.max(4, Math.min(35, Math.round(ratio * 135 + 4)));
  const next = cloneSubsystems(current);
  next[hitId] = Math.max(0, next[hitId] - delta);
  return { next, hitId, delta };
}

export function averageSubsystemsPct(s: ShipSubsystems): number {
  let sum = 0;
  for (const id of SUBSYSTEM_ORDER) {
    sum += s[id];
  }
  return Math.round(sum / SUBSYSTEM_ORDER.length);
}

/**
 * REGLES.md / Prompt 9: A cruiser disabled at 0 % remains immobile, without launches,
 * and unattackable until both propulsion AND reactor reach at least 20 %.
 */
export const CRUISER_RECOVERY_MIN_PCT = 20;

export function isCruiserRecovered(s: Pick<ShipSubsystems, 'propulsion' | 'reactor'>): boolean {
  return s.propulsion >= CRUISER_RECOVERY_MIN_PCT && s.reactor >= CRUISER_RECOVERY_MIN_PCT;
}
