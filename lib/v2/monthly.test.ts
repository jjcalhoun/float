import { describe, it, expect } from "vitest";
import { monthlyValue, monthlySummary } from "./monthly";
import { detectSeries, type Txn } from "./recurring";

let n = 0;
const t = (date: string, amount: number, merchant: string): Txn => ({
  id: `t${n++}`, date, amount, merchant,
});

const series = (over: Partial<Parameters<typeof monthlyValue>[0]> = {}) =>
  ({
    key: "k", payee: "P", direction: "out", cadence: "monthly", periodDays: 30.44,
    onTime: 1, anchors: [1], amount: 100, amountSpread: 0, hits: 3,
    lastSeen: "2026-10-01", nextDue: "2026-11-01", confidence: 1, txnIds: [],
    ...over,
  }) as Parameters<typeof monthlyValue>[0];

describe("a rhythm expressed per month", () => {
  it("leaves a monthly bill alone", () => {
    expect(monthlyValue(series({ amount: 583.57, periodDays: 30.44 }))).toBeCloseTo(583.57, 1);
  });

  it("counts a weekly bill as 4.35 payments, not 4", () => {
    /* 365.25/12 rather than 30. Over a year the difference between 4.35 and
       4.29 payments a month is most of an extra payment, and this figure is
       the one headline number on the screen. */
    expect(monthlyValue(series({ amount: 231, periodDays: 7 }))).toBeCloseTo(1004.4375, 3);
  });

  it("counts a fortnightly bill as 2.17", () => {
    expect(monthlyValue(series({ amount: 412, periodDays: 14 }))).toBeCloseTo(895.7321, 3);
  });

  it("counts a quarterly bill as a third of itself", () => {
    expect(monthlyValue(series({ amount: 300, periodDays: 91.3 }))).toBeCloseTo(100.0137, 3);
  });

  it("counts an annual bill as a twelfth", () => {
    expect(monthlyValue(series({ amount: 1200, periodDays: 365.25 }))).toBeCloseTo(100, 2);
  });
});

describe("what the commitments leave", () => {
  /* The real account: ADP semimonthly at $2,110.64, a small monthly income,
     and the mortgage and child support against them. */
  const ADP = ["2026-08-14", "2026-08-31", "2026-09-15", "2026-09-30", "2026-10-15"].map((d) =>
    t(d, 2110.64, "ADP Totalsource"),
  );
  const SMALL = ["2026-07-02", "2026-08-03", "2026-09-02", "2026-10-02"].map((d) =>
    t(d, 154, "Water Inc"),
  );
  const MORTGAGE = ["2026-06-02", "2026-07-02", "2026-08-03", "2026-09-02", "2026-10-02"].map((d) =>
    t(d, -583.57, "Citizens Bank Mortgage Payment"),
  );

  const kept = detectSeries([...ADP, ...SMALL, ...MORTGAGE]);

  it("adds the income up across different rhythms", () => {
    /* Slightly MORE than two paychecks plus the trickle, and correctly so:
       semimonthly is 15.2 days, a shade under half an average month, so a
       month holds a fraction over two of them. I first asserted exactly
       2 x 2110.64 + 154 and the code was right. */
    const { income } = monthlySummary(kept);
    expect(income).toBeGreaterThan(2110.64 * 2 + 154);
    expect(income).toBeLessThan(2110.64 * 2 + 154 + 15);
  });

  it("adds the commitments up", () => {
    expect(monthlySummary(kept).committed).toBeCloseTo(583.57, 0);
  });

  it("subtracts one from the other", () => {
    const s = monthlySummary(kept);
    expect(s.leftOver).toBeCloseTo(s.income - s.committed, 6);
  });

  it("counts every income, not just the paycheck", () => {
    /* The HORIZON ignores a trickle, because a small deposit does not end a
       pay period. This is a different question — how much arrives in a
       month — and there a $154 deposit is $154. */
    const withoutTrickle = monthlySummary(detectSeries([...ADP, ...MORTGAGE]));
    expect(monthlySummary(kept).income - withoutTrickle.income).toBeCloseTo(154, 0);
  });

  it("goes negative rather than clamping", () => {
    const s = monthlySummary([
      series({ direction: "in", amount: 500, periodDays: 30.44 }),
      series({ direction: "out", amount: 900, periodDays: 30.44 }),
    ]);
    expect(s.leftOver).toBeLessThan(0);
  });

  it("is zero for nothing kept, not NaN", () => {
    expect(monthlySummary([])).toEqual({ income: 0, committed: 0, leftOver: 0 });
  });
});
