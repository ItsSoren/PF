import {
  TURBOWARP_MAX_SHIP_CODE_LENGTH,
  UNIFIED_SHIP_CODE_REGEX,
} from '../engine/shipBlueprint';
import type { MapSnapshot } from '../engine/types';

/**
 * TurboWarp Cloud real-time multiplayer relay (wss://clouddata.turbowarp.org).
 * Carries ALL live positions, headings, speed modes, callsigns, and presence
 * across 10 cloud slots (☁ p0..☁ p9) using pure numeric digit encoding —
 * consuming ZERO Firebase Firestore reads or writes.
 */

export const PILOT_COLORS = [
  '#38BDF8', // sky
  '#34D399', // emerald
  '#FBBF24', // amber
  '#F472B6', // pink
  '#A78BFA', // violet
  '#FB923C', // orange
  '#2DD4BF', // teal
  '#E879F9', // fuchsia
  '#60A5FA', // blue
  '#A3E635', // lime
] as const;

export const MAX_SLOTS = 10;
export const POSITION_ONLY_PACKET_LENGTH = 120;
export const MAX_MANEUVER_STEP_SPEED_MPS = 2_500;
export const MAX_CRUISE_STEP_SPEED_MPS = 250_000;
const SLOT_STALE_SEC = 18; // initial snapshot staleness threshold (live updates bypass clock skew via heartbeat)
const LOCAL_STALE_MS = 7_500; // expire inactive peers after 7.5s of silence
const COORD_BIAS = 5000; // supports [-5000 .. +4999] galaxy/sector/system integer coords in 4 digits each
const POS_BIAS_KM = 500_000_000; // legacy ±500M km at 1 km resolution
const POS_BIAS_10M = 50_000_000_000; // v2/v3 ±500M km at 10 m resolution (11 digits per axis)
const TS_MOD = 1_000_000; // v2 6-digit circular timestamp
const TS_MOD_V3 = 100_000; // v3 / v6 5-digit circular timestamp (~27.7 hours wrap)
const SEND_INTERVAL_MS = 160; // ~6.25 Hz when moving for fluid wing-to-wing flight
const HEARTBEAT_MS = 2_000; // keeps slot alive while hovering so inactive players drop in ~7.5s
const BASE_PROJECT_ID = 935722940000; // numeric ID namespace for PULSAR FRONTIERS
const TURBOWARP_WSS = 'wss://clouddata.turbowarp.org';
const CLIENT_ID_STORAGE_KEY = 'pulsar_mp_client_id_v1';

// Compact 2-digit / base-40 character alphabet (0 = pad, 1..39 = chars)
const ALPHABET = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
const MAX_CALLSIGN_LEN = 12;

export type RelayStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting';

export interface SectorPositionSyncPayload {
  callsign: string;
  colorIndex: number;
  modeCode: number;
  snap: MapSnapshot;
}

export interface RemotePilot {
  slot: number;
  clientId: number;
  callsign: string;
  systemHash: number;
  sameSystem: boolean;
  xMeters: number;
  yMeters: number;
  zMeters: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
  modeCode: number; // 0 maneuver, 1 cruise, 2 brake, 3 hyperspace
  colorIndex: number;
  colorHex: string;
  lastSeenSec: number;
  lastLocalSeenMs: number;
  hasCoords: boolean;
  galaxy: { x: number; y: number; z: number };
  sector: { x: number; y: number; z: number };
  system: { x: number; y: number; z: number };
  shipCode: string;
  pvpEnabled: boolean;
  fireSeq: number;
  hitSlot: number;
  hitDmg: number;
}

export interface LocalPilotBroadcast {
  callsign: string;
  colorIndex: number;
  modeCode: number;
  shipCode?: string;
  pvpEnabled?: boolean;
  fireSeq?: number;
  hitSlot?: number;
  hitDmg?: number;
  snap: MapSnapshot;
}

let fallbackIdCounter = 0;

function getOrCreatePersistentClientId(): number {
  try {
    const raw = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isInteger(parsed) && parsed >= 100_000 && parsed <= 999_999) {
        return parsed;
      }
    }
    let nextId = 0;
    if (typeof window.crypto?.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      nextId = 100_000 + (arr[0] % 900_000);
    } else {
      fallbackIdCounter = (fallbackIdCounter + 1) % 997;
      nextId = 100_000 + ((Date.now() * 131 + fallbackIdCounter) % 900_000);
    }
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, String(nextId));
    return nextId;
  } catch {
    fallbackIdCounter = (fallbackIdCounter + 1) % 997;
    return 100_000 + ((Date.now() * 131 + fallbackIdCounter) % 900_000);
  }
}

export function sanitizeCallsign(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9 _-]/g, '').trim();
  if (cleaned.length < 2) return 'PILOTE';
  return cleaned.slice(0, MAX_CALLSIGN_LEN);
}

/** Deterministic 8-digit positive hash identifying a star system globally. */
export function hashSystemCoords(
  gx: number,
  gy: number,
  gz: number,
  sx: number,
  sy: number,
  sz: number,
  tx: number,
  ty: number,
  tz: number,
): number {
  let h = 2166136261 >>> 0;
  const nums = [gx, gy, gz, sx, sy, sz, tx, ty, tz];
  for (let i = 0; i < nums.length; i++) {
    h ^= (nums[i] | 0) + 0x9e3779b9 + ((h << 6) >>> 0) + (h >>> 2);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 90_000_000) + 10_000_000;
}

function padNum(val: number, len: number): string {
  const clamped = Math.max(0, Math.min(Math.pow(10, len) - 1, Math.round(val)));
  return String(clamped).padStart(len, '0');
}

function encodeCallsignCompact(name: string): string {
  const safe = sanitizeCallsign(name);
  let acc = 0n;
  for (let i = 0; i < MAX_CALLSIGN_LEN; i++) {
    const ch = safe[i];
    let code = 0n;
    if (ch) {
      const idx = ALPHABET.indexOf(ch);
      code = BigInt(idx >= 0 ? idx + 1 : 1);
    }
    acc = acc * 40n + code;
  }
  return acc.toString(10).padStart(20, '0');
}

function decodeCallsignCompact(digits: string): string {
  let acc = 0n;
  try {
    acc = BigInt(digits);
  } catch {
    return 'PILOTE';
  }
  const chars: string[] = new Array(MAX_CALLSIGN_LEN);
  for (let i = MAX_CALLSIGN_LEN - 1; i >= 0; i--) {
    const code = Number(acc % 40n);
    acc /= 40n;
    chars[i] = code > 0 ? (ALPHABET[code - 1] ?? '') : '';
  }
  return chars.join('').trim() || 'PILOTE';
}

function decodeCallsign(digits: string): string {
  let out = '';
  for (let i = 0; i + 1 < digits.length && i < MAX_CALLSIGN_LEN * 2; i += 2) {
    const code = Number(digits.slice(i, i + 2));
    if (!Number.isFinite(code) || code <= 0) break;
    out += ALPHABET[code - 1] ?? '';
  }
  return out.trim() || 'PILOTE';
}

/**
 * Position-only sector sync packet ('6' sentinel, 120 digits exact):
 * '6'(1) + tsMod(5) + clientId(6) + sysHash(8) + xyz10m(33) + fwd(9) + flags(2) + callsign(20) + gst(36) = 120.
 * Zero ship blueprint, zero PvP flag, zero fire/hit combat fields.
 */
export function encodePositionOnlyPacket(
  p: SectorPositionSyncPayload,
  nowSec: number,
  sysHash: number,
  clientId: number,
): string {
  const tsMod = ((nowSec % TS_MOD_V3) + TS_MOD_V3) % TS_MOD_V3;
  const safeClientId = Math.max(100_000, Math.min(999_999, Math.floor(clientId)));
  const x10m = p.snap.shipLocalFromStar.x / 10 + POS_BIAS_10M;
  const y10m = p.snap.shipLocalFromStar.y / 10 + POS_BIAS_10M;
  const z10m = p.snap.shipLocalFromStar.z / 10 + POS_BIAS_10M;
  const fx = (p.snap.shipForward.x + 1) * 499;
  const fy = (p.snap.shipForward.y + 1) * 499;
  const fz = (p.snap.shipForward.z + 1) * 499;
  const mode = Math.max(0, Math.min(3, p.modeCode | 0));
  const color = Math.max(0, Math.min(9, p.colorIndex | 0));
  const flags = mode * 10 + color;
  const g = p.snap.galaxyCoords;
  const s = p.snap.sectorCoords;
  const t = p.snap.systemCoords;

  return (
    '6' +
    padNum(tsMod, 5) +
    padNum(safeClientId, 6) +
    padNum(sysHash, 8) +
    padNum(x10m, 11) +
    padNum(y10m, 11) +
    padNum(z10m, 11) +
    padNum(fx, 3) +
    padNum(fy, 3) +
    padNum(fz, 3) +
    padNum(flags, 2) +
    encodeCallsignCompact(p.callsign) +
    padNum(g.x + COORD_BIAS, 4) +
    padNum(g.y + COORD_BIAS, 4) +
    padNum(g.z + COORD_BIAS, 4) +
    padNum(s.x + COORD_BIAS, 4) +
    padNum(s.y + COORD_BIAS, 4) +
    padNum(s.z + COORD_BIAS, 4) +
    padNum(t.x + COORD_BIAS, 4) +
    padNum(t.y + COORD_BIAS, 4) +
    padNum(t.z + COORD_BIAS, 4)
  );
}

/** Decodes a strict 120-digit position-only sector packet ('6' sentinel). */
export function decodePositionOnlyPacket(
  slot: number,
  value: string,
  mySysHash: number,
  checkWallClock = true,
  isLiveChange = false,
): RemotePilot | null {
  if (typeof value !== 'string' || value.length !== POSITION_ONLY_PACKET_LENGTH || value[0] !== '6') {
    return null;
  }
  if (!/^\d{120}$/.test(value)) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = performance.now();
  const tsMod = Number(value.slice(1, 6));
  const nowMod = ((nowSec % TS_MOD_V3) + TS_MOD_V3) % TS_MOD_V3;
  const rawDiff = ((nowMod - tsMod) % TS_MOD_V3 + TS_MOD_V3) % TS_MOD_V3;
  const circDiff = Math.min(rawDiff, TS_MOD_V3 - rawDiff);
  if (!Number.isFinite(tsMod) || (checkWallClock && circDiff > SLOT_STALE_SEC)) {
    return null;
  }

  const clientId = Number(value.slice(6, 12)) || 0;
  const systemHash = Number(value.slice(12, 20));
  const xMeters = (Number(value.slice(20, 31)) - POS_BIAS_10M) * 10;
  const yMeters = (Number(value.slice(31, 42)) - POS_BIAS_10M) * 10;
  const zMeters = (Number(value.slice(42, 53)) - POS_BIAS_10M) * 10;
  const fwdX = Number(value.slice(53, 56)) / 499 - 1;
  const fwdY = Number(value.slice(56, 59)) / 499 - 1;
  const fwdZ = Number(value.slice(59, 62)) / 499 - 1;
  const flags = Number(value.slice(62, 64)) || 0;
  const modeCode = Math.max(0, Math.min(3, Math.floor((flags % 40) / 10)));
  const colorIndex = Math.max(0, Math.min(9, flags % 10));
  const callsign = decodeCallsignCompact(value.slice(64, 84));

  const base = 84;
  const readC = (off: number) => Number(value.slice(base + off, base + off + 4)) - COORD_BIAS;
  const galaxy = { x: readC(0), y: readC(4), z: readC(8) };
  const sector = { x: readC(12), y: readC(16), z: readC(20) };
  const system = { x: readC(24), y: readC(28), z: readC(32) };
  const initialAgeOffset = !isLiveChange && circDiff > 6 ? LOCAL_STALE_MS - 3_200 : 0;

  return {
    slot,
    clientId,
    callsign,
    systemHash,
    sameSystem: systemHash === mySysHash,
    xMeters,
    yMeters,
    zMeters,
    fwdX,
    fwdY,
    fwdZ,
    modeCode,
    colorIndex,
    colorHex: PILOT_COLORS[colorIndex] ?? '#38BDF8',
    lastSeenSec: nowSec - circDiff,
    lastLocalSeenMs: nowMs - initialAgeOffset,
    hasCoords: true,
    galaxy,
    sector,
    system,
    shipCode: '0',
    pvpEnabled: false,
    fireSeq: 0,
    hitSlot: 0,
    hitDmg: 0,
  };
}

/** Keeps only pilots currently located in the same star sector/system. */
export function filterSameSectorPilots(pilots: RemotePilot[]): RemotePilot[] {
  return pilots.filter((p) => p.sameSystem);
}

/** Lightweight client-side sanity guard rejecting impossible teleports inside a sector. */
export function isPlausiblePositionStep(
  prev: RemotePilot | undefined,
  next: RemotePilot,
  dtSec: number,
): boolean {
  if (!prev) return true;
  if (prev.systemHash !== next.systemHash) return true;
  if (prev.modeCode === 3 || next.modeCode === 3) return true;
  if (!Number.isFinite(dtSec) || dtSec <= 0) return true;

  const dist = Math.hypot(
    next.xMeters - prev.xMeters,
    next.yMeters - prev.yMeters,
    next.zMeters - prev.zMeters,
  );
  const maxSpeed =
    prev.modeCode === 1 || next.modeCode === 1
      ? MAX_CRUISE_STEP_SPEED_MPS
      : MAX_MANEUVER_STEP_SPEED_MPS;
  const maxAllowed = Math.max(500, maxSpeed * Math.min(dtSec, 10) + 250);
  return dist <= maxAllowed;
}

export function encodePacket(p: LocalPilotBroadcast, nowSec: number, sysHash: number, clientId: number): string {
  // v3 persistent-identity 10m-precision packet (256 digits EXACT with ship v5):
  // '7'(1) + tsMod(5) + clientId(6) + sysHash(8) + xyz10m(33) + fwd(9) + flags(2) + callsign(20) + gst(36) = 120
  // + shipCode(130 for v5, or 1 for '0') + combatSuffix(6) = 256 digits EXACT (TurboWarp max = 256).
  const tsMod = ((nowSec % TS_MOD_V3) + TS_MOD_V3) % TS_MOD_V3;
  const safeClientId = Math.max(100_000, Math.min(999_999, Math.floor(clientId)));
  const x10m = p.snap.shipLocalFromStar.x / 10 + POS_BIAS_10M;
  const y10m = p.snap.shipLocalFromStar.y / 10 + POS_BIAS_10M;
  const z10m = p.snap.shipLocalFromStar.z / 10 + POS_BIAS_10M;
  const fx = (p.snap.shipForward.x + 1) * 499;
  const fy = (p.snap.shipForward.y + 1) * 499;
  const fz = (p.snap.shipForward.z + 1) * 499;
  const mode = Math.max(0, Math.min(3, p.modeCode | 0));
  const color = Math.max(0, Math.min(9, p.colorIndex | 0));
  const pvp = p.pvpEnabled ? 1 : 0;
  const flags = pvp * 40 + mode * 10 + color;
  const g = p.snap.galaxyCoords;
  const s = p.snap.sectorCoords;
  const t = p.snap.systemCoords;

  const safeShipCode =
    typeof p.shipCode === 'string' &&
    UNIFIED_SHIP_CODE_REGEX.test(p.shipCode) &&
    p.shipCode.length <= TURBOWARP_MAX_SHIP_CODE_LENGTH
      ? p.shipCode
      : '0';

  const fireSeqDigits = padNum(((p.fireSeq ?? 0) | 0) % 100, 2);
  const hitSlotDigit = String(Math.max(0, Math.min(9, (p.hitSlot ?? 0) | 0)));
  const hitDmgDigits = padNum(Math.max(0, Math.min(99, Math.round(p.hitDmg ?? 0))), 2);
  const combatSuffix = '9' + fireSeqDigits + hitSlotDigit + hitDmgDigits;

  return (
    '7' +
    padNum(tsMod, 5) +
    padNum(safeClientId, 6) +
    padNum(sysHash, 8) +
    padNum(x10m, 11) +
    padNum(y10m, 11) +
    padNum(z10m, 11) +
    padNum(fx, 3) +
    padNum(fy, 3) +
    padNum(fz, 3) +
    padNum(flags, 2) +
    encodeCallsignCompact(p.callsign) +
    padNum(g.x + COORD_BIAS, 4) +
    padNum(g.y + COORD_BIAS, 4) +
    padNum(g.z + COORD_BIAS, 4) +
    padNum(s.x + COORD_BIAS, 4) +
    padNum(s.y + COORD_BIAS, 4) +
    padNum(s.z + COORD_BIAS, 4) +
    padNum(t.x + COORD_BIAS, 4) +
    padNum(t.y + COORD_BIAS, 4) +
    padNum(t.z + COORD_BIAS, 4) +
    safeShipCode +
    combatSuffix
  );
}

function decodeShipAndCombat(
  value: string,
  shipStart: number,
  v3PvpFlag?: boolean,
): {
  shipCode: string;
  pvpEnabled: boolean;
  fireSeq: number;
  hitSlot: number;
  hitDmg: number;
} {
  let shipCode = '0';
  let tailStart = shipStart + 1; // right after '0'
  if (value.length >= shipStart + 130) {
    const v5 = value.slice(shipStart, shipStart + 130);
    if (UNIFIED_SHIP_CODE_REGEX.test(v5)) {
      shipCode = v5;
      tailStart = shipStart + 130;
    }
  }
  if (shipCode === '0' && value.length >= shipStart + 112) {
    const v3 = value.slice(shipStart, shipStart + 112);
    if (UNIFIED_SHIP_CODE_REGEX.test(v3)) {
      shipCode = v3;
      tailStart = shipStart + 112;
    }
  }
  if (shipCode === '0' && value.length >= shipStart + 108) {
    const v1 = value.slice(shipStart, shipStart + 108);
    if (UNIFIED_SHIP_CODE_REGEX.test(v1)) {
      shipCode = v1;
      tailStart = shipStart + 108;
    }
  }

  let pvpEnabled = v3PvpFlag ?? false;
  let fireSeq = 0;
  let hitSlot = 0;
  let hitDmg = 0;
  if (v3PvpFlag !== undefined) {
    if (value.length >= tailStart + 6 && value[tailStart] === '9') {
      fireSeq = Number(value.slice(tailStart + 1, tailStart + 3)) || 0;
      hitSlot = Number(value.slice(tailStart + 3, tailStart + 4)) || 0;
      hitDmg = Number(value.slice(tailStart + 4, tailStart + 6)) || 0;
    }
  } else if (value.length >= tailStart + 7 && value[tailStart] === '9') {
    pvpEnabled = value[tailStart + 1] === '1';
    fireSeq = Number(value.slice(tailStart + 2, tailStart + 4)) || 0;
    hitSlot = Number(value.slice(tailStart + 4, tailStart + 5)) || 0;
    hitDmg = Number(value.slice(tailStart + 5, tailStart + 7)) || 0;
  }

  return { shipCode, pvpEnabled, fireSeq, hitSlot, hitDmg };
}

export function decodePacket(
  slot: number,
  value: string,
  mySysHash: number,
  checkWallClock = true,
  isLiveChange = false,
): RemotePilot | null {
  if (typeof value !== 'string' || !/^\d{56,256}$/.test(value)) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = performance.now();

  // v6 position-only sector packet ('6' sentinel, 120 digits exact)
  if (value[0] === '6' && value.length === POSITION_ONLY_PACKET_LENGTH) {
    return decodePositionOnlyPacket(slot, value, mySysHash, checkWallClock, isLiveChange);
  }

  // v3 persistent-identity 10m-precision packet ('7' sentinel, >= 120 header digits)
  if (value[0] === '7' && value.length >= 120) {
    const tsMod = Number(value.slice(1, 6));
    const nowMod = ((nowSec % TS_MOD_V3) + TS_MOD_V3) % TS_MOD_V3;
    const rawDiff = ((nowMod - tsMod) % TS_MOD_V3 + TS_MOD_V3) % TS_MOD_V3;
    const circDiff = Math.min(rawDiff, TS_MOD_V3 - rawDiff);
    if (!Number.isFinite(tsMod) || (checkWallClock && circDiff > SLOT_STALE_SEC)) {
      return null;
    }

    const clientId = Number(value.slice(6, 12)) || 0;
    const systemHash = Number(value.slice(12, 20));
    const xMeters = (Number(value.slice(20, 31)) - POS_BIAS_10M) * 10;
    const yMeters = (Number(value.slice(31, 42)) - POS_BIAS_10M) * 10;
    const zMeters = (Number(value.slice(42, 53)) - POS_BIAS_10M) * 10;
    const fwdX = Number(value.slice(53, 56)) / 499 - 1;
    const fwdY = Number(value.slice(56, 59)) / 499 - 1;
    const fwdZ = Number(value.slice(59, 62)) / 499 - 1;
    const flags = Number(value.slice(62, 64)) || 0;
    const pvpFlag = flags >= 40;
    const remFlags = flags % 40;
    const modeCode = Math.max(0, Math.min(3, Math.floor(remFlags / 10)));
    const colorIndex = Math.max(0, Math.min(9, remFlags % 10));
    const callsign = decodeCallsignCompact(value.slice(64, 84));

    const base = 84;
    const readC = (off: number) => Number(value.slice(base + off, base + off + 4)) - COORD_BIAS;
    const galaxy = { x: readC(0), y: readC(4), z: readC(8) };
    const sector = { x: readC(12), y: readC(16), z: readC(20) };
    const system = { x: readC(24), y: readC(28), z: readC(32) };

    const { shipCode, pvpEnabled, fireSeq, hitSlot, hitDmg } = decodeShipAndCombat(value, 120, pvpFlag);
    // Initial snapshot entries slightly older than 6s must prove liveness via a 2s heartbeat within ~3s
    const initialAgeOffset = !isLiveChange && circDiff > 6 ? LOCAL_STALE_MS - 3_200 : 0;

    return {
      slot,
      clientId,
      callsign,
      systemHash,
      sameSystem: systemHash === mySysHash,
      xMeters,
      yMeters,
      zMeters,
      fwdX,
      fwdY,
      fwdZ,
      modeCode,
      colorIndex,
      colorHex: PILOT_COLORS[colorIndex] ?? '#38BDF8',
      lastSeenSec: nowSec - circDiff,
      lastLocalSeenMs: nowMs - initialAgeOffset,
      hasCoords: true,
      galaxy,
      sector,
      system,
      shipCode,
      pvpEnabled,
      fireSeq,
      hitSlot,
      hitDmg,
    };
  }

  // v2 10m-precision packet ('8' sentinel, >= 119 header digits)
  if (value[0] === '8' && value.length >= 119) {
    const tsMod = Number(value.slice(1, 7));
    const nowMod = ((nowSec % TS_MOD) + TS_MOD) % TS_MOD;
    const rawDiff = ((nowMod - tsMod) % TS_MOD + TS_MOD) % TS_MOD;
    const circDiff = Math.min(rawDiff, TS_MOD - rawDiff);
    if (!Number.isFinite(tsMod) || (checkWallClock && circDiff > SLOT_STALE_SEC)) {
      return null;
    }

    const systemHash = Number(value.slice(7, 15));
    const xMeters = (Number(value.slice(15, 26)) - POS_BIAS_10M) * 10;
    const yMeters = (Number(value.slice(26, 37)) - POS_BIAS_10M) * 10;
    const zMeters = (Number(value.slice(37, 48)) - POS_BIAS_10M) * 10;
    const fwdX = Number(value.slice(48, 51)) / 499 - 1;
    const fwdY = Number(value.slice(51, 54)) / 499 - 1;
    const fwdZ = Number(value.slice(54, 57)) / 499 - 1;
    const modeCode = Number(value.slice(57, 58));
    const colorIndex = Math.max(0, Math.min(9, Number(value.slice(58, 59))));
    const callsign = decodeCallsign(value.slice(59, 83));

    const base = 83;
    const readC = (off: number) => Number(value.slice(base + off, base + off + 4)) - COORD_BIAS;
    const galaxy = { x: readC(0), y: readC(4), z: readC(8) };
    const sector = { x: readC(12), y: readC(16), z: readC(20) };
    const system = { x: readC(24), y: readC(28), z: readC(32) };

    const { shipCode, pvpEnabled, fireSeq, hitSlot, hitDmg } = decodeShipAndCombat(value, 119);
    const initialAgeOffset = !isLiveChange && circDiff > 6 ? LOCAL_STALE_MS - 3_200 : 0;

    return {
      slot,
      clientId: 0,
      callsign,
      systemHash,
      sameSystem: systemHash === mySysHash,
      xMeters,
      yMeters,
      zMeters,
      fwdX,
      fwdY,
      fwdZ,
      modeCode,
      colorIndex,
      colorHex: PILOT_COLORS[colorIndex] ?? '#38BDF8',
      lastSeenSec: nowSec - circDiff,
      lastLocalSeenMs: nowMs - initialAgeOffset,
      hasCoords: true,
      galaxy,
      sector,
      system,
      shipCode,
      pvpEnabled,
      fireSeq,
      hitSlot,
      hitDmg,
    };
  }

  // Legacy v1 packet (10-digit epoch timestamp, 1 km resolution)
  const lastSeenSec = Number(value.slice(0, 10));
  if (!Number.isFinite(lastSeenSec) || (checkWallClock && Math.abs(nowSec - lastSeenSec) > SLOT_STALE_SEC)) {
    return null;
  }

  const systemHash = Number(value.slice(10, 18));
  const xMeters = (Number(value.slice(18, 27)) - POS_BIAS_KM) * 1000;
  const yMeters = (Number(value.slice(27, 36)) - POS_BIAS_KM) * 1000;
  const zMeters = (Number(value.slice(36, 45)) - POS_BIAS_KM) * 1000;
  const fwdX = Number(value.slice(45, 48)) / 499 - 1;
  const fwdY = Number(value.slice(48, 51)) / 499 - 1;
  const fwdZ = Number(value.slice(51, 54)) / 499 - 1;
  const modeCode = Number(value.slice(54, 55));
  const colorIndex = Math.max(0, Math.min(9, Number(value.slice(55, 56))));
  const callsign = decodeCallsign(value.slice(56, 80));

  let hasCoords = false;
  let galaxy = { x: 0, y: 0, z: 0 };
  let sector = { x: 0, y: 0, z: 0 };
  let system = { x: 0, y: 0, z: 0 };
  if (value.length >= 116) {
    const base = 80;
    const readC = (off: number) => Number(value.slice(base + off, base + off + 4)) - COORD_BIAS;
    galaxy = { x: readC(0), y: readC(4), z: readC(8) };
    sector = { x: readC(12), y: readC(16), z: readC(20) };
    system = { x: readC(24), y: readC(28), z: readC(32) };
    hasCoords = true;
  }

  const { shipCode, pvpEnabled, fireSeq, hitSlot, hitDmg } = decodeShipAndCombat(value, 116);

  return {
    slot,
    clientId: 0,
    callsign,
    systemHash,
    sameSystem: systemHash === mySysHash,
    xMeters,
    yMeters,
    zMeters,
    fwdX,
    fwdY,
    fwdZ,
    modeCode,
    colorIndex,
    colorHex: PILOT_COLORS[colorIndex] ?? '#38BDF8',
    lastSeenSec,
    lastLocalSeenMs: nowMs,
    hasCoords,
    galaxy,
    sector,
    system,
    shipCode,
    pvpEnabled,
    fireSeq,
    hitSlot,
    hitDmg,
  };
}

function slotName(i: number): string {
  return `☁ p${i}`;
}

export class TurboWarpCloudClient {
  private ws: WebSocket | null = null;
  private status: RelayStatus = 'offline';
  private room = 1;
  private enabled = false;
  private mySlot = -1;
  private myClientId: number;
  private myCallsign = 'PILOTE';
  private mySysHash = 0;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private lastSendMs = 0;
  private lastPacket = '';
  private latestRawSlots = new Map<number, string>();
  private latestSlotChangedMs = new Map<number, number>();
  private remotePilots = new Map<number, RemotePilot>();
  private seedOffset: number;
  private positionOnly: boolean;
  private onStateChange: (status: RelayStatus, slot: number, pilots: RemotePilot[]) => void;
  private unloadHandler = (): void => {
    this.releaseSlotImmediate();
  };
  private unloadBound = false;

  constructor(
    onStateChange: (status: RelayStatus, slot: number, pilots: RemotePilot[]) => void,
    initialSeed = 0,
    positionOnly = false,
  ) {
    this.onStateChange = onStateChange;
    this.positionOnly = positionOnly;
    this.myClientId = getOrCreatePersistentClientId();
    // Persistent deterministic slot probe offset keyed to persistent clientId
    this.seedOffset = Math.abs(this.myClientId + Math.floor(initialSeed)) % MAX_SLOTS;
  }

  public isPositionOnly(): boolean {
    return this.positionOnly;
  }

  public setPositionOnly(enabled: boolean): void {
    if (this.positionOnly === enabled) return;
    this.positionOnly = enabled;
    this.lastPacket = '';
  }

  public getStatus(): RelayStatus {
    return this.status;
  }

  public getMySlot(): number {
    return this.mySlot;
  }

  public getSectorPilots(): RemotePilot[] {
    return filterSameSectorPilots(this.getRemotePilots());
  }

  public getRemotePilots(): RemotePilot[] {
    const byClient = new Map<number, RemotePilot>();
    const legacy: RemotePilot[] = [];
    for (const peer of this.remotePilots.values()) {
      if (peer.clientId > 0) {
        if (peer.clientId === this.myClientId) continue;
        const prev = byClient.get(peer.clientId);
        if (!prev || peer.lastLocalSeenMs >= prev.lastLocalSeenMs) {
          byClient.set(peer.clientId, peer);
        }
      } else {
        legacy.push(peer);
      }
    }
    return [...byClient.values(), ...legacy];
  }

  private bindUnloadHooks(): void {
    if (this.unloadBound || typeof window === 'undefined') return;
    window.addEventListener('pagehide', this.unloadHandler);
    window.addEventListener('beforeunload', this.unloadHandler);
    this.unloadBound = true;
  }

  private unbindUnloadHooks(): void {
    if (!this.unloadBound || typeof window === 'undefined') return;
    window.removeEventListener('pagehide', this.unloadHandler);
    window.removeEventListener('beforeunload', this.unloadHandler);
    this.unloadBound = false;
  }

  private releaseSlotImmediate(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.mySlot >= 0) {
      try {
        this.ws.send(JSON.stringify({ method: 'set', name: slotName(this.mySlot), value: '0' }));
      } catch {
        // Ignore close errors
      }
    }
  }

  public connect(room: number, callsign: string): void {
    const safeRoom = Math.max(0, Math.min(999, Math.floor(room)));
    this.myCallsign = sanitizeCallsign(callsign);
    if (this.enabled && this.room === safeRoom && (this.status === 'connected' || this.status === 'connecting')) {
      return;
    }
    this.disconnect(false);
    this.room = safeRoom;
    this.enabled = true;
    this.bindUnloadHooks();
    this.openSocket();
  }

  public updateIdentity(callsign: string): void {
    this.myCallsign = sanitizeCallsign(callsign);
    this.lastPacket = '';
  }

  public disconnect(resetEnabled = true): void {
    if (resetEnabled) {
      this.enabled = false;
      this.unbindUnloadHooks();
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.releaseSlotImmediate();
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.mySlot = -1;
    this.lastPacket = '';
    this.latestRawSlots.clear();
    this.latestSlotChangedMs.clear();
    this.remotePilots.clear();
    if (resetEnabled) {
      this.setStatus('offline');
    }
  }

  private setStatus(next: RelayStatus): void {
    this.status = next;
    this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
  }

  private openSocket(): void {
    if (!this.enabled) return;
    this.setStatus(this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting');

    try {
      const ws = new WebSocket(TURBOWARP_WSS);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.reconnectAttempt = 0;
        const projectId = String(BASE_PROJECT_ID + this.room);
        const safeUser = this.myCallsign.replace(/\s+/g, '_') || 'PILOTE';
        ws.send(JSON.stringify({ method: 'handshake', project_id: projectId, user: safeUser }));
        this.setStatus('connected');
        // Claim/reclaim slot shortly after relay finishes sending initial snapshot
        window.setTimeout(() => {
          if (this.ws === ws && this.mySlot < 0) {
            this.claimFreeSlot();
          }
        }, 650);
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws || typeof event.data !== 'string') return;
        const lines = event.data.split('\n');
        let changed = false;
        const nowMs = performance.now();
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim();
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as { method?: string; name?: string; value?: string };
            if (msg.method === 'set' && typeof msg.name === 'string' && typeof msg.value === 'string') {
              const match = /^☁ p([0-9])$/.exec(msg.name);
              if (!match) continue;
              const slot = Number(match[1]);
              if (slot === this.mySlot) continue;
              const prevRaw = this.latestRawSlots.get(slot);
              const isLiveChange = prevRaw !== undefined && prevRaw !== msg.value;
              if (prevRaw !== msg.value) {
                this.latestSlotChangedMs.set(slot, nowMs);
              }
              this.latestRawSlots.set(slot, msg.value);

              // Live updates arriving after connect bypass strict wall-clock checks so drifted clocks stay visible
              const parsed = decodePacket(slot, msg.value, this.mySysHash, !isLiveChange, isLiveChange);
              if (parsed) {
                // Never show our own previous ghost session; wipe extra slots carrying our persistent clientId
                if (parsed.clientId > 0 && parsed.clientId === this.myClientId) {
                  this.remotePilots.delete(slot);
                  if (this.mySlot >= 0 && this.ws && this.ws.readyState === WebSocket.OPEN) {
                    try {
                      this.ws.send(JSON.stringify({ method: 'set', name: slotName(slot), value: '0' }));
                      this.latestRawSlots.set(slot, '0');
                    } catch {
                      // Ignore relay write errors
                    }
                  }
                  changed = true;
                  continue;
                }
                if (this.positionOnly) {
                  // Strip all non-position fields even if a remote client sends a legacy v3/v2/v1 packet
                  parsed.shipCode = '0';
                  parsed.pvpEnabled = false;
                  parsed.fireSeq = 0;
                  parsed.hitSlot = 0;
                  parsed.hitDmg = 0;
                  const prevPeer = this.remotePilots.get(slot);
                  const dtSec = prevPeer ? (parsed.lastLocalSeenMs - prevPeer.lastLocalSeenMs) / 1000 : 0;
                  if (!isPlausiblePositionStep(prevPeer, parsed, dtSec)) {
                    continue;
                  }
                }
                this.remotePilots.set(slot, parsed);
              } else {
                this.remotePilots.delete(slot);
              }
              changed = true;
            }
          } catch {
            // Skip malformed lines
          }
        }
        if (changed) {
          this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.mySlot = -1;
        this.remotePilots.clear();
        this.latestRawSlots.clear();
        this.latestSlotChangedMs.clear();
        if (!this.enabled) {
          this.setStatus('offline');
          return;
        }
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        // onclose handles backoff reconnect
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (!this.enabled) return;
    this.setStatus('reconnecting');
    const delay = Math.min(15000, 1500 * Math.pow(2, Math.min(3, this.reconnectAttempt)));
    this.reconnectAttempt += 1;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private claimFreeSlot(): void {
    const nowMs = performance.now();

    // 1) Reclaim any existing slot belonging to our persistent clientId (replacing prior session seamlessly!)
    const ownSlots: number[] = [];
    for (let k = 0; k < MAX_SLOTS; k++) {
      const idx = (this.seedOffset + k) % MAX_SLOTS;
      const raw = this.latestRawSlots.get(idx);
      if (!raw || raw === '0') continue;
      const decodedAnyAge = decodePacket(idx, raw, this.mySysHash, false, false);
      if (decodedAnyAge && decodedAnyAge.clientId === this.myClientId) {
        ownSlots.push(idx);
      }
    }

    if (ownSlots.length > 0) {
      const primary = ownSlots[0];
      this.mySlot = primary;
      this.remotePilots.delete(primary);
      // Clear any leftover extra duplicate slots carrying our clientId
      for (let i = 1; i < ownSlots.length; i++) {
        const dup = ownSlots[i];
        this.remotePilots.delete(dup);
        this.latestRawSlots.set(dup, '0');
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          try {
            this.ws.send(JSON.stringify({ method: 'set', name: slotName(dup), value: '0' }));
          } catch {
            // Ignore write errors
          }
        }
      }
      this.lastPacket = '';
      this.lastSendMs = 0;
      this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
      return;
    }

    // 2) Otherwise claim the first free, stale, or expired slot
    for (let k = 0; k < MAX_SLOTS; k++) {
      const idx = (this.seedOffset + k) % MAX_SLOTS;
      const raw = this.latestRawSlots.get(idx);
      const lastChanged = this.latestSlotChangedMs.get(idx) ?? 0;
      const silentTooLong = lastChanged > 0 && nowMs - lastChanged > LOCAL_STALE_MS * 1.5;
      if (!raw || raw === '0' || !decodePacket(idx, raw, this.mySysHash, true, false) || silentTooLong) {
        this.mySlot = idx;
        this.remotePilots.delete(idx);
        this.lastPacket = '';
        this.lastSendMs = 0;
        this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
        return;
      }
    }

    // Room full (10/10 active pilots): stay read-only spectator until a slot expires
    this.mySlot = -1;
    this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
  }

  /** Called from a lightweight interval (~160-250ms); prunes stale peers and publishes delta/heartbeat. */
  public tickBroadcast(payload: LocalPilotBroadcast | null): void {
    const nowMs = performance.now();
    const nowSec = Math.floor(Date.now() / 1000);

    // Prune peers silent locally for > LOCAL_STALE_MS (immune to clock skew between phone/PC)
    let pruned = false;
    for (const [slot, peer] of this.remotePilots.entries()) {
      if (peer.clientId === this.myClientId || nowMs - peer.lastLocalSeenMs > LOCAL_STALE_MS) {
        this.remotePilots.delete(slot);
        pruned = true;
      }
    }

    if (payload) {
      const s = payload.snap;
      const nextHash = hashSystemCoords(
        s.galaxyCoords.x,
        s.galaxyCoords.y,
        s.galaxyCoords.z,
        s.sectorCoords.x,
        s.sectorCoords.y,
        s.sectorCoords.z,
        s.systemCoords.x,
        s.systemCoords.y,
        s.systemCoords.z,
      );
      if (nextHash !== this.mySysHash) {
        this.mySysHash = nextHash;
        for (const peer of this.remotePilots.values()) {
          peer.sameSystem = peer.systemHash === nextHash;
        }
        pruned = true;
      }
    }

    if (pruned) {
      this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
    }

    if (!payload || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.mySlot < 0) {
      if (nowMs - this.lastSendMs > 4000) {
        this.lastSendMs = nowMs;
        this.claimFreeSlot();
      }
      return;
    }

    if (nowMs - this.lastSendMs < SEND_INTERVAL_MS) return;

    const packet = this.positionOnly
      ? encodePositionOnlyPacket(payload, nowSec, this.mySysHash, this.myClientId)
      : encodePacket(payload, nowSec, this.mySysHash, this.myClientId);
    // Compare state excluding timestamp ('6'/'7' + 5-digit tsMod = 6 chars) so hovering pilots still emit heartbeats
    const stateKey = packet[0] === '6' || packet[0] === '7' ? packet.slice(6) : packet.slice(7);
    const prevKey = this.lastPacket
      ? this.lastPacket[0] === '6' || this.lastPacket[0] === '7'
        ? this.lastPacket.slice(6)
        : this.lastPacket.slice(7)
      : '';
    const moved = stateKey !== prevKey;
    const needHeartbeat = nowMs - this.lastSendMs >= HEARTBEAT_MS;

    if (!moved && !needHeartbeat) return;

    this.lastSendMs = nowMs;
    this.lastPacket = packet;
    try {
      this.ws.send(
        JSON.stringify({
          method: 'set',
          name: slotName(this.mySlot),
          value: packet,
        }),
      );
    } catch {
      // onclose will reconnect
    }
  }
}
