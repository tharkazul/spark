#!/usr/bin/env node
/**
 * announce-strava-limit.js
 *
 * Sends a localized coach chat message (plus optional push notification) to all real
 * non-Strava-connected athletes letting them know we are waiting on Strava's expanded
 * athlete-quota approval, pointing them to Garmin / Apple Health (iPhone only) / Suunto in
 * the meantime, and promising an update once Strava unlocks it. Until 22 Dec 2026 it offered
 * Health Connect on Android, which rooka doesn't have; scripts/stop-strava.js corrects that.
 *
 * Also supports `--resolved` for the follow-up announcement once Strava approves the quota.
 * No AI tokens are used. Safe & idempotent: running `--send` twice skips anyone already notified.
 *
 * Usage (from server/):
 *   node scripts/announce-strava-limit.js                          # dry run: previews all recipients & localized copy
 *   node scripts/announce-strava-limit.js --send                   # sends to all real non-Strava athletes
 *   node scripts/announce-strava-limit.js --send --no-push         # saves in coach chat without push notification
 *   node scripts/announce-strava-limit.js --user 42 [--send]       # single athlete by id or username
 *   node scripts/announce-strava-limit.js --resolved [--send]      # follow-up once Strava approves quota
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const db = require("../services/db");
const { sendPushToUser } = require("../services/pushNotificationService");
const i18n = require("../services/i18n");

const NOTICE_MARKER = JSON.stringify({ type: "strava_quota_notice" });
const RESOLVED_MARKER = JSON.stringify({ type: "strava_quota_resolved" });

function firstNameOf(username) {
  const clean = String(username || "").trim().split(/\s+/)[0] || "";
  return clean;
}

function formatList(items, conjunction) {
  if (!items || items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} ${conjunction} ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
}

function buildConnectedNames(u, lang) {
  const names = [];
  if (u.garmin_connected) names.push("Garmin");
  if (u.apple_health_connected) names.push("Apple Health");
  if (u.suunto_connected) names.push("Suunto");
  const andWord = { en: "and", nl: "en", de: "und", es: "y", fr: "et", pt: "e" }[lang] || "and";
  return formatList(names, andWord);
}

function alternativesForPlatform(u, lang) {
  const isAndroidOnly = Boolean(u.android_device && !u.ios_device);
  const items = isAndroidOnly
    ? ["Garmin", "Suunto"]
    : ["Garmin", "Apple Health", "Suunto"];
  const orWord = { en: "or", nl: "of", de: "oder", es: "o", fr: "ou", pt: "ou" }[lang] || "or";
  return formatList(items, orWord);
}

const COPY = {
  en: {
    notice: ({ name, connected, alternatives }) => ({
      title: "Quick update on Strava sync 🔧",
      body: "We're expanding our Strava athlete limit — tap to see how to keep workouts syncing meanwhile.",
      chat: connected
        ? `Quick heads-up${name ? `, ${name}` : ""}: in case you try linking Strava, we hit our initial Strava athlete cap faster than expected and are waiting on Strava to approve our expanded quota, so new Strava connections are temporarily paused.\n\nYour workouts already sync via **${connected}**, so you won't miss a thing — and I'll let you know right here as soon as Strava opens up!`
        : `Quick heads-up${name ? `, ${name}` : ""}: we hit our initial Strava athlete cap faster than expected and are waiting on Strava to approve our expanded quota, so connecting Strava is temporarily unavailable.\n\nIn the meantime, you can connect **${alternatives}** under **Profile → Connections** so your workouts still sync automatically — and I'll let you know right here as soon as Strava opens up!`,
    }),
    resolved: ({ name }) => ({
      title: "Strava connection is live! 🎉",
      body: "Our expanded Strava quota is approved — you can connect Strava under Profile → Connections.",
      chat: `Good news${name ? `, ${name}` : ""}! Strava approved our expanded athlete quota — you can now connect your Strava account anytime under **Profile → Connections**.`,
    }),
  },
  nl: {
    notice: ({ name, connected, alternatives }) => ({
      title: "Korte update over Strava-koppeling 🔧",
      body: "We breiden onze Strava-limiet uit — tik om te zien hoe je trainingen ondertussen synchroniseren.",
      chat: connected
        ? `Korte update${name ? `, ${name}` : ""}: mocht je Strava willen koppelen — we hebben onze eerste Strava-atletenlimiet sneller bereikt dan verwacht en wachten op goedkeuring van Strava voor uitbreiding, waardoor nieuwe Strava-koppelingen tijdelijk gepauzeerd zijn.\n\nJe trainingen komen al binnen via **${connected}**, dus je mist niets — en ik laat het je hier meteen weten zodra Strava weer openstaat!`
        : `Korte update${name ? `, ${name}` : ""}: we hebben onze eerste Strava-atletenlimiet sneller bereikt dan verwacht en wachten op goedkeuring van Strava voor uitbreiding, waardoor koppelen met Strava tijdelijk niet lukt.\n\nIn de tussentijd kun je via **Profiel → Koppelingen** gewoon **${alternatives}** verbinden zodat je trainingen automatisch binnenkomen — en ik geef je hier meteen een seintje zodra Strava openstaat!`,
    }),
    resolved: ({ name }) => ({
      title: "Strava-koppeling staat open! 🎉",
      body: "Onze uitgebreide Strava-limiet is goedgekeurd — je kunt nu koppelen via Profiel → Koppelingen.",
      chat: `Goed nieuws${name ? `, ${name}` : ""}! Strava heeft onze uitgebreide atletenlimiet goedgekeurd — je kunt je Strava-account vanaf nu koppelen onder **Profiel → Koppelingen**.`,
    }),
  },
  de: {
    notice: ({ name, connected, alternatives }) => ({
      title: "Kurzes Update zur Strava-Verbindung 🔧",
      body: "Wir erweitern unser Strava-Limit — tippe hier für Infos zum Sync in der Zwischenzeit.",
      chat: connected
        ? `Kurzer Hinweis${name ? `, ${name}` : ""}: Falls du Strava verbinden möchtest — wir haben unser erstes Strava-Athletenlimit schneller als erwartet erreicht und warten auf die Freigabe unseres erweiterten Kontingents durch Strava. Neue Strava-Verbindungen sind daher kurzzeitig pausiert.\n\nDeine Trainings synchronisieren bereits über **${connected}**, es geht also nichts verloren — ich gebe dir hier sofort Bescheid, sobald Strava freigeschaltet ist!`
        : `Kurzer Hinweis${name ? `, ${name}` : ""}: Wir haben unser erstes Strava-Athletenlimit schneller als erwartet erreicht und warten auf die Freigabe unseres erweiterten Kontingents durch Strava. Deshalb ist die Strava-Verbindung vorübergehend nicht verfügbar.\n\nIn der Zwischenzeit kannst du unter **Profil → Verbindungen** einfach **${alternatives}** koppeln, damit deine Trainings automatisch synchronisieren — ich gebe dir hier sofort Bescheid, sobald Strava freigeschaltet ist!`,
    }),
    resolved: ({ name }) => ({
      title: "Strava-Verbindung ist jetzt frei! 🎉",
      body: "Unser erweitertes Strava-Kontingent wurde freigegeben — verbinde Strava unter Profil → Verbindungen.",
      chat: `Gute Neuigkeiten${name ? `, ${name}` : ""}! Strava hat unser erweitertes Athletenkontingent freigegeben — du kannst dein Strava-Konto ab sofort unter **Profil → Verbindungen** koppeln.`,
    }),
  },
  es: {
    notice: ({ name, connected, alternatives }) => ({
      title: "Aviso rápido sobre la conexión con Strava 🔧",
      body: "Estamos ampliando nuestro cupo en Strava — toca para ver cómo sincronizar mientras tanto.",
      chat: connected
        ? `Aviso rápido${name ? `, ${name}` : ""}: por si intentas vincular Strava, hemos alcanzado nuestro límite inicial de atletas en Strava antes de lo previsto y estamos esperando a que aprueben la ampliación, así que las nuevas conexiones con Strava están pausadas temporalmente.\n\nTus entrenamientos ya se sincronizan mediante **${connected}**, así que no te perderás nada — ¡te avisaré por aquí en cuanto Strava esté disponible!`
        : `Aviso rápido${name ? `, ${name}` : ""}: hemos alcanzado nuestro límite inicial de atletas en Strava antes de lo previsto y estamos esperando a que Strava apruebe nuestra ampliación de cupo, por lo que conectar Strava no está disponible temporalmente.\n\nMientras tanto, puedes conectar **${alternatives}** en **Perfil → Conexiones** para que tus entrenamientos se sincronicen automáticamente — ¡te avisaré por aquí en cuanto Strava esté activo!`,
    }),
    resolved: ({ name }) => ({
      title: "¡La conexión con Strava ya está activa! 🎉",
      body: "Strava aprobó nuestra ampliación — ya puedes vincular tu cuenta en Perfil → Conexiones.",
      chat: `¡Buenas noticias${name ? `, ${name}` : ""}! Strava ya ha aprobado nuestra ampliación de cupo — puedes conectar tu cuenta de Strava cuando quieras desde **Perfil → Conexiones**.`,
    }),
  },
  fr: {
    notice: ({ name, connected, alternatives }) => ({
      title: "Info rapide sur la connexion Strava 🔧",
      body: "Nous augmentons notre quota Strava — touche pour voir comment synchroniser tes séances en attendant.",
      chat: connected
        ? `Info rapide${name ? `, ${name}` : ""} : au cas où tu essaierais de lier Strava, nous avons atteint notre plafond initial d'athlètes Strava plus vite que prévu et attendons la validation de notre quota élargi par Strava. Les nouvelles connexions Strava sont donc temporairement en pause.\n\nTes séances sont déjà synchronisées via **${connected}**, donc tu ne manques rien — je te préviens ici dès que Strava est ouvert !`
        : `Info rapide${name ? `, ${name}` : ""} : nous avons atteint notre plafond initial d'athlètes Strava plus vite que prévu et attendons la validation de notre quota élargi par Strava. La connexion Strava est donc temporairement indisponible.\n\nEn attendant, tu peux connecter **${alternatives}** dans **Profil → Connexions** pour synchroniser tes séances automatiquement — je te préviens ici dès que Strava est ouvert !`,
    }),
    resolved: ({ name }) => ({
      title: "La connexion Strava est disponible ! 🎉",
      body: "Notre quota Strava élargi est validé — connecte Strava dans Profil → Connexions.",
      chat: `Bonne nouvelle${name ? `, ${name}` : ""} ! Strava a validé notre quota élargi d'athlètes — tu peux maintenant connecter ton compte Strava à tout moment dans **Profil → Connexions**.`,
    }),
  },
  pt: {
    notice: ({ name, connected, alternatives }) => ({
      title: "Nota rápida sobre a ligação ao Strava 🔧",
      body: "Estamos a alargar o nosso limite no Strava — toca para veres como sincronizar os treinos entretanto.",
      chat: connected
        ? `Nota rápida${name ? `, ${name}` : ""}: caso tentes ligar o Strava, atingimos o nosso limite inicial de atletas no Strava mais depressa do que esperávamos e estamos a aguardar a aprovação do aumento de quota pelo Strava, por isso novas ligações ao Strava estão temporariamente suspensas.\n\nOs teus treinos já sincronizam através de **${connected}**, por isso não perdes nada — aviso-te aqui mal o Strava fique disponível!`
        : `Nota rápida${name ? `, ${name}` : ""}: atingimos o nosso limite inicial de atletas no Strava mais depressa do que esperávamos e estamos a aguardar que o Strava aprove o aumento da nossa quota, por isso a ligação ao Strava está temporariamente indisponível.\n\nEntretanto, podes ligar **${alternatives}** em **Perfil → Ligações** para que os teus treinos continuem a sincronizar automaticamente — aviso-te aqui mal o Strava fique disponível!`,
    }),
    resolved: ({ name }) => ({
      title: "A ligação ao Strava já está disponível! 🎉",
      body: "O nosso aumento de quota no Strava foi aprovado — já podes ligar em Perfil → Ligações.",
      chat: `Boas notícias${name ? `, ${name}` : ""}! O Strava já aprovou o aumento da nossa quota de atletas — já podes ligar a tua conta Strava quando quiseres em **Perfil → Ligações**.`,
    }),
  },
};

function buildMessageForUser(user, { resolved = false } = {}) {
  const lang = i18n.normalizeLang(user.language);
  const bundle = COPY[lang] || COPY.en;
  const name = firstNameOf(user.username);
  if (resolved) {
    return { lang, ...bundle.resolved({ name }) };
  }
  const connected = buildConnectedNames(user, lang);
  const alternatives = alternativesForPlatform(user, lang);
  return { lang, ...bundle.notice({ name, connected, alternatives }) };
}

const dbAll = (sql, p = []) =>
  new Promise((resolve, reject) => db.all(sql, p, (e, rows) => (e ? reject(e) : resolve(rows || []))));
const dbRun = (sql, p = []) =>
  new Promise((resolve, reject) => db.run(sql, p, function (e) { e ? reject(e) : resolve(this); }));

async function runStravaAnnouncement(options = {}) {
  const {
    send = false,
    noPush = false,
    resolved = false,
    includeTest = false,
    userArg = null,
    pushFn = sendPushToUser,
    quiet = false,
  } = options;

  const log = (...a) => { if (!quiet) console.log(...a); };
  const marker = resolved ? RESOLVED_MARKER : NOTICE_MARKER;

  const baseSelect = `
    SELECT u.id, u.username, u.language, u.role, u.subscription_tier,
           COALESCE(u.is_test_account, 0) AS is_test_account,
           u.deleted_at,
           CASE WHEN (u.strava_refresh_token IS NOT NULL AND u.strava_refresh_token != '')
                  OR EXISTS (SELECT 1 FROM strava_tokens st WHERE st.user_id = u.id)
                THEN 1 ELSE 0 END AS strava_connected,
           CASE WHEN EXISTS (SELECT 1 FROM garmin_tokens g WHERE g.user_id = u.id) THEN 1 ELSE 0 END AS garmin_connected,
           CASE WHEN EXISTS (SELECT 1 FROM suunto_tokens s WHERE s.user_id = u.id) THEN 1 ELSE 0 END AS suunto_connected,
           CASE WHEN COALESCE(u.apple_health_connected, 0) = 1
                  OR EXISTS (SELECT 1 FROM activities a WHERE a.user_id = u.id AND a.healthkit_workout_id IS NOT NULL)
                THEN 1 ELSE 0 END AS apple_health_connected,
           CASE WHEN u.app_platform = 'ios'
                  OR EXISTS (SELECT 1 FROM push_tokens pt WHERE pt.user_id = u.id AND pt.device_type = 'ios')
                  OR EXISTS (SELECT 1 FROM app_events ae WHERE ae.user_id = u.id AND ae.platform = 'ios')
                THEN 1 ELSE 0 END AS ios_device,
           CASE WHEN u.app_platform = 'android'
                  OR EXISTS (SELECT 1 FROM push_tokens pt WHERE pt.user_id = u.id AND pt.device_type = 'android')
                  OR EXISTS (SELECT 1 FROM app_events ae WHERE ae.user_id = u.id AND ae.platform = 'android')
                THEN 1 ELSE 0 END AS android_device,
           (SELECT COUNT(*) FROM push_tokens pt WHERE pt.user_id = u.id) AS push_devices,
           EXISTS (
             SELECT 1 FROM chat_history ch
              WHERE ch.user_id = u.id AND ch.role = 'coach' AND ch.payload_json = ?
           ) AS already_sent,
           EXISTS (
             SELECT 1 FROM chat_history ch
              WHERE ch.user_id = u.id AND ch.role = 'coach' AND ch.payload_json = ?
           ) AS got_initial_notice
      FROM users u
  `;

  let candidates;
  if (userArg) {
    const byId = /^\d+$/.test(String(userArg));
    candidates = await dbAll(
      `${baseSelect} WHERE ${byId ? "u.id = ?" : "u.username = ?"}`,
      [marker, NOTICE_MARKER, byId ? Number(userArg) : String(userArg)],
    );
    if (!candidates.length || candidates[0].deleted_at) {
      throw new Error(`No active athlete found for "${userArg}".`);
    }
  } else {
    candidates = await dbAll(
      `${baseSelect}
       WHERE u.deleted_at IS NULL
         AND COALESCE(u.role, 'user') != 'admin'
         AND COALESCE(u.subscription_tier, 'free') != 'admin'
         ${includeTest ? "" : "AND COALESCE(u.is_test_account, 0) = 0"}
       ORDER BY u.id ASC`,
      [marker, NOTICE_MARKER],
    );
  }

  const summary = {
    mode: resolved ? "resolved" : "notice",
    dryRun: !send,
    skippedStravaConnected: 0,
    skippedAlreadySent: 0,
    skippedNoInitialNotice: 0,
    targeted: [],
    sentCount: 0,
    pushedCount: 0,
  };

  for (const u of candidates) {
    if (u.strava_connected) {
      summary.skippedStravaConnected += 1;
      if (userArg) log(`Skipping #${u.id} ${u.username}: already connected to Strava.`);
      continue;
    }
    if (resolved && !userArg && !u.got_initial_notice) {
      summary.skippedNoInitialNotice += 1;
      continue;
    }
    if (u.already_sent) {
      summary.skippedAlreadySent += 1;
      if (userArg) log(`Skipping #${u.id} ${u.username}: already received this message.`);
      continue;
    }

    const msg = buildMessageForUser(u, { resolved });
    summary.targeted.push({
      id: u.id,
      username: u.username,
      language: msg.lang,
      pushDevices: u.push_devices || 0,
      title: msg.title,
      body: msg.body,
      chat: msg.chat,
    });

    log(`────────────────────────────────────────────────────────`);
    log(`Athlete: #${u.id} ${u.username} | lang=${msg.lang} | tier=${u.subscription_tier || "free"} | push_devices=${u.push_devices || 0}`);
    log(`Push:    ${msg.title} — ${msg.body}`);
    log(`Chat:\n${msg.chat}\n`);

    if (send) {
      await dbRun(
        `INSERT INTO chat_history (user_id, role, content, mood, payload_json) VALUES (?, 'coach', ?, 'curious', ?)`,
        [u.id, msg.chat, marker],
      );
      summary.sentCount += 1;
      if (!noPush) {
        const pushed = await pushFn(u.id, {
          title: msg.title,
          body: msg.body,
          data: { url: "/(tabs)/coach", type: "coach" },
        });
        if (pushed) summary.pushedCount += 1;
      }
    }
  }

  log(`════════════════════════════════════════════════════════`);
  log(
    `${send ? "✅ SENT" : "🔍 DRY RUN"} (${summary.mode}): ${summary.targeted.length} recipient(s)` +
      ` | skipped: ${summary.skippedStravaConnected} already on Strava, ${summary.skippedAlreadySent} already notified` +
      (resolved ? `, ${summary.skippedNoInitialNotice} never got initial notice` : ""),
  );
  if (!send && summary.targeted.length > 0) {
    log(`Nothing was written yet. Re-run with --send to deliver these ${summary.targeted.length} coach message(s).`);
  } else if (send) {
    log(`Saved ${summary.sentCount} coach chat message(s); push notifications sent to ${summary.pushedCount} athlete(s).`);
  }

  return summary;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/announce-strava-limit.js [--send] [--no-push] [--resolved] [--include-test] [--user <id|username>]");
    process.exit(0);
  }
  const userIdx = args.indexOf("--user");
  const userArg = userIdx >= 0 ? args[userIdx + 1] : null;
  if (userIdx >= 0 && (!userArg || userArg.startsWith("--"))) {
    console.error("Missing value after --user");
    process.exit(1);
  }

  setTimeout(() => {
    runStravaAnnouncement({
      send: args.includes("--send"),
      noPush: args.includes("--no-push"),
      resolved: args.includes("--resolved"),
      includeTest: args.includes("--include-test"),
      userArg,
    })
      .then(() => process.exit(0))
      .catch((err) => {
        console.error("❌ Error:", err.message || err);
        process.exit(1);
      });
  }, 300);
}

module.exports = {
  runStravaAnnouncement,
  buildMessageForUser,
  firstNameOf,
  buildConnectedNames,
  alternativesForPlatform,
  NOTICE_MARKER,
  RESOLVED_MARKER,
};
