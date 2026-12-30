const nodemailer = require("nodemailer");
const path = require("path");
const fs = require("fs");

function getTransporter() {
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = parseInt(process.env.SMTP_PORT || "465", 10);
  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const user = process.env.SMTP_USER;
  const pass = (process.env.SMTP_PASS || "").replace(/\s+/g, "");

  if (!user || !pass) {
    console.warn("⚠️ SMTP credentials not fully configured in environment.");
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user,
      pass,
    },
    // nodemailer waits up to 2 min to connect and 10 min on an idle socket by default
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
}

/**
 * Verifies the connection configuration with SMTP server
 */
async function verifyEmailConnection() {
  const transporter = getTransporter();
  return transporter.verify();
}

/**
 * Sends a branded password reset email with a 6-digit OTP code using rooka's orange brand identity
 */
/**
 * A 6-digit code by email. `purpose` picks the texts: reset, delete or verify. `accounts`
 * ([{ username, code }]) is for a reset when several accounts share the address: a code for each.
 */
async function sendPasswordResetEmail({ toEmail, username, resetCode, language, purpose = "reset", accounts = [] }) {
  const { t: translate, normalizeLang } = require("./i18n");
  const t = (l, key, params) =>
    translate(l, purpose === "reset" ? key : key.replace(/^email\.reset(?!Expires)/, `email.${purpose}`), params);
  const lang = normalizeLang(language);
  const transporter = getTransporter();
  const from = process.env.EMAIL_FROM || `rooka <${process.env.SMTP_USER || "no-reply@rooka.io"}>`;
  const athleteName = username ? username : t(lang, "common.athlete");
  const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nameHtml = `<strong style="color: #F5F5F7;">${escapeHtml(athleteName)}</strong>`;

  const several = accounts.length > 1;
  const severalNote = several ? t(lang, "email.severalAccounts", { count: accounts.length }) : "";
  const codeRows = several ? accounts : [{ code: resetCode }];

  // Check for local logo asset
  const logoPath = path.join(__dirname, "../public/logo-mark.png");
  const hasLocalLogo = fs.existsSync(logoPath);

  const attachments = [];
  if (hasLocalLogo) {
    attachments.push({
      filename: "logo-mark.png",
      path: logoPath,
      cid: "rooka-logo-mark",
    });
  }

  const mailOptions = {
    from,
    to: toEmail,
    subject: several ? t(lang, "email.resetHtmlTitle") : t(lang, "email.resetSubject", { code: resetCode }),
    text:
      t(lang, "email.resetText", { name: athleteName, code: several ? accounts.map((a) => `\n${a.username}: ${a.code}`).join("") : resetCode }) +
      (several ? `\n\n${severalNote}` : ""),
    attachments,
    html: `
      <!DOCTYPE html>
      <html lang="${lang}">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>${t(lang, "email.resetHtmlTitle")}</title>
        </head>
        <body style="margin: 0; padding: 0; background-color: #17171A; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #F5F5F7;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #17171A; padding: 40px 16px;">
            <tr>
              <td align="center">
                <table role="presentation" width="100%" style="max-width: 480px; background-color: #212226; border-radius: 24px; border: 1px solid #2D2E33; padding: 36px 28px; text-align: left; box-shadow: 0 10px 30px rgba(0,0,0,0.3);">
                  
                  <!-- Logo / Header -->
                  <tr>
                    <td align="center" style="padding-bottom: 24px;">
                      <div style="display: inline-block; width: 64px; height: 64px; border-radius: 16px; overflow: hidden; background-color: #FFFFFF; border: 1px solid #2D2E33; box-shadow: 0 4px 16px rgba(255, 95, 59, 0.15); line-height: 0;">
                        ${
                          hasLocalLogo
                            ? `<img src="cid:rooka-logo-mark" alt="rooka" width="64" height="64" style="display: block; width: 64px; height: 64px; object-fit: contain;" />`
                            : `<img src="https://api.rooka.io/logo-mark.png" alt="rooka" width="64" height="64" style="display: block; width: 64px; height: 64px; object-fit: contain;" />`
                        }
                      </div>
                      <h1 style="margin: 12px 0 0 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px; color: #F5F5F7;">rooka</h1>
                    </td>
                  </tr>

                  <!-- Main Message -->
                  <tr>
                    <td style="padding-bottom: 20px;">
                      <h2 style="margin: 0 0 8px 0; font-size: 18px; font-weight: 700; color: #F5F5F7;">${t(lang, "email.resetHeading")}</h2>
                      <p style="margin: 0; font-size: 14px; line-height: 22px; color: #9A9AA2;">
                        ${escapeHtml(t(lang, "email.resetIntro", { name: "__NAME__" })).replace("__NAME__", nameHtml)}
                      </p>
                      ${several ? `<p style="margin: 12px 0 0 0; font-size: 14px; line-height: 22px; color: #9A9AA2;">${escapeHtml(severalNote)}</p>` : ""}
                    </td>
                  </tr>

                  <!-- OTP Code Box with rooka Orange Brand Accent -->
                  ${codeRows.map((row) => `
                  <tr>
                    <td align="center" style="padding: 12px 0 24px 0;">
                      ${row.username ? `<p style="margin: 0 0 8px 0; font-size: 14px; font-weight: 700; color: #F5F5F7;">${escapeHtml(row.username)}</p>` : ""}
                      <div style="background-color: #17171A; border: 1.5px solid #FF5F3B; border-radius: 16px; padding: 18px 24px; display: inline-block; box-shadow: 0 0 24px rgba(255, 95, 59, 0.15);">
                        <span style="font-size: 34px; font-weight: 800; letter-spacing: 8px; color: #FF5F3B; font-family: 'SF Mono', Consolas, Monaco, monospace; display: block; margin-left: 8px;">
                          ${row.code}
                        </span>
                      </div>
                    </td>
                  </tr>`).join("")}

                  <!-- Expiration notice -->
                  <tr>
                    <td style="padding-bottom: 24px;">
                      <p style="margin: 0; font-size: 13px; color: #9A9AA2; text-align: center;">
                        ⏳ ${escapeHtml(t(lang, "email.resetExpires", { mins: "__MINS__" })).replace("__MINS__", `<strong style="color: #FF6B45;">${t(lang, "email.fifteenMinutes")}</strong>`)}
                      </p>
                    </td>
                  </tr>

                  <!-- Divider -->
                  <tr>
                    <td style="border-top: 1px solid #2D2E33; padding-top: 20px;">
                      <p style="margin: 0; font-size: 12px; line-height: 18px; color: #6F6F79;">
                        ${t(lang, "email.resetIgnore")}
                      </p>
                    </td>
                  </tr>

                  <!-- Footer -->
                  <tr>
                    <td style="padding-top: 24px; text-align: center;">
                      <p style="margin: 0; font-size: 12px; color: #6F6F79;">
                        © ${new Date().getFullYear()} rooka Endurance HQ. ${t(lang, "email.rightsReserved")}
                      </p>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>
    `,
  };

  const info = await transporter.sendMail(mailOptions);
  return info;
}

/**
 * Sends a notification email to rutger@rooka.io whenever a new TestFlight inquiry is submitted
 */
async function sendWaitlistNotificationEmail({ email, notes }) {
  try {
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    if (!user || !pass) {
      return null;
    }
    const transporter = getTransporter();
    const from = process.env.EMAIL_FROM || `rooka System <${user}>`;
    const cleanSubjEmail = String(email || "").replace(/[\r\n]+/g, " ").trim();
    const esc = (s) =>
      String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    const mailOptions = {
      from,
      to: "rutger@rooka.io",
      replyTo: cleanSubjEmail,
      subject: `[rooka Waitlist] New TestFlight Beta Inquiry: ${cleanSubjEmail}`,
      text: `A new inquiry was received on rooka.io!\n\nEmail: ${cleanSubjEmail}\nNotes: ${notes || "None"}\nTimestamp: ${new Date().toISOString()}\n`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 24px; background: #17171A; color: #F5F5F7; border-radius: 12px; border: 1px solid #2D2E33;">
          <h2 style="color: #FF5F3B; margin-top: 0;">New rooka TestFlight Beta Inquiry</h2>
          <p><strong>Applicant Email:</strong> <a href="mailto:${encodeURIComponent(cleanSubjEmail)}" style="color: #38BDF8;">${esc(cleanSubjEmail)}</a></p>
          <p><strong>Notes:</strong> ${esc(notes || "Website TestFlight Request")}</p>
          <p><strong>Timestamp:</strong> ${esc(new Date().toLocaleString())}</p>
        </div>
      `,
    };
    return await transporter.sendMail(mailOptions);
  } catch (err) {
    console.warn("Failed to send waitlist notification email:", err.message);
    return null;
  }
}

/**
 * Sends athlete feedback from the chat to rutger@rooka.io, with any images the
 * athlete attached. Reply goes straight to the athlete. Throws on failure.
 */
async function sendFeedbackEmail({ feedbackId, athlete, message, imagePaths, meta }) {
  const transporter = getTransporter();
  const from = process.env.EMAIL_FROM || `rooka System <${process.env.SMTP_USER}>`;
  const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const name = athlete.username || athlete.email || `user ${athlete.id}`;
  const preview = (message || "(image only)").replace(/\s+/g, " ").slice(0, 60);
  const details = [
    ["Athlete", `${name} (id ${athlete.id})`],
    ["Email", athlete.email || "unknown"],
    ["Tier", athlete.subscription_tier || "free"],
    ["Language", athlete.language || "en"],
    ["App", [meta.platform, meta.osVersion && `OS ${meta.osVersion}`, meta.appVersion && `v${meta.appVersion}`].filter(Boolean).join(" · ") || "unknown"],
    ["Feedback #", String(feedbackId)],
  ];

  return transporter.sendMail({
    from,
    to: "rutger@rooka.io",
    replyTo: athlete.email || undefined,
    subject: `[rooka Feedback] ${name}: ${preview}`,
    text: `${message || "(image only)"}\n\n${details.map(([k, v]) => `${k}: ${v}`).join("\n")}\n`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 24px; background: #17171A; color: #F5F5F7; border-radius: 12px; border: 1px solid #2D2E33;">
        <h2 style="color: #FF5F3B; margin-top: 0;">Feedback from ${escapeHtml(name)}</h2>
        <p style="white-space: pre-wrap; font-size: 15px; line-height: 22px;">${escapeHtml(message || "(image only)")}</p>
        <table style="font-size: 13px; color: #9A9AA2; border-top: 1px solid #2D2E33; padding-top: 12px; margin-top: 16px;">
          ${details.map(([k, v]) => `<tr><td style="padding-right: 12px;">${k}</td><td style="color: #F5F5F7;">${escapeHtml(v)}</td></tr>`).join("")}
        </table>
      </div>
    `,
    attachments: imagePaths.map((p, i) => ({ filename: `feedback-${feedbackId}-${i + 1}${path.extname(p)}`, path: p })),
  });
}

// A ready-to-forward reply for the athlete, in their language.
const DATA_EXPORT_REPLY = {
  en: (n) => `Hi ${n},\n\nYou asked for a copy of your data in the app. Attached is a zip with everything rooka stores about you (profile, workouts, plan, coach chat, health data and the photos you uploaded), in JSON so you can use it elsewhere too. README.txt explains each part.\n\nFor security, passwords and the access keys of connected services are not included.\n\nIf you'd like anything corrected or deleted, or have any questions, just reply to this email.\n\nBest,\nRutger, rooka`,
  nl: (n) => `Hoi ${n},\n\nJe vroeg in de app om een kopie van je gegevens. In de bijlage zit een zip met alles wat rooka over je bewaart (profiel, trainingen, schema, coachchat, gezondheidsdata en de foto's die je uploadde), in JSON zodat je het ook elders kunt gebruiken. README.txt legt uit wat waar staat.\n\nWachtwoorden en toegangssleutels van gekoppelde diensten zitten er om veiligheidsredenen niet in.\n\nWil je iets laten aanpassen of verwijderen, of heb je een vraag? Antwoord gewoon op deze mail.\n\nGroet,\nRutger, rooka`,
  de: (n) => `Hallo ${n},\n\nDu hast in der App eine Kopie deiner Daten angefordert. Im Anhang ist ein Zip mit allem, was rooka über dich speichert (Profil, Trainings, Plan, Coach-Chat, Gesundheitsdaten und die Fotos, die du hochgeladen hast), als JSON, damit du es auch anderswo nutzen kannst. README.txt erklärt die einzelnen Teile.\n\nPasswörter und Zugangsschlüssel verbundener Dienste sind aus Sicherheitsgründen nicht enthalten.\n\nWenn wir etwas korrigieren oder löschen sollen oder du Fragen hast, antworte einfach auf diese E-Mail.\n\nViele Grüße\nRutger, rooka`,
  es: (n) => `Hola ${n},\n\nPediste una copia de tus datos desde la app. Te adjunto un zip con todo lo que rooka guarda sobre ti (perfil, entrenamientos, plan, chat con el coach, datos de salud y las fotos que subiste), en formato JSON para que también puedas usarlo en otros servicios. El archivo README.txt explica qué hay en cada parte.\n\nPor seguridad no incluimos contraseñas ni claves de acceso de los servicios conectados.\n\nSi quieres que corrijamos o borremos algo, o tienes cualquier pregunta, responde a este correo.\n\nUn saludo,\nRutger, rooka`,
  fr: (n) => `Bonjour ${n},\n\nTu as demandé une copie de tes données dans l'app. Tu trouveras en pièce jointe un zip avec tout ce que rooka conserve sur toi (profil, séances, programme, chat avec le coach, données de santé et les photos que tu as envoyées), en JSON pour pouvoir aussi l'utiliser ailleurs. Le fichier README.txt explique chaque partie.\n\nPour des raisons de sécurité, les mots de passe et les clés d'accès des services connectés ne sont pas inclus.\n\nSi tu veux qu'on corrige ou supprime quelque chose, ou si tu as une question, réponds simplement à cet e-mail.\n\nÀ bientôt,\nRutger, rooka`,
  pt: (n) => `Olá ${n},\n\nPediste uma cópia dos teus dados na app. Em anexo vai um zip com tudo o que o rooka guarda sobre ti (perfil, treinos, plano, chat com o coach, dados de saúde e as fotos que enviaste), em JSON para também o poderes usar noutros serviços. O ficheiro README.txt explica cada parte.\n\nPor segurança, não incluímos palavras-passe nem chaves de acesso dos serviços ligados.\n\nSe quiseres que corrijamos ou apaguemos alguma coisa, ou tiveres alguma dúvida, responde a este email.\n\nUm abraço,\nRutger, rooka`,
};

/** Above this the zip isn't attached (Gmail's limit is 25 MB including encoding overhead). */
const DATA_EXPORT_ATTACH_LIMIT = 18 * 1024 * 1024;

/**
 * An athlete tapped "Export data": tells rutger@rooka.io, with the export zip attached and a
 * reply to forward from privacy@rooka.io to the athlete's own address. Throws on failure.
 */
async function sendDataRequestEmail({ athlete, zipPath, sizeBytes, counts, photos }) {
  const transporter = getTransporter();
  const from = process.env.EMAIL_FROM || `rooka System <${process.env.SMTP_USER}>`;
  const name = athlete.username || `user ${athlete.id}`;
  const firstName = String(athlete.username || "").trim().split(/\s+/)[0] || "";
  const lang = String(athlete.language || "en").slice(0, 2);
  const attach = zipPath && sizeBytes <= DATA_EXPORT_ATTACH_LIMIT;
  const deadline = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const sizeMb = ((sizeBytes || 0) / 1024 / 1024).toFixed(1);

  const text = [
    `${name} (id ${athlete.id}) asked for a copy of their data in the app (GDPR). Answer by ${deadline}.`,
    "",
    `Send it to the address on their account, and only that one: ${athlete.email || "NO EMAIL ON FILE: ask them in the chat first"}`,
    athlete.email && athlete.email_unverified ? "They never confirmed this address, so check with them in the app that it's theirs before you send anything." : "",
    `Language: ${athlete.language || "en"}`,
    zipPath
      ? `Export: ${Object.entries(counts || {}).map(([k, v]) => `${k} ${v}`).join(", ")}; ${photos || 0} photos; ${sizeMb} MB.`
      : "The export failed: run node scripts/export-user-data.js --user " + athlete.id + " on the server.",
    attach
      ? "The zip is attached. Forward it with the reply below, then delete it from your mailbox and downloads."
      : zipPath
        ? `Too big to attach (${sizeMb} MB). Fetch it from the server: ${zipPath} and share it through Google Drive with only their address.`
        : "",
    "",
    "---- Reply to forward ----",
    "",
    (DATA_EXPORT_REPLY[lang] || DATA_EXPORT_REPLY.en)(firstName),
  ].join("\n");

  return transporter.sendMail({
    from,
    to: "rutger@rooka.io",
    subject: `[rooka Data request] ${name} (id ${athlete.id}), answer by ${deadline}`,
    text,
    attachments: attach ? [{ filename: require("path").basename(zipPath), path: zipPath }] : [],
  });
}

/** Tells rutger@rooka.io that Google refuses AI requests over the spending cap (services/aiCapAlert.js). */
async function sendAiCapEmail({ keys, answeredBy }) {
  const transporter = getTransporter();
  const from = process.env.EMAIL_FROM || `rooka System <${process.env.SMTP_USER}>`;
  const when = new Date().toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", dateStyle: "medium", timeStyle: "short" });
  return transporter.sendMail({
    from,
    to: "rutger@rooka.io",
    subject: answeredBy ? "[rooka AI] Spending cap reached, running on the backup" : "[rooka AI] Spending cap reached, the coach is down",
    text: [
      answeredBy
        ? `Google refused an AI request because the monthly spending cap is reached. A backup answered (${answeredBy}), so athletes don't notice yet.`
        : "Google refused an AI request because the monthly spending cap is reached, and no backup could answer. Athletes now see that rooka is catching their breath: no coach replies and no new plans.",
      "",
      `Time: ${when} (Amsterdam)`,
      `Refused: ${keys.join(", ")}`,
      "",
      "Raise the cap or check the spend: https://aistudio.google.com/spend",
      "",
      "You get this at most once a day for as long as it lasts.",
    ].join("\n"),
  });
}

module.exports = {
  sendAiCapEmail,
  sendDataRequestEmail,
  getTransporter,
  verifyEmailConnection,
  sendPasswordResetEmail,
  sendWaitlistNotificationEmail,
  sendFeedbackEmail,
};
