// The tools that run without a confirmation dialog. `tools` is the list the
// settings show, `selected` is the list as it stands now.

export function selectAllTools(tools: string[]): string[] {
  return [...tools];
}

// True when every tool of the list is already selected, so the button of
// the selection has nothing to do.
export function everyToolSelected(tools: string[], selected: string[]): boolean {
  return tools.length > 0 && tools.every((tool) => selected.includes(tool));
}
