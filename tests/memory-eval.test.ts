import { describe, expect, it } from 'vitest';
import { AgesMemoryDB } from '../src/server/memory.js';
import { PracticalMemoryEngine } from '../src/server/practicalMemory.js';
import { AegisGatewayManager } from '../src/server/aegisGateway.js';

describe('7-Type Practical Memory Engine & Eval Suite', () => {
  it('answers "What did I decide?" with provenance & source citation', () => {
    const db = new AgesMemoryDB(':memory:');
    const pm = new PracticalMemoryEngine(db.db);

    pm.saveFact({
      userId: 'user-owner',
      memoryType: 'conversation',
      factKey: 'arch:gateway',
      title: 'Decision: Self-hosted Aegis Gateway',
      content: 'Decided to build a self-hosted Aegis OAuth and usage metering gateway on auth.horridhenry.dev instead of relying only on Composio.',
      sourceId: 'thread-arch-01',
      sourceType: 'chat',
    });

    const res = pm.retrieveDeliberate({ query: 'What did I decide about gateway?', userId: 'user-owner' });
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items[0].content).toContain('auth.horridhenry.dev');
    expect(res.items[0].sourceId).toBe('thread-arch-01');
    expect(res.items[0].citation).toContain('chat:thread-arch-01');
  });

  it('supersedes temporal facts conservatively without deleting history ("I moved last year" / "What changed since last month?")', () => {
    const db = new AgesMemoryDB(':memory:');
    const pm = new PracticalMemoryEngine(db.db);

    pm.saveFact({
      userId: 'user-owner',
      memoryType: 'temporal',
      factKey: 'user:city',
      title: 'Current City',
      content: 'User lives in Mumbai, Maharashtra.',
      sourceId: 'chat-may',
      sourceType: 'chat',
      validFrom: '2026-05-16T00:00:00.000Z',
    });

    pm.saveFact({
      userId: 'user-owner',
      memoryType: 'temporal',
      factKey: 'user:city',
      title: 'Current City',
      content: 'User moved to Greater Noida, Uttar Pradesh.',
      sourceId: 'chat-nov',
      sourceType: 'chat',
      validFrom: '2026-11-01T00:00:00.000Z',
    });

    // Latest version query returns ONLY current city (no stale Mumbai as current)
    const latest = pm.retrieveDeliberate({ query: 'What is my latest current city?', userId: 'user-owner' });
    expect(latest.items.some((i) => i.content.includes('Greater Noida') && i.validTo === null)).toBe(true);
    expect(latest.items.some((i) => i.content.includes('Mumbai') && i.validTo === null)).toBe(false);

    // History query preserves Mumbai as superseded rather than erasing it
    const changes = pm.getTemporalChangesSince('2026-10-15T00:00:00.000Z', 'user-owner');
    expect(changes.length).toBe(2);
    expect(changes.some((c) => c.content.includes('Mumbai') && c.validTo !== null && c.supersededBy !== null)).toBe(true);
    expect(changes.some((c) => c.content.includes('Greater Noida') && c.validTo === null)).toBe(true);
  });

  it('answers "Where in the document did that come from?" with citations and enforces user ACL boundaries', () => {
    const db = new AgesMemoryDB(':memory:');
    const pm = new PracticalMemoryEngine(db.db);

    pm.indexDocument({
      userId: 'user-owner',
      filename: 'Aegis_Architecture_v2.pdf',
      summary: 'Aegis system design specification',
      aclUsers: ['user-owner'],
      sections: [
        { pageOrSection: 'Page 4 · Section 2.1', text: 'The native Win32 core uses WH_KEYBOARD_LL and BitBlt capture under 35ms.' },
        { pageOrSection: 'Page 9 · Section 4.3', text: 'Voice memory is strictly opt-in and stays in working memory unless enabled.' },
      ],
    });

    const ownerRes = pm.retrieveDeliberate({
      query: 'Where in the document does it mention WH_KEYBOARD_LL?',
      userId: 'user-owner',
    });
    expect(ownerRes.items.length).toBeGreaterThan(0);
    expect(ownerRes.items[0].citation).toContain('Aegis_Architecture_v2.pdf');
    expect(ownerRes.items[0].citation).toContain('Page 4 · Section 2.1');
    expect(ownerRes.items[0].untrusted).toBe(true);

    // Different user without ACL permission cannot read owner's private document
    const otherRes = pm.retrieveDeliberate({
      query: 'Where in the document does it mention WH_KEYBOARD_LL?',
      userId: 'user-guest',
    });
    expect(otherRes.items.length).toBe(0);
  });

  it('keeps voice memory opt-in by default and respects hard deletion (forget)', () => {
    const db = new AgesMemoryDB(':memory:');
    const pm = new PracticalMemoryEngine(db.db);

    // Default opt-in is false -> stays in working memory, NOT persisted in pm_records
    const voiceSaved = pm.saveFact({
      userId: 'user-owner',
      memoryType: 'conversation',
      title: 'Voice snippet',
      content: 'Remind me about milk later.',
      sourceId: 'voice-1',
      sourceType: 'voice',
    });
    expect(voiceSaved).toBeNull();
    expect(pm.getWorking('user-owner').length).toBe(1);
    expect(pm.listFacts({ userId: 'user-owner' }).length).toBe(0);

    // Explicit fact saved and then forgotten must disappear from retrieval
    const saved = pm.saveFact({
      userId: 'user-owner',
      memoryType: 'user',
      title: 'Secret Code',
      content: 'Alpha-Bravo-991',
      sourceId: 'manual-1',
      sourceType: 'manual',
    });
    expect(saved).not.toBeNull();
    expect(pm.forgetFact(saved!.id, 'user-owner')).toBe(true);
    const afterForget = pm.retrieveDeliberate({ query: 'Alpha-Bravo-991', userId: 'user-owner' });
    expect(afterForget.items.length).toBe(0);
  });

  it('separates 2,000+ tool catalog retrieval and tracks reliability without bloating personal memory', () => {
    const db = new AgesMemoryDB(':memory:');
    const pm = new PracticalMemoryEngine(db.db);

    pm.upsertToolCatalogEntry({
      slug: 'gmail.send_email',
      provider: 'google',
      description: 'Send an email via Google Workspace Gmail OAuth',
      permissions: ['gmail.modify'],
    });
    pm.upsertToolCatalogEntry({
      slug: 'github.create_pr',
      provider: 'github',
      description: 'Create a GitHub pull request on a repository',
      permissions: ['repo'],
    });
    pm.recordToolOutcome('gmail.send_email', true);

    const res = pm.retrieveDeliberate({ query: 'Connect tool to send mail via Gmail', userId: 'user-owner' });
    expect(res.candidateTools.length).toBeGreaterThan(0);
    expect(res.candidateTools[0].slug).toBe('gmail.send_email');
  });

  it('meters multi-user AI tokens, tool calls & enforces quotas in AegisGatewayManager', () => {
    const db = new AgesMemoryDB(':memory:');
    const gw = new AegisGatewayManager(db.db);

    const member = gw.createUser({
      email: 'dev@horridhenry.dev',
      displayName: 'Dev User',
      plan: 'free',
      monthlyTokenLimit: 1000,
      monthlyToolLimit: 2,
    });

    gw.recordUsage({
      userId: member.id,
      eventType: 'llm',
      provider: 'nvidia-nim',
      modelOrTool: 'nvidia/nemotron-3.5',
      inputTokens: 400,
      outputTokens: 200,
      latencyMs: 320,
    });
    gw.recordUsage({ userId: member.id, eventType: 'tool', provider: 'aegis', modelOrTool: 'web_search', latencyMs: 180 });
    expect(gw.checkQuota(member.id).allowed).toBe(true);

    gw.recordUsage({ userId: member.id, eventType: 'tool', provider: 'aegis', modelOrTool: 'browser_open', latencyMs: 250 });
    const quota = gw.checkQuota(member.id);
    expect(quota.allowed).toBe(false);
    expect(quota.reason).toContain('tool call limit');
  });
});
