import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import reservations from '../../../tools/content/upperMockReservations.json';
import currentCatalog from '../../../content/upper/mock-v1.json';
import { CHOUKAI_BLUEPRINT, JLPT_BLUEPRINT } from '../examBlueprint';
import { buildUpperMockExam, mockAvailableFor } from '../../mock/buildExam';
import { rehydrateBanks } from './rehydrate';
import { readUpperMockForms, validateUpperMockForm, type UpperMockBank, type UpperMockForm } from './upperMockCatalog';

const banks = new Map<string, UpperMockBank>();
for (const category of ['moji_goi', 'bunpou', 'dokkai', 'choukai']) {
  const dir = join('content', 'problems', category);
  for (const name of readdirSync(dir).filter((name) => /_N[12]\.json$/.test(name))) {
    const bank = JSON.parse(readFileSync(join(dir, name), 'utf8')) as UpperMockBank;
    banks.set(`${bank.level}:${bank.daimon}`, bank);
  }
}

const initial = reservations.slice(0, 2).map((entry): UpperMockForm => ({
  id: entry.id,
  level: entry.level as 'N1' | 'N2',
  files: Object.entries(entry.groups).map(([daimon, ids]) => {
    const bank = banks.get(`${entry.level}:${daimon}`)!;
    return { ...bank, items: ids.map((id) => structuredClone(bank.items.find((item) => item.id === id)!)) };
  }),
}));

function withTestAudio(form: UpperMockForm): UpperMockForm {
  return { ...form, files: form.files.map((file) => ({
    ...file, items: file.items.map((item) => Object.hasOwn(CHOUKAI_BLUEPRINT[form.level], file.daimon)
      ? { ...item, audio: true, audioRevision: 'a'.repeat(64) } : item),
  })) };
}

test('上位模試の予約は全大問を含み、未公開のM4Aなしの回は開始できない', () => {
  assert.deepEqual(initial.map((form) => form.level), ['N1', 'N2']);
  for (const form of initial) validateUpperMockForm(form, false);
  assert.deepEqual(readUpperMockForms({ forms: initial }), []);
  const approved = readUpperMockForms(currentCatalog);
  for (const level of ['N1', 'N2'] as const) {
    assert.equal(mockAvailableFor(level, false), approved.some((form) => form.level === level));
  }
  assert.equal(new Set(currentCatalog.reserved).size, currentCatalog.reserved.length);
});

test('音声付きの回は複数受け取り、実際の模試組み立てで級別の小問数を守る', () => {
  const forms = readUpperMockForms({ forms: initial.map(withTestAudio) });
  assert.equal(forms.length, 2);
  for (const form of forms) {
    const banks = rehydrateBanks({ 'upper/released.json': { files: form.files } });
    const exam = buildUpperMockExam({ ...form, banks });
    const counts = { moji_goi: 0, bunpou: 0, dokkai: 0, choukai: 0 };
    for (const item of exam) {
      counts[item.section] += item.set?.questions.length ?? 1;
      assert.ok(item.set || item.choices[item.answerIndex]);
    }
    assert.deepEqual(counts, JLPT_BLUEPRINT[form.level]);
    const listening = exam.filter((item) => item.kind === 'listening');
    assert.equal(listening.filter((item) => item.audioRevision).length, counts.choukai);
    assert.equal(listening.length - new Set(listening.map((item) => item.clipId)).size, 1);
  }
});

test('模試の予備在庫と通常出題は分かれ、模試の再構成は後から加えた翻訳を保持する', () => {
  const form = structuredClone(initial[0]);
  const short = form.files.find((file) => file.daimon === 'naiyou_tan')!;
  const sample = short.items[0];
  Object.assign(sample, { i18n: { vi: { body: ['Bản dịch.'] } } });
  Object.assign(sample.questions![0], { i18n: { vi: { q: 'Câu hỏi?', choices: ['A', 'B', 'C', 'D'] } } });
  const wire = { 'upper/released.json': { files: form.files } };
  const regular = rehydrateBanks({ ...wire, 'upper/mock-v1.json': { reserved: [sample.id], forms: [] } });
  assert.ok(!regular.READING.some((item) => item.id === sample.id));
  const mock = rehydrateBanks(wire);
  assert.deepEqual(mock.PASSAGE_TRANS[sample.id].vi, ['Bản dịch.']);
  assert.deepEqual(mock.Q_TRANS[sample.questions![0].id].vi.choices, ['A', 'B', 'C', 'D']);
});
