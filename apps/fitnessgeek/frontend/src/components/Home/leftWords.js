import { caloriesSentence, fmt } from '../../utils/plainWords.js';

/**
 * "What is left", in words, for the day on screen.
 *
 * Today it is plainWords' caloriesSentence ("You have 660 calories left
 * today"). Another day never says "today". A day gone by is what was eaten
 * ("You had 1,680 calories"), never what was left uneaten, with the target
 * under it ("was" when that day's number was set by hand, `changed`). A day
 * ahead is in the present ("You have 2,340 calories left"). Over the target,
 * any day, is said as what was eaten, never as an amount over. `uncounted` is
 * how many things on the day aren't worked out yet.
 *
 * @returns {{headline: string, detail: string, state: 'left'|'over'|'even'|'nogoal'}}
 */
export function leftSentence({ eaten = 0, goal = 0, day, today, changed = false, uncounted = 0 }) {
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
  const state = left > 0 ? 'left' : left === 0 ? 'even' : 'over';
  if (past) {
    const nothing = uncounted ? 'Nothing counted yet' : 'Nothing logged for this day';
    return {
      headline: state === 'even' ? 'You hit your calories' : e > 0 ? `You had ${fmt(e)} calories` : nothing,
      detail: `Your target ${changed ? 'was' : 'is'} ${fmt(g)}`,
      state,
    };
  }
  if (state === 'over') return { headline: `You’ve added ${fmt(e)} calories`, detail: `Your target is ${fmt(g)}`, state };
  const detail = e > 0 ? `${fmt(e)} eaten of ${fmt(g)}` : `Your target is ${fmt(g)}`;
  return { headline: state === 'left' ? `You have ${fmt(left)} calories left` : 'You’ve hit your calories', detail, state };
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
