"use client";

/* Which merchants are fixed costs — the list screen 1 will draw its outflows
 * from.
 *
 * The detector proposes and you decide. Nothing here is a fixed cost until
 * you tick it, which is what keeps three tidy grocery runs out of your
 * obligations and lets the suggestions be generous: an untouched row costs
 * nothing, so it can afford to be only half sure.
 *
 * Amounts and cadences stay inferred. You are classifying merchants, never
 * typing figures — so when child support moves from $412 fortnightly to $231
 * weekly, the tick stays put and the numbers follow on their own.
 *
 * With one escape hatch: a kept amount can be typed over. Inference is right
 * almost always and wrong exactly when something has just changed, because it
 * takes three occurrences to move the median — and you already know the new
 * figure. Clearing the override resumes inference.
 */

import { useEffect, useMemo, useState } from "react";
import { useTransactions, useAccounts } from "@/hooks/useSupabaseData";
import { useRecurringPayees, useSetRecurringPayee } from "@/hooks/useRecurringPayees";
import { useSimplefinMappings } from "@/hooks/useSimplefin";
import { cashAccounts, isGenerated } from "@/lib/v2/scope";
import { useTxnWindow } from "@/components/providers";
import {
  detectSeries,
  isStale,
  SUGGEST,
  CADENCES,
  type Cadence,
  type Series,
  type Txn,
} from "@/lib/v2/recurring";
import { normalisePayee, displayPayee } from "@/lib/v2/payee";
import { manualSeries } from "@/lib/v2/manual";
import { monthlySummary } from "@/lib/v2/monthly";
import { usePayeeAliases } from "@/hooks/usePayeeAliases";
import { memoByTxns } from "@/lib/v2/cache";
import { applyOverrides } from "@/lib/v2/overrides";
import { fmt, fmt0, shortDate } from "@/lib/format";
import { todayISO } from "@/lib/dates";
import { Card } from "@/components/ui/Card";

const CADENCE_LABEL: Record<string, string> = {
  weekly: "weekly",
  biweekly: "every 2 weeks",
  semimonthly: "twice a month",
  monthly: "monthly",
  quarterly: "quarterly",
  annual: "yearly",
};

export default function RecurringLab() {
  const { data: transactions = [], isLoading } = useTransactions();
  const { data: accounts = [] } = useAccounts();
  const { data: decisions = {} } = useRecurringPayees();
  const { data: aliases = {} } = usePayeeAliases();
  const setDecision = useSetRecurringPayee();
  const { ensureSince } = useTxnWindow();
  const [showDismissed, setShowDismissed] = useState(false);
  const today = todayISO();

  /* Widening the loaded window is a state update, so it belongs in an
     effect — doing it inside useMemo set state during render, which React
     has to unpick with an extra pass on every mount of this screen. */
  useEffect(() => {
    const since = new Date();
    since.setMonth(since.getMonth() - 24);
    ensureSince(since.toISOString().slice(0, 10));
  }, [ensureSince]);

  /* Checking accounts the bank feed actually covers.
   *
   * "Every checking account" was wrong, and it showed: the HELOC payment and
   * the Earnest student loan are paid from IUCU, which is out of scope
   * entirely — v2 is about what SimpleFIN sees at Chase. Scoping by account
   * TYPE quietly dragged a whole second bank back in, and the suggestions
   * list filled with obligations that have nothing to do with the number
   * screen 1 is meant to produce.
   *
   * Requiring a SimpleFIN mapping says the same thing in the app's own terms:
   * if the feed does not cover it, this cannot reason about it. */
  const { data: mappings = [] } = useSimplefinMappings();
  const spendingAccounts = useMemo(() => cashAccounts(accounts, mappings), [accounts, mappings]);
  const spending = useMemo(
    () => new Set(spendingAccounts.map((a) => a.id)),
    [spendingAccounts],
  );
  const creditIds = useMemo(
    () => new Set(accounts.filter((a) => a.type === "credit").map((a) => a.id)),
    [accounts],
  );

  const scopeKey = [...spending].sort().join(",") + "|" + [...creditIds].sort().join(",");

  const scoped: Txn[] = useMemo(
    () =>
      transactions
        /* Not what the app wrote for itself.
           The IUCU payday allocation showed up as detected income, and it is
           not a deposit — ADP splits the pay at source, so that money never
           touches this account. It is a row v1 generated.
           A blacklist of generated sources rather than a whitelist of 'sync':
           manual and imported rows are real money the user put in, and
           excluding them would quietly blind the detector to anything not on
           the feed. If something generated still slips through, it is one
           "Not a bill" tap away — which is rather the point of the list. */
        .filter((t) => !isGenerated(t.source))
        /* Fails CLOSED. "No synced accounts yet, so use them all" reads as
           helpful and is how IUCU flickers into the list for the half-second
           before the mappings query returns. An empty list is visibly empty;
           a list quietly full of the wrong bank is not. */
        .filter((t) => spending.has(t.account_id))
        /* A card payment is regular money that is already answered: screen 1
           shows the balance and takes the payment you intend to make. Offering
           "Chase Credit Card, monthly, $658" as a fixed cost would be a second
           and worse answer to a settled question, so it is never suggested. */
        .filter((t) => !(t.transfer_account_id && creditIds.has(t.transfer_account_id)))
        .map((t) => ({
          id: t.id,
          date: t.date,
          amount: t.amount,
          merchant: t.merchant,
          description: t.description,
        })),
    [transactions, spending, creditIds],
  );

  const series = useMemo(() => {
    // same cache the Float screen uses; the key covers the different scoping
    /* The alias set is part of the cache key: asserting "same as" changes
       what detection returns, and a memo that ignored it would serve the
       answer from before the link. */
    const aliasKey = Object.entries(aliases).sort().flat().join(",");
    const detected = memoByTxns(transactions, `detect|lab|${scopeKey}|${aliasKey}`, () =>
      detectSeries(scoped, { ...SUGGEST, aliases }),
    );
    /* Declared bills sit alongside detected ones, and are edited and removed
       by exactly the same controls — the list should not care which of the
       two a row came from. */
    const all = [...detected, ...manualSeries({ decisions, txns: scoped, detected })];
    return applyOverrides(all, decisions, (s) => normalisePayee(s.payee));
  }, [scoped, decisions, transactions, scopeKey, aliases]);

  // manualSeries stamps its own keys, so this needs no second detection pass
  const declared = (s: Series) => s.key.endsWith("|manual");

  /* Income is kept apart from bills throughout.
     They do different jobs: bills are subtracted from the balance, while
     income sets the HORIZON — "safe to spend until the next ADP deposit" —
     so mixing them in one list invites exactly the confusion of treating a
     paycheck as a fixed cost. */
  const { fixed, suggested, dismissed } = useMemo(() => {
    const fixed: Series[] = [];
    const suggested: Series[] = [];
    const dismissed: Series[] = [];
    for (const s of series) {
      const d = decisions[normalisePayee(s.payee)]?.decision;
      if (d === "fixed") fixed.push(s);
      else if (d === "dismissed") dismissed.push(s);
      else if (!isStale(s, today)) suggested.push(s);
    }
    return { fixed, suggested, dismissed };
  }, [series, decisions, today]);

  const out = (xs: Series[]) => xs.filter((s) => s.direction === "out");
  const inc = (xs: Series[]) => xs.filter((s) => s.direction === "in");

  const { income: monthlyIn, committed: monthly, leftOver } = monthlySummary(fixed);

  const decide = (s: Series, decision: "fixed" | "dismissed" | null) =>
    setDecision.mutate({
      payee_key: normalisePayee(s.payee),
      decision,
      noted_amount: s.amount,
      noted_cadence: s.cadence,
    });

  /* null resumes inference. The decision itself is untouched: typing a figure
     must never be able to un-keep a bill. */
  const setAmount = (s: Series, override_amount: number | null) =>
    setDecision.mutate({
      payee_key: normalisePayee(s.payee),
      decision: "fixed",
      noted_amount: s.amount,
      noted_cadence: s.cadence,
      override_amount,
    });

  const overridden = (s: Series) =>
    decisions[normalisePayee(s.payee)]?.override_amount != null;

  /* A watermark set on screen 1 has to be visible and undoable somewhere, or
     a bill silently stops being counted and nothing on any screen says why. */
  /* The rhythm, when history has not caught up with reality yet. Ten
     fortnightly payments outvote two weekly ones for months. */
  const setCadence = (s: Series, override_cadence: Cadence | null) =>
    setDecision.mutate({
      payee_key: normalisePayee(s.payee),
      decision: "fixed",
      noted_amount: s.amount,
      noted_cadence: s.cadence,
      override_cadence,
    });
  const cadenceOverridden = (s: Series) =>
    decisions[normalisePayee(s.payee)]?.override_cadence != null;

  const paidThrough = (s: Series) => decisions[normalisePayee(s.payee)]?.paid_through ?? null;
  const clearPaidThrough = (s: Series) =>
    setDecision.mutate({
      payee_key: normalisePayee(s.payee),
      decision: "fixed",
      noted_amount: s.amount,
      noted_cadence: s.cadence,
      paid_through: null,
    });

  return (
    <main className="p-4 space-y-5 pb-24">
      <div>
        <h1 className="font-figure text-xl font-bold" style={{ color: "var(--color-text)" }}>
          Recurring
        </h1>
        <p className="text-xs mt-1" style={{ color: "var(--color-muted)" }}>
          Nothing counts as a fixed cost until you keep it. Reading{" "}
          {spendingAccounts.length === 0
            ? "no synced checking accounts"
            : spendingAccounts.map((a) => a.name).join(", ")}
          .
        </p>
      </div>

      {isLoading && (
        <p className="text-sm" style={{ color: "var(--color-faint)" }}>
          Reading history…
        </p>
      )}

      {/* Both figures were already here and nothing subtracted them, which
          left the one question they are good for unanswered: what do my
          commitments leave me each month.

          Shown as the subtraction rather than a lone total, because the
          answer is only meaningful beside its two inputs — and because what
          it EXCLUDES has to travel with it. Everyday spending is not in it,
          and neither is the card payment, which v2 treats as a decision you
          make each cycle rather than a fixed cost. This is not money spare;
          it is what the commitments leave before you have eaten. */}
      <Card className="p-4 space-y-2">
        {monthlyIn > 0 ? (
          <>
            <Line label="Income" value={monthlyIn} />
            <Line label={`Committed (${out(fixed).length})`} value={-monthly} />
            <div
              className="flex items-baseline justify-between pt-2 border-t"
              style={{ borderColor: "var(--color-hairline)" }}
            >
              <span className="text-sm" style={{ color: "var(--color-text)" }}>
                Left over
              </span>
              <span
                className="font-figure text-2xl font-bold"
                style={{ color: leftOver < 0 ? "var(--color-danger)" : "var(--color-text)" }}
              >
                {fmt0(leftOver)}
                <span className="text-sm font-normal" style={{ color: "var(--color-muted)" }}>
                  {" "}/ month
                </span>
              </span>
            </div>
            <p className="text-xs pt-1" style={{ color: "var(--color-faint)" }}>
              An average, from the rhythms below. Before everyday spending and
              before whatever you pay the card.
            </p>
          </>
        ) : (
          <>
            <p className="font-figure text-2xl font-bold" style={{ color: "var(--color-text)" }}>
              {fmt0(monthly)}
              <span className="text-sm font-normal" style={{ color: "var(--color-muted)" }}>
                {" "}/ month in fixed costs
              </span>
            </p>
            <p className="text-xs" style={{ color: "var(--color-faint)" }}>
              from {out(fixed).length} kept · keep an income to see what they leave
            </p>
          </>
        )}
      </Card>

      {out(fixed).length > 0 && (
        <Group title="Fixed costs" subtitle="these are what screen 1 will subtract">
          {out(fixed).map((s) => (
            <Row
              key={s.key}
              s={s}
              action="remove"
              onAct={() => decide(s, null)}
              onAmount={(v) => setAmount(s, v)}
              overridden={overridden(s)}
              onCadence={(c) => setCadence(s, c)}
              cadenceOverridden={cadenceOverridden(s)}
              declared={declared(s)}
              paidThrough={paidThrough(s)}
              onClearPaidThrough={() => clearPaidThrough(s)}
            />
          ))}
        </Group>
      )}

      {inc(fixed).length > 0 && (
        <Group title="Income" subtitle="these set the horizon — safe to spend until the next one">
          {inc(fixed).map((s) => (
            <Row
              key={s.key}
              s={s}
              action="remove"
              onAct={() => decide(s, null)}
              onAmount={(v) => setAmount(s, v)}
              overridden={overridden(s)}
              onCadence={(c) => setCadence(s, c)}
              cadenceOverridden={cadenceOverridden(s)}
              declared={declared(s)}
              paidThrough={paidThrough(s)}
              onClearPaidThrough={() => clearPaidThrough(s)}
            />
          ))}
        </Group>
      )}

      <Group
        title={`Suggested bills${out(suggested).length ? ` (${out(suggested).length})` : ""}`}
        subtitle="found in your history — keep the real obligations, dismiss the rest"
      >
        {out(suggested).length === 0 ? (
          <p className="px-3 py-4 text-sm" style={{ color: "var(--color-faint)" }}>
            Nothing new.
          </p>
        ) : (
          out(suggested).map((s) => (
            <Row
              key={s.key}
              s={s}
              action="keep"
              onAct={() => decide(s, "fixed")}
              onDismiss={() => decide(s, "dismissed")}
            />
          ))
        )}
      </Group>

      {inc(suggested).length > 0 && (
        <Group title={`Suggested income (${inc(suggested).length})`} subtitle="money arriving on a rhythm">
          {inc(suggested).map((s) => (
            <Row
              key={s.key}
              s={s}
              action="keep"
              onAct={() => decide(s, "fixed")}
              onDismiss={() => decide(s, "dismissed")}
            />
          ))}
        </Group>
      )}

      {dismissed.length > 0 && (
        <div>
          <button
            onClick={() => setShowDismissed((v) => !v)}
            className="text-xs font-semibold"
            style={{ color: "var(--color-muted)" }}
          >
            {showDismissed ? "Hide" : "Show"} {dismissed.length} dismissed
          </button>
          {showDismissed && (
            <Card className="divide-y mt-2" style={{ borderColor: "var(--color-hairline)" }}>
              {dismissed.map((s) => (
                <Row key={s.key} s={s} action="undo" onAct={() => decide(s, null)} dim />
              ))}
            </Card>
          )}
        </div>
      )}
    </main>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-sm truncate" style={{ color: "var(--color-muted)" }}>
        {label}
      </span>
      <span className="font-figure text-sm shrink-0" style={{ color: "var(--color-text)" }}>
        {value < 0 ? `− ${fmt0(-value)}` : fmt0(value)}
      </span>
    </div>
  );
}

function Group({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-sm font-semibold" style={{ color: "var(--color-text)" }}>
          {title}
        </h2>
        <p className="text-xs" style={{ color: "var(--color-muted)" }}>
          {subtitle}
        </p>
      </div>
      <Card className="divide-y" style={{ borderColor: "var(--color-hairline)" }}>
        {children}
      </Card>
    </section>
  );
}

/* The rhythm, as a choice rather than a verdict.
   Showing the current cadence as the selected option — and "detected" as a
   way back — keeps this a correction of something rather than a second
   schedule to maintain. */
function CadenceField({
  value,
  overridden,
  onChange,
}: {
  value: Cadence;
  overridden: boolean;
  onChange: (c: Cadence | null) => void;
}) {
  /* When overridden, `value` IS the override, so it has to appear among the
     options or the select has nothing to select — and the escape hatch is
     labelled "use detected" rather than naming a cadence, because the
     detected one is whatever history says today. */
  return (
    <select
      aria-label="how often"
      value={overridden ? value : "__detected"}
      onChange={(e) =>
        onChange(e.target.value === "__detected" ? null : (e.target.value as Cadence))
      }
      className="bg-transparent outline-none text-xs underline"
      style={{ color: overridden ? "var(--color-primary)" : "var(--color-faint)" }}
    >
      <option value="__detected">
        {overridden ? "use detected" : CADENCE_LABEL[value]}
      </option>
      {CADENCES.map((c) => (
        <option key={c} value={c}>
          {CADENCE_LABEL[c]}
        </option>
      ))}
    </select>
  );
}

/* The inferred figure, typed over in place.
   Showing the current number as the field's value — rather than an empty box —
   means an override is a correction of something, and clearing it back to the
   detected value is a visible act rather than a hidden setting. */
function AmountField({
  value,
  sign,
  onSave,
}: {
  value: number;
  sign: string;
  onSave: (v: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <span className="flex items-baseline shrink-0">
      <span className="text-sm" style={{ color: "var(--color-muted)" }}>
        {sign}$
      </span>
      <input
        inputMode="decimal"
        aria-label="amount"
        value={draft ?? value.toFixed(2)}
        onFocus={() => setDraft(value.toFixed(2))}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const n = Number(draft);
          setDraft(null);
          if (draft !== null && Number.isFinite(n) && n > 0 && Math.abs(n - value) > 0.004) {
            onSave(n);
          }
        }}
        className="w-[72px] text-right bg-transparent outline-none font-figure text-sm"
        style={{ color: "var(--color-text)" }}
      />
    </span>
  );
}

function Row({
  s,
  action,
  onAct,
  onDismiss,
  onAmount,
  overridden,
  onCadence,
  cadenceOverridden,
  declared,
  paidThrough,
  onClearPaidThrough,
  dim,
}: {
  s: Series;
  action: "keep" | "remove" | "undo";
  onAct: () => void;
  onDismiss?: () => void;
  /** kept rows only: type over the inferred amount; null resumes inference */
  onAmount?: (v: number | null) => void;
  overridden?: boolean;
  /** kept rows only: put it on a different rhythm; null resumes inference */
  onCadence?: (c: Cadence | null) => void;
  cadenceOverridden?: boolean;
  /** declared from Spending rather than found in the history */
  declared?: boolean;
  /** "paid up through" watermark set from screen 1, if any */
  paidThrough?: string | null;
  onClearPaidThrough?: () => void;
  dim?: boolean;
}) {
  const label = action === "keep" ? "Keep" : action === "remove" ? "Remove" : "Undo";
  return (
    <div className="px-3 py-2.5 flex items-center gap-3" style={{ opacity: dim ? 0.5 : 1 }}>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="text-sm truncate" style={{ color: "var(--color-text)" }}>
            {s.payee}
          </span>
          {onAmount ? (
            <AmountField
              value={s.amount}
              sign={s.direction === "in" ? "+" : ""}
              onSave={onAmount}
            />
          ) : (
            <span
              className="font-figure text-sm shrink-0"
              style={{ color: s.direction === "in" ? "var(--color-positive)" : "var(--color-text)" }}
            >
              {s.direction === "in" ? "+" : ""}
              {fmt(s.amount)}
            </span>
          )}
        </div>
        <p className="text-xs flex items-center gap-1 flex-wrap" style={{ color: "var(--color-faint)" }}>
          {onCadence ? (
            <CadenceField
              value={s.cadence}
              overridden={!!cadenceOverridden}
              onChange={onCadence}
            />
          ) : (
            <span>{CADENCE_LABEL[s.cadence]}</span>
          )}
          <span>
            · {declared ? `added by you · ${s.hits} seen` : `${s.hits}×`} · next{" "}
            {shortDate(s.nextDue)}
          </span>
          {!overridden && s.amountSpread > 0.08 && (
            <> · varies ±{Math.round(s.amountSpread * 100)}%</>
          )}
          {overridden && onAmount && (
            <>
              {" "}· edited ·{" "}
              <button onClick={() => onAmount(null)} className="underline">
                use detected
              </button>
            </>
          )}
        </p>
        {paidThrough && (
          <p className="text-xs" style={{ color: "var(--color-positive)" }}>
            paid through {shortDate(paidThrough)}
            {onClearPaidThrough && (
              <>
                {" "}·{" "}
                <button onClick={onClearPaidThrough} className="underline">
                  undo
                </button>
              </>
            )}
          </p>
        )}
      </div>
      {onDismiss && (
        <button
          onClick={onDismiss}
          className="text-xs shrink-0 underline"
          style={{ color: "var(--color-muted)" }}
        >
          Not a bill
        </button>
      )}
      <button
        onClick={onAct}
        className="text-xs font-semibold px-2.5 py-1.5 rounded-md shrink-0"
        style={
          action === "keep"
            ? { background: "var(--color-primary)", color: "#fff" }
            : { color: "var(--color-muted)" }
        }
      >
        {label}
      </button>
    </div>
  );
}
