import type { EffortLevel } from '../../api/types';
import { findModel, type ReasoningControl } from '../../config/models';

// The value of the reasoning control: a depth level or one of two variants.
export type ReasoningValue = EffortLevel | 'off' | 'adaptive';

export function reasoningControl(model: string): ReasoningControl {
  return findModel(model)?.reasoning ?? 'depth';
}

// Whether the thinking of the model can be turned off: DeepSeek takes
// `effort: none`, M4 and M3.1 Flash refuse it.
export function canTurnOff(model: string): boolean {
  const info = findModel(model);
  return info !== undefined && info.reasoning === 'depth' && !info.thinkingAlwaysOn;
}

// M4, M3.1 Flash and DeepSeek take the depth of the reasoning, M3 only
// thinks or not, the server picks the depth there.
export function reasoningOptions(model: string): ReasoningValue[] {
  if (reasoningControl(model) === 'variants') {
    return ['off', 'adaptive'];
  }
  return canTurnOff(model) ? ['off', 'low', 'medium', 'high', 'xhigh', 'max'] : ['low', 'medium', 'high', 'xhigh', 'max'];
}

export function currentReasoning(
  model: string,
  effort: EffortLevel,
  thinking: boolean
): ReasoningValue {
  if (reasoningControl(model) === 'variants') {
    return thinking ? 'adaptive' : 'off';
  }
  return canTurnOff(model) && !thinking ? 'off' : effort;
}
