'use strict';
const radicalLevels = ['N5', 'N4', 'N3', 'N2', 'N1'];

function radicalFamily(title) {
  const label = title.split('＝')[0];
  return label === '忄' ? '心' : label;
}

function uniqueBy(items, keyOf) {
  const seen = new Set();
  return items.filter(item => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function cumulativeLessons(source, additions) {
  const familyHistory = new Map();
  const result = [];
  const wordKey = ([word, reading]) => JSON.stringify([word, reading]);
  for (const level of radicalLevels) {
    const native = new Map();
    for (const lesson of source.filter(item => item.level === level)) {
      const family = radicalFamily(lesson.title);
      const previous = native.get(family);
      native.set(family, previous ? { ...lesson, cards: [...lesson.cards, ...previous.cards], words: [...lesson.words, ...previous.words] } : lesson);
    }
    for (const family of new Set([...familyHistory.keys(), ...native.keys()])) {
      const older = familyHistory.get(family);
      const own = native.get(family);
      const base = own ?? older;
      const addedCards = (additions[level]?.[family] ?? []).map(([char, reading, word, kana, ja, en]) => ({
        char, reading, parts: [], meaning: { ja, en }, kind: 'word', word: [word, kana, en],
      }));
      const priorChars = new Set(older?.cards.map(card => card.char));
      const newChars = new Set([...addedCards, ...(own?.cards ?? [])].map(card => card.char).filter(char => !priorChars.has(char)));
      const cards = uniqueBy([...(own?.cards ?? []), ...addedCards, ...(older?.cards ?? [])], card => card.char)
        .sort((a, b) => Number(newChars.has(b.char)) - Number(newChars.has(a.char)));
      const words = uniqueBy([...(own?.words ?? []), ...addedCards.map(card => card.word), ...(older?.words ?? [])], wordKey);
      const familyStartId = older?.familyStartId ?? base.id;
      const lesson = {
        ...base, id: own?.id ?? `${level.toLowerCase()}-review-${familyStartId}`,
        level, family, familyStartId, newChars, cards, words,
        title: family === '心' ? '心・忄＝こころ・気持ち' : base.title,
        name: family === '心' ? 'こころ・りっしんべん' : base.name,
      };
      familyHistory.set(family, lesson);
      result.push(lesson);
    }
  }
  return result;
}

const lessons = cumulativeLessons(RADICAL_LESSONS, typeof RADICAL_ADDITIONS === 'undefined' ? {} : RADICAL_ADDITIONS);
const appLesson = window.APP_RADICAL_CONFIG || {};
const sendNative = (type, values = {}) => window.ReactNativeWebView?.postMessage(JSON.stringify({type, ...values}));
const imageURL = name => window.RADICAL_ART?.[name] || 'assets/' + name;
const el = id => document.getElementById(id);
const escapeHTML = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// SVG paths keep rare components visible even when the device has no matching font.
function glyphMarkup(text) {
  return Array.from(String(text), character => {
    const glyph = RADICAL_GLYPHS[character];
    return glyph ? `<svg class="rare-glyph" viewBox="${glyph.viewBox}" role="img" aria-label="${escapeHTML(character)}"><path fill="currentColor" transform="${glyph.transform}" d="${glyph.path}"/></svg>` : escapeHTML(character);
  }).join('');
}
const locales = typeof RADICAL_LOCALES === 'undefined' ? {} : RADICAL_LOCALES;
const requestedLanguage = appLesson.language || new URLSearchParams(location.search).get('lang') || 'ja';
const language = requestedLanguage === 'ja' || requestedLanguage === 'en' || Object.hasOwn(locales, requestedLanguage) ? requestedLanguage : 'en';
const langTag = lang => ({zh:'zh-Hans',zh2:'zh-Hant'})[lang] || lang;
const localText = (en, lang = language) => {
  const translated = locales[lang]?.[en];
  if (typeof translated !== 'string') return en;
  // Status labels precede a Japanese word. Preserve the source's separator.
  return translated + (en.endsWith(' ') ? ' ' : '');
};
const textFor = (ja, en) => language === 'ja' ? ja : localText(en);
let current = null;
const fixedLevel = appLesson.level || new URLSearchParams(location.search).get('level');
const availableLevels = new Set(lessons.map(lesson => lesson.level));
let currentLevel = availableLevels.has(fixedLevel) ? fixedLevel : 'N5';
let completed = appLesson.completed || {};
if (!window.ReactNativeWebView) try { completed = JSON.parse(localStorage.getItem('radicals-reading-v2') || '{}') || {}; } catch {}
const L = (ja, en) => escapeHTML(textFor(ja, en));
function bilingual(value, cls = '') {
  const first = textFor(value.ja, value.en), second = language === 'ja' ? localText(value.en, 'en') : value.ja;
  const secondLang = language === 'ja' ? 'en' : 'ja';
  return `<div class="bilingual ${cls}"><p lang="${langTag(language)}">${glyphMarkup(first)}</p><p class="translation" lang="${secondLang}">${glyphMarkup(second)}</p></div>`;
}
function wordButton([word, reading, meaning]) {
  return `<button class="word" data-word="${escapeHTML(word)}" data-reading="${escapeHTML(reading)}" aria-label="${escapeHTML(word)}（${escapeHTML(reading)}） ${L('音声を聞く','Listen')}"><span class="word-copy"><ruby lang="ja">${escapeHTML(word)}<rt>${escapeHTML(reading)}</rt></ruby><span lang="${language === 'ja' ? 'en' : langTag(language)}" class="word-meaning">${escapeHTML(localText(meaning, language === 'ja' ? 'en' : language))}</span></span><span class="play" aria-hidden="true">▶</span></button>`;
}
function flow(lesson) {
  return `<div class="learning-flow" aria-label="${L('部首から漢字、単語へ','Radical to kanji to word')}"><div><span>01 ${L('部首','RADICAL')}</span><strong class="flow-radical">${lesson.title.split('＝')[0]}</strong></div><b aria-hidden="true">→</b><div><span>02 ${L('漢字','KANJI')}</span><strong>${lesson.cards[0].char}</strong></div><b aria-hidden="true">→</b><div><span>03 ${L('単語','WORD')}</span><strong class="flow-word">${(lesson.id==='n4-water'?lesson.words[2]:lesson.words.find(w=>w[0].includes(lesson.cards[0].char))||lesson.words[0])[0]}</strong></div></div>`;
}
function cardMarkup(card) {
  const tags = {origin:L('成り立ち','ORIGIN'),structure:L('意味と音','MEANING + SOUND'),memory:L('覚えるためのお話','MEMORY STORY'),word:L('例語','WORD')};
  const partLabels = {meaning:L('意味の手がかり','MEANING'),sound:L('音の手がかり','SOUND'),both:L('意味と音','MEANING + SOUND'),shape:L('形のまとまり','SHAPE')};
  const pieces = card.parts.map(part=>`<div class="part ${part[3]} ${Array.from(part[0]).length>2?'wide-glyph':''}"><span class="part-role">${partLabels[part[3]]}</span><strong lang="ja">${glyphMarkup(part[0])}</strong><span lang="ja">${glyphMarkup(part[1])}</span><small lang="${language === 'ja' ? 'en' : langTag(language)}">${glyphMarkup(localText(part[2], language === 'ja' ? 'en' : language))}</small></div>`).join('<span class="operator" aria-hidden="true">＋</span>');
  return `<article class="kanji-card" id="kanji-${card.char}"><header><span class="tag ${card.kind}">${tags[card.kind]}</span><span class="card-reading" lang="ja">${card.reading}</span></header><div class="decomposition">${pieces}${pieces?'<span class="operator" aria-hidden="true">＝</span>':''}<div class="part result"><strong lang="ja">${card.char}</strong><span lang="ja">${glyphMarkup(card.meaning.ja)}</span><small lang="${language === 'ja' ? 'en' : langTag(language)}">${glyphMarkup(localText(card.meaning.en, language === 'ja' ? 'en' : language))}</small></div></div>${card.story ? bilingual(card.story) : ''}${card.word?`<div class="card-example">${wordButton(card.word)}</div>`:''}${card.source?`<a class="source-inline" href="${card.source}" target="_blank" rel="noopener noreferrer">${L('成り立ちの出典','Origin reference')} ↗</a>`:''}</article>`;
}
function kanjiGroups(lesson) {
  if (lesson.newChars.size === lesson.cards.length) return lesson.cards.map(cardMarkup).join('');
  const current = lesson.cards.filter(card => lesson.newChars.has(card.char));
  const review = lesson.cards.filter(card => !lesson.newChars.has(card.char));
  const newSection = current.length ? `<h3>${L('この級で追加','New at this level')}</h3>${current.map(cardMarkup).join('')}` : '';
  return `${newSection}<h3>${L('下の級の復習','Review from earlier levels')}</h3>${review.map(cardMarkup).join('')}`;
}
function kanjiPreview(lesson) {
  const shown = lesson.cards.slice(0, 6).map(card => card.char).join(' · ');
  const more = lesson.cards.length - 6;
  return more > 0 ? `${shown} +${more}` : shown;
}
function renderMenu() {
  current = null;
  el('app').innerHTML = `<section class="welcome"><p class="eyebrow">${L('桜の漢字ノート','SAKURA’S KANJI NOTEBOOK')}</p><h1>${L('部首 → 漢字 → 単語','Radicals → Kanji → Words')}</h1>${bilingual({ja:'知っている部品が、新しい漢字を覚える手がかりに。',en:'Known parts make new kanji easier to remember.'})}${flow(lessons.find(l=>l.level===currentLevel))}</section><section class="lesson-grid">${lessons.filter(l=>l.level===currentLevel).map(l=>`<a class="lesson-card" href="#${l.id}"><img src="${imageURL(l.image)}" alt="${l.title} / ${escapeHTML(localText(l.english, language === 'ja' ? 'en' : language))}" width="1536" height="1024" loading="lazy"><div class="card-copy"><span class="eyebrow">${escapeHTML(localText(l.english, language === 'ja' ? 'en' : language))}</span><h2 lang="ja">${l.title}</h2><p class="card-family">${kanjiPreview(l)}</p><span class="open">${completed[l.id]?L('読了 ✓','Read ✓'):L('読んで学ぶ →','Read the lesson →')}</span></div></a>`).join('')}</section><p class="menu-note">${L('部品の意味や音から、ことばへつなげて覚えます。','Connect meaningful parts and sound clues to useful words.')}</p>`;
}
function sectionTitle(number, ja, en) {
  return `<div class="section-title"><span>${number}</span><h2>${L(ja,en)}<small lang="${language === 'ja' ? 'en' : 'ja'}">${escapeHTML(language === 'ja' ? localText(en, 'en') : ja)}</small></h2></div>`;
}
function renderLesson() {
  const l=current;
  const sources=[...new Set([l.radicalSource,...l.cards.map(c=>c.source)].filter(Boolean))];
  el('app').innerHTML=`<article class="reading-lesson"><a class="back-menu" href="#${l.level}">← ${L('レッスン一覧','All lessons')}</a><header class="lesson-hero"><div><p class="eyebrow">${l.level} · ${escapeHTML(localText(l.english, language === 'ja' ? 'en' : language))}</p><h1 lang="ja">${l.title}</h1><p class="radical-name" lang="ja">${l.name}</p>${bilingual(l.insight,'hero-insight')}</div><img class="hero-art" src="${imageURL(l.image)}" alt="${l.title} / ${escapeHTML(localText(l.english, language === 'ja' ? 'en' : language))}" width="1536" height="1024"></header>${flow(l)}<nav class="reading-nav" aria-label="${L('レッスン内の移動','Lesson sections')}"><button data-jump="radical">01 ${L('部首','Radical')}</button><button data-jump="kanji">02 ${L('漢字','Kanji')}</button><button data-jump="words">03 ${L('単語','Words')}</button><button data-jump="clue">04 ${L('応用','Apply')}</button></nav><section id="radical" class="reading-section">${sectionTitle('01','部首から意味をつかむ','Start with a meaning family')}<div class="radical-explanation"><strong class="radical-large" lang="ja">${l.title.split('＝')[0]}</strong>${bilingual(l.radical)}</div>${l.radicalSource?`<a class="source-inline radical-source" href="${escapeHTML(l.radicalSource)}" target="_blank" rel="noopener noreferrer">${L('部首の成り立ちの出典','Radical origin reference')} ↗</a>`:''}</section><section id="kanji" class="reading-section">${sectionTitle('02','組み合わせから漢字を覚える','Build a memorable kanji')}<div class="legend"><span class="meaning">● ${L('意味','Meaning')}</span><span class="sound">● ${L('音','Sound')}</span><span class="shape">● ${L('形・お話','Shape / story')}</span></div><nav class="kanji-index" aria-label="${L('漢字の解説へ移動','Jump to a kanji explanation')}">${l.cards.map(c=>`<button data-jump="kanji-${c.char}" lang="ja">${c.char}</button>`).join('')}</nav>${kanjiGroups(l)}</section><section id="words" class="reading-section">${sectionTitle('03','単語の意味と読みを覚える','Learn the word and its sound')}${bilingual({ja:'単語を押して聞く → 声に出す → 漢字と意味を結びつける。',en:'Tap a word to listen → say it aloud → connect its kanji and meaning.'})}<div class="words">${l.words.map(wordButton).join('')}</div><p class="audio-status" id="audio-status" role="status" aria-live="polite"></p><p class="audio-note">${L('辞書と同じ単語音声を使用。音源がない場合は、辞書と同じく端末の日本語読み上げを使用します。','Uses the dictionary’s word recordings. If a recording is unavailable, it uses your device’s Japanese speech, as the dictionary does.')}</p></section><section id="clue" class="reading-section"><div class="application">${sectionTitle('04','知らない漢字にも手がかりを','Use clues in unfamiliar kanji')}${bilingual(l.transfer)}<div class="rule">${bilingual({ja:'部首・意符で「意味の仲間」を考える。音符で「音読みの候補」を考える。最後に単語で意味と読みを確かめる。',en:'Use a radical or meaning part to guess the meaning family. Use a sound part to suggest an on-reading. Confirm the meaning and pronunciation in a real word.'})}</div></div></section><footer class="lesson-footer"><button id="mark-read" class="primary">${completed[l.id]?L('読了 ✓','Read ✓'):L('読んだことを記録する','Mark as read')}</button><a href="#${l.level}">${L('レッスン一覧へ','Back to lessons')} →</a><details class="references"><summary>${L('成り立ち・覚え方について','About origins and memory stories')}</summary>${bilingual({ja:'「覚えるためのお話」は、記憶を助ける創作です。歴史的な字源とは区別しています。部品だけで、すべての意味や読みが決まるわけではありません。',en:'A “memory story” is an invented learning aid, not a historical origin. Components offer clues; they do not determine every meaning or reading.'})}${sources.map(url=>`<a href="${url}" target="_blank" rel="noopener noreferrer">${url.includes('kanjipedia')?L('漢字ペディア','Kanjipedia'):L('漢字のなりたち教材','Kanji learning reference')} ↗</a>`).join('')}</details></footer></article>`;
  el('app').querySelectorAll('[data-word]').forEach(button=>button.onclick=()=>playWord(button));
  el('app').querySelectorAll('[data-jump]').forEach(button=>button.onclick=()=>el(button.dataset.jump).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'}));
  el('mark-read').onclick=()=>{completed[l.id]=true;sendNative('complete',{id:l.id});try{localStorage.setItem('radicals-reading-v2',JSON.stringify(completed))}catch{}el('mark-read').textContent=textFor('読了 ✓','Read ✓');};
}
let activeAudio=null, audioToken=0, audioTimer=null;
function stopAudio() {
  sendNative('stop-audio');
  audioToken++; clearTimeout(audioTimer); audioTimer=null;
  if(activeAudio){activeAudio.pause();activeAudio.removeAttribute('src');activeAudio.load();activeAudio=null;}
  if('speechSynthesis' in window)speechSynthesis.cancel();
  document.querySelectorAll('.word.playing').forEach(b=>{b.classList.remove('playing');b.removeAttribute('aria-pressed');});
}
function audioStatus(text){if(el('audio-status'))el('audio-status').textContent=text;}
async function playWord(button) {
  stopAudio();const token=audioToken;const word=button.dataset.word,reading=button.dataset.reading;
  button.classList.add('playing');button.setAttribute('aria-pressed','true');
  const done=()=>{if(token!==audioToken)return;clearTimeout(audioTimer);button.classList.remove('playing');button.removeAttribute('aria-pressed');};
  if(window.ReactNativeWebView){
    window.onNativeAudioStatus = (requestId, status) => {
      if(requestId!==audioToken)return;
      done();
      audioStatus((status==='recording'?textFor('辞書の音声：','Dictionary audio: '):status==='speech'?textFor('端末の日本語読み上げ：','Device Japanese voice: '):textFor('音声を再生できません：','Audio unavailable: '))+word);
    };
    audioStatus(textFor('音声を読み込み中：','Loading audio: ')+word);
    sendNative('speak',{word,reading,requestId:token});return;
  }
  let fellBack=false;
  const fallback=()=>{
    if(token!==audioToken||fellBack)return;fellBack=true;clearTimeout(audioTimer);
    if(activeAudio){activeAudio.pause();activeAudio.removeAttribute('src');activeAudio.load();activeAudio=null;}
    if(!('speechSynthesis'in window)){done();audioStatus(textFor('音声を再生できません。もう一度お試しください。','Audio is unavailable. Please try again.'));return;}
    const utterance=new SpeechSynthesisUtterance(reading);utterance.lang='ja-JP';
    utterance.onend=done;utterance.onerror=()=>{if(token!==audioToken)return;done();audioStatus(textFor('日本語の音声を再生できませんでした。','The Japanese voice could not be played.'));};
    audioStatus(textFor('端末の日本語読み上げ：','Device Japanese voice: ')+word);speechSynthesis.speak(utterance);
  };
  const id=RADICAL_AUDIO_IDS[word+'|'+reading];
  if(!id){fallback();return;}
  audioStatus(textFor('辞書の音声を読み込み中：','Loading dictionary audio: ')+word);
  const audio=new Audio(RADICAL_AUDIO_BASE+encodeURIComponent(id)+'.mp3');activeAudio=audio;
  audio.onended=done;audio.onerror=fallback;
  audio.onplaying=()=>{if(token!==audioToken||fellBack){audio.pause();return;}clearTimeout(audioTimer);audioStatus(textFor('辞書の音声：','Dictionary audio: ')+word);};
  audioTimer=setTimeout(fallback,8000);
  try{await audio.play()}catch{fallback()}
}
function route(){stopAudio();const id=location.hash.slice(1);const lesson=lessons.find(l=>l.id===id&&(!fixedLevel||l.level===fixedLevel));if(lesson){current=lesson;currentLevel=lesson.level;renderLesson();sendNative('view',{id:lesson.id,level:lesson.level});}else{if(!fixedLevel&&availableLevels.has(id))currentLevel=id;renderMenu();sendNative('menu',{level:currentLevel});}window.scrollTo(0,0);}
document.documentElement.lang=langTag(language);
window.addEventListener('hashchange',route);window.addEventListener('pagehide',stopAudio);route();
