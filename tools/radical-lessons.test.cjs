const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { launch } = require('puppeteer-core');
function lessonHtml(level = 'N4', language = 'en') {
 return fs.readFileSync(path.join(__dirname,'../assets/radical-lessons/course.html'),'utf8')
  .replace('/*APP_LESSON_CONFIG*/ {}',JSON.stringify({language,level,completed:{}}))
  .replace('<head>','<head><script>window.sent=[];window.ReactNativeWebView={postMessage:s=>sent.push(JSON.parse(s))};</script>');
}

test('each higher level retains every earlier family, kanji and example word', () => {
 const vm = require('node:vm');
 const preview = path.join(__dirname, '../docs/previews');
 const input = ['radicals-lessons.js', 'radicals-additions.js'].map(name => fs.readFileSync(path.join(preview, name), 'utf8'));
 const renderer = fs.readFileSync(path.join(preview, 'radicals-n5.js'), 'utf8');
 const lessons = vm.runInNewContext([...input, renderer.slice(0, renderer.indexOf('const appLesson')), 'lessons'].join('\n'));
 const audioSource = fs.readFileSync(path.join(preview, 'radicals-audio.js'), 'utf8');
 const audio = vm.runInNewContext(audioSource + ';RADICAL_AUDIO_IDS');
 const audioDirectory = path.join(__dirname, '../assets/audio/vocab');
 for (const lesson of lessons) {
  const examples = [...lesson.words, ...lesson.cards.flatMap(card => card.word ? [card.word] : [])];
  for (const [word, reading] of examples) {
   const id = audio[`${word}|${reading}`];
   assert.ok(id && fs.existsSync(path.join(audioDirectory, `${id}.mp3`)), `${lesson.id}: ${word}（${reading}）`);
  }
 }
 assert.equal(new Set(lessons.map(lesson => lesson.id)).size, lessons.length);
 let prior = new Map();
 for (const level of ['N5', 'N4', 'N3', 'N2', 'N1']) {
  const byFamily = new Map(lessons.filter(lesson => lesson.level === level).map(lesson => [lesson.family, lesson]));
  for (const [family, before] of prior) {
   const current = byFamily.get(family);
   assert.ok(current, `${level}: ${family}`);
   const currentChars = new Set(current.cards.map(card => card.char));
   const currentWords = new Set(current.words.map(word => word.slice(0, 2).join('|')));
   assert.equal(currentChars.size, current.cards.length, current.id);
   for (const card of before.cards) {
    assert.ok(currentChars.has(card.char), `${current.id}: ${card.char}`);
    assert.ok(!current.newChars.has(card.char), `${current.id}: ${card.char} is review`);
   }
   for (const word of before.words) assert.ok(currentWords.has(word.slice(0, 2).join('|')), `${current.id}: ${word[0]}`);
  }
  if (level === 'N4') {
   assert.equal(byFamily.get('雨').newChars.size, 0);
   assert.ok(!byFamily.has('目'));
  }
  if (level === 'N3') {
   const eye = byFamily.get('目');
   assert.equal(eye.id, 'n3-eye');
   assert.deepEqual([...eye.newChars], ['目', '眠']);
   assert.ok(eye.cards.find(card => card.char === '眠').parts.some(([glyph,,,role]) => glyph === '民' && role === 'sound'));
   assert.ok(eye.words.some(([word, reading]) => word === '安眠' && reading === 'あんみん'));
  }
  if (level === 'N2') {
   assert.ok(byFamily.get('田').newChars.has('畳'));
   const eye = byFamily.get('目');
   assert.equal(eye.id, 'n2-eye');
   assert.deepEqual([...eye.newChars], ['省']);
   assert.equal(eye.cards.find(card => card.char === '省').parts.find(([glyph]) => glyph === '少')[3], 'shape');
  }
  if (level === 'N1') {
   assert.ok(byFamily.get('口').newChars.has('嘆'));
   assert.ok(byFamily.get('雨').newChars.has('霧'));
   assert.ok(byFamily.get('心').newChars.has('慎'));
   assert.ok(byFamily.get('心').cards.some(card => card.char === '悩'));
  }
  prior = byFamily;
 }
});

test('expanded offline course renders every lesson with native dictionary-audio/progress events', async()=>{
 const browser=await launch({executablePath:process.env.JLPT_TEST_CHROME,headless:true});
 try{const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.setViewport({width:320,height:740});await page.setRequestInterception(true);
 page.on('request',r=>r.url().startsWith('data:')?r.continue():r.abort());
 await page.goto('about:blank');await page.setContent(lessonHtml(),{waitUntil:'load'});
 assert.equal(await page.evaluate(()=>currentLevel),'N4');
 for(const level of ['N5','N4','N3','N2','N1']) {
 await page.goto('about:blank');await page.setContent(lessonHtml(level),{waitUntil:'load'});
 assert.equal((await page.$$('.level-tab')).length,0);
 assert.equal(await page.$('.level-tabs'),null);
 const ids=await page.evaluate(level=>lessons.filter(l=>l.level===level).map(l=>l.id),level);
 assert.equal((await page.$$('.lesson-card')).length,ids.length);
 const titles=await page.$$eval('.lesson-card h2',els=>els.map(e=>e.textContent));
 for(const title of titles) assert.match(title,/^[^＋→＝]+＝[^＝]+$/);
 if(level==='N3'){assert(titles.includes('氵＝水'));assert(titles.includes('亻＝人'));}
 for(const id of ids){
  await page.evaluate(id=>location.hash=id,id);await page.waitForFunction(id=>current?.id===id,{},id);
  assert.equal((await page.$$('.reading-section')).length,4);
  const count=await page.evaluate(()=>current.cards.length);
  assert.equal((await page.$$('.kanji-card')).length,count);
  assert.equal((await page.$$('.kanji-index button')).length,count);
  assert.equal((await page.$$('.card-example [data-word]')).length,count);
  const rareCount=await page.evaluate(()=>current.cards.flatMap(c=>c.parts).reduce((n,p)=>n+Array.from(p[0]).filter(c=>c.codePointAt(0)>0xffff).length,0));
  assert.equal((await page.$$('.decomposition .rare-glyph path')).length,rareCount,id+' has portable component outlines');
  const source=await page.evaluate(()=>current.radicalSource);
  if(source) assert.equal(await page.$eval('.radical-source',e=>e.href),source);
  await page.waitForFunction(()=>document.querySelector('.hero-art').naturalWidth>0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),id+' fits 320px');
 }
 // Native header/system back injects the current level hash, one step to the list.
 await page.evaluate(level=>location.hash=level,level);
 await page.waitForSelector('.lesson-grid');
 assert.equal(await page.evaluate(()=>current),null);
 assert.equal(await page.evaluate(()=>sent.findLast(e=>e.type==='menu')?.level),level);
 assert.equal((await page.$$('.lesson-card')).length,ids.length);
 await page.evaluate(level=>location.hash=level==='N5'?'n3-feelings':'human',level);
 await page.waitForSelector('.lesson-grid');assert.equal(await page.$('.reading-lesson'),null);
 }
 await page.goto('about:blank');await page.setContent(lessonHtml('N4'),{waitUntil:'load'});
 await page.evaluate(()=>location.hash='n4-water');await page.waitForSelector('[data-word="池"]');await page.click('[data-word="池"]');
 const request=await page.evaluate(()=>sent.findLast(e=>e.type==='speak'));
 assert.equal(request.word,'池');assert.equal(request.reading,'いけ');assert.equal(typeof request.requestId,'number');
 await page.click('[data-jump="kanji-漢"]');
 assert.equal(await page.$eval('#kanji-漢 .card-example [data-word]',e=>e.dataset.word),'漢字');
 await page.evaluate(id=>window.onNativeAudioStatus(id,'recording'),request.requestId);assert.match(await page.$eval('#audio-status',e=>e.textContent),/Dictionary audio/);
 await page.click('#mark-read');assert(await page.evaluate(()=>sent.some(e=>e.type==='complete'&&e.id==='n4-water')));
 await page.evaluate(()=>location.hash='human');await page.waitForSelector('.lesson-grid');assert.equal(await page.evaluate(()=>sent.some(e=>e.type==='view'&&e.level==='N5')),false);
 assert(await page.evaluate(()=>sent.some(e=>e.type==='stop-audio')));assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('all 12 locales show the expected lesson and language without a language switch', async () => {
 const browser = await launch({executablePath:process.env.JLPT_TEST_CHROME,headless:true});
 try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.setViewport({width:320,height:700});
  const locales = ['ja','en','ne','id','vi','my','ko','zh','zh2','bn','th','hi'];
  const byLevel = [
   ['N5', ['human']], ['N4', ['n4-water']], ['N3', ['n3-feelings', 'n3-eye']],
   ['N2', ['n2-language', 'n2-water', 'n2-hand', 'n2-thread', 'n2-review-mouth', 'n2-eye']],
   ['N1', ['n1-metalwork', 'n1-eye', 'n1-shell', 'n1-road', 'n1-review-field', 'n1-review-n4-heart']],
  ];
  for (const [level, ids] of byLevel) {
   for (const lang of locales) {
    await page.goto('about:blank');
    await page.setContent(lessonHtml(level, lang),{waitUntil:'load'});
    const langAttr = {zh:'zh-Hans',zh2:'zh-Hant'}[lang] || lang;
    assert.equal(await page.$eval('html', node => node.lang), langAttr);
    assert.equal(await page.$('#language'), null);
    for (const id of ids) {
     await page.evaluate(id => location.hash = id, id);
     await page.waitForFunction(id => current?.id === id, {}, id);
     const result = await page.evaluate(() => ({
      expected: language === 'ja' ? current.insight.ja : (RADICAL_LOCALES[language]?.[current.insight.en] ?? current.insight.en),
      original: current.insight.en,
      language: document.querySelector('.hero-insight p').lang,
      actual: document.querySelector('.hero-insight p').textContent,
      wordGloss: document.querySelector('.card-example .word-meaning').textContent,
      expectedGloss: RADICAL_LOCALES[language]?.[current.cards[0].word[2]] ?? current.cards[0].word[2],
      groups: [...document.querySelectorAll('#kanji h3')].map(node => node.textContent),
      fits: document.documentElement.scrollWidth <= innerWidth,
     }));
     const label = lang + '/' + id;
     assert.equal(result.actual, result.expected, label);
     assert.equal(result.wordGloss, result.expectedGloss, label);
     assert.equal(result.language, langAttr);
     if (id.includes('-review-')) assert.equal(result.groups.length, 2, label);
     if (lang !== 'ja' && lang !== 'en') assert.notEqual(result.actual, result.original, label);
     assert(result.fits, label + ' fits 320 px');
    }
   }
  }
  assert.deepEqual(errors,[]);
 } finally {
  await browser.close();
 }
});

test('every rare course character has an offline SVG outline rather than a device-font dependency',()=>{
 const vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../docs/previews/radicals-lessons.js'),'utf8');
 const glyphs=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../docs/previews/radicals-glyphs.js'),'utf8')+';RADICAL_GLYPHS');
 const chars=new Set(Array.from(source).filter(c=>c.codePointAt(0)>=0x20000&&c.codePointAt(0)<=0x323af));
 assert(chars.has('𠮠'),'the reported missing component is covered');
 for(const c of chars){assert.match(glyphs[c]?.path??'',/^M/,'outline for '+c);assert.match(glyphs[c].viewBox,/^0 0 \d+ \d+$/);}
 const renderSource=fs.readFileSync(path.join(__dirname,'../docs/previews/radicals-n5.js'),'utf8');
 const context=vm.createContext({RADICAL_LESSONS:[],RADICAL_GLYPHS:glyphs,window:{},document:{getElementById:()=>null},URLSearchParams,location:{search:''},localStorage:{getItem:()=>null}});
 // Exercise the real renderer helpers without registering the page's navigation handlers.
 vm.runInContext(renderSource.slice(0,renderSource.indexOf('function renderMenu()')),context);
 const markup=vm.runInContext('glyphMarkup("𠮠＋刂 <script>")',context);
 assert.match(markup,/<svg[^>]+aria-label="𠮠"/);assert.match(markup,/<path /);assert.match(markup,/&lt;script&gt;/);assert(!markup.includes('<script>'));
});

test('expanded family data has sourced examples and the same exact audio mapping as the dictionary',()=>{
 const vm=require('node:vm');
 const lessons=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../docs/previews/radicals-lessons.js'),'utf8')+';RADICAL_LESSONS');
 assert(lessons.length>=42);assert(new Set(lessons.flatMap(l=>l.cards.map(c=>c.char))).size>=200);
 assert.equal(new Set(lessons.map(l=>l.id)).size,lessons.length);
 const audio=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../docs/previews/radicals-audio.js'),'utf8')+';RADICAL_AUDIO_IDS');
 const dictionary=new Map();
 for(const entry of [...require('../src/data/shared/vocab.json'),...require('../src/data/dict/kanjiExampleAudio.json')]){
  const key=entry.word+'|'+entry.reading;if(!dictionary.has(key))dictionary.set(key,entry.id);
 }
 if(dictionary.has('終る|おわる')&&!dictionary.has('終わる|おわる'))dictionary.set('終わる|おわる',dictionary.get('終る|おわる'));
 for (const entry of require('../src/data/dict/upperDictionary.json').vocab) {
  const key = entry.word + '|' + entry.reading;
  if (!dictionary.has(key)) dictionary.set(key, entry.id);
 }
 for(const l of lessons){
  assert.equal(new Set(l.cards.map(c=>c.char)).size,l.cards.length,l.id);
  assert(fs.existsSync(path.join(__dirname,'../docs/previews/assets',l.image)),l.image);
  for(const c of l.cards){
   assert(c.word?.[0].includes(c.char),l.id+' '+c.char+' has an example');
   assert(l.words.some(w=>JSON.stringify(w)===JSON.stringify(c.word)),l.id+' '+c.char+' word is validated');
   if(c.kind!=='memory')assert.match(c.source,/^https:\/\/(www\.kanjipedia\.jp|www\.mext\.go\.jp)\//);
  }
  for(const w of l.words)assert.equal(audio[w[0]+'|'+w[1]],dictionary.get(w[0]+'|'+w[1]));
 }
});

test('targets and example words stay within the app kanji level', () => {
 const vm = require('node:vm');
 const lessons = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../docs/previews/radicals-lessons.js'), 'utf8') + ';RADICAL_LESSONS');
 const legacy = require('../src/data/dict/kanjiJlptLevel.json').items;
 const upper = require('../src/data/dict/upperDictionary.json');
 const withUpper = { ...legacy, ...Object.fromEntries([...upper.kanji, ...upper.supplemental.kanji].map(row => [row.char, row.level])) };
 for (const level of ['N1', 'N2']) assert(lessons.some(lesson => lesson.level === level));
 for (const lesson of lessons) {
  const levels = ['N1', 'N2'].includes(lesson.level) ? withUpper : legacy;
  for (const text of [...lesson.cards.map(card => card.char), ...lesson.words.map(word => word[0])]) {
   for (const char of text.match(/\p{Script=Han}/gu) || []) {
    assert(levels[char] && Number(levels[char].slice(1)) >= Number(lesson.level.slice(1)), lesson.id + ' ' + char);
   }
  }
 }
});
