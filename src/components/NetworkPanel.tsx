import type { User } from 'firebase/auth';
import {
  BookOpen,
  Cloud,
  CloudOff,
  Crosshair,
  LogIn,
  LogOut,
  Navigation,
  Radio,
  RefreshCw,
  Save,
  ShieldCheck,
  Swords,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  PilotProfileData,
  SessionQuotaStats,
  SystemDiscoveryEntry,
} from '../multiplayer/firebaseSync';
import {
  MAX_SLOTS,
  PILOT_COLORS,
  type RelayStatus,
  type RemotePilot,
  sanitizeCallsign,
} from '../multiplayer/turbowarpCloud';

interface NetworkPanelProps {
  open: boolean;
  onClose: () => void;
  // TurboWarp Cloud state
  relayStatus: RelayStatus;
  relayEnabled: boolean;
  relaySlot: number;
  room: number;
  callsign: string;
  colorIndex: number;
  pvpEnabled: boolean;
  remotePilots: RemotePilot[];
  myLocalPosMeters: { x: number; y: number; z: number };
  onToggleRelay: () => void;
  onTogglePvp: () => void;
  onChangeRoom: (room: number) => void;
  onChangeCallsign: (callsign: string) => void;
  onChangeColor: (colorIndex: number) => void;
  onTargetAlly: (ally: RemotePilot) => void;
  onRendezvousAlly: (ally: RemotePilot) => void;
  // Firebase Auth & persistence state
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  syncMessage: string | null;
  profile: PilotProfileData | null;
  localJumps: number;
  localDiscoveries: number;
  localKills: number;
  localWrecksLooted: number;
  currentSystemName: string;
  currentStarType: string;
  currentCoordsLabel: string;
  quotaStats: SessionQuotaStats;
  discoveries: SystemDiscoveryEntry[];
  discoveriesLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onSaveProfile: () => void;
  onRecordDiscovery: () => void;
  onRefreshDiscoveries: (force?: boolean) => void;
}

const RELAY_LABELS: Record<RelayStatus, string> = {
  offline: 'Hors ligne',
  connecting: 'Connexion…',
  connected: 'En ligne',
  reconnecting: 'Reconnexion…',
};

const MODE_SHORT = ['Manœuvre', 'Croisière', 'Frein', 'Saut'];

function formatRelDist(ax: number, ay: number, az: number, bx: number, by: number, bz: number): string {
  const m = Math.hypot(ax - bx, ay - by, az - bz);
  if (m < 1000) return `${Math.round(m)} m`;
  const km = m / 1000;
  if (km < 10_000) return `${Math.round(km).toLocaleString('fr-FR')} km`;
  const mKm = km / 1_000_000;
  if (mKm < 50) return `${mKm.toFixed(1)} M km`;
  return `${(km / 149_597_870.7).toFixed(2)} UA`;
}

export function NetworkPanel({
  open,
  onClose,
  relayStatus,
  relayEnabled,
  relaySlot,
  room,
  callsign,
  colorIndex,
  pvpEnabled,
  remotePilots,
  myLocalPosMeters,
  onToggleRelay,
  onTogglePvp,
  onChangeRoom,
  onChangeCallsign,
  onChangeColor,
  onTargetAlly,
  onRendezvousAlly,
  user,
  authReady,
  authBusy,
  syncMessage,
  profile,
  localJumps,
  localDiscoveries,
  localKills,
  localWrecksLooted,
  currentSystemName,
  currentStarType,
  currentCoordsLabel,
  quotaStats,
  discoveries,
  discoveriesLoading,
  onSignIn,
  onSignOut,
  onSaveProfile,
  onRecordDiscovery,
  onRefreshDiscoveries,
}: NetworkPanelProps) {
  const [tab, setTab] = useState<'network' | 'profile' | 'logbook'>('network');
  const [draftCallsign, setDraftCallsign] = useState(callsign);
  const [draftRoom, setDraftRoom] = useState(String(room));

  useEffect(() => {
    setDraftCallsign(callsign);
  }, [callsign]);

  useEffect(() => {
    setDraftRoom(String(room));
  }, [room]);

  useEffect(() => {
    if (open && tab === 'logbook' && user) {
      onRefreshDiscoveries(false);
    }
  }, [open, tab, user, onRefreshDiscoveries]);

  if (!open) return null;

  const sameSystemCount = remotePilots.filter((p) => p.sameSystem).length;

  const commitCallsign = () => {
    const clean = sanitizeCallsign(draftCallsign);
    setDraftCallsign(clean);
    onChangeCallsign(clean);
  };

  const commitRoom = () => {
    const parsed = Math.max(0, Math.min(999, Math.trunc(Number(draftRoom) || 0)));
    setDraftRoom(String(parsed));
    onChangeRoom(parsed);
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#03050A]/70 p-3"
      onClick={onClose}
    >
      <div
        className="max-h-[88dvh] w-[min(94vw,520px)] overflow-y-auto rounded-xl border border-[#E2E8F0]/18 bg-[#080C14]/95 p-4 text-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-3 flex items-center justify-between border-b border-[#E2E8F0]/10 pb-2.5">
          <div className="min-w-0">
            <h2 className="text-[13px] font-medium tracking-wide text-[#F1F5F9]">
              Pilote &amp; Réseau
            </h2>
            <p className="font-telemetry text-[9.5px] text-slate-400">
              TurboWarp Cloud (temps réel) · Firebase Spark (sauvegarde)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le panneau réseau"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-400 hover:text-[#F1F5F9]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation tabs */}
        <div className="mb-3 grid grid-cols-3 gap-1.5">
          {[
            { id: 'network' as const, label: 'Réseau', Icon: Radio },
            { id: 'profile' as const, label: 'Profil', Icon: UserIcon },
            { id: 'logbook' as const, label: 'Journal', Icon: BookOpen },
          ].map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#BAE6FD]'
                    : 'border-[#E2E8F0]/12 bg-white/[0.02] text-slate-300 hover:text-[#F1F5F9]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Feedback notice */}
        {syncMessage && (
          <div className="mb-3 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-2 text-[11px] text-[#BAE6FD]">
            {syncMessage}
          </div>
        )}

        {/* TAB 1: TURBOWARP CLOUD REAL-TIME RELAY */}
        {tab === 'network' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0]/10 bg-white/[0.03] px-3 py-2.5">
              <div className="flex items-center gap-2 text-[11.5px]">
                {relayStatus === 'connected' ? (
                  <Cloud className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                ) : (
                  <CloudOff className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                )}
                <div>
                  <div className="font-medium text-[#F1F5F9]">
                    {RELAY_LABELS[relayStatus]}
                    {relayStatus === 'connected' && relaySlot >= 0 && (
                      <span className="ml-1.5 font-telemetry text-[10px] text-slate-400">
                        slot {relaySlot + 1}/{MAX_SLOTS}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    0 lecture / 0 écriture Firebase en vol
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onToggleRelay}
                className={`min-h-[36px] rounded-lg border px-3 text-[11px] font-medium transition-colors ${
                  relayEnabled
                    ? 'border-amber-300/45 bg-amber-400/14 text-amber-200 hover:bg-amber-400/22'
                    : 'border-[#38BDF8]/60 bg-[#38BDF8]/18 text-[#BAE6FD] hover:bg-[#38BDF8]/26'
                }`}
              >
                {relayEnabled ? 'Déconnecter' : 'Rejoindre'}
              </button>
            </div>

            {/* Opt-in Multiplayer PvP Duel Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0]/10 bg-white/[0.03] px-3 py-2">
              <div className="flex items-center gap-2 text-[11px]">
                <Swords
                  className={`h-4 w-4 shrink-0 ${pvpEnabled ? 'text-rose-400' : 'text-slate-400'}`}
                  aria-hidden="true"
                />
                <div>
                  <div className="font-medium text-[#F1F5F9]">
                    Duel PvP alliés : {pvpEnabled ? 'Actif' : 'Désactivé (coop)'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Dégâts entre joueurs uniquement si les deux pilotes activent le PvP
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onTogglePvp}
                className={`min-h-[34px] rounded-lg border px-3 text-[10.5px] font-medium transition-colors ${
                  pvpEnabled
                    ? 'border-rose-400/65 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                    : 'border-[#E2E8F0]/16 bg-white/[0.04] text-slate-300 hover:text-white'
                }`}
              >
                {pvpEnabled ? 'PvP ON' : 'PvP OFF'}
              </button>
            </div>

            {/* Callsign & Room */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[10px] tracking-wide text-slate-400">
                  Indicatif pilote
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={draftCallsign}
                    maxLength={12}
                    onChange={(e) => setDraftCallsign(e.target.value)}
                    onBlur={commitCallsign}
                    onKeyDown={(e) => e.key === 'Enter' && commitCallsign()}
                    className="h-9 min-w-0 flex-1 rounded-md border border-[#E2E8F0]/16 bg-[#04070D] px-2.5 text-[11.5px] uppercase text-[#F1F5F9] focus:border-[#38BDF8]/65 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={commitCallsign}
                    className="h-9 shrink-0 rounded-md border border-[#E2E8F0]/16 px-2.5 text-[10.5px] text-slate-200 hover:border-[#38BDF8]/55"
                  >
                    OK
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[10px] tracking-wide text-slate-400">
                  Salle (0–999)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={draftRoom}
                    onChange={(e) => setDraftRoom(e.target.value)}
                    onBlur={commitRoom}
                    onKeyDown={(e) => e.key === 'Enter' && commitRoom()}
                    className="h-9 min-w-0 flex-1 rounded-md border border-[#E2E8F0]/16 bg-[#04070D] px-2 font-telemetry text-[11.5px] text-[#F1F5F9] focus:border-[#38BDF8]/65 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={commitRoom}
                    className="h-9 shrink-0 rounded-md border border-[#E2E8F0]/16 px-2 text-[10.5px] text-slate-200 hover:border-[#38BDF8]/55"
                  >
                    Go
                  </button>
                </div>
              </div>
            </div>

            {/* Pilot beacon color */}
            <div>
              <span className="mb-1.5 block text-[10px] tracking-wide text-slate-400">
                Couleur radar
              </span>
              <div className="flex flex-wrap gap-1.5">
                {PILOT_COLORS.map((hex, idx) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Couleur pilote ${idx + 1}`}
                    onClick={() => onChangeColor(idx)}
                    className={`h-6 w-6 rounded-full border transition-transform ${
                      colorIndex === idx
                        ? 'scale-110 border-white'
                        : 'border-white/20 opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            {/* Connected pilots */}
            <div className="rounded-lg border border-[#E2E8F0]/10 bg-white/[0.02] p-2.5">
              <div className="mb-2 flex items-center justify-between text-[10.5px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
                  Autres pilotes en salle {room}
                </span>
                <span className="font-telemetry">
                  {remotePilots.length} actifs ({sameSystemCount} ici)
                </span>
              </div>
              {remotePilots.length === 0 ? (
                <p className="py-3 text-center text-[11px] text-slate-400">
                  {relayEnabled
                    ? 'Aucun autre pilote détecté dans cette salle pour le moment.'
                    : 'Activez le réseau pour voir jusqu’à 9 autres pilotes sur le radar.'}
                </p>
              ) : (
                <div className="max-h-[190px] space-y-1.5 overflow-y-auto pr-0.5">
                  {[...remotePilots]
                    .sort((a, b) => {
                      if (a.sameSystem !== b.sameSystem) return a.sameSystem ? -1 : 1;
                      const da = Math.hypot(
                        a.xMeters - myLocalPosMeters.x,
                        a.yMeters - myLocalPosMeters.y,
                        a.zMeters - myLocalPosMeters.z,
                      );
                      const db = Math.hypot(
                        b.xMeters - myLocalPosMeters.x,
                        b.yMeters - myLocalPosMeters.y,
                        b.zMeters - myLocalPosMeters.z,
                      );
                      return da - db;
                    })
                    .map((p) => {
                      const canJoin = p.sameSystem || p.hasCoords;
                      return (
                        <div
                          key={p.slot}
                          className="flex items-center justify-between gap-2 rounded-md border border-[#E2E8F0]/10 bg-[#04070D]/65 px-2.5 py-2 text-[11px]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rotate-45"
                              style={{ backgroundColor: p.colorHex }}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-medium text-[#F1F5F9]">{p.callsign}</span>
                                {p.pvpEnabled && (
                                  <span className="border border-rose-400/50 bg-rose-500/15 px-1 text-[8.5px] font-telemetry uppercase text-rose-300">
                                    PvP
                                  </span>
                                )}
                              </div>
                              <div className="font-telemetry text-[9.5px] text-slate-400">
                                {p.sameSystem
                                  ? formatRelDist(
                                      myLocalPosMeters.x,
                                      myLocalPosMeters.y,
                                      myLocalPosMeters.z,
                                      p.xMeters,
                                      p.yMeters,
                                      p.zMeters,
                                    )
                                  : `Autre système · ${MODE_SHORT[p.modeCode] ?? 'Vol'}`}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onTargetAlly(p)}
                              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-emerald-400/50 bg-emerald-400/12 px-2 text-[10px] font-medium text-emerald-200 hover:bg-emerald-400/22"
                            >
                              <Crosshair className="h-3 w-3" aria-hidden="true" />
                              <span>Cibler</span>
                            </button>
                            {canJoin && (
                              <button
                                type="button"
                                onClick={() => onRendezvousAlly(p)}
                                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-[#38BDF8]/55 bg-[#38BDF8]/16 px-2 text-[10px] font-medium text-[#BAE6FD] hover:bg-[#38BDF8]/26"
                              >
                                <Navigation className="h-3 w-3" aria-hidden="true" />
                                <span>Saut</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: FIREBASE AUTH & PROFILE */}
        {tab === 'profile' && (
          <div className="space-y-3">
            {!authReady ? (
              <p className="py-4 text-center text-[11px] text-slate-400">
                Initialisation du compte…
              </p>
            ) : !user ? (
              <div className="space-y-3 rounded-lg border border-[#E2E8F0]/10 bg-white/[0.03] p-4 text-center">
                <ShieldCheck className="mx-auto h-6 w-6 text-[#38BDF8]" aria-hidden="true" />
                <div>
                  <p className="text-[12px] font-medium text-[#F1F5F9]">
                    Sauvegarde cloud légère (Firebase Spark)
                  </p>
                  <p className="mt-1 text-[10.5px] text-slate-400">
                    Connectez-vous avec Google pour sauvegarder votre progression et enregistrer
                    vos premières découvertes stellaires. Le vol en direct reste 100 % sur TurboWarp.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={authBusy}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#38BDF8]/60 bg-[#38BDF8]/18 px-4 text-[11.5px] font-medium text-[#BAE6FD] hover:bg-[#38BDF8]/26 disabled:opacity-50"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{authBusy ? 'Connexion…' : 'Connexion Google'}</span>
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0]/10 bg-white/[0.03] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-[#F1F5F9]">
                      {callsign}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {user.displayName || 'Pilote vérifié'} · Aucun e-mail stocké en base
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="flex min-h-[34px] shrink-0 items-center gap-1 rounded-md border border-[#E2E8F0]/16 px-2.5 text-[10.5px] text-slate-300 hover:text-[#F1F5F9]"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sortir</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/60 p-2.5">
                    <div className="text-[10px] text-slate-400">Sauts</div>
                    <div className="mt-0.5 font-telemetry text-[16px] text-[#38BDF8]">
                      {Math.max(localJumps, profile?.jumps ?? 0)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/60 p-2.5">
                    <div className="text-[10px] text-slate-400">Systèmes</div>
                    <div className="mt-0.5 font-telemetry text-[16px] text-emerald-400">
                      {Math.max(localDiscoveries, profile?.discoveredCount ?? 0)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/60 p-2.5">
                    <div className="text-[10px] text-slate-400">Combats</div>
                    <div className="mt-0.5 font-telemetry text-[16px] text-rose-400">
                      {Math.max(localKills, profile?.kills ?? 0)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/60 p-2.5">
                    <div className="text-[10px] text-slate-400">Épaves</div>
                    <div className="mt-0.5 font-telemetry text-[16px] text-amber-300">
                      {Math.max(localWrecksLooted, profile?.wrecksLooted ?? 0)}
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-[#E2E8F0]/10 bg-white/[0.02] px-3 py-2 text-[10.5px] text-slate-300">
                  <div>
                    Système actuel : <span className="text-[#F1F5F9]">{currentSystemName}</span> ·{' '}
                    <span className="text-slate-400">{currentStarType}</span>
                  </div>
                  <div className="font-telemetry text-[9.5px] text-slate-400">
                    {currentCoordsLabel}
                  </div>
                  {profile?.lastSystemName && (
                    <div className="mt-1 text-[10px] text-slate-400">
                      Dernière sauvegarde : {profile.lastSystemName}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onSaveProfile}
                    disabled={authBusy}
                    className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[#38BDF8]/55 bg-[#38BDF8]/16 px-2 text-[11px] font-medium text-[#BAE6FD] hover:bg-[#38BDF8]/24 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sauvegarder</span>
                  </button>
                  <button
                    type="button"
                    onClick={onRecordDiscovery}
                    disabled={authBusy}
                    className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-emerald-400/45 bg-emerald-400/12 px-2 text-[11px] font-medium text-emerald-200 hover:bg-emerald-400/20 disabled:opacity-50"
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Logger ce système</span>
                  </button>
                </div>

                <p className="text-center text-[9.5px] text-slate-400">
                  Économie de quota : auto-sauvegarde max toutes les 10 min ou après un saut.
                </p>
              </>
            )}
          </div>
        )}

        {/* TAB 3: DISCOVERIES LOGBOOK & FREE-TIER QUOTA METER */}
        {tab === 'logbook' && (
          <div className="space-y-3">
            {/* Compact Spark free-tier budget summary */}
            <div className="rounded-lg border border-[#E2E8F0]/10 bg-white/[0.03] px-3 py-2 text-[10px]">
              <div className="flex items-center justify-between text-slate-300">
                <span>Session Firebase (plan gratuit Spark)</span>
                <span className="font-telemetry text-[#38BDF8]">
                  {quotaStats.reads} L / {quotaStats.writes} É
                </span>
              </div>
              <p className="mt-0.5 text-[9.5px] text-slate-400">
                Plafonds : 50 000 lectures &amp; 20 000 écritures / jour · 10 joueurs × 1 h/j ≈ &lt; 1 % utilisé
              </p>
              {quotaStats.quotaHit && (
                <p className="mt-1 text-[10px] text-amber-300">
                  Quota quotidien atteint — reprise automatique demain (minuit Pacific).
                </p>
              )}
            </div>

            {!user ? (
              <p className="py-4 text-center text-[11px] text-slate-400">
                Connectez-vous dans l’onglet Profil pour consulter le journal partagé.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                  <span>25 dernières découvertes (cache 5 min)</span>
                  <button
                    type="button"
                    onClick={() => onRefreshDiscoveries(true)}
                    disabled={discoveriesLoading}
                    className="inline-flex items-center gap-1 rounded border border-[#E2E8F0]/16 px-2 py-0.5 text-[10px] text-slate-300 hover:text-[#F1F5F9]"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${discoveriesLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Actualiser</span>
                  </button>
                </div>

                <div className="max-h-[210px] space-y-1.5 overflow-y-auto pr-0.5">
                  {discoveries.length === 0 ? (
                    <p className="py-4 text-center text-[11px] text-slate-400">
                      {discoveriesLoading
                        ? 'Chargement…'
                        : 'Aucune découverte enregistrée. Soyez le premier !'}
                    </p>
                  ) : (
                    discoveries.map((d) => (
                      <div
                        key={d.discoveryId}
                        className="flex items-center justify-between gap-2 rounded-md border border-[#E2E8F0]/8 bg-[#04070D]/60 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#F1F5F9]">
                            {d.systemName}{' '}
                            <span className="font-normal text-[9.5px] text-slate-400">
                              · {d.starType} · {d.planetCount} mondes
                            </span>
                          </div>
                          <div className="truncate font-telemetry text-[9px] text-slate-400">
                            {d.coordsLabel}
                          </div>
                        </div>
                        <span className="shrink-0 text-[10px] text-emerald-300/90">
                          {d.discovererCallsign}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
