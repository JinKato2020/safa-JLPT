// 聴解の配信形式はM4A。既存のMP3を持つ素材にも、配信用のM4Aがあることを確認する。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// テストは常にリポジトリルートから実行される(build.ps1 は $APP=ルート / npm test も同様)。
const AUDIO_DIR = join(process.cwd(), 'assets', 'audio');
const files = readdirSync(AUDIO_DIR, { withFileTypes: true })
  .filter((d) => d.isFile())
  .map((d) => d.name);
const mp3 = new Set(files.filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4)));
const m4a = new Set(files.filter((f) => f.endsWith('.m4a')).map((f) => f.slice(0, -4)));

test('全 mp3 に対応する m4a がある（python tools/audio/build_m4a.py で生成）', () => {
  const missing = [...mp3].filter((id) => !m4a.has(id)).sort();
  assert.deepEqual({ missing: missing.length, sample: missing.slice(0, 10) }, { missing: 0, sample: [] });
});
