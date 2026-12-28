const express = require("express");
const { authenticateToken } = require("../services/auth");
const { searchRaces } = require("../services/raceList");

const router = express.Router();

// GET /api/races?q=rott -> { races: [{ name, city, country, sport, distances, date, lastDay }] }
router.get("/", authenticateToken, (req, res) => {
  res.json({ races: searchRaces(String(req.query.q || "").slice(0, 80)) });
});

module.exports = router;
