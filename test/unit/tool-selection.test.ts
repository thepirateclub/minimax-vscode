import { describe, expect, it } from 'vitest';
import {
  everyToolSelected,
  selectAllTools
} from '../../src/ui/webview/components/settings/toolSelection';

describe('the selection of the tools of the settings', () => {
  it('takes every tool of the list and leaves the list alone', () => {
    const tools = ['read_file', 'write_file'];
    const selected = selectAllTools(tools);
    expect(selected).toEqual(tools);
    expect(selected).not.toBe(tools);
  });

  it('knows when every tool is already selected', () => {
    expect(everyToolSelected(['a', 'b'], ['b', 'a', 'extra'])).toBe(true);
    expect(everyToolSelected(['a', 'b'], ['a'])).toBe(false);
    expect(everyToolSelected([], [])).toBe(false);
  });
});
