const express = require('express');
const { resolveCoachName } = require("../services/coachPersona");
const router = express.Router();
const db = require('../services/db');
const { authenticateToken } = require('../services/auth');
const { generateWithFallback } = require('../services/ai');
const { generateQuestForUser } = require('../services/utils');
const { detectAthleteGoalDiscipline, getGoalDependentPromptContext } = require('../services/goalPromptContext');
const { sendSSEEvent } = require('../services/sse');
const { hasAiConsent, ensureConsentPrompt } = require('../services/aiConsent');
const athleteFacts = require('../services/athleteFacts');
const { describeAvailability, benchmarkDate, fitWeekToAvailability, minutesOf, dayLimit, withoutFixedDays, tiredDates } = require('../services/availabilityFit');
const seasonPlan = require('../services/seasonPlan');
const currentTraining = require('../services/currentTraining');
const { targetCtlFor } = require("../services/goalTargets");
const { findRace } = require('../services/raceList');

// Names of cycling races rarely say so ("Mallorca 312"), and those athletes shouldn't get a run test.
function benchmarkEventFor(targetEvent) {
  const listed = findRace(targetEvent);
  return listed && listed.sport === 'Cycling' ? 'cycling' : targetEvent;
}

// Helper to determine benchmark test name & sport based on user context
function getBenchmarkInfoForUser(athleteContext, targetEvent) {
  const event = (targetEvent || '').toLowerCase().trim();
  // Strip metrics bracket so [Metrics: FTP (Watts): 250...] doesn't override running/marathon goals
  const textContext = (athleteContext || '')
    .replace(/\[Metrics:.*?\]/gi, '')
    .toLowerCase()
    .trim();

  // 1. Check Target Event Ground Truth First
  if (event) {
    if (
      event.includes('marathon') ||
      event.includes('half') ||
      event.includes('21k') ||
      event.includes('42k') ||
      event.includes('10k') ||
      event.includes('5k') ||
      event.includes('run') ||
      event.includes('trail') ||
      event.includes('ultra')
    ) {
      return {
        sport: 'Run',
        testName: '5k Pace & HR Baseline Test',
        desc: 'Benchmark Assessment: 5k Pace & HR Test',
        details: 'Warm-up 10 mins easy jog + 4 dynamic strides. Main Set: 5k (or 20 mins) at race-pace / maximum sustained effort. Cool-down 8 mins.',
        targetRooka: 50,
        targetSpark: 50
      };
    }

    if (
      event.includes('fondo') ||
      event.includes('cycling') ||
      event.includes('cyclist') ||
      event.includes('bike') ||
      event.includes('tour') ||
      event.includes('gravel') ||
      event.includes('crit')
    ) {
      return {
        sport: 'Bike',
        testName: '20-Min FTP Baseline Test',
        desc: 'Benchmark Assessment: 20-Min FTP Baseline Test',
        details: 'Warm-up 15 mins with 3x1-min high cadence efforts. Main Set: 20-minute maximum sustainable effort. Keep cadence steady (85-95 rpm). Cool-down 10 mins.',
        targetRooka: 60,
        targetSpark: 60
      };
    }

    if (
      event.includes('hyrox') ||
      event.includes('functional') ||
      event.includes('crossfit') ||
      event.includes('deka')
    ) {
      return {
        sport: 'Strength',
        testName: 'Hyrox Functional Fitness Test',
        desc: 'Benchmark Assessment: Hyrox Functional Fitness Test',
        details: 'Warm-up 8 mins light row/jog. Main Set: 1000m Row/Ski-Erg + 50 Wallballs (6/9kg) + 40 Burpee Broad Jumps + 200m Farmers Carry. Record total completion time.',
        targetRooka: 55,
        targetSpark: 55
      };
    }

    if (
      event.includes('swim') ||
      event.includes('swimmer') ||
      event.includes('ocean') ||
      event.includes('css')
    ) {
      return {
        sport: 'Swim',
        testName: '400m CSS Swim Test',
        desc: 'Benchmark Assessment: 400m CSS Swim Test',
        details: 'Warm-up 200m easy. Main Set: 400m TT (record time), 100m easy recovery, 50m TT (record time). Cool-down 150m easy.',
        targetRooka: 45,
        targetSpark: 45
      };
    }

    if (
      event.includes('triathlon') ||
      event.includes('ironman') ||
      event.includes('70.3')
    ) {
      return {
        sport: 'Run',
        testName: '5k Pace & HR Baseline Test',
        desc: 'Benchmark Assessment: 5k Pace & HR Test',
        details: 'Warm-up 10 mins easy jog + 4 dynamic strides. Main Set: 5k (or 20 mins) at race-pace / maximum sustained effort. Cool-down 8 mins.',
        targetRooka: 50,
        targetSpark: 50
      };
    }
  }

  // 2. Check Core Athlete Background (excluding metrics metadata)
  const combined = (textContext + ' ' + event).trim();

  if (
    combined.includes('marathon') ||
    combined.includes('half marathon') ||
    combined.includes('running') ||
    combined.includes('runner') ||
    combined.includes('jog') ||
    combined.includes('5k') ||
    combined.includes('10k') ||
    combined.includes('trail run') ||
    combined.includes('ultra')
  ) {
    return {
      sport: 'Run',
      testName: '5k Pace & HR Baseline Test',
      desc: 'Benchmark Assessment: 5k Pace & HR Test',
      details: 'Warm-up 10 mins easy jog + 4 dynamic strides. Main Set: 5k (or 20 mins) at race-pace / maximum sustained effort. Cool-down 8 mins.',
      targetRooka: 50,
      targetSpark: 50
    };
  }

  if (
    combined.includes('bike') ||
    combined.includes('cycling') ||
    combined.includes('cyclist') ||
    combined.includes('gran fondo') ||
    combined.includes('biking') ||
    combined.includes('road ride') ||
    combined.includes('gravel')
  ) {
    return {
      sport: 'Bike',
      testName: '20-Min FTP Baseline Test',
      desc: 'Benchmark Assessment: 20-Min FTP Baseline Test',
      details: 'Warm-up 15 mins with 3x1-min high cadence efforts. Main Set: 20-minute maximum sustainable effort. Keep cadence steady (85-95 rpm). Cool-down 10 mins.',
      targetRooka: 60,
      targetSpark: 60
    };
  }

  if (
    combined.includes('hyrox') ||
    combined.includes('functional') ||
    combined.includes('crossfit') ||
    combined.includes('erg') ||
    combined.includes('sled') ||
    combined.includes('rower')
  ) {
    return {
      sport: 'Strength',
      testName: 'Hyrox Functional Fitness Test',
      desc: 'Benchmark Assessment: Hyrox Functional Fitness Test',
      details: 'Warm-up 8 mins light row/jog. Main Set: 1000m Row/Ski-Erg + 50 Wallballs (6/9kg) + 40 Burpee Broad Jumps + 200m Farmers Carry. Record total completion time.',
      targetRooka: 55,
      targetSpark: 55
    };
  }

  if (
    combined.includes('swim') ||
    combined.includes('swimmer') ||
    combined.includes('500m') ||
    combined.includes('css')
  ) {
    return {
      sport: 'Swim',
      testName: '400m CSS Swim Test',
      desc: 'Benchmark Assessment: 400m CSS Swim Test',
      details: 'Warm-up 200m easy. Main Set: 400m TT (record time), 100m easy recovery, 50m TT (record time). Cool-down 150m easy.',
      targetRooka: 45,
      targetSpark: 45
    };
  }

  // Default: Running / General Endurance
  return {
    sport: 'Run',
    testName: '5k Pace & HR Baseline Test',
    desc: 'Benchmark Assessment: 5k Pace & HR Test',
    details: 'Warm-up 10 mins easy jog + 4 dynamic strides. Main Set: 5k (or 20 mins) at race-pace / maximum sustained effort. Cool-down 8 mins.',
    targetRooka: 50,
    targetSpark: 50
  };
}

// Localized benchmark copy, keyed by the English testName from getBenchmarkInfoForUser().
const BENCHMARK_I18N = {
  '5k Pace & HR Baseline Test': {
    nl: ['5 km tempo- & hartslagtest', 'Nulmeting: 5 km tempo- & hartslagtest', 'Warming-up 10 min rustig joggen + 4 dynamische versnellingen. Kern: 5 km (of 20 min) op wedstrijdtempo / maximale constante inspanning. Cooling-down 8 min.'],
    de: ['5-km-Tempo- & HF-Test', 'Leistungstest: 5-km-Tempo- & HF-Test', 'Aufwärmen 10 Min. lockeres Joggen + 4 Steigerungsläufe. Hauptteil: 5 km (oder 20 Min.) im Wettkampftempo / maximal haltbarer Belastung. Auslaufen 8 Min.'],
    es: ['Test de ritmo y FC en 5 km', 'Prueba de referencia: test de ritmo y FC en 5 km', 'Calentamiento: 10 min de trote suave + 4 progresivos. Parte principal: 5 km (o 20 min) a ritmo de carrera / máximo esfuerzo sostenido. Vuelta a la calma: 8 min.'],
    fr: ['Test allure & FC sur 5 km', 'Test de référence : allure & FC sur 5 km', 'Échauffement 10 min de footing léger + 4 accélérations. Corps de séance : 5 km (ou 20 min) à allure course / effort maximal soutenu. Retour au calme 8 min.'],
    pt: ['Teste de ritmo e FC em 5 km', 'Teste de referência: ritmo e FC em 5 km', 'Aquecimento: 10 min de corrida leve + 4 acelerações. Parte principal: 5 km (ou 20 min) a ritmo de prova / esforço máximo sustentado. Retorno à calma: 8 min.'],
  },
  '20-Min FTP Baseline Test': {
    nl: ['20-minuten FTP-test', 'Nulmeting: 20-minuten FTP-test', 'Warming-up 15 min met 3x1 min hoge cadans. Kern: 20 minuten maximale constante inspanning. Houd je cadans stabiel (85-95 rpm). Cooling-down 10 min.'],
    de: ['20-Min-FTP-Test', 'Leistungstest: 20-Min-FTP-Test', 'Aufwärmen 15 Min. mit 3x1 Min. hoher Trittfrequenz. Hauptteil: 20 Minuten maximal haltbare Belastung. Trittfrequenz konstant halten (85-95 U/min). Ausfahren 10 Min.'],
    es: ['Test de FTP de 20 min', 'Prueba de referencia: test de FTP de 20 min', 'Calentamiento: 15 min con 3x1 min a cadencia alta. Parte principal: 20 minutos al máximo esfuerzo sostenible. Mantén la cadencia estable (85-95 rpm). Vuelta a la calma: 10 min.'],
    fr: ['Test FTP de 20 min', 'Test de référence : FTP de 20 min', 'Échauffement 15 min avec 3x1 min à haute cadence. Corps de séance : 20 minutes à effort maximal soutenable. Gardez une cadence stable (85-95 tr/min). Retour au calme 10 min.'],
    pt: ['Teste de FTP de 20 min', 'Teste de referência: FTP de 20 min', 'Aquecimento: 15 min com 3x1 min a cadência alta. Parte principal: 20 minutos ao máximo esforço sustentável. Mantém a cadência estável (85-95 rpm). Retorno à calma: 10 min.'],
  },
  'Hyrox Functional Fitness Test': {
    nl: ['Hyrox functionele fitheidstest', 'Nulmeting: Hyrox functionele fitheidstest', 'Warming-up 8 min licht roeien/joggen. Kern: 1000 m roeien/SkiErg + 50 wallballs (6/9 kg) + 40 burpee broad jumps + 200 m farmers carry. Noteer je totale tijd.'],
    de: ['Hyrox-Funktionsfitnesstest', 'Leistungstest: Hyrox-Funktionsfitnesstest', 'Aufwärmen 8 Min. lockeres Rudern/Joggen. Hauptteil: 1000 m Rudern/SkiErg + 50 Wallballs (6/9 kg) + 40 Burpee Broad Jumps + 200 m Farmers Carry. Gesamtzeit notieren.'],
    es: ['Test funcional Hyrox', 'Prueba de referencia: test funcional Hyrox', 'Calentamiento: 8 min de remo/trote suave. Parte principal: 1000 m de remo/SkiErg + 50 wall balls (6/9 kg) + 40 burpee broad jumps + 200 m de farmers carry. Anota el tiempo total.'],
    fr: ['Test fonctionnel Hyrox', 'Test de référence : test fonctionnel Hyrox', 'Échauffement 8 min rameur/footing léger. Corps de séance : 1000 m rameur/SkiErg + 50 wall balls (6/9 kg) + 40 burpee broad jumps + 200 m farmers carry. Notez votre temps total.'],
    pt: ['Teste funcional Hyrox', 'Teste de referência: teste funcional Hyrox', 'Aquecimento: 8 min de remo/corrida leve. Parte principal: 1000 m de remo/SkiErg + 50 wall balls (6/9 kg) + 40 burpee broad jumps + 200 m de farmers carry. Regista o tempo total.'],
  },
  '400m CSS Swim Test': {
    nl: ['400 m CSS-zwemtest', 'Nulmeting: 400 m CSS-zwemtest', 'Inzwemmen 200 m rustig. Kern: 400 m tijdrit (noteer tijd), 100 m rustig herstel, 50 m tijdrit (noteer tijd). Uitzwemmen 150 m rustig.'],
    de: ['400-m-CSS-Schwimmtest', 'Leistungstest: 400-m-CSS-Schwimmtest', 'Einschwimmen 200 m locker. Hauptteil: 400 m Zeitschwimmen (Zeit notieren), 100 m locker, 50 m Zeitschwimmen (Zeit notieren). Ausschwimmen 150 m locker.'],
    es: ['Test de natación CSS 400 m', 'Prueba de referencia: test de natación CSS 400 m', 'Calentamiento: 200 m suaves. Parte principal: 400 m contrarreloj (anota el tiempo), 100 m de recuperación suave, 50 m contrarreloj (anota el tiempo). Vuelta a la calma: 150 m suaves.'],
    fr: ['Test de natation CSS 400 m', 'Test de référence : natation CSS 400 m', 'Échauffement 200 m facile. Corps de séance : 400 m chrono (notez votre temps), 100 m de récupération facile, 50 m chrono (notez votre temps). Retour au calme 150 m facile.'],
    pt: ['Teste de natação CSS de 400 m', 'Teste de referência: natação CSS de 400 m', 'Aquecimento: 200 m fáceis. Parte principal: 400 m contrarrelógio (regista o tempo), 100 m de recuperação fácil, 50 m contrarrelógio (regista o tempo). Retorno à calma: 150 m fáceis.'],
  },
};
const BENCHMARK_STEP_NAMES = {
  nl: ['Dynamische warming-up', 'Rustige cooling-down'],
  de: ['Dynamisches Aufwärmen', 'Lockeres Auslaufen'],
  es: ['Calentamiento dinámico', 'Vuelta a la calma suave'],
  fr: ['Échauffement dynamique', 'Retour au calme facile'],
  pt: ['Aquecimento dinâmico', 'Retorno à calma fácil'],
};

function localizeBenchmarkInfo(info, lang) {
  const t = BENCHMARK_I18N[info.testName] && BENCHMARK_I18N[info.testName][lang];
  if (!t) return { ...info, warmupName: 'Dynamic Warm-up', cooldownName: 'Easy Cool-down' };
  const [warmupName, cooldownName] = BENCHMARK_STEP_NAMES[lang];
  return { ...info, testName: t[0], desc: t[1], details: t[2], warmupName, cooldownName };
}

// Under the test for someone who hardly trains yet: an all-out 5 km is a lot to ask of them.
const EASY_START_NOTE = {
  en: 'New to this? Keep it steady. Taking walking breaks or stopping early is fine.',
  nl: 'Net begonnen? Houd het rustig. Stukken wandelen of eerder stoppen is prima.',
  de: 'Neu dabei? Geh es ruhig an. Gehpausen oder früher aufhören ist völlig in Ordnung.',
  es: '¿Estás empezando? Tómatelo con calma. Puedes caminar a ratos o parar antes.',
  fr: 'Vous débutez ? Allez-y doucement. Marcher par moments ou vous arrêter plus tôt ne pose aucun problème.',
  pt: 'Estás a começar? Vai com calma. Podes caminhar em algumas partes ou parar mais cedo.',
};

function benchmarkFor({ athleteContext, targetEvent, lang, answer }) {
  const info = localizeBenchmarkInfo(getBenchmarkInfoForUser(athleteContext, benchmarkEventFor(targetEvent)), lang);
  if (!answer || !currentTraining.isBeginner(answer)) return info;
  return { ...info, details: `${info.details} ${EASY_START_NOTE[lang] || EASY_START_NOTE.en}` };
}

// POST /finalize or POST /api/onboarding/finalize
const ONBOARDING_LANG_NAMES = {
  nl: 'Dutch (Nederlands)',
  de: 'German (Deutsch)',
  es: 'Spanish (Español)',
  fr: 'French (Français)',
  pt: 'European Portuguese (Português de Portugal)',
  en: 'English'
};

// Personalises the template onboarding plan with the AI coach and, for rooka+
// athletes, generates a first quest. Reads everything from the database so it
// can run right after onboarding or later, when the athlete accepts AI
// processing. Skips itself without consent, and once the baseline test is done
// (by then the template week is history and the weekly planner has taken over).
async function tailorOnboardingPlan(userId) {
  if (!(await hasAiConsent(userId))) return;
  const dbGet = (sql, params) => new Promise((resolve) => db.get(sql, params, (err, row) => resolve(err ? null : row)));

  const user = await dbGet(
    `SELECT coach_tone, athlete_context, training_availability, gender, language, subscription_tier, current_training FROM users WHERE id = ?`,
    [userId],
  );
  if (!user) return;
  const baselinePending = await dbGet(
    `SELECT 1 AS ok FROM benchmark_tests WHERE user_id = ? AND coach_notes = 'Initial Onboarding Baseline Assessment' AND completed_at IS NULL`,
    [userId],
  );
  await new Promise((resolve) => db.run(`UPDATE users SET onboarding_ai_pending = 0 WHERE id = ?`, [userId], () => resolve()));
  if (!baselinePending) return;

  const milestone = await dbGet(`SELECT name, date, event_type FROM milestones WHERE user_id = ? AND is_main = 1 ORDER BY date DESC LIMIT 1`, [userId]);
  const coachTone = user.coach_tone;
  const athleteContext = user.athlete_context;
  const trainingAvailability = user.training_availability;
  const gender = user.gender;
  const targetEvent = milestone ? milestone.name : null;
  const eventDate = milestone ? milestone.date : null;
  const selectedLang = user.language || 'en';
  const targetLanguageName = ONBOARDING_LANG_NAMES[selectedLang] || 'English';
  const subTier = user.subscription_tier;
  const answer = currentTraining.parseAnswer(user.current_training);
  const benchmarkInfo = benchmarkFor({ athleteContext, targetEvent, lang: selectedLang, answer });

  try {
    console.log(`[Onboarding] Background AI plan generation started for user ${userId}...`);
    const todayStr = new Date().toLocaleDateString('en-CA');
    const dates = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() + i);
      return d.toLocaleDateString('en-CA');
    });
    const availMap = require('../services/workoutPlanning').parseAvailability(trainingAvailability);
    // Their own weekly sessions (club hockey, run club) keep their day (ROO-70).
    const fixedByDate = await require('../services/workoutPlanning').getRecurringByDate(userId, dates);
    const availabilityText = describeAvailability(dates, availMap, fixedByDate);
    const benchmarkDay = benchmarkDate(dates, withoutFixedDays(availMap, fixedByDate), 45, tiredDates(dates, fixedByDate)) || todayStr;
    const currentTrainingRule = answer
      ? `\n3c. ${currentTraining.firstWeekRule(
          answer,
          seasonPlan.EVENT_TYPES[milestone?.event_type] || seasonPlan.EVENT_TYPES.other,
          seasonPlan.parseAvailabilityMinutes(trainingAvailability).weekly,
          Object.values(fixedByDate).flat(),
        )}`
      : '';

    const discipline = detectAthleteGoalDiscipline({ target_event: targetEvent, athlete_context: athleteContext }, []);
    const goalPrompt = getGoalDependentPromptContext(discipline);

    const systemPrompt = `You are Coach ${resolveCoachName({ coach_tone: coachTone })}, an elite endurance AI coach.
Tone: ${coachTone || 'Empathetic but demanding elite endurance coach.'}
Athlete Context: ${athleteContext || 'Endurance athlete.'}
Gender: ${gender || 'Prefer not to say'}
Target Event: ${targetEvent || 'General Fitness'} (Date: ${eventDate || 'TBD'})
Schedule Boundaries:
${availabilityText}

${goalPrompt}

CRITICAL RULES:
0. LANGUAGE DIRECTIVE: All natural language workout descriptions and details MUST be written fluently in ${targetLanguageName}.
1. SPORT TYPE: 'sport' must be exactly one of: 'Run', 'Bike', 'Swim', 'Strength', 'Rest'.
2. You are generating an initial 7-day onboarding training plan starting on ${todayStr} (exactly 7 distinct consecutive days).
3. BENCHMARK ASSESSMENT: ${benchmarkDay} MUST contain the following Benchmark Assessment workout:
   - Sport: "${benchmarkInfo.sport}"
   - Description: "${benchmarkInfo.desc}"
   - Details: "${benchmarkInfo.details}"
   - is_benchmark: true
3b. SCHEDULE BOUNDARIES ARE HARD LIMITS: Never plan a workout on a REST DAY above, and keep each session, warm-up and cool-down included, within that day's maximum minutes.${currentTrainingRule}
4. WORKOUT DETAILS & STEP PARITY (CRITICAL): This is the athlete's first week, so keep 'details' short and plain: the purpose and one effort cue in 1-2 sentences (e.g. "Easy enough to chat the whole way"). No drill lists, cadence numbers or fuelling amounts yet. Keep the benchmark details as given. Every exercise or station named in 'details' MUST have its matching structured step in 'steps_json'!
4b. TARGETS & METRIC PARITY MANDATE:
   - If prescribing a target running pace (e.g. 4:15 min/km): set "target_type": "pace.exact" and "target_value": "4:15" (pure mm:ss string, NEVER include "min/km"). NEVER substitute or default to "heart.rate.zone" when prescribing a running pace!
   - If prescribing heart rate targets (e.g. Zone 2 aerobic base): set "target_type": "heart.rate.zone" and "zone": <1-5>.
   - For warmups and cooldowns: set "target_type": "no.target".
   - TIME UNITS: "time" is MINUTES (a 10-minute warm-up is "condition_type": "time", "condition_value": 10). "time_sec" is SECONDS (holds, rests and short reps: 90 seconds is "condition_type": "time_sec", "condition_value": 90). Never put seconds in "time": a warm-up of "time" 600 runs for 10 hours on the athlete's watch.
5. Format output as a valid JSON array of 7 items at the very end of your response inside a \`\`\`json code block.
Example format:
\`\`\`json
[
  {
"date": "${benchmarkDay}",
"sport": "${benchmarkInfo.sport}",
"description": "${benchmarkInfo.desc}",
"target_rooka": ${benchmarkInfo.targetRooka},
"details": "${benchmarkInfo.details}",
"steps_json": "[{\\"type\\": \\"warmup\\", \\"exerciseName\\": \\"Dynamic Mobility\\", \\"condition_type\\": \\"time\\", \\"condition_value\\": 10, \\"target_type\\": \\"no.target\\"}, {\\"type\\": \\"interval\\", \\"exerciseName\\": \\"Benchmark Assessment\\", \\"condition_type\\": \\"distance\\", \\"condition_value\\": 5000, \\"target_type\\": \\"no.target\\"}, {\\"type\\": \\"cooldown\\", \\"exerciseName\\": \\"Easy Recovery\\", \\"condition_type\\": \\"time\\", \\"condition_value\\": 5, \\"target_type\\": \\"no.target\\"}]",
"is_benchmark": true
  }
]
\`\`\``;

    const userPrompt = `I just completed my onboarding! Please generate my initial 7-day training schedule starting today (${todayStr}) in ${targetLanguageName}. Put my ${benchmarkInfo.testName} benchmark test on ${benchmarkDay}.`;

    let aiReply = '';
    try {
      aiReply = await generateWithFallback(userPrompt, systemPrompt, null, null, userId, 'common', false, { language: selectedLang });
    } catch (errAi) {
      console.warn('[Onboarding] Background AI plan generation warning:', errAi);
    }

    let planData = [];
    const jsonMatch = aiReply ? aiReply.match(/```json([\s\S]*?)```/) : null;
    if (jsonMatch) {
      try {
        planData = JSON.parse(jsonMatch[1]);
      } catch (e) {}
    }

    // The prompt asks for the athlete's days; this makes sure of it before the week is saved.
    const isBenchmark = (day) => day.is_benchmark === true || day.description === benchmarkInfo.desc;
    // Asked to leave a day with a fixed session empty: what it wrote there anyway is dropped, not moved.
    planData = (Array.isArray(planData) ? planData : []).filter((day) => day && (!fixedByDate[day.date] || isBenchmark(day)));
    if (planData.length > 0) planData = fitWeekToAvailability(planData, availMap, dates, { lang: selectedLang, isBenchmark, fixedByDate });

    if (planData.length > 0) {
      const planDates = [...new Set(planData.map((d) => d.date).filter(Boolean))];
      if (planDates.length > 0) {
        await new Promise((resolve) =>
          db.run(
            `DELETE FROM micro_plan WHERE user_id = ? AND date IN (${planDates.map(() => '?').join(',')})`,
            [userId, ...planDates],
            () => resolve()
          )
        );
      }

      const bgStmt = db.prepare(`
        INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      planData.forEach((day) => {
        bgStmt.run(
          userId,
          day.date,
          day.sport || 'Run',
          day.description || 'Workout',
          require('../services/zones').planDayTargetRooka(require('../services/stepUnits').normalizePlanDay(day)) || (day.sport === 'Rest' ? 0 : 40),
          day.details || '',
          Array.isArray(day.steps) ? JSON.stringify(day.steps) : typeof day.steps_json === 'object' ? JSON.stringify(day.steps_json) : (day.steps_json || '[]'),
          day.source === 'recurring' ? 'recurring' : 'coach'
        );
      });
      await new Promise((resolve) => bgStmt.finalize(() => resolve()));

      sendSSEEvent(userId, 'plan_updated', { message: 'Custom training plan tailored' });
      console.log(`[Onboarding] Background custom AI plan saved and broadcasted for user ${userId}`);
    }

    // Quest generation: only for plus subscribers to ensure free accounts never have active quests
    if (subTier === 'rooka_plus') {
      try {
        await generateQuestForUser(userId, 'common');
        sendSSEEvent(userId, 'quest_updated', {});
        console.log(`[Onboarding] Background quest generated for plus user ${userId}`);
      } catch (errQuest) {
        console.warn('[Onboarding] Background quest generation warning:', errQuest);
      }
    }
  } catch (bgErr) {
    console.error('[Onboarding] Error in background plan/quest generation:', bgErr);
  }
}

router.post('/finalize', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const {
    coachTone,
    athleteContext: rawAthleteContext,
    trainingAvailability,
    targetEvent,
    eventDate,
    gender,
    language,
    age,
    dateOfBirth
  } = req.body;
  // Numbers typed during onboarding ("[Metrics: FTP: 272, ...]") go to the metrics
  // table; the background text keeps only the athlete's own words.
  const athleteContext = rawAthleteContext
    ? await athleteFacts.cleanAthleteContext(userId, rawAthleteContext, "onboarding").catch(() => rawAthleteContext)
    : rawAthleteContext;

  const DEFAULT_AVAILABILITY = {
    Mon: { available: true, maxMinutes: 60 },
    Tue: { available: true, maxMinutes: 60 },
    Wed: { available: true, maxMinutes: 60 },
    Thu: { available: true, maxMinutes: 60 },
    Fri: { available: true, maxMinutes: 60 },
    Sat: { available: true, maxMinutes: 90 },
    Sun: { available: true, maxMinutes: 60 }
  };

  const hasAvailability = trainingAvailability && (
    typeof trainingAvailability === 'object'
      ? Object.keys(trainingAvailability).length > 0
      : String(trainingAvailability).trim().length > 2
  );
  const resolvedAvailability = hasAvailability ? trainingAvailability : DEFAULT_AVAILABILITY;
  const resolvedAthleteContext = (athleteContext && athleteContext.trim().length > 0)
    ? athleteContext.trim()
    : (targetEvent ? `Endurance athlete preparing for ${targetEvent}.` : 'Endurance athlete.');

  // Seed training zones FIRST, before the "already onboarded" guard below.
  // Zones are what every rooka score is weighted by, and existing athletes have
  // none — so a returning user must be able to acquire them without their plan
  // being rebuilt. Running this after the guard meant the very users who needed
  // zones were the ones who never got them.
  async function seedZonesFor(userId) {
    try {
      const zoneModel = require('../services/zones');
      const athleteZones = require('../services/athleteZones');

      // The app asks for a birth year and sends 1 January of it, so the age goes up every year.
      const validBirth = /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth || "") && zoneModel.isUsableAge(zoneModel.ageFromDateOfBirth(dateOfBirth));
      if (validBirth) {
        await new Promise((resolve) =>
          db.run(`UPDATE users SET date_of_birth = ? WHERE id = ?`, [dateOfBirth, userId], () => resolve())
        );
        // "onboarding" is the estimate from an age given to an older app version.
        await athleteZones.refreshAgeEstimate(userId, { replaces: ["onboarding"] });
      } else if (zoneModel.isUsableAge(age)) {
        // Older app versions send an age. An impossible one is left out, not refused: they treat an
        // error here as "done" and would leave the athlete without a plan.
        await athleteFacts.setMetric(userId, "max_hr", String(zoneModel.maxHrFromAge(Number(age))), "onboarding").catch(() => {});
      }
      return await athleteZones.seedDefaultZones(userId);
    } catch (errZones) {
      console.warn('Zone seeding warning:', errZones && errZones.message);
      return null;
    }
  }

  try {
    await seedZonesFor(userId);

    // Onboarding must only ever build one starting plan. Re-running it (the
    // wizard reappearing after a failed profile fetch, a retried request, a
    // second device) otherwise stacks a fresh 7-day block starting "today" on
    // top of the existing one and registers another pending baseline test, so
    // yesterday's benchmark looks like it moved and the old planning is buried.
    const existing = await new Promise((resolve) =>
      db.get(
        `SELECT u.onboarding_completed,
                u.subscription_tier,
                u.daily_token_limit,
                (SELECT COUNT(*) FROM micro_plan WHERE user_id = u.id) AS plan_count,
                (u.onboarding_ai_pending = 1
                  AND NOT EXISTS (SELECT 1 FROM chat_history c WHERE c.user_id = u.id AND c.role = 'user')) AS untouched
           FROM users u WHERE u.id = ?`,
        [userId],
        (err, row) => resolve(err ? null : row),
      ),
    );

    // What they say they train now (ROO-67). Skipping the question leaves an earlier answer alone.
    const answer = currentTraining.parseAnswer(req.body.currentTraining);
    if (answer) {
      await new Promise((resolve) =>
        db.run(`UPDATE users SET current_training = ? WHERE id = ?`, [`${answer.unit}:${answer.range}`, userId], () => resolve()),
      );
    }

    // An existing plan is on its own sufficient evidence that this is not a
    // first run — an account can carry a full plan while `onboarding_completed`
    // is still 0 (older rows, a restored database), and requiring both flags
    // let that account rebuild its plan from scratch. Repair the flag so the
    // athlete also stops being sent back into the wizard on every launch.
    // The plan overview at the end of onboarding (ROO-72) lets the athlete change an answer. That
    // rebuild is only for the ready-made week nobody has used yet: no AI consent, nothing said.
    const revising = req.body.revise === true && existing?.untouched === 1;

    if (existing && existing.plan_count > 0 && !req.body.force && !revising) {
      if (existing.onboarding_completed !== 1) {
        await new Promise((resolve) =>
          db.run(`UPDATE users SET onboarding_completed = 1 WHERE id = ?`, [userId], () => resolve()),
        );
      }
      // The athlete may well have adjusted their tone, context, availability or
      // language while walking back through the wizard. Keeping the plan must
      // not mean silently discarding what they just typed.
      await new Promise((resolve) =>
        db.run(
          `UPDATE users SET
             coach_tone = COALESCE(?, coach_tone),
             athlete_context = COALESCE(?, athlete_context),
             training_availability = COALESCE(?, training_availability),
             gender = COALESCE(?, gender),
             language = COALESCE(?, language)
           WHERE id = ?`,
          [
            coachTone || null,
            athleteContext || null,
            typeof trainingAvailability === 'object'
              ? JSON.stringify(trainingAvailability)
              : trainingAvailability || null,
            gender || null,
            language || null,
            userId,
          ],
          () => resolve()
        )
      );

      return res.json({
        success: true,
        alreadyCompleted: true,
        zonesSeeded: true,
        message: 'Training zones updated; your existing plan was kept.',
      });
    }

    const selectedLang = language || 'en';

    // Never trust a subscription tier from the client request body: upgrades come
    // exclusively from verified RevenueCat entitlements/webhooks or admin grants,
    // and returning rooka+ / admin athletes must keep their existing tier & quota.
    const currentTier = (existing && existing.subscription_tier) || 'free';
    const isPaidOrAdmin = ['rooka_plus', 'subscription', 'premium', 'admin'].includes(currentTier);
    const subTier = currentTier;
    const defaultTierLimit = currentTier === 'admin' ? 500000 : currentTier === 'premium' ? 100000 : isPaidOrAdmin ? 50000 : 5000;
    const tokenLimit = isPaidOrAdmin
      ? Math.max(Number(existing && existing.daily_token_limit) || 0, defaultTierLimit)
      : Math.max(Number(existing && existing.daily_token_limit) || 0, 5000);

    // 1. Update user profile & mark onboarding completed (preserving verified tier & limit)
    await new Promise((resolve) => {
      db.run(
        `UPDATE users SET coach_tone = ?, athlete_context = ?, training_availability = ?, gender = ?, language = ?, onboarding_completed = 1, daily_token_limit = ? WHERE id = ?`,
        [
          coachTone || 'Empathetic but demanding elite endurance coach.',
          resolvedAthleteContext,
          typeof resolvedAvailability === 'object' ? JSON.stringify(resolvedAvailability) : resolvedAvailability,
          gender || 'Prefer not to say',
          selectedLang,
          tokenLimit,
          userId
        ],
        (err) => {
          if (err) {
            console.warn('onboarding_completed update fallback:', err.message);
            db.run(
              `UPDATE users SET coach_tone = ?, athlete_context = ?, training_availability = ?, gender = ?, language = ?, daily_token_limit = ? WHERE id = ?`,
              [
                coachTone || 'Empathetic but demanding elite endurance coach.',
                resolvedAthleteContext,
                typeof resolvedAvailability === 'object' ? JSON.stringify(resolvedAvailability) : resolvedAvailability,
                gender || 'Prefer not to say',
                selectedLang,
                tokenLimit,
                userId
              ],
              () => resolve()
            );
          } else {
            resolve();
          }
        }
      );
    });

    // If finishing onboarding on free tier, ensure no active quests remain
    if (subTier === 'free') {
      db.run(
        `UPDATE user_quests SET status = 'closed' WHERE user_id = ? AND status = 'active'`,
        [userId]
      );
    }

    // 2. Save milestone if provided
    const reqGoalType = req.body.goalType || req.body.goal_type || 'race';
    const reqTargetMode = req.body.targetMode || req.body.target_mode || 'finish';
    const reqTargetValue = req.body.targetValue || req.body.target_value || null;
    const reqTargetWeight = (req.body.targetWeight !== undefined && req.body.targetWeight !== null && req.body.targetWeight !== '')
      ? parseFloat(req.body.targetWeight)
      : (req.body.target_weight !== undefined && req.body.target_weight !== null && req.body.target_weight !== '')
        ? parseFloat(req.body.target_weight)
        : null;
    const cleanEventName = (targetEvent && typeof targetEvent === 'string') ? targetEvent.trim() : '';
    let goalEventType = null;
    const hasRealGoal = Boolean(cleanEventName.length > 0 || (reqTargetWeight && reqTargetWeight > 0));

    if (hasRealGoal) {
      const finalEventName = cleanEventName || (reqGoalType === 'physiological' ? 'Physiological Goal' : 'Target Goal');
      // The distance the athlete picked; without one it's worked out from the name.
      const reqEventType = req.body.eventType || req.body.event_type;
      const eventType = reqGoalType === 'race'
        ? (Object.hasOwn(seasonPlan.EVENT_TYPES, reqEventType) ? reqEventType : seasonPlan.detectEventType(finalEventName))
        : null;
      goalEventType = eventType;
      await new Promise((resolve) => {
        db.run(
          `DELETE FROM milestones WHERE user_id = ? AND is_main = 1`,
          [userId],
          () => {
            db.run(
              `INSERT INTO milestones (user_id, name, date, target_ctl, is_main, goal_type, target_mode, target_value, target_weight, event_type) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
              [
                userId,
                finalEventName,
                eventDate || '',
                targetCtlFor(eventType),
                reqGoalType,
                reqTargetMode,
                reqTargetValue,
                reqTargetWeight,
                eventType,
              ],
              () => resolve()
            );
          }
        );
      });
      await require('../services/athleteFacts').syncGoalMilestones(userId).catch(() => {});
    } else {
      await new Promise((resolve) => {
        db.run(`DELETE FROM milestones WHERE user_id = ? AND is_main = 1`, [userId], () => resolve());
      });
      await require('../services/athleteFacts').syncGoalMilestones(userId).catch(() => {});
    }

    // 3. Register baseline test entry into benchmark_tests table.
    // Clear any earlier still-pending onboarding baseline first so a user never
    // ends up with two competing "do your baseline test" assessments.
    const benchmarkInfo = benchmarkFor({ athleteContext, targetEvent, lang: selectedLang, answer });
    await new Promise((resolve) => {
      db.run(
        `DELETE FROM benchmark_tests WHERE user_id = ? AND coach_notes = 'Initial Onboarding Baseline Assessment' AND completed_at IS NULL`,
        [userId],
        () => resolve()
      );
    });
    await new Promise((resolve) => {
      db.run(
        `INSERT INTO benchmark_tests (user_id, sport_type, test_name, metrics_json, coach_notes) VALUES (?, ?, ?, ?, ?)`,
        [
          userId,
          benchmarkInfo.sport,
          benchmarkInfo.testName,
          JSON.stringify({ status: 'Pending Completion', test: benchmarkInfo.testName }),
          'Initial Onboarding Baseline Assessment'
        ],
        () => resolve()
      );
    });

    // 4. Construct & insert pre-built, localized 7-day baseline plan immediately (<10ms)
    const dates = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      dates.push(d.toLocaleDateString('en-CA'));
    }

    const baselinePlan = [
      {
        date: dates[0],
        sport: benchmarkInfo.sport,
        description: benchmarkInfo.desc,
        target_rooka: benchmarkInfo.targetRooka,
        details: benchmarkInfo.details,
        is_benchmark: true,
        steps: [
          { type: 'warmup', exerciseName: benchmarkInfo.warmupName, condition_type: 'time', condition_value: 10, target_type: 'no.target' },
          { type: 'interval', exerciseName: benchmarkInfo.testName, condition_type: benchmarkInfo.sport === 'Run' ? 'distance' : 'time', condition_value: benchmarkInfo.sport === 'Run' ? 5000 : 20, target_type: 'no.target' },
          { type: 'cooldown', exerciseName: benchmarkInfo.cooldownName, condition_type: 'time', condition_value: 8, target_type: 'no.target' }
        ]
      },
      {
        date: dates[1],
        sport: 'Rest',
        description: selectedLang === 'nl' ? 'Actief Herstel & Mobiliteit' : selectedLang === 'de' ? 'Aktive Regeneration & Mobility' : selectedLang === 'es' ? 'Recuperación Activa y Movilidad' : selectedLang === 'fr' ? 'Récupération Active & Mobilité' : selectedLang === 'pt' ? 'Recuperação ativa e mobilidade' : 'Active Recovery & Mobility',
        target_rooka: 0,
        details: selectedLang === 'nl' ? 'Lichte wandeling of stretching na je benchmark test.' : selectedLang === 'de' ? 'Leichter Spaziergang oder Dehnen nach deinem Baseline-Test.' : selectedLang === 'es' ? 'Caminata ligera o estiramientos tras tu prueba de referencia.' : selectedLang === 'fr' ? 'Marche légère ou étirements après votre test de référence.' : selectedLang === 'pt' ? 'Caminhada leve ou alongamentos depois do teu teste de referência.' : 'Light walk or stretching after your baseline assessment.',
        steps: []
      },
      {
        date: dates[2],
        sport: benchmarkInfo.sport,
        description: selectedLang === 'nl' ? 'Zone 2 Aerobe Duur' : selectedLang === 'de' ? 'Zone 2 Grundlagenlauf' : selectedLang === 'es' ? 'Resistencia Aeróbica Zona 2' : selectedLang === 'fr' ? 'Endurance Aérobie Zone 2' : selectedLang === 'pt' ? 'Base aeróbia na zona 2' : 'Zone 2 Aerobic Base',
        target_rooka: 40,
        details: selectedLang === 'nl' ? 'Rustig aerobe duurtraining op praattempo.' : selectedLang === 'de' ? 'Ruhige Ausdauereinheit im Gesprächstempo.' : selectedLang === 'es' ? 'Sesión aeróbica controlada a ritmo de conversación.' : selectedLang === 'fr' ? 'Séance aérobie contrôlée à allure de conversation.' : selectedLang === 'pt' ? 'Sessão aeróbia controlada a ritmo de conversa.' : 'Controlled conversational pace endurance session.',
        steps: [
          { type: 'warmup', exerciseName: 'Warm-up', condition_type: 'time', condition_value: 5, target_type: 'no.target' },
          { type: 'interval', exerciseName: 'Zone 2 Aerobic Base', condition_type: 'time', condition_value: 40, target_type: 'heart.rate.zone', zone: 2 },
          { type: 'cooldown', exerciseName: 'Cool-down', condition_type: 'time', condition_value: 5, target_type: 'no.target' }
        ]
      },
      {
        date: dates[3],
        sport: 'Strength',
        description: selectedLang === 'nl' ? 'Core & Atletische Kracht' : selectedLang === 'de' ? 'Core & Rumpfkraft' : selectedLang === 'es' ? 'Fuerza Funcional y Core' : selectedLang === 'fr' ? 'Renforcement Core & Postural' : selectedLang === 'pt' ? 'Core e força de base' : 'Core & Foundation Strength',
        target_rooka: 35,
        details: selectedLang === 'nl' ? 'Planks, lunges, heupstabiliteit en glute bridges (30 min).' : selectedLang === 'de' ? 'Planks, Ausfallschritte und Rumpfstabilität (30 Min).' : selectedLang === 'es' ? 'Planchas, zancadas y estabilidad de cadera (30 min).' : selectedLang === 'fr' ? 'Gainage, fentes et renforcement des hanches (30 min).' : selectedLang === 'pt' ? 'Pranchas, afundos, estabilidade da anca e ativação dos glúteos (30 min).' : 'Planks, lunges, hip stability and glute activation (30 min).',
        steps: [
          { type: 'warmup', exerciseName: 'Dynamic Movement Prep', condition_type: 'time', condition_value: 5, target_type: 'no.target' },
          { type: 'interval', exerciseName: 'Core & Foundation Circuit', condition_type: 'time', condition_value: 25, target_type: 'no.target' }
        ]
      },
      {
        date: dates[4],
        sport: 'Rest',
        description: selectedLang === 'nl' ? 'Rustdag' : selectedLang === 'de' ? 'Ruhetag' : selectedLang === 'es' ? 'Día de Descanso' : selectedLang === 'fr' ? 'Jour de Repos' : selectedLang === 'pt' ? 'Descanso e recarga' : 'Rest & Recharge',
        target_rooka: 0,
        details: selectedLang === 'nl' ? 'Volledige rust om spierherstel en adaptatie te stimuleren.' : selectedLang === 'de' ? 'Vollständige Erholung zur Förderung der Muskelregeneration.' : selectedLang === 'es' ? 'Descanso completo para asimilar la carga de entrenamiento.' : selectedLang === 'fr' ? 'Repos complet pour optimiser la récupération et l\'adaptation.' : selectedLang === 'pt' ? 'Descanso completo para favorecer a recuperação e a adaptação.' : 'Full rest to promote cellular repair and adaptation.',
        steps: []
      },
      {
        date: dates[5],
        sport: benchmarkInfo.sport,
        description: selectedLang === 'nl' ? 'Langere Aerobe Duur' : selectedLang === 'de' ? 'Langer Grundlagen-Dauerlauf' : selectedLang === 'es' ? 'Tirada Larga Aeróbica' : selectedLang === 'fr' ? 'Sortie Longue Fondamentale' : selectedLang === 'pt' ? 'Progressão aeróbia longa' : 'Long Aerobic Progression',
        target_rooka: 60,
        details: selectedLang === 'nl' ? 'Gestage duurtraining met focus op cadans en hydratatie.' : selectedLang === 'de' ? 'Gleichmäßige Grundlagenausdauer mit Fokus auf Tritt-/Schrittfrequenz.' : selectedLang === 'es' ? 'Sesión de volumen aeróbico constante con hidratación controlada.' : selectedLang === 'fr' ? 'Endurance fondamentale régulière avec gestion de l\'hydratation.' : selectedLang === 'pt' ? 'Resistência aeróbia constante, com foco no ritmo e na alimentação.' : 'Steady aerobic endurance focusing on rhythm and fueling.',
        steps: [
          { type: 'warmup', exerciseName: 'Easy Warm-up', condition_type: 'time', condition_value: 10, target_type: 'no.target' },
          { type: 'interval', exerciseName: 'Conversational Pace Base', condition_type: 'time', condition_value: 60, target_type: 'heart.rate.zone', zone: 2 },
          { type: 'cooldown', exerciseName: 'Cool-down & Recovery Walk', condition_type: 'time', condition_value: 5, target_type: 'no.target' }
        ]
      },
      {
        date: dates[6],
        sport: 'Rest',
        description: selectedLang === 'nl' ? 'Herstel & Weekevaluatie' : selectedLang === 'de' ? 'Regeneration & Wochenrückblick' : selectedLang === 'es' ? 'Recuperación y Resumen Semanal' : selectedLang === 'fr' ? 'Récupération & Bilan Semaine' : selectedLang === 'pt' ? 'Recuperação e balanço semanal' : 'Recovery & Weekly Reflection',
        target_rooka: 0,
        details: selectedLang === 'nl' ? 'Lichte wandeling, foam rolling en voorbereiding op week 2.' : selectedLang === 'de' ? 'Leichter Spaziergang, Faszienrolle und Vorbereitung auf Woche 2.' : selectedLang === 'es' ? 'Caminata suave, foam roller y preparación para la semana 2.' : selectedLang === 'fr' ? 'Marche douce, rouleau de massage et préparation de la semaine 2.' : selectedLang === 'pt' ? 'Caminhada leve, rolo de espuma e balanço da primeira semana.' : 'Easy walk, foam rolling, and reviewing week 1 progress.',
        steps: []
      }
    ];

    // Fit the template week to the athlete's training week (ROO-49): a session on a day off moves
    // to a free training day, and none runs longer than that day allows. Without AI consent this
    // template is the plan, so it has to respect the days the athlete just picked.
    const availMap = require('../services/workoutPlanning').parseAvailability(resolvedAvailability);
    // Their own weekly sessions keep their day, and nothing else is planned there (ROO-70).
    const fixedByDate = await require('../services/workoutPlanning').getRecurringByDate(userId, dates);
    const openDays = withoutFixedDays(availMap, fixedByDate);
    const startWeek = answer
      ? currentTraining.sizeTemplateWeek(baselinePlan, answer, {
          unit: (seasonPlan.EVENT_TYPES[goalEventType] || seasonPlan.EVENT_TYPES.other).unit,
          testMinutes: minutesOf(baselinePlan[0].steps, baselinePlan[0].sport),
          room: dates.map((date) => {
            const limit = dayLimit(date, openDays);
            return limit.available ? (limit.maxMinutes ?? Infinity) : 0;
          }),
          sessions: Object.values(fixedByDate).flat(),
        })
      : baselinePlan;
    const plannedWeek = fitWeekToAvailability(startWeek, availMap, dates, { lang: selectedLang, fixedByDate });

    // Clear existing rows for these dates and insert baseline plan
    const targetDates = [...new Set(plannedWeek.map((day) => day.date).filter(Boolean))];
    if (targetDates.length > 0) {
      await new Promise((resolve) =>
        db.run(
          `DELETE FROM micro_plan WHERE user_id = ? AND date IN (${targetDates.map(() => '?').join(',')})`,
          [userId, ...targetDates],
          () => resolve()
        )
      );
    }

    const stmt = db.prepare(`
      INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    plannedWeek.forEach((day) => {
      stmt.run(
        userId,
        day.date,
        day.sport || 'Run',
        day.description || 'Workout',
        require('../services/zones').planDayTargetRooka(require('../services/stepUnits').normalizePlanDay(day)) || (day.sport === 'Rest' ? 0 : 40),
        day.details || '',
        Array.isArray(day.steps) ? JSON.stringify(day.steps) : typeof day.steps_json === 'object' ? JSON.stringify(day.steps_json) : (day.steps_json || '[]'),
        day.source === 'recurring' ? 'recurring' : 'coach'
      );
    });
    await new Promise((resolve) => stmt.finalize(() => resolve()));

    // 5. Post initial Coach Welcome message in chat_history immediately
    const welcomeMessages = {
      nl: `Welkom bij je gepersonaliseerde trainingsprogramma! Ik heb je profiel en doelen verwerkt en je eerste 7-daagse schema direct klaargezet.

**Je Eerste Stap: De Benchmark Test (${benchmarkInfo.testName})**
Voordat we gerichte trainingsintensiteiten kunnen programmeren, moeten we je huidige fysieke basislijn vastleggen. Deze test kalibreert je hartslag- en tempozones zodat elke toekomstige workout exact op het juiste inspanningsniveau plaatsvindt.

**Wat staat er deze eerste week op het programma?**
- **Dag 1–2**: **${benchmarkInfo.testName}** — Uitvoeren op geplande wedstrijdinspanning om je nulmeting te bepalen.
- **Vervolg van de week**: Actief herstel, gecontroleerde Zone 2 aerobe opbouw en een langere duurtraining afgestemd op jouw weekbeschikbaarheid.

**Wat moet je nu doen?**
1. Ga naar het **Vandaag** / **Schema** tabblad om de opwarmings- en kerninstructies van je benchmark test te bekijken.
2. Koppel je sporthorloge of hartslagmeter voor vertrek.
3. Voer de test uit zoals beschreven. Zodra je workout binnenkomt, analyseer ik je data en bereken ik je persoonlijke trainingszones!`,

      de: `Willkommen bei deinem maßgeschneiderten Trainingsprogramm! Ich habe dein Profil und deine Ziele analysiert und deinen ersten 7-Tage-Trainingsplan erstellt.

**Dein Erster Schritt: Der Baseline-Test (${benchmarkInfo.testName})**
Bevor wir gezielte Intensitätsbereiche festlegen können, müssen wir dein aktuelles Leistungsniveau ermitteln. Dieser Test kalibriert deine Herzfrequenz- und Leistungszonen, damit jedes Workout optimal auf dich abgestimmt ist.

**Dein Überblick für die erste Woche:**
- **Tag 1–2**: **${benchmarkInfo.testName}** — Durchführung im angestrebten Wettkampftempo zur Ermittlung deiner Ausgangswerte.
- **Rest der Woche**: Aktive Regeneration, kontrollierter Zone-2-Grundlagenaufbau und ein längerer Dauerlauf/Ausdauereinheit gemäß deinen Zeitfenstern.

**Deine nächsten Schritte:**
1. Öffne den Tab **Heute** / **Trainingsplan**, um die genauen Aufwärm- und Hauptteil-Schritte deines Baseline-Tests einzusehen.
2. Verbinde deine Sportuhr bzw. deinen Pulsgurt vor Beginn.
3. Absolviere den Test wie beschrieben. Sobald die Aktivität synchronisiert ist, berechne ich deine individuellen Trainingszonen!`,

      es: `¡Bienvenido a tu programa de entrenamiento personalizado! He analizado tu perfil y objetivos, y he programado tu plan inicial de 7 días.

**Tu Primer Paso: Prueba de Referencia (${benchmarkInfo.testName})**
Antes de comenzar con entrenamientos intensivos, necesitamos medir tu estado físico actual. Esta prueba calibrará tus zonas de frecuencia cardíaca y ritmo para que cada sesión futura tenga la intensidad exacta.

**Resumen de tu primera semana:**
- **Días 1–2**: **${benchmarkInfo.testName}** — Realízala al esfuerzo objetivo para establecer tus marcas base.
- **Resto de la semana**: Recuperación activa, desarrollo aeróbico en Zona 2 y una sesión de resistencia adaptada a tu disponibilidad.

**Instrucciones para comenzar:**
1. Ve a la pestaña **Hoy** / **Plan** para ver las instrucciones exactas de calentamiento y esfuerzo de tu prueba.
2. Conecta tu pulsómetro o reloj GPS antes de empezar.
3. Completa la prueba según lo indicado. ¡En cuanto se sincronice, analizaré tus métricas y calibraré tus zonas de entrenamiento!`,

      fr: `Bienvenue dans votre programme d'entraînement personnalisé ! J'ai analysé votre profil et vos objectifs, et j'ai programmé votre semaine initiale de 7 jours.

**Votre Première Étape : Le Test de Référence (${benchmarkInfo.testName})**
Avant de programmer des intensités précises, nous devons évaluer votre niveau de forme actuel. Ce test étalonnera vos zones de fréquence cardiaque et d'allure pour garantir l'efficacité de vos futures séances.

**Aperçu de votre première semaine :**
- **Jours 1–2** : **${benchmarkInfo.testName}** — À réaliser à l'allure cible pour établir votre référence initiale.
- **Reste de la semaine** : Récupération active, développement aérobie en Zone 2 et sortie longue adaptée à vos disponibilités.

**Que faire maintenant ?**
1. Rendez-vous sur l'onglet **Aujourd'hui** / **Programme** pour consulter les détails et l'échauffement de votre test.
2. Associez votre montre GPS ou ceinture cardiaque avant de partir.
3. Réalisez le test comme prescrit. Dès synchronisation, j'analyserai vos données pour calculer vos zones d'entraînement personnalisées !`,

      pt: `Bem-vindo ao teu programa de treino personalizado! Analisei o teu perfil e os teus objetivos, e criei o teu plano inicial de 7 dias.

**O teu primeiro passo: o teste de referência (${benchmarkInfo.testName})**
Antes de ajustarmos cargas de treino estruturadas, precisamos de medir a tua forma atual. Este teste calibra as tuas zonas de frequência cardíaca, potência e ritmo, para que cada treino futuro tenha exatamente a intensidade certa.

**Como é a tua primeira semana:**
- **Dias 1–2**: **${benchmarkInfo.testName}** — Faz o teste ao esforço-alvo para fixar a tua referência.
- **Resto da semana**: Recuperação ativa, construção controlada da base aeróbia na zona 2 e resistência de base adaptada à tua disponibilidade semanal.

**Próximos passos (o que fazer agora):**
1. Vê o separador **Hoje** / **Plano** para conheceres o aquecimento, a parte principal e o retorno à calma do teu teste.
2. Liga o teu monitor de frequência cardíaca ou relógio GPS (Garmin, Suunto, Apple Watch) antes de saíres.
3. Faz o teste como indicado. Assim que sincronizar, analiso os teus dados e calculo as tuas zonas de treino personalizadas!`,

      en: `Welcome to your personalized training program! I've analyzed your profile and goals, and created your initial 7-day training schedule.

**Your First Step: The Baseline Assessment (${benchmarkInfo.testName})**
Before we dial in structured training loads, we need to measure your current fitness benchmarks. This test calibrates your heart rate, power, and pace zones so that every future workout is tuned to the exact right physiological intensity.

**What your first week looks like:**
- **Days 1–2**: **${benchmarkInfo.testName}** — Execute at your target effort to lock in your baseline.
- **Rest of the week**: Active recovery, controlled Zone 2 aerobic base building, and foundational endurance tailored to your weekly availability.

**Next Steps (What to do right now):**
1. Check your **Today** / **Schedule** tab to review the exact warm-up, main set, and cool-down intervals for your benchmark test.
2. Connect your heart rate monitor or GPS watch (Garmin, Suunto, Apple Watch) before heading out.
3. Complete the assessment effort as prescribed. Once synced, I will analyze your data and compute your personalized training zones!`
    };
    // Free athletes get the rooka+ chat budget on their first day (utils.getEffectiveTokenLimit).
    const welcomeMsg = (welcomeMessages[selectedLang] || welcomeMessages.en) +
      (subTier === 'free' ? `\n\n${require('../services/i18n').t(selectedLang, 'chat.firstDayWelcome')}` : '');

    // The AI consent question is the coach's first message, ahead of the welcome.
    await ensureConsentPrompt(userId);

    // A changed answer can change the test the welcome talks about: it replaces the first one.
    if (revising) {
      await new Promise((resolve) =>
        db.run(
          `DELETE FROM chat_history WHERE user_id = ? AND role = 'coach' AND mood = 'motivated' AND payload_json IS NULL`,
          [userId],
          () => resolve(),
        ),
      );
    }
    await new Promise((resolve) => {
      db.run(
        `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'coach', ?, 'motivated')`,
        [userId, welcomeMsg],
        () => resolve()
      );
    });

    const consented = await hasAiConsent(userId);
    if (!consented) {
      await new Promise((resolve) => db.run(`UPDATE users SET onboarding_ai_pending = 1 WHERE id = ?`, [userId], () => resolve()));
    }

    // 6. Respond immediately to the client so account activation is instant (<100ms)
    res.json({
      success: true,
      canRevise: !consented,
      message: 'Onboarding finalized, initial plan and baseline test ready!',
      benchmark: benchmarkInfo
    });

    // 7. Tailor the 7-day schedule with the AI coach and generate a quest — but
    // only once the athlete has agreed to AI processing. Until then the
    // template plan above stands, and the tailoring runs when they accept.
    if (consented) setImmediate(() => tailorOnboardingPlan(userId));
  } catch (err) {
    console.error('Error finalizing onboarding:', err);
    res.status(500).json({ error: 'Failed to finalize onboarding setup.' });
  }
});

module.exports = router;
module.exports.tailorOnboardingPlan = tailorOnboardingPlan;
