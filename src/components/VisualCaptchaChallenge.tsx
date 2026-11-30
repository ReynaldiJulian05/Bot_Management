import { RefreshCw, ShieldAlert } from 'lucide-react';
import type { SecurityChallengePrompt } from '../types';

export interface VisualCaptchaChallengeProps {
  label: string;
  challenge: SecurityChallengePrompt | null;
  answer: string;
  onAnswerChange: (value: string) => void;
  onRefresh: () => void;
  loading?: boolean;
  inputId: string;
  inputTestId?: string;
  imageTestId?: string;
  containerTestId?: string;
  placeholder?: string;
  inputMode?: 'numeric' | 'text';
  uppercase?: boolean;
  maxLength?: number;
  autoFocus?: boolean;
  helperText?: string;
  compact?: boolean;
  refreshLabel?: string;
}

/**
 * Custom non-copyable image-based anti-bot CAPTCHA component.
 * Renders a server-generated distorted vector-path SVG data URL with zero
 * embedded <text> elements so automated scripts cannot scrape or copy prompts.
 */
export function VisualCaptchaChallenge({
  label,
  challenge,
  answer,
  onAnswerChange,
  onRefresh,
  loading = false,
  inputId,
  inputTestId,
  imageTestId,
  containerTestId,
  placeholder = 'Enter result shown in image',
  inputMode = 'text',
  uppercase = false,
  maxLength = 12,
  autoFocus = false,
  helperText,
  compact = false,
  refreshLabel = 'New Image',
}: VisualCaptchaChallengeProps) {
  return (
    <div
      className={`${
        compact ? 'p-3 space-y-2' : 'p-3.5 space-y-2.5'
      } rounded-lg bg-slate-50 border border-slate-200`}
    >
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="text-xs font-semibold text-slate-800 flex items-center gap-1.5"
        >
          <ShieldAlert className="w-3.5 h-3.5 text-indigo-600 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </label>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-label={refreshLabel}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <RefreshCw
            className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{refreshLabel}</span>
        </button>
      </div>

      <div
        className={`flex ${
          compact ? 'flex-col gap-2' : 'flex-col sm:flex-row sm:items-center gap-3'
        }`}
      >
        <div
          data-testid={containerTestId}
          onContextMenu={(e) => e.preventDefault()}
          className={`select-none rounded-lg border border-slate-200 bg-white p-1.5 flex items-center justify-center shrink-0 ${
            compact ? 'min-h-[60px]' : 'min-w-[220px] min-h-[76px]'
          }`}
        >
          {challenge?.imageDataUrl ? (
            <img
              data-testid={imageTestId}
              src={challenge.imageDataUrl}
              alt="Distorted visual anti-bot verification image"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              className={`${
                compact ? 'h-[52px] max-w-[220px]' : 'h-[68px] max-w-[260px]'
              } w-auto select-none pointer-events-none rounded`}
            />
          ) : (
            <span className="text-xs text-slate-500 px-3">Loading security image...</span>
          )}
        </div>

        <div className="flex-1 space-y-1.5">
          <p className="text-[11px] text-slate-600 leading-snug">
            {challenge?.question ?? 'Solve the visual challenge shown in the security image'}
          </p>
          <input
            id={inputId}
            data-testid={inputTestId}
            type="text"
            inputMode={inputMode}
            autoComplete="off"
            autoFocus={autoFocus}
            required
            maxLength={maxLength}
            value={answer}
            onChange={(e) =>
              onAnswerChange(uppercase ? e.target.value.toUpperCase() : e.target.value)
            }
            placeholder={placeholder}
            aria-label={label}
            className={`w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 ${
              uppercase ? 'text-sm tracking-widest uppercase' : compact ? 'text-xs' : 'text-sm'
            }`}
          />
        </div>
      </div>

      {helperText && (
        <p className="text-[11px] text-slate-500 leading-snug">{helperText}</p>
      )}
    </div>
  );
}
