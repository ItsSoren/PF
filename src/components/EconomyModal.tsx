import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Factory,
  LifeBuoy,
  Pickaxe,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Store,
  X,
} from 'lucide-react';
import {
  checkCombatReserve,
  ECONOMY_CONFIG,
  ECONOMY_RESOURCE_LABELS,
  getResourceAmount,
  getSectorMarketQuotes,
  getStorageSummary,
  isShipPilotable,
  needsRescueCorvette,
  RAW_RESOURCE_ORDER,
  REFINED_RESOURCE_ORDER,
  REFINERY_RECIPES,
} from '../engine/economyConfig';
import type { ResourceKey } from '../engine/gameProgression';
import type { GameState } from '../engine/gameState';

type EconomyTab = 'refinery' | 'market' | 'reserve';

interface EconomyModalProps {
  open: boolean;
  gameState: GameState;
  sectorKey: string;
  systemName: string;
  inCombat?: boolean;
  feedback?: { tone: 'ok' | 'error'; text: string } | null;
  onClearFeedback: () => void;
  onClose: () => void;
  onExtract: () => void;
  onRefine: (recipeId: string, batches: number) => void;
  onBuyResource: (key: ResourceKey, qty: number) => void;
  onSellResource: (key: ResourceKey, qty: number) => void;
  onClaimRescueCorvette: () => void;
  onOpenRepairBay: () => void;
}

const TRADE_QUANTITIES = [1, 5, 10, 25] as const;

export const EconomyModal: React.FC<EconomyModalProps> = ({
  open,
  gameState,
  sectorKey,
  systemName,
  inCombat = false,
  feedback = null,
  onClearFeedback,
  onClose,
  onExtract,
  onRefine,
  onBuyResource,
  onSellResource,
  onClaimRescueCorvette,
  onOpenRepairBay,
}) => {
  const [tab, setTab] = useState<EconomyTab>('refinery');
  const [tradeQty, setTradeQty] = useState<number>(5);

  const cargo = gameState.resources;
  const storage = useMemo(() => getStorageSummary(cargo, gameState), [cargo, gameState]);
  const reserve = useMemo(() => checkCombatReserve(cargo), [cargo]);
  const quotes = useMemo(
    () =>
      getSectorMarketQuotes(
        sectorKey,
        gameState.sectors.universeSeed,
        gameState.sectors.marketStockDeltaBySector,
      ),
    [sectorKey, gameState.sectors.universeSeed, gameState.sectors.marketStockDeltaBySector],
  );
  const pilotableCount = useMemo(
    () => gameState.fleet.ships.filter((s) => isShipPilotable(s)).length,
    [gameState.fleet.ships],
  );
  const rescueAvailable = useMemo(() => needsRescueCorvette(gameState), [gameState]);

  if (!open) return null;

  const credits = getResourceAmount(cargo, 'credits');
  const fillPct = Math.round(storage.fillRatio * 100);

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#02050c]/88 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Raffinerie et Marché"
    >
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-[3px] border border-sky-300/35 bg-[#050b17] text-slate-100 shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-[#040914] px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold tracking-[0.1em] text-sky-50 sm:text-base">
              Économie · Extraction, Raffinerie &amp; Marché
            </h2>
            <p className="truncate text-[11px] text-slate-400">
              Secteur : <span className="text-sky-200">{systemName || sectorKey || 'Origine'}</span>{' '}
              · Crédits :{' '}
              <span className="font-telemetry font-semibold text-emerald-300 tabular-nums">
                {credits.toLocaleString('fr-FR')} Cr
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[2px] border border-slate-700 text-slate-300 hover:border-sky-300/50 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Persistent storage & combat reserve summary strip */}
        <div className="grid shrink-0 grid-cols-1 gap-3 border-b border-slate-800 bg-slate-950/60 px-4 py-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] tabular-nums">
              <span className="uppercase tracking-[0.12em] text-slate-400">Soute limitée</span>
              <span className={storage.isFull ? 'font-semibold text-rose-300' : 'text-sky-100'}>
                {storage.used} / {storage.capacity} ({fillPct} %)
              </span>
            </div>
            <div className="h-[5px] w-full bg-slate-800">
              <div
                className={`h-full transition-all ${
                  storage.fillRatio >= 0.95
                    ? 'bg-rose-400'
                    : storage.fillRatio >= 0.78
                      ? 'bg-amber-400'
                      : 'bg-sky-400'
                }`}
                style={{ width: `${Math.min(100, fillPct)}%` }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              {reserve.ok ? (
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              )}
              <span className={reserve.ok ? 'text-emerald-200' : 'text-amber-200'}>
                {reserve.ok ? 'Réserve combat prête' : 'Réserve combat incomplète'}
              </span>
            </div>
            <div className="flex items-center gap-2 font-telemetry tabular-nums text-[10.5px]">
              <span className={getResourceAmount(cargo, 'carburant') >= (reserve.required.carburant ?? 0) ? 'text-amber-200' : 'text-rose-300'}>
                Crb {getResourceAmount(cargo, 'carburant')}/{reserve.required.carburant}
              </span>
              <span className={getResourceAmount(cargo, 'alliages') >= (reserve.required.alliages ?? 0) ? 'text-slate-200' : 'text-rose-300'}>
                All {getResourceAmount(cargo, 'alliages')}/{reserve.required.alliages}
              </span>
              <span className={getResourceAmount(cargo, 'composants') >= (reserve.required.composants ?? 0) ? 'text-sky-200' : 'text-rose-300'}>
                Cmp {getResourceAmount(cargo, 'composants')}/{reserve.required.composants}
              </span>
            </div>
          </div>
        </div>

        {/* Feedback banner */}
        {feedback && (
          <div
            className={`flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 text-xs ${
              feedback.tone === 'ok'
                ? 'border-emerald-500/35 bg-emerald-950/35 text-emerald-100'
                : 'border-rose-500/35 bg-rose-950/35 text-rose-100'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={onClearFeedback}
              className="text-[11px] opacity-75 hover:opacity-100"
            >
              Fermer
            </button>
          </div>
        )}

        {/* Tabs */}
        <div className="grid shrink-0 grid-cols-3 border-b border-slate-800 bg-[#040a16]">
          <button
            type="button"
            onClick={() => setTab('refinery')}
            className={`flex min-h-[42px] items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
              tab === 'refinery'
                ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Factory className="h-3.5 w-3.5" aria-hidden="true" />
            Raffinerie &amp; Extraction
          </button>
          <button
            type="button"
            onClick={() => setTab('market')}
            className={`flex min-h-[42px] items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
              tab === 'market'
                ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Store className="h-3.5 w-3.5" aria-hidden="true" />
            Marché du secteur
          </button>
          <button
            type="button"
            onClick={() => setTab('reserve')}
            className={`flex min-h-[42px] items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
              tab === 'reserve'
                ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />
            Réserve &amp; Secours
          </button>
        </div>

        {/* Body */}
        <div className="astraea-scroll min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'refinery' && (
            <>
              {/* Stock overview: Raw vs Refined */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="border border-slate-800 bg-slate-900/50 p-3 space-y-2">
                  <div className="text-[10.5px] uppercase tracking-[0.14em] text-slate-400">
                    Matières brutes
                  </div>
                  <div className="grid grid-cols-3 gap-2 font-telemetry tabular-nums">
                    {RAW_RESOURCE_ORDER.map((k) => {
                      const m = ECONOMY_RESOURCE_LABELS[k];
                      return (
                        <div key={k} className="border border-slate-800 bg-slate-950/60 px-2.5 py-2">
                          <div className="text-[10px]" style={{ color: m.color }}>
                            {m.label}
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-white">
                            {getResourceAmount(cargo, k)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border border-slate-800 bg-slate-900/50 p-3 space-y-2">
                  <div className="text-[10.5px] uppercase tracking-[0.14em] text-slate-400">
                    Ressources transformées
                  </div>
                  <div className="grid grid-cols-3 gap-2 font-telemetry tabular-nums">
                    {REFINED_RESOURCE_ORDER.map((k) => {
                      const m = ECONOMY_RESOURCE_LABELS[k];
                      return (
                        <div key={k} className="border border-slate-800 bg-slate-950/60 px-2.5 py-2">
                          <div className="text-[10px]" style={{ color: m.color }}>
                            {m.label}
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-white">
                            {getResourceAmount(cargo, k)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Sector Extraction */}
              <div className="flex flex-wrap items-center justify-between gap-3 border border-sky-300/28 bg-sky-950/25 px-4 py-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-sky-100">
                    <Pickaxe className="h-4 w-4 text-sky-300" aria-hidden="true" />
                    Extraction minière en secteur
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Récolte déterministe de métaux, cristaux et gaz bruts ({ECONOMY_CONFIG.extraction.fuelCostPerRun} carburant pour plein rendement ; mode économie gratuit si à sec).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={storage.isFull}
                  onClick={onExtract}
                  className="shrink-0 rounded-[2px] border border-sky-300/65 bg-sky-400/18 px-3.5 py-2 text-xs font-semibold text-sky-50 hover:bg-sky-400/28 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500"
                >
                  {storage.isFull ? 'Soute pleine' : 'Extraire'}
                </button>
              </div>

              {/* Refinery Recipes */}
              <div className="space-y-2.5">
                <div className="text-[10.5px] uppercase tracking-[0.14em] text-slate-400">
                  Transformation (raffinerie du bord)
                </div>
                <div className="grid grid-cols-1 gap-2.5">
                  {REFINERY_RECIPES.map((recipe) => {
                    const inMeta = ECONOMY_RESOURCE_LABELS[recipe.inputKey];
                    const outMeta = ECONOMY_RESOURCE_LABELS[recipe.outputKey];
                    const haveIn = getResourceAmount(cargo, recipe.inputKey);
                    const can1 = haveIn >= recipe.inputQty && credits >= recipe.creditsCost;
                    const can5 = haveIn >= recipe.inputQty * 5 && credits >= recipe.creditsCost * 5;
                    return (
                      <div
                        key={recipe.id}
                        className="flex flex-wrap items-center justify-between gap-3 border border-slate-800 bg-slate-900/55 px-3.5 py-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                            <span>{recipe.label}</span>
                            <span className="flex items-center gap-1 font-telemetry text-[11px] font-normal tabular-nums text-slate-300">
                              <span style={{ color: inMeta.color }}>
                                {recipe.inputQty} {inMeta.short}
                              </span>
                              <span>+ {recipe.creditsCost} Cr</span>
                              <ArrowRight className="h-3 w-3 text-slate-500" aria-hidden="true" />
                              <span style={{ color: outMeta.color }} className="font-semibold">
                                {recipe.outputQty} {outMeta.short}
                              </span>
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400">{recipe.description}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!can1}
                            onClick={() => onRefine(recipe.id, 1)}
                            className="rounded-[2px] border border-sky-300/55 bg-sky-400/14 px-3 py-1.5 text-[11px] font-semibold text-sky-50 hover:bg-sky-400/24 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500"
                          >
                            ×1
                          </button>
                          <button
                            type="button"
                            disabled={!can5}
                            onClick={() => onRefine(recipe.id, 5)}
                            className="rounded-[2px] border border-sky-300/45 bg-sky-400/10 px-3 py-1.5 text-[11px] font-semibold text-sky-100 hover:bg-sky-400/20 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500"
                          >
                            ×5
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'market' && (
            <div className="space-y-3">
              {inCombat && (
                <div className="rounded-[2px] border border-rose-400/55 bg-rose-500/15 px-3 py-2 text-[11px] font-medium text-rose-100">
                  Combat actif : les transactions du marché sont verrouillées jusqu’à la fin de l’alerte.
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-slate-300">
                  Les cours et stocks varient selon le secteur visité. Acheter consomme de la soute, vendre libère de la place.
                </div>
                <div className="flex items-center gap-1">
                  <span className="mr-1 text-[10.5px] text-slate-400">Qté</span>
                  {TRADE_QUANTITIES.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setTradeQty(q)}
                      className={`rounded-[2px] border px-2 py-1 font-telemetry text-[11px] tabular-nums ${
                        tradeQty === q
                          ? 'border-sky-300/65 bg-sky-400/20 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-slate-800 border border-slate-800 bg-slate-950/60">
                {quotes.map((q) => {
                  const have = getResourceAmount(cargo, q.key);
                  const totalBuy = q.buyPrice * tradeQty;
                  const totalSell = q.sellPrice * tradeQty;
                  const canBuy = !inCombat && q.stock >= tradeQty && credits >= totalBuy && storage.free >= tradeQty;
                  const canSell = !inCombat && have >= tradeQty;
                  const trendColor =
                    q.trend === 'shortage'
                      ? 'text-rose-300'
                      : q.trend === 'high'
                        ? 'text-amber-300'
                        : q.trend === 'surplus'
                          ? 'text-emerald-300'
                          : 'text-slate-400';
                  return (
                    <div
                      key={q.key}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                    >
                      <div className="flex min-w-[160px] flex-1 items-center gap-2.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-[1px]"
                          style={{ backgroundColor: q.color }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-white">{q.label}</span>
                            <span className={`text-[10px] ${trendColor}`}>
                              {q.trendLabel} ({Math.round(q.multiplier * 100)} %)
                            </span>
                          </div>
                          <div className="font-telemetry text-[10.5px] tabular-nums text-slate-400">
                            En soute : <span className="text-slate-200">{have}</span> · Stock :{' '}
                            <span className={q.stock <= 0 ? 'text-rose-300 font-semibold' : 'text-sky-200'}>
                              {q.stock}
                            </span>{' '}
                            · Achat {q.buyPrice} Cr · Vente {q.sellPrice} Cr
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 font-telemetry tabular-nums">
                        <button
                          type="button"
                          disabled={!canBuy}
                          onClick={() => onBuyResource(q.key, tradeQty)}
                          className="flex items-center gap-1 rounded-[2px] border border-emerald-400/50 bg-emerald-500/14 px-2.5 py-1.5 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/24 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500"
                        >
                          <ShoppingCart className="h-3 w-3" aria-hidden="true" />
                          +{tradeQty} ({totalBuy} Cr)
                        </button>
                        <button
                          type="button"
                          disabled={!canSell}
                          onClick={() => onSellResource(q.key, tradeQty)}
                          className="rounded-[2px] border border-amber-400/50 bg-amber-500/14 px-2.5 py-1.5 text-[11px] font-medium text-amber-100 hover:bg-amber-500/24 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500"
                        >
                          -{tradeQty} (+{totalSell} Cr)
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'reserve' && (
            <div className="space-y-3.5">
              <div className="border border-slate-800 bg-slate-900/55 p-3.5 space-y-2">
                <div className="text-xs font-semibold text-white">
                  Réserve exigée avant d’engager un combat
                </div>
                <p className="text-[11px] leading-relaxed text-slate-300">
                  Lancer une opération offensive demande une réserve minimale de carburant et de pièces de réparation. Si des ennemis vous attaquent, la défense reste toujours possible sans blocage.
                </p>
                <div className="grid grid-cols-3 gap-2 pt-1 font-telemetry tabular-nums">
                  {(['carburant', 'alliages', 'composants'] as const).map((k) => {
                    const need = ECONOMY_CONFIG.combatReserve[k] ?? 0;
                    const have = getResourceAmount(cargo, k);
                    const ok = have >= need;
                    const meta = ECONOMY_RESOURCE_LABELS[k];
                    return (
                      <div
                        key={k}
                        className={`border px-3 py-2 ${
                          ok
                            ? 'border-emerald-400/35 bg-emerald-950/20'
                            : 'border-rose-400/45 bg-rose-950/25'
                        }`}
                      >
                        <div className="text-[10.5px]" style={{ color: meta.color }}>
                          {meta.label}
                        </div>
                        <div className={`mt-0.5 text-sm font-semibold ${ok ? 'text-emerald-200' : 'text-rose-200'}`}>
                          {have} / {need}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className={`text-[11px] ${reserve.ok ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {reserve.summary}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenRepairBay}
                    className="rounded-[2px] border border-sky-300/45 bg-sky-400/12 px-3 py-1.5 text-[11px] font-medium text-sky-100 hover:bg-sky-400/22"
                  >
                    Ouvrir l’atelier de réparations
                  </button>
                </div>
              </div>

              <div className="border border-slate-800 bg-slate-900/55 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <LifeBuoy className="h-4 w-4 text-sky-300" aria-hidden="true" />
                    Corvette de secours garantie
                  </div>
                  <span className="font-telemetry text-[11px] tabular-nums text-slate-300">
                    Vaisseaux pilotables : {pilotableCount}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300">
                  Si toute votre flotte est hors d’état de voler (épaves ou croiseurs immobilisés à 0 %), le commandement rebelle délivre gratuitement la <strong className="text-sky-200">{ECONOMY_CONFIG.rescueCorvette.name}</strong> avec une réserve minimale.
                </p>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-400">
                    {rescueAvailable
                      ? 'Aucun vaisseau pilotable : la corvette de secours peut être réclamée.'
                      : 'Votre flotte dispose encore d’au moins un vaisseau opérationnel.'}
                  </span>
                  <button
                    type="button"
                    disabled={!rescueAvailable}
                    onClick={onClaimRescueCorvette}
                    className="shrink-0 rounded-[2px] border border-sky-300/60 bg-sky-400/18 px-3 py-1.5 text-[11px] font-semibold text-sky-50 hover:bg-sky-400/28 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500"
                  >
                    Réclamer la corvette
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
