import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DICTIONARY_CHANGES_PATH, readDictionaryChanges } from '../../src/data/content/dictionaryChanges.ts';
import { GRAMMAR_ENGLISH_PATH, readGrammarEnglishFile } from '../../src/data/content/grammarEnglishCatalog.ts';
import { fileEntry } from './manifest.ts';
import type { Manifest } from './schema.ts';

const [current, next, pathList, revision] = process.argv.slice(2);
if (!current || !next || !pathList || !revision) throw new Error('Expected live manifest, output manifest, upload list and revision');

const manifest = JSON.parse(readFileSync(current, 'utf8')) as Manifest;
if (manifest.schema !== 1 || !manifest.files || !Object.keys(manifest.files).length || Array.isArray(manifest.files)) {
  throw new Error('Invalid live manifest');
}
const texts = new Map([DICTIONARY_CHANGES_PATH, GRAMMAR_ENGLISH_PATH].map(path =>
  [path, readFileSync(join('content', path), 'utf8')]));
const changes = readDictionaryChanges(JSON.parse(texts.get(DICTIONARY_CHANGES_PATH)!));
const grammar = readGrammarEnglishFile(JSON.parse(texts.get(GRAMMAR_ENGLISH_PATH)!));
const counts = {
  [DICTIONARY_CHANGES_PATH]: changes.additions.reduce((count, level) => count + level.vocab.length + level.kanji.length + level.grammar.length,
    changes.hiddenIds.size + changes.grammarExamples.size),
  [GRAMMAR_ENGLISH_PATH]: Object.keys(grammar.items).length,
};
for (const path of [DICTIONARY_CHANGES_PATH, GRAMMAR_ENGLISH_PATH]) {
  manifest.files[path] = fileEntry(texts.get(path)!, counts[path]);
}
manifest.contentVersion = revision;
writeFileSync(next, JSON.stringify(manifest), 'utf8');
writeFileSync(pathList, `${[...texts.keys()].join('\n')}\n`, 'utf8');
