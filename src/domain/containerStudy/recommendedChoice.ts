import { planMixWords } from './containerPlanRecord';
import type { Arrangement } from './containerStudyTypes';
import type { StudyPlan } from './containerPlanBuilder';

/**
 * R13-8A: is this arrangement the plan the system recommended? The recommended plan or its stacked variant: the same containers by
 * type (a different distribution of the same containers is still the recommended plan). Any other plan needs the engineer's reason.
 * One rule: the server asks it when a plan is saved and sends the answer (`rationaleRequired`) with each option, so the screen
 * never works it out.
 */
export function isRecommendedArrangement(arr: Arrangement, recommended: StudyPlan | null): boolean {
  if (!recommended) return false;
  const mix = planMixWords(arr.containers);
  return mix === planMixWords(recommended.arrangement.containers) || (recommended.stacked !== null && mix === planMixWords(recommended.stacked.arrangement.containers));
}
