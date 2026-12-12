import * as vscode from 'vscode';
import type { QuotaSnapshot } from '../api/quota';
import type { StatusBarLimits } from '../config/models';
import type { UsageSummary } from '../storage/usage';
import { discounts } from './discounts';
import { buildUsageRows } from './usageRows';

export type AgentState = 'idle' | 'thinking' | 'streaming' | 'tool' | 'error';

export class StatusBarController {
  private readonly item: vscode.StatusBarItem;
  private state: AgentState = 'idle';
  private quota: QuotaSnapshot | undefined;
  private usage: UsageSummary | undefined;
  private limits: StatusBarLimits = 'fiveHour';
  // The countdown of the week moves between the answers of the server.
  private readonly clock: ReturnType<typeof setInterval>;
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    // A click opens the numbers of the plan, the panel is one row away.
    this.item.command = 'minimax.showUsage';
    this.clock = setInterval(() => this.render(), 60_000);
    this.render();
  }

  setLimits(limits: StatusBarLimits): void {
    this.limits = limits;
    this.render();
  }

  setState(state: AgentState): void {
    this.state = state;
    this.render();
  }

  setQuota(quota: QuotaSnapshot | undefined): void {
    this.quota = quota;
    this.render();
  }

  setUsage(usage: UsageSummary | undefined): void {
    this.usage = usage;
    this.render();
  }

  dispose(): void {
    clearInterval(this.clock);
    this.item.dispose();
  }

  private render(): void {
    const labels: Record<AgentState, string> = {
      idle: '$(sparkle) MiniMax',
      thinking: '$(sync~spin) MiniMax thinking',
      streaming: '$(sync~spin) MiniMax streaming',
      tool: '$(tools) MiniMax running tool',
      error: '$(error) MiniMax error'
    };
    // The badge stays short: the share the setting names. The resets, the
    // rest of the numbers and the size of the discount open on a click
    // (minimax.showUsage).
    const active = discounts(this.now()).filter((offer) => offer.active);
    this.item.text = [labels[this.state], this.limitsText()]
      .filter((part) => part.length > 0)
      .join(' ');
    // The badge turns green while a discount works: a request costs less.
    this.item.color = active.length > 0 ? new vscode.ThemeColor('testing.iconPassed') : undefined;
    this.item.tooltip = this.tooltip();
    this.item.show();
  }

  // The limit the setting names. A limit the server did not send stays out
  // of the badge, the state of the agent is left alone.
  private limitsText(): string {
    const five = this.quota?.remainingPercent;
    const week = this.quota?.weeklyRemainingPercent;
    if (this.limits === 'weekly') {
      // One limit in the badge looks the same whichever window it is.
      return week === undefined ? '' : '(' + week + '%)';
    }
    if (this.limits === 'both') {
      const parts: string[] = [];
      if (five !== undefined) {
        parts.push('5h ' + five + '%');
      }
      if (week !== undefined) {
        parts.push('7d ' + week + '%');
      }
      return parts.join(' · ');
    }
    return five === undefined ? '' : '(' + five + '%)';
  }

  // The rows name both resets already: a line of its own printed them twice.
  private tooltip(): string {
    const rows = buildUsageRows(this.usage, this.quota, this.now());
    const lines = ['MiniMax Agent'];
    for (const row of rows) {
      lines.push(row.label + ': ' + row.value);
    }
    return lines.join('\n');
  }
}
