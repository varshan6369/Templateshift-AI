import React from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  AccuracyMode,
  AiProviderId,
  AiRoutingPreferences,
  AvailableModelInfo,
  FallbackStrategy,
  ProviderHealthSnapshot,
} from '../types/workspace';
import { ALL_PROVIDER_IDS } from '../lib/aiRouter';

const DEFAULT_WRITING_MODELS: AvailableModelInfo[] = [
  { id: 'gemini-3.1-flash-lite', displayName: 'Gemini 3.1 Flash Lite — Ultra Fast Default (Free Tier)', tier: 'free' },
  { id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash Lite — Ultra Fast / Low Cost', tier: 'free' },
  { id: 'gemini-flash-lite-latest', displayName: 'Gemini Flash Lite Latest — Fast Fallback', tier: 'free' },
  { id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash — Balanced Writing', tier: 'free' },
  { id: 'gemini-3-flash-preview', displayName: 'Gemini 3 Flash Preview — Alternative (May Be Slower)', tier: 'free' },
  { id: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen — Alternative Free Tier', tier: 'free' },
  { id: 'gemini-4-argon', displayName: 'Gemini 4 Argon — Higher Accuracy (If on Key)', tier: 'paid' },
  { id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon — Deep Reasoning (If on Key)', tier: 'paid' },
];

const STRATEGY_LABELS: Array<{ id: FallbackStrategy; label: string; hint: string }> = [
  {
    id: 'smart',
    label: 'Smart Health & Latency',
    hint: 'Auto-skips cooling-down or slow providers using live latency and failure rate.',
  },
  {
    id: 'priority',
    label: 'Strict Priority Order',
    hint: 'Tries #1 first and falls back down your list only when an error or quota limit occurs.',
  },
  {
    id: 'cost',
    label: 'Cost-First',
    hint: 'Prefers local/free-tier endpoints before low-cost and standard APIs.',
  },
  {
    id: 'round_robin',
    label: 'Round-Robin',
    hint: 'Spreads requests evenly across all healthy enabled providers.',
  },
];

interface ConnectAIDrawerProps {
  open: boolean;
  onClose: () => void;
  model: string;
  onChangeModel: (model: string) => void;
  availableModels: AvailableModelInfo[];
  accuracyMode: AccuracyMode;
  onChangeAccuracyMode: (mode: AccuracyMode) => void;
  enableSearchGrounding: boolean;
  onToggleSearchGrounding: (enabled: boolean) => void;
  connectionStatus: { state: 'idle' | 'testing' | 'ok' | 'error'; message: string };
  serverKeyConfigured?: boolean | null;
  onTestAndLoadModels: () => Promise<void>;
  onSwitchToNextWorkingModel: () => void;
  routingPreferences: AiRoutingPreferences;
  onChangeRoutingPreferences: (next: AiRoutingPreferences) => void;
  providers: ProviderHealthSnapshot[];
  isTestingProviders: boolean;
  onTestAllProviders: () => Promise<void>;
  onResetProviderHealth: () => Promise<void>;
}

export const ConnectAIDrawer: React.FC<ConnectAIDrawerProps> = ({
  open,
  onClose,
  model,
  onChangeModel,
  availableModels,
  accuracyMode,
  onChangeAccuracyMode,
  enableSearchGrounding,
  onToggleSearchGrounding,
  connectionStatus,
  serverKeyConfigured,
  onTestAndLoadModels,
  onSwitchToNextWorkingModel,
  routingPreferences,
  onChangeRoutingPreferences,
  providers,
  isTestingProviders,
  onTestAllProviders,
  onResetProviderHealth,
}) => {
  if (!open) return null;

  const writingOptions =
    availableModels.length > 0
      ? availableModels.filter((m) => !m.isImageModel)
      : DEFAULT_WRITING_MODELS;

  const ensureCurrentIncluded = writingOptions.some((m) => m.id === model)
    ? writingOptions
    : [{ id: model, displayName: model, tier: 'unknown' as const }, ...writingOptions];

  const providerMap = new Map(providers.map((p) => [p.id, p]));
  const orderedIds: AiProviderId[] = Array.from(
    new Set([...routingPreferences.providerOrder, ...ALL_PROVIDER_IDS])
  );
  const configuredCount = providers.filter((p) => p.configured).length;
  const activeStrategyInfo =
    STRATEGY_LABELS.find((s) => s.id === routingPreferences.strategy) ?? STRATEGY_LABELS[0];

  const moveProvider = (id: AiProviderId, direction: -1 | 1) => {
    const idx = orderedIds.indexOf(id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= orderedIds.length) return;
    const nextOrder = [...orderedIds];
    [nextOrder[idx], nextOrder[swapIdx]] = [nextOrder[swapIdx], nextOrder[idx]];
    onChangeRoutingPreferences({ ...routingPreferences, providerOrder: nextOrder });
  };

  const toggleProviderEnabled = (id: AiProviderId) => {
    const isDisabled = routingPreferences.disabledProviders.includes(id);
    const nextDisabled = isDisabled
      ? routingPreferences.disabledProviders.filter((x) => x !== id)
      : [...routingPreferences.disabledProviders, id];
    onChangeRoutingPreferences({ ...routingPreferences, disabledProviders: nextDisabled });
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-ai-title"
    >
      <div
        className="absolute inset-0 bg-slate-900/30"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="connect-ai-title" className="font-display text-lg font-bold text-slate-900">
              Connect AI &amp; Smart Fallback
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Server-side API providers only — keys stay out of the browser
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Connect AI drawer"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 ts-transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Smart Fallback Strategy */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Activity className="w-4 h-4 text-indigo-700" aria-hidden="true" />
                <span>Smart Fallback Strategy</span>
              </div>
              <span className="text-xs font-medium text-slate-600 tabular-nums">
                {configuredCount} server provider{configuredCount === 1 ? '' : 's'} ready
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Fallback strategy">
              {STRATEGY_LABELS.map((item) => {
                const active = routingPreferences.strategy === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      onChangeRoutingPreferences({ ...routingPreferences, strategy: item.id })
                    }
                    className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-left ts-transition ${
                      active
                        ? 'bg-indigo-700 text-white border-indigo-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{activeStrategyInfo.hint}</p>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onTestAllProviders}
                disabled={isTestingProviders}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 disabled:opacity-60 ts-transition"
              >
                {isTestingProviders ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{isTestingProviders ? 'Probing Providers…' : 'Test All Providers'}</span>
              </button>
              <button
                type="button"
                onClick={onResetProviderHealth}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 ts-transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Health</span>
              </button>
            </div>
          </div>

          {/* Server Providers Priority & Toggles */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Provider Priority &amp; Health
              </h3>
              <span className="text-[11px] text-slate-500">Top = preferred</span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Configure any combination of server secrets in <strong>Settings &gt; Secrets</strong> or your local <code className="px-1 py-0.5 rounded bg-slate-100 font-mono text-[11px]">.env</code> file (see <code className="px-1 py-0.5 rounded bg-slate-100 font-mono text-[11px]">.env.example</code>). No API keys are entered or stored in the browser.
            </p>

            <ul className="space-y-2" aria-label="Configured AI providers and fallback order">
              {orderedIds.map((id, idx) => {
                const p = providerMap.get(id);
                const enabled = !routingPreferences.disabledProviders.includes(id);
                const configured = Boolean(p?.configured);
                const status = p?.status ?? (configured ? 'healthy' : 'unconfigured');

                return (
                  <li
                    key={id}
                    className={`p-3 rounded-xl border flex items-start justify-between gap-3 ${
                      configured && enabled
                        ? 'bg-white border-slate-200'
                        : 'bg-slate-50/80 border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => toggleProviderEnabled(id)}
                        aria-label={`Enable ${p?.displayName || id}`}
                        className="mt-1 w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600 shrink-0"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-900">
                            {idx + 1}. {p?.displayName || id}
                          </span>
                          {status === 'healthy' && configured && (
                            <span className="text-[11px] font-medium text-emerald-700">
                              {p?.avgLatencyMs ? `Healthy · ${p.avgLatencyMs}ms` : 'Ready'}
                            </span>
                          )}
                          {status === 'degraded' && (
                            <span className="text-[11px] font-medium text-amber-700">
                              Degraded{p?.lastErrorKind ? ` (${p.lastErrorKind})` : ''}
                            </span>
                          )}
                          {status === 'cooldown' && (
                            <span className="text-[11px] font-medium text-red-700 tabular-nums">
                              Cooldown · {p?.cooldownRemainingSec ?? 0}s
                            </span>
                          )}
                          {!configured && (
                            <span className="text-[11px] text-slate-500">Not configured</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono truncate">
                          {p?.envHint || id.toUpperCase()}
                          {p?.defaultModel ? ` · ${p.defaultModel}` : ''}
                          {p?.baseUrlHint ? ` · ${p.baseUrlHint}` : ''}
                          {p && p.keyCount > 1 ? ` · ${p.keyCount} keys` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveProvider(id, -1)}
                        disabled={idx === 0}
                        aria-label={`Move ${p?.displayName || id} up`}
                        className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveProvider(id, 1)}
                        disabled={idx === orderedIds.length - 1}
                        aria-label={`Move ${p?.displayName || id} down`}
                        className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Gemini Connection & Writing Model Picker */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-indigo-700" />
                <span>Gemini Model Catalog</span>
              </div>
              {connectionStatus.state === 'ok' ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Connected</span>
                </span>
              ) : connectionStatus.state === 'error' || serverKeyConfigured === false ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>{serverKeyConfigured === false ? 'Key Needed' : 'Check Needed'}</span>
                </span>
              ) : (
                <span className="text-xs text-slate-500">
                  {serverKeyConfigured ? 'Key detected' : 'Not tested yet'}
                </span>
              )}
            </div>

            {connectionStatus.state === 'error' && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                <p>{connectionStatus.message}</p>
                <button
                  type="button"
                  onClick={onSwitchToNextWorkingModel}
                  className="text-xs font-semibold text-indigo-800 hover:underline"
                >
                  Switch to next available Gemini model
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="drawer-writing-model" className="block text-xs font-semibold text-slate-800">
                Preferred Gemini Writing Model
              </label>
              <select
                id="drawer-writing-model"
                value={model}
                onChange={(e) => onChangeModel(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/25 focus:border-indigo-600"
              >
                {ensureCurrentIncluded.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={onTestAndLoadModels}
              disabled={connectionStatus.state === 'testing'}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-60 ts-transition"
            >
              {connectionStatus.state === 'testing' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>
                {connectionStatus.state === 'testing'
                  ? 'Testing & Loading Gemini Models…'
                  : 'Refresh Gemini Models'}
              </span>
            </button>
          </div>

          {/* Accuracy Mode Toggle */}
          <div className="space-y-2">
            <span className="block text-sm font-semibold text-slate-900">Accuracy Level</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeAccuracyMode('balanced')}
                className={`py-2 text-xs font-medium rounded-md ts-transition ${
                  accuracyMode === 'balanced'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Balanced (Faster)
              </button>
              <button
                type="button"
                onClick={() => onChangeAccuracyMode('high_precision')}
                className={`py-2 text-xs font-medium rounded-md ts-transition ${
                  accuracyMode === 'high_precision'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                High Precision
              </button>
            </div>
            <p className="text-xs text-slate-500">
              High Precision increases reasoning depth when structuring evidence notes and cleaning old-topic terms.
            </p>
          </div>

          {/* Google Search Grounding Toggle */}
          <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50 ts-transition">
            <input
              type="checkbox"
              checked={enableSearchGrounding}
              onChange={(e) => onToggleSearchGrounding(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
            />
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Globe className="w-4 h-4 text-indigo-700" />
                <span>Auto-Verify with Google Search</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Uses Gemini Google Search grounding when available. Non-Gemini fallback providers automatically run without web search.
              </p>
            </div>
          </label>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 ts-transition"
          >
            Done
          </button>
        </div>
      </aside>
    </div>
  );
};
