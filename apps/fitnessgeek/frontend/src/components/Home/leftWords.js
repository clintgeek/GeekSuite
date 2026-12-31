import { caloriesSentence, fmt } from '../../utils/plainWords.js';

/**
 * "What is left", in words, for the day on screen.
 *
 * Today it is plainWords' caloriesSentence ("You have 660 calories left
 * today"). Another day never says "today": a day gone by is said in the past
 * ("You had 660 calories left"), a day ahead in the present ("You have 2,340
 * calories left"). Over the target, any day, is said as what was eaten, never
 * as an amount over. Only the current plan is
 * stored, so a day gone by says that is what it is measured against, unless
 * its number was set by hand for that day (`changed`).
 *
 * @returns {{headline: string, detail: string, state: 'left'|'over'|'even'|'nogoal'}}
 */
export function leftSentence({ eaten = 0, goal = 0, day, today, changed = false }) {
  if (!day || !today || day === today) return caloriesSentence({ eaten, goal });
  const past = day < today;
  const e = Math.round(Number(eaten) || 0);
  const g = Math.round(Number(goal) || 0);
  if (!(g > 0)) {
    return {
      headline: e > 0 ? `${past ? 'You had' : 'You’ve had'} ${fmt(e)} calories` : 'Nothing logged for this day',
      detail: e > 0 ? 'Just keeping count. There is no daily target.' : 'Add what you ate and I’ll keep count.',
      state: 'nogoal',
    };
  }
  const left = g - e;
  const detail = e > 0 ? `${fmt(e)} eaten of ${fmt(g)}${past && !changed ? ' on your current plan' : ''}` : `Your target is ${fmt(g)}`;
  if (left > 0) return { headline: `${past ? 'You had' : 'You have'} ${fmt(left)} calories left`, detail, state: 'left' };
  if (left === 0) return { headline: past ? 'You hit your calories' : 'You’ve hit your calories', detail, state: 'even' };
  return {
    headline: `${past ? 'You had' : 'You’ve added'} ${fmt(e)} calories`,
    detail: `Your target ${past && changed ? 'was' : 'is'} ${fmt(g)}`,
    state: 'over',
  };
}

/** Under the target when the day's number was set by hand; null when it wasn't. */
export function changedTargetWords({ changed = false, planGoal = 0, day, today }) {
  if (!changed) return null;
  const which = !day || day === today ? 'today’s target' : 'this day’s target';
  return `You changed ${which}.${planGoal > 0 ? ` Your plan says ${fmt(planGoal)}.` : ''}`;
}

/**
 * The card's title. With no target there is nothing "left": the ring's
 * number is what was eaten, and the title says so (an empty day used to read
 * "What's left today: 0 calories"). Over the target it says the same.
 */
export const leftTitle = (day, today, hasGoal = true, over = false) => {
  if (!day || day === today) return hasGoal && !over ? 'What’s left today' : 'Eaten today';
  return 'Calories for this day';
};
