import { isGenerated } from "./scope";

/* What a month actually leaves, averaged over the months there are.
 *
 * Not the same question as "income minus commitments", which the Recurring
 * screen answers from the rhythms it has found. This one is empirical: what
 * went in, what went out, how much was left. Everyday spending is in it,
 * which is most of the difference between the two figures and the reason
 * this is the one worth putting on the main screen.
 *
 * Three decisions, all of which change the answer:
 *
 * COMPLETE MONTHS ONLY. December on the 20th has three weeks of spending
 * and two paydays, and averaging it with finished months drags the figure
 * down for no reason but the date. The current month is excluded until it
 * ends.
 *
 * MONEY MOVED IS NOT MONEY SPENT. A transfer to your own savings leaves
 * checking but not you, so it does not count as spending — otherwise
 * putting money aside looks identical to losing it. A card payment is the
 * exception: it settles spending that really happened, so it counts. The
 * rule is "did it leave your hands", not "did it leave this account".
 *
 * CASH, like the rest of this screen. Card purchases do not appear; their
 * payments do. Counting both would charge you twice for the same groceries.
 */

export interface MonthTxn {
  date: string;
  amount: number;
  account_id: string;
  type: string;
  transfer_account_id?: string | null;
  source: string;
}

export interface MonthNet {
  /** "YYYY-MM" */
  month: string;
  income: number;
  spending: number;
  net: number;
}

export interface NetSummary {
  months: MonthNet[];
  /** mean net across the months found; 0 when there are none */
  average: number;
  /** too few complete months to mean anything yet */
  thin: boolean;
}

/** Fewest complete months before an average is worth showing. One month is
 *  an anecdote, and a single annual bill would define it. */
const MIN_MONTHS = 2;

export interface NetInput {
  txns: MonthTxn[];
  /** synced checking — the accounts money is actually spent from */
  cashIds: Set<string>;
  /** credit accounts: a transfer to one of these is settling real spending */
  creditIds: Set<string>;
  today: string;
  /** how many complete months back to look */
  months?: number;
}

export function netByMonth(input: NetInput): NetSummary {
  const { txns, cashIds, creditIds, today, months = 6 } = input;

  // the first day of the current month: everything on or after it is partial
  const currentMonth = today.slice(0, 7);
  const start = (() => {
    const [y, m] = currentMonth.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 - months, 1));
    return d.toISOString().slice(0, 7);
  })();

  const byMonth = new Map<string, MonthNet>();

  for (const t of txns) {
    if (!cashIds.has(t.account_id)) continue;
    if (isGenerated(t.source)) continue;

    const month = t.date.slice(0, 7);
    if (month >= currentMonth || month < start) continue;

    /* Between your own accounts is not spending — unless it is a card
       payment, which settles spending that already happened. */
    const counterpart = t.transfer_account_id;
    if (counterpart && !creditIds.has(counterpart)) continue;

    const row = byMonth.get(month) ?? { month, income: 0, spending: 0, net: 0 };
    if (t.amount >= 0) row.income += t.amount;
    else row.spending += -t.amount;
    row.net = row.income - row.spending;
    byMonth.set(month, row);
  }

  const list = [...byMonth.values()].sort((a, b) => (a.month < b.month ? -1 : 1));
  const average = list.length ? list.reduce((s, m) => s + m.net, 0) / list.length : 0;

  return { months: list, average, thin: list.length < MIN_MONTHS };
}
