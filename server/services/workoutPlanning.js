const db = require("./db");
const { mentionsRide } = require("./rideText");
const { SWIM_STEP_RULE } = require("./swimTerms");
const { hasAiConsent } = require("./aiConsent");
const { resolveCoachName, PLAIN_LANGUAGE_RULE } = require("./coachPersona");
const { generateWithFallback } = require("./ai");
const { sendSSEEvent } = require("./sse");
const { sendPushToUser } = require("./pushNotificationService");
const i18n = require("./i18n");
const { planDayTargetRooka, sportDensityMultiplier } = require("./zones");
const muscleLoad = require("./muscleLoad");
const { STRENGTH_RULE, STRENGTH_EXAMPLE_STEPS, STRENGTH_EXAMPLE_DETAILS } = require("./strengthTraining");
const trainingMethods = require("./trainingMethods");
const { getUserMacroPhase } = require("./utils");
const { getUserGoalPromptContext } = require("./goalPromptContext");
const { formatHrZonesForPrompt, formatPaceZonesForPrompt } = require("./athleteZones");
const constraintsService = require("./athleteConstraints");
const seasonPlan = require("./seasonPlan");
const coachingTopics = require("./coachingTopics");
const raceDayWorkout = require("./raceDayWorkout");
const clubSport = require("./clubSport");
const weekReconcile = require("./weekReconcile");

/** Per-attempt AI limit for planning a week (the default 90 s is for chat-sized calls). */
const PLANNER_TIMEOUT_MS = 180000;

/**
 * Calculates the exact 7 consecutive dates (YYYY-MM-DD) from Monday to Sunday
 * for the upcoming week in the Europe/Amsterdam timezone.
 *
 * If today is Sunday, upcoming Monday is tomorrow (+1 day).
 * If today is Monday, upcoming Monday is next week (+7 days).
 */
function getUpcomingWeekMonToSun(baseDate = new Date()) {
  const amsDateStr = new Date(baseDate).toLocaleDateString("en-CA", {
    timeZone: "Europe/Amsterdam",
  });
  const [year, month, day] = amsDateStr.split("-").map(Number);
  const amsDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const dayOfWeek = amsDate.getUTCDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday

  // Days until upcoming Monday:
  // Sunday (0) -> +1 day
  // Monday (1) -> +7 days
  // Tuesday (2) -> +6 days, etc.
  const daysUntilMonday = (8 - dayOfWeek) % 7 || 7;

  const monday = new Date(amsDate);
  monday.setUTCDate(amsDate.getUTCDate() + daysUntilMonday);

  const dates = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    dates.push(d.toISOString().slice(0, 10));
  }

  return {
    mondayStr: dates[0],
    sundayStr: dates[6],
    dates,
  };
}

/**
 * Calculates the exact 7 consecutive dates (YYYY-MM-DD) from Monday to Sunday
 * for the current week in the Europe/Amsterdam timezone.
 */
function getCurrentWeekMonToSun(baseDate = new Date()) {
  const amsDateStr = new Date(baseDate).toLocaleDateString("en-CA", {
    timeZone: "Europe/Amsterdam",
  });
  const [year, month, day] = amsDateStr.split("-").map(Number);
  const amsDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const dayOfWeek = amsDate.getUTCDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const monday = new Date(amsDate);
  monday.setUTCDate(amsDate.getUTCDate() + diffToMonday);

  const dates = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    dates.push(d.toISOString().slice(0, 10));
  }

  return {
    mondayStr: dates[0],
    sundayStr: dates[6],
    dates,
  };
}

/**
 * Computes current CTL, ATL, and TSB from historical activities
 * using the standard exponential moving average constants (42-day & 7-day).
 */
function calculateUserFitnessMetrics(userId) {
  return new Promise((resolve) => {
    db.all(
      `SELECT start_date, COALESCE(rooka_score, tss, 0) as score 
       FROM activities 
       WHERE user_id = ? 
       ORDER BY start_date ASC`,
      [userId],
      (err, rows) => {
        if (err || !rows || rows.length === 0) {
          return resolve({ ctl: 0, atl: 0, tsb: 0 });
        }

        const tssMap = {};
        let earliestDateStr = null;
        rows.forEach((r) => {
          if (!r.start_date) return;
          const dStr = r.start_date.substring(0, 10);
          if (!earliestDateStr) earliestDateStr = dStr;
          tssMap[dStr] = (tssMap[dStr] || 0) + (Number(r.score) || 0);
        });

        if (!earliestDateStr) {
          return resolve({ ctl: 0, atl: 0, tsb: 0 });
        }

        let ctl = 0;
        let atl = 0;
        let currentDate = new Date(earliestDateStr);
        const today = new Date();
        currentDate.setUTCHours(0, 0, 0, 0);
        today.setUTCHours(0, 0, 0, 0);

        while (currentDate <= today) {
          const dStr = currentDate.toISOString().split("T")[0];
          const dailyTss = tssMap[dStr] || 0;
          ctl = ctl + (dailyTss - ctl) * (1 - Math.exp(-1 / 42));
          atl = atl + (dailyTss - atl) * (1 - Math.exp(-1 / 7));
          currentDate.setUTCDate(currentDate.getUTCDate() + 1);
        }

        const tsb = ctl - atl;
        resolve({
          ctl: Math.round(ctl * 10) / 10,
          atl: Math.round(atl * 10) / 10,
          tsb: Math.round(tsb * 10) / 10,
        });
      }
    );
  });
}

/**
 * Builds a fallback 7-day plan if the LLM output is unavailable or unparseable.
 */
// Localized copy for the rule-based fallback / template week: [description, details] per day.
const FALLBACK_PLAN_TEXT = {
  en: [
    ['Aerobic Base Foundation', 'Steady conversational pace endurance training (Zone 2).'],
    ['Core & Kinetic Chain Strength', 'Focus on hip stability, core activation, and postural control.'],
    ['Active Recovery & Mobility', 'Gentle walking, hydration, and muscle tissue recovery.'],
    ['Threshold Tempo Intervals', 'Controlled threshold intervals with full recoveries.'],
    ['Rest & Tissue Adaptation', 'Prioritize deep sleep and restorative nutrition before the weekend.'],
    ['Long Aerobic Progression', 'Steady distance building aerobic capacity and pacing discipline.'],
    ['Weekly Reflection & Rest', 'Light mobility, foam rolling, and preparing for the upcoming week.'],
  ],
  nl: [
    ['Aerobe Basisduur', 'Rustige duurtraining op praattempo (Zone 2).'],
    ['Core & Spierversterking', 'Focus op heupstabiliteit, core en neuromusculaire controle.'],
    ['Hersteldag & Mobiliteit', 'Lichte wandeling, hydratatie en spierherstel.'],
    ['Tempo Interval Training', 'Progressieve intervallen rond je lactaatdrempel, met volledig herstel.'],
    ['Volledige Rustdag', 'Voldoende slaap en herstel ter voorbereiding op het weekend.'],
    ['Lange Duurtraining', 'Gestage lange afstand met focus op hydratatie en energie-inname.'],
    ['Weekevaluatie & Rust', 'Lichte mobiliteit, foamrollen en rustig afronden van de trainingsweek.'],
  ],
  de: [
    ['Grundlagen-Dauerlauf', 'Lockeres Ausdauertraining im Gesprächstempo (Zone 2).'],
    ['Core & Rumpfaufbau', 'Fokus auf Hüftstabilität, Rumpfaktivierung und Haltungskontrolle.'],
    ['Regeneration & Mobilität', 'Lockeres Gehen, ausreichend trinken und Muskelregeneration.'],
    ['Tempo-Intervalle', 'Kontrollierte Intervalle an der Schwelle mit vollständiger Erholung.'],
    ['Ruhetag', 'Viel Schlaf und regenerative Ernährung vor dem Wochenende.'],
    ['Langer Dauerlauf', 'Gleichmäßige lange Einheit für aerobe Kapazität und Pacing-Disziplin.'],
    ['Wochenrückblick & Erholung', 'Leichte Mobilität, Faszienrolle und Vorbereitung auf die neue Woche.'],
  ],
  es: [
    ['Base Aeróbica', 'Entrenamiento de resistencia a ritmo conversacional (Zona 2).'],
    ['Fuerza y Core', 'Enfoque en estabilidad de cadera, activación del core y control postural.'],
    ['Recuperación Activa', 'Caminata suave, hidratación y recuperación muscular.'],
    ['Intervalos de Tempo', 'Intervalos controlados al umbral con recuperaciones completas.'],
    ['Día de Descanso', 'Prioriza el sueño profundo y una nutrición reparadora antes del fin de semana.'],
    ['Tirada Larga Aeróbica', 'Distancia constante para desarrollar capacidad aeróbica y disciplina de ritmo.'],
    ['Descanso y Evaluación', 'Movilidad suave, rodillo de espuma y preparación para la próxima semana.'],
  ],
  fr: [
    ['Endurance Fondamentale', 'Endurance à allure de conversation (Zone 2).'],
    ['Renforcement Musculaire', 'Accent sur la stabilité des hanches, le gainage et le contrôle postural.'],
    ['Récupération & Mobilité', 'Marche légère, hydratation et récupération musculaire.'],
    ['Intervalles Tempo', 'Intervalles contrôlés au seuil avec récupérations complètes.'],
    ['Repos Total', 'Priorité au sommeil profond et à une alimentation réparatrice avant le week-end.'],
    ['Sortie Longue', 'Distance régulière pour développer la capacité aérobie et la gestion de l\'allure.'],
    ['Repos & Bilan', 'Mobilité légère, rouleau de massage et préparation de la semaine suivante.'],
  ],
  pt: [
    ['Base aeróbia', 'Treino de resistência a ritmo de conversa (zona 2).'],
    ['Força e core', 'Foco na estabilidade da anca, ativação do core e controlo postural.'],
    ['Recuperação ativa', 'Caminhada leve, hidratação e recuperação muscular.'],
    ['Intervalos de tempo', 'Intervalos controlados ao limiar com recuperações completas.'],
    ['Dia de descanso', 'Dá prioridade ao sono profundo e a uma alimentação reparadora antes do fim de semana.'],
    ['Corrida longa aeróbia', 'Distância constante para desenvolver capacidade aeróbia e disciplina de ritmo.'],
    ['Descanso e balanço', 'Mobilidade leve, rolo de espuma e preparação para a próxima semana.'],
  ],
};

const RECURRING_DETAILS = {
  en: (title, mins, time) => `${title} (${mins} min${time ? ` at ${time}` : ''}) - Scheduled recurring session.`,
  nl: (title, mins, time) => `${title} (${mins} min${time ? ` om ${time}` : ''}) - Vaste terugkerende training.`,
  de: (title, mins, time) => `${title} (${mins} Min.${time ? ` um ${time}` : ''}) - Regelmäßige, fest geplante Einheit.`,
  es: (title, mins, time) => `${title} (${mins} min${time ? ` a las ${time}` : ''}) - Sesión recurrente programada.`,
  fr: (title, mins, time) => `${title} (${mins} min${time ? ` à ${time}` : ''}) - Séance récurrente programmée.`,
  pt: (title, mins, time) => `${title} (${mins} min${time ? ` às ${time}` : ''}) - Sessão recorrente agendada.`,
};

/**
 * Steps for a backup (fallback or template) session of `minutes`, so the app and the watch
 * agree on its length. Without steps every device export guessed it from the rooka points
 * (÷ 55 an hour: a 75-minute long run went to Garmin as 82 minutes) while the app said 45.
 * `steady`: one Zone 2 block. `quality`: warm-up, 8-minute Zone 4 reps with 3 minutes easy,
 * cool-down; under 40 minutes there's no room for that, so it's steady too. Swims get no
 * heart-rate target (a wrist reads it badly in the water). Strength gets none: '[]'.
 */
function backupSessionSteps(kind, sport, minutes) {
  const s = String(sport || '').toLowerCase();
  if (s.includes('strength') || s === 'rest') return '[]';
  const hr = (zone) => (s.includes('swim') ? { target_type: 'no.target' } : { target_type: 'heart.rate.zone', zone });
  const block = (type, mins, zone) => ({ type, condition_type: 'time', condition_value: mins, ...hr(zone) });
  if (kind !== 'quality' || minutes < 40) return JSON.stringify([block('interval', minutes, 2)]);
  const cooldown = Math.max(5, Math.round(minutes * 0.15));
  let warmup = Math.max(10, Math.round(minutes * 0.25));
  const reps = Math.max(2, Math.floor((minutes - warmup - cooldown) / 11));
  warmup = minutes - cooldown - reps * 11; // whatever the reps leave goes to the warm-up
  return JSON.stringify([
    block('warmup', warmup, 2),
    { type: 'repeat', iterations: reps, steps: [block('interval', 8, 4), block('recovery', 3, 1)] },
    block('cooldown', cooldown, 1),
  ]);
}

function buildFallbackPlan(dates, primarySport = 'Run', userLang = 'en') {
  const text = FALLBACK_PLAN_TEXT[userLang] || FALLBACK_PLAN_TEXT.en;
  const sport = primarySport && primarySport !== 'Rest' ? primarySport : 'Run';
  const density = sportDensityMultiplier(sport);
  const strengthDensity = sportDensityMultiplier('Strength');
  const layout = [
    { sport, target_rooka: Math.round(45 * density), kind: 'steady', minutes: 45 },
    { sport: 'Strength', target_rooka: Math.round(35 * strengthDensity) },
    { sport: 'Rest', target_rooka: 0 },
    { sport, target_rooka: Math.round(60 * density), kind: 'quality', minutes: 60 },
    { sport: 'Rest', target_rooka: 0 },
    { sport, target_rooka: Math.round(75 * density), kind: 'steady', minutes: 75 },
    { sport: 'Rest', target_rooka: 0 },
  ];
  return layout.map((day, i) => ({
    date: dates[i],
    sport: day.sport,
    description: text[i][0],
    target_rooka: day.target_rooka,
    details: text[i][1],
    steps_json: day.minutes ? backupSessionSteps(day.kind, day.sport, day.minutes) : '[]',
  }));
}

/**
 * Guesses the athlete's primary sport from their free-text context (same heuristic the AI
 * fallback uses).
 */
function guessPrimarySport(athleteContext) {
  const ctx = (athleteContext || '').toLowerCase();
  if (ctx.includes('cycl')) return 'Bike';
  if (ctx.includes('swim')) return 'Swim';
  return 'Run';
}

/**
 * Parses users.training_availability ({ Mon: { available, maxMinutes }, ... }) into a map keyed by
 * three-letter lowercase day ('mon'..'sun') -> { available: boolean, maxMinutes: number | null }.
 */
function parseAvailability(raw) {
  const out = {};
  if (!raw) return out;
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    Object.entries(obj || {}).forEach(([day, data]) => {
      const key = String(day).trim().slice(0, 3).toLowerCase();
      const maxM = Number(data?.maxMinutes ?? data?.max_minutes);
      const blocked = data?.available === false || data?.status === 'blocked' || maxM === 0;
      out[key] = {
        available: !blocked,
        maxMinutes: Number.isFinite(maxM) && maxM > 0 ? maxM : null,
      };
    });
  } catch (_) {}
  return out;
}

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function getDateDayInfo(dStr) {
  const dayIdx = new Date(dStr + 'T12:00:00Z').getUTCDay();
  return {
    dayKey: DAY_KEYS[dayIdx],
    dayName: DAY_NAMES[dayIdx],
    dayIdx,
  };
}

const DEDICATED_REST_COPY = {
  en: {
    title: 'Dedicated Rest & Recovery',
    details: 'Full rest day scheduled according to your weekly training availability. Focus on restorative nutrition, hydration, and quality recovery.',
  },
  nl: {
    title: 'Volledige Rustdag',
    details: 'Geplande rustdag volgens je vaste weekplanning. Focus op gezond herstel, hydratatie en voldoende slaap.',
  },
  de: {
    title: 'Geplanter Ruhetag',
    details: 'Vollständiger Ruhetag gemäß deiner Wochenverfügbarkeit. Achte auf regenerative Ernährung, Flüssigkeit und erholsamen Schlaf.',
  },
  es: {
    title: 'Día de Descanso Programado',
    details: 'Día de descanso completo según tu disponibilidad semanal. Prioriza la nutrición reparadora, hidratación y descanso reparador.',
  },
  fr: {
    title: 'Jour de Repos Dédié',
    details: 'Journée de repos complet selon vos disponibilités hebdomadaires. Privilégiez une alimentation réparatrice, une bonne hydratation et un sommeil de qualité.',
  },
  pt: {
    title: 'Dia de descanso agendado',
    details: 'Dia de descanso completo de acordo com a tua disponibilidade semanal. Dá prioridade a uma alimentação reparadora, boa hidratação e sono de qualidade.',
  },
};

function getDedicatedRestContent(lang = 'en') {
  return DEDICATED_REST_COPY[lang] || DEDICATED_REST_COPY.en;
}

/**
 * Identifies any workouts scheduled on days the athlete designated as dedicated REST days.
 */
/**
 * True for the athlete's own recurring session (club hockey, tennis) on its day.
 * Those take place whatever the availability says: a 0-minute day means "no
 * rooka training", not "no sport".
 */
function isRecurringSession(item, recurringByDate = {}) {
  return item.source === 'recurring' || !!findRecurringSession(item, recurringByDate);
}

/** The recurring session a plan entry stands for, matched on its day by title. */
function findRecurringSession(item, recurringByDate = {}) {
  const desc = String(item.description || '').toLowerCase().trim();
  if (!desc) return null;
  return (recurringByDate[item.date] || []).find((rt) => {
    const title = String(rt.title || '').toLowerCase().trim();
    return title && (desc.includes(title) || title.includes(desc));
  }) || null;
}

/**
 * The plan sport for a recurring session. Plans only know Run, Bike, Swim and Strength, and
 * sports played on foot (hockey, football, tennis, padel) get recorded on the watch as a run.
 * Planned as Strength, the synced run found no plan that day and the coach called it unplanned.
 */
function plannedSportForRecurring(rt) {
  const s = `${rt.sport || ''} ${rt.title || ''}`.toLowerCase();
  if (/spin|bike|cycl/.test(s) || mentionsRide(s)) return 'Bike';
  if (/swim/.test(s)) return 'Swim';
  if (/strength|gym|weight|lift|crossfit|wod|pilates|yoga|core|mobility/.test(s)) return 'Strength';
  return 'Run';
}

/** The plan row for a recurring session on a date. */
function recurringPlanRow(rt, date, lang = 'en') {
  return {
    date,
    sport: plannedSportForRecurring(rt),
    description: rt.title,
    target_rooka: rt.intensity === 'hard' ? 65 : rt.intensity === 'easy' ? 30 : 45,
    details: (RECURRING_DETAILS[lang] || RECURRING_DETAILS.en)(rt.title, rt.duration_minutes || 60, rt.start_time),
    steps_json: '[]',
    source: 'recurring',
  };
}

/** The athlete's active recurring sessions on the given dates: { date: [recurring_trainings row] }. */
async function getRecurringByDate(userId, dates) {
  const rows = await new Promise((resolve) =>
    db.all(`SELECT * FROM recurring_trainings WHERE user_id = ? AND is_active = 1`, [userId], (err, r) => resolve(err || !r ? [] : r))
  );
  const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const byDate = {};
  dates.forEach((date) => {
    const key = dayKeys[new Date(date + 'T12:00:00Z').getUTCDay()];
    const matches = rows.filter((rt) => (rt.day_of_week || '').trim().slice(0, 3).toLowerCase() === key);
    if (matches.length > 0) byDate[date] = matches;
  });
  return byDate;
}

function findAvailabilityViolations(plan, availMap, recurringByDate = {}) {
  if (!availMap || Object.keys(availMap).length === 0) return [];
  const violations = [];
  plan.forEach((item) => {
    if (!item.date || isRecurringSession(item, recurringByDate)) return;
    const { dayKey, dayName } = getDateDayInfo(item.date);
    const a = availMap[dayKey];
    if (a && a.available === false) {
      const sport = String(item.sport || '').toLowerCase();
      if (sport !== 'rest') {
        violations.push({
          date: item.date,
          dayName,
          dayKey,
          sport: item.sport,
          description: item.description,
          reason: `Athlete configured ${dayName} (${item.date}) as a dedicated REST day (0 min available), but you scheduled ${item.sport} ("${item.description}").`,
        });
      }
    }
  });
  return violations;
}

/**
 * Deterministically enforces athlete availability boundaries:
 * 1. Any workout scheduled on a dedicated REST day is moved to an available day that currently has 'Rest',
 *    or swapped with a lighter session on an available high-capacity day.
 * 2. Dedicated REST days are guaranteed to be "sport": "Rest" with 0 target_rooka.
 * `keepRestDates`: rest days that stay rest (race week); a workout with nowhere else to go is dropped.
 */
function repairAvailabilityViolations(plan, availMap, dates, userLang = 'en', lockedDates = new Set(), recurringByDate = {}, keepRestDates = new Set()) {
  if (!availMap || Object.keys(availMap).length === 0) return plan;

  const repairedPlan = plan.map((item) => ({ ...item }));
  const violations = [];

  repairedPlan.forEach((item, index) => {
    if (lockedDates.has(item.date) || isRecurringSession(item, recurringByDate)) return;
    const { dayKey, dayName } = getDateDayInfo(item.date);
    const a = availMap[dayKey];
    if (a && a.available === false && String(item.sport || '').toLowerCase() !== 'rest') {
      violations.push({ index, item, dayKey, dayName, date: item.date });
    }
  });

  if (violations.length === 0) return repairedPlan;

  const restContent = getDedicatedRestContent(userLang);

  // 1. First, check if a heavy weekend workout (e.g. on blocked Sunday) should swap with Saturday
  // if Saturday is available with high capacity (>= 90m) and currently has a lighter session.
  const sunViol = violations.find((v) => v.dayKey === 'sun');
  if (sunViol) {
    const satIdx = repairedPlan.findIndex((p) => {
      if (lockedDates.has(p.date)) return false;
      const { dayKey } = getDateDayInfo(p.date);
      const a = availMap[dayKey];
      return dayKey === 'sat' && (a ? a.available : true) && (a ? (a.maxMinutes || 60) : 60) >= 90;
    });
    if (satIdx !== -1) {
      const satDay = repairedPlan[satIdx];
      const satRooka = Number(satDay.target_rooka) || 0;
      const sunRooka = Number(sunViol.item.target_rooka) || 0;
      if (sunRooka > satRooka) {
        console.log(`[AvailabilityRepair] Moving heavy session (${sunRooka} rooka) from blocked Sunday (${sunViol.date}) to available Saturday (${satDay.date})`);
        const displacedSatWorkout = { ...satDay };
        repairedPlan[satIdx] = {
          ...sunViol.item,
          date: satDay.date,
        };
        // Replace Sunday's violation item with the displaced Saturday session for relocation
        sunViol.item = displacedSatWorkout;
      }
    }
  }

  // 2. Mark all violation days as Rest
  const workoutsToRelocate = [];
  for (const v of violations) {
    workoutsToRelocate.push(v.item);
    repairedPlan[v.index] = {
      date: v.date,
      sport: 'Rest',
      description: restContent.title,
      target_rooka: 0,
      details: restContent.details,
      steps_json: '[]',
      source: v.item.source || 'coach',
    };
  }

  // Sort workouts to relocate by target_rooka descending
  workoutsToRelocate.sort((a, b) => (Number(b.target_rooka) || 0) - (Number(a.target_rooka) || 0));

  const filledIndices = new Set();

  for (const w of workoutsToRelocate) {
    // Look for an available day in dates that currently has sport === 'Rest'
    const freeSlotIndices = [];
    repairedPlan.forEach((p, idx) => {
      if (lockedDates.has(p.date) || keepRestDates.has(p.date) || filledIndices.has(idx)) return;
      const { dayKey } = getDateDayInfo(p.date);
      const a = availMap[dayKey];
      const isDayAvailable = a ? a.available : true;
      const isRest = String(p.sport || '').toLowerCase() === 'rest';
      if (isDayAvailable && isRest) {
        freeSlotIndices.push({ idx, maxM: a ? (a.maxMinutes || 60) : 60 });
      }
    });

    if (freeSlotIndices.length > 0) {
      freeSlotIndices.sort((a, b) => b.maxM - a.maxM);
      const chosen = freeSlotIndices[0];
      const targetDay = repairedPlan[chosen.idx];
      const { dayName: targetDayName } = getDateDayInfo(targetDay.date);
      console.log(`[AvailabilityRepair] Relocating session ("${w.description}") to free available ${targetDayName} (${targetDay.date})`);

      repairedPlan[chosen.idx] = {
        ...w,
        date: targetDay.date,
      };
      filledIndices.add(chosen.idx);
    }
  }

  return repairedPlan;
}

/**
 * Builds a rule-based 7-day template plan (no LLM) for athletes who are not active in the app.
 *
 * Rules:
 * - Session pattern (Mon..Sun): easy aerobic, strength, rest, quality, rest, long, rest.
 * - Blocked days (availability) become rest; a session on a blocked day moves to the nearest free
 *   available day, and hard sessions (quality, long) are never placed back to back.
 * - Days with the athlete's own workouts are left untouched (no template rows).
 * - Recurring sessions (hockey, spinning, ...) take their day; no extra template session there.
 * - Durations scale with fitness (CTL) and are capped by the day's max minutes.
 * - Every day without a session gets an explicit Rest entry, so rest days count for the streak.
 *
 * @param {string[]} dates 7 dates Mon..Sun (YYYY-MM-DD)
 * @param {object} opts { primarySport, lang, availability (raw), ctl, recurringByDate, skipDates }
 * @returns {Array<{date, sport, description, target_rooka, details, steps_json, source}>}
 */
function buildTemplatePlan(dates, opts = {}) {
  const {
    primarySport = 'Run',
    lang = 'en',
    availability = null,
    ctl = 0,
    recurringByDate = {},
    skipDates = [],
  } = opts;

  // Reuse the localized session texts from the fallback plan.
  const lib = buildFallbackPlan(dates, primarySport, lang);
  const sport = lib[0].sport;
  const density = sportDensityMultiplier(sport);
  const strengthDensity = sportDensityMultiplier('Strength');
  const sessionDefs = {
    long: { idx: 5, sport, baseMin: 75, hard: true, rookaPerMin: 1.0 * density, priority: 0 },
    quality: { idx: 3, sport, baseMin: 50, hard: true, rookaPerMin: 1.2 * density, priority: 1 },
    easy: { idx: 0, sport, baseMin: 45, hard: false, rookaPerMin: 1.0 * density, priority: 2 },
    strength: { idx: 1, sport: 'Strength', baseMin: 35, hard: false, rookaPerMin: 1.0 * strengthDensity, priority: 3 },
  };
  // Beginners (low chronic load) get an easy session instead of threshold work.
  const isBeginner = !(Number(ctl) >= 15);
  const scale = Number(ctl) >= 50 ? 1.2 : Number(ctl) >= 20 ? 1.0 : 0.8;

  const avail = parseAvailability(availability);
  const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const days = dates.map((d) => {
    const key = dayKeys[new Date(d + 'T12:00:00Z').getUTCDay()];
    const a = avail[key];
    const hasRecurring = Array.isArray(recurringByDate[d]) && recurringByDate[d].length > 0;
    const skipped = skipDates.includes(d);
    return {
      date: d,
      available: (a ? a.available : true) && !hasRecurring && !skipped,
      maxMinutes: a ? a.maxMinutes : null,
      hasRecurring,
      skipped,
      session: null,
    };
  });

  const isHard = (i) => i >= 0 && i < days.length && days[i].session && sessionDefs[days[i].session].hard;

  // Place sessions in priority order, preferring the pattern day, then the nearest free day.
  Object.entries(sessionDefs)
    .sort((a, b) => a[1].priority - b[1].priority)
    .forEach(([name, def]) => {
      const candidates = [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6]
        .map((off) => def.idx + off)
        .filter((i) => i >= 0 && i < days.length);
      const slot = candidates.find((i) => {
        const d = days[i];
        if (!d.available || d.session) return false;
        if (def.hard && (isHard(i - 1) || isHard(i + 1))) return false;
        return true;
      });
      if (slot !== undefined) days[slot].session = name;
    });

  const plan = [];
  let restCount = 0;
  const restTemplates = [lib[2], lib[4], lib[6]];

  days.forEach((d) => {
    if (d.skipped) return; // athlete's own workouts stay as they are

    if (d.hasRecurring) {
      recurringByDate[d.date].forEach((rt) => {
        plan.push(recurringPlanRow(rt, d.date, lang));
      });
      return;
    }

    if (!d.session) {
      const r = restTemplates[restCount % restTemplates.length];
      restCount++;
      plan.push({
        date: d.date,
        sport: 'Rest',
        description: r.description,
        target_rooka: 0,
        details: r.details,
        steps_json: '[]',
        source: 'template',
      });
      return;
    }

    let name = d.session;
    const def = sessionDefs[name];
    // Beginners: swap threshold intervals for a steady aerobic session
    const content = name === 'quality' && isBeginner ? lib[sessionDefs.easy.idx] : lib[def.idx];
    let minutes = Math.round((def.baseMin * scale) / 5) * 5;
    if (d.maxMinutes) minutes = Math.min(minutes, d.maxMinutes);
    minutes = Math.max(15, minutes);
    const perMin = name === 'quality' && isBeginner ? sessionDefs.easy.rookaPerMin : def.rookaPerMin;

    plan.push({
      date: d.date,
      sport: def.sport,
      description: `${minutes} min ${content.description}`,
      target_rooka: Math.round(minutes * perMin),
      details: content.details,
      steps_json: backupSessionSteps(name === 'quality' && !isBeginner ? 'quality' : 'steady', def.sport, minutes),
      source: 'template',
    });
  });

  return plan;
}

/**
 * Writes a rule-based template week (source = 'template') for an athlete who is not active in
 * the app. Costs zero LLM tokens. Never overwrites an AI/coach plan or the athlete's own
 * workouts; re-running replaces only previous template rows for those dates.
 *
 * @returns {Promise<{ written: boolean, reason?: string, count?: number }>}
 */
async function generateTemplatePlanForUser(userId, dates) {
  if (!dates || dates.length !== 7) {
    throw new Error(`generateTemplatePlanForUser expects exactly 7 dates, received: ${dates?.length}`);
  }
  const all = (sql, params) =>
    new Promise((resolve) => db.all(sql, params, (err, rows) => resolve(err || !rows ? [] : rows)));
  const placeholders = dates.map(() => '?').join(',');

  const user = await new Promise((resolve) =>
    db.get(
      `SELECT id, language, athlete_context, training_availability FROM users WHERE id = ?`,
      [userId],
      (err, row) => resolve(err ? null : row || null)
    )
  );
  if (!user) return { written: false, reason: 'user_not_found' };

  // Don't replace a plan the coach already made (e.g. the athlete asked the coach on Saturday).
  const existing = await all(
    `SELECT date, source FROM micro_plan WHERE user_id = ? AND date IN (${placeholders})`,
    [userId, ...dates]
  );
  if (existing.some((r) => r.source === 'coach' || r.source === null)) {
    return { written: false, reason: 'coach_plan_exists' };
  }
  const skipDates = [...new Set(existing.filter((r) => r.source === 'user').map((r) => r.date))];

  const recurringByDate = await getRecurringByDate(userId, dates);

  let ctl = 0;
  try {
    ({ ctl } = await calculateUserFitnessMetrics(userId));
  } catch (_) {}

  const templatePlan = buildTemplatePlan(dates, {
    primarySport: guessPrimarySport(user.athlete_context),
    lang: user.language || 'en',
    availability: user.training_availability,
    ctl,
    recurringByDate,
    skipDates,
  });
  const constraints = await constraintsService.getConstraintsForRange(userId, dates[0], dates[6]).catch(() => []);
  const { plan } = constraintsService.repairPlan(templatePlan, constraints, user.language || 'en');

  await new Promise((resolve) =>
    db.run(
      `DELETE FROM micro_plan WHERE user_id = ? AND date IN (${placeholders}) AND source IN ('template', 'recurring')`,
      [userId, ...dates],
      () => resolve()
    )
  );

  const insertStmt = db.prepare(
    `INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  plan.forEach((day) => {
    insertStmt.run(userId, day.date, day.sport, day.description, day.target_rooka, day.details, day.steps_json, day.source);
  });
  await new Promise((resolve) => insertStmt.finalize(() => resolve()));

  sendSSEEvent(userId, 'plan_updated', {
    dates,
    count: plan.length,
    timestamp: new Date().toISOString(),
  });

  return { written: true, count: plan.length };
}

/**
 * Generates a 7-day workout plan (Monday through Sunday) for a specific user.
 * Uses the specified token pool (defaults to 'common' for background/cron generation).
 */
async function generateWeeklyPlanForUser(userId, targetDates = null, options = {}) {
  if (!(await hasAiConsent(userId))) return { skipped: true, reason: 'AI consent not given' }; // AI is off without the athlete's consent

  const poolType = options.poolType || 'common';
  const dates = targetDates || getUpcomingWeekMonToSun().dates;

  if (!dates || dates.length !== 7) {
    throw new Error(`generateWeeklyPlanForUser expects exactly 7 dates, received: ${dates?.length}`);
  }

  // 1. Fetch user context
  const user = await new Promise((resolve, reject) => {
    db.get(
      `SELECT id, username, coach_tone, coach_name, coach_context, athlete_context, 
              gender, language, training_availability, cycle_tracking_enabled, long_term_memory 
       FROM users WHERE id = ?`,
      [userId],
      (err, row) => {
        if (err) return reject(err);
        resolve(row || null);
      }
    );
  });

  if (!user) {
    throw new Error(`User ID ${userId} not found`);
  }

  // 2. Physiological metrics: latest value per metric, with its date and source.
  const metricsText = await require("./athleteFacts").formatMetricsForPrompt(userId).catch(() => "No explicit laboratory/field metrics recorded.");

  // 3. Recent gym sessions with their loads, so strength days progress instead of restarting.
  const recentSetsText = await require("./strengthTraining")
    .getStrengthHistoryText(userId, require("./utils").getAMSDateString())
    .catch(() => "No gym sessions with loads known.");

  // 4. Fetch schedule boundaries / availability
  const availMap = parseAvailability(user.training_availability);
  const blockedDaysList = [];
  const dailyAvailabilityLines = [];

  dates.forEach((dStr) => {
    const { dayKey, dayName } = getDateDayInfo(dStr);
    const a = availMap[dayKey];
    const isAvail = a ? a.available : true;
    const maxM = a ? a.maxMinutes : null;

    if (!isAvail || maxM === 0) {
      blockedDaysList.push({ date: dStr, dayName, dayKey });
      dailyAvailabilityLines.push(`- ${dayName} (${dStr}): 🛑 DEDICATED REST DAY / BLOCKED (0 min training available) -> MUST BE "sport": "Rest"`);
    } else if (maxM) {
      dailyAvailabilityLines.push(`- ${dayName} (${dStr}): Available (Max duration: ${maxM} min)`);
    } else {
      dailyAvailabilityLines.push(`- ${dayName} (${dStr}): Available (Standard duration)`);
    }
  });

  let availabilityText = dailyAvailabilityLines.length > 0
    ? dailyAvailabilityLines.join("\n")
    : "No specific schedule boundaries set.";

  // 5. Fetch active niggles & muscle status
  const niggleRows = await new Promise((resolve) => {
    db.all(
      `SELECT body_part, severity, notes FROM athlete_niggles WHERE user_id = ? AND status = 'active'`,
      [userId],
      (err, rows) => resolve(err || !rows ? [] : rows)
    );
  });
  const nigglesText = niggleRows.length > 0 ? JSON.stringify(niggleRows) : "No active injuries or niggles reported.";

  let muscleStatusText = "All muscle groups fresh.";
  try {
    muscleStatusText = await muscleLoad.getMuscleStatusTextForUser(userId);
  } catch (e) {
    console.error(`[PlanGen] Muscle load computation failed for user ${userId}:`, e.message);
  }

  // 6. Macro phase & PMC fitness metrics. The season plan sets this week's targets.
  let seasonBlock = await seasonPlan.getSeasonPromptBlock(userId, dates[0]).catch((e) => {
    console.warn(`[PlanGen] Season block failed for user ${userId}:`, e.message);
    return "";
  });
  // Without a race there are no weekly targets; what a new athlete said they train is the best start.
  if (!seasonBlock) seasonBlock = await seasonPlan.getCurrentTrainingBlock(userId).catch(() => "");
  const phase = await getUserMacroPhase(userId);
  const { ctl, atl, tsb } = await calculateUserFitnessMetrics(userId);
  const goalContext = await getUserGoalPromptContext(userId, user);
  // The training method block this week continues (services/trainingMethods.js).
  const methodBlock = await trainingMethods
    .ensureBlock(userId, dates[0], { ctl })
    .then((state) => trainingMethods.plannerBlock(state))
    .catch((e) => {
      console.warn(`[PlanGen] Training method failed for user ${userId}:`, e.message);
      return "";
    });

  // 6b. How much detail to write, and at most one new coaching topic this week.
  const seasonWeekRow = await new Promise((resolve) =>
    db.get(`SELECT * FROM season_weeks WHERE user_id = ? AND week_start = ?`, [userId, dates[0]], (err, row) => resolve(err ? null : row || null))
  );
  const seasonMetaRow = await new Promise((resolve) =>
    db.get(`SELECT flags_json FROM season_meta WHERE user_id = ?`, [userId], (err, row) => resolve(err ? null : row || null))
  );
  let seasonEasyPace = 6.5;
  try {
    seasonEasyPace = JSON.parse(seasonMetaRow?.flags_json || "{}").easyPace || 6.5;
  } catch (_) {}
  const detail = await coachingTopics
    .getDetailPromptBlock(userId, { week: seasonWeekRow, discipline: goalContext.discipline, easyPace: seasonEasyPace })
    .catch(() => ({ block: "", newTopic: null }));
  const zoneTexts = await Promise.all([formatHrZonesForPrompt(userId), formatPaceZonesForPrompt(userId)].map((p) => p.catch(() => "")));
  const hrZonesText = zoneTexts.filter(Boolean).join("\n");

  // 7. Check for athlete's pre-scheduled manual sessions (source = 'user')
  const userManualWorkouts = await new Promise((resolve) => {
    db.all(
      `SELECT date, sport, description FROM micro_plan 
       WHERE user_id = ? AND date IN (${dates.map(() => '?').join(',')}) AND source = 'user'`,
      [userId, ...dates],
      (err, rows) => resolve(err || !rows ? [] : rows)
    );
  });
  let userWorkoutsNotice = "";
  if (userManualWorkouts.length > 0) {
    userWorkoutsNotice = `\nATHLETE'S MANUALLY SCHEDULED SESSIONS THIS WEEK (DO NOT OVERWRITE OR CONFLICT):\n` +
      userManualWorkouts.map((w) => `- ${w.date}: ${w.sport} - ${w.description}`).join("\n");
  }

  // 7a. Days the athlete already agreed with the coach in chat stay as they are; overwriting
  // them made the conversation feel pointless. options.replaceChatPlans overrides (admin),
  // and options.unlockDates unlocks specific moved race dates (raceMoveReplan.js).
  const unlockSet = new Set(Array.isArray(options.unlockDates) ? options.unlockDates.filter(Boolean) : []);
  const rawLockedChatRows = options.replaceChatPlans
    ? []
    : await new Promise((resolve) => {
        db.all(
          `SELECT date, sport, description FROM micro_plan
           WHERE user_id = ? AND date IN (${dates.map(() => '?').join(',')}) AND source = 'coach' AND origin = 'chat'`,
          [userId, ...dates],
          (err, rows) => resolve(err || !rows ? [] : rows)
        );
      });
  const lockedChatRows = rawLockedChatRows.filter((r) => !unlockSet.has(r.date));
  const lockedDates = new Set(lockedChatRows.map((r) => r.date));
  let lockedChatNotice = "";
  if (lockedChatRows.length > 0) {
    lockedChatNotice = `\nDAYS ALREADY AGREED WITH THE ATHLETE IN CHAT (KEPT AS THEY ARE, DO NOT OUTPUT THESE DATES; PLAN THE REST OF THE WEEK AROUND THEM):\n` +
      lockedChatRows.map((w) => `- ${w.date}: ${w.sport} - ${w.description}`).join("\n");
  }

  // 7b. A mid-week replan (options.keepThrough, e.g. after the race moved) keeps the days up to
  // and including that date exactly as they are: they're done or under way.
  const keptDates = options.keepThrough ? dates.filter((d) => d <= options.keepThrough) : [];
  keptDates.forEach((d) => lockedDates.add(d));
  if (keptDates.length > 0) {
    const keptRows = await new Promise((resolve) => {
      db.all(
        `SELECT date, sport, description FROM micro_plan WHERE user_id = ? AND date IN (${keptDates.map(() => '?').join(',')}) ORDER BY date`,
        [userId, ...keptDates],
        (err, rows) => resolve(err || !rows ? [] : rows)
      );
    });
    lockedChatNotice += `\nDAYS ALREADY GONE OR UNDER WAY (KEPT AS THEY ARE, DO NOT OUTPUT THESE DATES: ${keptDates.join(', ')}). Plan only the days after them, taking this load into account:\n` +
      (keptRows.length ? keptRows.map((w) => `- ${w.date}: ${w.sport} - ${w.description}`).join("\n") : "- nothing planned");
  }
  // Only these dates get new workouts; kept days are never archived or deleted.
  const replaceDates = dates.filter((d) => !keptDates.includes(d));

  // 7c. Dated constraints (travel, illness, equipment) are hard rules, checked in code below.
  const constraints = await constraintsService.getConstraintsForRange(userId, dates[0], dates[6]).catch(() => []);
  const constraintsNotice = constraints.length > 0
    ? `\nHARD TRAINING CONSTRAINTS FOR THIS WEEK (TRAVEL / ILLNESS / EQUIPMENT, AGREED WITH THE ATHLETE):\n${constraintsService.formatConstraintsForPrompt(constraints)}\nEvery workout on a covered date MUST satisfy its constraint. Recurring sessions that conflict with a constraint are suspended on those dates. Any workout that breaks a constraint will be rejected.`
    : "";

  // 7d. What the athlete said recently, so the plan doesn't depend on the memory summary alone.
  const recentChatRows = await new Promise((resolve) => {
    db.all(
      `SELECT role, content, timestamp FROM chat_history
       WHERE user_id = ? AND timestamp >= datetime('now', '-7 days') AND role IN ('user', 'coach')
       ORDER BY id DESC LIMIT 40`,
      [userId],
      (err, rows) => resolve(err || !rows ? [] : rows.reverse())
    );
  });
  const recentChatText = recentChatRows.length > 0
    ? recentChatRows
        .map((r) => `[${String(r.timestamp || '').slice(0, 10)}] ${r.role === 'user' ? 'ATHLETE' : 'COACH'}: ${String(r.content || '').replace(/\s+/g, ' ').slice(0, 500)}`)
        .join("\n")
    : "No conversation in the last 7 days.";

  // 7b. Fetch recurring trainings (non-Rooka recurring sports like hockey, tennis, spinning)
  const dayKeyMap = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const recurringTrainings = await new Promise((resolve) => {
    db.all(
      `SELECT * FROM recurring_trainings WHERE user_id = ? AND is_active = 1`,
      [userId],
      (err, rows) => resolve(err || !rows ? [] : rows)
    );
  });

  // Map dates (Mon - Sun) to recurring trainings on each day
  const dateToRecurringMap = {};
  dates.forEach((dStr) => {
    const dObj = new Date(dStr + "T12:00:00Z");
    const dayKey = dayKeyMap[dObj.getUTCDay()]; // e.g. 'Mon', 'Tue'
    const matches = recurringTrainings.filter((rt) => {
      const rtDay = (rt.day_of_week || "").trim().slice(0, 3).toLowerCase();
      return rtDay === dayKey.toLowerCase();
    });
    // A recurring session the constraints rule out (club hockey during a trip) is suspended.
    const rule = constraintsService.effectiveRuleForDate(constraints, dStr);
    const allowedMatches = rule
      ? matches.filter((rt) => constraintsService.checkWorkout({ date: dStr, sport: rt.sport || 'Other', description: rt.title, duration_minutes: rt.duration_minutes }, rule).length === 0)
      : matches;
    if (allowedMatches.length > 0) {
      dateToRecurringMap[dStr] = allowedMatches;
    }
  });

  // A 0-minute day with a recurring session: the session still happens, just nothing else.
  blockedDaysList.forEach(({ date, dayName }) => {
    const rts = dateToRecurringMap[date];
    if (!rts || rts.length === 0) return;
    const i = dailyAvailabilityLines.findIndex((l) => l.startsWith(`- ${dayName} (${date})`));
    if (i !== -1) {
      dailyAvailabilityLines[i] = `- ${dayName} (${date}): no rooka training (0 min), BUT the athlete's recurring ${rts.map((r) => `"${r.title}"`).join(" and ")} takes place -> put ONLY that session on this day, nothing else.`;
    }
  });
  availabilityText = dailyAvailabilityLines.length > 0 ? dailyAvailabilityLines.join("\n") : "No specific schedule boundaries set.";

  // Race week: the coach may skip a recurring session, as long as it says so (ROO-42).
  const raceRows = await new Promise((resolve) => {
    db.all(
      `SELECT race_date AS date FROM season_meta WHERE user_id = ?
       UNION SELECT date FROM milestones WHERE user_id = ? AND COALESCE(goal_type, 'race') = 'race'`,
      [userId, userId],
      (err, rows) => resolve(err || !rows ? [] : rows)
    );
  });
  const raceWeek = weekReconcile.raceWeekDates(dates, raceRows.map((r) => r.date));
  const skippableDates = Object.keys(dateToRecurringMap).filter((d) => raceWeek.has(d));

  let recurringTrainingsNotice = "";
  if (Object.keys(dateToRecurringMap).length > 0) {
    recurringTrainingsNotice = `\nATHLETE'S RECURRING PERIODICAL SESSIONS (NON-ROOKA TRAININGS - MUST BE INCLUDED ON THE CALENDAR):\n` +
      `The athlete has regular recurring sports/sessions that take place every week. You MUST include these sessions on their exact designated days in the weekly plan so the athlete has a full schedule of their active life, and you MUST balance their remaining endurance training and recovery load around these sessions:\n` +
      Object.entries(dateToRecurringMap).map(([dStr, rts]) => {
        return rts.map(rt => `- ${dStr} (${rt.day_of_week}): "${rt.title}" (Sport: ${rt.sport || 'Other'}, plan it with sport "${plannedSportForRecurring(rt)}", Duration: ${rt.duration_minutes || 60}m, Intensity: ${rt.intensity || 'moderate'}${rt.start_time ? `, Time: ${rt.start_time}` : ''})`).join("\n");
      }).join("\n");
    if (skippableDates.length > 0) {
      recurringTrainingsNotice += `\nRACE WEEK EXCEPTION (${skippableDates.join(", ")}): on these dates you decide whether the recurring session helps or hurts the race. ` +
        `Keep it: output it as above. Skip it: do NOT output the session, output "sport": "Rest" (or one short easy session) for that date, and say in your summary that you skip it and why. ` +
        `Your summary and the JSON must say the same for every one of these dates.`;
    }
  }

  // Language mapping
  const langMap = {
    nl: 'Dutch (Nederlands)',
    de: 'German (Deutsch)',
    es: 'Spanish (Español)',
    fr: 'French (Français)',
    pt: 'European Portuguese (Português de Portugal)',
    en: 'English'
  };
  const targetLanguageName = langMap[user.language] || 'English';

  const coachName = resolveCoachName(user);
  let coachToneText = user.coach_tone || 'Empathetic but demanding elite endurance coach.';
  if (user.coach_tone === 'custom' || user.coach_tone === 'Configure own coach') {
    coachToneText = user.coach_context ? `Custom tone: ${user.coach_context}` : 'Custom coach persona';
  }

  const datesListWithAvailability = dates.map((dStr) => {
    const { dayKey, dayName } = getDateDayInfo(dStr);
    const a = availMap[dayKey];
    const isAvail = a ? a.available : true;
    const maxM = a ? a.maxMinutes : null;
    if (!isAvail || maxM === 0) {
      return `   - ${dayName}: ${dStr} -> 🛑 DEDICATED REST DAY (Must output "sport": "Rest", 0 target_rooka, no workout)`;
    }
    return `   - ${dayName}: ${dStr} -> Available (Max ${maxM || 60}m)`;
  }).join("\n");

  const restDaysDirective = blockedDaysList.length > 0
    ? `MANDATORY DEDICATED REST DAYS (UNBREAKABLE RULE):\n` +
      `The athlete has explicitly configured the following days as dedicated REST days in their profile:\n` +
      blockedDaysList.map((b) => `* ${b.dayName} (${b.date}): MUST BE "sport": "Rest", "target_rooka": 0, "steps_json": "[]", with recovery/mobility advice in "details".`).join("\n") +
      `\nYou MUST NEVER schedule any Run, Bike, Swim, Strength, or active workout on these dedicated rest days under ANY circumstances! If an endurance workout (like a long run) is needed, place it on an available day with sufficient capacity (e.g. Saturday), NEVER on a rest day.`
    : `If a day is marked 'blocked' or max_minutes is 0, schedule 'Rest'.`;

  const nowObj = options.now instanceof Date ? options.now : new Date();
  const { day: nowDayAMS, hm: nowHM } = require("./morningSchedule").amsterdamParts(nowObj);
  const { dayName: nowDayName } = getDateDayInfo(nowDayAMS);
  const periodOfDay = nowHM < "12:00" ? "morning" : nowHM < "18:00" ? "afternoon" : "evening";

  const systemPrompt = `You are Coach ${coachName}, an elite endurance and athletic performance coach. ${PLAIN_LANGUAGE_RULE}
Tone: ${coachToneText}
CURRENT MOMENT (Europe/Amsterdam): ${nowDayName} ${nowDayAMS} at ${nowHM} (${periodOfDay}).
${user.coach_context ? `Coach Custom Context & Rules: ${user.coach_context}` : ''}
Athlete Context: ${user.athlete_context || "General endurance athlete"}
ATHLETE LIFE CONTEXT & LONG-TERM MEMORY:
${user.long_term_memory || "No long-term memory recorded."}
Athlete Primary Goal: ${goalContext.goalName} (${goalContext.goalDate || 'Target Date TBD'})
Gender: ${user.gender || "Prefer not to share"}
${(user.gender === "Female" || user.gender === "Prefer not to share" || user.gender === "Prefer not to say") && user.cycle_tracking_enabled !== 0 ? "IMPORTANT: Adjust training load taking the menstrual cycle into consideration. Distribute exercises carefully around the physically demanding days." : ""}
Schedule Boundaries:
${availabilityText}
Key Physiological Metrics: ${metricsText}
HEART-RATE ZONES:
${hrZonesText}
MUSCLE LOAD OVER THE LAST 7 DAYS:
${muscleStatusText}
RECENT STRENGTH SESSIONS:
${recentSetsText}
ACTIVE INJURIES/NIGGLES:
${nigglesText}
${userWorkoutsNotice}
${lockedChatNotice}
${recurringTrainingsNotice}
${constraintsNotice}

CONVERSATION WITH THE ATHLETE IN THE LAST 7 DAYS (each line starts with the date it was sent; anything they told you about the coming week, such as travel, illness, time pressure or wishes, MUST shape this plan):
${recentChatText}

${goalContext.promptContext}

${seasonBlock}

${methodBlock}

${detail.block}

CRITICAL RULES:
0. LANGUAGE PERSISTENCE & UNIFORMITY MANDATE: The athlete's preferred language is ${targetLanguageName} (${user.language || 'en'}). You MUST write all workout descriptions, details, analysis, and commentary fluently and exclusively in ${targetLanguageName}. NEVER mix Dutch and English within a sentence or use Dutch activity names inside English sentences (or vice-versa).
1. ACTIVITY TYPE (SPORT): The 'sport' field is REQUIRED for every workout in the JSON and MUST be exactly one of: 'Run', 'Bike', 'Swim', 'Strength', 'Rest'. Never leave it blank. For Strength workouts, you MUST include an "exerciseName" in each step.
2. DATES & SCHEDULE BOUNDARIES: You are generating a 7-day training plan for the coming week starting Monday ${dates[0]} and ending Sunday ${dates[6]}. Output workouts for these exact 7 dates adhering to daily availability:
${datesListWithAvailability}
3. SCHEDULE BOUNDARIES & DEDICATED REST DAYS (MANDATORY & UNBREAKABLE):
   You MUST strictly adhere to the athlete's daily schedule boundaries:
   ${restDaysDirective}
   Every active session must stay within that day's max duration limit.
3b. RECURRING NON-ROOKA ACTIVITIES: If any recurring non-Rooka activities are listed in ATHLETE'S RECURRING PERIODICAL SESSIONS above (e.g. hockey, spinning, tennis, club sports), you MUST include a workout entry on that exact day representing this activity. Set 'sport' to the plan sport given for that session (the athlete records it on their watch as that sport), use the exact session name as the description, set an appropriate target_rooka reflecting the duration and intensity (e.g. 40-70), and in 'details' describe the session and coaching notes on how it fits into their weekly athletic development. Balance the athlete's other workouts, intensities, and recovery days around these sessions. The only exception is a date listed under RACE WEEK EXCEPTION.
3b-2. SUMMARY = CALENDAR: Every day you describe in your summary must match the JSON for that date. Never call a day a rest day when the JSON has a workout on it, and never mention a session the JSON doesn't have.
3c. TRAVEL, VACATION, HOLIDAYS & SPECIAL CONSTRAINTS (CRITICAL): Follow HARD TRAINING CONSTRAINTS exactly, then check ATHLETE LIFE CONTEXT & LONG-TERM MEMORY and the recent CONVERSATION. If the athlete is traveling, on holiday, away from home, lacks gym/equipment access, or is recovering from illness/injury in this week, you MUST adapt the entire weekly plan to fit those exact constraints:
   - Do NOT schedule gym/strength workouts with barbells, machines, or heavy weights if they do not have gym access while traveling (prescribe bodyweight mobility or omit strength).
   - Do NOT schedule indoor bike FTP sessions or road bike workouts if they do not have their bike on vacation.
   - Do NOT schedule punishing VO2max / Z4 intervals if the user agreed to flexible aerobic Zone 2 daylight running while traveling.
   - Respect their travel reality completely and maintain aerobic fitness without causing stress or guilt.
4. MUSCLE LOAD: Any group listed HIGH is heavily loaded. Do not schedule consecutive sessions overloading that group.
5. INJURIES: Respect active niggles and substitute lower impact activities where necessary.
6. TARGETS & METRIC PARITY MANDATE (CRITICAL):
   - Metric units exclusively (km, kg, km/h, meters). Distance condition values must be in pure meters (e.g., use 5000 for 5km, 1000 for 1km).
   - TIME UNITS: "time" is MINUTES (a 10-minute warm-up is "condition_type": "time", "condition_value": 10). "time_sec" is SECONDS (holds, rests and short reps: 90 seconds is "condition_type": "time_sec", "condition_value": 90). Never put seconds in "time": a warm-up of "time" 600 runs for 10 hours on the athlete's watch.
   - METRIC PARITY RULE: The structured metric you assign to each step MUST strictly match the coaching metric you prescribe in your conversational summary and workout 'details'!
   - EXACT RUNNING PACE: Whenever you prescribe a specific running pace in text or details (e.g. "run at 4:15 pace", "5:00 min/km", "threshold pace 4:05"): you MUST set "target_type": "pace.exact" and "target_value": "4:15" (pure mm:ss string, NEVER include "min/km" in target_value!). NEVER substitute or default to "heart.rate.zone" when you gave the athlete a pace target!
   - PACE ZONES: For a pace zone instead of an exact pace: set "target_type": "pace.zone" and "zone": <1-5>.
   - EXACT CYCLING POWER: If you prescribe wattage/power (e.g. 250W): set "target_type": "power.exact" and set "target_value": "250" (do NOT include "W" in target_value!).
   - POWER ZONES: For a power zone instead of an exact wattage: set "target_type": "power.zone" and "zone": <1-7>.
   - HEART RATE ZONES: ONLY set "target_type": "heart.rate.zone" and "zone": <1-5> when you are explicitly prescribing heart rate training (e.g. Zone 2 aerobic base run, Zone 1 recovery, or HR cap).
   - OPEN / NO TARGET: For warmup, cooldown, mobility drills, or open efforts: set "target_type": "no.target".
7. STRENGTH & MULTI-EXERCISE PARITY (CRITICAL):
   - EVERY exercise, station, carry, lift, or core movement prescribed in 'details' MUST have its own corresponding repeat block or step in the 'steps_json' array!
   - NEVER output only 1 exercise in 'steps_json' when you prescribed multiple exercises in 'details'! If you prescribe 3 exercises (e.g. Barbell Back Squat, Farmers Carry, and Pallof Press), you MUST output 3 separate repeat blocks in 'steps_json'.
   - For each strength/functional step, include:
     * "exerciseName": exact movement name (e.g., "Barbell Back Squat", "Farmers Carry", "Pallof Press").
     * "condition_type": "reps" (for reps), "distance" (in meters for carries/sleds, e.g. 100), or "time_sec" (for planks/holds, in seconds).
     * "condition_value": number of reps, meters, or seconds (seconds only with "time_sec").
     * "weight": load in kg if applicable (e.g., 60 or 20).
     * "target_type": "weight" (or "no.target").
     * A "rest" step between sets with "condition_type": "time_sec" and seconds in "condition_value" (e.g., 60 or 90).
     * Moves done per side (dead bugs, lunges, single-leg bridges): "condition_value" is the TOTAL for both sides (3x12 per side is 24 per set); say "per side" in 'details'.
   - SESSION LENGTH: The app times a session from its steps: about 3 seconds per rep plus 15 seconds per set, plus every rest, warm-up and cool-down. The steps MUST add up to the length you state in 'description', 'details' or your summary. If you say 30 minutes, add sets, exercises or rest until the steps reach about 30 minutes.
   - For Warmup and Cooldown steps, ALWAYS include "exerciseName" describing the dynamic mobility or stretches (e.g. "Cossack Squats & Inchworms", "Couch Stretch & Pigeon Pose").
7b. ${STRENGTH_RULE}
7c. ${SWIM_STEP_RULE}
8. WORKOUT DETAILS: Follow the DETAIL LEVEL block above for how much to write in 'details'. Keep 'steps_json' fully structured whatever the detail level, and keep 100% parity between the exercises named in 'details' and the step blocks in 'steps_json'.
9. FORMAT: You must append a JSON code block at the very end of your response containing the array of 7 days:
\`\`\`json
[
  {
    "date": "${dates[0]}",
    "sport": "Run",
    "description": "Easy run",
    "target_rooka": 45,
    "details": "Builds your aerobic engine. Keep it easy enough to chat in full sentences the whole way.",
    "steps_json": "[{\\"type\\": \\"warmup\\", \\"exerciseName\\": \\"A-Skips & Ankle Rocks\\", \\"condition_type\\": \\"time\\", \\"condition_value\\": 10, \\"target_type\\": \\"no.target\\"}, {\\"type\\": \\"interval\\", \\"exerciseName\\": \\"Zone 2 Aerobic Base\\", \\"condition_type\\": \\"time\\", \\"condition_value\\": 45, \\"target_type\\": \\"heart.rate.zone\\", \\"zone\\": 2}, {\\"type\\": \\"cooldown\\", \\"exerciseName\\": \\"Strides & Calf Mobility\\", \\"condition_type\\": \\"time\\", \\"condition_value\\": 10, \\"target_type\\": \\"no.target\\"}]"
  },
  {
    "date": "${dates[1]}",
    "sport": "Run",
    "description": "Intervals",
    "target_rooka": 70,
    "details": "Your key session this week. Comfortably hard (about 4:10/km), with an easy 90-second jog between reps.",
    "steps_json": "[{\\"type\\": \\"warmup\\", \\"exerciseName\\": \\"Dynamic Warmup Jog\\", \\"condition_type\\": \\"time\\", \\"condition_value\\": 10, \\"target_type\\": \\"no.target\\"}, {\\"type\\": \\"repeat\\", \\"iterations\\": 5, \\"steps\\": [{\\"type\\": \\"interval\\", \\"exerciseName\\": \\"1000m Threshold\\", \\"condition_type\\": \\"distance\\", \\"condition_value\\": 1000, \\"target_type\\": \\"pace.exact\\", \\"target_value\\": \\"4:10\\"}, {\\"type\\": \\"rest\\", \\"condition_type\\": \\"time_sec\\", \\"condition_value\\": 90, \\"target_type\\": \\"heart.rate.zone\\", \\"zone\\": 1}]}, {\\"type\\": \\"cooldown\\", \\"exerciseName\\": \\"Easy Recovery Jog\\", \\"condition_type\\": \\"time\\", \\"condition_value\\": 10, \\"target_type\\": \\"no.target\\"}]"
  },
  {
    "date": "${dates[2]}",
    "sport": "Strength",
    "description": "Strength: heavy legs",
    "target_rooka": 45,
    "details": "${STRENGTH_EXAMPLE_DETAILS}",
    "steps_json": ${JSON.stringify(JSON.stringify(STRENGTH_EXAMPLE_STEPS))}
  }
]
\`\`\``;

  // An agreed race plan this week: the planner uses its paces, not the goal pace.
  const racePlanLine = await raceDayWorkout.racePlanPromptLine(userId, dates).catch(() => null);
  const userPrompt = `Please build my training plan for the upcoming week (Monday ${dates[0]} to Sunday ${dates[6]}) in ${targetLanguageName}.
Current Date & Time: ${nowDayName} ${nowDayAMS} at ${nowHM} (${periodOfDay}).
Current Training Phase: ${phase}
Fitness (CTL): ${ctl}
Fatigue (ATL): ${atl}
Form (TSB): ${tsb}

SUMMARY GREETING & DATE TRUTH (CRITICAL):
- Right now it is ${nowDayName} ${nowDayAMS} (${periodOfDay}), and you are sharing/updating the weekly plan for Monday ${dates[0]} to Sunday ${dates[6]}.
- This is a weekly plan message, NOT a daily morning check-in or race-morning send-off (even if recent messages in CONVERSATION WITH THE ATHLETE start with "Good morning"). NEVER open with "Good morning" (or morning wake-up greetings) when it is ${periodOfDay}, and never write as if ${dates[0]} has already begun when ${nowDayAMS} < ${dates[0]} (for example, on Sunday ${nowDayAMS}, Monday ${dates[0]} is tomorrow, not today).

Analyze my current Form (TSB) and muscle readiness. Give me a brief, punchy coaching summary of this week's focus, followed by the JSON block for Monday to Sunday.${options.replanNote ? `\n\n${options.replanNote}` : ''}${racePlanLine ? `\n\n${racePlanLine}` : ''}`;

  // Why the last reply gave no plan; logged if the week falls back to the generic plan.
  let planFailure = '';

  const callPlanner = async (prompt) => {
    try {
      // A whole week thinks for ~9k tokens and sometimes ran past the default 90 s
      // (Tharaka's race-move replan, 24 Nov 2026), so the planner gets 3 minutes.
      return await generateWithFallback(prompt, systemPrompt, null, null, userId, poolType, false, { language: user.language, timeoutMs: PLANNER_TIMEOUT_MS });
    } catch (errAi) {
      console.warn(`[WeeklyPlan] AI generation warning for user ${userId}:`, errAi.message);
      planFailure = `AI call failed: ${errAi.message}`;
      return '';
    }
  };

  // Reads the 7-day array from the reply: a ```json block (also when the closing fence is
  // missing or the block isn't tagged), or a bare array.
  const parsePlan = (reply) => {
    if (!reply) return [];
    const fenced = reply.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/);
    const candidates = [fenced && fenced[1], reply];
    for (const text of candidates) {
      if (!text) continue;
      const start = text.indexOf('[');
      const end = text.lastIndexOf(']');
      if (start === -1 || end <= start) continue;
      try {
        const parsed = JSON.parse(text.slice(start, end + 1));
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {}
    }
    planFailure = `no readable plan in the reply (${reply.length} chars, ends with ${JSON.stringify(reply.slice(-80))})`;
    return [];
  };

  // Filter and sanitize plan data; days agreed in chat are never replaced.
  const validSports = new Set(['Run', 'Bike', 'Swim', 'Strength', 'Rest']);
  const sanitize = (rawPlan) => rawPlan.map((item, idx) => {
    const assignedDate = dates.includes(item.date) ? item.date : (dates[idx] || dates[0]);
    // "Rest, no tennis" stays a rest day; settleRecurringSessions decides about the tennis.
    const skipped = item.sport === 'Rest' && clubSport.namesSkippedSession(item.description);
    const recurring = skipped ? null : findRecurringSession({ date: assignedDate, description: item.description }, dateToRecurringMap);
    // A "rest day and football" entry is a match day: stored as a run, like the recurring sessions.
    const sport = recurring
      ? plannedSportForRecurring(recurring)
      : clubSport.planEntrySport(validSports.has(item.sport) ? item.sport : 'Run', item.description);
    const description = item.description || (sport === 'Rest' ? 'Rest & Recovery' : `${sport} Session`);
    const details = item.details || '';
    // Seconds written into "time" (a warm-up of 600) become "time_sec" before the load is scored (ROO-30).
    const stepsJson = require('./stepUnits').normalizeStepsJson(typeof item.steps === 'object'
      ? JSON.stringify(item.steps)
      : typeof item.steps_json === 'object'
      ? JSON.stringify(item.steps_json)
      : (typeof item.steps_json === 'string' ? item.steps_json : '[]'));

    const targetRooka = planDayTargetRooka({
      sport,
      target_rooka: item.target_rooka,
      steps_json: stepsJson,
    }) || (sport === 'Rest' ? 0 : Math.round(40 * sportDensityMultiplier(sport)));

    return {
      date: assignedDate,
      sport,
      description,
      target_rooka: targetRooka,
      details,
      steps_json: stepsJson,
      source: 'coach',
      method: sport === 'Rest' ? null : trainingMethods.cleanMethodKey(item.method),
    };
  }).filter((day) => !lockedDates.has(day.date));

  let aiReply = await callPlanner(userPrompt);
  let planData = parsePlan(aiReply);
  if (planData.length === 0) {
    // One more try before the generic week: its sessions have no steps, so a strength day
    // shows up without a single exercise.
    console.warn(`[WeeklyPlan] No plan for user ${userId} (${planFailure}); asking again.`);
    // When every model was busy (as for one athlete on 25 Oct), asking again straight away
    // meets the same rush. Only the Sunday job calls this, so nobody is kept waiting.
    if (planFailure.startsWith('AI call failed')) {
      await new Promise((r) => setTimeout(r, options.retryDelayMs ?? 60000));
    }
    aiReply = await callPlanner(
      `${userPrompt}\n\nYour previous answer could not be read. Reply with a short summary followed by the complete \`\`\`json block for all 7 days, and make sure the block is closed.`
    );
    planData = parsePlan(aiReply);
  }
  const usedFallback = planData.length === 0;
  if (usedFallback && keptDates.length > 0) {
    console.error(`[WeeklyPlan] Replan for user ${userId} failed (${planFailure}); the existing plan stays.`);
    return { skipped: true, reason: `AI plan failed (${planFailure}); existing plan kept` };
  }
  // Fallback to structured schedule if AI did not return a valid array
  if (usedFallback) {
    console.error(`[WeeklyPlan] FALLBACK week for user ${userId}: ${planFailure}`);
    planData = buildFallbackPlan(dates, guessPrimarySport(user.athlete_context), user.language);
  }
  let sanitizedPlan = sanitize(planData);

  // Availability rest day violation check & regeneration
  const availViolations = findAvailabilityViolations(sanitizedPlan, availMap, dateToRecurringMap);
  if (!usedFallback && availViolations.length > 0) {
    console.warn(`[WeeklyPlan] Draft for user ${userId} broke ${availViolations.length} dedicated rest day(s); regenerating.`);
    const retryReply = await callPlanner(
      `${userPrompt}\n\nCRITICAL CORRECTION REQUIRED: Your previous draft violated the athlete's dedicated REST DAYS:\n${availViolations.map((v) => `- ${v.reason}`).join('\n')}\nOn these exact dates, you MUST set "sport": "Rest", "target_rooka": 0, "steps_json": "[]". Move any workouts to available days. Rebuild the 7 days now.`
    );
    const retryPlan = parsePlan(retryReply);
    if (retryPlan.length > 0) {
      aiReply = retryReply;
      sanitizedPlan = sanitize(retryPlan);
    }
  }

  // A draft that breaks a constraint gets one regeneration with the violations spelled out;
  // whatever still breaks one after that is repaired in code below.
  if (!usedFallback && constraints.length > 0) {
    const violations = constraintsService.findViolations(sanitizedPlan, constraints);
    if (violations.length > 0) {
      console.warn(`[WeeklyPlan] Draft for user ${userId} broke ${violations.length} constraint(s); regenerating.`);
      const retryReply = await callPlanner(
        `${userPrompt}\n\nIMPORTANT: Your previous draft broke the athlete's HARD TRAINING CONSTRAINTS:\n${constraintsService.describeViolations(violations)}\nRebuild the full week so every workout satisfies them. Do not mention this correction in your summary.`
      );
      const retryPlan = parsePlan(retryReply);
      if (retryPlan.length > 0) {
        aiReply = retryReply;
        sanitizedPlan = sanitize(retryPlan);
      }
    }
  }

  // Every recurring session is planned, skipped for race week, or put back; the coach's message
  // gets a line for whatever changes here (weekReconcile.js). A backup week has no coach's choice
  // behind it, so nothing counts as skipped there.
  const settled = weekReconcile.settleRecurringSessions(sanitizedPlan, {
    recurringByDate: dateToRecurringMap,
    skipDates: usedFallback ? new Set() : raceWeek,
    lockedDates,
    lang: user.language,
    buildSession: (rt, date) => ({
      date,
      sport: plannedSportForRecurring(rt),
      description: rt.title,
      target_rooka: rt.intensity === 'hard' ? 65 : rt.intensity === 'easy' ? 30 : 45,
      details: (RECURRING_DETAILS[user.language] || RECURRING_DETAILS.en)(rt.title, rt.duration_minutes || 60, rt.start_time),
      steps_json: '[]',
      source: 'recurring',
    }),
  });
  sanitizedPlan = settled.plan;

  // Guarantee constraints: nothing that breaks a constraint reaches the calendar.
  const { plan: compliantPlan, changes: constraintChanges } = constraintsService.repairPlan(sanitizedPlan, constraints, user.language);
  if (constraintChanges.length > 0) {
    console.warn(`[WeeklyPlan] Repaired ${constraintChanges.length} workout(s) for user ${userId} to fit constraints.`);
  }
  sanitizedPlan = compliantPlan;

  // Final guarantee: dedicated rest days are NEVER violated; workouts on rest days are moved to available days
  // (in race week not to a day the coach chose for rest).
  const beforeRestRepair = sanitizedPlan;
  sanitizedPlan = repairAvailabilityViolations(sanitizedPlan, availMap, dates, user.language, lockedDates, dateToRecurringMap, raceWeek);
  const planChanges = usedFallback
    ? []
    : [...settled.changes, ...weekReconcile.describeMoves(beforeRestRepair, sanitizedPlan)];

  const unlockedList = [...unlockSet].filter((d) => replaceDates.includes(d));
  const unlockSql = unlockedList.length > 0 ? ` OR date IN (${unlockedList.map(() => '?').join(',')})` : '';
  const keepChatClause = options.replaceChatPlans ? '' : ` AND (NOT (source = 'coach' AND COALESCE(origin, '') = 'chat')${unlockSql})`;

  // 8. Atomic Database Write:
  // First archive existing coach/recurring workouts that are being replaced so user can recover if desired
  if (replaceDates.length > 0) {
    await new Promise((resolve) => {
      const placeholders = replaceDates.map(() => '?').join(',');
      const archiveParams = options.replaceChatPlans
        ? [userId, ...replaceDates]
        : [userId, ...replaceDates, ...unlockedList];
      db.run(
        `INSERT INTO deleted_micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source)
         SELECT user_id, date, sport, description, target_rooka, details, steps_json, source
         FROM micro_plan
         WHERE user_id = ? AND date IN (${placeholders}) AND (source = 'coach' OR source = 'recurring' OR source IS NULL)${keepChatClause}
           AND sport IS NOT NULL AND LOWER(sport) != 'rest'`,
        archiveParams,
        (archiveErr) => {
          if (archiveErr) console.error(`[WeeklyPlan] Error archiving prior plan for user ${userId}:`, archiveErr);
          resolve();
        }
      );
    });

    // Remove existing coach/recurring generated workouts for these dates, leaving user-created workouts intact
    await new Promise((resolve) => {
      const placeholders = replaceDates.map(() => '?').join(',');
      const deleteParams = options.replaceChatPlans
        ? [userId, ...replaceDates]
        : [userId, ...replaceDates, ...unlockedList];
      db.run(
        `DELETE FROM micro_plan 
         WHERE user_id = ? AND date IN (${placeholders}) AND (source = 'coach' OR source = 'recurring' OR source = 'template' OR source IS NULL)${keepChatClause}`,
        deleteParams,
        (err) => {
          if (err) console.error(`[WeeklyPlan] Error clearing prior plan for user ${userId}:`, err);
          resolve();
        }
      );
    });
  }

  const insertStmt = db.prepare(`
    INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source, origin, method)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'weekly_job', ?)
  `);

  sanitizedPlan.forEach((day) => {
    insertStmt.run(
      userId,
      day.date,
      day.sport,
      day.description,
      day.target_rooka,
      day.details,
      day.steps_json,
      day.source || 'coach',
      day.method || null
    );
  });

  await new Promise((resolve) => insertStmt.finalize(() => resolve()));
  await coachingTopics.markTopicIntroduced(userId, detail.newTopic).catch(() => {});
  // A race this week with a race plan: the race day takes the plan's pacing (raceDayWorkout.js).
  for (const d of replaceDates) {
    const r = await raceDayWorkout.applyRacePlanToRaceDay(userId, d).catch(() => null);
    if (r && r.applied) console.log(`[WeeklyPlan] race day ${d} for user ${userId} follows the race plan (${r.time})`);
  }

  // 9. Coach Acknowledgement in chat history
  let coachNote = aiReply ? aiReply.replace(/```json[\s\S]*?```/, "").trim() : "";
  coachNote = coachNote.replace(/[^.!?\n]*:\s*$/i, "").trim();
  coachNote = sanitizeWeeklyPlanCoachNote(coachNote, nowHM, user.language);

  if ((!coachNote || coachNote.length < 10) && options.fallbackNote) {
    coachNote = options.fallbackNote(user.language);
  }
  if (!coachNote || coachNote.length < 10) {
    coachNote = user.language === 'nl'
      ? `Ik heb zojuist je trainingsschema voor komende week (maandag ${dates[0]} t/m zondag ${dates[6]}) klaargezet. Check je dashboard en laten we er een sterke week van maken!`
      : user.language === 'de'
      ? `Ich habe deinen Trainingsplan für die kommende Woche (Montag ${dates[0]} bis Sonntag ${dates[6]}) vorbereitet. Schau auf dein Dashboard – lass uns Vollgas geben!`
      : user.language === 'es'
      ? `He preparado tu plan de entrenamiento para la próxima semana (lunes ${dates[0]} a domingo ${dates[6]}). ¡Revisa tu panel y a darlo todo!`
      : user.language === 'fr'
      ? `J'ai préparé ton programme d'entraînement pour la semaine prochaine (du lundi ${dates[0]} au dimanche ${dates[6]}). Regarde ton tableau de bord et allons-y à fond !`
      : user.language === 'pt'
      ? `Preparei o teu plano de treino para a próxima semana (de segunda ${dates[0]} a domingo ${dates[6]}). Vê o teu painel e vamos dar tudo!`
      : `I've just built and pushed your training schedule for the coming week (Monday ${dates[0]} to Sunday ${dates[6]}). Check your calendar—let's make it a great week!`;
  }
  const changeLines = weekReconcile.changesForChat(planChanges, user.language);
  if (changeLines) coachNote += `\n\n${changeLines}`;
  if (constraintChanges.length > 0) {
    coachNote += `\n\n${constraintsService.describeChangesForChat(constraintChanges, user.language)}`;
  }

  const planPayloadJson = JSON.stringify({
    type: options.replanNote ? 'weekly_replan' : 'weekly_plan',
    weekStart: dates[0],
  });

  db.run(
    `INSERT INTO chat_history (user_id, role, content, mood, payload_json) VALUES (?, 'coach', ?, 'hype', ?)`,
    [userId, coachNote, planPayloadJson],
    (err) => {
      if (err) console.error(`[WeeklyPlan] Error inserting coach chat message for user ${userId}:`, err);
    }
  );

  // 10. Real-time updates & Push Notifications
  sendSSEEvent(userId, 'plan_updated', {
    dates,
    count: sanitizedPlan.length,
    timestamp: new Date().toISOString(),
  });
  sendSSEEvent(userId, 'unread_message', {
    message: coachNote,
    mood: 'hype',
  });

  if (options.notify !== false) sendPushToUser(userId, {
    title: i18n.t(user.language, 'push.weeklyPlanReady.title'),
    body: i18n.t(user.language, 'push.weeklyPlanReady.body', { coach: coachName }),
    data: { url: '/(tabs)/coach', type: 'plan_updated', dates },
    badge: 1,
  }).catch((err) => console.error(`[WeeklyPlan] Push error for user ${userId}:`, err?.message));

  return {
    success: true,
    userId,
    targetDates: dates,
    workoutsCount: sanitizedPlan.length,
  };
}

/**
 * Safeguard for inactive users (any tier):
 * Sends a polite notification and coach chat inquiry asking if they want to plan the next week with the coach.
 * When a template week was written (options.hasTemplatePlan), the message says so and invites the
 * athlete to have the coach tailor it. This costs ZERO LLM tokens.
 */
async function sendInactiveUserWeeklyPlanInquiry(user, options = {}) {
  const hasTemplatePlan = Boolean(options.hasTemplatePlan);
  const userId = user.id;
  const coachName = resolveCoachName(user);
  const lang = user.language || 'en';
  const displayName = user.username || '';

  // Prevent duplicate outreach if the job is re-run on the same day
  const alreadySent = await new Promise((resolve) => {
    db.get(
      `SELECT id FROM chat_history 
       WHERE user_id = ? AND role = 'coach' 
         AND (content LIKE '%trainingsschema%' OR content LIKE '%training plan%' OR content LIKE '%Trainingsplan%' OR content LIKE '%plan de entrenamiento%' OR content LIKE '%programme d''entraînement%' OR content LIKE '%plano de treino%')
         AND substr(timestamp, 1, 10) = date('now')
       LIMIT 1`,
      [userId],
      (err, row) => resolve(!!row)
    );
  });

  let pushTitle = `Plan next week with Coach ${coachName}?`;
  let pushBody = `Hey ${displayName}! Would you like me to prepare your training schedule for next week? Tap to chat!`;
  let chatMessage = `Hey ${displayName}! I noticed we haven't trained together much this past week. Would you like me to build a personalized training plan for the coming week? Just reply here with your schedule or goals, or let me know "let's do it" and I'll tailor the week for you!`;

  if (lang === 'nl') {
    pushTitle = `Komende week inplannen met Coach ${coachName}?`;
    pushBody = `Hey ${displayName}! Zullen we samen je trainingen voor komende week plannen? Tik hier om te openen!`;
    chatMessage = `Hey ${displayName}! Ik zag dat we afgelopen week wat minder getraind hebben. Zullen we samen je schema voor komende week inplannen? Laat me hier weten wat je doelen of beschikbaarheid zijn, of zeg gewoon "maak maar een schema" en ik zet het voor je klaar!`;
  } else if (lang === 'de') {
    pushTitle = `Nächste Woche mit Coach ${coachName} planen?`;
    pushBody = `Hey ${displayName}! Wollen wir dein Training für die kommende Woche vorbereiten? Tippe hier!`;
    chatMessage = `Hey ${displayName}! Ich habe gesehen, dass wir letzte Woche etwas ruhiger unterwegs waren. Möchtest du, dass wir dein Training für die kommende Woche zusammen planen? Sag mir einfach hier Bescheid oder antworte mit "Erstelle einen Plan" und ich lege los!`;
  } else if (lang === 'es') {
    pushTitle = `¿Planificamos la semana con Coach ${coachName}?`;
    pushBody = `¡Hola ${displayName}! ¿Te gustaría que preparemos tus entrenamientos de la próxima semana? ¡Toca aquí!`;
    chatMessage = `¡Hola ${displayName}! He notado que hemos entrenado un poco menos esta semana. ¿Te gustaría que preparemos juntos tu plan de entrenamiento para la próxima semana? ¡Dime tus objetivos o disponibilidad por aquí y lo organizamos!`;
  } else if (lang === 'fr') {
    pushTitle = `Planifier la semaine avec Coach ${coachName} ?`;
    pushBody = `Salut ${displayName} ! Tu veux préparer tes entraînements pour la semaine prochaine ? Touche ici !`;
    chatMessage = `Salut ${displayName} ! J'ai remarqué qu'on a un peu moins bougé cette semaine. Tu veux qu'on prépare ton programme d'entraînement pour la semaine prochaine ensemble ? Dis-moi ce qui t'arrange par ici et je m'en occupe !`;
  } else if (lang === 'pt') {
    pushTitle = `Planear a próxima semana com o coach ${coachName}?`;
    pushBody = `Olá ${displayName}! Queres preparar os teus treinos para a próxima semana? Toca aqui!`;
    chatMessage = `Olá ${displayName}! Reparei que treinámos um pouco menos esta semana. Queres que preparemos juntos o teu plano de treino para a próxima semana? Diz-me aqui os teus objetivos ou a tua disponibilidade e eu trato do resto!`;
  }

  // Template week written: tell the athlete it's there and offer to tailor it.
  // Keep the dedupe keywords above ("training plan", "trainingsschema", ...) in every variant.
  if (hasTemplatePlan) {
    const tpl = {
      en: {
        title: `Your week is ready`,
        body: `Coach ${coachName} set up a standard training plan for you. Tap to make it your own.`,
        chat: `Hey ${displayName}! I've put a standard training plan in your calendar for the coming week, so you have something to work with. Want me to tailor it to your schedule, energy and goals? Just reply here and we'll adjust it together!`,
      },
      nl: {
        title: `Je week staat klaar`,
        body: `Coach ${coachName} heeft een standaard trainingsschema voor je klaargezet. Tik om het persoonlijk te maken.`,
        chat: `Hey ${displayName}! Ik heb een standaard trainingsschema voor komende week in je agenda gezet, zodat je meteen aan de slag kunt. Zal ik het afstemmen op jouw planning, energie en doelen? Reageer hier en we passen het samen aan!`,
      },
      de: {
        title: `Deine Woche ist bereit`,
        body: `Coach ${coachName} hat dir einen Standard-Trainingsplan erstellt. Tippe, um ihn anzupassen.`,
        chat: `Hey ${displayName}! Ich habe dir einen Standard-Trainingsplan für die kommende Woche in den Kalender gelegt, damit du direkt loslegen kannst. Soll ich ihn an deinen Zeitplan, deine Energie und deine Ziele anpassen? Antworte einfach hier!`,
      },
      es: {
        title: `Tu semana está lista`,
        body: `Coach ${coachName} te ha preparado un plan de entrenamiento estándar. Toca para personalizarlo.`,
        chat: `¡Hola ${displayName}! He puesto un plan de entrenamiento estándar en tu calendario para la próxima semana, para que tengas algo con lo que empezar. ¿Quieres que lo adapte a tu horario, energía y objetivos? ¡Respóndeme aquí y lo ajustamos juntos!`,
      },
      fr: {
        title: `Ta semaine est prête`,
        body: `Coach ${coachName} t'a préparé un programme d'entraînement standard. Touche pour le personnaliser.`,
        chat: `Salut ${displayName} ! J'ai mis un programme d'entraînement standard dans ton calendrier pour la semaine prochaine, pour que tu aies une base. Tu veux que je l'adapte à ton emploi du temps, ton énergie et tes objectifs ? Réponds-moi ici !`,
      },
      pt: {
        title: `A tua semana está pronta`,
        body: `O coach ${coachName} preparou-te um plano de treino padrão. Toca para o personalizar.`,
        chat: `Olá ${displayName}! Pus um plano de treino padrão no teu calendário para a próxima semana, para teres por onde começar. Queres que o adapte à tua agenda, energia e objetivos? Responde-me aqui e ajustamos juntos!`,
      },
    }[lang] || null;
    const chosen = tpl || {
      title: `Your week is ready`,
      body: `Coach ${coachName} set up a standard training plan for you. Tap to make it your own.`,
      chat: `Hey ${displayName}! I've put a standard training plan in your calendar for the coming week, so you have something to work with. Want me to tailor it to your schedule, energy and goals? Just reply here and we'll adjust it together!`,
    };
    pushTitle = chosen.title;
    pushBody = chosen.body;
    chatMessage = chosen.chat;
  }

  if (!alreadySent) {
    db.run(
      `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'coach', ?, 'friendly')`,
      [userId, chatMessage],
      (err) => {
        if (err) console.error(`[WeeklyPlanInquiry] Error inserting chat message for user ${userId}:`, err?.message);
      }
    );

    sendSSEEvent(userId, 'unread_message', {
      message: chatMessage,
      mood: 'friendly',
    });
  }

  try {
    await sendPushToUser(userId, {
      title: pushTitle,
      body: pushBody,
      data: { url: '/(tabs)/coach', type: 'coach_plan_inquiry' },
      badge: 1,
    });
  } catch (pushErr) {
    console.warn(`[WeeklyPlanInquiry] Push notification warning for user ${userId}:`, pushErr?.message);
  }
}

/**
 * Weekly Scheduled Cron Job:
 * Runs on Sunday evening and plans the coming week.
 *
 * Who gets an AI-generated plan (same rule for every subscription tier — the coach's plan is
 * the core product, rooka+ only adds more coach messages to discuss it):
 *   - athletes who used the app in the last 7 days (users.last_active_at, set by any
 *     authenticated app request), and
 *   - admin accounts (internal testing).
 * Background signals such as Strava/device syncs, push-token refreshes or weight imports do NOT
 * count as using the app, so we don't spend LLM tokens on athletes who never open rooka.
 *
 * Everyone else gets a friendly push notification + coach chat inquiry asking whether they'd
 * like to plan the coming week together.
 */
async function runWeeklyWorkoutPlanningJob(options = {}) {
  console.log('🗓️ [CRON] Starting Sunday weekly workout planning job...');
  let weekInfo;
  if (options.dates && Array.isArray(options.dates) && options.dates.length > 0) {
    weekInfo = {
      mondayStr: options.dates[0],
      sundayStr: options.dates[options.dates.length - 1],
      dates: options.dates,
    };
  } else if (options.targetWeek === 'current' || options.currentWeek) {
    weekInfo = getCurrentWeekMonToSun(options.baseDate || new Date());
  } else {
    weekInfo = getUpcomingWeekMonToSun(options.baseDate || new Date());
  }
  const { mondayStr, sundayStr, dates } = weekInfo;
  console.log(`📅 [CRON] Generating week: ${mondayStr} (Monday) to ${sundayStr} (Sunday)`);

  const userFilterSql = options.userId ? ` AND u.id = ?` : ``;
  const userFilterParams = options.userId ? [options.userId] : [];

  const users = await new Promise((resolve) => {
    db.all(
      `SELECT u.id, u.username, u.subscription_tier, u.role, u.language, u.coach_name, u.coach_tone,
         CASE WHEN u.role = 'admin' THEN 1 ELSE 0 END AS is_admin,
         CASE
           WHEN u.last_active_at IS NOT NULL AND u.last_active_at >= datetime('now', '-7 days') THEN 1
           ELSE 0
         END AS is_active_recently
       FROM users u 
       WHERE u.deleted_at IS NULL${userFilterSql}`,
      userFilterParams,
      (err, rows) => {
        if (err) {
          console.error('❌ [CRON] Error querying users for weekly planning:', err);
          return resolve([]);
        }
        resolve(rows || []);
      }
    );
  });

  if (!users || users.length === 0) {
    console.log('ℹ️ [CRON] No active users found.');
    return { successCount: 0, failCount: 0, inquiryCount: 0, templateCount: 0, total: 0, targetDates: dates };
  }

  const eligibleForAutoPlan = users.filter((u) => u.is_admin === 1 || u.is_active_recently === 1);
  const inactiveUsers = users.filter((u) => u.is_admin === 0 && u.is_active_recently === 0);

  console.log(
    `👥 [CRON] Total users: ${users.length} | Auto-plan (active in app last 7 days): ${eligibleForAutoPlan.length} | Inactive (safeguarded, inquiry only): ${inactiveUsers.length}`
  );

  let successCount = 0;
  let failCount = 0;
  let inquiryCount = 0;
  let templateCount = 0;

  // 1. Generate full AI weekly workout plan for athletes active in the app
  for (const user of eligibleForAutoPlan) {
    try {
      console.log(`⚡ [CRON] Generating weekly plan for ${user.username} (ID: ${user.id}, Tier: ${user.subscription_tier || 'free'})...`);
      // Two weeks well under target: rebuild the season from what they actually do.
      await seasonPlan.adaptSeasonToReality(user.id).catch((e) => console.warn(`[Season] adapt failed for ${user.id}:`, e.message));
      const planRes = await generateWeeklyPlanForUser(user.id, dates, { poolType: 'common' });
      if (planRes && planRes.skipped) {
        console.warn(`⚠️ [CRON] Skipped weekly plan for ${user.username} (ID: ${user.id}): ${planRes.reason}`);
      } else {
        successCount++;
        console.log(`✅ [CRON] Successfully scheduled coming week for ${user.username}`);
      }

      // Rate limit pacing to avoid Gemini API quota bursts
      await new Promise((r) => setTimeout(r, 450));
    } catch (err) {
      failCount++;
      console.error(`❌ [CRON] Error generating plan for ${user.username} (ID: ${user.id}):`, err.message);
    }
  }

  // 2. Safeguard for inactive users (any tier): Skip heavy LLM generation, send coach inquiry notification
  for (const user of inactiveUsers) {
    try {
      let templateResult = { written: false };
      try {
        templateResult = await generateTemplatePlanForUser(user.id, dates);
        if (templateResult.written) templateCount++;
      } catch (tplErr) {
        console.error(`❌ [CRON] Template plan failed for ${user.username} (ID: ${user.id}):`, tplErr.message);
      }
      console.log(`📨 [CRON] Sending weekly plan inquiry notification to inactive user ${user.username} (ID: ${user.id})...`);
      await sendInactiveUserWeeklyPlanInquiry(user, { hasTemplatePlan: Boolean(templateResult.written) });
      inquiryCount++;
    } catch (err) {
      console.error(`❌ [CRON] Error sending plan inquiry to ${user.username} (ID: ${user.id}):`, err.message);
    }
  }

  console.log(
    `🏁 [CRON] Completed Sunday weekly workout planning. Plans generated: ${successCount}, Failures: ${failCount}, Template weeks: ${templateCount}, Inquiries sent: ${inquiryCount}`
  );

  return {
    successCount,
    failCount,
    inquiryCount,
    templateCount,
    total: users.length,
    autoPlanned: eligibleForAutoPlan.length,
    safeguarded: inactiveUsers.length,
    targetDates: dates,
  };
}

/** Time per rep and per set when a workout prescribes reps instead of minutes.
 * Shared with src/utils/format.ts: keep the two identical. */
const REP_SECONDS = 3;
const SET_SETUP_SECONDS = 15;

/**
 * The minutes a text states for the whole session ("45 min Tempo"), or null. The length of one
 * repeat ("4 × 6 min", "3x10 min") is skipped: it once showed a 57-minute interval session as
 * "6 min". Shared by the app (src/utils/format.ts) and the server (workoutPlanning.js): keep
 * the two identical.
 */
function statedMinutes(text) {
  const re = /(\d+\s*[x×*]\s*)?\b(\d+)\s*(?:-|–|\s)?(?:min|mins|minute|minutes)\b/gi;
  for (const m of String(text || "").matchAll(re)) {
    if (!m[1]) return parseInt(m[2], 10);
  }
  return null;
}

/**
 * Calculates planned workout duration in minutes safely without mistaking
 * distance annotations (like 200m warmup) for minutes.
 */
function calculateWorkoutDurationMinutes(workout) {
  if (!workout) return 45;

  // 1. Direct planned duration if provided
  if (typeof workout.duration === 'number' && workout.duration > 0) {
    return Math.round(workout.duration);
  }
  if (typeof workout.duration_minutes === 'number' && workout.duration_minutes > 0) {
    return Math.round(workout.duration_minutes);
  }
  if (typeof workout.duration === 'string') {
    const dMatch = workout.duration.match(/^(\d+)\s*(?:min|mins|minute|minutes)?$/i);
    if (dMatch) return parseInt(dMatch[1], 10);
  }

  // 2. Title matching: e.g. "30-Min EVF & Pull Technique" or "45 min Tempo"
  const title = workout.title || workout.description || '';
  const titleMinutes = statedMinutes(title);
  if (titleMinutes !== null) return titleMinutes;

  // 3. Structured steps calculation (including distance steps e.g. 200m or 1500m swim)
  if (workout.steps_json) {
    try {
      const steps =
        typeof workout.steps_json === "string" ? JSON.parse(workout.steps_json) : workout.steps_json;
      if (Array.isArray(steps) && steps.length > 0) {
        const sport = String(workout.sport || workout.type || "").toUpperCase();
        // A set takes its reps plus getting into position, re-racking and
        // switching sides. Carries and sled pushes in a strength session get
        // the same setup time.
        const setupMins = SET_SETUP_SECONDS / 60;

        const stepMinutes = (s) => {
          if (!s) return 0;
          if (s.type === "repeat" && s.iterations && Array.isArray(s.steps)) {
            return s.steps.reduce((sum, sub) => sum + stepMinutes(sub), 0) * (Number(s.iterations) || 1);
          }
          const cVal = Number(s.condition_value) || 0;
          switch (s.condition_type) {
            case "time_sec":
              return cVal / 60;
            case "time":
              return require("./stepUnits").timeStepSeconds(s) / 60;
            case "reps":
              return cVal > 0 ? (cVal * REP_SECONDS) / 60 + setupMins : 0;
            case "distance":
              if (sport === "SWIM") return (cVal / 100) * 1.8;
              if (sport === "BIKE" || sport === "RIDE") return (cVal / 1000) * 2;
              return (cVal / 1000) * 5 + (sport === "STRENGTH" && cVal > 0 ? setupMins : 0); // RUN
            case "distance_km":
              return sport === "BIKE" || sport === "RIDE" ? cVal * 2 : cVal * 5;
          }
          if (Array.isArray(s.steps)) return s.steps.reduce((sum, sub) => sum + stepMinutes(sub), 0);
          return 0;
        };

        const totalMins = steps.reduce((sum, s) => sum + stepMinutes(s), 0);
        if (totalMins > 0) return Math.round(totalMins);
      }
    } catch (e) {}
  }

  // 4. Details / notes matching: look for explicit "30 min" or "30 mins", NOT meters like "200m"
  const details = workout.details || workout.notes || '';
  if (details) {
    const detailMinutes = statedMinutes(details);
    if (detailMinutes !== null) return detailMinutes;
  }

  return 45;
}

/**
 * Repairs any existing workouts in micro_plan that were scheduled on days
 * the athlete configured as dedicated REST days in their training_availability.
 * Converts those days to 'Rest' (0 target_rooka) and sends an SSE update.
 */
async function repairAvailabilityInMicroPlan(userId = null, fromDate = null) {
  const startDate = fromDate || new Date().toISOString().slice(0, 10);
  const userClause = userId ? ` AND u.id = ?` : ``;
  const userParams = userId ? [userId] : [];

  const users = await new Promise((resolve) => {
    db.all(
      `SELECT u.id, u.username, u.language, u.training_availability 
       FROM users u 
       WHERE u.training_availability IS NOT NULL AND u.training_availability != '' AND u.training_availability != '{}'${userClause}`,
      userParams,
      (err, rows) => resolve(err || !rows ? [] : rows)
    );
  });

  let repairedCount = 0;
  for (const user of users) {
    const availMap = parseAvailability(user.training_availability);
    if (!availMap || Object.keys(availMap).length === 0) continue;

    const futureWorkouts = await new Promise((resolve) => {
      db.all(
        `SELECT id, date, sport, description, target_rooka, source, origin 
         FROM micro_plan 
         WHERE user_id = ? AND date >= ? AND (source = 'coach' OR source = 'template' OR source IS NULL)
         ORDER BY date ASC`,
        [user.id, startDate],
        (err, rows) => resolve(err || !rows ? [] : rows)
      );
    });

    for (const w of futureWorkouts) {
      const { dayKey, dayName } = getDateDayInfo(w.date);
      const a = availMap[dayKey];
      if (a && a.available === false && String(w.sport || '').toLowerCase() !== 'rest') {
        console.log(`[RepairInDb] Found rest day violation for user ${user.username} (ID: ${user.id}) on ${dayName} (${w.date}): ${w.sport} - ${w.description}`);
        const restContent = getDedicatedRestContent(user.language || 'en');
        await new Promise((resolve) => {
          db.run(
            `UPDATE micro_plan SET sport = 'Rest', target_rooka = 0, description = ?, details = ?, steps_json = '[]' WHERE id = ?`,
            [restContent.title, restContent.details, w.id],
            (err) => {
              if (!err) repairedCount++;
              resolve();
            }
          );
        });
        sendSSEEvent(user.id, 'plan_updated', { date: w.date, timestamp: new Date().toISOString() });
      }
    }
  }

  return { repairedCount };
}

/**
 * Replaces a hallucinated leading morning greeting ("Good morning...", "Goedemorgen...", etc.)
 * on afternoon/evening weekly-plan summaries (such as the Sunday 20:00 weekly planning cron)
 * so an athlete never receives a "Good morning" race/week message the evening before.
 */
function sanitizeWeeklyPlanCoachNote(note, nowHM = "20:00", lang = "en") {
  if (!note || typeof note !== "string") return "";
  if (String(nowHM) < "12:00") return note;

  const isEvening = String(nowHM) >= "18:00";
  const rules = [
    { re: /^(\s*)good\s+morning\b/i, afternoon: "Good afternoon", evening: "Good evening" },
    { re: /^(\s*)goede?morgen\b/i, afternoon: "Goedemiddag", evening: "Goedenavond" },
    { re: /^(\s*)guten\s+morgen\b/i, afternoon: "Guten Tag", evening: "Guten Abend" },
    { re: /^(\s*)buenos\s+d[ií]as\b/i, afternoon: "Buenas tardes", evening: "Buenas noches" },
    { re: /^(\s*)bom\s+dia\b/i, afternoon: "Boa tarde", evening: "Boa noite" },
  ];

  for (const r of rules) {
    if (r.re.test(note)) {
      return note.replace(r.re, `$1${isEvening ? r.evening : r.afternoon}`);
    }
  }
  return note;
}

module.exports = {
  getUpcomingWeekMonToSun,
  getCurrentWeekMonToSun,
  calculateUserFitnessMetrics,
  calculateWorkoutDurationMinutes,
  parseAvailability,
  getRecurringByDate,
  recurringPlanRow,
  getDedicatedRestContent,
  findAvailabilityViolations,
  repairAvailabilityViolations,
  repairAvailabilityInMicroPlan,
  buildFallbackPlan,
  buildTemplatePlan,
  generateTemplatePlanForUser,
  generateWeeklyPlanForUser,
  sanitizeWeeklyPlanCoachNote,
  sendInactiveUserWeeklyPlanInquiry,
  runWeeklyWorkoutPlanningJob,
};
