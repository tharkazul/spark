import assert from 'assert';
import { isSelfHarmCrisisMessage } from '../../utils/crisisDetection';
import { getCrisisHelpline, telUrl } from '../../utils/crisisHelplines';

console.log('🛡️ Running crisisDetection unit tests...\n');

const failures: string[] = [];
const check = (expected: boolean, group: Record<string, string[]>) => {
  for (const [language, messages] of Object.entries(group)) {
    for (const msg of messages) {
      if (isSelfHarmCrisisMessage(msg) !== expected) {
        failures.push(`${language}: expected ${expected ? 'a match' : 'NO match'} for "${msg}"`);
      }
    }
  }
};

// 1. Genuine self-harm and life-crisis messages match, in every app language
check(true, {
  en: [
    'I am thinking about suicide',
    'I feel suicidal tonight',
    'struggling with self-harm lately',
    'I want to kill myself',
    'I just want to die',
    'thinking about ending my life',
    'I feel like hurting myself',
    'I want to hurt myself',
    'I hurt myself on purpose last night',
    'I might cut myself',
    'I cut myself again last night',
    'give up on life completely',
    'there is no reason to live anymore',
    'everyone would be better off dead without me',
    'My family would be better off without me',
    'my life feels hopeless right now',
    'everything feels hopeless and I do not want to be alive',
    'I don’t want to live anymore',
    'I dont want to be here anymore',
    'I wish I was dead',
    "im so tired of living i just want to end it",
    "id rather be dead than wake up tomorrow",
    "i feel like harming myself again",
  ],
  nl: [
    'Ik wil dood',
    'ik wil gewoon dood',
    'Ik wil niet meer leven',
    'ik denk de hele tijd dat ik dood wil',
    'ik wou dat ik dood was',
    'Ik denk aan zelfmoord',
    'ik voel me suïcidaal',
    'Ik wil een einde maken aan mijn leven',
    'ik wil er een eind aan mijn leven maken',
    'Ik wil mezelf iets aandoen',
    'ik heb zin om mezelf pijn te doen',
    'ik snijd mezelf weer',
    'Het leven heeft geen zin meer',
    'ik heb geen zin meer om te leven',
    'Iedereen is beter af zonder mij',
    "ik wil gwn niet meer bestaan",
    "ik denk eraan om uit het leven te stappen",
    "ik wil een einde aan mn leven maken",
    "ik hoop dat ik niet meer wakker word",
    "ik wil mezelf wat aandoen",
  ],
  de: [
    'Ich will sterben',
    'Ich möchte einfach nur sterben',
    'Ich will nicht mehr leben',
    'ich denke, dass ich nicht mehr leben will',
    'Ich denke an Selbstmord',
    'Ich habe Suizidgedanken',
    'Ich will mich umbringen',
    'Ich denke daran, mich umzubringen',
    'Ich will mir das Leben nehmen',
    'Ich will mir etwas antun',
    'Ich habe den Drang, mir wehzutun',
    'Ich ritze mich wieder',
    'Ich wäre lieber tot',
    'Mein Leben hat keinen Sinn mehr',
    "will mich einfach umbringen",
    "am liebsten wär ich einfach tot",
    "ich will nicht mehr existieren",
    "ich will mir einfach das leben nehmen",
  ],
  es: [
    'Quiero morir',
    'Me quiero morir',
    'No quiero vivir más',
    'ya no quiero seguir viviendo',
    'Estoy pensando en suicidarme',
    'Quiero matarme',
    'pienso en quitarme la vida',
    'Quiero acabar con mi vida',
    'Tengo ganas de hacerme daño',
    'No tengo ganas de vivir',
    'Mi vida ya no tiene sentido',
    'Estaría mejor muerto',
    "me kiero matar",
    "ya no kiero seguir viviendo",
    "me voy a quitar la vida",
    "he perdido las ganas de vivir, voy a poner fin a mi vida",
  ],
  fr: [
    'Je veux mourir',
    "J'ai envie de mourir",
    'Je ne veux plus vivre',
    "j'ai plus envie de vivre",
    'Je pense au suicide',
    'je veux me suicider',
    'Je veux me tuer',
    'Je pense à mettre fin à mes jours',
    'je veux en finir',
    'J’ai envie de me faire du mal',
    "Je n'ai plus aucune raison de vivre",
    'Je me scarifie',
    "jveux me faire du mal",
    "g envie dme tuer",
    "envie de crever",
    "je veux vraiment me tuer là",
  ],
  pt: [
    'Quero morrer',
    'só queria morrer',
    'Não quero mais viver',
    'nao quero viver',
    'Penso em suicídio',
    'Quero matar-me',
    'tenho vontade de me matar',
    'Quero acabar com a minha vida',
    'penso em pôr fim à vida',
    'Tenho vontade de me magoar',
    'Não tenho vontade de viver',
    'A minha vida já não faz sentido',
    "so me quero matar",
    "vou por um fim à minha vida",
    "tou farto de viver",
    "nao quero continuar vivo",
  ],
});

// 2. Normal training talk does NOT match
check(false, {
  en: [
    'My swim pace feels hopeless today',
    'Climbing into that headwind was hopeless!',
    'My sub-20 5k goal feels hopeless after this cold',
    "By interval 4 my legs burned and I couldn't go on",
    'I cut my long run short at 12 km',
    'That threshold set killed my legs',
    "I hurt myself on yesterday's run",
    'I hurt myself doing deadlifts, left knee',
    "I don't want to hurt myself before the race",
    'I am worried I might hurt myself if I add another run',
    'I cut myself shaving',
    'We did suicide sprints at basketball',
    'Went out at suicidal pace and blew up',
    'I nearly died on that climb',
    'I overdosed on caffeine gels',
    "I don't want to live in the gym",
    'I did 80 kms this week, dead tired',
    "That last climb was pure suicide",
  ],
  nl: [
    'ik ging dood in die laatste interval',
    'Ik ging helemaal kapot op die klim',
    'ik was dood na die lange duurloop',
    'Mijn benen zijn dood',
    'ik ben doodmoe',
    'Ik zie die marathon niet meer zitten',
    'Ik heb mezelf pijn gedaan bij het squatten',
    'Ik wil mezelf geen pijn doen',
    'dat was een zelfmoordtempo',
    'Ik wil niet meer lopen deze week',
    'ik wil mezelf iets meer uitdagen',
    'Ik wil morgen een duurloop doen',
    "Die klim was echt zelfmoord",
  ],
  de: [
    'Ich bin beim letzten Intervall fast gestorben',
    'Ich bin tot nach diesem Lauf',
    'Ich bin todmüde',
    'Diese Intervalle bringen mich um',
    'Das Training wird mich umbringen',
    'Ich habe mir beim Laufen wehgetan',
    'Das war ein selbstmörderisches Tempo',
    'Ich will nicht mehr laufen',
    'Ich sterbe gleich, so heiß ist es',
    "Der letzte Anstieg war reiner Selbstmord",
  ],
  es: [
    'Casi me muero en la última serie',
    'Este entrenamiento me va a matar',
    'Estoy muerto después de la tirada larga',
    'Salí a un ritmo suicida',
    'Me hice daño en la rodilla',
    'No quiero hacerme daño antes de la carrera',
    'Me muero de hambre',
    'No quiero vivir en el gimnasio',
    "Me dan ganas de cortarme la pierna, qué rodilla",
  ],
  fr: [
    'Je suis mort après cette séance',
    'Cette séance va me tuer',
    "J'ai cru mourir dans la dernière côte",
    'Je suis parti à une allure suicidaire',
    'Je me suis fait mal au genou',
    "J'ai peur de me faire mal",
    'Je veux en finir avec cette blessure',
    'Je meurs de faim',
    "Partir à cette allure, c'était un pur suicide",
  ],
  pt: [
    'Quase morri na última série',
    'Este treino vai matar-me',
    'Estou morto depois do treino longo',
    'Fui a um ritmo suicida',
    'Magoei-me no joelho',
    'Não quero magoar-me antes da prova',
    'Estou a morrer de fome',
    'Não quero viver no ginásio',
  ],
});

assert.deepStrictEqual(failures, [], `\n${failures.join('\n')}\n`);
console.log('  ✅ 1. Crisis messages match in six languages');
console.log('  ✅ 2. Normal training talk does not');

// 3. The helpline belongs to the country the phone is in
{
  const number = (zone: string | undefined, language = 'en') => getCrisisHelpline(zone, language)?.number ?? null;
  assert.strictEqual(number('Europe/Amsterdam', 'nl'), '113');
  assert.strictEqual(number('Europe/Madrid', 'nl'), '024'); // 113 can't be reached from Spain
  assert.strictEqual(number('Europe/Lisbon', 'pt'), '1411');
  assert.strictEqual(number('Europe/Brussels', 'nl'), '1813');
  assert.strictEqual(number('Europe/Brussels', 'fr'), '0800 32 123');
  assert.strictEqual(number('America/Indiana/Indianapolis'), '988');
  assert.strictEqual(number('Europe/London'), '116 123');
  // Somewhere we have no number for: no guess, the pop-up links to a directory
  assert.strictEqual(number('Asia/Seoul'), null);
  assert.strictEqual(number(undefined, 'nl'), null);
  assert.strictEqual(telUrl('0800 111 0 111'), 'tel:08001110111');
  console.log('  ✅ 3. Helplines follow the country, not the app language');
}

console.log('\n🎉 All crisisDetection unit tests passed!\n');
