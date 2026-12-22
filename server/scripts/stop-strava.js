#!/usr/bin/env node
/**
 * Takes Strava out of rooka, once, for everyone (22 Dec 2026).
 *
 * For every account with a Strava connection or Strava data:
 *   1. ends rooka's access at Strava and forgets the tokens
 *   2. removes the Strava data (services/stravaRemoval.js says exactly what)
 *   3. tells the athlete in the coach chat, with a push notification
 * Android athletes who were told to connect Health Connect, which rooka doesn't have, get a
 * correction.
 *
 * Without --apply it only shows what would happen, with every message in full. With --apply it
 * makes a snapshot of the database first (kept 14 days, like every snapshot). Safe to run again:
 * it picks up what is left and never sends an athlete the same message twice.
 *
 * Deploy the code that switches Strava off first, or new workouts keep coming in.
 *
 * Usage (from server/, on the server):
 *   node scripts/stop-strava.js              # preview, changes nothing
 *   node scripts/stop-strava.js --apply      # do it
 *   options: --no-message (send nothing), --no-push (coach chat only)
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const db = require("../services/db");
const i18n = require("../services/i18n");
const { planRemoval, removeStravaData, endStravaAccess } = require("../services/stravaRemoval");
const { firstNameOf, buildConnectedNames, alternativesForPlatform, NOTICE_MARKER } = require("./announce-strava-limit");

const STOPPED_MARKER = JSON.stringify({ type: "strava_stopped" });
const CORRECTED_MARKER = JSON.stringify({ type: "health_connect_correction" });

const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, rows) => (e ? rej(e) : res(rows || []))));
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));

const COPY = {
  en: {
    title: "rooka and Strava",
    body: "rooka no longer works with Strava. Tap to see what changes for you.",
    intro: (n) => `Heads-up${n}: rooka no longer works with Strava. Strava's rules don't allow its data in an app with an AI coach, so I've disconnected Strava and removed the workouts that came from there. On Strava itself nothing changed.\n\nYour fitness curve and points can be lower now. That's only the missing history, not your shape.`,
    covered: (c) => `Your new workouts keep coming in through **${c}**, so you don't need to do anything.`,
    alone: (a) => `To keep your workouts coming in, connect **${a}** under **Profile → Connections**. You can also log them by hand.`,
    apple: "Apple Health brings in the last 14 days as well.",
    fixTitle: "A correction from me",
    fixBody: "I told you to connect Health Connect, but rooka doesn't have that yet.",
    fix: (n, a) => `A correction${n}: I told you earlier that you could connect Health Connect. That was wrong, rooka doesn't have it yet. Sorry about that!\n\nOn Android you can connect **${a}** under **Profile → Connections**, or log your workouts by hand.`,
  },
  nl: {
    title: "rooka en Strava",
    body: "rooka werkt niet meer met Strava. Tik om te zien wat er voor je verandert.",
    intro: (n) => `Even dit${n}: rooka werkt niet meer met Strava. Strava staat niet toe dat een app met een AI-coach hun gegevens gebruikt. Daarom heb ik Strava ontkoppeld en de trainingen die daarvandaan kwamen verwijderd. Op Strava zelf is niets veranderd.\n\nJe fitheidscurve en punten kunnen nu lager zijn. Dat komt alleen door de ontbrekende geschiedenis, niet door je vorm.`,
    covered: (c) => `Je nieuwe trainingen blijven binnenkomen via **${c}**, dus je hoeft niets te doen.`,
    alone: (a) => `Koppel **${a}** via **Profiel → Koppelingen**, dan blijven je trainingen binnenkomen. Je kunt ze ook zelf invoeren.`,
    apple: "Apple Health haalt ook de laatste 14 dagen op.",
    fixTitle: "Een correctie van mij",
    fixBody: "Ik zei dat je Health Connect kon koppelen, maar dat heeft rooka nog niet.",
    fix: (n, a) => `Een correctie${n}: ik zei eerder dat je Health Connect kon koppelen. Dat klopte niet, rooka heeft dat nog niet. Sorry daarvoor!\n\nOp Android kun je **${a}** koppelen via **Profiel → Koppelingen**, of je trainingen zelf invoeren.`,
  },
  de: {
    title: "rooka und Strava",
    body: "rooka funktioniert nicht mehr mit Strava. Tippe hier, um zu sehen, was sich für dich ändert.",
    intro: (n) => `Kurz zur Info${n}: rooka funktioniert nicht mehr mit Strava. Strava erlaubt nicht, dass eine App mit KI-Coach seine Daten nutzt. Deshalb habe ich Strava getrennt und die Trainings entfernt, die von dort kamen. Bei Strava selbst hat sich nichts geändert.\n\nDeine Fitnesskurve und deine Punkte können jetzt niedriger sein. Das liegt nur an den fehlenden alten Trainings, nicht an deiner Form.`,
    covered: (c) => `Deine neuen Trainings kommen weiter über **${c}** an, du musst also nichts tun.`,
    alone: (a) => `Verbinde **${a}** unter **Profil → Verbindungen**, damit deine Trainings weiter ankommen. Du kannst sie auch selbst eintragen.`,
    apple: "Apple Health holt auch die letzten 14 Tage.",
    fixTitle: "Eine Korrektur von mir",
    fixBody: "Ich hatte dir Health Connect empfohlen, aber das gibt es in rooka noch nicht.",
    fix: (n, a) => `Eine Korrektur${n}: Ich hatte geschrieben, dass du Health Connect verbinden kannst. Das war falsch, rooka hat das noch nicht. Entschuldige!\n\nAuf Android kannst du **${a}** unter **Profil → Verbindungen** verbinden oder deine Trainings selbst eintragen.`,
  },
  es: {
    title: "rooka y Strava",
    body: "rooka ya no funciona con Strava. Toca para ver qué cambia para ti.",
    intro: (n) => `Un aviso${n}: rooka ya no funciona con Strava. Las normas de Strava no permiten que una app con un coach de IA use sus datos, así que he desconectado Strava y he eliminado los entrenamientos que venían de ahí. En Strava no ha cambiado nada.\n\nTu curva de forma y tus puntos pueden ser más bajos ahora. Es solo por el historial que falta, no por tu estado de forma.`,
    covered: (c) => `Tus nuevos entrenamientos siguen llegando por **${c}**, así que no tienes que hacer nada.`,
    alone: (a) => `Conecta **${a}** en **Perfil → Conexiones** para que tus entrenamientos sigan llegando. También puedes añadirlos a mano.`,
    apple: "Apple Health trae también los últimos 14 días.",
    fixTitle: "Una corrección",
    fixBody: "Te dije que podías conectar Health Connect, pero rooka todavía no lo tiene.",
    fix: (n, a) => `Una corrección${n}: te dije que podías conectar Health Connect. No era correcto, rooka todavía no lo tiene. ¡Perdona!\n\nEn Android puedes conectar **${a}** en **Perfil → Conexiones** o añadir tus entrenamientos a mano.`,
  },
  fr: {
    title: "rooka et Strava",
    body: "rooka ne fonctionne plus avec Strava. Touche pour voir ce qui change pour toi.",
    intro: (n) => `Une info${n} : rooka ne fonctionne plus avec Strava. Les règles de Strava n'autorisent pas une app avec un coach IA à utiliser ses données. J'ai donc déconnecté Strava et supprimé les séances qui en venaient. Sur Strava, rien n'a changé.\n\nTa courbe de forme et tes points peuvent être plus bas maintenant. C'est seulement l'historique qui manque, pas ta forme.`,
    covered: (c) => `Tes nouvelles séances continuent d'arriver via **${c}**, tu n'as donc rien à faire.`,
    alone: (a) => `Connecte **${a}** dans **Profil → Connexions** pour que tes séances continuent d'arriver. Tu peux aussi les ajouter à la main.`,
    apple: "Apple Health récupère aussi les 14 derniers jours.",
    fixTitle: "Une correction de ma part",
    fixBody: "Je t'ai dit de connecter Health Connect, mais rooka ne l'a pas encore.",
    fix: (n, a) => `Une correction${n} : je t'ai dit que tu pouvais connecter Health Connect. C'était faux, rooka ne l'a pas encore. Désolé !\n\nSur Android, tu peux connecter **${a}** dans **Profil → Connexions**, ou ajouter tes séances à la main.`,
  },
  pt: {
    title: "O rooka e o Strava",
    body: "O rooka já não funciona com o Strava. Toca para veres o que muda para ti.",
    intro: (n) => `Um aviso${n}: o rooka já não funciona com o Strava. As regras do Strava não permitem que uma app com um treinador de IA use os seus dados, por isso desliguei o Strava e removi os treinos que vinham de lá. No próprio Strava nada mudou.\n\nA tua curva de forma e os teus pontos podem estar mais baixos agora. É só o histórico que falta, não a tua forma.`,
    covered: (c) => `Os teus novos treinos continuam a chegar através de **${c}**, por isso não precisas de fazer nada.`,
    alone: (a) => `Liga **${a}** em **Perfil → Ligações** para os teus treinos continuarem a chegar. Também os podes registar à mão.`,
    apple: "O Apple Health traz também os últimos 14 dias.",
    fixTitle: "Uma correção minha",
    fixBody: "Disse-te para ligares o Health Connect, mas o rooka ainda não o tem.",
    fix: (n, a) => `Uma correção${n}: disse-te que podias ligar o Health Connect. Não estava certo, o rooka ainda não o tem. Desculpa!\n\nNo Android podes ligar **${a}** em **Perfil → Ligações** ou registar os teus treinos à mão.`,
  },
};

function stoppedMessage(u) {
  const lang = i18n.normalizeLang(u.language);
  const c = COPY[lang];
  const name = firstNameOf(u.username);
  const connected = buildConnectedNames(u, lang);
  const next = connected
    ? c.covered(connected)
    : [c.alone(alternativesForPlatform(u, lang)), u.android_device && !u.ios_device ? "" : c.apple].filter(Boolean).join(" ");
  return { title: c.title, body: c.body, chat: `${c.intro(name ? `, ${name}` : "")}\n\n${next}` };
}

function correctionMessage(u) {
  const lang = i18n.normalizeLang(u.language);
  const c = COPY[lang];
  const name = firstNameOf(u.username);
  return { title: c.fixTitle, body: c.fixBody, chat: c.fix(name ? `, ${name}` : "", alternativesForPlatform({ android_device: 1 }, lang)) };
}

const onPhone = (p) => `(u.app_platform = '${p}' OR EXISTS (SELECT 1 FROM push_tokens pt WHERE pt.user_id = u.id AND pt.device_type = '${p}'))`;
const got = `EXISTS (SELECT 1 FROM chat_history ch WHERE ch.user_id = u.id AND ch.role = 'coach' AND ch.payload_json = ?)`;
const ACCOUNT = `u.id, u.username, u.language, u.deleted_at, COALESCE(u.is_test_account, 0) AS is_test_account,
  EXISTS (SELECT 1 FROM garmin_tokens g WHERE g.user_id = u.id) AS garmin_connected,
  EXISTS (SELECT 1 FROM suunto_tokens s WHERE s.user_id = u.id) AS suunto_connected,
  (COALESCE(u.apple_health_connected, 0) = 1
    OR EXISTS (SELECT 1 FROM activities a WHERE a.user_id = u.id AND a.healthkit_workout_id IS NOT NULL)) AS apple_health_connected,
  ${onPhone("ios")} AS ios_device, ${onPhone("android")} AS android_device`;

async function stopStrava({ apply = false, message = true, push = true, pushFn, snapshotFn, log = console.log } = {}) {
  const accounts = await all(
    `SELECT ${ACCOUNT}, ${got} AS told,
            (COALESCE(u.strava_refresh_token, '') != '' OR EXISTS (SELECT 1 FROM strava_tokens st WHERE st.user_id = u.id)) AS connected
       FROM users u
      WHERE COALESCE(u.strava_refresh_token, '') != ''
         OR EXISTS (SELECT 1 FROM strava_tokens st WHERE st.user_id = u.id)
         OR EXISTS (SELECT 1 FROM activities a WHERE a.user_id = u.id AND a.strava_activity_id IS NOT NULL)
      ORDER BY u.id`,
    [STOPPED_MARKER],
  );
  const corrections = await all(
    `SELECT ${ACCOUNT} FROM users u
      WHERE u.deleted_at IS NULL AND COALESCE(u.is_test_account, 0) = 0 AND NOT ${got}
        AND EXISTS (SELECT 1 FROM chat_history ch WHERE ch.user_id = u.id AND ch.role = 'coach' AND ch.payload_json = ? AND ch.content LIKE '%Health Connect%')
      ORDER BY u.id`,
    [CORRECTED_MARKER, NOTICE_MARKER],
  );

  const total = { accounts: accounts.length, disconnected: 0, removed: 0, cleaned: 0, restored: 0, tests: 0, messages: 0, corrections: 0, failed: [] };
  if (apply && accounts.length) {
    const snapshot = await (snapshotFn || require("../services/backup").createSnapshot)("before_strava_stop");
    log(`Snapshot: ${snapshot.filename}\n`);
  }

  const deliver = async (u, msg, marker) => {
    log(`  Push: ${msg.title} — ${msg.body}\n  Chat: ${msg.chat.replace(/\n/g, "\n        ")}`);
    if (!apply) return;
    await run(`INSERT INTO chat_history (user_id, role, content, mood, payload_json) VALUES (?, 'coach', ?, 'curious', ?)`, [u.id, msg.chat, marker]);
    if (push) {
      await (pushFn || require("../services/pushNotificationService").sendPushToUser)(u.id, {
        title: msg.title,
        body: msg.body,
        data: { url: "/(tabs)/coach", type: "coach" },
      });
    }
  };

  for (const u of accounts) {
    const kind = u.deleted_at ? " (deleted account)" : u.is_test_account ? " (test account)" : "";
    log(`#${u.id} ${u.username}${kind}: Strava ${u.connected ? "connected" : "not connected"}`);
    try {
      const plan = await planRemoval(u.id);
      let line = { removed: plan.remove.length, cleaned: plan.clean.length, restored: plan.restore.length, tests: 0 };
      if (apply) {
        if (u.connected) {
          // Data goes even when Strava can't be reached; the connection is tried again next run.
          await endStravaAccess(u.id)
            .then(() => (total.disconnected += 1))
            .catch((e) => {
              total.failed.push(u.id);
              log(`  ⚠️ Not disconnected at Strava: ${e.message}`);
            });
        }
        line = await removeStravaData(u.id);
      }
      for (const k of ["removed", "cleaned", "restored", "tests"]) total[k] += line[k];
      log(`  ${apply ? "Done" : "Would do"}: ${line.removed} workouts deleted, ${line.cleaned} kept without their Strava parts, ${line.restored} hidden ones back`);
      if (message && !kind && !u.told) {
        await deliver(u, stoppedMessage(u), STOPPED_MARKER);
        total.messages += 1;
      }
    } catch (e) {
      total.failed.push(u.id);
      log(`  ❌ ${e.message}`);
    }
    log("");
  }

  if (message) {
    for (const u of corrections) {
      log(`#${u.id} ${u.username}: Health Connect correction`);
      await deliver(u, correctionMessage(u), CORRECTED_MARKER);
      total.corrections += 1;
      log("");
    }
  }

  log(`${apply ? "✅ DONE" : "🔍 PREVIEW, nothing was changed or sent"}`);
  log(`Accounts: ${total.accounts}${apply ? `, disconnected at Strava: ${total.disconnected}` : ""}`);
  log(`Workouts deleted: ${total.removed}   kept without Strava parts: ${total.cleaned}   hidden ones back: ${total.restored}`);
  log(`Messages: ${total.messages}   Health Connect corrections: ${total.corrections}`);
  if (total.failed.length) log(`⚠️ Not finished for: ${[...new Set(total.failed)].map((id) => `#${id}`).join(", ")}. Run this again later.`);
  if (!apply) log(`\nTo do it: node scripts/stop-strava.js --apply`);
  return total;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => !["--apply", "--no-message", "--no-push"].includes(a));
  if (unknown.length) {
    console.error(`Unknown option: ${unknown.join(" ")}`);
    process.exit(1);
  }
  // db.js adds its columns first; at the end the points totals are still being written.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  wait(1500)
    .then(() => stopStrava({ apply: args.includes("--apply"), message: !args.includes("--no-message"), push: !args.includes("--no-push") }))
    .then(async (total) => {
      await wait(2000);
      process.exit(total.failed.length ? 1 : 0);
    })
    .catch((e) => {
      console.error("❌", e.message);
      process.exit(1);
    });
}

module.exports = { stopStrava, stoppedMessage, correctionMessage, STOPPED_MARKER, CORRECTED_MARKER };
