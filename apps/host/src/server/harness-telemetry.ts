// Harness telemetry: what the model runtime actually does on every turn.
//
// The Harness surface used to be a second chat window, which was the wrong
// thing to show: the harness IS the runtime between the owner's request and
// the model's answer. This module records the observable facts of each turn —
// which provider/model was asked, how long it took, how many agent-loop
// iterations it burned against its budget, which tools it called and how each
// one ended — so the surface can report real activity instead of a transcript.
//
// Everything here is measured from AG-UI events and provider metadata. Nothing
// is estimated: if a number cannot be observed it is simply absent.

import { EventType } from '@ag-ui/core';

/** One tool invocation inside a turn. */
export interface HarnessToolCall {
  id: string;
  name: string;
  /** Milliseconds between TOOL_CALL_START and TOOL_CALL_END/RESULT. */
  durationMs?: number;
  /** 'ok' when a result came back, 'failed' when the run errored mid-call. */
  status: 'running' | 'ok' | 'failed';
  /** First line of the tool result, for a one-line summary. */
  summary?: string;
  /** Wall-clock start, used to compute durationMs when the call ends. */
  startedAt?: number;
}

/** One model turn: a single request the owner made. */
export interface HarnessTurn {
  id: string;
  agentId: string;
  agentName: string;
  threadId?: string;
  provider?: string;
  model?: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  /** 'running' until RUN_FINISHED or RUN_ERROR. */
  status: 'running' | 'done' | 'failed';
  /** Agent-loop iterations consumed, counted by STEP_STARTED events. */
  steps: number;
  /** Iteration ceiling configured for this turn. */
  stepBudget: number;
  toolCalls: HarnessToolCall[];
  /** Characters streamed back; a real measure of answer size. */
  replyChars: number;
  /** True when the turn hit its wall-clock limit. */
  timedOut: boolean;
  error?: string;
}

const MAX_TURNS = 60;
const turns: HarnessTurn[] = [];
const byId = new Map<string, HarnessTurn>();

function publish() {
  // Bounded, newest first: a long-running app must not grow this forever.
  if (turns.length > MAX_TURNS) {
    for (const dropped of turns.splice(MAX_TURNS)) byId.delete(dropped.id);
  }
}

export function beginTurn(input: {
  id: string;
  agentId: string;
  agentName: string;
  threadId?: string;
  provider?: string;
  model?: string;
  stepBudget: number;
}): HarnessTurn {
  const turn: HarnessTurn = {
    ...input,
    startedAt: Date.now(),
    status: 'running',
    steps: 0,
    toolCalls: [],
    replyChars: 0,
    timedOut: false,
  };
  turns.unshift(turn);
  byId.set(turn.id, turn);
  publish();
  return turn;
}

/** Records one AG-UI event against a turn. */
export function recordTurnEvent(turn: HarnessTurn, event: {
  type: string;
  toolCallId?: string;
  toolCallName?: string;
  content?: string;
  delta?: string;
  message?: string;
}) {
  if (!byId.has(turn.id)) return;

  if (event.type === EventType.STEP_STARTED) {
    turn.steps += 1;
    return;
  }

  if (event.type === EventType.TOOL_CALL_START && event.toolCallName) {
    turn.toolCalls.push({
      id: String(event.toolCallId ?? `call_${turn.toolCalls.length}`),
      name: event.toolCallName,
      status: 'running',
      startedAt: Date.now(),
    });
    return;
  }

  if (event.type === EventType.TOOL_CALL_END || event.type === EventType.TOOL_CALL_RESULT) {
    const id = String(event.toolCallId ?? '');
    const call = turn.toolCalls.find((entry) => entry.id === id);
    if (!call) return;
    call.status = 'ok';
    if (typeof call.startedAt === 'number') {
      call.durationMs = Date.now() - call.startedAt;
    }
    if (typeof event.content === 'string' && event.content.trim()) {
      const firstLine = event.content.trim().split('\n')[0] ?? '';
      call.summary = firstLine.slice(0, 160);
    }
    return;
  }

  if (
    (event.type === EventType.TEXT_MESSAGE_CHUNK ||
      event.type === EventType.TEXT_MESSAGE_CONTENT) &&
    typeof event.delta === 'string'
  ) {
    turn.replyChars += event.delta.length;
    return;
  }

  if (event.type === EventType.RUN_FINISHED) {
    finishTurn(turn, 'done');
    return;
  }

  if (event.type === EventType.RUN_ERROR) {
    turn.error = event.message ? String(event.message).slice(0, 300) : undefined;
    finishTurn(turn, 'failed');
  }
}

export function finishTurn(turn: HarnessTurn, status: 'done' | 'failed') {
  if (!byId.has(turn.id) || turn.status !== 'running') return;
  turn.status = status;
  turn.endedAt = Date.now();
  turn.durationMs = turn.endedAt - turn.startedAt;
  // Any call still running when the turn ended never returned.
  for (const call of turn.toolCalls) {
    if (call.status === 'running') call.status = status === 'failed' ? 'failed' : 'ok';
  }
}

export function markTurnTimedOut(turn: HarnessTurn) {
  turn.timedOut = true;
  finishTurn(turn, 'failed');
  if (!turn.error) turn.error = 'Turn reached its wall-clock limit.';
}

/** Records the iteration ceiling the loop will actually enforce. */
export function setStepBudget(turn: HarnessTurn | null | undefined, budget: number) {
  if (turn) turn.stepBudget = budget;
}

/** Newest-first snapshot for the Harness surface. */
export function getHarnessTelemetry() {
  const finished = turns.filter((turn) => turn.status !== 'running');
  const durations = finished
    .map((turn) => turn.durationMs)
    .filter((value): value is number => typeof value === 'number');

  // Aggregate the same observable facts per tool, so the surface can show
  // which tools the runtime actually leans on rather than a static list.
  const toolStats = new Map<
    string,
    { name: string; calls: number; failures: number; totalMs: number; timed: number }
  >();
  for (const turn of turns) {
    for (const call of turn.toolCalls) {
      const entry =
        toolStats.get(call.name) ??
        { name: call.name, calls: 0, failures: 0, totalMs: 0, timed: 0 };
      entry.calls += 1;
      if (call.status === 'failed') entry.failures += 1;
      if (typeof call.durationMs === 'number') {
        entry.totalMs += call.durationMs;
        entry.timed += 1;
      }
      toolStats.set(call.name, entry);
    }
  }

  return {
    turns,
    totals: {
      turns: turns.length,
      running: turns.filter((turn) => turn.status === 'running').length,
      done: turns.filter((turn) => turn.status === 'done').length,
      failed: turns.filter((turn) => turn.status === 'failed').length,
      toolCalls: turns.reduce((sum, turn) => sum + turn.toolCalls.length, 0),
      steps: turns.reduce((sum, turn) => sum + turn.steps, 0),
      replyChars: turns.reduce((sum, turn) => sum + turn.replyChars, 0),
      // Only averaged over turns that finished, so a running turn does not
      // drag the figure down with a partial duration.
      avgDurationMs: durations.length
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
        : undefined,
      slowestMs: durations.length ? Math.max(...durations) : undefined,
    },
    tools: [...toolStats.values()].sort((a, b) => b.calls - a.calls),
  };
}
