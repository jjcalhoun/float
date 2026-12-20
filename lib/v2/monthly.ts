import type { Series } from "./recurring";

/* What a commitment costs, and what is left of the income after them all.
 *
 * Every series has its own rhythm, so nothing can be compared until it is
 * expressed per month: $231 a week and $583.57 a month are not two numbers
 * of the same kind. 365.25/12 rather than 30, so a weekly bill comes out at
 * 4.35 payments a month and not 4.29 — over a year that difference is most
 * of an extra payment.
 *
 * This formula had been written out three times — here, in safeToSpend to
 * weigh paychecks, and twice more on the Recurring screen. The scoping rule
 * taught the same lesson the hard way: a rule stated in several places is a
 * rule that will eventually differ in one of them.
 *
 * WHAT THIS IS NOT. "Left over" is income minus COMMITMENTS, which is not
 * money spare: everyday spending is absent from it, and so is the credit
 * card payment, which v2 deliberately treats as a decision you make each
 * cycle rather than a fixed cost. It answers "what do my commitments leave
 * me", not "what can I save". Callers must say so.
 */

/** A series' cost per month, whatever its rhythm. */
export const monthlyValue = (s: Series) => (s.amount * 365.25) / 12 / s.periodDays;

export interface MonthlySummary {
  /** kept income, per month */
  income: number;
  /** kept obligations, per month */
  committed: number;
  /** income − committed. Can be negative, and says so rather than clamping. */
  leftOver: number;
}

export function monthlySummary(kept: Series[]): MonthlySummary {
  let income = 0;
  let committed = 0;
  for (const s of kept) {
    if (s.direction === "in") income += monthlyValue(s);
    else committed += monthlyValue(s);
  }
  return { income, committed, leftOver: income - committed };
}
