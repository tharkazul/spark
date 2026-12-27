/**
 * The two messages around New Year 2027, written into the coach chat without any AI:
 *
 *   festive  – happy holidays plus the New Year's offer, for athletes without rooka+.
 *              Sent by hand: scripts/send-festive-message.js.
 *   new year – happy new year from the athlete's own coach, for everyone, when their own clock
 *              passes midnight on 1 January 2027 (cron in server.js). Athletes without rooka+
 *              also get the offer.
 *
 * The offer is only mentioned while NEW_YEAR_OFFER_LIVE=1 is in server/.env and until it ends,
 * so no message can promise a price the App Store and Google Play don't charge yet. No amount is
 * named: the stores show each athlete their own currency when the link opens the paywall.
 *
 * Pushes carry the greeting only. Apple doesn't allow advertising in a push without a separate
 * opt-in (App Review Guideline 4.5.4), so the offer is only in the chat.
 */
const db = require("./db");
const i18n = require("./i18n");
const { resolveCoachName } = require("./coachPersona");
const { userTimezone, zonedParts } = require("./timezone");

const NEW_YEAR_DAY = "2027-01-01";
// A server that was down at midnight still sends it in the morning, not in the afternoon.
const NEW_YEAR_LAST_HOUR = 10;
// The first and last place on earth to reach New Year, with that margin: outside this nobody is due.
const NEW_YEAR_FROM = Date.parse("2026-12-31T09:00:00Z");
const NEW_YEAR_TO = Date.parse("2027-01-02T00:00:00Z");
const OFFER_ENDS = Date.parse("2027-02-01T00:00:00+01:00");

const FESTIVE_MARKER = JSON.stringify({ type: "festive_2026" });
const NEW_YEAR_MARKER = JSON.stringify({ type: "new_year_2027" });

// Opens the paywall in every app version (MarkdownText.tsx).
const UPGRADE = "rooka://profile?subtab=account";

const COPY = {
  en: {
    festive: (hi) => `${hi("Hi")} The year is almost over, so I want to wish you happy holidays and a great end to the year 🎄 Enjoy the time with the people around you. A few easy days won't hurt your fitness.`,
    festivePush: { title: "Happy holidays! 🎄", body: "Your coach has a message for you." },
    offer: `And a New Year's offer: if you're new to rooka+, the monthly plan costs a lot less for the first 6 months. You can start until 31 January.\n\n[See the offer](${UPGRADE})`,
    newYear: {
      Benjamin: (hi) => `${hi("Happy new year")} 🎉 Thank you for training with me. I hope 2027 brings you good health, good sessions and a goal you're proud of. Sleep in first, we'll pick it up from there.`,
      Leon: (hi) => `${hi("Happy new year")} 🎉 Your yearly total is back to zero, and so is everyone else's. Fireworks don't count as intervals, I checked. Sleep well, 2027 starts when you wake up.`,
      Elyanna: (hi) => `${hi("Happy new year")} 🎉🥳 I'm so happy we get to do this year together! Be proud of everything you did in 2026. Enjoy tonight, and then let's make 2027 a beautiful one!`,
    },
    newYearPush: { title: "Happy new year! 🎉", body: "Your coach wishes you a great 2027." },
  },
  nl: {
    festive: (hi) => `${hi("Hoi")} Het jaar zit er bijna op, dus ik wens je fijne feestdagen en een mooi einde van het jaar 🎄 Geniet van de tijd met de mensen om je heen. Een paar rustige dagen kosten je geen conditie.`,
    festivePush: { title: "Fijne feestdagen! 🎄", body: "Je coach heeft een berichtje voor je." },
    offer: `En een nieuwjaarsactie: ben je nieuw bij rooka+, dan is het maandabonnement de eerste 6 maanden een stuk goedkoper. Je kunt instappen tot en met 31 januari.\n\n[Bekijk de actie](${UPGRADE})`,
    newYear: {
      Benjamin: (hi) => `${hi("Gelukkig nieuwjaar")} 🎉 Bedankt dat je met mij traint. Ik hoop dat 2027 je een goede gezondheid brengt, fijne trainingen en een doel waar je trots op bent. Slaap eerst lekker uit, daarna pakken we het weer op.`,
      Leon: (hi) => `${hi("Gelukkig nieuwjaar")} 🎉 Je jaartotaal staat weer op nul, net als dat van iedereen. Vuurwerk telt niet als interval, ik heb het nagekeken. Slaap lekker, 2027 begint als je wakker wordt.`,
      Elyanna: (hi) => `${hi("Gelukkig nieuwjaar")} 🎉🥳 Wat leuk dat we dit jaar samen gaan doen! Wees trots op alles wat je in 2026 hebt gedaan. Geniet van vannacht, en dan maken we er een prachtig 2027 van!`,
    },
    newYearPush: { title: "Gelukkig nieuwjaar! 🎉", body: "Je coach wenst je een mooi 2027." },
  },
  de: {
    festive: (hi) => `${hi("Hallo")} Das Jahr ist fast vorbei, deshalb wünsche ich dir schöne Feiertage und einen guten Jahresausklang 🎄 Genieß die Zeit mit den Menschen um dich herum. Ein paar ruhige Tage schaden deiner Fitness nicht.`,
    festivePush: { title: "Schöne Feiertage! 🎄", body: "Dein Coach hat eine Nachricht für dich." },
    offer: `Und ein Neujahrsangebot: Wenn du neu bei rooka+ bist, ist das Monatsabo in den ersten 6 Monaten deutlich günstiger. Einsteigen kannst du bis zum 31. Januar.\n\n[Angebot ansehen](${UPGRADE})`,
    newYear: {
      Benjamin: (hi) => `${hi("Frohes neues Jahr")} 🎉 Danke, dass du mit mir trainierst. Ich hoffe, 2027 bringt dir Gesundheit, gute Einheiten und ein Ziel, auf das du stolz bist. Schlaf erst mal aus, danach machen wir weiter.`,
      Leon: (hi) => `${hi("Frohes neues Jahr")} 🎉 Deine Jahressumme steht wieder auf null, wie bei allen anderen auch. Feuerwerk zählt nicht als Intervall, ich habe nachgesehen. Schlaf gut, 2027 beginnt, wenn du aufwachst.`,
      Elyanna: (hi) => `${hi("Frohes neues Jahr")} 🎉🥳 Ich freue mich so, dass wir dieses Jahr zusammen angehen! Sei stolz auf alles, was du 2026 geschafft hast. Genieß die Nacht, und dann machen wir 2027 richtig schön!`,
    },
    newYearPush: { title: "Frohes neues Jahr! 🎉", body: "Dein Coach wünscht dir ein tolles 2027." },
  },
  es: {
    festive: (hi) => `${hi("Hola", "¡")} El año está a punto de terminar, así que te deseo felices fiestas y un buen final de año 🎄 Disfruta del tiempo con los tuyos. Unos días tranquilos no te harán perder la forma.`,
    festivePush: { title: "¡Felices fiestas! 🎄", body: "Tu coach tiene un mensaje para ti." },
    offer: `Y una oferta de Año Nuevo: si es tu primera vez en rooka+, el plan mensual te sale mucho más barato durante los primeros 6 meses. Puedes empezar hasta el 31 de enero.\n\n[Ver la oferta](${UPGRADE})`,
    newYear: {
      Benjamin: (hi) => `${hi("Feliz año nuevo", "¡")} 🎉 Gracias por entrenar conmigo. Espero que 2027 te traiga salud, buenos entrenamientos y un objetivo del que sentirte orgulloso o orgullosa. Primero descansa bien, y luego seguimos.`,
      Leon: (hi) => `${hi("Feliz año nuevo", "¡")} 🎉 Tu total anual vuelve a cero, como el de todo el mundo. Los fuegos artificiales no cuentan como intervalos, lo he comprobado. Que duermas bien: 2027 empieza cuando te despiertes.`,
      Elyanna: (hi) => `${hi("Feliz año nuevo", "¡")} 🎉🥳 ¡Qué ilusión compartir este año contigo! Todo lo que hiciste en 2026 tiene mucho mérito. Disfruta de esta noche, ¡y luego a por un 2027 precioso!`,
    },
    newYearPush: { title: "¡Feliz año nuevo! 🎉", body: "Tu coach te desea un gran 2027." },
  },
  fr: {
    festive: (hi) => `${hi("Salut", "", " !")} L'année touche à sa fin, alors je te souhaite de belles fêtes et une très bonne fin d'année 🎄 Profite du temps avec tes proches. Quelques jours tranquilles ne feront pas baisser ta forme.`,
    festivePush: { title: "Belles fêtes ! 🎄", body: "Ton coach a un message pour toi." },
    offer: `Et une offre du Nouvel An : si tu découvres rooka+, l'abonnement mensuel coûte beaucoup moins cher pendant les 6 premiers mois. Tu peux commencer jusqu'au 31 janvier.\n\n[Voir l'offre](${UPGRADE})`,
    newYear: {
      Benjamin: (hi) => `${hi("Bonne année", "", " !")} 🎉 Merci de t'entraîner avec moi. J'espère que 2027 t'apportera la santé, de bonnes séances et un objectif dont tu seras fier ou fière. Dors bien d'abord, on reprend ensuite.`,
      Leon: (hi) => `${hi("Bonne année", "", " !")} 🎉 Ton total de l'année est remis à zéro, comme celui de tout le monde. Les feux d'artifice ne comptent pas comme des fractionnés, j'ai vérifié. Dors bien, 2027 commence à ton réveil.`,
      Elyanna: (hi) => `${hi("Bonne année", "", " !")} 🎉🥳 Je suis trop contente qu'on vive cette année ensemble ! Bravo pour tout ce que tu as fait en 2026. Profite de cette nuit, et ensuite on fait de 2027 une très belle année !`,
    },
    newYearPush: { title: "Bonne année ! 🎉", body: "Ton coach te souhaite une belle année 2027." },
  },
  pt: {
    festive: (hi) => `${hi("Olá")} O ano está quase a acabar, por isso desejo-te boas festas e um ótimo final de ano 🎄 Aproveita o tempo com quem está à tua volta. Uns dias calmos não te fazem perder a forma.`,
    festivePush: { title: "Boas festas! 🎄", body: "O teu coach tem uma mensagem para ti." },
    offer: `E uma oferta de Ano Novo: se é a tua primeira vez no rooka+, o plano mensal fica muito mais barato durante os primeiros 6 meses. Podes começar até 31 de janeiro.\n\n[Ver a oferta](${UPGRADE})`,
    newYear: {
      Benjamin: (hi) => `${hi("Feliz ano novo")} 🎉 Obrigado por treinares comigo. Espero que 2027 te traga saúde, bons treinos e um objetivo que te encha de orgulho. Primeiro dorme bem, depois continuamos.`,
      Leon: (hi) => `${hi("Feliz ano novo")} 🎉 O teu total anual voltou a zero, tal como o de toda a gente. O fogo de artifício não conta como intervalos, já confirmei. Dorme bem, 2027 começa quando acordares.`,
      Elyanna: (hi) => `${hi("Feliz ano novo")} 🎉🥳 Estou tão contente por fazermos este ano juntos! Tudo o que fizeste em 2026 merece orgulho. Aproveita a noite, e depois vamos fazer de 2027 um ano lindo!`,
    },
    newYearPush: { title: "Feliz ano novo! 🎉", body: "O teu coach deseja-te um ótimo 2027." },
  },
};

const all = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (e, rows) => (e ? reject(e) : resolve(rows || []))));
const run = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, function (e) { return e ? reject(e) : resolve(this); }));

/** A name only when the username looks like one: "Sanne Smit" -> "Sanne", "kim-8888" -> none. */
function greetingName(username) {
  const first = String(username || "").trim().split(/\s+/)[0];
  return /^\p{L}{2,20}$/u.test(first) ? first[0].toUpperCase() + first.slice(1) : "";
}

const greeter = (username) => {
  const name = greetingName(username);
  return (words, open = "", close = "!") => `${open}${words}${name ? ` ${name}` : ""}${close}`;
};

const isFree = (user) => (user.subscription_tier || "free") === "free" && user.role !== "admin";

function offerIsLive(now = Date.now()) {
  return process.env.NEW_YEAR_OFFER_LIVE === "1" && now < OFFER_ENDS;
}

/** { chat, push } for one athlete. */
function buildMessage(kind, user, { offer = false } = {}) {
  const copy = COPY[i18n.normalizeLang(user.language)] || COPY.en;
  const hi = greeter(user.username);
  let chat;
  if (kind === "festive") {
    chat = copy.festive(hi);
  } else {
    // A custom coach has its own name but no lines of its own.
    chat = (copy.newYear[resolveCoachName(user)] || copy.newYear.Benjamin)(hi);
  }
  if (offer && isFree(user)) chat += `\n\n${copy.offer}`;
  return { chat, push: kind === "festive" ? copy.festivePush : copy.newYearPush };
}

const RECIPIENT_COLUMNS = `u.id, u.username, u.language, u.timezone, u.role, u.subscription_tier, u.coach_tone, u.coach_name`;

/** Live athletes who don't have the message with this marker yet. */
function recipients(marker, { where = "1 = 1", params = [], includeTest = false } = {}) {
  return all(
    `SELECT ${RECIPIENT_COLUMNS}, (SELECT COUNT(*) FROM push_tokens pt WHERE pt.user_id = u.id) AS push_devices
       FROM users u
      WHERE u.deleted_at IS NULL
        ${includeTest ? "" : "AND COALESCE(u.is_test_account, 0) = 0"}
        AND NOT EXISTS (SELECT 1 FROM chat_history ch WHERE ch.user_id = u.id AND ch.role = 'coach' AND ch.payload_json = ?)
        AND ${where}
      ORDER BY u.id`,
    [marker, ...params],
  );
}

/** Saves the message once per athlete and marker, then pushes. False when they already had it. */
async function deliver(user, message, marker, { pushFn, sound } = {}) {
  const saved = await run(
    `INSERT INTO chat_history (user_id, role, content, mood, payload_json)
     SELECT ?, 'coach', ?, 'hype', ?
      WHERE NOT EXISTS (SELECT 1 FROM chat_history WHERE user_id = ? AND role = 'coach' AND payload_json = ?)`,
    [user.id, message.chat, marker, user.id, marker],
  );
  if (!saved.changes) return false;
  require("./sse").sendSSEEvent(user.id, "unread_message", { message: message.chat, mood: "hype" });
  const push = pushFn || require("./pushNotificationService").sendPushToUser;
  await Promise.resolve(
    push(user.id, { ...message.push, data: { url: "/(tabs)/coach", type: "coach" }, badge: 1, sound }),
  ).catch((e) => console.error(`[Seasonal] push to user ${user.id} failed:`, e.message));
  return true;
}

const isNewYearFor = (user, now) => {
  const local = zonedParts(new Date(now), userTimezone(user));
  return local.day === NEW_YEAR_DAY && local.hour < NEW_YEAR_LAST_HOUR;
};

let newYearRunning = false;

/** Every 5 minutes: athletes whose own clock has just passed midnight on 1 January. */
async function sendDueNewYearMessages({ now = Date.now(), pushFn } = {}) {
  if (now < NEW_YEAR_FROM || now > NEW_YEAR_TO || newYearRunning) return 0;
  newYearRunning = true;
  let sent = 0;
  try {
    const due = (await recipients(NEW_YEAR_MARKER)).filter((u) => isNewYearFor(u, now));
    for (const user of due) {
      try {
        const message = buildMessage("newYear", user, { offer: offerIsLive(now) });
        // Midnight: the push arrives without a sound, so it wakes nobody.
        if (await deliver(user, message, NEW_YEAR_MARKER, { pushFn, sound: null })) sent += 1;
      } catch (e) {
        console.error(`[Seasonal] new year message for user ${user.id} failed:`, e.message);
      }
    }
    if (sent) console.log(`[Seasonal] Happy new year sent to ${sent} athlete(s).`);
  } finally {
    newYearRunning = false;
  }
  return sent;
}

module.exports = {
  COPY,
  FESTIVE_MARKER,
  NEW_YEAR_MARKER,
  UPGRADE,
  greetingName,
  isFree,
  offerIsLive,
  buildMessage,
  recipients,
  deliver,
  sendDueNewYearMessages,
};
