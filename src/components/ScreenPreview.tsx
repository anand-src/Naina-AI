import { useEffect, useRef } from 'react';
import type { ScreenShareStatus } from '../types';

interface ScreenPreviewProps {
  stream: MediaStream | null;
  screenStatus: ScreenShareStatus;
  visible: boolean;
  label: string | null;
  onHide: () => void;
}

export function ScreenPreview({
  stream,
  screenStatus,
  visible,
  label,
  onHide,
}: ScreenPreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isSharing = screenStatus === 'active' || screenStatus === 'paused';

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    if (visible && isSharing && stream) {
      el.srcObject = stream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }

    return () => {
      if (el) {
        el.srcObject = null;
      }
    };
  }, [stream, visible, isSharing]);

  if (!visible || !isSharing || !stream) {
    return null;
  }

  return (
    <section
      aria-label="Shared screen preview"
      data-testid="screen-preview-panel"
      className="w-full overflow-hidden rounded-2xl border border-line bg-surface p-3 shadow-xs"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-ink">
          Screen Preview {label ? `· ${label}` : ''}
        </span>
        <button
          type="button"
          onClick={onHide}
          className="rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-raised"
        >
          Hide Preview
        </button>
      </div>
      <div className="flex justify-center overflow-hidden rounded-xl border border-line bg-inset">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          aria-label="Live preview of shared screen"
          className="max-h-44 w-full object-contain"
        />
      </div>
    </section>
  );
}
