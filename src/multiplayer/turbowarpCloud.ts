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
const SLOT_STALE_SEC = 180; // wide wall-clock tolerance for drifted phone/PC clocks
const LOCAL_STALE_MS = 22_000; // expire peers based on local silence duration
const COORD_BIAS = 5000; // supports [-5000 .. +4999] galaxy/sector/system integer coords in 4 digits each
const POS_BIAS_KM = 500_000_000; // ±500M km around host star at 1 km resolution
const SEND_INTERVAL_MS = 240; // ~4.1 Hz when moving
const HEARTBEAT_MS = 4500; // keeps slot alive while hovering
const BASE_PROJECT_ID = 935722940000; // numeric ID namespace for ASTRAEA
const TURBOWARP_WSS = 'wss://clouddata.turbowarp.org';

// Compact 2-digit character alphabet (00 = pad, 01..39 = chars)
const ALPHABET = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
const MAX_CALLSIGN_LEN = 12;

export type RelayStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting';

export interface RemotePilot {
  slot: number;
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

function encodeCallsign(name: string): string {
  const safe = sanitizeCallsign(name);
  let out = '';
  for (let i = 0; i < MAX_CALLSIGN_LEN; i++) {
    const ch = safe[i];
    if (!ch) {
      out += '00';
      continue;
    }
    const idx = ALPHABET.indexOf(ch);
    out += String(idx >= 0 ? idx + 1 : 1).padStart(2, '0');
  }
  return out;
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

function encodePacket(p: LocalPilotBroadcast, nowSec: number, sysHash: number): string {
  const xKm = p.snap.shipLocalFromStar.x / 1000 + POS_BIAS_KM;
  const yKm = p.snap.shipLocalFromStar.y / 1000 + POS_BIAS_KM;
  const zKm = p.snap.shipLocalFromStar.z / 1000 + POS_BIAS_KM;
  const fx = (p.snap.shipForward.x + 1) * 499;
  const fy = (p.snap.shipForward.y + 1) * 499;
  const fz = (p.snap.shipForward.z + 1) * 499;
  const mode = Math.max(0, Math.min(3, p.modeCode | 0));
  const color = Math.max(0, Math.min(9, p.colorIndex | 0));
  const g = p.snap.galaxyCoords;
  const s = p.snap.sectorCoords;
  const t = p.snap.systemCoords;

  const safeShipCode =
    typeof p.shipCode === 'string' &&
    (/^5\d{129}$/.test(p.shipCode) || /^3\d{111}$/.test(p.shipCode) || /^1\d{107}$/.test(p.shipCode))
      ? p.shipCode
      : '0';

  // Compact 7-digit PvP suffix ('9' sentinel + pvp(1) + fireSeq(2) + hitSlot(1) + hitDmg(2))
  // Total max length: 116 + 130 (v5 ship) + 7 = 253 <= 256 TurboWarp Cloud limit.
  const pvpDigit = p.pvpEnabled ? '1' : '0';
  const fireSeqDigits = padNum(((p.fireSeq ?? 0) | 0) % 100, 2);
  const hitSlotDigit = String(Math.max(0, Math.min(9, (p.hitSlot ?? 0) | 0)));
  const hitDmgDigits = padNum(Math.max(0, Math.min(99, Math.round(p.hitDmg ?? 0))), 2);
  const combatSuffix = '9' + pvpDigit + fireSeqDigits + hitSlotDigit + hitDmgDigits;

  return (
    padNum(nowSec, 10) +
    padNum(sysHash, 8) +
    padNum(xKm, 9) +
    padNum(yKm, 9) +
    padNum(zKm, 9) +
    padNum(fx, 3) +
    padNum(fy, 3) +
    padNum(fz, 3) +
    String(mode) +
    String(color) +
    encodeCallsign(p.callsign) +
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

function decodePacket(
  slot: number,
  value: string,
  mySysHash: number,
  checkWallClock = true,
): RemotePilot | null {
  if (typeof value !== 'string' || !/^\d{56,256}$/.test(value)) return null;
  const lastSeenSec = Number(value.slice(0, 10));
  const nowSec = Math.floor(Date.now() / 1000);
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

  let shipCode = '0';
  let tailStart = 117; // right after '0'
  if (value.length >= 246) {
    const v5 = value.slice(116, 246);
    if (/^5\d{129}$/.test(v5)) {
      shipCode = v5;
      tailStart = 246;
    }
  }
  if (shipCode === '0' && value.length >= 228) {
    const v3 = value.slice(116, 228);
    if (/^3\d{111}$/.test(v3)) {
      shipCode = v3;
      tailStart = 228;
    }
  }
  if (shipCode === '0' && value.length >= 224) {
    const v1 = value.slice(116, 224);
    if (/^1\d{107}$/.test(v1)) {
      shipCode = v1;
      tailStart = 224;
    }
  }

  let pvpEnabled = false;
  let fireSeq = 0;
  let hitSlot = 0;
  let hitDmg = 0;
  if (value.length >= tailStart + 7 && value[tailStart] === '9') {
    pvpEnabled = value[tailStart + 1] === '1';
    fireSeq = Number(value.slice(tailStart + 2, tailStart + 4)) || 0;
    hitSlot = Number(value.slice(tailStart + 4, tailStart + 5)) || 0;
    hitDmg = Number(value.slice(tailStart + 5, tailStart + 7)) || 0;
  }

  return {
    slot,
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
    lastLocalSeenMs: performance.now(),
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
  private myCallsign = 'PILOTE';
  private mySysHash = 0;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private lastSendMs = 0;
  private lastPacket = '';
  private latestRawSlots = new Map<number, string>();
  private remotePilots = new Map<number, RemotePilot>();
  private seedOffset: number;
  private onStateChange: (status: RelayStatus, slot: number, pilots: RemotePilot[]) => void;

  constructor(
    onStateChange: (status: RelayStatus, slot: number, pilots: RemotePilot[]) => void,
    initialSeed = 0,
  ) {
    this.onStateChange = onStateChange;
    // Deterministic slot probe offset (zero Math.random())
    this.seedOffset = Math.abs(Math.floor(Date.now() + initialSeed)) % MAX_SLOTS;
  }

  public getStatus(): RelayStatus {
    return this.status;
  }

  public getMySlot(): number {
    return this.mySlot;
  }

  public getRemotePilots(): RemotePilot[] {
    return Array.from(this.remotePilots.values());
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
    this.openSocket();
  }

  public updateIdentity(callsign: string): void {
    this.myCallsign = sanitizeCallsign(callsign);
    this.lastPacket = '';
  }

  public disconnect(resetEnabled = true): void {
    if (resetEnabled) this.enabled = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        // Gracefully release slot on clean disconnect
        if (this.ws.readyState === WebSocket.OPEN && this.mySlot >= 0) {
          this.ws.send(
            JSON.stringify({ method: 'set', name: slotName(this.mySlot), value: '0' }),
          );
        }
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
        // Pick an initial slot shortly after server sends cached values
        window.setTimeout(() => {
          if (this.ws === ws && this.mySlot < 0) {
            this.claimFreeSlot();
          }
        }, 700);
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws || typeof event.data !== 'string') return;
        const lines = event.data.split('\n');
        let changed = false;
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
              this.latestRawSlots.set(slot, msg.value);
              // Live updates arriving after connect bypass strict wall-clock checks so drifted clocks stay visible
              const isLiveChange = prevRaw !== undefined && prevRaw !== msg.value;
              const parsed = decodePacket(slot, msg.value, this.mySysHash, !isLiveChange);
              if (parsed) {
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
    const delay = Math.min(15000, 2000 * Math.pow(2, Math.min(3, this.reconnectAttempt)));
    this.reconnectAttempt += 1;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private claimFreeSlot(): void {
    const nowSec = Math.floor(Date.now() / 1000);
    for (let k = 0; k < MAX_SLOTS; k++) {
      const idx = (this.seedOffset + k) % MAX_SLOTS;
      const raw = this.latestRawSlots.get(idx);
      if (!raw || raw === '0' || !decodePacket(idx, raw, this.mySysHash)) {
        this.mySlot = idx;
        this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
        return;
      }
      const ts = Number(raw.slice(0, 10));
      if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > SLOT_STALE_SEC) {
        this.mySlot = idx;
        this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
        return;
      }
    }
    // Room full (10/10 active pilots): stay read-only spectator until a slot expires
    this.mySlot = -1;
    this.onStateChange(this.status, this.mySlot, this.getRemotePilots());
  }

  /** Called from a lightweight interval (~250ms); prunes stale peers and publishes delta/heartbeat. */
  public tickBroadcast(payload: LocalPilotBroadcast | null): void {
    const nowMs = performance.now();
    const nowSec = Math.floor(Date.now() / 1000);

    // Prune peers silent locally for > LOCAL_STALE_MS (immune to clock skew between phone/PC)
    let pruned = false;
    for (const [slot, peer] of this.remotePilots.entries()) {
      if (nowMs - peer.lastLocalSeenMs > LOCAL_STALE_MS) {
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
      if (nowMs - this.lastSendMs > 5000) {
        this.lastSendMs = nowMs;
        this.claimFreeSlot();
      }
      return;
    }

    if (nowMs - this.lastSendMs < SEND_INTERVAL_MS) return;

    const packet = encodePacket(payload, nowSec, this.mySysHash);
    // Compare state excluding timestamp so hovering pilots only send every HEARTBEAT_MS
    const stateKey = packet.slice(10);
    const prevKey = this.lastPacket.slice(10);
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
