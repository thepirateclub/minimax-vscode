import { useEffect, useState } from 'react';
import type { UiToolCall } from '../../protocol';
import { imagePreviewRequest, useImagePreview } from '../imagePreview';
import { STRINGS } from '../strings';

// The picture an action read, shown in the card of the action. A click
// opens it over the panel, Escape or a click closes it.
export function ImagePreview({ tool }: { tool: UiToolCall }) {
  const request = imagePreviewRequest(tool);
  const entry = useImagePreview(request);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!zoomed) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed]);

  if (!request) {
    return null;
  }
  if (entry?.error) {
    return (
      <p className="tool-image-note">
        {STRINGS.imagePreviewFailed}: {entry.error}
      </p>
    );
  }
  if (!entry?.dataUrl) {
    return <p className="tool-image-note">{STRINGS.imagePreviewLoading}</p>;
  }
  return (
    <figure className="tool-image">
      <button
        className="tool-image-open"
        title={STRINGS.imagePreviewOpen}
        aria-label={STRINGS.imagePreviewOpen}
        onClick={() => setZoomed(true)}
      >
        <img src={entry.dataUrl} alt={request.path} />
      </button>
      {entry.line ? <figcaption className="tool-image-line">{entry.line}</figcaption> : null}
      {zoomed ? (
        <div
          className="tool-image-zoom"
          role="dialog"
          aria-label={request.path}
          onClick={() => setZoomed(false)}
        >
          <img src={entry.dataUrl} alt={request.path} />
        </div>
      ) : null}
    </figure>
  );
}
