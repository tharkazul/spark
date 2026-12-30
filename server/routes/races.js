const express = require("express");
const { authenticateToken } = require("../services/auth");
const { searchRaces } = require("../services/raceList");
const seasonPlan = require("../services/seasonPlan");

const router = express.Router();

// GET /api/races?q=rott -> { races: [{ name, city, country, sport, distances, date, lastDay }] }
router.get("/", authenticateToken, (req, res) => {
  res.json({ races: searchRaces(String(req.query.q || "").slice(0, 80)) });
});

// GET /api/races/type?name=Rotterdam%20Marathon -> { eventType, unit }: the distance rooka reads in a
// name, and whether its weeks are counted in "km" or "min".
router.get("/type", authenticateToken, (req, res) => {
  const eventType = seasonPlan.detectEventType(String(req.query.name || "").slice(0, 120));
  res.json({ eventType, unit: seasonPlan.EVENT_TYPES[eventType].unit });
});

module.exports = router;
