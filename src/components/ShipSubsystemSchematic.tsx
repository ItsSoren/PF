import React from 'react';
import {
  averageSubsystemsPct,
  getSubsystemTier,
  getSubsystemTierMeta,
  SUBSYSTEM_DEFS,
  SUBSYSTEM_ORDER,
  type ShipSubsystems,
  type SubsystemId,
} from '../engine/shipSubsystems';

interface ShipSubsystemSchematicProps {
  subsystems: ShipSubsystems;
  selectedId?: SubsystemId | null;
  onSelect?: (id: SubsystemId) => void;
  shipName?: string;
  compact?: boolean;
  disabledCruiser?: boolean;
}

const BUS_LINKS: ReadonlyArray<[SubsystemId, SubsystemId]> = [
  ['reactor', 'propulsion'],
  ['reactor', 'power'],
  ['power', 'hangars'],
  ['power', 'weapons'],
  ['power', 'shields'],
  ['power', 'cockpit'],
  ['weapons', 'cockpit'],
  ['shields', 'cockpit'],
];

/**
 * Interactive top-down ship schematic showing integrity and damage tier
 * for all 7 ship subsystems defined in REGLES.md.
 */
export const ShipSubsystemSchematic: React.FC<ShipSubsystemSchematicProps> = ({
  subsystems,
  selectedId = null,
  onSelect,
  shipName,
  compact = false,
  disabledCruiser = false,
}) => {
  const avgPct = averageSubsystemsPct(subsystems);
  const avgMeta = getSubsystemTierMeta(getSubsystemTier(avgPct));

  return (
    <div className={compact ? 'w-full' : 'flex h-full w-full flex-col'}>
      <div className="mb-2 flex items-baseline justify-between border-b border-slate-700/60 pb-1.5">
        <div className="min-w-0 truncate text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-300">
          {shipName ? `Schéma · ${shipName}` : 'Schéma des systèmes'}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums">
          {disabledCruiser && (
            <span className="font-semibold uppercase tracking-wider text-amber-300">
              Immobilisé
            </span>
          )}
          <span className="text-slate-400">Moy.</span>
          <span className={`font-semibold ${avgMeta.textClass}`}>{avgPct} %</span>
        </div>
      </div>

      <div
        className={`relative mx-auto w-full border border-slate-700/60 bg-slate-950/75 ${
          compact ? 'max-w-[300px] p-1.5' : 'max-w-[360px] p-2.5'
        }`}
      >
        <svg
          viewBox="0 0 280 340"
          className="block h-auto w-full select-none"
          role="img"
          aria-label="Schéma des 7 fonctions du vaisseau"
        >
          <defs>
            <pattern id="sys-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path
                d="M 20 0 L 0 0 0 20"
                fill="none"
                stroke="rgba(148,163,184,0.08)"
                strokeWidth="0.7"
              />
            </pattern>
          </defs>

          <rect x="0" y="0" width="280" height="340" fill="url(#sys-grid)" />

          {/* Centerline axis */}
          <line
            x1="140"
            y1="14"
            x2="140"
            y2="326"
            stroke="rgba(148,163,184,0.18)"
            strokeWidth="0.8"
            strokeDasharray="4 4"
          />

          {/* Top-down aerospace hull silhouette */}
          <path
            d="M 140 24
               L 158 64
               L 172 108
               L 204 148
               L 246 218
               L 242 252
               L 196 244
               L 182 276
               L 166 298
               L 152 298
               L 148 286
               L 132 286
               L 128 298
               L 114 298
               L 98 276
               L 84 244
               L 38 252
               L 34 218
               L 76 148
               L 108 108
               L 122 64 Z"
            fill="rgba(15,23,42,0.92)"
            stroke="rgba(148,163,184,0.55)"
            strokeWidth="1.4"
          />

          {/* Structural bulkhead lines */}
          <path
            d="M 116 102 L 164 102 M 84 156 L 196 156 M 62 214 L 218 214 M 106 258 L 174 258"
            fill="none"
            stroke="rgba(148,163,184,0.18)"
            strokeWidth="0.9"
          />

          {/* Forward canopy outline */}
          <path
            d="M 140 44 L 151 74 L 140 94 L 129 74 Z"
            fill="rgba(30,41,59,0.72)"
            stroke="rgba(148,163,184,0.34)"
            strokeWidth="0.9"
          />

          {/* Engine thruster bells */}
          <rect
            x="114"
            y="296"
            width="14"
            height="14"
            fill="rgba(15,23,42,0.95)"
            stroke={getSubsystemTierMeta(getSubsystemTier(subsystems.propulsion)).color}
            strokeWidth="1.2"
          />
          <rect
            x="152"
            y="296"
            width="14"
            height="14"
            fill="rgba(15,23,42,0.95)"
            stroke={getSubsystemTierMeta(getSubsystemTier(subsystems.propulsion)).color}
            strokeWidth="1.2"
          />

          {/* Internal energy bus connectors */}
          {BUS_LINKS.map(([a, b]) => {
            const defA = SUBSYSTEM_DEFS[a];
            const defB = SUBSYSTEM_DEFS[b];
            const worstColor =
              subsystems[a] <= 0 || subsystems[b] <= 0
                ? 'rgba(244,63,94,0.5)'
                : subsystems[a] <= 25 || subsystems[b] <= 25
                  ? 'rgba(249,115,22,0.48)'
                  : subsystems[a] <= 50 || subsystems[b] <= 50
                    ? 'rgba(245,158,11,0.42)'
                    : 'rgba(56,189,248,0.35)';
            return (
              <line
                key={`${a}-${b}`}
                x1={defA.svgX}
                y1={defA.svgY}
                x2={defB.svgX}
                y2={defB.svgY}
                stroke={worstColor}
                strokeWidth="1.2"
                strokeDasharray={subsystems[a] <= 0 || subsystems[b] <= 0 ? '3 3' : undefined}
              />
            );
          })}

          {/* Interactive subsystem nodes */}
          {SUBSYSTEM_ORDER.map((id) => {
            const def = SUBSYSTEM_DEFS[id];
            const pct = Math.max(0, Math.min(100, Math.round(subsystems[id])));
            const tier = getSubsystemTier(pct);
            const meta = getSubsystemTierMeta(tier);
            const isSelected = selectedId === id;
            const nodeR = compact ? 10 : 12;

            // Leader callout position kept cleanly along left/right margins
            const isLeft = def.side === 'left';
            const labelX = isLeft ? 8 : 272;
            const anchorX = isLeft ? 64 : 216;
            const textAnchor = isLeft ? 'start' : 'end';

            return (
              <g
                key={id}
                onClick={onSelect ? () => onSelect(id) : undefined}
                style={onSelect ? { cursor: 'pointer' } : undefined}
              >
                {/* Thin leader line */}
                <line
                  x1={def.svgX}
                  y1={def.svgY}
                  x2={anchorX}
                  y2={def.svgY}
                  stroke={isSelected ? meta.color : 'rgba(148,163,184,0.32)'}
                  strokeWidth={isSelected ? 1.4 : 0.8}
                />

                {/* Outer selection frame */}
                {isSelected && (
                  <rect
                    x={def.svgX - nodeR - 4}
                    y={def.svgY - nodeR - 4}
                    width={(nodeR + 4) * 2}
                    height={(nodeR + 4) * 2}
                    fill="none"
                    stroke={meta.color}
                    strokeWidth="1.5"
                  />
                )}

                {/* Node body */}
                <rect
                  x={def.svgX - nodeR}
                  y={def.svgY - nodeR}
                  width={nodeR * 2}
                  height={nodeR * 2}
                  fill="rgba(2,6,23,0.92)"
                  stroke={meta.color}
                  strokeWidth={isSelected ? 2 : 1.4}
                />
                {/* Inner fill bar reflecting integrity */}
                <rect
                  x={def.svgX - nodeR + 2}
                  y={def.svgY + nodeR - 2 - ((nodeR * 2 - 4) * pct) / 100}
                  width={nodeR * 2 - 4}
                  height={((nodeR * 2 - 4) * pct) / 100}
                  fill={meta.color}
                  fillOpacity={tier === 'offline' ? 0 : 0.28}
                />
                {pct <= 0 && (
                  <path
                    d={`M ${def.svgX - 5} ${def.svgY - 5} L ${def.svgX + 5} ${def.svgY + 5} M ${def.svgX + 5} ${def.svgY - 5} L ${def.svgX - 5} ${def.svgY + 5}`}
                    stroke={meta.color}
                    strokeWidth="1.6"
                  />
                )}

                {/* Label + numeric readout */}
                <text
                  x={labelX}
                  y={def.svgY - 4}
                  textAnchor={textAnchor}
                  fill={isSelected ? '#F8FAFC' : '#CBD5E1'}
                  fontSize={compact ? '9.5' : '10.5'}
                  fontWeight={isSelected ? '700' : '600'}
                  letterSpacing="0.06em"
                >
                  {def.shortLabel.toUpperCase()}
                </text>
                <text
                  x={labelX}
                  y={def.svgY + 9}
                  textAnchor={textAnchor}
                  fill={meta.color}
                  fontSize={compact ? '10' : '11'}
                  fontWeight="700"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {pct} %
                </text>
              </g>
            );
          })}

          {/* Bow / stern orientation marks */}
          <text
            x="140"
            y="14"
            textAnchor="middle"
            fill="rgba(148,163,184,0.55)"
            fontSize="8.5"
            letterSpacing="0.2em"
          >
            PROUE
          </text>
          <text
            x="140"
            y="330"
            textAnchor="middle"
            fill="rgba(148,163,184,0.55)"
            fontSize="8.5"
            letterSpacing="0.2em"
          >
            POUPE
          </text>
        </svg>
      </div>

      {/* Flat crisp legend */}
      <div className="mt-2 grid grid-cols-5 gap-1 text-center text-[9.5px] font-medium tracking-wide text-slate-400">
        <div className="border-t-2 border-emerald-400 pt-1 text-emerald-300">&gt;75 %</div>
        <div className="border-t-2 border-sky-400 pt-1 text-sky-300">≤75 %</div>
        <div className="border-t-2 border-amber-400 pt-1 text-amber-300">≤50 %</div>
        <div className="border-t-2 border-orange-400 pt-1 text-orange-300">≤25 %</div>
        <div className="border-t-2 border-rose-500 pt-1 text-rose-300">0 %</div>
      </div>
    </div>
  );
};
