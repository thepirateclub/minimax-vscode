import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImagePreview } from '../../src/ui/webview/components/ImagePreview';
import { ToolCard } from '../../src/ui/webview/components/ToolCard';
import {
  cachedPreview,
  imagePreviewRequest,
  loadImagePreview,
  receiveImagePreview,
  setImagePreviewPoster,
  showsImage,
  type ImagePreviewRequest
} from '../../src/ui/webview/imagePreview';
import type { ExtToWeb, UiToolCall, WebToExt } from '../../src/ui/protocol';
import { STRINGS } from '../../src/ui/webview/strings';

// The card of an action that read an image shows the picture, the panel
// asks the host for it: the panel holds no file itself.
function call(input: Record<string, unknown>, extra: Partial<UiToolCall> = {}): UiToolCall {
  return {
    id: 'call-1',
    name: 'read_image',
    input,
    content: 'A screenshot of the panel',
    ...extra
  } as UiToolCall;
}

function asked(
  sent: WebToExt[],
  index = 0
): Extract<WebToExt, { type: 'preview_image' }> {
  return sent[index] as Extract<WebToExt, { type: 'preview_image' }>;
}

describe('the request of a picture', () => {
  it('takes the path, the crop and the scale of the call', () => {
    const request = imagePreviewRequest(
      call({ path: '@docs/shot.png', crop: { x: 2, y: 3, width: 10, height: 5 }, scale: 3 })
    );
    expect(request).toEqual({
      path: 'docs/shot.png',
      crop: { x: 2, y: 3, width: 10, height: 5 },
      scale: 3
    });
  });

  it('keeps the scale inside the limits of the tool and drops an empty crop', () => {
    expect(imagePreviewRequest(call({ path: 'a.png', scale: 9 }))?.scale).toBe(4);
    expect(imagePreviewRequest(call({ path: 'a.png', scale: 0 }))?.scale).toBe(1);
    expect(imagePreviewRequest(call({ path: 'a.png', crop: { x: 0, y: 0, width: 0, height: 4 } }))?.crop).toBeUndefined();
  });

  it('has no picture for another action, a failed call or a call without a path', () => {
    expect(imagePreviewRequest(call({ path: 'a.png' }, { name: 'read_file' }))).toBeUndefined();
    expect(imagePreviewRequest(call({ path: 'a.png' }, { isError: true }))).toBeUndefined();
    expect(imagePreviewRequest(call({ path: 'a.png' }, { running: true }))).toBeUndefined();
    expect(imagePreviewRequest(call({ path: '  ' }))).toBeUndefined();
  });

  it('takes the address of understand_image as it is', () => {
    const look = (image: string): ImagePreviewRequest | undefined =>
      imagePreviewRequest(call({ image }, { name: 'understand_image' }));
    expect(look('docs/shot.png')).toEqual({ path: 'docs/shot.png', scale: 1 });
    expect(look('https://example.com/a.png')?.path).toBe('https://example.com/a.png');
    expect(look(' ')).toBeUndefined();
    expect(showsImage(call({ image: 'a.png' }, { name: 'understand_image', isError: true }))).toBe(false);
  });
});

describe('the pictures of the panel', () => {
  it('asks the host once for a picture and shares the answer', () => {
    const sent: WebToExt[] = [];
    setImagePreviewPoster((message) => sent.push(message));
    const request = { path: 'docs/shared.png', scale: 1 };
    const answers: (string | undefined)[] = [];
    const first = (entry: { dataUrl?: string }): void => {
      answers.push(entry.dataUrl);
    };
    const second = (entry: { dataUrl?: string }): void => {
      answers.push(entry.dataUrl);
    };
    loadImagePreview(request, first);
    loadImagePreview(request, second);
    expect(sent).toHaveLength(1);
    expect(asked(sent)).toMatchObject({ type: 'preview_image', path: 'docs/shared.png', scale: 1 });
    const answer: ExtToWeb = {
      type: 'image_preview',
      requestId: asked(sent).requestId,
      dataUrl: 'data:image/png;base64,AAA',
      line: 'PNG, 30x12 px'
    };
    receiveImagePreview(answer);
    expect(answers).toEqual(['data:image/png;base64,AAA', 'data:image/png;base64,AAA']);
    expect(cachedPreview(request)?.line).toBe('PNG, 30x12 px');
  });

  it('answers from the cache and asks nothing again', () => {
    const sent: WebToExt[] = [];
    setImagePreviewPoster((message) => sent.push(message));
    const request = { path: 'docs/cached.png', scale: 1 };
    loadImagePreview(request, () => undefined);
    receiveImagePreview({ type: 'image_preview', requestId: asked(sent).requestId, dataUrl: 'data:image/png;base64,BBB' });
    let answer: string | undefined;
    loadImagePreview(request, (entry) => {
      answer = entry.dataUrl;
    });
    expect(answer).toBe('data:image/png;base64,BBB');
    expect(sent).toHaveLength(1);
  });

  it('keeps the reason of a refusal and leaves a card that went away alone', () => {
    const sent: WebToExt[] = [];
    setImagePreviewPoster((message) => sent.push(message));
    const gone = { path: 'docs/gone.png', scale: 1 };
    const off = loadImagePreview(gone, () => {
      throw new Error('a card that went away must not be answered');
    });
    off();
    receiveImagePreview({ type: 'image_preview', requestId: asked(sent).requestId, error: 'no such file' });
    expect(cachedPreview(gone)?.error).toBe('no such file');

    const failed = { path: 'docs/failed.png', scale: 1 };
    let reason: string | undefined;
    loadImagePreview(failed, (entry) => {
      reason = entry.error;
    });
    receiveImagePreview({ type: 'image_preview', requestId: asked(sent, 1).requestId, error: 'outside the workspace' });
    expect(reason).toBe('outside the workspace');
    // An answer nobody waits for changes nothing.
    receiveImagePreview({ type: 'image_preview', requestId: 'no-such-request', dataUrl: 'data:image/png;base64,CCC' });
  });
});

describe('the picture in the card of an action', () => {
  it('waits for the picture of the host in the card that read an image', () => {
    const markup = renderToStaticMarkup(
      createElement(ToolCard, { tool: call({ path: 'docs/one.png' }), collapsed: false, at: 0 })
    );
    expect(markup).toContain(STRINGS.imagePreviewLoading);
    expect(markup).toContain('A screenshot of the panel');
    const looked = renderToStaticMarkup(
      createElement(ToolCard, {
        tool: call({ image: 'https://example.com/a.png' }, { name: 'understand_image' }),
        collapsed: false,
        at: 0
      })
    );
    expect(looked).toContain(STRINGS.imagePreviewLoading);
  });

  it('shows no picture for a failed call and nothing when the card is folded', () => {
    const failed = renderToStaticMarkup(
      createElement(ToolCard, { tool: call({ path: 'docs/one.png' }, { isError: true }), collapsed: false, at: 0 })
    );
    expect(failed).not.toContain(STRINGS.imagePreviewLoading);
    const folded = renderToStaticMarkup(
      createElement(ToolCard, { tool: call({ path: 'docs/one.png' }), collapsed: true, at: 0 })
    );
    expect(folded).not.toContain(STRINGS.imagePreviewLoading);
    expect(renderToStaticMarkup(createElement(ImagePreview, { tool: call({}, { name: 'read_file' }) }))).toBe('');
  });
});
