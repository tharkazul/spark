#!/usr/bin/env node
/**
 * export-user-data.js
 *
 * Builds one athlete's GDPR data export (services/dataExport.js) as a zip in server/exports/.
 * The app's "Export data" button does the same and emails it to rutger@rooka.io; use this to
 * make one by hand. Read-only. Send the zip to the account's own email address, then delete it.
 *
 * Usage (from server/):
 *   node scripts/export-user-data.js --user 43
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const { exportUserData } = require("../services/dataExport");

const args = process.argv.slice(2);
const userArg = args[args.indexOf("--user") + 1];

(async () => {
  if (!userArg || !/^\d+$/.test(userArg)) {
    console.log("Usage: node scripts/export-user-data.js --user <id>");
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 300)); // let db.js finish opening
  const result = await exportUserData(Number(userArg));
  if (!result) {
    console.log(`No athlete with id ${userArg}.`);
    process.exit(1);
  }
  const { zipPath, sizeBytes, user, counts, photos, connected } = result;
  console.log(`Athlete: #${user.id} ${user.username}  email: ${user.email || "(none on file)"}  language: ${user.language || "en"}`);
  console.log(`Exported: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}; ${photos} photos.`);
  console.log(`Connected services (keys left out): ${Object.keys(connected).join(", ") || "none"}`);
  console.log(`\n✅ ${zipPath} (${(sizeBytes / 1024 / 1024).toFixed(1)} MB)`);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
