import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Cpu,
  Gauge,
  RefreshCw,
  Terminal as TerminalIcon,
  Timer,
  Wrench,
} from 'lucide-react';
import {
  getHarnessStatus,
  getHarnessTelemetry,
  type HarnessStatusResponse,
  type HarnessTelemetry,
  type HarnessTurn,
} from '../client/api.js';

// The Harness surface reports what the runtime actually did.
//
// It is not a chat: every number here comes from the AG-UI event stream that
// the agent loop already emits (src/server/dot-agent.ts) and is aggregated by
// src/server/harness-telemetry.ts. Nothing is estimated. In particular token
// counts are absent on purpose — the provider stream does not expose them, and
// a made-up number would be worse than no number.

function ms(value: number | undefined): string {
  if (value === undefined) return '—';
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)}s`;
  return `${Math.floor(value / 60_000)}m ${Math.round((value % 60_000) / 1000)}s`;
}

function clock(timestamp: number): string {
  if (!timestamp) return '—';
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const STATUS_LABEL: Record<HarnessTurn['status'], string> = {
  running: 'Running',
  done: 'Completed',
  failed: 'Failed',
};

function TurnRow({ turn, index }: { turn: HarnessTurn; index: number }) {
  const [open, setOpen] = useState(false);
  const used = turn.stepBudget > 0 ? turn.steps / turn.stepBudget : 0;
  const pressure = used >= 0.9 ? 'is-critical' : used >= 0.6 ? 'is-warm' : '';
  const failedCalls = turn.toolCalls.filter((call) => call.status === 'failed').length;

  return (
    <div className={`rt-turn ${open ? 'is-open' : ''}`}>
      <button type="button" className="rt-turn-head" onClick={() => setOpen(!open)}>
        <span className="rt-turn-caret">
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
        <span className="rt-turn-index">#{index + 1}</span>
        <span className="rt-turn-agent">
          <strong>{turn.agentName || turn.agentId}</strong>
          <em>
            {turn.provider ?? '—'} · {turn.model ?? '—'}
          </em>
        </span>
        <span className={`rt-pill is-${turn.status}`}>{STATUS_LABEL[turn.status]}</span>
        <span className="rt-turn-steps">
          <span className="rt-steps-label">
            {turn.steps}/{turn.stepBudget} steps
          </span>
          <span className={`rt-steps-bar ${pressure}`}>
            <i style={{ width: `${Math.min(100, used * 100)}%` }} />
          </span>
        </span>
        <span className="rt-turn-tools">
          {turn.toolCalls.length} tool{turn.toolCalls.length === 1 ? '' : 's'}
          {failedCalls > 0 && <b className="is-bad"> ({failedCalls} failed)</b>}
        </span>
        <span className="rt-turn-time">{ms(turn.durationMs)}</span>
      </button>

      {open && (
        <div className="rt-turn-body">
          <div className="rt-turn-meta">
            <span>
              <Timer size={11} /> started {clock(turn.startedAt)}
            </span>
            <span>
              <TerminalIcon size={11} /> {turn.replyChars.toLocaleString()} chars written
            </span>
            {turn.timedOut && (
              <span className="is-bad">
                <AlertTriangle size={11} /> hit the wall-clock limit
              </span>
            )}
            {turn.threadId && <span className="rt-mono">{turn.threadId.slice(0, 8)}</span>}
          </div>

          {turn.error && <p className="rt-turn-error">{turn.error}</p>}

          {turn.toolCalls.length === 0 ? (
            <p className="rt-empty-line">No tools were called in this turn.</p>
          ) : (
            <ul className="rt-calls">
              {turn.toolCalls.map((call, position) => (
                <li key={`${call.id}-${position}`} className={`is-${call.status}`}>
                  <span className="rt-call-name">{call.name}</span>
                  {call.summary && <span className="rt-call-summary">{call.summary}</span>}
                  <span className="rt-call-time">{ms(call.durationMs)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function HarnessPanel() {
  const [telemetry, setTelemetry] = useState<HarnessTelemetry | null>(null);
  const [status, setStatus] = useState<HarnessStatusResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [paused, setPaused] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const [next, health] = await Promise.all([
        getHarnessTelemetry(),
        getHarnessStatus().catch(() => null),
      ]);
      setTelemetry(next);
      if (health) setStatus(health);
      setError('');
      setLastRefresh(Date.now());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not read the runtime.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(timer);
  }, [paused, refresh]);

  const turns = telemetry?.turns ?? [];
  const totals = telemetry?.totals;
  const tools = useMemo(
    () => [...(telemetry?.tools ?? [])].sort((a, b) => b.calls - a.calls),
    [telemetry],
  );

  const stepsUsed = totals?.steps ?? 0;
  const stepCeiling = turns.reduce((sum, turn) => sum + turn.stepBudget, 0);
  const utilisation = stepCeiling > 0 ? stepsUsed / stepCeiling : 0;
  const busiest = tools[0];
  const failures = tools.reduce((sum, tool) => sum + tool.failures, 0);

  return (
    <div className="runtime">
      <header className="runtime-head">
        <div>
          <h1>Harness</h1>
          <p>
            How every request was actually processed: the loop's steps against its
            budget, which tools ran, and how long each turn took.
          </p>
        </div>
        <div className="runtime-head-actions">
          <button
            type="button"
            className={`runtime-live${paused ? '' : ' is-on'}`}
            onClick={() => setPaused(!paused)}
          >
            <CircleDot size={12} />
            {paused ? 'Paused' : 'Live'}
          </button>
          <button type="button" className="runtime-refresh" onClick={() => void refresh()}>
            <RefreshCw size={13} />
            Refresh
          </button>
        </div>
      </header>

      {error && (
        <div className="runtime-banner is-error">
          <AlertTriangle size={13} /> {error}
        </div>
      )}

      {loading && !telemetry && <p className="runtime-loading">Reading the runtime…</p>}

      {telemetry && totals && totals.turns === 0 && (
        <div className="runtime-banner">
          <Activity size={13} />
          No requests yet. Send a message and the loop's steps, tools and timings
          appear here as they happen.
        </div>
      )}

      <section className="runtime-stats">
        <article>
          <span className="runtime-stat-label">
            <Activity size={11} /> Turns
          </span>
          <strong>{totals?.turns ?? 0}</strong>
          <em>
            {totals?.running ?? 0} running · {totals?.failed ?? 0} failed
          </em>
        </article>
        <article>
          <span className="runtime-stat-label">
            <Gauge size={11} /> Step budget used
          </span>
          <strong>{Math.round(utilisation * 100)}%</strong>
          <em>
            {stepsUsed} of {stepCeiling || 0} steps
          </em>
        </article>
        <article>
          <span className="runtime-stat-label">
            <Wrench size={11} /> Tool calls
          </span>
          <strong>{totals?.toolCalls ?? 0}</strong>
          <em>{failures === 0 ? 'no failures' : `${failures} failed`}</em>
        </article>
        <article>
          <span className="runtime-stat-label">
            <Timer size={11} /> Slowest turn
          </span>
          <strong>{ms(totals?.slowestMs)}</strong>
          <em>median {ms(totals?.avgDurationMs)}</em>
        </article>
        <article>
          <span className="runtime-stat-label">
            <Cpu size={11} /> Busiest tool
          </span>
          <strong className="is-name">{busiest ? busiest.name : '—'}</strong>
          <em>{busiest ? `${busiest.calls} calls` : 'nothing called yet'}</em>
        </article>
        <article>
          <span className="runtime-stat-label">
            <TerminalIcon size={11} /> Reply volume
          </span>
          <strong>{((totals?.replyChars ?? 0) / 1000).toFixed(1)}k</strong>
          <em>characters streamed</em>
        </article>
      </section>

      <div className="runtime-columns">
        <section className="runtime-turns">
          <h2>
            Requests <span>{turns.length ? `${turns.length} recent` : ''}</span>
          </h2>
          {turns.length === 0 ? (
            <p className="runtime-empty">
              Each turn appears here with the steps it took and the tools it reached
              for.
            </p>
          ) : (
            <div className="runtime-turn-list">
              {turns
                .slice()
                .reverse()
                .map((turn, index) => (
                  <TurnRow key={turn.id} turn={turn} index={turns.length - index - 1} />
                ))}
            </div>
          )}
        </section>

        <section className="runtime-tools">
          <h2>
            Tools <span>{tools.length ? `by call volume` : ''}</span>
          </h2>
          {tools.length === 0 ? (
            <p className="runtime-empty">
              Tool usage appears once the model calls one.
            </p>
          ) : (
            <ul className="runtime-tool-list">
              {tools.map((tool) => {
                const share = busiest && busiest.calls > 0 ? tool.calls / busiest.calls : 0;
                return (
                  <li key={tool.name}>
                    <div className="runtime-tool-row">
                      <span className="runtime-tool-name">{tool.name}</span>
                      <span className="runtime-tool-count">{tool.calls}</span>
                    </div>
                    <span className="runtime-tool-bar">
                      <i style={{ width: `${Math.max(4, share * 100)}%` }} />
                    </span>
                    <span className="runtime-tool-meta">
                      {tool.timed > 0 ? `avg ${ms(tool.totalMs / tool.timed)}` : 'no timing'}
                      {tool.failures > 0 && (
                        <b className="is-bad"> · {tool.failures} failed</b>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <footer className="runtime-foot">
        <span>
          <Check size={11} /> Measured from the agent loop's event stream
        </span>
        <span>Updated {lastRefresh ? clock(lastRefresh) : '—'}</span>
        <span>
          Engine: {status?.engine ?? 'native'} · {status?.running ? 'ready' : 'idle'}
        </span>
        <span className="runtime-foot-note">
          Token counts are not reported: the provider stream does not expose them,
          and an estimate would not be honest.
        </span>
      </footer>
    </div>
  );
}
