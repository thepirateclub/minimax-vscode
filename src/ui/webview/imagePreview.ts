import { useEffect, useState } from 'react';
import type { ExtToWeb, UiToolCall, WebToExt } from '../protocol';

// The picture an action read, shown inside the card of the action. The
// panel never holds the file itself: it asks the host for the picture by
// the path of the call, the host answers with the same one the model saw
// (the same crop and the same scale) as a data URL. The pictures stay out
// of the saved session, a reopened chat asks for them again.

export interface PreviewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImagePreviewRequest {
  path: string;
  crop?: PreviewBox;
  scale: number;
}

export interface ImagePreviewEntry {
  dataUrl?: string;
  line?: string;
  error?: string;
}

type Poster = (message: WebToExt) => void;
type Listener = (entry: ImagePreviewEntry) => void;

function numberOf(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function boxOf(value: unknown): PreviewBox | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const box: PreviewBox = {
    x: numberOf(record['x']),
    y: numberOf(record['y']),
    width: numberOf(record['width']),
    height: numberOf(record['height'])
  };
  return box.width > 0 && box.height > 0 ? box : undefined;
}

// The picture to show for an action, or nothing: only an action that read
// an image has one, a failed call has none, and a call without a path
// points at no file. `read_image` names the file in `path` and may crop
// and enlarge it, `understand_image` names it in `image`, a file of the
// workspace or a https address, and shows it as it is.
export function imagePreviewRequest(tool: UiToolCall): ImagePreviewRequest | undefined {
  if (tool.isError === true || tool.running === true) {
    return undefined;
  }
  if (tool.name === 'understand_image') {
    const image = String(tool.input['image'] ?? '').trim();
    return image.length > 0 ? { path: image, scale: 1 } : undefined;
  }
  if (tool.name !== 'read_image') {
    return undefined;
  }
  const path = String(tool.input['path'] ?? '').trim().replace(/^@/, '');
  if (path.length === 0) {
    return undefined;
  }
  const scale = numberOf(tool.input['scale']) || 1;
  return { path, crop: boxOf(tool.input['crop']), scale: Math.min(4, Math.max(1, scale)) };
}

export function showsImage(tool: UiToolCall): boolean {
  return imagePreviewRequest(tool) !== undefined;
}

export function previewKey(request: ImagePreviewRequest): string {
  const box = request.crop;
  const crop = box ? [box.x, box.y, box.width, box.height].join(',') : '';
  return [request.path, crop, request.scale].join('|');
}

// The answers of the host, by the key of the request: the same picture
// asked for by two cards is read once.
const cache = new Map<string, ImagePreviewEntry>();
const waiting = new Map<string, Set<Listener>>();
const asked = new Map<string, string>();
let poster: Poster | undefined;
let counter = 0;

export function setImagePreviewPoster(post: Poster): void {
  poster = post;
}

export function cachedPreview(request: ImagePreviewRequest): ImagePreviewEntry | undefined {
  return cache.get(previewKey(request));
}

// Subscribes to the picture of a request. The answer comes at once when
// the host has answered already, otherwise the host is asked once.
export function loadImagePreview(request: ImagePreviewRequest, listener: Listener): () => void {
  const key = previewKey(request);
  const ready = cache.get(key);
  if (ready) {
    listener(ready);
    return () => undefined;
  }
  const listeners = waiting.get(key) ?? new Set<Listener>();
  waiting.set(key, listeners);
  listeners.add(listener);
  if (listeners.size === 1) {
    const requestId = 'image-' + ++counter;
    asked.set(requestId, key);
    poster?.({ type: 'preview_image', requestId, path: request.path, crop: request.crop, scale: request.scale });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      waiting.delete(key);
    }
  };
}

export function receiveImagePreview(message: Extract<ExtToWeb, { type: 'image_preview' }>): void {
  const key = asked.get(message.requestId);
  if (key === undefined) {
    return;
  }
  asked.delete(message.requestId);
  const entry: ImagePreviewEntry = { dataUrl: message.dataUrl, line: message.line, error: message.error };
  cache.set(key, entry);
  const listeners = waiting.get(key);
  waiting.delete(key);
  for (const listener of listeners ?? []) {
    listener(entry);
  }
}

export function useImagePreview(request: ImagePreviewRequest | undefined): ImagePreviewEntry | undefined {
  const key = request ? previewKey(request) : '';
  const [entry, setEntry] = useState<ImagePreviewEntry | undefined>(() =>
    request ? cache.get(key) : undefined
  );
  useEffect(() => {
    if (!request) {
      return;
    }
    return loadImagePreview(request, setEntry);
  }, [key]);
  return entry;
}
