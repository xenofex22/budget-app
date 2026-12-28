const { requireSession } = require("../lib/server/auth");
const { budgetKey, getJson, command } = require("../lib/server/store");
const { captureClosedYears } = require("../lib/server/yearEndSavings");

module.exports = async function handler(req, res) {
  const username = requireSession(req, res);
  if (!username) return;
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({error: "Method not allowed"});
  }
  try {
    const key = budgetKey(username);
    const budget = await getJson(key, null);
    const records = await captureClosedYears(command, key + ":year-end-savings", budget);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({records});
  } catch (error) {
    console.error("year-end savings", error);
    return res.status(500).json({error: "Could not load recorded year-end savings"});
  }
};
