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
  coopPositionOnly?: boolean;
  remotePilots: RemotePilot[];
  myLocalPosMeters: { x: number; y: number; z: number };
  onToggleRelay: () => void;
  onTogglePvp: () => void;
  onToggleCoopPositionOnly?: () => void;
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
  coopPositionOnly = false,
  remotePilots,
  myLocalPosMeters,
  onToggleRelay,
  onTogglePvp,
  onToggleCoopPositionOnly,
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
      className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-[#02050B]/80 p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Pilote et réseau"
      onClick={onClose}
    >
      <div
        className="modal-shell flex h-full w-full flex-col overflow-hidden rounded-none text-sky-50 sm:h-auto sm:max-h-[88%] sm:w-[min(95%,544px)] sm:rounded-[4px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 bg-sky-950/20 px-3.5 py-2.5 sm:px-5 sm:py-3.5">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold tracking-[0.08em] text-sky-50 sm:text-[15px]">
              Pilote &amp; Réseau
            </h2>
            <p className="hidden font-telemetry text-[10px] text-sky-200/55 sm:block">
              Multijoueur en direct · Sauvegarde en ligne
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le panneau réseau"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 transition-colors hover:border-sky-300/50 hover:bg-sky-400/12 hover:text-white sm:h-9 sm:w-9"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="holo-hairline shrink-0" />

        {/* Minimalist Holographic Underline Navigation Tabs */}
        <div className="grid shrink-0 grid-cols-3 border-b border-sky-300/14 px-2 sm:px-4">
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
                className={`flex min-h-[36px] items-center justify-center gap-1.5 px-2 text-xs font-medium transition-colors sm:min-h-[40px] ${
                  active
                    ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                    : 'text-sky-200/55 hover:text-sky-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div
          className="astraea-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-3 sm:px-5 sm:py-4"
          style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          {/* Feedback notice */}
          {syncMessage && (
            <div className="mb-3.5 rounded-[2px] border border-sky-300/35 bg-sky-400/10 px-3 py-2 text-xs text-sky-100">
              {syncMessage}
            </div>
          )}

          {/* TAB 1: TURBOWARP CLOUD REAL-TIME RELAY */}
          {tab === 'network' && (
            <div className="space-y-4">
              {/* Unified Connection & PvP Control Block */}
              <div className="holo-card divide-y divide-sky-300/12 rounded-[3px]">
                <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-3">
                  <div className="flex items-center gap-2.5 text-xs">
                    {relayStatus === 'connected' ? (
                      <Cloud className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                    ) : (
                      <CloudOff className="h-4 w-4 shrink-0 text-sky-200/50" aria-hidden="true" />
                    )}
                    <div>
                      <div className="font-medium text-sky-50">
                        {RELAY_LABELS[relayStatus]}
                        {relayStatus === 'connected' && relaySlot >= 0 && (
                          <span className="ml-2 font-telemetry text-[10.5px] text-sky-200/60">
                            pilote {relaySlot + 1}/{MAX_SLOTS}
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-sky-200/55">
                        {coopPositionOnly
                          ? 'Positions et orientations du secteur uniquement'
                          : 'Synchronisation légère en direct'}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onToggleRelay}
                    className={`min-h-[36px] rounded-[2px] border px-3.5 text-xs font-medium transition-colors ${
                      relayEnabled
                        ? 'border-amber-300/50 bg-amber-400/14 text-amber-100 hover:bg-amber-400/24'
                        : 'border-sky-300/65 bg-sky-400/16 text-sky-50 shadow-[inset_0_0_14px_rgba(56,189,248,0.18)] hover:bg-sky-400/26'
                    }`}
                  >
                    {relayEnabled ? 'Déconnecter' : 'Rejoindre'}
                  </button>
                </div>

                {/* Opt-in Multiplayer PvP Duel Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5 text-xs">
                    <Swords
                      className={`h-4 w-4 shrink-0 ${
                        coopPositionOnly
                          ? 'text-sky-200/35'
                          : pvpEnabled
                            ? 'text-rose-300'
                            : 'text-sky-200/50'
                      }`}
                      aria-hidden="true"
                    />
                    <div>
                      <div className="font-medium text-sky-50">
                        Duel PvP alliés ·{' '}
                        <span
                          className={
                            coopPositionOnly
                              ? 'text-sky-200/45'
                              : pvpEnabled
                                ? 'text-rose-300'
                                : 'text-sky-200/60'
                          }
                        >
                          {coopPositionOnly ? 'Indisponible' : pvpEnabled ? 'Actif' : 'Coop'}
                        </span>
                      </div>
                      <div className="text-[10.5px] text-sky-200/55">
                        {coopPositionOnly
                          ? 'Désactivez « Positions seules » pour réactiver le PvP et les données de combat'
                          : 'Dégâts entre joueurs uniquement si les deux pilotes activent le PvP'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onTogglePvp}
                    disabled={coopPositionOnly}
                    className={`min-h-[34px] rounded-[2px] border px-3 text-[11px] font-medium transition-colors ${
                      coopPositionOnly
                        ? 'cursor-not-allowed border-sky-300/12 bg-sky-950/30 text-sky-200/35'
                        : pvpEnabled
                          ? 'border-rose-400/65 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                          : 'border-sky-300/18 bg-sky-950/40 text-sky-200/75 hover:border-sky-300/40 hover:text-white'
                    }`}
                  >
                    {pvpEnabled && !coopPositionOnly ? 'PvP ON' : 'PvP OFF'}
                  </button>
                </div>

                {/* Optional Position-Only Sector Sync Mode (off by default) */}
                {onToggleCoopPositionOnly && (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5 text-xs">
                      <ShieldCheck
                        className={`h-4 w-4 shrink-0 ${coopPositionOnly ? 'text-emerald-300' : 'text-sky-200/50'}`}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="font-medium text-sky-50">
                          Positions du secteur seules ·{' '}
                          <span className={coopPositionOnly ? 'text-emerald-300' : 'text-sky-200/60'}>
                            {coopPositionOnly ? 'Actif' : 'Désactivé'}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-sky-200/55">
                          Option : masque vaisseau, tirs, dégâts et PvP (120 chiffres, secteur courant)
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onToggleCoopPositionOnly}
                      className={`min-h-[34px] rounded-[2px] border px-3 text-[11px] font-medium transition-colors ${
                        coopPositionOnly
                          ? 'border-emerald-300/55 bg-emerald-400/16 text-emerald-100 hover:bg-emerald-400/26'
                          : 'border-sky-300/18 bg-sky-950/40 text-sky-200/75 hover:border-sky-300/40 hover:text-white'
                      }`}
                    >
                      {coopPositionOnly ? 'Actif' : 'Standard'}
                    </button>
                  </div>
                )}
              </div>

              {/* Callsign & Room */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-[11px] font-medium text-sky-200/75">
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
                      className="h-10 min-w-0 flex-1 rounded-[2px] border border-sky-300/22 bg-sky-950/45 px-3 text-xs uppercase text-sky-50 focus:border-sky-300/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={commitCallsign}
                      className="h-10 shrink-0 rounded-[2px] border border-sky-300/22 bg-sky-400/[0.08] px-3 text-xs font-medium text-sky-100 transition-colors hover:border-sky-300/55 hover:bg-sky-400/16"
                    >
                      OK
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-sky-200/75">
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
                      className="h-10 min-w-0 flex-1 rounded-[2px] border border-sky-300/22 bg-sky-950/45 px-2.5 font-telemetry text-xs text-sky-50 focus:border-sky-300/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={commitRoom}
                      className="h-10 shrink-0 rounded-[2px] border border-sky-300/22 bg-sky-400/[0.08] px-2.5 text-xs font-medium text-sky-100 transition-colors hover:border-sky-300/55 hover:bg-sky-400/16"
                    >
                      Go
                    </button>
                  </div>
                </div>
              </div>

              {/* Pilot beacon color */}
              <div>
                <span className="mb-1.5 block text-[11px] font-medium text-sky-200/75">
                  Couleur radar
                </span>
                <div className="flex flex-wrap gap-2">
                  {PILOT_COLORS.map((hex, idx) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Couleur pilote ${idx + 1}`}
                      onClick={() => onChangeColor(idx)}
                      className={`h-6 w-6 rounded-full border transition-transform ${
                        colorIndex === idx
                          ? 'scale-110 border-white ring-2 ring-sky-300/60'
                          : 'border-white/20 opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="holo-hairline" />

              {/* Connected pilots */}
              <div>
                <div className="mb-2.5 flex items-center justify-between text-xs text-sky-200/80">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Users className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                    Pilotes en salle {room}
                  </span>
                  <span className="font-telemetry text-[11px] text-sky-200/60">
                    {remotePilots.length} actifs · {sameSystemCount} ici
                  </span>
                </div>
                {remotePilots.length === 0 ? (
                  <p className="holo-card rounded-[3px] py-4 text-center text-xs text-sky-200/60">
                    {relayEnabled
                      ? 'Aucun autre pilote détecté dans cette salle pour le moment.'
                      : 'Activez le réseau pour voir jusqu’à 9 autres pilotes sur le radar.'}
                  </p>
                ) : (
                  <div className="astraea-scroll max-h-[200px] space-y-1.5 overflow-y-auto pr-0.5">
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
                            className="holo-card flex items-center justify-between gap-2 rounded-[3px] px-3 py-2 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rotate-45"
                                style={{ backgroundColor: p.colorHex }}
                              />
                              <div className="min-w-0">
                                <div className="flex items-baseline gap-1.5">
                                  <span className="truncate font-medium text-sky-50">{p.callsign}</span>
                                  {p.pvpEnabled && (
                                    <span className="font-telemetry text-[10px] font-medium text-rose-300">
                                      · PvP
                                    </span>
                                  )}
                                </div>
                                <div className="font-telemetry text-[10px] text-sky-200/55">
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
                                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[2px] border border-emerald-300/45 bg-emerald-400/12 px-2.5 text-[11px] font-medium text-emerald-100 transition-colors hover:bg-emerald-400/22"
                              >
                                <Crosshair className="h-3 w-3" aria-hidden="true" />
                                <span>Cibler</span>
                              </button>
                              {canJoin && (
                                <button
                                  type="button"
                                  onClick={() => onRendezvousAlly(p)}
                                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[2px] border border-sky-300/55 bg-sky-400/16 px-2.5 text-[11px] font-medium text-sky-100 transition-colors hover:bg-sky-400/26"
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
            <div className="space-y-3.5">
              {!authReady ? (
                <p className="py-6 text-center text-xs text-sky-200/60">
                  Initialisation du compte…
                </p>
              ) : !user ? (
                <div className="holo-card space-y-3.5 rounded-[3px] p-5 text-center">
                  <ShieldCheck className="mx-auto h-7 w-7 text-sky-300" aria-hidden="true" />
                  <div>
                    <p className="font-display text-sm font-semibold tracking-wide text-sky-50">
                      Sauvegarde cloud légère
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-sky-200/65">
                      Connectez-vous avec Google pour sauvegarder votre progression et partager
                      vos premières découvertes stellaires.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={authBusy}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-[2px] border border-sky-300/65 bg-sky-400/16 px-5 text-xs font-semibold text-sky-50 shadow-[inset_0_0_14px_rgba(56,189,248,0.18)] transition-colors hover:bg-sky-400/26 disabled:opacity-50"
                  >
                    <LogIn className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                    <span>{authBusy ? 'Connexion…' : 'Connexion Google'}</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="holo-card flex items-center justify-between gap-2.5 rounded-[3px] px-3.5 py-3">
                    <div className="min-w-0">
                      <div className="truncate font-display text-sm font-semibold tracking-wide text-sky-50">
                        {callsign}
                      </div>
                      <div className="truncate text-[11px] text-sky-200/60">
                        {user.displayName || 'Pilote vérifié'} · Profil privé
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[2px] border border-sky-300/20 bg-sky-400/[0.06] px-3 text-[11px] font-medium text-sky-100/80 transition-colors hover:border-sky-300/45 hover:text-white"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sortir</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="holo-card rounded-[3px] p-3">
                      <div className="text-[11px] text-sky-200/55">Sauts</div>
                      <div className="mt-1 font-display text-lg font-semibold tabular-nums text-sky-300">
                        {Math.max(localJumps, profile?.jumps ?? 0)}
                      </div>
                    </div>
                    <div className="holo-card rounded-[3px] p-3">
                      <div className="text-[11px] text-sky-200/55">Systèmes</div>
                      <div className="mt-1 font-display text-lg font-semibold tabular-nums text-emerald-300">
                        {Math.max(localDiscoveries, profile?.discoveredCount ?? 0)}
                      </div>
                    </div>
                    <div className="holo-card rounded-[3px] p-3">
                      <div className="text-[11px] text-sky-200/55">Combats</div>
                      <div className="mt-1 font-display text-lg font-semibold tabular-nums text-rose-300">
                        {Math.max(localKills, profile?.kills ?? 0)}
                      </div>
                    </div>
                    <div className="holo-card rounded-[3px] p-3">
                      <div className="text-[11px] text-sky-200/55">Épaves</div>
                      <div className="mt-1 font-display text-lg font-semibold tabular-nums text-amber-300">
                        {Math.max(localWrecksLooted, profile?.wrecksLooted ?? 0)}
                      </div>
                    </div>
                  </div>

                  <div className="holo-card rounded-[3px] px-3.5 py-2.5 text-xs text-sky-100/80">
                    <div>
                      Système actuel : <span className="font-medium text-sky-50">{currentSystemName}</span> ·{' '}
                      <span className="text-sky-200/60">{currentStarType}</span>
                    </div>
                    <div className="mt-0.5 font-telemetry text-[10.5px] text-sky-200/55">
                      {currentCoordsLabel}
                    </div>
                    {profile?.lastSystemName && (
                      <div className="mt-1.5 border-t border-sky-300/12 pt-1.5 text-[11px] text-sky-200/55">
                        Dernière sauvegarde : {profile.lastSystemName}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={onSaveProfile}
                      disabled={authBusy}
                      className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-[2px] border border-sky-300/60 bg-sky-400/16 px-3 text-xs font-medium text-sky-50 transition-colors hover:bg-sky-400/26 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                      <span>Sauvegarder</span>
                    </button>
                    <button
                      type="button"
                      onClick={onRecordDiscovery}
                      disabled={authBusy}
                      className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-[2px] border border-emerald-300/50 bg-emerald-400/14 px-3 text-xs font-medium text-emerald-100 transition-colors hover:bg-emerald-400/24 disabled:opacity-50"
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Enregistrer ce système</span>
                    </button>
                  </div>

                  <p className="text-center text-[10.5px] text-sky-200/55">
                    Auto-sauvegarde max toutes les 10 min ou après un saut.
                  </p>
                </>
              )}
            </div>
          )}

          {/* TAB 3: DISCOVERIES LOGBOOK */}
          {tab === 'logbook' && (
            <div className="space-y-3.5">
              {quotaStats.quotaHit && (
                <div className="holo-card rounded-[3px] border-amber-300/40 px-3.5 py-2.5 text-[11px] text-amber-200">
                  Limite quotidienne atteinte — reprise automatique demain.
                </div>
              )}

              {!user ? (
                <p className="holo-card rounded-[3px] py-5 text-center text-xs text-sky-200/60">
                  Connectez-vous dans l’onglet Profil pour consulter le journal partagé.
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs text-sky-200/60">
                    <span>25 dernières découvertes</span>
                    <button
                      type="button"
                      onClick={() => onRefreshDiscoveries(true)}
                      disabled={discoveriesLoading}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[2px] border border-sky-300/20 bg-sky-400/[0.06] px-2.5 text-[11px] font-medium text-sky-100/80 transition-colors hover:border-sky-300/45 hover:text-white"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${discoveriesLoading ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Actualiser</span>
                    </button>
                  </div>

                  <div className="astraea-scroll max-h-[240px] space-y-1.5 overflow-y-auto pr-0.5">
                    {discoveries.length === 0 ? (
                      <p className="holo-card rounded-[3px] py-5 text-center text-xs text-sky-200/60">
                        {discoveriesLoading
                          ? 'Chargement…'
                          : 'Aucune découverte enregistrée. Soyez le premier !'}
                      </p>
                    ) : (
                      discoveries.map((d) => (
                        <div
                          key={d.discoveryId}
                          className="holo-card flex items-center justify-between gap-2.5 rounded-[3px] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-sky-50">
                              {d.systemName}{' '}
                              <span className="font-normal text-[10.5px] text-sky-200/55">
                                · {d.starType} · {d.planetCount} mondes
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-telemetry text-[10px] text-sky-200/55">
                              {d.coordsLabel}
                            </div>
                          </div>
                          <span className="shrink-0 font-telemetry text-[10.5px] text-emerald-300">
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
    </div>
  );
}
