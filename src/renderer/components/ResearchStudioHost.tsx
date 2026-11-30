import React, { useCallback, useEffect, useState } from 'react';
import { AegisResearchStudio } from './AegisResearchStudio.js';
import { apiGet, apiPost } from '../lib/api.js';
import type { ScienceExperiment, ScienceTrack } from '../../shared/types.js';
import type { PaperReproductionPlan } from '../../server/science.js';

/**
 * Data host for Research Studio.
 *
 * The studio itself takes its data as props, which is why it could not be
 * mounted before the science API existed. This wrapper satisfies those props
 * from the live routes: `experiments` from GET /api/science/experiments,
 * reproduction from POST /api/science/reproduce, and compute from
 * POST /api/science/compute.
 *
 * It is the module that App lazy-imports, so the studio and this host are one
 * on-demand chunk rather than being pulled into the initial bundle.
 */
export const ResearchStudioHost: React.FC = () => {
  const [experiments, setExperiments] = useState<ScienceExperiment[]>([]);
  const [error, setError] = useState('');
  const track: ScienceTrack = 'alpha';

  const load = useCallback(async () => {
    try {
      const res = await apiGet<{ ok: boolean; experiments: ScienceExperiment[] }>(
        '/api/science/experiments',
      );
      setExperiments(Array.isArray(res.experiments) ? res.experiments : []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load experiments');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onReproducePaper = useCallback(
    async (input: {
      paperTitle: string;
      sourceRef: string;
      track: ScienceTrack;
      experimentId?: string;
    }): Promise<PaperReproductionPlan | null> => {
      try {
        const res = await apiPost<{ ok: boolean; plan: PaperReproductionPlan; error?: string }>(
          '/api/science/reproduce',
          input,
        );
        return res?.plan ?? null;
      } catch {
        return null;
      }
    },
    [],
  );

  const onRunCompute = useCallback(
    async (input: { code: string; experimentId?: string; title?: string }) => {
      const res = await apiPost<{
        ok: boolean;
        stdout: string;
        stderr: string;
        engine: string;
      }>('/api/science/compute', input);
      return {
        stdout: res?.stdout ?? '',
        stderr: res?.stderr ?? '',
        engine: res?.engine ?? 'unknown',
      };
    },
    [],
  );

  return (
    <div className="h-full min-h-0 flex flex-col">
      {error && (
        <div className="px-4 py-2 text-[11px] text-[#f87171] border-b border-[#f87171]/20">
          {error}
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-auto">
        <AegisResearchStudio
          experiments={experiments}
          track={track}
          onReproducePaper={onReproducePaper}
          onRunCompute={onRunCompute}
        />
      </div>
    </div>
  );
};
