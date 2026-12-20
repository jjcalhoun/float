import { describe, it, expect } from "vitest";
import { netByMonth, type MonthTxn } from "./netByMonth";

const CHK = "chase-checking";
const CARD = "chase-card";
const SAV = "chase-savings";

const t = (
  date: string,
  amount: number,
  over: Partial<MonthTxn> = {},
): MonthTxn => ({
  date,
  amount,
  account_id: CHK,
  type: amount < 0 ? "expense" : "income",
  source: "sync",
  ...over,
});

const base = {
  cashIds: new Set([CHK]),
  creditIds: new Set([CARD]),
  today: "2026-12-20",
};

describe("what a month leaves", () => {
  it("is income minus spending, per month", () => {
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 2110.64),
        t("2026-10-20", -500),
        t("2026-11-15", 2110.64),
        t("2026-11-20", -1500),
      ],
    });
    expect(r.months.map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
    expect(r.months[0].net).toBeCloseTo(1610.64, 2);
    expect(r.months[1].net).toBeCloseTo(610.64, 2);
  });

  it("averages the months it found", () => {
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000), t("2026-10-20", -400),
        t("2026-11-15", 1000), t("2026-11-20", -800),
      ],
    });
    expect(r.average).toBeCloseTo((600 + 200) / 2, 2);
  });
});

describe("the current month", () => {
  it("is excluded, because it is not over", () => {
    /* On the 20th, December has three weeks of spending and two paydays.
       Averaging it with finished months drags the figure down for no reason
       but the date. */
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000), t("2026-10-20", -400),
        t("2026-11-15", 1000), t("2026-11-20", -400),
        t("2026-12-15", 1000), // December's spending has not happened yet
      ],
    });
    expect(r.months.map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
    expect(r.average).toBeCloseTo(600, 2);
  });

  it("stops at the window it was given", () => {
    const r = netByMonth({
      ...base,
      months: 2,
      txns: [t("2026-08-15", 9999), t("2026-10-15", 1000), t("2026-11-15", 1000)],
    });
    expect(r.months.map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
  });
});

describe("money moved is not money spent", () => {
  it("ignores a transfer to your own savings", () => {
    /* Putting money aside must not look identical to losing it. */
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000),
        t("2026-10-16", -100, { type: "transfer", transfer_account_id: SAV }),
        t("2026-11-15", 1000),
      ],
    });
    expect(r.months[0].spending).toBe(0);
    expect(r.months[0].net).toBe(1000);
  });

  it("ignores money coming BACK from savings", () => {
    /* Otherwise topping up checking reads as a bumper month. */
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000),
        t("2026-10-17", 138.49, { type: "transfer", transfer_account_id: SAV }),
        t("2026-11-15", 1000),
      ],
    });
    expect(r.months[0].income).toBe(1000);
  });

  it("COUNTS a card payment, which settles spending that really happened", () => {
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000),
        t("2026-10-25", -300, { type: "transfer", transfer_account_id: CARD }),
        t("2026-11-15", 1000),
      ],
    });
    expect(r.months[0].spending).toBe(300);
    expect(r.months[0].net).toBe(700);
  });

  it("does not count card purchases, only their payment", () => {
    /* Counting both would charge you twice for the same groceries. The card
       account is not in cashIds, so its purchases never arrive. */
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000),
        t("2026-10-18", -250, { account_id: CARD }),
        t("2026-11-15", 1000),
      ],
    });
    expect(r.months[0].spending).toBe(0);
  });
});

describe("what it refuses to count", () => {
  it("ignores accounts out of scope", () => {
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000),
        t("2026-10-16", -900, { account_id: "iucu-checking" }),
        t("2026-11-15", 1000),
      ],
    });
    expect(r.months[0].spending).toBe(0);
  });

  it("ignores rows the app generated for itself", () => {
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000),
        t("2026-10-16", -40, { source: "interest" }),
        t("2026-10-17", -60, { source: "escrow" }),
        t("2026-11-15", 1000),
      ],
    });
    expect(r.months[0].spending).toBe(0);
  });
});

describe("too little history", () => {
  it("says so rather than averaging one month", () => {
    /* One month is an anecdote, and a single annual bill would define it. */
    const r = netByMonth({ ...base, txns: [t("2026-11-15", 1000), t("2026-11-20", -400)] });
    expect(r.months).toHaveLength(1);
    expect(r.thin).toBe(true);
  });

  it("is not thin once there are two", () => {
    const r = netByMonth({
      ...base,
      txns: [t("2026-10-15", 1000), t("2026-11-15", 1000)],
    });
    expect(r.thin).toBe(false);
  });

  it("copes with no transactions at all", () => {
    const r = netByMonth({ ...base, txns: [] });
    expect(r).toEqual({ months: [], average: 0, thin: true });
  });

  it("reports a negative average rather than hiding it", () => {
    const r = netByMonth({
      ...base,
      txns: [
        t("2026-10-15", 1000), t("2026-10-20", -1400),
        t("2026-11-15", 1000), t("2026-11-20", -1200),
      ],
    });
    expect(r.average).toBeCloseTo(-300, 2);
  });
});
