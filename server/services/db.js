const path = require("path");
const sqlite3 = require("sqlite3").verbose();
const dbPath = process.env.DB_PATH 
  ? path.resolve(__dirname, "..", process.env.DB_PATH) 
  : path.join(__dirname, "..", "rooka_native.db");
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
  // WAL lets the API keep reading while a cron writes; busy_timeout makes a
  // writer wait for the lock instead of failing with SQLITE_BUSY.
  // foreign_keys stays OFF on purpose: several routes delete a parent before its
  // children (an activity before its kudos/comments, micro_plan rows that
  // event_invitations still point at, the micro_plan rebuild below drops the
  // table) and existing databases already hold orphan rows. Turning it on would
  // make those deletes fail.
  db.run(`PRAGMA journal_mode=WAL`, (err) => {
    if (err) console.error("Could not enable WAL mode:", err.message);
  });
  db.run(`PRAGMA synchronous=NORMAL`);
  db.run(`PRAGMA busy_timeout=5000`);

  db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT, 
        username TEXT UNIQUE, 
        password_hash TEXT, 
        strava_refresh_token TEXT, 
        garmin_username TEXT, 
        garmin_password TEXT, 
        coach_tone TEXT DEFAULT 'Empathetic but demanding elite endurance coach.', 
        athlete_context TEXT DEFAULT 'No context provided yet.',
        long_term_memory TEXT DEFAULT '',
        daily_token_usage INTEGER DEFAULT 0,
        last_token_reset_date TEXT,
        search_privacy INTEGER DEFAULT 0,
        profile_picture_url TEXT,
        common_token_usage INTEGER DEFAULT 0,
        daily_token_limit INTEGER DEFAULT 5000,
        subscription_tier TEXT DEFAULT 'free',
        rooka_plus_clicks INTEGER DEFAULT 0,
        data_request_clicks INTEGER DEFAULT 0
    )`);
  // Add columns if they don't exist (fails silently if they do)
  db.run(
    `ALTER TABLE users ADD COLUMN long_term_memory TEXT DEFAULT ''`,
    (err) => {},
  );
  // Read by the chat, generate-plan and weekly planner queries; its migration had gone
  // missing, so a fresh database made the Sunday auto-plan throw for every athlete.
  db.run(
    `ALTER TABLE users ADD COLUMN cycle_tracking_enabled INTEGER DEFAULT 1`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN daily_token_usage INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN common_token_usage INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN daily_token_limit INTEGER DEFAULT 50000`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user'`,
    (err) => {},
  );
  // Admin access is role-only now. The 'admin' tier can only be set from the
  // admin panel and already granted admin access, so carry those accounts over.
  db.run(
    `UPDATE users SET role = 'admin' WHERE subscription_tier = 'admin' AND COALESCE(role, 'user') != 'admin'`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN daily_image_count INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN last_image_reset_date TEXT`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE chat_history ADD COLUMN payload_json TEXT`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE chat_history ADD COLUMN image_path TEXT`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE chat_history ADD COLUMN mood TEXT`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN subscription_tier TEXT DEFAULT 'free'`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN rooka_plus_clicks INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN data_request_clicks INTEGER DEFAULT 0`,
    (err) => {},
  );
  // When the athlete last asked for their data (GDPR: answer within a month).
  db.run(`ALTER TABLE users ADD COLUMN data_requested_at TEXT`, (err) => {});
  db.run(
    `ALTER TABLE users ADD COLUMN last_token_reset_date TEXT`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN login_count INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN chat_count INTEGER DEFAULT 0`,
    (err) => {},
  );
  // Consent to send data to the AI provider (Gemini). NULL = not asked yet,
  // 1 = accepted, 0 = declined. Every AI feature is off unless this is 1.
  db.run(`ALTER TABLE users ADD COLUMN ai_consent INTEGER`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN ai_consent_at TEXT`, (err) => {});
  // Usage statistics (services/usageAnalytics.js): on unless the athlete turns them off.
  db.run(`ALTER TABLE users ADD COLUMN usage_stats_enabled INTEGER DEFAULT 1`, (err) => {});
  // Latest time (HH:MM, Amsterdam) for the morning message; it goes earlier once the watch says the athlete is up.
  db.run(`ALTER TABLE users ADD COLUMN morning_message_time TEXT DEFAULT '08:30'`, (err) => {});
  // Set when onboarding skipped its AI plan tailoring because consent was
  // still missing; the tailoring runs once the athlete accepts.
  db.run(`ALTER TABLE users ADD COLUMN onboarding_ai_pending INTEGER DEFAULT 0`, (err) => {});
  db.run(
    `ALTER TABLE users ADD COLUMN search_privacy INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(`ALTER TABLE users ADD COLUMN profile_picture_url TEXT`, (err) => {});
  db.run(
    `ALTER TABLE users ADD COLUMN training_availability TEXT`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE users ADD COLUMN gender TEXT DEFAULT 'Prefer not to say'`,
    (err) => {},
  );
  db.run(`ALTER TABLE users ADD COLUMN last_cycle_start TEXT`, (err) => {});
  db.run(
    `ALTER TABLE users ADD COLUMN average_cycle_length INTEGER DEFAULT 28`,
    (err) => {},
  );
  db.run(`ALTER TABLE users RENAME COLUMN total_spark TO total_rooka`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN total_rooka REAL DEFAULT 0`, (err) => {});
  db.run(`ALTER TABLE users RENAME COLUMN spark_start_date TO rooka_start_date`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN rooka_start_date TEXT`, (err) => {});
  db.run(`ALTER TABLE users RENAME COLUMN spark_plus_clicks TO rooka_plus_clicks`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN rooka_plus_clicks INTEGER DEFAULT 0`, (err) => {});
  db.run(`ALTER TABLE activities RENAME COLUMN spark_score TO rooka_score`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN coach_name TEXT DEFAULT 'Rooka'`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN apple_id TEXT`, (err) => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_apple_id ON users(apple_id)`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN google_id TEXT`, (err) => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id)`, (err) => {});
  // Databases created before the Spark -> Rooka rename still carry
  // `coach_name TEXT DEFAULT 'Spark'` on the column itself. ALTER TABLE ADD
  // COLUMN above is a no-op there, so the stale default survives and every new
  // account is greeted by "Spark". Rewrite the leftovers to the current brand.
  db.run(
    `UPDATE users SET coach_name = 'Rooka' WHERE coach_name IS NULL OR coach_name = '' OR coach_name = 'Spark'`,
    (err) => {},
  );
  // Weigh-ins from the quick action were stored with a full UTC timestamp as
  // their date (or none at all); bring them back to a calendar day so charts and
  // the weight goal see them. A day that already has a value keeps it.
  db.run(`UPDATE OR IGNORE biometrics SET date = substr(date, 1, 10) WHERE length(date) > 10`, () => {
    // Rows left over clash with a day that already exists (e.g. from Apple Health):
    // keep their weight on that day, then drop them.
    db.run(
      `UPDATE biometrics SET weight_kg = (
         SELECT l.weight_kg FROM biometrics l
         WHERE l.user_id = biometrics.user_id AND length(l.date) > 10 AND substr(l.date, 1, 10) = biometrics.date AND l.weight_kg IS NOT NULL
         ORDER BY l.date DESC LIMIT 1)
       WHERE length(date) = 10 AND weight_kg IS NULL AND EXISTS (
         SELECT 1 FROM biometrics l
         WHERE l.user_id = biometrics.user_id AND length(l.date) > 10 AND substr(l.date, 1, 10) = biometrics.date AND l.weight_kg IS NOT NULL)`,
      () => db.run(`DELETE FROM biometrics WHERE length(date) > 10`, () => {})
    );
  });
  db.run(`UPDATE physique_logs SET date = substr(date, 1, 10) WHERE length(date) > 10`, () => {});
  // The brand is written in lowercase; existing default titles get the new spelling.
  db.run(
    `UPDATE user_titles SET title = 'rooka+ Athlete', description = 'Official member of the rooka+ endurance squad.' WHERE milestone_key = 'default_rooka_plus' AND title != 'rooka+ Athlete'`,
    () => {}
  );
  // Ensure every athlete has a rooka_start_date so historical activities are not counted as Rooka XP
  db.run(
    `UPDATE users 
     SET rooka_start_date = COALESCE(
       (SELECT MIN(start_date) FROM activities WHERE user_id = users.id AND rooka_score > 0),
       CURRENT_TIMESTAMP
     ) 
     WHERE rooka_start_date IS NULL OR rooka_start_date = ''`,
    (err) => {},
  );
  // Activities prior to joining Rooka must score 0
  db.run(
    `UPDATE activities
     SET rooka_score = 0
     WHERE EXISTS (
       SELECT 1 FROM users u
       WHERE u.id = activities.user_id
         AND u.rooka_start_date IS NOT NULL
         AND substr(activities.start_date, 1, 10) < substr(u.rooka_start_date, 1, 10)
     ) AND rooka_score > 0`,
    (err) => {},
  );
  db.run(`ALTER TABLE users ADD COLUMN coach_context TEXT DEFAULT ''`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN coach_avatar_neutral TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN coach_avatar_hype TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN coach_avatar_disappointed TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN onboarding_completed INTEGER DEFAULT 0`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN deleted_at TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN language TEXT DEFAULT 'en'`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN email TEXT`, (err) => {});
  // 1 = typed in at sign-up or in the settings, but never confirmed with a code (ROO-45).
  // Accounts from before this column count as confirmed.
  db.run(`ALTER TABLE users ADD COLUMN email_unverified INTEGER DEFAULT 0`, () => {});
  db.run(`ALTER TABLE users ADD COLUMN public_description TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN created_at DATETIME`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN last_active_at DATETIME`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN app_platform TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN app_caps TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN app_version TEXT`, (err) => {});
  // Marked in the admin page; such accounts are left out of the admin charts and usage statistics.
  db.run(`ALTER TABLE users ADD COLUMN is_test_account INTEGER DEFAULT 0`, (err) => {});
  // Extra coach tokens an admin granted on top of the daily limit, valid through
  // token_bonus_until (an Amsterdam date, inclusive). See utils.activeTokenBonus.
  db.run(`ALTER TABLE users ADD COLUMN token_bonus INTEGER DEFAULT 0`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN token_bonus_until TEXT`, (err) => {});
  // When an admin marked the athlete's latest data request as answered (admin Support view).
  db.run(`ALTER TABLE users ADD COLUMN data_request_handled_at TEXT`, (err) => {});
  // Private admin notes on an athlete (admin user panel). Never shown in the app.
  db.run(`CREATE TABLE IF NOT EXISTS admin_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        admin_username TEXT,
        note TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_admin_notes_user ON admin_notes(user_id)`, (err) => {});
  db.run(
    `UPDATE users SET created_at = COALESCE(rooka_start_date, CURRENT_TIMESTAMP) WHERE (created_at IS NULL OR created_at = '')`,
    (err) => {},
  );
  // Date of birth drives max HR (220 - age) and therefore the heart-rate zone
  // table. Stored as a date rather than an age so it never goes stale.
  db.run(`ALTER TABLE users ADD COLUMN date_of_birth TEXT`, (err) => {});
  // Average power was discarded on sync, so a power-only ride had no intensity
  // signal at all and scored as bare minutes.
  db.run(`ALTER TABLE activities ADD COLUMN average_watts REAL`, (err) => {});
  db.run(`ALTER TABLE activities ADD COLUMN max_heartrate REAL`, (err) => {});
  // The client has decoded polylines since the map was built, but the route was
  // thrown away on the way in: Strava returns `map.summary_polyline` on every
  // synced activity and nothing here kept it. Same class of bug as
  // average_watts above.
  db.run(`ALTER TABLE activities ADD COLUMN polyline TEXT`, (err) => {});
  // Per-athlete, per-sport zone tables. `sport` is 'default' or a sport name,
  // `kind` is 'hr' or 'power'; the boundaries live in zones_json so adding a
  // sport needs no schema change.
  db.run(`CREATE TABLE IF NOT EXISTS athlete_zones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        sport TEXT NOT NULL DEFAULT 'default',
        kind TEXT NOT NULL,
        zones_json TEXT NOT NULL,
        source TEXT DEFAULT 'derived',
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, sport, kind),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`, (err) => {});
  // Columns of the removed username/password Garmin login (replaced on 2026-10-26 by
  // Garmin's official connection, garmin_tokens). They stay only so the stored logins
  // can be deleted: every start empties them, as the privacy policy promises; once
  // they are empty this does nothing.
  db.run(`ALTER TABLE users ADD COLUMN garmin_oauth1_token TEXT`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN garmin_oauth2_token TEXT`, (err) => {});
  db.run(
    `UPDATE users SET garmin_username = NULL, garmin_password = NULL, garmin_oauth1_token = NULL, garmin_oauth2_token = NULL
      WHERE garmin_username IS NOT NULL OR garmin_password IS NOT NULL OR garmin_oauth1_token IS NOT NULL OR garmin_oauth2_token IS NOT NULL`,
    function (err) {
      if (!err && this.changes) console.log(`[Garmin] deleted ${this.changes} stored username/password logins`);
    },
  );
  db.run(`CREATE TABLE IF NOT EXISTS push_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        token TEXT NOT NULL UNIQUE,
        device_type TEXT DEFAULT 'ios',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // Expo push tickets waiting for their receipt (pushNotificationService.processPushReceipts).
  // Usage analytics (services/usageAnalytics.js). app_events is the raw log, deleted after
  // 90 days; the other tables are the summaries the admin charts read, kept for good.
  // What the coach changed in the plan from the chat, as before/after summaries (planChanges.js).
  db.run(`CREATE TABLE IF NOT EXISTS plan_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        source TEXT NOT NULL,
        change_day TEXT NOT NULL,
        before_json TEXT NOT NULL,
        after_json TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_plan_changes_user ON plan_changes(user_id, created_at)`);
  // The "year with rooka" image per athlete: made an hour before the coach sends it (services/yearReview.js).
  db.run(`CREATE TABLE IF NOT EXISTS year_reviews (
        user_id INTEGER NOT NULL,
        year INTEGER NOT NULL,
        file_name TEXT,
        stats_json TEXT NOT NULL,
        prepared_at TEXT DEFAULT CURRENT_TIMESTAMP,
        sent_at TEXT,
        PRIMARY KEY (user_id, year)
    )`);
  // One training method block at a time per athlete (services/trainingMethods.js).
  db.run(`CREATE TABLE IF NOT EXISTS training_blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    method_key TEXT NOT NULL,
    start_week TEXT NOT NULL,
    weeks INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'auto',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_training_blocks_user ON training_blocks(user_id, start_week)`);
  db.run(`CREATE TABLE IF NOT EXISTS app_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        session_id TEXT NOT NULL,
        name TEXT NOT NULL,
        props_json TEXT,
        platform TEXT,
        app_version TEXT,
        update_id TEXT,
        day TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_app_events_day_name ON app_events(day, name)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_app_events_user_day ON app_events(user_id, day)`);
  db.run(`CREATE TABLE IF NOT EXISTS app_event_rollup (
        period TEXT NOT NULL,
        period_start TEXT NOT NULL,
        name TEXT NOT NULL,
        dim TEXT NOT NULL DEFAULT '',
        dim_value TEXT NOT NULL DEFAULT '',
        events INTEGER NOT NULL DEFAULT 0,
        users INTEGER NOT NULL DEFAULT 0,
        sessions INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (period, period_start, name, dim, dim_value)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS app_cohort_funnel (
        cohort_week TEXT NOT NULL,
        step TEXT NOT NULL,
        users INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (cohort_week, step)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS app_cohort_retention (
        cohort_week TEXT NOT NULL,
        week_offset INTEGER NOT NULL,
        cohort_size INTEGER NOT NULL DEFAULT 0,
        active_users INTEGER NOT NULL DEFAULT 0,
        complete INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (cohort_week, week_offset)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS app_analytics_meta (
        key TEXT PRIMARY KEY,
        value TEXT
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS push_receipts_pending (
        ticket_id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        sent_at INTEGER NOT NULL
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS waitlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT, 
        email TEXT UNIQUE, 
        created_at TEXT DEFAULT CURRENT_TIMESTAMP, 
        notes TEXT
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, 
        admin_username TEXT, 
        action TEXT, 
        target_username TEXT, 
        details TEXT, 
        timestamp TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS strava_tokens (
        user_id INTEGER PRIMARY KEY,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        strava_id TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  db.run(
    `CREATE TABLE IF NOT EXISTS activities (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, sport_type TEXT, distance_km REAL, elevation_m INTEGER, moving_time_min REAL, average_heartrate REAL, start_date TEXT, tss REAL)`,
  );
  // Suunto Cloud API OAuth tokens. access/refresh tokens are stored encrypted.
  db.run(`CREATE TABLE IF NOT EXISTS suunto_tokens (
        user_id INTEGER PRIMARY KEY,
        suunto_username TEXT,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // Planned workouts pushed to Suunto as SuuntoPlus Guides. Maps our stable
  // externalId (one guide per user/date/sport) to Suunto's guide id so a re-send
  // updates the existing guide instead of creating a duplicate.
  db.run(`CREATE TABLE IF NOT EXISTS suunto_guides (
        user_id INTEGER NOT NULL,
        external_id TEXT NOT NULL,
        guide_id TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, external_id),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // TrainerDay OAuth tokens (services/trainerday.js). access/refresh tokens are stored encrypted.
  db.run(`CREATE TABLE IF NOT EXISTS trainerday_tokens (
        user_id INTEGER PRIMARY KEY,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        scope TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // Post to Strava (services/stravaPost.js): the connection, and which hand-logged workout became
  // which Strava activity. strava_activity_id is NULL while a post is on its way (created_at, ms).
  db.run(`CREATE TABLE IF NOT EXISTS strava_post_tokens (
        user_id INTEGER PRIMARY KEY,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        strava_id TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS strava_posts (
        activity_id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL,
        strava_activity_id TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // TrainerDay only puts API workouts on paid accounts' calendars. has_pro: 1 paid,
  // 0 free, NULL not known yet; pro_checked_at (ms) paces the re-check of free accounts.
  db.run(`ALTER TABLE trainerday_tokens ADD COLUMN has_pro INTEGER`, () => {});
  db.run(`ALTER TABLE trainerday_tokens ADD COLUMN pro_checked_at INTEGER`, () => {});
  // Planned bike sessions on the TrainerDay calendar. Maps our key (one event per
  // user/date) to TrainerDay's event id, so a plan change updates that event and a
  // removed session deletes it instead of leaving a duplicate. source_hash skips
  // unchanged sessions so the background sync spends no API requests on them.
  db.run(`CREATE TABLE IF NOT EXISTS trainerday_events (
        user_id INTEGER NOT NULL,
        workout_key TEXT NOT NULL,
        event_id TEXT NOT NULL,
        calendar_date TEXT NOT NULL,
        source_hash TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, workout_key),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // Garmin official API connection (services/garmin.js). Tokens are stored encrypted.
  // garmin_user_id is Garmin's id for the athlete; its push notifications name only that.
  db.run(`CREATE TABLE IF NOT EXISTS garmin_tokens (
        user_id INTEGER PRIMARY KEY,
        garmin_user_id TEXT NOT NULL,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        refresh_expires_at INTEGER,
        permissions TEXT,
        connected_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_garmin_tokens_garmin_user ON garmin_tokens(garmin_user_id)`);
  // A connect in progress: the PKCE verifier (encrypted) waits here under its OAuth
  // state until Garmin sends the athlete back, for at most 15 minutes.
  db.run(`CREATE TABLE IF NOT EXISTS garmin_oauth_pending (
        state TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        code_verifier TEXT NOT NULL,
        expires_at INTEGER NOT NULL
    )`);
  // Planned sessions on the Garmin calendar through the Training API
  // (services/garminTraining.js), like trainerday_events: our key (date, sport, n-th
  // of that sport that day) -> Garmin's workout and schedule ids, so a plan change
  // updates the workout and a removed session deletes it. owner_id is needed for
  // updates; garmin_user_id tells rows made for an earlier Garmin account apart.
  db.run(`CREATE TABLE IF NOT EXISTS garmin_workouts (
        user_id INTEGER NOT NULL,
        workout_key TEXT NOT NULL,
        garmin_user_id TEXT,
        workout_id TEXT NOT NULL,
        owner_id TEXT,
        schedule_id TEXT,
        calendar_date TEXT NOT NULL,
        source_hash TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, workout_key),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // Garmin Connect's activity id for workouts pushed by Garmin (services/garminIngest.js),
  // unique per user like the other source ids, and the device that recorded it: Garmin's
  // brand rules want "Garmin <device model>" next to every view of Garmin data.
  db.run(`ALTER TABLE activities ADD COLUMN garmin_activity_id TEXT`, () => {
    db.run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_user_garmin ON activities(user_id, garmin_activity_id)`,
      (idxErr) => {
        if (idxErr) console.error("Could not create idx_activities_user_garmin:", idxErr.message);
      },
    );
  });
  db.run(`ALTER TABLE activities ADD COLUMN garmin_device TEXT`, () => {});
  // 'form' when the athlete typed the workout into the app's logging form. Workouts logged through
  // the chat get their title from the coach, and those may not go to Strava.
  db.run(`ALTER TABLE activities ADD COLUMN logged_via TEXT`, () => {});
  // External Suunto workout id; NULL for non-Suunto rows (NULLs never collide in
  // a SQLite unique index). Required for the ON CONFLICT upsert in routes/suunto.js.
  db.run(`ALTER TABLE activities ADD COLUMN suunto_workout_id TEXT`, () => {
    db.run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_user_suunto
         ON activities(user_id, suunto_workout_id)`,
      (idxErr) => {
        if (idxErr) console.error("Could not create idx_activities_user_suunto:", idxErr.message);
      },
    );
  });
  // Wahoo Cloud API (services/wahoo.js). Tokens are stored encrypted. wahoo_user_id is Wahoo's id
  // for the athlete; its webhooks name only that. lost_at (ms) is set when Wahoo no longer accepts
  // the tokens: the athlete shows as disconnected, and their Wahoo data goes after a grace period.
  db.run(`CREATE TABLE IF NOT EXISTS wahoo_tokens (
        user_id INTEGER PRIMARY KEY,
        wahoo_user_id TEXT NOT NULL,
        access_token TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        refreshed_at INTEGER,
        lost_at INTEGER,
        connected_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_wahoo_tokens_wahoo_user ON wahoo_tokens(wahoo_user_id)`);
  // Planned bike sessions sent to Wahoo (services/wahooPlans.js): our key (date, n-th ride that
  // day) -> Wahoo's plan and workout. completed = 1 once the athlete rode it: Wahoo keeps the
  // ride in that same workout, so it must never be changed or deleted again.
  db.run(`CREATE TABLE IF NOT EXISTS wahoo_workouts (
        user_id INTEGER NOT NULL,
        workout_key TEXT NOT NULL,
        plan_id TEXT,
        workout_id TEXT,
        calendar_date TEXT NOT NULL,
        source_hash TEXT,
        completed INTEGER DEFAULT 0,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, workout_key),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  // Wahoo's workout id, unique per user like the other source ids, and what Wahoo filled in
  // ({ column: value }), so disconnecting can take exactly that out of a workout another
  // source reported too.
  db.run(`ALTER TABLE activities ADD COLUMN wahoo_values TEXT`, () => {});
  db.run(`ALTER TABLE activities ADD COLUMN wahoo_workout_id TEXT`, () => {
    db.run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_user_wahoo ON activities(user_id, wahoo_workout_id)`,
      (idxErr) => {
        if (idxErr) console.error("Could not create idx_activities_user_wahoo:", idxErr.message);
      },
    );
  });
  db.run(`ALTER TABLE activities ADD COLUMN rooka_score REAL`, (err) => {
    // Automatically backfill any activities that have a NULL rooka_score, then sync total_rooka
    db.all(
      `SELECT a.id, a.user_id, a.start_date, a.moving_time_min, a.average_heartrate, a.tss, u.rooka_start_date FROM activities a LEFT JOIN users u ON a.user_id = u.id WHERE a.rooka_score IS NULL`,
      (err, rows) => {
        const syncUserRooka = () => {
          db.all(
            `SELECT u.id as user_id, 
                    COALESCE(SUM(a.rooka_score), 0) + COALESCE((SELECT SUM(amount) FROM bonus_points WHERE user_id = u.id AND (u.rooka_start_date IS NULL OR substr(created_at, 1, 10) >= substr(u.rooka_start_date, 1, 10))), 0) as total 
             FROM users u 
             LEFT JOIN activities a ON a.user_id = u.id AND (a.is_hidden IS NULL OR a.is_hidden = 0) AND (u.rooka_start_date IS NULL OR substr(a.start_date, 1, 10) >= substr(u.rooka_start_date, 1, 10)) 
             GROUP BY u.id`,
            (err, userRows) => {
              if (!err && userRows) {
                const uStmt = db.prepare(
                  `UPDATE users SET total_rooka = ? WHERE id = ?`,
                );
                userRows.forEach((r) => uStmt.run(Math.round((r.total || 0) * 10) / 10, r.user_id));
                uStmt.finalize(() => {
                  console.log("total_rooka synchronization complete.");
                  db.run(`DELETE FROM public_profile_cache`, () => {});
                });
              }
            },
          );
        };

        if (!err && rows && rows.length > 0) {
          console.log(
            `Backfilling rooka_score for ${rows.length} activities...`,
          );
          const stmt = db.prepare(
            `UPDATE activities SET rooka_score = ? WHERE id = ?`,
          );
          rows.forEach((row) => {
            const userStartDateDay = row.rooka_start_date ? row.rooka_start_date.substring(0, 10) : null;
            const actStartDateDay = row.start_date ? row.start_date.substring(0, 10) : null;
            let score = 0;
            if (!userStartDateDay || (actStartDateDay && actStartDateDay >= userStartDateDay)) {
              let bonus = 0;
              if (row.average_heartrate) {
                if (row.average_heartrate >= 180) bonus = 1.0;
                else if (row.average_heartrate >= 160) bonus = 0.4;
                else if (row.average_heartrate >= 140) bonus = 0.3;
                else if (row.average_heartrate >= 120) bonus = 0.2;
                else if (row.average_heartrate >= 100) bonus = 0.0;
                else if (row.average_heartrate >= 80) bonus = -0.2;
                else bonus = -0.5;
              }
              const baseScore = row.moving_time_min || row.tss || 0;
              score = baseScore > 0 ? baseScore + baseScore * bonus : (row.tss || 0);
            }
            stmt.run(score, row.id);
          });
          stmt.finalize(() => {
            console.log("Rooka Score backfill complete.");
            syncUserRooka();
          });
        } else {
          syncUserRooka();
        }
      },
    );
  });
  db.run(`ALTER TABLE activities ADD COLUMN sets_json TEXT`, (err) => {
    if (!err) console.log("Added sets_json column to activities table.");
  });
  db.run(`ALTER TABLE activities ADD COLUMN laps_json TEXT`, (err) => {
    if (!err) console.log("Added laps_json column to activities table.");
  });

  // --- Activity identity migration -----------------------------------------
  // `activities.id` used to BE the Strava activity id, which is unique across
  // all of Strava. That made an activity ownable by exactly one Rooka account:
  // when a second account synced the same Strava athlete, its rows collided on
  // the primary key, the upsert quietly updated the first account's rows, and
  // the second athlete saw an empty history.
  //
  // `id` now stays a plain unique key of our own (so kudos, comments and every
  // `WHERE id = ?` lookup keep working untouched), and the Strava id moves to
  // its own column, unique *per user*.
  //
  // Existing rows keep their current id, so kudos/comments already pointing at
  // them still resolve. Manually logged activities use a negative id and carry
  // no Strava id; NULLs repeat freely in a SQLite unique index, so they cannot
  // collide with each other.
  db.run(`ALTER TABLE activities ADD COLUMN strava_activity_id TEXT`, (err) => {
    const justAdded = !err;
    if (justAdded) console.log("Added strava_activity_id column to activities table.");

    // Only rows from before this column existed were Strava rows keyed by their
    // Strava id. This used to run on every start, and then also stamped Apple
    // Health and Suunto workouts (positive ids, no Strava id) with a fake Strava
    // id; activityMerge.repairFakeStravaIds() undoes that.
    db.run(
      justAdded
        ? `UPDATE activities SET strava_activity_id = CAST(id AS TEXT)
            WHERE strava_activity_id IS NULL AND id > 0`
        : `SELECT 1`,
      function (backfillErr) {
        if (backfillErr) {
          console.error("strava_activity_id backfill failed:", backfillErr.message);
          return;
        }
        if (this.changes > 0) {
          console.log(`Backfilled strava_activity_id for ${this.changes} activities.`);
        }

        // Required for `ON CONFLICT(user_id, strava_activity_id)` upserts.
        db.run(
          `CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_user_strava
             ON activities(user_id, strava_activity_id)`,
          (idxErr) => {
            if (idxErr) {
              console.error(
                "Could not create idx_activities_user_strava:",
                idxErr.message,
              );
            }
          },
        );
        db.run(
          `CREATE INDEX IF NOT EXISTS idx_activities_user_date
             ON activities(user_id, start_date DESC)`,
          () => {},
        );
      },
    );
  });
  db.run(`ALTER TABLE activities ADD COLUMN coach_analyzed INTEGER DEFAULT 0`, (err) => {
    if (!err) console.log("Added coach_analyzed column to activities table.");
  });
  db.run(`ALTER TABLE activities ADD COLUMN is_hidden INTEGER DEFAULT 0`, (err) => {
    if (!err) console.log("Added is_hidden column to activities table.");
  });
  db.run(`ALTER TABLE activities ADD COLUMN linked_activity_id INTEGER`, (err) => {
    if (!err) console.log("Added linked_activity_id column to activities table.");
  });
  db.run(`ALTER TABLE activities ADD COLUMN linked_activity_name TEXT`, (err) => {
    if (!err) console.log("Added linked_activity_name column to activities table.");
  });

  // Automatic migration: Deduplicate / link Tharaka's 2026-09-22 Hockey Training & Evening Run
  db.all(
    `SELECT a.id, a.user_id, a.name, a.sport_type, a.distance_km, a.moving_time_min, a.average_heartrate, a.max_heartrate, a.average_watts, a.elevation_m, a.polyline, a.laps_json, a.strava_activity_id, a.start_date
     FROM activities a
     JOIN users u ON a.user_id = u.id
     WHERE (LOWER(u.username) LIKE '%tharaka%' OR a.user_id IN (SELECT id FROM users WHERE LOWER(username) LIKE '%tharaka%'))
       AND substr(a.start_date, 1, 10) = '2026-09-22' 
       AND (a.is_hidden IS NULL OR a.is_hidden = 0)`,
    (err, rows) => {
      if (!err && rows && rows.length >= 2) {
        const hockeyAct = rows.find(r => (r.name && r.name.toLowerCase().includes('hockey')) || (r.sport_type && r.sport_type.toLowerCase().includes('hockey')));
        const runAct = rows.find(r => (r.name && r.name.toLowerCase().includes('run')) || (r.sport_type && r.sport_type.toLowerCase().includes('run')));
        if (hockeyAct && runAct && hockeyAct.id !== runAct.id) {
          console.log(`[Migration] Linking Evening Run (${runAct.id}) to Field Hockey Training (${hockeyAct.id}) for Tharaka...`);
          db.run(
            `UPDATE activities SET 
               distance_km = COALESCE(?, distance_km),
               moving_time_min = COALESCE(?, moving_time_min),
               average_heartrate = COALESCE(?, average_heartrate),
               max_heartrate = COALESCE(?, max_heartrate),
               average_watts = COALESCE(?, average_watts),
               elevation_m = COALESCE(?, elevation_m),
               polyline = COALESCE(?, polyline),
               laps_json = COALESCE(?, laps_json),
               strava_activity_id = COALESCE(?, strava_activity_id),
               linked_activity_id = ?,
               linked_activity_name = ?
             WHERE id = ?`,
            [
              runAct.distance_km || hockeyAct.distance_km,
              runAct.moving_time_min || hockeyAct.moving_time_min,
              runAct.average_heartrate || hockeyAct.average_heartrate,
              runAct.max_heartrate || hockeyAct.max_heartrate,
              runAct.average_watts || hockeyAct.average_watts,
              runAct.elevation_m || hockeyAct.elevation_m,
              runAct.polyline || hockeyAct.polyline,
              runAct.laps_json || hockeyAct.laps_json,
              runAct.strava_activity_id || hockeyAct.strava_activity_id,
              runAct.id,
              runAct.name || "Evening Run",
              hockeyAct.id
            ],
            () => {
              db.run(
                `UPDATE activities SET is_hidden = 1, rooka_score = 0, linked_activity_id = ? WHERE id = ?`,
                [hockeyAct.id, runAct.id],
                () => {
                  try {
                    const utils = require('./utils');
                    if (utils && utils.updateUserRookaAndCheckLevel) {
                      utils.updateUserRookaAndCheckLevel(hockeyAct.user_id);
                    }
                  } catch (e) {
                    console.error("Error updating user rooka in migration:", e);
                  }
                  console.log(`[Migration] Successfully linked hockey and run for Tharaka! Excess points removed.`);
                }
              );
            }
          );
        }
      }
    }
  );

  db.run(
    `CREATE TABLE IF NOT EXISTS micro_plan (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, date TEXT, sport TEXT, description TEXT, target_rooka REAL, details TEXT, steps_json TEXT, source TEXT DEFAULT 'coach', FOREIGN KEY(user_id) REFERENCES users(id))`,
  );
  db.run(
    `ALTER TABLE micro_plan RENAME COLUMN target_spark TO target_rooka`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE micro_plan RENAME COLUMN target_tss TO target_rooka`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE micro_plan ADD COLUMN target_rooka REAL`,
    (err) => {},
  );

  // Ensure steps_json exists for legacy DBs (if table has id but no steps_json)
  db.run(
    `ALTER TABLE micro_plan ADD COLUMN steps_json TEXT DEFAULT '[]'`,
    (err) => {
      if (err && !err.message.includes("duplicate column name")) {
        console.error("Error adding steps_json column:", err.message);
      }
    },
  );

  // Who prescribed this session. The coach's `details` prose is shown in the
  // app as a note from the coach, which only makes sense on sessions the coach
  // actually wrote — a workout the athlete built themselves has no coach to
  // quote. Every row that existed before this column came from plan
  // generation, so 'coach' is the right default for the backfill; the
  // app-facing write routes set 'user' explicitly.
  db.run(
    `ALTER TABLE micro_plan ADD COLUMN source TEXT DEFAULT 'coach'`,
    (err) => {
      if (err && !err.message.includes("duplicate column name")) {
        console.error("Error adding micro_plan source column:", err.message);
      }
    },
  );

  // Where a coach row came from: 'chat' when the athlete agreed it with the coach in
  // conversation, 'weekly_job' for the Sunday auto-plan. The Sunday job keeps 'chat'
  // rows instead of overwriting what the athlete just discussed.
  db.run(
    `ALTER TABLE micro_plan ADD COLUMN origin TEXT`,
    (err) => {
      if (err && !err.message.includes("duplicate column name")) {
        console.error("Error adding micro_plan origin column:", err.message);
      }
    },
  );
  // The training method a workout belongs to (services/trainingMethods.js), e.g. 'norwegian_4x4'.
  db.run(`ALTER TABLE micro_plan ADD COLUMN method TEXT`, () => {});

  // Migration: check if micro_plan is missing a PRIMARY KEY 'id' column. If so, rebuild it.
  // This also implicitly drops the legacy UNIQUE(user_id, date, sport) constraint so users can have 2 runs in a day.
  db.all(`PRAGMA table_info(micro_plan);`, (err, rows) => {
    if (!err && rows && rows.length > 0) {
      const colNames = new Set(rows.map((r) => r.name));
      const idCol = rows.find((r) => r.name === "id");
      const needsRebuild = !idCol || !idCol.pk;
      if (needsRebuild) {
        console.log(
          "Migrating micro_plan table to include PRIMARY KEY id column and drop unique constraints...",
        );
        const rookaExpr = colNames.has("target_rooka")
          ? "target_rooka"
          : colNames.has("target_spark")
          ? "target_spark"
          : colNames.has("target_tss")
          ? "target_tss"
          : "0";
        const stepsExpr = colNames.has("steps_json") ? "steps_json" : "'[]'";
        const sourceExpr = colNames.has("source") ? "COALESCE(source, 'coach')" : "'coach'";
        const originExpr = colNames.has("origin") ? "origin" : "NULL";

        db.serialize(() => {
          db.run(`DROP TABLE IF EXISTS micro_plan_new`);
          db.run(
            `CREATE TABLE micro_plan_new (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, date TEXT, sport TEXT, description TEXT, target_rooka REAL, details TEXT, steps_json TEXT, source TEXT DEFAULT 'coach', origin TEXT, FOREIGN KEY(user_id) REFERENCES users(id))`,
          );
          db.run(
            `INSERT INTO micro_plan_new (user_id, date, sport, description, target_rooka, details, steps_json, source, origin)
             SELECT user_id, date, sport, description, ${rookaExpr}, details, ${stepsExpr}, ${sourceExpr}, ${originExpr} FROM micro_plan`,
            (insertErr) => {
              if (insertErr) {
                console.error("Failed to copy micro_plan into micro_plan_new:", insertErr.message);
                return;
              }
              db.run(`DROP TABLE micro_plan`, (dropErr) => {
                if (dropErr) {
                  console.error("Failed to drop old micro_plan:", dropErr.message);
                  return;
                }
                db.run(`ALTER TABLE micro_plan_new RENAME TO micro_plan`);
              });
            },
          );
        });
      } else {
        // Ensure no row ever has a NULL id
        db.run(`UPDATE micro_plan SET id = rowid WHERE id IS NULL`, () => {});
      }
    }
  });

  db.run(
    `CREATE TABLE IF NOT EXISTS deleted_micro_plan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      original_id INTEGER,
      user_id INTEGER,
      date TEXT,
      sport TEXT,
      description TEXT,
      target_rooka REAL,
      details TEXT,
      steps_json TEXT,
      source TEXT,
      deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )`,
  );
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_deleted_micro_plan_user_date ON deleted_micro_plan(user_id, deleted_at DESC)`,
  );

  db.run(
    `CREATE TABLE IF NOT EXISTS weight_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, date TEXT, weight_kg REAL, body_fat_percent REAL, bmi REAL, lean_mass_kg REAL, UNIQUE(user_id, date))`,
  );
  db.run(
    `CREATE TABLE IF NOT EXISTS chat_history (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, role TEXT, content TEXT, mood TEXT, image_path TEXT, payload_json TEXT, timestamp DATETIME DEFAULT CURRENT_TIMESTAMP)`,
  );
  // An earlier version of the AI consent card could be inserted more than once
  // when the chat history loaded concurrently. Keep each athlete's first card.
  db.run(
    `DELETE FROM chat_history
      WHERE payload_json = '{"type":"ai_consent"}'
        AND id NOT IN (SELECT MIN(id) FROM chat_history WHERE payload_json = '{"type":"ai_consent"}' GROUP BY user_id)`,
    (err) => {},
  );
  db.run(
    `CREATE TABLE IF NOT EXISTS athlete_metrics (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, metric TEXT, value TEXT, UNIQUE(user_id, metric))`,
  );
  db.run(`ALTER TABLE activities ADD COLUMN healthkit_workout_id TEXT`, (err) => {
    if (!err) console.log("Added healthkit_workout_id column to activities table.");
    db.run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_user_healthkit ON activities(user_id, healthkit_workout_id)`,
      () => {},
    );
  });

  db.run(`CREATE TABLE IF NOT EXISTS biometrics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        date TEXT,
        weight_kg REAL,
        body_fat_percent REAL,
        bmi REAL,
        lean_mass_kg REAL,
        resting_hr REAL,
        avg_hr REAL,
        hrv_sdnn REAL,
        sleep_minutes REAL,
        sleep_deep_minutes REAL,
        sleep_rem_minutes REAL,
        sleep_core_minutes REAL,
        sleep_awake_minutes REAL,
        steps INTEGER,
        active_calories REAL,
        vo2_max REAL,
        UNIQUE(user_id, date),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(`ALTER TABLE biometrics ADD COLUMN resting_hr REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN avg_hr REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN hrv_sdnn REAL`, (err) => {});
  // Garmin's overnight HRV (RMSSD), kept apart from Apple Health's SDNN: the two measures
  // don't convert, so readiness judges each against its own history.
  db.run(`ALTER TABLE biometrics ADD COLUMN hrv_rmssd REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN sleep_minutes REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN sleep_deep_minutes REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN sleep_rem_minutes REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN sleep_core_minutes REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN sleep_awake_minutes REAL`, (err) => {});
  // Daytime naps (Garmin only), not part of sleep_minutes. 0: a night came in without a nap.
  db.run(`ALTER TABLE biometrics ADD COLUMN nap_minutes REAL`, (err) => {});
  // When the watch says the night ended (Unix seconds, Garmin only): the morning message waits for it.
  db.run(`ALTER TABLE biometrics ADD COLUMN sleep_end_at INTEGER`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN steps INTEGER`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN active_calories REAL`, (err) => {});
  db.run(`ALTER TABLE biometrics ADD COLUMN vo2_max REAL`, (err) => {});
  // 1 once Garmin's Health API filled any value of the day (the app then shows "Garmin" as a source).
  db.run(`ALTER TABLE biometrics ADD COLUMN from_garmin INTEGER DEFAULT 0`, (err) => {});
  // On-device Apple connections (HealthKit read permissions and WorkoutKit watch push).
  db.run(`ALTER TABLE users ADD COLUMN apple_health_connected INTEGER DEFAULT 0`, (err) => {});
  db.run(`ALTER TABLE users ADD COLUMN apple_watch_connected INTEGER DEFAULT 0`, (err) => {});
  // The phone's IANA time zone (X-App-Timezone, services/timezone.js); null means Amsterdam.
  db.run(`ALTER TABLE users ADD COLUMN timezone TEXT`, (err) => {});
  // What the athlete said they train in onboarding (services/currentTraining.js)
  db.run(`ALTER TABLE users ADD COLUMN current_training TEXT`, (err) => {});
  db.run(
    `UPDATE users SET apple_health_connected = 1
      WHERE COALESCE(apple_health_connected, 0) = 0
        AND (
          EXISTS (SELECT 1 FROM activities WHERE user_id = users.id AND healthkit_workout_id IS NOT NULL)
          OR EXISTS (SELECT 1 FROM biometrics WHERE user_id = users.id AND COALESCE(from_garmin, 0) = 0 AND (sleep_minutes > 0 OR hrv_sdnn > 0 OR steps > 0 OR resting_hr > 0 OR active_calories > 0 OR vo2_max > 0))
        )`,
    () => {},
  );
  db.run(
    `UPDATE users SET apple_watch_connected = 1
      WHERE COALESCE(apple_watch_connected, 0) = 0
        AND (
          EXISTS (SELECT 1 FROM activities WHERE user_id = users.id AND (LOWER(name) LIKE '%apple watch%' OR LOWER(linked_activity_name) LIKE '%apple watch%'))
          OR EXISTS (SELECT 1 FROM biometrics WHERE user_id = users.id AND COALESCE(from_garmin, 0) = 0 AND (hrv_sdnn > 0 OR sleep_deep_minutes > 0 OR sleep_rem_minutes > 0 OR sleep_core_minutes > 0))
        )`,
    () => {},
  );
  db.run(`CREATE TABLE IF NOT EXISTS physique_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        date TEXT,
        weight_kg REAL,
        sleep_quality INTEGER,
        fatigue_level INTEGER,
        notes TEXT,
        photo_url TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS nutrition_intake (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    date TEXT,
    carbs REAL DEFAULT 0,
    protein REAL DEFAULT 0,
    fat REAL DEFAULT 0,
    UNIQUE(user_id, date),
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS milestones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        name TEXT,
        date TEXT,
        target_ctl REAL,
        is_main INTEGER DEFAULT 0,
        artwork_url TEXT,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(`ALTER TABLE milestones ADD COLUMN artwork_url TEXT`, (err) => {});
  db.run(`ALTER TABLE milestones ADD COLUMN goal_type TEXT DEFAULT 'race'`, (err) => {});
  db.run(`ALTER TABLE milestones ADD COLUMN target_mode TEXT DEFAULT 'finish'`, (err) => {});
  db.run(`ALTER TABLE milestones ADD COLUMN target_value TEXT`, (err) => {});
  db.run(`ALTER TABLE milestones ADD COLUMN target_weight REAL`, (err) => {});
  db.run(`ALTER TABLE milestones ADD COLUMN target_vo2max REAL`, (err) => {});
  db.run(`CREATE TABLE IF NOT EXISTS nutrition_protocols (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        date TEXT,
        protocol_json TEXT,
        UNIQUE(user_id, date)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS nutrition_intake (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        date TEXT,
        carbs REAL DEFAULT 0,
        protein REAL DEFAULT 0,
        fat REAL DEFAULT 0,
        UNIQUE(user_id, date),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS daily_diet_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        date TEXT,
        logged_carbs REAL DEFAULT 0,
        logged_protein REAL DEFAULT 0,
        logged_fat REAL DEFAULT 0,
        items_summary TEXT DEFAULT '',
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, date),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS connections (
        user_id INTEGER,
        friend_id INTEGER,
        status TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, friend_id),
        FOREIGN KEY(user_id) REFERENCES users(id),
        FOREIGN KEY(friend_id) REFERENCES users(id)
    )`);
  db.run(`CREATE TABLE IF NOT EXISTS kudos (
        activity_id INTEGER,
        user_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(activity_id, user_id),
        FOREIGN KEY(activity_id) REFERENCES activities(id),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS event_invitations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        inviter_id INTEGER NOT NULL,
        invitee_id INTEGER NOT NULL,
        micro_plan_id INTEGER NOT NULL,
        location TEXT,
        time TEXT,
        status TEXT DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(inviter_id) REFERENCES users(id),
        FOREIGN KEY(invitee_id) REFERENCES users(id),
        FOREIGN KEY(micro_plan_id) REFERENCES micro_plan(id)
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS recurring_trainings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        day_of_week TEXT NOT NULL,
        start_time TEXT DEFAULT '',
        duration_minutes INTEGER DEFAULT 60,
        sport TEXT DEFAULT 'Other',
        intensity TEXT DEFAULT 'moderate',
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS public_profile_cache (
        user_id INTEGER PRIMARY KEY,
        data TEXT,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

  // Gamification tables
  db.run(`CREATE TABLE IF NOT EXISTS bonus_points (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        amount REAL,
        reason TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS user_milestone_history (
        user_id INTEGER,
        milestone_key TEXT,
        awarded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(user_id, milestone_key),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS user_quests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        description TEXT,
        target_metric TEXT,
        target_value REAL,
        reward_points REAL,
        status TEXT DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        completed_at DATETIME,
        expires_at DATETIME,
        refresh_count INTEGER DEFAULT 0,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(
    `ALTER TABLE user_quests ADD COLUMN target_sport TEXT DEFAULT 'Any'`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE user_quests ADD COLUMN is_accumulative INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE user_quests ADD COLUMN expires_at DATETIME`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE user_quests ADD COLUMN refresh_count INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `UPDATE user_quests SET expires_at = datetime(created_at, '+3 days') WHERE expires_at IS NULL AND status = 'active'`,
    (err) => {},
  );
  // Ensure free and downgraded users never retain active quests
  db.run(
    `UPDATE user_quests SET status = 'closed' 
     WHERE status = 'active' 
     AND user_id IN (SELECT id FROM users WHERE subscription_tier IS NULL OR subscription_tier = 'free')`,
    (err) => {},
  );

  db.run(`CREATE TABLE IF NOT EXISTS user_titles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        title TEXT,
        description TEXT,
        is_active INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(
    `ALTER TABLE user_titles ADD COLUMN is_active INTEGER DEFAULT 0`,
    (err) => {},
  );
  db.run(
    `ALTER TABLE user_titles ADD COLUMN milestone_key TEXT`,
    (err) => {},
  );

  db.run(`CREATE TABLE IF NOT EXISTS system_state (
        key TEXT PRIMARY KEY,
        value TEXT,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS activity_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        activity_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        comment TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS athlete_niggles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        body_part TEXT,
        severity INTEGER,
        notes TEXT,
        status TEXT,
        reported_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(`ALTER TABLE athlete_niggles ADD COLUMN resolved_date DATETIME`, (err) => {});

  // Dated training constraints (travel, illness, missing equipment). Like niggles, these
  // are the single source of truth for every plan writer; see services/athleteConstraints.js.
  db.run(`CREATE TABLE IF NOT EXISTS athlete_constraints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        kind TEXT NOT NULL DEFAULT 'other',
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        allowed_sports TEXT,
        blocked_sports TEXT,
        max_minutes INTEGER,
        no_intensity INTEGER DEFAULT 0,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_athlete_constraints_user_dates ON athlete_constraints(user_id, status, start_date, end_date)`);

  db.run(`CREATE TABLE IF NOT EXISTS athlete_muscle_status (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        body_part TEXT,
        fatigue_score REAL DEFAULT 0,
        development_score REAL DEFAULT 0,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, body_part),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  // Migration from old athlete_fatigue_log if it exists
  db.all(`PRAGMA table_info(athlete_fatigue_log);`, (err, rows) => {
    if (!err && rows && rows.length > 0) {
      console.log("Migrating athlete_fatigue_log to athlete_muscle_status...");
      db.serialize(() => {
        // We sum existing fatigue to populate both fatigue and development initially
        db.run(`INSERT INTO athlete_muscle_status (user_id, body_part, fatigue_score, development_score)
                SELECT user_id, body_part, SUM(fatigue_score), SUM(fatigue_score)
                FROM athlete_fatigue_log
                GROUP BY user_id, body_part
                ON CONFLICT(user_id, body_part) DO UPDATE SET 
                  fatigue_score = fatigue_score + excluded.fatigue_score,
                  development_score = development_score + excluded.development_score`);
        db.run(`DROP TABLE athlete_fatigue_log`);
      });
    }
  });
  db.run(`CREATE TABLE IF NOT EXISTS user_feature_onboarding (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        feature_key TEXT NOT NULL,
        introduced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        first_used_at DATETIME,
        status TEXT DEFAULT 'introduced',
        UNIQUE(user_id, feature_key),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  db.run(`CREATE TABLE IF NOT EXISTS benchmark_tests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        sport_type TEXT NOT NULL,
        test_name TEXT NOT NULL,
        metrics_json TEXT,
        coach_notes TEXT,
        completed_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  // The activity that completed the test, so its numbers can be measured again
  // once the activity's laps arrive.
  db.run(`ALTER TABLE benchmark_tests ADD COLUMN activity_id INTEGER`, () => {});

  // Discount codes. The three axes an admin sets are independent: what the code
  // does to the price (discount_type), how long it keeps doing it
  // (duration_months), and how many athletes may ever redeem it
  // (redemption_type/max_redemptions). Codes are stored normalised (uppercase,
  // no spaces) so UNIQUE is a case-insensitive match in practice.
  db.run(`CREATE TABLE IF NOT EXISTS discount_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        description TEXT,
        discount_type TEXT NOT NULL,
        percent_off REAL,
        fixed_monthly_price REAL,
        fixed_yearly_price REAL,
        duration_months INTEGER,
        redemption_type TEXT NOT NULL DEFAULT 'unlimited',
        max_redemptions INTEGER,
        valid_from TEXT,
        valid_until TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

  // Permanent redemption ledger, separate from user_discounts on purpose.
  // Usage caps are counted here, so removing your own code and re-applying it
  // does not consume a second slot, while a single-use code still cannot be
  // handed round between athletes.
  db.run(`CREATE TABLE IF NOT EXISTS discount_redemptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        first_redeemed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(code_id, user_id),
        FOREIGN KEY(code_id) REFERENCES discount_codes(id),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  // The code an athlete currently holds. user_id is the primary key: one active
  // discount each, which is what the account screen lets them edit or remove.
  // expires_at is materialised at apply time from duration_months so that
  // changing a code's duration later cannot retroactively move somebody's
  // already-running discount window.
  db.run(`CREATE TABLE IF NOT EXISTS user_discounts (
        user_id INTEGER PRIMARY KEY,
        code_id INTEGER NOT NULL,
        applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at TEXT,
        FOREIGN KEY(code_id) REFERENCES discount_codes(id),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  // Codes now do what the stores can honour (see services/pricing.js): a free
  // period of duration_months OR duration_days, or a RevenueCat offering_id
  // with discounted store products. percent_off and the fixed prices are left
  // in place for old rows but no longer read.
  db.run(`ALTER TABLE discount_codes ADD COLUMN duration_days INTEGER`, () => {});
  db.run(`ALTER TABLE discount_codes ADD COLUMN offering_id TEXT`, () => {});
  // A free-access redemption remembers until when RevenueCat was told to grant
  // rooka+, and when the hourly check (services/freeAccess.js) finished with it.
  db.run(`ALTER TABLE discount_redemptions ADD COLUMN granted_until TEXT`, () => {});
  db.run(`ALTER TABLE discount_redemptions ADD COLUMN grant_closed_at TEXT`, () => {});

  db.run(`CREATE TABLE IF NOT EXISTS password_resets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        code_hash TEXT NOT NULL,
        expires_at DATETIME NOT NULL,
        attempts INTEGER DEFAULT 0,
        used_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  // NULL = a password reset code; 'delete_account' and 'verify_email' = see services/oneTimeCodes.js.
  db.run(`ALTER TABLE password_resets ADD COLUMN purpose TEXT`, () => {});

  // Feedback athletes send from the chat. Also emailed; kept here so nothing is
  // lost when SMTP is down. Images live on disk in secure_uploads/feedback.
  db.run(`CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        message TEXT,
        image_paths TEXT,
        meta_json TEXT,
        emailed INTEGER DEFAULT 0,
        status TEXT DEFAULT 'open',
        resolved_at DATETIME,
        resolved_by TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);
  db.run(`ALTER TABLE feedback ADD COLUMN status TEXT DEFAULT 'open'`, () => {});
  db.run(`ALTER TABLE feedback ADD COLUMN resolved_at DATETIME`, () => {});
  db.run(`ALTER TABLE feedback ADD COLUMN resolved_by TEXT`, () => {});

  // The optional in-app survey (services/survey.js): one row per athlete per survey,
  // answered or closed. Part of the data export, deleted with the account.
  db.run(`CREATE TABLE IF NOT EXISTS survey_responses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        survey TEXT NOT NULL,
        answers_json TEXT,
        dismissed INTEGER DEFAULT 0,
        platform TEXT,
        app_version TEXT,
        language TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, survey),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

  // The same Gemini usage per athlete per Amsterdam day, for the admin AI cost view.
  // Only calls made on an athlete's behalf (generateWithFallback with a userId) land here.
  db.run(`CREATE TABLE IF NOT EXISTS token_usage_user_daily (
        user_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        request_count INTEGER DEFAULT 0,
        charged_tokens INTEGER DEFAULT 0,
        uncached_input_tokens INTEGER DEFAULT 0,
        cached_tokens INTEGER DEFAULT 0,
        output_tokens INTEGER DEFAULT 0,
        PRIMARY KEY (user_id, date)
    )`);

  // Daily Gemini token usage ledger: tracks billed (paid) tokens vs. free tokens
  // saved by prompt caching (90% discount on cachedContentTokenCount).
  db.run(`CREATE TABLE IF NOT EXISTS token_usage_daily (
        date TEXT PRIMARY KEY,
        total_tokens INTEGER DEFAULT 0,
        paid_tokens INTEGER DEFAULT 0,
        free_tokens INTEGER DEFAULT 0,
        cached_tokens INTEGER DEFAULT 0,
        uncached_input_tokens INTEGER DEFAULT 0,
        output_tokens INTEGER DEFAULT 0,
        request_count INTEGER DEFAULT 0,
        cache_hit_count INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`, () => {
    db.run(
      `INSERT OR IGNORE INTO token_usage_daily (date, total_tokens, paid_tokens, free_tokens)
       SELECT last_token_reset_date,
              SUM(COALESCE(daily_token_usage, 0) + COALESCE(common_token_usage, 0)),
              SUM(COALESCE(daily_token_usage, 0) + COALESCE(common_token_usage, 0)),
              0
         FROM users
        WHERE last_token_reset_date IS NOT NULL
          AND last_token_reset_date != ''
        GROUP BY last_token_reset_date
       HAVING SUM(COALESCE(daily_token_usage, 0) + COALESCE(common_token_usage, 0)) > 0`,
      () => {},
    );
  });

  // Hot-path lookups that were full table scans. connections(user_id, ...) and
  // kudos(activity_id, ...) are already covered by their UNIQUE constraints.
  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_history_user_time ON chat_history(user_id, timestamp)`, (err) => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_micro_plan_user_date ON micro_plan(user_id, date)`, (err) => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id)`, (err) => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_connections_friend ON connections(friend_id)`, (err) => {});
  db.run(`CREATE INDEX IF NOT EXISTS idx_kudos_user ON kudos(user_id)`, (err) => {});
});

/**
 * Take a turn at a write transaction.
 *
 * SQLite gives this process a single connection, so transactions cannot
 * overlap. When a second request issues BEGIN while another is still open, that
 * BEGIN fails, the second COMMIT then commits the FIRST request's half-written
 * work, and the first COMMIT errors with "cannot commit - no transaction is
 * active". Chat requests are long enough to overlap routinely, so the
 * transactional sections queue here instead of racing.
 *
 * Returns a release function: call it exactly once, after COMMIT or ROLLBACK.
 * A watchdog releases anyway if a caller never does, because a wedged lock
 * would silently stall every later write rather than failing loudly.
 */
const TX_WATCHDOG_MS = 60000;
let txQueue = Promise.resolve();

async function beginSerializedTransaction(label = "tx") {
  const previous = txQueue;
  let markFinished;
  const finished = new Promise((resolve) => {
    markFinished = resolve;
  });
  // Whoever comes next waits for us, whether we succeed or fail.
  txQueue = previous.then(() => finished, () => finished);

  await previous.catch(() => {});

  try {
    await new Promise((resolve, reject) =>
      db.run("BEGIN TRANSACTION", (err) => (err ? reject(err) : resolve())),
    );
  } catch (err) {
    markFinished();
    throw err;
  }

  let released = false;
  const watchdog = setTimeout(() => {
    if (released) return;
    released = true;
    console.error(
      `Transaction watchdog fired for "${label}" after ${TX_WATCHDOG_MS}ms - releasing the lock.`,
    );
    markFinished();
  }, TX_WATCHDOG_MS);
  if (watchdog.unref) watchdog.unref();

  return function release() {
    if (released) return;
    released = true;
    clearTimeout(watchdog);
    markFinished();
  };
}

db.beginSerializedTransaction = beginSerializedTransaction;

module.exports = db;
