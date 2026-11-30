import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface Props {
  /** Shown in the fallback so the user knows which studio failed. */
  name: string;
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Studios are loaded on demand, which means their failures arrive at runtime
 * rather than at build time. Without a boundary a thrown render error unmounts
 * the whole React tree and the user is left with a blank window, so each lazy
 * studio gets its own retryable fallback instead.
 */
export class StudioBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Keep the detail in the console for diagnosis; the UI stays terse.
    console.error(`[studio:${this.props.name}]`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="h-full flex items-center justify-center p-8">
        <div className="max-w-md text-center space-y-3">
          <div className="inline-flex items-center gap-2 text-[#f87171] text-sm font-medium">
            <AlertTriangle className="w-4 h-4" />
            {this.props.name} could not load
          </div>
          <p className="text-xs text-[#8c8c96] break-words">
            {this.state.error.message || 'The studio threw while rendering.'}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white text-xs font-medium transition"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Try again
          </button>
        </div>
      </div>
    );
  }
}
