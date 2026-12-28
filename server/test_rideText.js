// "ride" is cycling only when a word starts with it: "strides" is running.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { mentionsRide } = require("./services/rideText");

["ride", "Long ride", "Rides", "easy-ride", "road_ride", "Rideout", "VirtualRide", "EBikeRide", "MountainBikeRide", "GravelRide"]
  .forEach((t) => assert.strictEqual(mentionsRide(t), true, t));
["Aerobic base & strides", "Stride drills", "Bridesmaid 5k", "Pride run", "Override", "", null, undefined]
  .forEach((t) => assert.strictEqual(mentionsRide(t), false, String(t)));

const { canonicalSport } = require("./services/athleteConstraints");
assert.strictEqual(canonicalSport("Ride"), "Bike");
assert.notStrictEqual(canonicalSport("strides"), "Bike");

// The app has its own copy; the pattern has to stay the same.
const pattern = (file) => fs.readFileSync(path.join(__dirname, file), "utf8").match(/const RIDE = (.*);/)[1];
assert.strictEqual(pattern("services/rideText.js"), pattern("../src/utils/rideText.ts"));
console.log("✅ ride: only words that start with it, the same in app and server");
process.exit(0);
