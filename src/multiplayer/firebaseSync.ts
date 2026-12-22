import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isQuotaExceededError,
  OperationType,
} from '../firebase';
import {
  CARGO_CODE_REGEX,
  UPGRADES_CODE_REGEX,
} from '../engine/gameProgression';
import { sanitizeCallsign } from './turbowarpCloud';

/**
 * Ultra-quota-safe Firestore persistence layer designed for Firebase Free Tier (Spark):
 * - 50,000 reads/day & 20,000 writes/day (hard caps, reset midnight Pacific)
 * - ZERO real-time position writes (handled entirely by TurboWarp Cloud)
 * - ZERO perpetual onSnapshot listeners or polling
 * - Memory caching + strict write throttling (>= 10 min auto-save) + no-op skipping
 * - Budget for 10 players × 1 h/day × 30 days: <1% of daily free reads/writes!
 */

export interface PilotProfileData {
  uid: string;
  callsign: string;
  colorIndex: number;
  jumps: number;
  discoveredCount: number;
  lastSystemName: string;
  lastCoordsLabel: string;
  shipCode?: string;
  cargoCode?: string;
  upgradesCode?: string;
  kills?: number;
  wrecksLooted?: number;
}

export interface SystemDiscoveryEntry {
  discoveryId: string;
  systemName: string;
  starType: string;
  coordsLabel: string;
  planetCount: number;
  discovererUid: string;
  discovererCallsign: string;
  createdAtMs: number;
}

export interface SessionQuotaStats {
  reads: number;
  writes: number;
  quotaHit: boolean;
  lastSavedAtMs: number | null;
}

export const AUTO_SAVE_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const DISCOVERIES_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DISCOVERIES_LIMIT = 25;

const sessionStats: SessionQuotaStats = {
  reads: 0,
  writes: 0,
  quotaHit: false,
  lastSavedAtMs: null,
};

const knownDiscoveryIds = new Set<string>();
let discoveriesCache: { atMs: number; items: SystemDiscoveryEntry[] } | null = null;
let lastSavedSnapshotKey = '';

export function getSessionQuotaStats(): SessionQuotaStats {
  return { ...sessionStats };
}

export function makeSafeDiscoveryId(
  gx: number,
  gy: number,
  gz: number,
  sx: number,
  sy: number,
  sz: number,
  tx: number,
  ty: number,
  tz: number,
): string {
  const clean = (n: number) => String(Math.trunc(n)).replace('-', 'm');
  return `sys-${clean(gx)}-${clean(gy)}-${clean(gz)}_${clean(sx)}-${clean(sy)}-${clean(sz)}_${clean(tx)}-${clean(ty)}-${clean(tz)}`.slice(0, 64);
}

function clampStr(val: string, maxLen: number, fallback: string): string {
  const t = val.trim();
  return (t.length > 0 ? t : fallback).slice(0, maxLen);
}

/** Loads the authenticated user's own profile with a single cached getDoc (1 read). */
export async function loadPilotProfile(uid: string): Promise<PilotProfileData | null> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return null;
  const path = `pilots/${uid}`;
  try {
    sessionStats.reads += 1;
    const snap = await getDoc(doc(db, 'pilots', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    const rawShip = typeof d.shipCode === 'string' ? d.shipCode : '0';
    const validShip =
      /^4\d{389}$/.test(rawShip) || /^2\d{371}$/.test(rawShip) || /^1\d{107}$/.test(rawShip)
        ? rawShip
        : '0';
    const rawCargo = typeof d.cargoCode === 'string' ? d.cargoCode : '';
    const rawUpgrades = typeof d.upgradesCode === 'string' ? d.upgradesCode : '';
    const profile: PilotProfileData = {
      uid: String(d.uid ?? uid),
      callsign: sanitizeCallsign(String(d.callsign ?? 'PILOTE')),
      colorIndex: Math.max(0, Math.min(9, Number(d.colorIndex ?? 0) | 0)),
      jumps: Math.max(0, Math.trunc(Number(d.jumps ?? 0))),
      discoveredCount: Math.max(0, Math.trunc(Number(d.discoveredCount ?? 0))),
      lastSystemName: clampStr(String(d.lastSystemName ?? 'Hélios-01'), 40, 'Hélios-01'),
      lastCoordsLabel: clampStr(String(d.lastCoordsLabel ?? 'G 0·0·0 / S 0·0·0 / ★ 0·0·0'), 48, 'G 0·0·0'),
      shipCode: validShip,
      cargoCode: CARGO_CODE_REGEX.test(rawCargo) ? rawCargo : undefined,
      upgradesCode: UPGRADES_CODE_REGEX.test(rawUpgrades) ? rawUpgrades : undefined,
      kills: Math.max(0, Math.trunc(Number(d.kills ?? 0))),
      wrecksLooted: Math.max(0, Math.trunc(Number(d.wrecksLooted ?? 0))),
    };
    lastSavedSnapshotKey = JSON.stringify(profile);
    return profile;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      sessionStats.quotaHit = true;
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Creates or updates the pilot's own profile document.
 * Skips no-op writes and respects monotonic jumps/discoveredCount rules.
 */
export async function savePilotProfile(
  profile: PilotProfileData,
  existsAlready: boolean,
  force = false,
): Promise<{ saved: boolean; quotaHit?: boolean }> {
  const user = auth.currentUser;
  if (!user || user.uid !== profile.uid || !user.emailVerified) {
    return { saved: false };
  }

  const safeShip =
    typeof profile.shipCode === 'string' &&
    (/^4\d{389}$/.test(profile.shipCode) ||
      /^2\d{371}$/.test(profile.shipCode) ||
      /^1\d{107}$/.test(profile.shipCode))
      ? profile.shipCode
      : '0';

  const safeCargo =
    typeof profile.cargoCode === 'string' && CARGO_CODE_REGEX.test(profile.cargoCode)
      ? profile.cargoCode
      : '0,0,0,0,0';
  const safeUpgrades =
    typeof profile.upgradesCode === 'string' && UPGRADES_CODE_REGEX.test(profile.upgradesCode)
      ? profile.upgradesCode
      : '1,1,1,1,1,1';

  const sanitized: PilotProfileData = {
    uid: user.uid,
    callsign: sanitizeCallsign(profile.callsign),
    colorIndex: Math.max(0, Math.min(9, profile.colorIndex | 0)),
    jumps: Math.max(0, Math.min(1_000_000, Math.trunc(profile.jumps))),
    discoveredCount: Math.max(0, Math.min(100_000, Math.trunc(profile.discoveredCount))),
    lastSystemName: clampStr(profile.lastSystemName, 40, 'Hélios-01'),
    lastCoordsLabel: clampStr(profile.lastCoordsLabel, 48, 'G 0·0·0'),
    shipCode: safeShip,
    cargoCode: safeCargo,
    upgradesCode: safeUpgrades,
    kills: Math.max(0, Math.min(1_000_000, Math.trunc(profile.kills ?? 0))),
    wrecksLooted: Math.max(0, Math.min(1_000_000, Math.trunc(profile.wrecksLooted ?? 0))),
  };

  const snapKey = JSON.stringify(sanitized);
  if (!force && snapKey === lastSavedSnapshotKey) {
    return { saved: false };
  }

  const path = `pilots/${user.uid}`;
  try {
    if (!existsAlready) {
      await setDoc(doc(db, 'pilots', user.uid), {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'pilots', user.uid), {
        callsign: sanitized.callsign,
        colorIndex: sanitized.colorIndex,
        jumps: sanitized.jumps,
        discoveredCount: sanitized.discoveredCount,
        lastSystemName: sanitized.lastSystemName,
        lastCoordsLabel: sanitized.lastCoordsLabel,
        shipCode: sanitized.shipCode,
        cargoCode: sanitized.cargoCode,
        upgradesCode: sanitized.upgradesCode,
        kills: sanitized.kills,
        wrecksLooted: sanitized.wrecksLooted,
        updatedAt: serverTimestamp(),
      });
    }
    sessionStats.writes += 1;
    sessionStats.lastSavedAtMs = Date.now();
    lastSavedSnapshotKey = snapKey;
    return { saved: true };
  } catch (error) {
    if (isQuotaExceededError(error)) {
      sessionStats.quotaHit = true;
      return { saved: false, quotaHit: true };
    }
    handleFirestoreError(error, existsAlready ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

/**
 * Records a star system as a permanent immutable first-discovery if not already recorded.
 * Guards with an in-memory Set so revisiting systems costs ZERO Firestore reads/writes.
 */
export async function recordSystemDiscovery(entry: {
  discoveryId: string;
  systemName: string;
  starType: string;
  coordsLabel: string;
  planetCount: number;
  callsign: string;
}): Promise<{ created: boolean; quotaHit?: boolean }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return { created: false };

  const safeId = entry.discoveryId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (safeId.length < 3 || knownDiscoveryIds.has(safeId)) {
    return { created: false };
  }

  const ref = doc(db, 'discoveries', safeId);
  const path = `discoveries/${safeId}`;

  try {
    sessionStats.reads += 1;
    const existing = await getDoc(ref);
    if (existing.exists()) {
      knownDiscoveryIds.add(safeId);
      return { created: false };
    }

    await setDoc(ref, {
      discoveryId: safeId,
      systemName: clampStr(entry.systemName, 40, 'Système'),
      starType: clampStr(entry.starType, 24, 'Étoile G'),
      coordsLabel: clampStr(entry.coordsLabel, 48, 'G 0·0·0'),
      planetCount: Math.max(0, Math.min(32, Math.trunc(entry.planetCount))),
      discovererUid: user.uid,
      discovererCallsign: sanitizeCallsign(entry.callsign),
      createdAt: serverTimestamp(),
    });
    sessionStats.writes += 1;
    knownDiscoveryIds.add(safeId);
    discoveriesCache = null; // invalidate cache so logbook refreshes cleanly next time
    return { created: true };
  } catch (error) {
    if (isQuotaExceededError(error)) {
      sessionStats.quotaHit = true;
      return { created: false, quotaHit: true };
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * One-time bounded fetch of the 25 latest shared discoveries (cached 5 min).
 * Never polls and never attaches a persistent onSnapshot listener.
 */
export async function loadRecentDiscoveries(force = false): Promise<SystemDiscoveryEntry[]> {
  if (!auth.currentUser) return [];
  const now = Date.now();
  if (!force && discoveriesCache && now - discoveriesCache.atMs < DISCOVERIES_CACHE_TTL_MS) {
    return discoveriesCache.items;
  }

  const path = 'discoveries';
  try {
    const q = query(
      collection(db, path),
      where('createdAt', '>', new Date(0)),
      orderBy('createdAt', 'desc'),
      limit(DISCOVERIES_LIMIT),
    );
    const snap = await getDocs(q);
    sessionStats.reads += Math.max(1, snap.size);
    const items: SystemDiscoveryEntry[] = snap.docs.map((d) => {
      const data = d.data();
      knownDiscoveryIds.add(d.id);
      const ts = data.createdAt?.toMillis ? Number(data.createdAt.toMillis()) : 0;
      return {
        discoveryId: String(data.discoveryId ?? d.id),
        systemName: String(data.systemName ?? 'Système'),
        starType: String(data.starType ?? 'Étoile'),
        coordsLabel: String(data.coordsLabel ?? ''),
        planetCount: Number(data.planetCount ?? 0),
        discovererUid: String(data.discovererUid ?? ''),
        discovererCallsign: String(data.discovererCallsign ?? 'PILOTE'),
        createdAtMs: ts,
      };
    });
    discoveriesCache = { atMs: now, items };
    return items;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      sessionStats.quotaHit = true;
      return discoveriesCache?.items ?? [];
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
