import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComposerInput } from '../../src/ui/webview/components/ComposerInput';
import { MODELS } from '../../src/config/models';
import { STRINGS } from '../../src/ui/webview/strings';

const noop = (): void => undefined;

// The block of the input without the logic of the composer, with the model
// and the images the reader has chosen.
function renderInput(overrides: Record<string, unknown>): string {
  return renderToStaticMarkup(
    createElement(ComposerInput, {
      suggestions: [],
      active: 0,
      onPick: noop,
      selections: [],
      onRemoveSelection: noop,
      editorRef: { current: null },
      empty: true,
      goalMode: false,
      onInput: noop,
      onKeyDown: noop,
      onMouseDown: noop,
      onPickFiles: noop,
      model: 'MiniMax-M3',
      models: MODELS,
      mode: 'code',
      effort: 'high',
      thinking: true,
      voice: 'idle',
      busy: false,
      queue: [],
      onModel: noop,
      onEffort: noop,
      onMode: noop,
      onThinking: noop,
      onGoalMode: noop,
      onStop: noop,
      onSubmit: noop,
      ...overrides
    } as never)
  );
}

describe('what the input field tells about the model', () => {
  // A model without the images makes the server refuse the whole request,
  // the reader has to see it before the send.
  it('warns when the selected model refuses the images', () => {
    const image = { path: 'C:/tmp/a.png', src: 'data:image/png;base64,AA==' };
    const textOnly = { ...MODELS[0], id: 'text-only', supportsImages: false };
    const refusing = renderInput({ model: 'text-only', models: [textOnly], images: [image] });
    expect(refusing).toContain(STRINGS.imagesUnsupported);
    const withoutImages = renderInput({ model: 'text-only', models: [textOnly] });
    expect(withoutImages).not.toContain(STRINGS.imagesUnsupported);
  });

  // Build 1214 of DeepSeek-Flash takes an image, like the other models.
  it('does not warn about the images of any model of the catalog', () => {
    const image = { path: 'C:/tmp/a.png', src: 'data:image/png;base64,AA==' };
    for (const model of MODELS) {
      const html = renderInput({ model: model.id, images: [image] });
      expect(html).not.toContain(STRINGS.imagesUnsupported);
    }
  });

  // DeepSeek takes `effort: none`, M4 and M3.1 Flash think whatever the
  // setting says, so only DeepSeek shows the variant.
  it('shows the off variant of the reasoning to DeepSeek only', () => {
    const deepseek = renderInput({ model: 'DeepSeek-Flash', thinking: false });
    expect(deepseek).toContain(STRINGS.reasoningOff);
    const m4 = renderInput({ model: 'MiniMax-M4', thinking: false });
    expect(m4).not.toContain(STRINGS.reasoningOff);
  });

  it('shows the level of the reasoning when the thinking is on', () => {
    const deepseek = renderInput({ model: 'DeepSeek-Flash', thinking: true, effort: 'xhigh' });
    // The labels of the levels are the levels themselves, the hint of the
    // list mentions the variant, so the label of the button is checked.
    expect(deepseek).toContain('icon-select-label">xhigh</span>');
    expect(deepseek).not.toContain(`icon-select-label">${STRINGS.reasoningOff}</span>`);
  });
});
