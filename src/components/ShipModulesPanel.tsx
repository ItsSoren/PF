import React from 'react';
import { Copy, Dices, Plus, Trash2, Wand2 } from 'lucide-react';
import {
  ENEMY_FACTIONS,
  FACTION_ORDER,
  SHIP_CLASS_ORDER,
  SHIP_CLASSES,
  type FactionId,
  type ShipClassId,
} from '../engine/enemyShipGenerator';
import {
  getModuleInstanceCount,
  SHIP_MODULE_DEFS,
  SHIP_MODULE_ORDER,
  type ShipModule,
  type ShipModuleKind,
} from '../engine/shipModules';

interface ShipModulesPanelProps {
  seed: number;
  factionId: FactionId;
  shipClass: ShipClassId;
  primaryColor: string;
  armorColor: string;
  accentColor: string;
  modules: ShipModule[];
  selectedModuleId: string | null;
  posRangeM: number;
  onChangeSeed: (seed: number) => void;
  onRollSeed: () => void;
  onChangeFaction: (factionId: FactionId) => void;
  onChangeShipClass: (shipClass: ShipClassId) => void;
  onGenerateHull: () => void;
  onSelectModule: (id: string | null) => void;
  onAddModule: (kind: ShipModuleKind) => void;
  onUpdateModule: (id: string, patch: Partial<ShipModule>) => void;
  onDuplicateModule: (id: string) => void;
  onRemoveModule: (id: string) => void;
  onClearModules: () => void;
}

const MODULE_SWATCHES = ['#38BDF8', '#F59E0B', '#FB7185', '#60A5FA', '#34D399', '#A3B1C2', '#64748B', '#F8FAFC'];

function AxisSlider({
  label,
  value,
  min,
  max,
  step,
  unit = 'm',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-7 shrink-0 font-telemetry text-[10.5px] font-medium text-sky-200/75">
        {label}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="astraea-slider flex-1"
      />
      <span className="w-12 shrink-0 text-right font-telemetry text-[10.5px] tabular-nums text-sky-100">
        {value.toFixed(1)}
        {unit}
      </span>
    </div>
  );
}

/**
 * Ship Editor Panel for:
 * 1) Deterministic hull generation by seed + class + faction
 * 2) Hand-editable 3D structural modules (position, size, color, X-symmetry)
 */
export const ShipModulesPanel: React.FC<ShipModulesPanelProps> = ({
  seed,
  factionId,
  shipClass,
  primaryColor,
  armorColor,
  accentColor,
  modules,
  selectedModuleId,
  posRangeM,
  onChangeSeed,
  onRollSeed,
  onChangeFaction,
  onChangeShipClass,
  onGenerateHull,
  onSelectModule,
  onAddModule,
  onUpdateModule,
  onDuplicateModule,
  onRemoveModule,
  onClearModules,
}) => {
  const active = modules.find((m) => m.id === selectedModuleId) ?? modules[0] ?? null;
  const maxPos = Math.max(8, Math.min(120, Math.round(posRangeM)));
  const swatches = [primaryColor, armorColor, accentColor, ...MODULE_SWATCHES].filter(
    (c, idx, arr) => arr.indexOf(c) === idx,
  );

  return (
    <div className="space-y-3.5 pb-4">
      {/* 1. Deterministic hull generator (seed + class + faction) */}
      <div className="holo-card rounded-[3px] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="font-display text-[10.5px] font-semibold uppercase tracking-[0.14em] text-sky-200">
            Générer une coque
          </div>
          <span className="font-telemetry text-[10px] text-sky-300/75 tabular-nums">
            Graine #{seed}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="space-y-1">
            <span className="block text-[10px] uppercase tracking-[0.12em] text-sky-200/65">
              Faction
            </span>
            <select
              value={factionId}
              onChange={(e) => onChangeFaction(e.target.value as FactionId)}
              aria-label="Faction de la coque"
              className="h-8 w-full rounded-[2px] border border-sky-300/25 bg-[#060f1f] px-2 text-[11.5px] text-sky-50 outline-none focus:border-sky-300/65"
            >
              {FACTION_ORDER.map((id) => (
                <option key={id} value={id}>
                  {ENEMY_FACTIONS[id].label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[10px] uppercase tracking-[0.12em] text-sky-200/65">
              Classe
            </span>
            <select
              value={shipClass}
              onChange={(e) => onChangeShipClass(e.target.value as ShipClassId)}
              aria-label="Classe du vaisseau"
              className="h-8 w-full rounded-[2px] border border-sky-300/25 bg-[#060f1f] px-2 text-[11.5px] text-sky-50 outline-none focus:border-sky-300/65"
            >
              {SHIP_CLASS_ORDER.map((id) => (
                <option key={id} value={id}>
                  {SHIP_CLASSES[id].label}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1">
            <span className="block text-[10px] uppercase tracking-[0.12em] text-sky-200/65">
              Graine
            </span>
            <div className="flex gap-1">
              <input
                type="number"
                min={0}
                max={65535}
                value={seed}
                onChange={(e) =>
                  onChangeSeed(Math.max(0, Math.min(65535, Math.floor(Number(e.target.value) || 0))))
                }
                aria-label="Graine procédurale"
                className="h-8 min-w-0 flex-1 rounded-[2px] border border-sky-300/25 bg-[#060f1f] px-2 font-telemetry text-[11.5px] tabular-nums text-sky-50 outline-none focus:border-sky-300/65"
              />
              <button
                type="button"
                onClick={onRollSeed}
                title="Nouvelle graine"
                aria-label="Tirer une nouvelle graine"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/25 bg-sky-400/10 text-sky-200 hover:border-sky-300/60 hover:text-white"
              >
                <Dices className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onGenerateHull}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[2px] border border-sky-300/60 bg-sky-400/16 text-[11.5px] font-semibold text-sky-50 transition-colors hover:bg-sky-400/28"
        >
          <Wand2 className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
          Générer la coque et les modules de base
        </button>
      </div>

      {/* 2. Add module toolbar */}
      <div className="holo-card rounded-[3px] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="font-display text-[10.5px] font-semibold uppercase tracking-[0.14em] text-sky-200">
            Modules ({modules.length})
          </div>
          {modules.length > 0 && (
            <button
              type="button"
              onClick={onClearModules}
              className="text-[10.5px] text-rose-300/85 hover:text-rose-200"
            >
              Tout retirer
            </button>
          )}
        </div>

        <div className="grid grid-cols-4 gap-1 sm:grid-cols-7">
          {SHIP_MODULE_ORDER.map((kind) => {
            const def = SHIP_MODULE_DEFS[kind];
            return (
              <button
                key={kind}
                type="button"
                onClick={() => onAddModule(kind)}
                title={`Ajouter : ${def.label}`}
                className="flex flex-col items-center justify-center gap-0.5 rounded-[2px] border border-sky-300/20 bg-sky-400/[0.06] px-1 py-1.5 text-[10px] font-medium text-sky-100 transition-colors hover:border-sky-300/55 hover:bg-sky-400/15"
              >
                <span className="flex items-center gap-0.5">
                  <Plus className="h-2.5 w-2.5 text-sky-300" aria-hidden="true" />
                  <span
                    className="h-2 w-2 rounded-[1px]"
                    style={{ backgroundColor: def.defaultColor }}
                    aria-hidden="true"
                  />
                </span>
                <span className="truncate max-w-full">{def.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Module list */}
        {modules.length === 0 ? (
          <div className="border border-dashed border-sky-300/20 px-3 py-3 text-center text-[11px] text-sky-200/60">
            Aucun module ajouté. Choisissez un type ci-dessus ou générez une coque complète.
          </div>
        ) : (
          <div className="max-h-36 overflow-y-auto divide-y divide-sky-300/10 border border-sky-300/14 bg-[#040a16]/60">
            {modules.map((mod) => {
              const isSelected = active?.id === mod.id;
              const def = SHIP_MODULE_DEFS[mod.kind];
              const count = getModuleInstanceCount(mod);
              return (
                <div
                  key={mod.id}
                  onClick={() => onSelectModule(mod.id)}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] transition-colors ${
                    isSelected
                      ? 'bg-sky-400/16 text-sky-50'
                      : 'text-sky-200/80 hover:bg-sky-400/[0.06]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-[1px] border border-white/25"
                      style={{ backgroundColor: mod.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate font-medium">{mod.label}</span>
                    {count === 2 && (
                      <span className="font-telemetry text-[9.5px] text-sky-300/80">×2 sym.</span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-telemetry text-[9.5px] tabular-nums text-sky-200/60">
                      {def.energyMW >= 0 ? `+${def.energyMW}` : def.energyMW} MW
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateModule(mod.id);
                      }}
                      title="Dupliquer"
                      aria-label={`Dupliquer ${mod.label}`}
                      className="p-0.5 text-sky-200/60 hover:text-sky-100"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveModule(mod.id);
                      }}
                      title="Supprimer"
                      aria-label={`Supprimer ${mod.label}`}
                      className="p-0.5 text-sky-200/60 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Active module inspector (position, size, color, symmetry) */}
      {active && (
        <div className="holo-card rounded-[3px] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-3 w-3 shrink-0 rounded-[1px] border border-white/30"
                style={{ backgroundColor: active.color }}
                aria-hidden="true"
              />
              <span className="truncate text-xs font-semibold text-sky-50">
                {active.label}
              </span>
              <span className="font-telemetry text-[10px] text-sky-300/70">
                {SHIP_MODULE_DEFS[active.kind].label}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onUpdateModule(active.id, { mirrorX: !active.mirrorX })}
              className={`rounded-[2px] border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                active.mirrorX
                  ? 'border-sky-300/65 bg-sky-400/18 text-sky-50'
                  : 'border-sky-300/20 bg-transparent text-sky-200/65 hover:text-sky-100'
              }`}
            >
              Symétrie X : {active.mirrorX ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-[0.12em] text-sky-200/60">
                Position
              </div>
              <AxisSlider
                label="X"
                value={active.x}
                min={-maxPos}
                max={maxPos}
                step={0.2}
                onChange={(v) => onUpdateModule(active.id, { x: v })}
              />
              <AxisSlider
                label="Y"
                value={active.y}
                min={-Math.round(maxPos * 0.6)}
                max={Math.round(maxPos * 0.6)}
                step={0.2}
                onChange={(v) => onUpdateModule(active.id, { y: v })}
              />
              <AxisSlider
                label="Z"
                value={active.z}
                min={-maxPos}
                max={maxPos}
                step={0.2}
                onChange={(v) => onUpdateModule(active.id, { z: v })}
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-[0.12em] text-sky-200/60">
                Taille
              </div>
              <AxisSlider
                label="L"
                value={active.sx}
                min={0.4}
                max={20}
                step={0.2}
                onChange={(v) => onUpdateModule(active.id, { sx: v })}
              />
              <AxisSlider
                label="H"
                value={active.sy}
                min={0.4}
                max={20}
                step={0.2}
                onChange={(v) => onUpdateModule(active.id, { sy: v })}
              />
              <AxisSlider
                label="P"
                value={active.sz}
                min={0.4}
                max={24}
                step={0.2}
                onChange={(v) => onUpdateModule(active.id, { sz: v })}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-sky-300/12 pt-2">
            <span className="text-[10px] uppercase tracking-[0.12em] text-sky-200/60">
              Couleur
            </span>
            <input
              type="color"
              value={active.color}
              onChange={(e) => onUpdateModule(active.id, { color: e.target.value })}
              aria-label="Couleur du module"
              className="h-6 w-8 cursor-pointer rounded-[2px] border border-sky-300/30 bg-transparent p-0"
            />
            <div className="flex flex-wrap items-center gap-1">
              {swatches.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onUpdateModule(active.id, { color: hex })}
                  aria-label={`Couleur ${hex}`}
                  className={`h-5 w-5 rounded-[2px] border transition-transform ${
                    active.color.toLowerCase() === hex.toLowerCase()
                      ? 'scale-110 border-white'
                      : 'border-white/25 hover:border-white/70'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
