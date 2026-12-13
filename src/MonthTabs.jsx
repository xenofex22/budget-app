import React, { useState, useEffect, useMemo } from "react";
import { getBudgetPeriod } from "./budgetPeriod";
import { monthKey, monthParts, monthLabel, loadPlanningMonths, persistPlanningMonths, daysUntilBudgetCutoff, carryPlan, readYear } from "./monthlyPlanning.mjs";

function MonthTabs({ handleBack, selectedYear, onOpenDailySpend, onSelectYear }) {
  const budgetPeriod = getBudgetPeriod();
  const defaultMonthIndex = selectedYear === budgetPeriod.year ? budgetPeriod.monthIndex : 0;
  const months = useMemo(() => Array.from({length:13}, (_, i) => monthKey(selectedYear,i)), [selectedYear]);
  const [selectedMonth, setSelectedMonth] = useState(months[defaultMonthIndex]);
  const [monthlyData, setMonthlyData] = useState(() => loadPlanningMonths(localStorage, selectedYear));
  const label = month => monthLabel(month, selectedYear);

  const savedView = React.useRef(monthlyData);
  useEffect(() => {
    const changed = Object.fromEntries(Object.entries(monthlyData).filter(([key, value]) => value !== savedView.current[key]));
    if (Object.keys(changed).length) persistPlanningMonths(localStorage, changed, selectedYear);
    savedView.current = monthlyData;
  }, [monthlyData, selectedYear]);

  const calculateDaysLeft = month => daysUntilBudgetCutoff(month);

  const handleCurrentChange = (month, value) => {
    setMonthlyData((prev) => ({
      ...prev,
      [month]: {
        ...prev[month],
        current: parseFloat(value) || 0,
      },
    }));
  };

  const handleExpenseChange = (month,index,field,value) => {
    setMonthlyData(prev => {
      const md=prev[month];
      const expenses=md.expenses.map((row,i)=>i===index?{...row,[field]:value}:row);
      return {...prev,[month]:{...md,expenses}};
    });
  };
  const handleAddExpense = month => setMonthlyData(prev=>({
    ...prev,[month]:{...prev[month],expenses:[...prev[month].expenses,{name:"",expected:0,actual:0}]}
  }));
  const handleDeleteExpense = (month,index) => setMonthlyData(prev=>({
    ...prev,[month]:{...prev[month],expenses:prev[month].expenses.filter((_,i)=>i!==index)}
  }));
  const handleForecastChange = (month,field,value) => setMonthlyData(prev=>{
    const next={...prev,[month]:{...prev[month],[field]:parseFloat(value)||0}};
    return next;
  });
  const copyPreviousPlan = () => {
    const p=monthParts(selectedMonth);
    const priorKey=monthKey(p.year,p.index-1);
    let prior=monthlyData[priorKey];
    if(!prior) {
      prior=readYear(localStorage,p.year-1).December;
    }
    if(!prior || !window.confirm("Copy missing expense rows and forecast fields from "+monthLabel(priorKey,selectedYear)+"? Existing amounts and actuals will be kept.")) return;
    setMonthlyData(prev=>({...prev,[selectedMonth]:carryPlan(prior,prev[selectedMonth])}));
  };

  const calculateRemainingBalance = (month) => {
    const monthData = monthlyData[month] || {};
    const totalExpected = (monthData.expenses || []).reduce(
      (sum, e) => sum + parseFloat(e.expected || 0),
      0
    );
    const currentBalance = Number(monthData.current || 0);
    return currentBalance - totalExpected;
  };

  const forecastNextMonthDailySpend = (month) => {
    const currentBalance = calculateRemainingBalance(selectedMonth);
    const selectedIndex = months.indexOf(selectedMonth);
    const targetIndex = months.indexOf(month);

    let forecastBalance = currentBalance;
    for (let i = selectedIndex + 1; i <= targetIndex; i++) {
      const m = months[i];
      const inc = Number(monthlyData[m]?.income || 0);
      const exp = Number(monthlyData[m]?.expense || 0);
      forecastBalance += inc - exp;
    }

    const daysLeft = calculateDaysLeft(month);
    return daysLeft > 0 ? forecastBalance / daysLeft : 0;
  };

  const moveExpectedToActual = (month, index) => {
    const monthData = monthlyData[month] || {};
    const updatedExpenses = [...(monthData.expenses || [])];

    const row = updatedExpenses[index] || {};
    const expectedVal = parseFloat(row.expected || 0) || 0;
    const actualVal = parseFloat(row.actual || 0) || 0;

    updatedExpenses[index] = {
      ...row,
      actual: actualVal + expectedVal,
      expected: 0,
    };

    setMonthlyData((prev) => ({
      ...prev,
      [month]: {
        ...monthData,
        expenses: updatedExpenses,
      },
    }));
  };

  const currentData = monthlyData[selectedMonth] || {};
  const selectedMonthIndex = months.indexOf(selectedMonth);
  const upcomingMonths = months.slice(selectedMonthIndex + 1);

  return (
    <div className="max-w-4xl mx-auto p-8 bg-white rounded-3xl shadow-xl ring-2 ring-gray-200 dark:ring-gray-700 dark:bg-gray-900">
      {/* Header / Year */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h2 className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300">
          Year: {selectedYear}
        </h2>
        <div className="flex gap-2">
          <button type="button" onClick={()=>onSelectYear(selectedYear-1)} className="px-3 py-2 rounded-xl bg-indigo-100 font-bold">‹ {selectedYear-1}</button>
          <button type="button" onClick={()=>onSelectYear(selectedYear+1)} className="px-3 py-2 rounded-xl bg-indigo-100 font-bold">{selectedYear+1} ›</button>
        </div>
        <button
          type="button"
          onClick={onOpenDailySpend}
          className="px-5 py-3 rounded-xl bg-indigo-600 text-white font-extrabold shadow hover:bg-indigo-700"
        >
          Daily Spend & Year End
        </button>
      </div>

      {/* Month Navigation Tabs */}
      <div className="flex justify-between mb-6 flex-wrap">
        {months.map((month) => (
          <button
            key={month}
            onClick={() => setSelectedMonth(month)}
            className={`py-2 px-4 rounded-lg text-lg font-semibold transition-all duration-300 ${
              selectedMonth === month
                ? "bg-indigo-600 text-white"
                : "bg-indigo-100 text-gray-800 hover:bg-indigo-200"
            }`}
          >
            {label(month)}
          </button>
        ))}
      </div>

      <h3 className="text-3xl font-bold mb-6 text-indigo-600 dark:text-indigo-400">
        {label(selectedMonth)} Budget
      </h3>

      {/* Current Account */}
      <div className="mb-6">
        <label className="block mb-2">Current Account:</label>
        <input
          type="number"
          value={currentData.current ?? ""}
          onChange={(e) => handleCurrentChange(selectedMonth, e.target.value)}
          className="w-full p-3 rounded-md border"
          placeholder="Enter current balance"
        />
      </div>

      {/* Forecast Inputs for Future Months */}
      <div className="mb-6">
        <h4 className="text-xl font-semibold text-indigo-700">
          Forecast Income and Expenses
        </h4>
        {upcomingMonths.map((month) => (
          <div
            key={month}
            className="flex justify-between mt-2 bg-indigo-50 p-3 rounded-md"
          >
            <label>{label(month)} Income:</label>
            <input
              type="number"
              value={monthlyData[month]?.income || ""}
              onChange={(e) => handleForecastChange(month, "income", e.target.value)}
              className="w-1/3 p-2 border rounded"
              placeholder={`Enter ${label(month)} income`}
            />
            <label className="ml-4">{label(month)} Expense:</label>
            <input
              type="number"
              value={monthlyData[month]?.expense || ""}
              onChange={(e) => handleForecastChange(month, "expense", e.target.value)}
              className="w-1/3 p-2 border rounded"
              placeholder={`Enter ${label(month)} expense`}
            />
          </div>
        ))}
      </div>

      {/* Forecasted Daily Spend */}
      <div className="mb-6">
        <h4 className="text-xl font-semibold text-indigo-700">
          Forecasted Daily Spend:
        </h4>
        <ul>
          {upcomingMonths.map((month) => (
            <li key={month} className="text-blue-600">
              {label(month)}: {forecastNextMonthDailySpend(month).toFixed(2)} AED
            </li>
          ))}
        </ul>
      </div>

      <div className="mb-4">
        <button type="button" onClick={copyPreviousPlan} className="px-4 py-2 rounded-xl bg-indigo-100 text-indigo-800 font-bold">Copy missing plan from previous month</button>
      </div>
      {/* Expense Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left table-auto border-collapse">
          <thead className="bg-indigo-600 text-white">
            <tr>
              <th className="px-6 py-3 text-lg">Expense Name</th>
              <th className="px-6 py-3 text-lg">Expected</th>
              <th className="px-6 py-3 text-lg">Move</th>
              <th className="px-6 py-3 text-lg">Actual</th>
              <th className="px-6 py-3 text-lg">Delete</th>
            </tr>
          </thead>
          <tbody>
            {(currentData.expenses || []).map((expense, index) => (
              <tr key={index} className={index % 2 === 0 ? "bg-indigo-50" : ""}>
                <td className="px-6 py-4">
                  <input
                    type="text"
                    value={expense.name || ""}
                    onChange={(e) =>
                      handleExpenseChange(selectedMonth, index, "name", e.target.value)
                    }
                    className="w-full px-4 py-2 border border-indigo-300 rounded-lg"
                    placeholder="Expense Name"
                  />
                </td>

                <td className="px-6 py-4">
                  <input
                    type="number"
                    value={expense.expected ?? ""}
                    onChange={(e) =>
                      handleExpenseChange(selectedMonth, index, "expected", e.target.value)
                    }
                    className="w-full px-4 py-2 border border-indigo-300 rounded-lg"
                    placeholder="Expected"
                  />
                </td>

                <td className="px-6 py-4">
                  <button
                    type="button"
                    onClick={() => moveExpectedToActual(selectedMonth, index)}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
                    title="Move Expected to Actual"
                    aria-label="Move Expected to Actual"
                  >
                    →
                  </button>
                </td>

                <td className="px-6 py-4">
                  <input
                    type="number"
                    value={expense.actual ?? ""}
                    onChange={(e) =>
                      handleExpenseChange(selectedMonth, index, "actual", e.target.value)
                    }
                    className="w-full px-4 py-2 border border-indigo-300 rounded-lg"
                    placeholder="Actual"
                  />
                </td>

                <td className="px-6 py-4">
                  <button
                    onClick={() => handleDeleteExpense(selectedMonth, index)}
                    className="px-3 py-1 bg-red-500 text-white rounded-lg hover:bg-red-600"
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add Expense Button */}
      <div className="mt-4 text-center">
        <button
          onClick={() => handleAddExpense(selectedMonth)}
          className="px-6 py-3 bg-gradient-to-r from-yellow-400 to-red-500 text-white rounded-3xl shadow-md"
        >
          + Add Expense
        </button>
      </div>

      {/* Balance Summary */}
      <div className="mt-6 text-lg font-semibold">
        <div className="mb-4">
          <label className="block mb-2">What Would Be Left:</label>
          <p className="font-bold text-indigo-700 dark:text-indigo-300">
            {isNaN(calculateRemainingBalance(selectedMonth))
              ? "Invalid value"
              : calculateRemainingBalance(selectedMonth).toFixed(2)}
          </p>
        </div>
        <div className="mb-4">
          <label className="block mb-2">Days Left:</label>
          <p className="font-bold text-indigo-700 dark:text-indigo-300">
            {calculateDaysLeft(selectedMonth)}
          </p>
        </div>
        <div className="mb-4">
          <label className="block mb-2">Daily Spend:</label>
          <p className="font-bold text-indigo-700 dark:text-indigo-300">
            {calculateDaysLeft(selectedMonth) > 0
              ? (calculateRemainingBalance(selectedMonth) / calculateDaysLeft(selectedMonth)).toFixed(2)
              : "0.00"}
          </p>
        </div>
      </div>

      {/* Back Button */}
      <div className="mt-10 text-center">
        <button
          onClick={handleBack}
          className="px-6 py-3 bg-gradient-to-r from-blue-500 to-green-500 text-white rounded-3xl shadow-md"
        >
          Back to General Features
        </button>
      </div>
    </div>
  );
}

export default MonthTabs;
