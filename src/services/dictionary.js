import { serverTranslation } from './subtitles.js';
import { readCache, writeCache, fetchTimed } from "./cache.js";
import { MYMEMORY_API_URL } from "../config.js";

/**
 * Локальный словарь базовой и киношной английской лексики для мгновенного перевода (0 мс).
 */
const LOCAL_DICT = {
  "don't":"не делаю / не делай", "doesn't":"не делает", "didn't":"не сделал",
  "can't":"не могу", "cannot":"не мочь", "won't":"не буду", "wouldn't":"не стал бы",
  "isn't":"не является / не", "aren't":"не являются / не", "wasn't":"не был", "weren't":"не были",
  "shouldn't":"не следует", "couldn't":"не мог", "haven't":"ещё не / не имею", "hasn't":"ещё не / не имеет",
  "i'm":"я / я являюсь", "you're":"ты / вы", "we're":"мы", "they're":"они", "i've":"я уже / у меня есть",
  "let's":"давай / давайте", "it's":"это / это является", "that's":"это / то есть",

  // Местоимения, предлоги, союзы и базовые слова
  i: "я", you: "ты / вы", he: "он", she: "она", it: "это / оно", we: "мы", they: "они",
  me: "мне / меня", him: "его / ему", her: "её / ей", us: "нас / нам", them: "их / им",
  my: "мой", your: "твой / ваш", his: "его", our: "наш", their: "их",
  this: "это", that: "то / что", these: "эти", those: "те",
  "stick-up": "вооружённое ограбление", "stickup": "вооружённое ограбление",
  the: "определённый артикль", a: "неопределённый артикль", an: "неопределённый артикль",
  and: "и", or: "или", but: "но", if: "если", because: "потому что", when: "когда",
  where: "где / куда", why: "почему", how: "как", who: "кто", what: "что / какой",
  which: "который", while: "пока", until: "пока не", before: "до", after: "после",
  in: "в", on: "на", at: "у / в", to: "к / в", from: "от / из", with: "с", without: "без",
  for: "для", of: "из / о", about: "о / около", into: "внутрь", through: "через",
  over: "над / через", under: "под", between: "между", around: "вокруг", near: "рядом",
  here: "здесь", there: "там", now: "сейчас", then: "тогда / затем", always: "всегда",
  never: "никогда", sometimes: "иногда", often: "часто", soon: "скоро", today: "сегодня",
  tomorrow: "завтра", yesterday: "вчера", again: "снова", still: "всё ещё", already: "уже",
  just: "просто / только что", only: "только", very: "очень", really: "действительно",
  too: "слишком / тоже", so: "так / поэтому", more: "больше", most: "наиболее",
  all: "все / всё", some: "некоторые / немного", any: "любой", no: "нет", not: "не",
  yes: "да", maybe: "может быть", please: "пожалуйста", sorry: "прости / извини",
  thank: "благодарить", thanks: "спасибо", hello: "привет", hi: "привет", goodbye: "прощай",

  // Частые глаголы и их формы
  be: "быть", am: "есть (я)", is: "есть", are: "есть", was: "был", were: "были", been: "был",
  have: "иметь", has: "имеет", had: "имел", do: "делать", does: "делает", did: "делал",
  can: "мочь", could: "мог бы", will: "будет", would: "бы", should: "следует", must: "должен",
  go: "идти", went: "пошёл", gone: "ушёл", come: "приходить", came: "пришёл",
  see: "видеть", saw: "видел", seen: "виденный", look: "смотреть", watch: "смотреть",
  hear: "слышать", heard: "слышал", listen: "слушать", speak: "говорить", spoke: "говорил",
  talk: "разговаривать", say: "сказать", said: "сказал", tell: "рассказать", told: "сказал",
  ask: "спрашивать", answer: "отвечать", know: "знать", knew: "знал", known: "известный",
  think: "думать", thought: "думал / мысль", understand: "понимать", understood: "понял",
  remember: "помнить", forget: "забывать", forgot: "забыл", believe: "верить",
  feel: "чувствовать", felt: "чувствовал", want: "хотеть", need: "нуждаться",
  like: "нравиться / как", love: "любить", hate: "ненавидеть", hope: "надеяться",
  wait: "ждать", stay: "оставаться", leave: "уходить / оставлять", left: "ушёл / левый",
  run: "бежать", ran: "бежал", walk: "идти пешком", move: "двигаться", stop: "останавливаться",
  start: "начинать", begin: "начинать", began: "начал", finish: "заканчивать", end: "конец / заканчивать",
  open: "открывать", close: "закрывать", turn: "поворачивать", follow: "следовать",
  find: "находить", found: "нашёл", lose: "терять", lost: "потерянный",
  give: "давать", gave: "дал", take: "брать", took: "взял", taken: "взятый",
  get: "получать", got: "получил", make: "делать / создавать", made: "сделал",
  keep: "держать / сохранять", kept: "держал", hold: "держать", held: "держал",
  bring: "приносить", brought: "принёс", put: "класть", set: "устанавливать",
  try: "пытаться", help: "помогать", work: "работать", play: "играть",
  live: "жить", die: "умирать", save: "спасать / сохранять", protect: "защищать",
  fight: "сражаться", fought: "сражался", win: "побеждать", won: "победил",
  learn: "учиться", study: "изучать", teach: "учить", read: "читать", write: "писать",
  wrote: "написал", call: "звать / звонить", meet: "встречать", met: "встретил",
  show: "показывать", hide: "прятать", happen: "происходить", mean: "значить", meant: "имел в виду",
  seem: "казаться", become: "становиться", became: "стал", grow: "расти",
  stand: "стоять", sit: "сидеть", fall: "падать", fell: "упал", fly: "летать", flew: "летел",
  sleep: "спать", wake: "просыпаться", eat: "есть", drink: "пить", buy: "покупать",
  pay: "платить", send: "отправлять", sent: "отправил", drive: "вести машину",
  ride: "ехать верхом", swim: "плавать", jump: "прыгать", smile: "улыбаться",
  laugh: "смеяться", cry: "плакать", shout: "кричать", whisper: "шептать",

  // Существительные и киношная лексика
  time: "время", year: "год", day: "день", night: "ночь", morning: "утро", evening: "вечер",
  life: "жизнь", world: "мир", earth: "земля", space: "космос / пространство",
  star: "звезда", sun: "солнце", moon: "луна", sky: "небо", sea: "море", ocean: "океан",
  water: "вода", fire: "огонь", wind: "ветер", rain: "дождь", snow: "снег",
  city: "город", town: "городок", street: "улица", road: "дорога", way: "путь / способ",
  home: "дом", house: "дом", room: "комната", door: "дверь", window: "окно",
  place: "место", school: "школа", office: "офис", station: "станция", ship: "корабль",
  car: "машина", train: "поезд", plane: "самолёт", boat: "лодка",
  man: "мужчина", men: "мужчины", woman: "женщина", women: "женщины",
  child: "ребёнок", children: "дети", boy: "мальчик", girl: "девочка",
  family: "семья", mother: "мать", mom: "мама", father: "отец", dad: "папа",
  brother: "брат", sister: "сестра", son: "сын", daughter: "дочь",
  friend: "друг", enemy: "враг", hero: "герой", villain: "злодей", king: "король",
  queen: "королева", prince: "принц", princess: "принцесса", captain: "капитан",
  doctor: "врач / доктор", detective: "детектив", police: "полиция", agent: "агент",
  people: "люди", person: "человек", team: "команда", crew: "экипаж",
  name: "имя", story: "история", movie: "фильм", film: "фильм", scene: "сцена",
  dream: "мечта / сон", reality: "реальность", truth: "правда", lie: "ложь",
  secret: "секрет", mystery: "тайна", clue: "улика", plan: "план", mission: "миссия",
  power: "сила / власть", magic: "магия", force: "сила", energy: "энергия",
  mind: "разум", brain: "мозг", heart: "сердце", soul: "душа", hand: "рука",
  eye: "глаз", eyes: "глаза", face: "лицо", voice: "голос", head: "голова",
  word: "слово", language: "язык", book: "книга", letter: "письмо", message: "сообщение",
  number: "число / номер", money: "деньги", price: "цена", job: "работа",
  game: "игра", rule: "правило", chance: "шанс", choice: "выбор", decision: "решение",
  problem: "проблема", question: "вопрос", reason: "причина", mistake: "ошибка",
  danger: "опасность", fear: "страх", peace: "мир / покой", war: "война",
  future: "будущее", past: "прошлое", memory: "память", moment: "момент",
  machine: "машина / механизм", system: "система", code: "код", network: "сеть",
  computer: "компьютер", signal: "сигнал", light: "свет", dark: "темнота / тёмный",
  shadow: "тень", music: "музыка", sound: "звук", picture: "картинка",
  box: "коробка", key: "ключ", map: "карта", island: "остров", forest: "лес",
  mountain: "гора", river: "река", animal: "животное", dog: "собака", cat: "кошка",
  bird: "птица", fish: "рыба", bear: "медведь", lion: "лев",

  // Прилагательные и наречия
  good: "хороший", better: "лучше", best: "лучший", bad: "плохой", worse: "хуже", worst: "худший",
  big: "большой", small: "маленький", little: "маленький", large: "крупный", huge: "огромный",
  long: "длинный", short: "короткий", high: "высокий", low: "низкий",
  old: "старый", young: "молодой", new: "новый", first: "первый", last: "последний",
  next: "следующий", right: "правый / правильный", wrong: "неправильный",
  true: "правдивый", false: "ложный", real: "настоящий", fake: "поддельный",
  easy: "лёгкий", hard: "трудный / твёрдый", simple: "простой", difficult: "сложный",
  fast: "быстрый", quick: "быстрый", slow: "медленный", early: "ранний", late: "поздний",
  strong: "сильный", weak: "слабый", brave: "смелый", afraid: "испуганный",
  happy: "счастливый", sad: "грустный", angry: "злой", tired: "уставший",
  funny: "смешной", serious: "серьёзный", strange: "странный", weird: "чудной",
  important: "важный", possible: "возможный", impossible: "невозможный",
  safe: "безопасный", dangerous: "опасный", ready: "готовый", sure: "уверенный",
  alone: "один", together: "вместе", special: "особенный", different: "разный",
  same: "такой же", whole: "целый", full: "полный", empty: "пустой",
  clean: "чистый", quiet: "тихий", loud: "громкий", bright: "яркий",
  deep: "глубокий", far: "далеко", close: "близко / закрыть",
  beautiful: "красивый", amazing: "удивительный", incredible: "невероятный",
  perfect: "идеальный", brilliant: "блестящий", crazy: "безумный",
  clever: "умный", smart: "умный", stupid: "глупый", kind: "добрый",
  rich: "богатый", poor: "бедный", free: "свободный / бесплатный",
  alive: "живой", dead: "мёртвый", human: "человеческий",
  everything: "всё", nothing: "ничто", something: "что-то", anything: "что угодно",
  everyone: "все", someone: "кто-то", anyone: "кто угодно", nobody: "никто"
};

Object.assign(LOCAL_DICT,{"do not":"не делай / не", "does not":"не делает", "did not":"не сделал",cannot:"не могу / нельзя","will not":"не будет","is not":"не является / не","are not":"не являются / не","was not":"не был","were not":"не были","i am":"я","you are":"ты / вы","we are":"мы","they are":"они","i have":"у меня есть","you have":"у тебя есть","it is":"это","that is":"это","let us":"давайте",gonna:"собираюсь",wanna:"хочу",gotta:"надо",yeah:"да",nope:"нет",okay:"хорошо",alright:"ладно",actually:"на самом деле",probably:"вероятно",maybe:"может быть",really:"действительно",already:"уже",still:"всё ещё",yet:"ещё",though:"хотя",enough:"достаточно",stuff:"вещи / дела",thing:"вещь",guess:"предполагать",suppose:"полагать",huh:"а?",hey:"эй"});
const apiCache = new Map(),pendingWords=new Map();
const validTranslation=(text,word)=>typeof text==='string'&&/[а-яё]/i.test(text)&&text.trim().toLowerCase()!==word.toLowerCase()&&!/MYMEMORY|QUOTA|LIMIT EXCEEDED/i.test(text);

/**
 * Генерирует варианты базовой формы слова, снимая стандартные английские окончания.
 */
function getWordCandidates(rawWord) {
  const clean = rawWord.toLowerCase().replace(/[’‘]/g,"'").replace(/^[^a-z']+|[^a-z']+$/g, "");
  if (!clean) return [];

  const contractions={"don't":"do not","doesn't":"does not","didn't":"did not","can't":"cannot","won't":"will not","isn't":"is not","aren't":"are not","wasn't":"was not","weren't":"were not","i'm":"i am","you're":"you are","we're":"we are","they're":"they are","i've":"i have","you've":"you have","it's":"it is","that's":"that is","let's":"let us"};
  const candidates = [clean, contractions[clean]].filter(Boolean);

  // Удаление притяжательной формы и сокращений ('s, n't, 're, 've, 'll, 'd, 'm)
  if (clean.endsWith("'s")) candidates.push(clean.slice(0, -2));

  for (const suffix of ["'re", "'ve", "'ll", "'d", "'m"]) {
    if (clean.endsWith(suffix)) candidates.push(clean.slice(0, -suffix.length));
  }

  // -ies -> -y (movies -> movie / stories -> story)
  if (clean.endsWith("ies") && clean.length > 4) {
    candidates.push(clean.slice(0, -3) + "y");
  }
  // -ied -> -y (tried -> try)
  if (clean.endsWith("ied") && clean.length > 4) {
    candidates.push(clean.slice(0, -3) + "y");
  }
  // -es -> "" или -e (watches -> watch, movies -> movie)
  if (clean.endsWith("es") && clean.length > 3) {
    candidates.push(clean.slice(0, -2));
    candidates.push(clean.slice(0, -1));
  }
  // -s -> "" (friends -> friend, runs -> run)
  if (clean.endsWith("s") && clean.length > 2) {
    candidates.push(clean.slice(0, -1));
  }
  // -ing -> "", -e, удвоенная согласная (running -> run, making -> make)
  if (clean.endsWith("ing") && clean.length > 4) {
    const stem = clean.slice(0, -3);
    candidates.push(stem);
    candidates.push(stem + "e");
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1));
    }
  }
  // -ed -> "", -e, удвоенная согласная (stopped -> stop, loved -> love)
  if (clean.endsWith("ed") && clean.length > 3) {
    const stem = clean.slice(0, -2);
    candidates.push(stem);
    candidates.push(stem + "e");
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      candidates.push(stem.slice(0, -1));
    }
  }
  // -ly -> "" (quickly -> quick)
  if (clean.endsWith("ly") && clean.length > 3) {
    candidates.push(clean.slice(0, -2));
  }

  return [...new Set(candidates)];
}

/**
 * Мгновенный поиск в локальном словаре (0 мс).
 */
// One tokenization rule for display, prefetch and contextual selection.
export const wordPattern = /[a-z]+(?:['’‘‐‑-][a-z]+)*/gi;
export const wordKey = word => word.toLowerCase().replace(/[’‘]/g,"'").replace(/[‐‑]/g,'-');

const ambiguous=new Set('bank light right left run set get take turn like fine watch play mean back fair kind stick can book work hard way look just still well matter'.split(' '));
export function lookupLocalWord(rawWord,{contextual=false}={}) {
  const candidates = getWordCandidates(rawWord);
  if(contextual&&candidates.some(c=>ambiguous.has(c)))return null;
  for (const candidate of candidates) {
    if (Object.hasOwn(LOCAL_DICT,candidate)) {
      return LOCAL_DICT[candidate];
    }
  }
  if(contextual)return null;
  const cached=apiCache.get(String(rawWord).toLowerCase())||readCache(`word:v3:${String(rawWord).toLowerCase()}`);return validTranslation(cached,String(rawWord))?cached:null;
}

/**
 * Переводит слово: сначала за 0 мс из локального словаря,
 * затем (если редкое слово отсутствует) через MyMemory API с кэшированием в памяти.
 */
const contextKey=(word,sentence)=>`word:context:v1:${word.toLowerCase()}:${sentence.trim()}`;
export function cachedWord(word,sentence=''){
 const key=contextKey(word,sentence),hit=apiCache.get(key)||readCache(key);
 if(validTranslation(hit,word)){apiCache.set(key,hit);return hit;}return null;
}
const wordQueue=[];let wordActive=0;
function drainWords(){
 while(wordActive<2&&wordQueue.length){const job=wordQueue.shift();
  if(job.controller.signal.aborted){job.resolve('');continue;}
  wordActive++;
  translateRemote(job.word,job.sentence,job.controller.signal).catch(()=>'').then(async ru=>{
    if(ru||job.background||job.controller.signal.aborted)return ru;
    const result=await serverTranslation(job.word,job.controller.signal);
    if(!validTranslation(result,job.word))return '';
    const key=contextKey(job.word,job.sentence);
    apiCache.set(key,result);writeCache(key,result,30*86400000);
    return result;
  }).then(job.resolve).finally(()=>{wordActive--;drainWords();});
 }
}
export function translateWord(rawWord,{sentence='',signal,background=false}={}){
 const word=wordKey(String(rawWord)).replace(/^[^a-z']+|[^a-z']+$/g,'');
 if(!word||signal?.aborted)return Promise.resolve('');
 const hit=cachedWord(word,sentence);if(hit)return Promise.resolve(hit);
 const local=lookupLocalWord(word,{contextual:Boolean(sentence)});
 if(local)return Promise.resolve(local);
 const key=contextKey(word,sentence);
 let job=pendingWords.get(key);
 if(!job||job.controller.signal.aborted){
  job={word,sentence,background,controller:new AbortController(),users:new Set()};
  job.promise=new Promise(resolve=>job.resolve=resolve).finally(()=>{if(pendingWords.get(key)===job)pendingWords.delete(key);});
  pendingWords.set(key,job);if(background)wordQueue.push(job);else wordQueue.unshift(job);
 }else if(!background){
  job.background=false;
  const i=wordQueue.indexOf(job);
  if(i>0){wordQueue.splice(i,1);wordQueue.unshift(job);}
 }
 return new Promise(resolve=>{
  const user={};job.users.add(user);let done=false;
  const finish=value=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);job.users.delete(user);if(!job.users.size)job.controller.abort();resolve(value);};
  const abort=()=>finish('');signal?.addEventListener('abort',abort,{once:true});
  job.promise.then(finish);drainWords();
 });
}
async function translateRemote(word,sentence,signal){
 const key=contextKey(word,sentence);
 if(sentence){
  // Mark the target inside the complete scene line; never treat a whole translated
  // sentence as a word translation when the provider removes the delimiters.
  const match=Array.from(sentence.matchAll(wordPattern)).find(m=>wordKey(m[0])===word);
  if(match)try{
   const at=match.index,target=match[0];
   const marked=sentence.slice(0,at)+'⟦'+target+'⟧'+sentence.slice(at+target.length);
   const r=await fetchTimed(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t&dt=bd&q=${encodeURIComponent(marked)}`,{signal},3000);
   const text=(JSON.parse(r.body)?.[0]||[]).map(x=>x?.[0]||'').join('');
   const translated=text.match(/⟦([^⟧]+)⟧/)?.[1]?.trim();
   if(validTranslation(translated,word)){apiCache.set(key,translated);writeCache(key,translated,30*86400000);return translated;}
  }catch{}
 }
 if(signal?.aborted)return '';
 const local=lookupLocalWord(word);if(local)return local;
 try{
  const r=await fetchTimed(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t&dt=bd&q=${encodeURIComponent(word)}`,{signal},2500);
  const data=JSON.parse(r.body),definitions=(data?.[1]||[]).flatMap(g=>g?.[1]||[]).filter(t=>validTranslation(t,word));
  const text=definitions.length?[...new Set(definitions)].slice(0,3).join(' / '):(data?.[0]||[]).map(p=>p?.[0]||'').join('').trim();
  if(validTranslation(text,word)){apiCache.set(key,text);writeCache(key,text,30*86400000);apiCache.set(word,text);writeCache(`word:v3:${word}`,text,30*86400000);return text;}
 }catch{}
 if(signal?.aborted)return '';
 try{
  const r=await fetchTimed(`${MYMEMORY_API_URL}?q=${encodeURIComponent(word)}&langpair=en|ru`,{signal},3500),data=JSON.parse(r.body),text=data?.responseData?.translatedText;
  if(validTranslation(text,word)){apiCache.set(key,text);writeCache(key,text,30*86400000);apiCache.set(word,text);writeCache(`word:v3:${word}`,text,30*86400000);return text;}
 }catch{}
 return '';
}
export function prefetchWords(cues,{signal}={}){
 for(const cue of cues){
  const words=[...new Set((cue.en.match(/[a-z]+(?:['’][a-z]+)?/gi)||[]).map(w=>w.toLowerCase()))]
   .filter(w=>w.length>3&&!/^(this|that|with|have|they|your|what|when|were|been|there|them|just)$/.test(w)).slice(0,4);
  for(const word of words)translateWord(word,{sentence:cue.en,signal,background:true});
 }
}
