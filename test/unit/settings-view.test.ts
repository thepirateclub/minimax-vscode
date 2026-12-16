import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SettingsView } from '../../src/ui/webview/components/SettingsView';
import { STRINGS } from '../../src/ui/webview/strings';
import { SETTINGS } from '../helpers/settingsFixture';

function markup(settings: typeof SETTINGS = SETTINGS): string {
  return renderToStaticMarkup(
    createElement(SettingsView, {
      settings,
      onSave: () => undefined,
      onSetApiKey: () => undefined,
      onClearApiKey: () => undefined,
      onSetLimits: () => undefined
    })
  );
}

// The button of the list of the tools with this label.
function button(html: string, label: string): string {
  const found = html.match(new RegExp('<button[^>]*>' + label + '</button>'));
  return found ? found[0] : '';
}

describe('the settings of the panel', () => {
  it('names every section of the settings', () => {
    const html = markup();
    for (const className of [
      'settings-section',
      'settings-row',
      'field',
      'hint'
    ]) {
      expect(html).toContain(className);
    }
  });

  it('shows the model and the endpoint of the panel', () => {
    const html = markup();
    expect(html).toContain('MiniMax');
    expect(html).toContain('api.minimax.io');
  });

  it('offers the three limits of the badge and keeps the chosen one', () => {
    const html = markup();
    expect(html).toContain('<option value="fiveHour" selected=""');
    expect(html).toContain('<option value="weekly"');
    expect(html).toContain('<option value="both"');
  });

  it('offers to select and to deselect every tool at once', () => {
    const html = markup();
    expect(button(html, STRINGS.selectAll)).not.toBe('');
    expect(button(html, STRINGS.deselectAll)).not.toBe('');
    // One tool is selected, so both buttons have something to do.
    expect(button(html, STRINGS.selectAll)).not.toContain('disabled');
    expect(button(html, STRINGS.deselectAll)).not.toContain('disabled');
  });

  it('turns a button off when it has nothing to do', () => {
    const all = markup({ ...SETTINGS, autoApprove: [...SETTINGS.tools] });
    expect(button(all, STRINGS.selectAll)).toContain('disabled');
    expect(button(all, STRINGS.deselectAll)).not.toContain('disabled');
    const none = markup({ ...SETTINGS, autoApprove: [] });
    expect(button(none, STRINGS.selectAll)).not.toContain('disabled');
    expect(button(none, STRINGS.deselectAll)).toContain('disabled');
  });
});
