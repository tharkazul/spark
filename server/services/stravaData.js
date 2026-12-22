/**
 * Which activities hold Strava data, and who may see them.
 *
 * Strava's API Policy §2.3: "Strava Data provided by a specific Strava user may be displayed
 * or disclosed in your Developer Application only to that user." §5.4 extends that to what is
 * worked out from it (a leaderboard total, a trend). So everything that shows one athlete's
 * training to another leaves these rows out: feed, sparks, activity detail, leaderboard,
 * public profile and public bio.
 *
 * A row counts as soon as Strava is one of its sources. Merging (activityMerge.js) and linking
 * (routes/activities.js) mix values from both sources in one row, and nothing records which
 * value came from where.
 */

/**
 * SQL for the Strava id behind an activity row, NULL when there is none. A workout the athlete
 * linked by hand carries Strava's numbers while the id stays on the hidden row it links to.
 */
function stravaIdSql(alias) {
  return `COALESCE(${alias}.strava_activity_id, (SELECT linked.strava_activity_id FROM activities linked WHERE linked.id = ${alias}.linked_activity_id))`;
}

/** SQL condition: this activity row holds no Strava data, so other athletes may see it. */
function noStravaDataSql(alias) {
  return `${stravaIdSql(alias)} IS NULL`;
}

/** The activity on Strava, for the athlete's own "View on Strava" link. */
function stravaUrl(stravaActivityId) {
  const id = String(stravaActivityId || "");
  return /^\d+$/.test(id) ? `https://www.strava.com/activities/${id}` : null;
}

module.exports = { stravaIdSql, noStravaDataSql, stravaUrl };
