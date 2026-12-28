import { useEffect, useMemo, useState } from "react";
import { getBudgetPeriod } from "./budgetPeriod";
import { yearEndForecastDetails, compareYearEndSavings, monthLabel } from "./monthlyPlanning.mjs";
import SpendDashboard from "./SpendDashboard";

const DAY_MS = 24 * 60 * 60 * 1000;

function formatMoney(value, currency) {
  return `${currency} ${Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function dateOnly(date) {
  const dubai = new Date(date.getTime() + 4 * 3600000);
  return new Date(dubai.getUTCFullYear(), dubai.getUTCMonth(), dubai.getUTCDate());
}

function daysBetweenInclusive(start, end) {
  const s = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const e = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.max(0, Math.floor((e - s) / DAY_MS) + 1);
}

function normalizeDuplicateMerchant(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function transactionTimestamp(item) {
  const value = new Date(item.originalOccurredAt || item.occurredAt || item.receivedAt || 0).getTime();
  return Number.isFinite(value) ? value : null;
}

function dedupeShortcutTransactions(items) {
  const kept = [];

  [...items]
    .sort((a, b) => Number(Boolean(b.dateEditedAt)) - Number(Boolean(a.dateEditedAt)) || (transactionTimestamp(a) || 0) - (transactionTimestamp(b) || 0))
    .forEach((item) => {
      const time = transactionTimestamp(item);
      if (time == null) {
        kept.push(item);
        return;
      }

      const duplicate = kept.some((existing) => {
        const existingTime = transactionTimestamp(existing);
        if (existingTime == null) return false;

        if (
          item.eventFingerprint &&
          existing.eventFingerprint &&
          item.eventFingerprint === existing.eventFingerprint
        ) {
          return true;
        }

        const sameCore =
          Number(existing.amount || 0) === Number(item.amount || 0) &&
          String(existing.currency || "AED").toUpperCase() === String(item.currency || "AED").toUpperCase() &&
          normalizeDuplicateMerchant(existing.merchant) === normalizeDuplicateMerchant(item.merchant);

        if (!sameCore) return false;

        if (item.source === "iphone-shortcut" && existing.source === "iphone-shortcut") {
          return Math.abs(time - existingTime) <= 5 * 60 * 1000;
        }

        const sameOccurredAt = String(existing.originalOccurredAt || existing.occurredAt || "") === String(item.originalOccurredAt || item.occurredAt || "");
        const existingReceived = new Date(existing.receivedAt || 0).getTime();
        const itemReceived = new Date(item.receivedAt || 0).getTime();
        const receivedClose =
          Number.isFinite(existingReceived) &&
          Number.isFinite(itemReceived) &&
          Math.abs(existingReceived - itemReceived) <= 2 * 60 * 1000;

        return sameOccurredAt && receivedClose;
      });

      if (!duplicate) kept.push(item);
    });

  return kept.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
}

function cycleForDate(value) {
  const date = dateOnly(new Date(value));
  if (Number.isNaN(date.getTime())) return null;

  let year = date.getFullYear();
  let monthIndex = date.getMonth();

  if (date.getDate() >= 28) {
    monthIndex += 1;
    if (monthIndex === 12) {
      monthIndex = 0;
      year += 1;
    }
  }

  const end = new Date(year, monthIndex, 27);
  const start = new Date(year, monthIndex - 1, 28);

  return {
    key: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,
    label: `${end.toLocaleString(undefined, { month: "long" })} ${year}`,
    start,
    end,
  };
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCycleCsv(cycle, items) {
  const header = [
    "Occurred At",
    "Merchant",
    "Amount",
    "Currency",
    "Classification",
    "Type",
    "Account",
    "Card Last 4",
    "Source",
    "Received At",
    "Classified By",
  ];

  const rows = items.map((item) => [
    item.occurredAt,
    item.merchant,
    item.amount,
    item.currency,
    item.classification || "pending",
    item.type,
    item.account,
    item.cardLast4,
    item.source,
    item.receivedAt,
    item.classifiedBy,
  ]);

  const csv = [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `smart-budget-${cycle.key}-28-to-27.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function DailySpend({ onBack }) {
  const [transactions, setTransactions] = useState([]);
  const [budgetDay, setBudgetDay] = useState(() => dateOnly(new Date()).getTime());
  const [closedYears, setClosedYears] = useState(null);
  const [closedYearsError, setClosedYearsError] = useState("");
  const [closedYearsRetry, setClosedYearsRetry] = useState(0);
  const activeYear = getBudgetPeriod(new Date()).year;
  const [rules, setRules] = useState({});
  const [settings, setSettings] = useState({});
  const [tab, setTab] = useState("pending");
  const [remember, setRemember] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [merchant, setMerchant] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState(
    new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
  );
  const [downloadedCycles, setDownloadedCycles] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("dailySpendDownloadedCycles") || "{}");
    } catch {
      return {};
    }
  });
  const [visibleCount, setVisibleCount] = useState(50);
  const [editingDate, setEditingDate] = useState(null);
  const [dateBusy, setDateBusy] = useState(false);
  const [dateError, setDateError] = useState("");

  let general = {};
  try {
    general = JSON.parse(localStorage.getItem("userBudgetData") || "{}");
  } catch {
    general = {};
  }

  const currency = general.currency || "AED";
  const startingEstimate = Number(general.dailySpendTarget ?? 450);

  useEffect(() => {
    let disposed = false;
    setClosedYearsError("");
    fetch("/api/year-end-savings", { method: "POST", credentials: "same-origin", cache: "no-store" })
      .then(response => {
        if (!response.ok) throw new Error("Could not load closed-year savings.");
        return response.json();
      })
      .then(data => { if (!disposed) setClosedYears(data.records || []); })
      .catch(err => { if (!disposed) setClosedYearsError(err.message); });
    return () => { disposed = true; };
  }, [activeYear, closedYearsRetry]);

  async function load({ silent = false } = {}) {
    if (!silent) setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/daily-spend", {
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Could not load Daily Spend");
      const data = await response.json();
      const nextTransactions = data.transactions || [];
      const nextRules = data.rules || {};
      const nextSettings = data.settings || {};

      setTransactions((current) =>
        JSON.stringify(current) === JSON.stringify(nextTransactions)
          ? current
          : nextTransactions
      );
      setRules((current) =>
        JSON.stringify(current) === JSON.stringify(nextRules)
          ? current
          : nextRules
      );
      setSettings((current) =>
        JSON.stringify(current) === JSON.stringify(nextSettings)
          ? current
          : nextSettings
      );
    } catch (err) {
      setError(err.message || "Could not load Daily Spend");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    let disposed = false;

    async function refresh() {
      if (disposed) return;
      setBudgetDay(dateOnly(new Date()).getTime());
      await load({ silent: true });
    }

    void load();
    const timer = setInterval(refresh, 3000);

    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, []);

  function beginDateEdit(item) {
    const stamp = new Date(item.occurredAt);
    const date = Number.isFinite(stamp.getTime())
      ? new Date(stamp.getTime() + 4 * 3600000).toISOString().slice(0, 10)
      : new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
    setDateError("");
    setEditingDate({ id: item.id, date, merchant: item.merchant });
  }

  async function saveDateEdit(event) {
    event.preventDefault();
    if (!editingDate || dateBusy) return;
    setDateBusy(true);
    setDateError("");
    try {
      const response = await fetch("/api/daily-spend", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "edit-date", id: editingDate.id, date: editingDate.date }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not change date");
      // A moved transaction changes the contents of any archived CSV.
      setDownloadedCycles({});
      localStorage.removeItem("dailySpendDownloadedCycles");
      setEditingDate(null);
      await load({ silent: true });
    } catch (err) {
      setDateError(err.message || "Could not change date");
    } finally {
      setDateBusy(false);
    }
  }

  async function classify(transaction, classification) {
    setError("");
    try {
      const response = await fetch("/api/daily-spend", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: transaction.id,
          classification,
          rememberMerchant: Boolean(remember[transaction.id]),
        }),
      });
      if (!response.ok) throw new Error("Could not update transaction");
      await load();
    } catch (err) {
      setError(err.message || "Could not update transaction");
    }
  }

  async function addTransaction(e) {
    e.preventDefault();
    setError("");
    try {
      const response = await fetch("/api/daily-spend", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchant,
          amount: Number(amount),
          currency,
          occurredAt: new Date(`${occurredAt}T12:00:00+04:00`).toISOString(),
        }),
      });
      if (!response.ok) throw new Error("Could not add transaction");
      setMerchant("");
      setAmount("");
      await load();
    } catch (err) {
      setError(err.message || "Could not add transaction");
    }
  }

  async function forgetMerchant(key) {
    setError("");
    try {
      const response = await fetch("/api/daily-spend", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchant: key }),
      });
      if (!response.ok) throw new Error("Could not remove merchant rule");
      await load();
    } catch (err) {
      setError(err.message || "Could not remove merchant rule");
    }
  }

  async function deleteTransaction(transaction) {
    if (!window.confirm(`Delete this transaction?\n\n${transaction.merchant || "Unknown merchant"} · ${formatMoney(transaction.amount, transaction.currency || currency)}`)) {
      return;
    }

    setError("");
    try {
      const response = await fetch("/api/daily-spend", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: transaction.id }),
      });
      if (!response.ok) throw new Error("Could not delete transaction");
      await load({ silent: true });
    } catch (err) {
      setError(err.message || "Could not delete transaction");
    }
  }

  const analysisTransactions = useMemo(
    () => dedupeShortcutTransactions(transactions),
    [transactions]
  );

  const dailyTransactions = useMemo(
    () => analysisTransactions.filter((item) => item.classification === "daily_spend"),
    [analysisTransactions]
  );

  const suppressedDuplicateCount = transactions.length - analysisTransactions.length;

  const completedCycles = useMemo(() => {
    const grouped = new Map();
    const today = new Date(budgetDay);

    analysisTransactions.forEach((item) => {
      const cycle = cycleForDate(item.occurredAt);
      if (!cycle || cycle.end >= today) return;

      if (!grouped.has(cycle.key)) {
        grouped.set(cycle.key, { ...cycle, transactions: [] });
      }
      grouped.get(cycle.key).transactions.push(item);
    });

    return Array.from(grouped.values()).sort((a, b) => b.end - a.end);
  }, [analysisTransactions, budgetDay]);

  function markCycleDownloaded(cycle) {
    downloadCycleCsv(cycle, cycle.transactions);
    const next = { ...downloadedCycles, [cycle.key]: true };
    setDownloadedCycles(next);
    localStorage.setItem("dailySpendDownloadedCycles", JSON.stringify(next));
  }

  async function deleteCycle(cycle) {
    if (!downloadedCycles[cycle.key]) return;

    const confirmed = window.confirm(
      `Delete all ${cycle.transactions.length} transactions from ${cycle.start.toLocaleDateString()} to ${cycle.end.toLocaleDateString()}?\n\nThis does not delete remembered merchant rules.`
    );
    if (!confirmed) return;

    setError("");
    try {
      const response = await fetch("/api/daily-spend", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: cycle.transactions.map((item) => item.id) }),
      });
      if (!response.ok) throw new Error("Could not delete archived cycle");

      const next = { ...downloadedCycles };
      delete next[cycle.key];
      setDownloadedCycles(next);
      localStorage.setItem("dailySpendDownloadedCycles", JSON.stringify(next));
      await load({ silent: true });
    } catch (err) {
      setError(err.message || "Could not delete archived cycle");
    }
  }

  const now = new Date();
  const today = dateOnly(now);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const earliestDailySpendDate = dailyTransactions.reduce((earliest, item) => {
    const when = new Date(item.occurredAt);
    if (Number.isNaN(when.getTime())) return earliest;
    const day = dateOnly(when);
    return !earliest || day < earliest ? day : earliest;
  }, null);

  const configuredTrackingStart = settings.trackingStartedAt
    ? dateOnly(new Date(settings.trackingStartedAt))
    : null;

  // Never let a later/corrupted persisted tracking start hide real Daily Spend
  // history. If tracking began earlier than the first classified purchase we
  // preserve those genuine zero-spend days; otherwise the earliest real Daily
  // Spend transaction is the safe lower bound.
  const trackingStart = configuredTrackingStart && !Number.isNaN(configuredTrackingStart.getTime())
    ? earliestDailySpendDate && earliestDailySpendDate < configuredTrackingStart
      ? earliestDailySpendDate
      : configuredTrackingStart
    : earliestDailySpendDate || today;

  const completedDays = trackingStart <= yesterday
    ? daysBetweenInclusive(trackingStart, yesterday)
    : 0;

  const completedSpend = dailyTransactions.reduce((sum, item) => {
    const when = new Date(item.occurredAt);
    if (Number.isNaN(when.getTime())) return sum;
    const day = dateOnly(when);
    return day >= trackingStart && day <= yesterday
      ? sum + Number(item.amount || 0)
      : sum;
  }, 0);

  const actualAverage = completedDays > 0 ? completedSpend / completedDays : 0;
  const forecastAverage = completedDays >= 7 ? actualAverage : startingEstimate;

  const completedWindowTransactions = dailyTransactions
    .filter((item) => {
      const when = new Date(item.occurredAt);
      if (Number.isNaN(when.getTime())) return false;
      const day = dateOnly(when);
      return day >= trackingStart && day <= yesterday;
    })
    .sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));

  const largestCompletedTransactions = completedWindowTransactions.slice(0, 10);
  const projection = yearEndForecastDetails(localStorage, getBudgetPeriod(now), forecastAverage, now);
  const { year: forecastYear, daysRemaining, dailyAllowance, projectedAdditionalSaving } = projection;
  const { prior: priorYearClose, netChange } = compareYearEndSavings(closedYears || [], forecastYear, projectedAdditionalSaving, currency);

  const todaySpend = dailyTransactions.reduce((sum, item) => {
    const when = dateOnly(new Date(item.occurredAt));
    return when.getTime() === today.getTime()
      ? sum + Number(item.amount || 0)
      : sum;
  }, 0);

  const futureSpend = dailyTransactions.filter(item => dateOnly(new Date(item.occurredAt)) > today).reduce((sum,item)=>sum+Number(item.amount || 0),0);

  const counts = {
    pending: analysisTransactions.filter((item) => !item.classification || item.classification === "pending").length,
    daily_spend: analysisTransactions.filter((item) => item.classification === "daily_spend").length,
    already_budgeted: analysisTransactions.filter((item) => item.classification === "already_budgeted").length,
    ignored: analysisTransactions.filter((item) => item.classification === "ignored").length,
  };

  const filtered = analysisTransactions.filter((item) => {
    const c = item.classification || "pending";
    return c === tab;
  });

  const visibleFiltered = filtered.slice(0, visibleCount);

  const tabs = [
    ["dashboard", "Dashboard"],
    ["pending", "Pending"],
    ["daily_spend", "Daily Spend"],
    ["already_budgeted", "Already Budgeted"],
    ["ignored", "Ignored"],
  ];

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h2 className="text-3xl font-extrabold text-indigo-700 dark:text-indigo-300">
            Daily Spend
          </h2>
          <p className="text-sm font-semibold text-gray-500 dark:text-gray-400 mt-1">
            New purchase SMS alerts arrive here automatically for classification.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="px-5 py-3 rounded-xl bg-white text-indigo-700 font-bold shadow ring-1 ring-indigo-200"
        >
          Back to Monthly Budget
        </button>
      </div>



      {error && (
        <div className="mb-5 rounded-xl bg-red-50 p-4 font-semibold text-red-700">
          {error}
        </div>
      )}

      <details className="mb-6 rounded-2xl bg-white dark:bg-gray-800 p-4 shadow">
        <summary className="cursor-pointer font-extrabold text-indigo-700 dark:text-indigo-300">
          Calculation details
        </summary>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm font-semibold text-gray-700 dark:text-gray-200">
          <div>Completed spend used: <strong>{formatMoney(completedSpend, currency)}</strong></div>
          <div>Completed days used: <strong>{completedDays}</strong></div>
          <div>Calculated actual average: <strong>{formatMoney(actualAverage, currency)}</strong></div>
          <div>Transactions in average window: <strong>{completedWindowTransactions.length}</strong></div>
          <div>Duplicate Shortcut records ignored in calculations: <strong>{suppressedDuplicateCount}</strong></div>
          <div>Tracking start: <strong>{trackingStart.toLocaleDateString()}</strong></div>
          <div>Average through: <strong>{yesterday.toLocaleDateString()}</strong></div>
        </div>

        {largestCompletedTransactions.length > 0 && (
          <div className="mt-4">
            <div className="font-extrabold text-gray-800 dark:text-gray-100 mb-2">
              10 largest Daily Spend transactions in this average
            </div>
            <div className="space-y-1 text-sm">
              {largestCompletedTransactions.map((item) => (
                <div key={item.id} className="rounded-lg bg-amber-50 dark:bg-gray-700 px-3 py-2">
                  {new Date(item.occurredAt).toLocaleString()} · {item.merchant || "Unknown merchant"} · <strong>{formatMoney(item.amount, item.currency || currency)}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </details>

      <section className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <div className="md:col-span-2 rounded-3xl bg-gradient-to-br from-indigo-600 to-purple-700 text-white p-6 shadow-xl">
          <div className="text-sm font-extrabold uppercase tracking-wide text-white/75">
            Projected balance · 27 December {forecastYear}
          </div>
          <div className="mt-2 text-4xl font-extrabold">
            {formatMoney(projectedAdditionalSaving, currency)}
          </div>
          <div className="mt-4 text-sm font-semibold text-white/90">
            {daysRemaining > 0 ? (
              <>
                {formatMoney(dailyAllowance, currency)} December daily allowance
                {" · "}
                {formatMoney(forecastAverage, currency)} forecast daily spend
                {" · "}
                {daysRemaining} {daysRemaining === 1 ? "day" : "days"} left
              </>
            ) : "December budget cutoff reached · 0 days left"}
          </div>
          <div className="mt-2 text-xs text-white/75">
            {daysRemaining === 0
              ? "Showing the December remaining balance with no further spending forecast."
              : completedDays >= 7
                ? `Forecast uses your actual ${completedDays}-day average.`
                : `Using your starting estimate until 7 completed tracking days are available.`}
          </div>
        </div>

        <div className="rounded-3xl bg-white dark:bg-gray-800 p-6 shadow">
          <div className="text-sm font-bold text-gray-500">Today so far</div>
          <div className="mt-2 text-3xl font-extrabold text-indigo-700 dark:text-indigo-300">
            {formatMoney(todaySpend, currency)}
          </div>
          <div className="mt-2 text-xs font-semibold text-gray-500">
            Today is not included in the completed-day average yet.
            {futureSpend > 0 && <span className="block mt-2">Future-dated spend: {formatMoney(futureSpend, currency)}</span>}
          </div>
        </div>

        <div className="rounded-3xl bg-white dark:bg-gray-800 p-6 shadow">
          <div className="text-sm font-bold text-gray-500">Actual daily average</div>
          <div className="mt-2 text-3xl font-extrabold text-indigo-700 dark:text-indigo-300">
            {completedDays ? formatMoney(actualAverage, currency) : "Not enough data"}
          </div>
          <div className="mt-2 text-xs font-semibold text-gray-500">
            {completedDays} completed tracking day{completedDays === 1 ? "" : "s"}, including zero-spend days.
          </div>
        </div>
      </section>

      <section className="mb-6 rounded-3xl bg-white dark:bg-gray-800 p-4 sm:p-6 shadow">
        <h3 className="text-lg font-extrabold text-indigo-700 dark:text-indigo-300">Yearly savings</h3>
        <p className="mt-1 text-sm text-gray-500">Closed financial years are saved separately from the live forecast.</p>
        {closedYearsError ? (
          <p role="alert" className="mt-3 text-sm text-red-600">{closedYearsError} <button type="button" className="underline" onClick={() => setClosedYearsRetry(n => n + 1)}>Retry</button></p>
        ) : closedYears === null ? (
          <p role="status" className="mt-3 text-sm text-gray-500">Loading closed financial years…</p>
        ) : (
          <div className="mt-3 divide-y dark:divide-gray-700">
            {closedYears.length === 0 && <p className="py-3 text-sm text-gray-500">No saved December closing budget is available yet.</p>}
            {closedYears.map(row => (
              <div key={row.year} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <div className="font-bold">{row.year} · Closed</div>
                  <div className="text-xs text-gray-500">Recorded December balance after expected expenses · 27 Dec cutoff</div>
                </div>
                <strong className="text-lg tabular-nums text-gray-800 dark:text-gray-100">{formatMoney(row.amount, row.currency)}</strong>
              </div>
            ))}
          </div>
        )}
        <div className="mt-3 rounded-xl bg-indigo-50 dark:bg-gray-700 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-indigo-700 dark:text-indigo-300">{forecastYear} · Projected closing balance</div>
              <div className="text-xs text-gray-500 dark:text-gray-300">Includes the current account balance and remaining forecasts</div>
            </div>
            <strong className="text-xl text-indigo-700 dark:text-indigo-300">{formatMoney(projectedAdditionalSaving, currency)}</strong>
          </div>
          {priorYearClose && (
            <div className="mt-3 border-t border-indigo-200 dark:border-gray-600 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold">{forecastYear} projected new savings</span>
                <strong className="tabular-nums">{formatMoney(netChange, currency)}</strong>
              </div>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-300">Projected closing balance minus the prior year’s recorded closing balance. Assumes savings carry forward in the same account. Transfers to another account are not tracked by this calculation.</p>
            </div>
          )}
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer font-bold text-indigo-700 dark:text-indigo-300">Check {forecastYear} forecast calculation</summary>
          <div className="mt-3 space-y-2 text-sm">
            {[
              [projection.activeMonth + " current account", projection.currentBalance],
              ["Less remaining expected expenses", -projection.expectedExpenses],
              ["Plus later months’ forecast income", projection.futureIncome],
              ["Less later months’ forecast expenses", -projection.futureExpenses],
              ["Less forecast daily spend (" + daysRemaining + " days)", -projection.forecastDailySpend],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3"><span>{label}</span><span className="tabular-nums whitespace-nowrap">{formatMoney(value, currency)}</span></div>
            ))}
            <div className="flex justify-between gap-3 font-extrabold border-t pt-2"><span>Projected closing balance</span><span>{formatMoney(projectedAdditionalSaving, currency)}</span></div>
            {!projection.hasSavedCurrent && <p className="text-amber-700 dark:text-amber-300">No active-month current account balance has been saved. Enter or sync the balance for a reliable forecast.</p>}
            <p className="text-xs text-gray-500">The active month’s forecast salary is not added again: its live current account already represents the starting balance. The following January preview is excluded.</p>
            {projection.futureMonths.length > 0 && <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b"><th className="py-2">Month</th><th className="text-right">Income</th><th className="text-right">Expenses</th><th className="text-right">Net</th></tr></thead>
                <tbody>{projection.futureMonths.map(row => (
                  <tr key={row.key} className="border-b border-gray-100 dark:border-gray-700">
                    <td className="py-2">{monthLabel(row.key, forecastYear)}{row.inherited && <span className="ml-1 text-xs text-gray-500">(carried plan)</span>}</td>
                    <td className="text-right whitespace-nowrap">{formatMoney(row.income, currency)}</td>
                    <td className="text-right whitespace-nowrap">{formatMoney(row.expense, currency)}</td>
                    <td className="text-right whitespace-nowrap">{formatMoney(row.income - row.expense, currency)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>}
          </div>
        </details>
      </section>

      <form
        onSubmit={addTransaction}
        className="mb-6 rounded-3xl bg-white dark:bg-gray-800 p-5 shadow"
      >
        <h3 className="text-lg font-extrabold text-gray-800 dark:text-white mb-4">
          Add a transaction manually
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            value={merchant}
            onChange={(e) => setMerchant(e.target.value)}
            placeholder="Merchant / description"
            className="p-3 rounded-xl border"
            required
          />
          <input
            type="number"
            min="0"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Amount"
            className="p-3 rounded-xl border"
            required
          />
          <input
            type="date"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
            className="p-3 rounded-xl border"
            required
          />
          <button
            type="submit"
            className="p-3 rounded-xl bg-indigo-600 text-white font-extrabold hover:bg-indigo-700"
          >
            Add
          </button>
        </div>
      </form>

      <section className="rounded-3xl bg-white dark:bg-gray-800 shadow overflow-hidden">
        <div className="flex flex-wrap gap-2 p-4 border-b dark:border-gray-700">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setVisibleCount(50);
              }}
              className={`px-4 py-2 rounded-xl font-bold ${
                tab === key
                  ? "bg-indigo-600 text-white"
                  : "bg-indigo-50 text-indigo-700"
              }`}
            >
              {label}{key === "dashboard" ? "" : ` (${counts[key]})`}
            </button>
          ))}
        </div>

        {tab === "dashboard" ? (
          <SpendDashboard transactions={analysisTransactions} loading={loading} currency={currency} trackingStartedAt={settings.trackingStartedAt} />
        ) : loading ? (
          <div className="p-8 text-center font-semibold text-gray-500">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center font-semibold text-gray-500">
            No pending transactions. New purchase SMS alerts will appear here automatically.
          </div>
        ) : (
          <div className="divide-y dark:divide-gray-700">
            {visibleFiltered.map((item) => (
              <div key={item.id} className="p-4 sm:p-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div>
                    <div className="font-extrabold text-gray-900 dark:text-white">
                      {item.merchant || "Unknown merchant"}
                    </div>
                    <div className="mt-1 text-sm font-semibold text-gray-500">
                      {new Date(item.occurredAt).toLocaleString("en-GB", {timeZone:"Asia/Dubai"})} · {item.source || "unknown source"}
                      {item.originalOccurredAt && <span className="block text-xs">Original payment: {new Date(item.originalOccurredAt).toLocaleString("en-GB", {timeZone:"Asia/Dubai"})}</span>}
                      <button type="button" disabled={dateBusy} onClick={()=>beginDateEdit(item)} aria-expanded={editingDate?.id === item.id} className="ml-2 text-xs font-bold text-indigo-600 dark:text-indigo-300 underline">Edit date</button>
                      {editingDate?.id === item.id && (
                        <form onSubmit={saveDateEdit} className="mt-3 p-3 rounded-xl border border-indigo-200 bg-indigo-50 dark:bg-gray-700">
                          <label htmlFor="editedSpendDate" className="block mb-2 text-xs font-bold">Budget date (Dubai time)</label>
                          <div className="flex flex-wrap items-center gap-2">
                            <input id="editedSpendDate" type="date" required autoFocus value={editingDate.date} onChange={e=>setEditingDate(prev=>({...prev,date:e.target.value}))} disabled={dateBusy} className="p-2 rounded-lg border bg-white text-gray-900" />
                            <button type="submit" disabled={dateBusy} className="px-3 py-2 rounded-lg bg-indigo-600 text-white font-bold">{dateBusy ? "Saving…" : "Save"}</button>
                            <button type="button" disabled={dateBusy} onClick={()=>setEditingDate(null)} className="px-3 py-2 rounded-lg bg-white text-gray-700 font-bold">Cancel</button>
                          </div>
                          {dateError && <p role="alert" className="mt-2 text-red-600">{dateError}</p>}
                        </form>
                      )}
                    </div>
                    <div className="mt-2 text-2xl font-extrabold text-indigo-700 dark:text-indigo-300">
                      {formatMoney(item.amount, item.currency || currency)}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    {tab === "pending" && (
                      <label className="text-sm font-bold text-gray-600 dark:text-gray-300">
                        <input
                          type="checkbox"
                          checked={Boolean(remember[item.id])}
                          onChange={(e) =>
                            setRemember((prev) => ({
                              ...prev,
                              [item.id]: e.target.checked,
                            }))
                          }
                          className="mr-2"
                        />
                        Remember this merchant
                      </label>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => classify(item, "daily_spend")}
                        className="px-3 py-2 rounded-xl bg-green-600 text-white font-bold"
                      >
                        Daily Spend
                      </button>
                      <button
                        type="button"
                        onClick={() => classify(item, "already_budgeted")}
                        className="px-3 py-2 rounded-xl bg-amber-500 text-white font-bold"
                      >
                        Already Budgeted
                      </button>
                      <button
                        type="button"
                        onClick={() => classify(item, "ignored")}
                        className="px-3 py-2 rounded-xl bg-gray-600 text-white font-bold"
                      >
                        Ignore
                      </button>
                      
                      <button
                        type="button"
                        onClick={() => deleteTransaction(item)}
                        className="px-3 py-2 rounded-xl bg-red-50 text-red-700 font-bold ring-1 ring-red-200"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            {filtered.length > visibleCount && (
              <div className="p-4 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((count) => count + 50)}
                  className="px-5 py-2.5 rounded-xl bg-indigo-100 text-indigo-800 font-bold hover:bg-indigo-200"
                >
                  Show 50 more ({filtered.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="mt-6 rounded-3xl bg-white dark:bg-gray-800 p-5 shadow">
        <h3 className="text-lg font-extrabold text-gray-800 dark:text-white">
          Completed Budget Cycles
        </h3>
        <p className="text-sm font-semibold text-gray-500 mt-1 mb-4">
          Each cycle runs from the 28th of the previous month through the 27th. Download first, then deletion becomes available.
        </p>

        {completedCycles.length === 0 ? (
          <div className="text-sm font-semibold text-gray-500">
            No completed cycles are ready to archive yet.
          </div>
        ) : (
          <div className="space-y-3">
            {completedCycles.map((cycle) => {
              const downloaded = Boolean(downloadedCycles[cycle.key]);
              return (
                <div
                  key={cycle.key}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-indigo-50 dark:bg-gray-700 p-4"
                >
                  <div>
                    <div className="font-extrabold text-indigo-900 dark:text-indigo-200">
                      {cycle.label}
                    </div>
                    <div className="text-sm font-semibold text-gray-600 dark:text-gray-300">
                      {cycle.start.toLocaleDateString()} → {cycle.end.toLocaleDateString()} · {cycle.transactions.length} transaction{cycle.transactions.length === 1 ? "" : "s"}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => markCycleDownloaded(cycle)}
                      className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold"
                    >
                      Download CSV
                    </button>
                    <button
                      type="button"
                      disabled={!downloaded}
                      onClick={() => deleteCycle(cycle)}
                      className={`px-4 py-2 rounded-xl font-bold ${
                        downloaded
                          ? "bg-red-600 text-white"
                          : "bg-gray-200 text-gray-400 cursor-not-allowed"
                      }`}
                      title={downloaded ? "Delete archived transactions" : "Download the CSV first"}
                    >
                      Delete Cycle
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-6 rounded-3xl bg-white dark:bg-gray-800 p-5 shadow">
        <h3 className="text-lg font-extrabold text-gray-800 dark:text-white">
          Remembered merchants
        </h3>
        <p className="text-sm font-semibold text-gray-500 mt-1 mb-4">
          Exact merchant descriptions only for now. We can add smarter name matching later.
        </p>
        {Object.keys(rules).length === 0 ? (
          <div className="text-sm font-semibold text-gray-500">No merchant rules yet.</div>
        ) : (
          <div className="space-y-2">
            {Object.entries(rules).map(([key, value]) => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 rounded-xl bg-indigo-50 p-3"
              >
                <div>
                  <div className="font-bold text-indigo-900">{key}</div>
                  <div className="text-xs font-semibold text-gray-500">
                    {value.replaceAll("_", " ")}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => forgetMerchant(key)}
                  className="px-3 py-2 rounded-lg bg-white text-red-600 font-bold"
                >
                  Forget
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default DailySpend;

