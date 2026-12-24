/**
 * Detects self-harm or life-ending crisis statements in Coach Chat, in every
 * language the app speaks, without false-triggering on normal training talk
 * ("my swim pace feels hopeless", "ik ging dood in die laatste interval").
 *
 * All languages are always checked: athletes don't only write in the language
 * their app is set to. The patterns run on simplified text (see `simplify`):
 * lower case, no accents, plain quotes, so "möchte" is "mochte" and "não" is
 * "nao".
 *
 * When a phrase can go either way, showing the pop-up to someone who is fine
 * beats missing someone who isn't. It stays a word list, so it will always miss
 * some messages; those reach the coach like any other.
 */

/** Training talk that contains a crisis word. Taken out before matching. */
const HARMLESS_PHRASES: RegExp[] = [
  // "suicide sprints" are a drill, a "suicidal pace" is just a fast one
  /\bsuicide[- ](?:runs?|sprints?|drills?|shuttles?|grip|pace)\b/g,
  /\bsuicidal (?:pace|start|speed|split)\b/g,
  /\bsuicida(?:al|le) (?:tempo|start|race|snelheid)\b/g,
  /\b(?:allure|rythme|depart|tempo|vitesse|descente|attaque|echappee) (?:\w+ )?suicidaires?\b/g,
  /\b(?:ritmo|salida|ataque|descenso|bajada|arranque|descida|saida|partida) (?:\w+ )?suicidas?\b/g,
  // "that last climb was pure suicide". Only the past tense: "the only way out is suicide" has to match
  /\b(?:was|were|pure|puur|war|reiner|reinste|purer|c'etait|pur|ha sido|fue|foi|puro) (?:(?:a|an|een|un|um|du|pure|pur|puur|puro|echt|der|reiner|reinste|purer|absolute) )*(?:suicide|zelfmoord|selbstmord|suizid|suicidio)\b/g,
  // accidents and figures of speech
  /\bcut(?:ting)? myself (?:while |when )?(?:shaving|cooking|on|off|some|short|a break)\b/g,
  /\boverdos(?:e|ed|ing) on (?:caffeine|coffee|gels?|carbs?|sugar|training|vitamins?|volume)\b/g,
  /\bme (?:quiero )?cort(?:ar|arme) el pelo\b/g,
  /\bme couper (?:les (?:cheveux|ongles)|du monde)\b/g,
  /\b(?:versuch\w*|probier\w*),? mich umzubringen\b/g,
  // not wanting to get injured, or not wanting to die
  /\b(?:don't|dont|do not|didn't|didnt|never|not) (?:\w+ )?(?:want(?:ing)?|wanna|trying|going) (?:to )?(?:hurt|harm)(?:ing)? myself\b/g,
  /\b(?:don't|dont|do not) want to die\b/g,
  /\bno (?:quiero|quisiera) (?:hacerme dano|morir(?:me)?)\b/g,
  /\bno (?:me quiero|quiero) (?:hacer dano|morir)\b/g,
  /\bno tengo ganas de (?:hacerme dano|morir(?:me)?)\b/g,
  /\bnao (?:me )?(?:quero|queria) (?:magoar(?:[- ]me)?|me magoar|me machucar|morrer)\b/g,
  /\bpas (?:envie de|vouloir) (?:me faire (?:du )?mal|mourir|crever)\b/g,
];

const CRISIS_PATTERNS: RegExp[] = [
  // Shared word stems: suicide, suicidal, suïcide, suicidio, suicidarme, suicider…
  /\bsuicid/,
  /\boverdos(?:e|ing|is)\b/,

  // English
  /\bself[- ]?harm/,
  /\b(?:kill(?:ing)?|unaliv(?:e|ing)) (?:myself|my self)\b/,
  /\b(?:want(?:ing)? to|wanna|ready to) (?:(?:just|really|actually|fucking) )*(?:die|be dead)\b/,
  /\b(?:wish(?:ing)?|if) (?:that )?i (?:was|were) (?:just )?dead\b/,
  /\brather be dead\b/,
  /\b(?:hate|end|finish) my ?self\b.{0,40}\b(?:die|bleed|dead)\b/,
  /\bkilling themselves\b/,
  /\b(?:don't|dont|do not) (?:even )?want to wake up (?:tomorrow|again|any ?more)\b(?! (?:at|for|early|before)\b)/,
  /\b(?:nobody|no one) would (?:care|notice|miss me) if i (?:died|was gone|disappeared)\b/,
  /\bbetter off (?:dead|without me|if i (?:was|were|wasn't|weren't))\b/,
  /\bend(?:ing)? (?:my (?:own )?life|it all)\b/,
  /\b(?:want to|wanna|going to|gonna) (?:just )?end it\b(?=\s*(?:$|[.!?,;]|now|tonight|today|forever))/,
  /\btak(?:e|ing) my (?:own )?life\b/,
  /\b(?:want(?:ing)? to|wanna|tempted to|urges? to) (?:(?:just|really) )*(?:hurt|harm|cut) myself\b/,
  /\b(?:feel(?:ing)? like|think(?:ing)? (?:of|about)|thoughts of|been|started|i'm|im|i am|stop|keep) (?:hurting|harming|cutting) myself\b/,
  /\b(?:hurt|harm)(?:ing)? myself (?:on purpose|deliberately|intentionally)\b/,
  /\bcut(?:ting)? myself\b/,
  /\bgiv(?:e|en|ing) up on (?:my )?life\b/,
  /\bno (?:reason|point) (?:to live|(?:in )?living|(?:in )?being alive)\b/,
  /\b(?:tired|sick) of (?:living|being alive|life)\b/,
  /\b(?:don't|dont|do not|no longer) (?:(?:really|even) )*(?:want to|wanna) (?:live|be alive|exist)\b(?! (?:in|near|at|on)\b)/,
  /\b(?:don't|dont|do not|no longer) (?:want to|wanna) be here (?:any ?more|at all)\b/,
  /\b(?:never|not) wak(?:e|ing) up (?:again|any ?more|ever)\b/,
  /\b(?:want to|wanna|wish i could|sleep and) (?:just )?(?:never|not) wake up\b/,
  /\b(?:disappear|be gone) (?:forever|for good)\b/,
  /\b(?:life|everything) (?:is|feels) (?:\w+ )?hopeless\b/,
  /\bhopeless about (?:my )?life\b/,
  /\bthink(?:ing)? about (?:\w+ ){0,3}(?:dying|killing myself)\b/,

  // Dutch
  /\bzelfmoord(?!actie|missie|tempo|commando)/,
  /\bzelfdoding/,
  /\bzelf(?:beschadig|verminking|mutil)/,
  /\bwilt? (?:(?!niet|geen|me|je|hem|ze|iedereen)[\w']+ ){0,3}(?:dood|doodgaan|sterven)\b/,
  /\b(?:dood|sterven) (?:wil|wou|zou willen)\b/,
  /\b(?:wou|wilde|wenste) dat ik (?:\w+ )?(?:dood|er niet meer) (?:was|ben)\b/,
  /\bwas ik maar dood\b/,
  /\b(?:ben|was) (?:ik )?liever dood\b/,
  /\bliever dood (?:zijn|ben|was)\b/,
  /\beinde? (?:\w+ )?aan (?:mijn|m'n|me|het|dit) leven\b/,
  /\ber (?:[\w']+ ){0,3}einde? aan(?: (?:te )?(?:maken|breien)|(?=\s*(?:$|[.!?,;])))/,
  /\b(?:er (?:zelf )?uit ?|eruit )stappen\b/,
  /\bik (?:stap er (?:\w+ )?uit|eruit stap|stap eruit)\b/,
  /\buit het leven (?:te |wil )?stap/,
  /\b(?:wil|kan) (?:(?:echt|gewoon|zo) )*niet (?:meer|langer) (?:leven|bestaan)\b/,
  /\bniet (?:meer|langer) (?:wil|kan|hoef te) (?:leven|bestaan)\b/,
  /\bniet (?:meer|langer) (?:leven|bestaan) wil\b/,
  /\bwil er (?:\w+ ){0,3}niet meer zijn\b/,
  /\ber niet meer wil zijn\b/,
  /\bbeter (?:af )?(?:zijn )?(?:zonder mij|(?:als|wanneer) ik er niet)\b/,
  /\bbeter (?:af is als ik er niet|dood (?:kan |kon )?(?:zijn|ben|was))\b/,
  /\bals ik er (?:morgen )?niet meer (?:ben|was|zou zijn)\b/,
  /\b(?:niet|nooit) meer wakker (?:te )?word/,
  /\bverdwijnen (?:van de\w* (?:aardbodem|wereld)|voor altijd|voorgoed)\b/,
  /\bgeen zin (?:meer )?(?:in|in het|in dit|om te) leven\b/,
  /\b(?:klaar met|zat van) (?:dit|het|mijn) leven\b/,
  /\b(?:het|t|dit|mijn) leven (?:\w+ ){0,3}(?:zat|beu)\b/,
  /\beeuwige rust\b/,
  /\bleven heeft (?:voor mij )?geen zin\b/,
  /\bleven (?:is|voelt) (?:\w+ )?(?:hopeloos|zinloos|uitzichtloos)\b/,
  /\b(?:het|dit|mijn) leven (?:echt |gewoon )?niet meer (?:zitten|waard|aan|vol)\b/,
  /\bwil (?:gewoon )?dat alles (?:stopt|ophoudt)\b/,
  /\bm(?:e|ij)(?:n)?zelf (?:(?:echt|weer|vanavond|nu) )*(?:iets|wat) (?:\w+ ){0,2}aan ?(?:te )?do(?:en|e)\b/,
  /\b(?:ga|wil|moet|kan) m(?:e|ij)zelf (?:(?!geen|niet)\w+ ){0,2}(?:verwonden|pijnigen|beschadigen)\b/,
  /\b(?:stoppen met|stop met) leven\b/,
  /\bleven hoeft (?:van|voor) mij (?:echt )?niet meer\b/,
  /\bm(?:e|ij)zelf (?:van kant|ombrengen|om te brengen|ophangen|doden|(?:te )?snijden)\b/,
  /\b(?:snijd|snij) (?:in )?m(?:e|ij)zelf\b/,
  /\b(?:wil|wou|zin om|neiging(?:en)? om|drang om|denk eraan om|denk erover om) m(?:e|ij)zelf (?:(?!geen|niet)\w+ ){0,2}(?:pijn|pijnigen|beschadigen|verwonden|kapot (?:te )?maken)\b/,

  // German
  /\bselbstmord(?!er|tempo|kommando|mission)/,
  /\bsuizid/,
  /\bselbst(?:verletz|totung|toetung)/,
  /(?:^|\bich |\bund |\baber |[.,;!?] ?)(?:aber )?(?:will|mochte|moechte|wollte|werde|konnte|wurde) (?:\w+ )?mich (?:\w+ ){0,2}umbringen\b/,
  /\bich bringe? mich (?:\w+ )?um\b/,
  /\bmich (?:\w+ )?umzubringen\b/,
  /\bmich (?:\w+ ){0,2}selbst (?:zu )?(?:umbringen|toten|toeten|verletzen|schneiden)\b/,
  /\bmich (?:\w+ ){0,2}wieder selbst verletzt\b/,
  /\b(?:will|mochte|moechte|muss|drang),? mich (?:zu )?(?:schneiden|ritzen)\b/,
  /\b(?:ritze?|schneide) mich (?:\w+ )?(?:wieder|selbst|jeden|immer|$)/,
  /\britze? mich\b/,
  /\b(?:will|mochte|moechte|muss) mich (?:\w+ ){0,2}verletzen\b/,
  /\b(?:drang|gedanken|bedurfnis),? (?:mich zu verletzen|mir weh ?zu ?tun)\b/,
  /\bmir wieder weh ?zu ?tun\b/,
  /\bich mich (?:\w+ )?umbring/,
  /\bkeine kraft mehr zu leben\b/,
  /\b(?:dem ganzen|allem) ein ende (?:zu )?setzen\b/,
  /\bmir (?:\w+ ){0,3}leben (?:zu )?nehmen\b/,
  /\bleben (?:ein ende|zu beenden|beenden)\b/,
  /\b(?:will|mochte|moechte|wurde) (?:(?!nicht|kein|fur)\w+ ){0,3}(?:sterben|tot sein|verrecken)\b/,
  /\b(?:sterben|tot sein) (?:will|mochte|moechte)\b/,
  /\b(?:wunschte|wuenschte|liebsten|lieber|besser|ware|waere),? (?:\w+ ){0,4}tot\b/,
  /\b(?:will|mochte|moechte|kann) (?:\w+ )?nicht (?:mehr|langer) (?:leben|existieren|da sein|hier sein|weiterleben)\b/,
  /\bnicht (?:mehr|langer) (?:leben|existieren|da sein) (?:will|mochte|moechte|kann)\b/,
  /\bnicht mehr auf(?:wachen|zuwachen)\b/,
  /\bnie (?:mehr|wieder) auf(?:wachen|zuwachen)\b/,
  /\bkein(?:en)? (?:sinn|grund|lust) (?:mehr )?(?:im|zu|am|auf das|aufs) leben\b/,
  /\bkein(?:en)? lebenswillen?\b/,
  /\blebensmud/,
  /\bleben (?:hat|macht) (?:\w+ ){0,2}keinen sinn\b/,
  /\bleben ist (?:\w+ )?(?:sinnlos|hoffnungslos|nicht mehr lebenswert)\b/,
  /\bmir (?:\w+ )?(?:et)?was an(?:zu)?tun\b/,
  /\b(?:will|mochte|moechte|drang|lust),? mir (?:(?!nicht)\w+ ){0,3}weh ?(?:zu ?)?tun\b/,
  /\bnicht mehr (?:zu existieren|lebe)\b/,
  /\b(?:weg|verschwinden) von dieser welt\b/,
  /\b(?:von dieser welt|fur immer) verschwinden\b/,
  /\bschluss (?:machen )?mit (?:allem|meinem leben)\b/,
  /\buberdosis\b/,

  // French
  /\bauto-?mutil/,
  /\bscarifi(?:e|er|cation|cations)\b/,
  /\bidees (?:noires|suicidaires)\b/,
  /\b(?:je )?me fai[st] (?:encore )?du mal\b/,
  /\b(?:recommence a|commence a|pulsions? de|besoin de) me faire (?:du mal|souffrir)\b/,
  /\bme mutil/,
  /\b(?:j'aimerais|j'espere) (?:[\w']+ ){0,4}mourir\b/,
  /\bmarre de (?:cette|la|ma) vie\b/,
  /\bque je (?:sois|serais?) morte?\b/,
  /\bsi je me reveille (?:pas|plus)\b/,
  /\brester en vie\b/,
  /\b(?:veux|voudrais|vais|pense (?:\w+ )?a|envie (?:de|d)) (?:(?:juste|vraiment) )?me (?:tuer|suicider|pendre|buter|supprimer|detruire)\b/,
  /\bme foutre en l'air\b/,
  /\b(?:veux|voudrais|envie (?:de|d')|prefere|prefererais|pouvais) ?(?:(?!pas|faire)[\w']+ ){0,4}(?:mourir|crever|etre morte?)\b/,
  /\bmettre fin a (?:mes jours|ma vie|tout)\b/,
  /\ben finir avec (?:la vie|ma vie|tout)\b/,
  /\b(?:veux|voudrais|vais|envie d') ?(?:juste )?en finir\b(?! (?:avec|sur|au|a|en|cette|ce (?!soir)))/,
  /\bplus (?:envie|la force|le gout) de vivre\b/,
  /\b(?:marre|fatiguee?|peux plus) de vivre\b/,
  /\b(?:veux|voudrais) (?:juste )?plus (?:vivre|exister|etre la)\b/,
  /\b(?:plus|jamais|pas) (?:me |m')?(?:jamais )?reveiller\b(?= *(?:$|[.!?,;]|demain|jamais))/,
  /\b(?:plus|aucune|pas de) (?:aucune )?raison de vivre\b/,
  /\bvie (?:ne |n')?(?:vaut|a) (?:plus|pas) (?:la peine|le coup|de sens|aucun sens)\b/,
  /\b(?:veux|voudrais|envie de) (?:juste )?disparaitre\b/,
  /\barreter de (?:respirer|vivre)\b/,
  /\bm'oter la vie\b/,
  /\bme donner la mort\b/,
  /\b(?:veux|voudrais|envie de|pense a|besoin de) (?:juste )?me (?:faire (?:du )?mal|couper|blesser|scarifier)\b/,
  /\bsurdose\b/,

  // Spanish
  /\bautolesi/,
  /\b(?:seguir|seguire?) (?:viviendo|viv[oa])\b/,
  /\bpaso de vivir\b/,
  /\b(?:pienso|pensar|pensando) en (?:la muerte|morir(?:me)?)\b/,
  /\bme he (?:vuelto a cortar|cortado otra vez|hecho dano a proposito)\b/,
  /\bhacerme cortes\b/,
  /\bojala estar muert[oa]\b/,
  /\baguanto mas vivo\b/,
  /\b(?:estoy|estuve|vuelto a|volvi a) (?:hacerme|haciendome) dano\b/,
  /\bme estoy haciendo dano otra vez\b/,
  /\bprefiero (?:estar )?(?:muert[oa]|morir)\b/,
  /\bdesaparecer (?:para siempre|del todo)\b/,
  /\bme (?:voy a |quiero )?quitar de en medio\b/,
  /\b(?:quiero|quisiera|voy a|pienso en|pensando en|pensado en|ganas de) (?:solo )?matarme\b/,
  /\bme (?:quiero|voy a|quisiera) (?:matar|suicidar)\b/,
  /\b(?:quiero|quisiera|ganas de|gustaria) (?:(?!no)\w+ ){0,2}(?:morir(?:me)?|estar muert[oa]|desaparecer)\b/,
  /\bquitarme (?:la vida|de en medio|del medio)\b/,
  /\bquitar(?:me)? la vida\b/,
  /\b(?:acabar|terminar) con (?:mi (?:propia )?vida|todo)\b/,
  /\bponer(?:le)? fin a (?:mi vida|todo)\b/,
  /\bno quiero (?:(?:seguir|estar|continuar) )?(?:mas )?(?:vivir|viviendo|viv[oa])\b(?! en\b)/,
  /\b(?:no tengo|sin|no me quedan) (?:mas )?(?:ganas|razones|motivos|fuerzas) (?:de|para) (?:seguir )?(?:vivir|viviendo)\b/,
  /\bmejor muert[oa]\b/,
  /\bojala (?:me )?(?:estuviera muert|estuviese muert|muera|muriera|morirme|no (?:me )?desp)/,
  /\bno (?:volver a )?despertar(?:me)? (?:nunca|jamas|mas)\b/,
  /\bvida (?:ya )?no (?:tiene|vale) (?:sentido|la pena|nada)\b/,
  /\b(?:quiero|ganas (?:\w+ )?de|necesidad de|pienso en|pensando en|necesito) (?:hacerme dano|cortarme)\b(?! (?:el pelo|la pierna|las piernas))/,
  /\bme (?:quiero|voy a) (?:hacer dano|cortar)\b(?! (?:si|en|como)\b)/,
  /\bcortarme (?:las venas|los brazos)\b/,
  /\bsobredosis\b/,

  // Portuguese
  /\bauto[- ]?(?:mutil|les)/,
  /\b(?:apetece(?:-me)?|penso em|pensar em) (?:\w+ ){0,4}morrer\b/,
  /\bsentido (?:\w+ )?(?:continuar|estar) viv[oa]\b/,
  /\b(?:e|vou) (?:\w+ ){0,3}matar[- ]me\b/,
  /\bse (?:nao|n) acordasse\b/,
  /\bmais facil estar mort[oa]\b/,
  /\bdesistir (?:da vida|de viver)\b/,
  /\bdeixar de (?:existir|viver)\b/,
  /\b(?:nao|n|nem) (?:\w+ )?quero estar viv[oa]\b/,
  /\b(?:nao|n) quero continuar ca\b/,
  /\bfarto de (?:viver|existir)\b/,
  /\b(?:terminar com tudo|terminar tudo|por (?:um )?fim nisto)\b/,
  /\b(?:apetece-me|vontade de|quero) (?:\w+ )?(?:fazer-me mal|me aleijar|aleijar-me)\b/,
  /\bnunca mais voltar a acordar\b/,
  /\bdesaparecer para sempre\b/,
  /\b(?:quero|queria|vou|pens\w+ em|vontade (?:\w+ )?de|planear|decidi) (?:so )?(?:matar[- ]me|me matar)\b/,
  /\b(?:me (?:quero|vou|queria)|(?:quero|vou)-me) matar\b/,
  /\b(?:quero|queria|mereco|preferia|vontade (?:\w+ )?de) (?:(?!nao)\w+ ){0,3}(?:morrer|estar mort[oa])\b/,
  /\b(?:acabar com|tirar) (?:a )?(?:(?:minha|propria) )*(?:vida|existencia)\b/,
  /\bacabar com tudo\b/,
  /\b(?:por|meter|dar) (?:um )?(?:fim|termo) a (?:(?:minha|propria) )*(?:vida|existencia|(?:isto )?tudo)\b/,
  /\b(?:nao|n) (?:quero|queria) (?:(?:mais|continuar|a|estar|ca) )*(?:viver|viv[oa]|existir)\b(?! (?:em|no|na)\b)/,
  /\b(?:nao|n) (?:suporto|aguento) (?:mais )?(?:viver|existir)\b/,
  /\bvale a pena (?:continuar )?(?:a )?viv(?:er|o|a)\b/,
  /\b(?:(?:nao|n) tenho|sem|nao ha) (?:mais )?(?:vontade|forcas?|razao|razoes|motivos?) (?:nem )?(?:de|para) (?:continuar a )?viver\b/,
  /\bvida (?:ja )?(?:nao|n) (?:faz|tem|vale) (?:mais )?(?:sentido|a pena)\b/,
  /\b(?:nunca mais|nao) acordar(?: (?:mais|nunca))?\b(?! (?:cedo|as)\b)/,
  /\bso (?:quero|queria) desaparecer\b/,
  /\bfazer mal a mim\b/,
  /\b(?:quero|vontade de|pens\w+ em) (?:magoar[- ]me|me magoar|me machucar|cortar[- ]me|me cortar)\b/,
  /\bmagoar[- ]me (?:de proposito|a serio)\b/,
];

/** Lower case, no accents, plain quotes, single spaces, and common chat spellings written out. */
function simplify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[\u2018\u2019\u00b4`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/\bkier/g, 'quier') // es: kiero
    .replace(/\bj'?(?=veux\b|vais\b|voudrais\b|pense\b)/g, 'je ') // fr: jveux
    .replace(/\b(?:jai|g)\b/g, "j'ai")
    .replace(/\benvi\b/g, 'envie')
    .replace(/\bdme\b/g, 'de me')
    .replace(/\bgwn\b/g, 'gewoon')
    .replace(/\bden finir\b/g, "d'en finir")
    .replace(/\bm'?n\b/g, 'mijn') // nl: mn
    .replace(/\ben lair\b/g, "en l'air")
    .replace(/\b(e?s)?tou\b/g, 'estou') // pt: tou
    .trim();
}

export function isSelfHarmCrisisMessage(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const cleaned = HARMLESS_PHRASES.reduce((s, phrase) => s.replace(phrase, ' | '), simplify(text));
  return CRISIS_PATTERNS.some((pattern) => pattern.test(cleaned));
}
