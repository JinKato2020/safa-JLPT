// 語彙読み上げ音声の再生。事前生成mp3をPages配信＋端末キャッシュ。
// 音源が無い/失敗時は false を返し、呼び出し側が expo-speech へフォールバックする(無音にしない)。
import * as FileSystemNS from 'expo-file-system/legacy';
import { Audio } from 'expo-av';
import { Platform } from 'react-native';
import { vocabAudioUrl, kanjiAudioUrl } from './audioBase';

const FS = FileSystemNS as unknown as {
  documentDirectory?: string | null;
  makeDirectoryAsync?: (uri: string, opts?: { intermediates?: boolean }) => Promise<void>;
  getInfoAsync?: (uri: string) => Promise<{ exists: boolean }>;
  downloadAsync?: (url: string, dest: string) => Promise<{ uri: string; status?: number }>;
  deleteAsync?: (uri: string, opts?: { idempotent?: boolean }) => Promise<void>;
  readAsStringAsync?: (uri: string) => Promise<string>;
  writeAsStringAsync?: (uri: string, contents: string) => Promise<void>;
};

// キャッシュ世代。サーバーの音声を差し替えたのに端末の旧mp3が残る問題(例: 雨→「う」誤読の旧版)を解消するため、
// この番号を上げると初回アクセス時に vocab/・kanji/ キャッシュを一掃し、正しい最新mp3を取り直す。
// 音声を修正・再生成して配信したら必ずこの番号を +1 する。
const AUDIO_CACHE_VERSION = 4;
let cacheVersionChecked = false;
async function ensureCacheVersion(): Promise<void> {
  if (cacheVersionChecked || !FS.documentDirectory) return;
  cacheVersionChecked = true;
  const marker = `${FS.documentDirectory}audio_cache.v`;
  try {
    let ver = '';
    const info = await FS.getInfoAsync?.(marker);
    if (info?.exists) { try { ver = (await FS.readAsStringAsync?.(marker)) ?? ''; } catch { /* noop */ } }
    if (ver !== String(AUDIO_CACHE_VERSION)) {
      if (cacheDir) { try { await FS.deleteAsync?.(cacheDir, { idempotent: true }); } catch { /* noop */ } }
      if (kanjiCacheDir) { try { await FS.deleteAsync?.(kanjiCacheDir, { idempotent: true }); } catch { /* noop */ } }
      dirReady = false; kanjiDirReady = false;
      try { await FS.writeAsStringAsync?.(marker, String(AUDIO_CACHE_VERSION)); } catch { /* noop */ }
    }
  } catch { /* 失敗時はキャッシュ据え置き(致命的でない) */ }
}
const cacheDir = Platform.OS !== 'web' && FS.documentDirectory ? `${FS.documentDirectory}vocab/` : null;
const CACHEABLE = !!cacheDir && typeof FS.downloadAsync === 'function' && typeof FS.getInfoAsync === 'function';
const kanjiCacheDir = Platform.OS !== 'web' && FS.documentDirectory ? `${FS.documentDirectory}kanji/` : null;
const KANJI_CACHEABLE = !!kanjiCacheDir && typeof FS.downloadAsync === 'function' && typeof FS.getInfoAsync === 'function';

let dirReady = false;
async function ensureDir(): Promise<void> {
  if (!cacheDir || dirReady) return;
  try { await FS.makeDirectoryAsync?.(cacheDir, { intermediates: true }); } catch { /* 既存等は無視 */ }
  dirReady = true;
}

let kanjiDirReady = false;
async function ensureKanjiDir(): Promise<void> {
  if (!kanjiCacheDir || kanjiDirReady) return;
  try { await FS.makeDirectoryAsync?.(kanjiCacheDir, { intermediates: true }); } catch { /* 既存等は無視 */ }
  kanjiDirReady = true;
}

async function resolveSource(id: string): Promise<{ uri: string }> {
  const url = `${vocabAudioUrl(id)}?v=${AUDIO_CACHE_VERSION}`;
  if (!CACHEABLE) return { uri: url };
  try {
    await ensureCacheVersion();
    await ensureDir();
    const local = `${cacheDir}${id}.mp3`;
    const info = await FS.getInfoAsync!(local);
    if (info?.exists) return { uri: local };
    const dl = await FS.downloadAsync!(url, local);
    if (dl.status && dl.status !== 200) {
      try { await FS.deleteAsync?.(local, { idempotent: true }); } catch { /* noop */ }
      return { uri: url };
    }
    return { uri: dl.uri };
  } catch {
    return { uri: url };
  }
}

async function resolveKanjiSource(char: string): Promise<{ uri: string }> {
  const url = kanjiAudioUrl(char);
  if (!KANJI_CACHEABLE) return { uri: url };
  try {
    await ensureCacheVersion();
    await ensureKanjiDir();
    const local = `${kanjiCacheDir}${encodeURIComponent(char)}.mp3`;
    const info = await FS.getInfoAsync!(local);
    if (info?.exists) return { uri: local };
    const dl = await FS.downloadAsync!(url, local);
    if (dl.status && dl.status !== 200) {
      try { await FS.deleteAsync?.(local, { idempotent: true }); } catch { /* noop */ }
      return { uri: url };
    }
    return { uri: dl.uri };
  } catch {
    return { uri: url };
  }
}

let current: Audio.Sound | null = null;
let gen = 0; // 再生の世代。連打/停止で+1し、読込中の古い再生を破棄=音の重なりを防ぐ。

/** 再生中の音を停止・解放。 */
export async function stopVocab(): Promise<void> {
  gen++; // 進行中(まだcurrentに入っていない読込中も含む)を無効化
  const s = current;
  current = null;
  if (s) { try { await s.unloadAsync(); } catch { /* 解放失敗は無視 */ } }
}

/** id の語を再生。成功=true / 音源なし・デコード失敗=false(呼び出し側がTTSフォールバック)。 */
export async function playVocab(id: string): Promise<boolean> {
  await stopVocab();              // 直前の音を止める(+世代を進める)
  const my = gen;                 // このタップの世代
  const src = await resolveSource(id);
  if (my !== gen) return false;   // 読込中に新しいタップ/停止→破棄
  try {
    const { sound, status } = await Audio.Sound.createAsync(src, { shouldPlay: true });
    if (!status.isLoaded) { try { await sound.unloadAsync(); } catch { /* noop */ } return false; }
    if (my !== gen) { sound.unloadAsync().catch(() => {}); return false; } // 生成中に新タップ→即停止
    current = sound;
    sound.setOnPlaybackStatusUpdate((st) => {
      if (st.isLoaded && st.didJustFinish) { sound.unloadAsync().catch(() => {}); if (current === sound) current = null; }
    });
    return true;
  } catch {
    return false;
  }
}

/** char(漢字1字)の代表音声を再生。成功=true / 音源なし・デコード失敗=false(呼び出し側がTTSフォールバック)。 */
export async function playKanjiRep(char: string): Promise<boolean> {
  await stopVocab();
  const my = gen;
  const src = await resolveKanjiSource(char);
  if (my !== gen) return false;
  try {
    const { sound, status } = await Audio.Sound.createAsync(src, { shouldPlay: true });
    if (!status.isLoaded) { try { await sound.unloadAsync(); } catch { /* noop */ } return false; }
    if (my !== gen) { sound.unloadAsync().catch(() => {}); return false; }
    current = sound;
    sound.setOnPlaybackStatusUpdate((st) => {
      if (st.isLoaded && st.didJustFinish) { sound.unloadAsync().catch(() => {}); if (current === sound) current = null; }
    });
    return true;
  } catch {
    return false;
  }
}
