import './index.css';
import { useEffect, useRef, useState } from "react";
import GeneralFeatures from "./GeneralFeatures";
import MonthTabs from "./MonthTabs";
import LoginScreen from "./LoginScreen";
import CardManager from "./CardManager";
import DailySpend from "./DailySpend";
import { getBudgetPeriod } from "./budgetPeriod";
import { activeBudgetYear } from "./monthlyPlanning.mjs";
import {
  applyBudgetSnapshot,
  clearBudgetCache,
  collectBudgetSnapshot,
  fetchCloudBudget,
  hasLocalBudget,
  saveCloudBudget,
} from "./cloudStorage";

const BUDGET_KEY = "userBudgetData";

function hasMonthlyDataForYear(year) {
  try {
    const raw = localStorage.getItem(`monthlyData_${year}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return false;

    return Object.values(parsed).some((md) => {
      if (!md) return false;
      return (
        Number(md.current || 0) !== 0 ||
        Number(md.income || 0) !== 0 ||
        Number(md.expense || 0) !== 0 ||
        (Array.isArray(md.expenses) && md.expenses.length > 0)
      );
    });
  } catch {
    return false;
  }
}

function resolveActiveYear(configuredYear) {
  const now = new Date();
  const period = getBudgetPeriod(now);
  const year = Number(configuredYear || now.getFullYear());

  // Keep historical/future manually configured years intact. For the active
  // calendar year, allow the salary-cycle cutoff to roll into next January.
  return activeBudgetYear(year, period.year);
}

function BudgetApp({ accountProfile }) {
  const initialPeriod = getBudgetPeriod();
  const [generalData, setGeneralData] = useState(null);
  const [isEditing, setIsEditing] = useState(true);
  const [currentView, setCurrentView] = useState("general");
  const [selectedYear, setSelectedYear] = useState(initialPeriod.year);
  const [monthTabsKey, setMonthTabsKey] = useState(0);
  const pendingSeen = useRef(new Set());

  useEffect(() => {
    const savedData = localStorage.getItem(BUDGET_KEY);
    if (!savedData) return;

    try {
      const parsed = JSON.parse(savedData);
      setGeneralData(parsed);
      const configuredYear = parsed?.year || new Date().getFullYear();
      const activeYear = resolveActiveYear(configuredYear);
      setSelectedYear(activeYear);
      setIsEditing(false);
      setCurrentView(
        hasMonthlyDataForYear(activeYear) || hasMonthlyDataForYear(configuredYear)
          ? "months"
          : "summary"
      );
    } catch {
      // Ignore malformed browser cache.
    }
  }, []);

  useEffect(() => {
    let disposed = false;

    async function checkPendingSpend() {
      try {
        const response = await fetch("/api/daily-spend", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) return;

        const data = await response.json();
        const pending = (data.transactions || []).filter(
          (item) => !item.classification || item.classification === "pending"
        );

        const newPending = pending.filter((item) => !pendingSeen.current.has(item.id));
        pending.forEach((item) => pendingSeen.current.add(item.id));

        if (!disposed && newPending.length > 0) {
          setCurrentView("daily");
        }
      } catch {
        // A temporary network issue should not interrupt normal budgeting.
      }
    }

    void checkPendingSpend();
    const timer = setInterval(checkPendingSpend, 3000);

    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let lastPeriod = getBudgetPeriod();
    const check = () => {
      const next = getBudgetPeriod();
      if (next.year !== lastPeriod.year || next.monthIndex !== lastPeriod.monthIndex) {
        setSelectedYear(year => year === lastPeriod.year ? next.year : year);
        setMonthTabsKey(value => value + 1);
        lastPeriod = next;
      }
    };
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => { clearInterval(timer); window.removeEventListener("focus", check); };
  }, []);

  function handleGeneralSubmit(data) {
    localStorage.setItem(BUDGET_KEY, JSON.stringify(data));
    setGeneralData(data);
    const configuredYear = data?.year || new Date().getFullYear();
    const activeYear = resolveActiveYear(configuredYear);
    setSelectedYear(activeYear);
    setIsEditing(false);
    setCurrentView(
      hasMonthlyDataForYear(activeYear) || hasMonthlyDataForYear(configuredYear)
        ? "months"
        : "summary"
    );
  }

  function handleBackToGeneral() {
    setCurrentView("general");
    setIsEditing(true);
  }

  return (
    <div className="min-h-screen bg-gradient-to-tr from-indigo-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800 flex items-center justify-center p-8 transition-colors duration-500">
      {currentView === "general" && (
        <GeneralFeatures
          onSubmit={handleGeneralSubmit}
          savedData={generalData}
          defaultCurrency={accountProfile?.defaultCurrency || "AED"}
        />
      )}

      {currentView === "months" && (
        <div className="w-full">
          <CardManager
            selectedYear={selectedYear}
            onBudgetChanged={() => setMonthTabsKey((value) => value + 1)}
          />
          <MonthTabs
            key={`${selectedYear}-${monthTabsKey}`}
            selectedYear={selectedYear}
            onSelectYear={setSelectedYear}
            handleBack={handleBackToGeneral}
            onOpenDailySpend={() => setCurrentView("daily")}
          />
        </div>
      )}

      {currentView === "daily" && (
        <div className="w-full">
          <DailySpend onBack={() => setCurrentView("months")} />
        </div>
      )}

      {currentView === "summary" && (
        <div className="max-w-4xl mx-auto p-8 bg-white rounded-3xl shadow-xl ring-2 ring-gray-200 dark:ring-gray-700 dark:bg-gray-900">
          <h2 className="text-4xl font-extrabold mb-8 text-center text-indigo-600 dark:text-indigo-400">Budget Summary</h2>
          <div className="text-center mb-6">
            <p className="text-lg font-semibold text-gray-600 dark:text-gray-300">Year: {generalData?.year || "N/A"}</p>
            <p className="text-xl font-semibold text-gray-700 dark:text-gray-300 mt-4">Primary Salary: {generalData?.currency || "AED"} {Number(generalData?.primarySalary || 0).toLocaleString()}</p>
            <p className="text-xl font-semibold text-gray-700 dark:text-gray-300">Family Salary: {generalData?.currency || "AED"} {Number(generalData?.familySalary || 0).toLocaleString()}</p>
            <p className="text-2xl font-bold text-indigo-700 dark:text-indigo-300 mt-4">Total Salary: {generalData?.currency || "AED"} {(Number(generalData?.primarySalary || 0) + Number(generalData?.familySalary || 0)).toLocaleString()}</p>
            <p className="text-xl font-semibold text-gray-600 dark:text-gray-300 mt-4">Total Expenses: {generalData?.currency || "AED"} {generalData?.expenses?.reduce((sum, e) => sum + Number(e.actual || 0), 0).toLocaleString()}</p>
            <p className="text-xl font-semibold text-gray-600 dark:text-gray-300 mt-4">Remaining Budget: {generalData?.currency || "AED"} {(Number(generalData?.primarySalary || 0) + Number(generalData?.familySalary || 0) - (generalData?.expenses || []).reduce((sum, e) => sum + Number(e.actual || 0), 0)).toLocaleString()}</p>
          </div>
          <div className="mt-10 flex flex-col gap-4 items-center">
            <button onClick={() => setCurrentView("months")} className="px-8 py-4 text-white text-xl font-extrabold bg-indigo-700 hover:bg-indigo-800 rounded-3xl shadow-xl">Go to Monthly Tabs</button>
            <button onClick={handleBackToGeneral} className="px-6 py-3 bg-white text-indigo-700 rounded-3xl shadow-md ring-2 ring-indigo-200 hover:ring-indigo-300">Edit General Features</button>
          </div>
        </div>
      )}
    </div>
  );
}

function App() {
  const [authState, setAuthState] = useState("checking");
  const [username, setUsername] = useState("");
  const [accountProfile, setAccountProfile] = useState(null);
  const [appKey, setAppKey] = useState(0);
  const [syncState, setSyncState] = useState("Cloud ready");
  const lastSnapshot = useRef("");
  const lastCloudUpdatedAt = useRef("");
  const syncInFlight = useRef(false);

  async function hydrateAccount(name, profile = {}) {
    setSyncState("Loading cloud data...");

    const cachedAccount = localStorage.getItem("budgetActiveAccount");
    const isPrimary = Boolean(profile?.isPrimary);

    // Legacy browser data may predate account tagging. Only the primary
    // account is allowed to adopt that old cache. Secondary accounts always
    // start from their own cloud namespace.
    if ((cachedAccount && cachedAccount !== name) || (!cachedAccount && !isPrimary)) {
      clearBudgetCache();
    }
    localStorage.setItem("budgetActiveAccount", name);

    const localBefore = collectBudgetSnapshot();
    const cloud = await fetchCloudBudget();

    // Migration is complete. From now on, an existing account snapshot is the
    // single source of truth on every device. Browser storage is only a cache.
    if (cloud.data) {
      applyBudgetSnapshot(cloud.data);
      lastCloudUpdatedAt.current = cloud.data.updatedAt || "";
    } else if (hasLocalBudget(localBefore)) {
      // Only bootstrap from local storage if the account has no cloud data yet.
      const saved = await saveCloudBudget(localBefore);
      lastCloudUpdatedAt.current = saved.updatedAt || "";
    }

    lastSnapshot.current = JSON.stringify(collectBudgetSnapshot());
    setUsername(name);
    setAccountProfile(profile);
    setAppKey((value) => value + 1);
    setAuthState("authenticated");
    setSyncState("Cloud synced");
  }

  useEffect(() => {
    let active = true;
    fetch("/api/session", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("not signed in");
        return response.json();
      })
      .then((data) => active && hydrateAccount(data.username, data))
      .catch(() => active && setAuthState("anonymous"));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (authState !== "authenticated") return undefined;
    let disposed = false;

    async function saveLocalIfDirty() {
      if (syncInFlight.current) return;

      const snapshot = collectBudgetSnapshot();
      const serialized = JSON.stringify(snapshot);
      if (serialized === lastSnapshot.current) return;

      syncInFlight.current = true;
      try {
        if (!disposed) setSyncState("Saving...");
        const saved = await saveCloudBudget(snapshot);
        lastSnapshot.current = serialized;
        lastCloudUpdatedAt.current = saved.updatedAt || lastCloudUpdatedAt.current;
        if (!disposed) setSyncState("Cloud synced");
      } catch {
        if (!disposed) setSyncState("Sync problem");
      } finally {
        syncInFlight.current = false;
      }
    }

    async function refreshFromCloud() {
      if (syncInFlight.current) return;
      if (document.visibilityState !== "visible") return;

      const current = JSON.stringify(collectBudgetSnapshot());
      // Never replace unsaved manual edits. The fast save loop will upload them
      // first; the next refresh can then safely check for newer cloud data.
      if (current !== lastSnapshot.current) return;

      syncInFlight.current = true;
      try {
        const cloud = await fetchCloudBudget();
        const updatedAt = cloud.data?.updatedAt || "";
        if (!cloud.data || !updatedAt || updatedAt === lastCloudUpdatedAt.current) return;

        applyBudgetSnapshot(cloud.data);
        lastCloudUpdatedAt.current = updatedAt;
        lastSnapshot.current = JSON.stringify(collectBudgetSnapshot());
        if (!disposed) {
          setAppKey((value) => value + 1);
          setSyncState("Cloud refreshed");
        }
      } catch {
        // Keep the current browser cache if a refresh check temporarily fails.
      } finally {
        syncInFlight.current = false;
      }
    }

    // Manual edits are still written to localStorage by the existing UI, but
    // they are promoted to the account cloud quickly rather than living there.
    const saveTimer = setInterval(saveLocalIfDirty, 600);

    // Poll less often while the tab is actively visible. Returning to the tab
    // still triggers an immediate refresh, while hidden tabs do not consume
    // needless Redis reads.
    const refreshTimer = setInterval(refreshFromCloud, 10000);

    // Mobile browsers throttle timers in the background. Pull immediately when
    // the user comes back to the app/tab so phone and PC converge right away.
    const handleFocus = () => { void refreshFromCloud(); };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void refreshFromCloud();
      else void saveLocalIfDirty();
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      disposed = true;
      clearInterval(saveTimer);
      clearInterval(refreshTimer);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [authState]);

  async function handleLogout() {
    // Do not let an untouched stale browser overwrite newer cloud data on
    // logout. Only upload if this device actually has an unsaved local change.
    const snapshot = collectBudgetSnapshot();
    const serialized = JSON.stringify(snapshot);
    if (serialized !== lastSnapshot.current) {
      try {
        setSyncState("Saving...");
        const saved = await saveCloudBudget(snapshot);
        lastSnapshot.current = serialized;
        lastCloudUpdatedAt.current = saved.updatedAt || lastCloudUpdatedAt.current;
      } catch {
        // Logout should still work if cloud save is temporarily unavailable.
      }
    }

    await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
    clearBudgetCache();
    lastSnapshot.current = "";
    lastCloudUpdatedAt.current = "";
    setUsername("");
    setAccountProfile(null);
    localStorage.removeItem("budgetActiveAccount");
    setAuthState("anonymous");
  }

  if (authState === "checking") {
    return <div className="min-h-screen flex items-center justify-center bg-gray-950 text-white text-xl">Opening Smart Budget...</div>;
  }

  if (authState === "anonymous") {
    return <LoginScreen onLogin={hydrateAccount} />;
  }

  return (
    <div className="min-h-screen bg-indigo-50 dark:bg-gray-900">
      <header className="sticky top-0 z-50 w-full border-b border-indigo-100 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-gray-500 dark:text-gray-400">Signed in as</div>
            <div className="font-extrabold text-indigo-700 dark:text-indigo-300 truncate">{username}</div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-xs sm:text-sm font-semibold text-gray-500 dark:text-gray-400">{syncState}</div>
            <button
              type="button"
              onClick={handleLogout}
              className="px-5 py-2.5 rounded-xl bg-red-600 text-white font-bold shadow hover:bg-red-700 active:scale-95 transition"
            >
              Log out
            </button>
          </div>
        </div>
      </header>
      <BudgetApp key={appKey} accountProfile={accountProfile} />
    </div>
  );
}

export default App;
