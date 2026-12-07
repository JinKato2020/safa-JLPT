import { newItemState, recordQuiz, recordMock, effectiveP } from '../engine/engine';
import { type Settings, type MockResult, type SaveRef, INITIAL_STATE, dayStr, toggleMyList } from './state';
import type { AppState } from './state';
import { coverageBars, expectedScoreFor } from './selectors';
import { applyStudyDay } from './streak';
import { applyKakitoriProgress } from '../kakitori/progress';
import { recordFacet } from '../review/facetMastery';
import { facetsForUnit, grammarFormatOf, GRAMMAR_NOVELTY_LAMBDA } from '../review/facetMap';
import { addPoints as walletAdd, awardOnce as walletAwardOnce, buy as walletBuy, equip as walletEquip, buyAvatarDrink as walletBuyAvatarDrink, spendAvatarChange as walletSpendAvatarChange, type ShopKind } from './wallet';
import { syncMockTickets, buyMockTicket as ticketBuy, spendMockTicket, clearTicketNotice } from './tickets';
import { consumeSession as quotaConsume, grantAdBonus as quotaAdBonus } from '../pro/dailyQuota';
import { setPurchaseActive as proSetPurchase, setPurchaseAccess as proSetAccess, grantProDays as proGrantDays } from '../pro/entitlement';
import type { PurchaseAccess } from '../pro/levelPurchases';
import { recordDecay } from '../story/decay';
import { recordQualifyingDay } from '../referral/trigger';
import { migrateProblemProgress } from './problemIdMigration';
import { isTrialBest, type TrialRecord } from '../ladder/timeTrial';
import { addStudyXp, type StudySkill } from './studyXp';

export type Action =
  | { type: 'HYDRATE'; state: AppState }
  | { type: 'SET_SETTINGS'; patch: Partial<Settings> }
  | { type: 'QUIZ_ANSWER'; weakness?: boolean; itemId: string; correct: boolean; now: number; skill?: StudySkill }
  | { type: 'MOCK_ANSWER'; itemId: string; correct: boolean; now: number; skill?: StudySkill }
  | { type: 'COMPLETE_XP_LESSON'; key: string; skill: 'kanji' | 'grammar'; now: number }
  | { type: 'RECORD_TRIAL_BEST'; key: string; record: TrialRecord; now: number }
  | { type: 'RECORD_MOCK'; result: MockResult }
  | { type: 'KAKITORI_PROGRESS'; char: string; step: number; score: number; skipped?: boolean; now?: number }
  | { type: 'ADD_TO_MY_LIST'; ref: SaveRef }
  | { type: 'ADD_STUDY_SECONDS'; sec: number }
  | { type: 'ADD_POINTS'; amount: number; now: number; cap?: boolean }
  | { type: 'AWARD_ONCE'; key: string; amount: number }
  | { type: 'BUY_ITEM'; item: { id: string; price: number }; now: number }
  | { type: 'EQUIP_ITEM'; item: { id: string; kind: ShopKind } }
  | { type: 'SYNC_TICKETS'; now: number }
  | { type: 'BUY_TICKET'; now: number }
  | { type: 'SPEND_TICKET'; now: number }
  | { type: 'CLEAR_TICKET_NOTICE' }
  | { type: 'BUY_AVATAR_DRINK'; now: number }
  | { type: 'SPEND_AVATAR_CHANGE'; now: number }
  | { type: 'CONSUME_SESSION'; now: number }
  | { type: 'GRANT_AD_BONUS'; now: number }
  | { type: 'SET_PURCHASE_ACTIVE'; active: boolean; now: number }
  | { type: 'SET_PURCHASE_ACCESS'; access: PurchaseAccess; now: number; ownerId?: string }
  | { type: 'GRANT_PRO_DAYS'; days: number; now: number }
  | { type: 'MARK_STORY_SHOWN'; id: string; now: number; skipped?: boolean }
  | { type: 'SET_COMPLETED'; day: string; qualifying: boolean }
  | { type: 'SET_ENTERED_CODE'; code: string }
  | { type: 'SET_REFERRAL_STATS'; qualified: number }
  | { type: 'MARK_UNLOCK_SEEN'; key: string }
  | { type: 'SEED_UNLOCKS_SEEN'; keys: string[] }
  | { type: 'SET_TRIAL_START'; at: number }
  | { type: 'SET_PRO_UNTIL'; until: number }
  | { type: 'RESET' };

function countLearned(items: AppState['items'], now: number): number {
  let n = 0;
  for (const it of Object.values(items)) if (effectiveP(it, now) >= 0.6) n++;
  return n;
}

function withStudyDay(state: AppState, now: number): AppState {
  const day = dayStr(now);
  const streak = applyStudyDay(state.streak, day);
  const learned = countLearned(state.items, now);
  const pred = (() => { try { return expectedScoreFor(state, now).score; } catch { return undefined; } })(); // その日時点の予想得点(予想得点の推移/週数予測の正本)。合格率は廃止=記録しない。
  // その日時点の分類別カバー率(覚えた数)。折れ線グラフ(漢字/語彙/文法)用に今日から記録する。
  const cb = coverageBars(state, now);
  const covOf = (k: string) => cb.find((x) => x.key === k)?.learned ?? 0;
  const cov = { kanji: covOf('kanji'), vocab: covOf('vocab'), grammar: covOf('grammar') };
  const prev = state.growth ?? [];
  const last = prev[prev.length - 1];
  const point = { day, learned, pred, cov };
  const growth = last && last.day === day
    ? [...prev.slice(0, -1), point] // 同日は最新値で上書き
    : [...prev, point];
  return { ...state, streak, growth };
}

// 文法の「出題形式novelty」重み。同じ文法点でも未着手/回答の少ない形式(穴埋め/組み立て/文章の文法)ほど
// 1回の正誤を強く反映する(ソフト)。到達自体はどの形式でも可能=減点で塞がない。倍率=1+λ/(1+その形式の回答数)。
function grammarNovelty(state: AppState, unit: string): { mul: number; gFmt: Record<string, number> } {
  const gFmt = state.gFmt ?? {};
  const fmt = grammarFormatOf(unit);
  if (!fmt) return { mul: 1, gFmt };
  const gt = facetsForUnit(unit).find((t) => t.facet === 'grammar' && t.weight >= 1);
  if (!gt) return { mul: 1, gFmt };
  const key = `${gt.itemId}#${fmt}`;
  const n = gFmt[key] ?? 0;
  const mul = 1 + GRAMMAR_NOVELTY_LAMBDA / (1 + n);
  return { mul, gFmt: { ...gFmt, [key]: n + 1 } };
}

function answerSkill(unit: string, targets: ReturnType<typeof facetsForUnit>): StudySkill {
  if (targets.some(target => target.facet === 'grammar')) return 'grammar';
  if (/(?:#(?:kanji_read|orthography|krecog_\w+|kdiscrim_form)$)|(?:^N[1-5]-V-[KH]-)/.test(unit)) return 'kanji';
  return 'vocab';
}

function reduceCore(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'HYDRATE':
      return migrateProblemProgress(action.state);
    case 'SET_SETTINGS':
      return { ...state, settings: { ...state.settings, ...action.patch } };
    case 'QUIZ_ANSWER': {
      const prev = state.items[action.itemId] ?? newItemState(action.now);
      // 漢字読み/表記は答えが一つで暗記懸念が薄い→不正解は即再出題OK。他大問(文脈/用法/文法等)は翌日以降(ユーザー要望2026-07-17)。
      const immediate = action.itemId.endsWith('#kanji_read') || action.itemId.endsWith('#orthography');
      const next = recordQuiz(prev, action.correct, action.now, immediate);
      if (action.weakness) next.weaknessAnswers = (prev.weaknessAnswers ?? 0) + 1;
      // 面別マスタリーへも合流(additive・従来のitems記録は維持)。統合復習/予想得点の正本。
      // 文法は出題形式noveltyで更新強度を可変(少ない形式ほど強く)。
      const { mul: gMul, gFmt } = grammarNovelty(state, action.itemId);
      const targets = facetsForUnit(action.itemId);
      const mastery = recordFacet(state.mastery ?? {}, targets, action.correct, 'practice', action.now, gMul);
      const xp = addStudyXp(state, action.skill ?? answerSkill(action.itemId, targets), action.correct ? 5 : 2);
      const withDay = withStudyDay({ ...xp, items: { ...state.items, [action.itemId]: next }, mastery, gFmt }, action.now);
      // 1問正解=2貝は quizAnswer 側の ADD_POINTS で付与(MOCK_ANSWERと同経路)。ここで足すと二重取りになるため学習日の記録だけ返す。
      return withDay;
    }
    case 'MOCK_ANSWER': {
      // 模試は「その項目が初見(state.itemsに無い)のときだけ」evidenceに記録(初見保証で正当=模試は常に初見プール)。
      // 既出(万一の再出題)は学習日のみ→暗記/再出題の水増しを防ぐ。台帳/非台帳(kb-/usg-/moji)を問わず統一。
      const targets = facetsForUnit(action.itemId);
      const xp = addStudyXp(state, action.skill ?? answerSkill(action.itemId, targets), action.correct ? 5 : 2);
      if (state.items[action.itemId]) return withStudyDay(xp, action.now);
      const next = recordMock(newItemState(action.now), action.correct, action.now);
      // 面へも合流(初見時のみ=itemsと同条件。mockは重み5)。文法は形式noveltyで更新強度を可変。
      const { mul: gMul, gFmt } = grammarNovelty(state, action.itemId);
      const mastery = recordFacet(state.mastery ?? {}, targets, action.correct, 'mock', action.now, gMul);
      return withStudyDay({ ...xp, items: { ...state.items, [action.itemId]: next }, mastery, gFmt }, action.now);
    }
    case 'COMPLETE_XP_LESSON': {
      if (state.completedXpLessons?.[action.key]) return state;
      const next = addStudyXp(state, action.skill, 5);
      return { ...next, completedXpLessons: { ...state.completedXpLessons, [action.key]: true } };
    }
    case 'RECORD_TRIAL_BEST':
      return isTrialBest(action.record, state.trialBests?.[action.key])
        ? { ...state, trialBests: { ...state.trialBests, [action.key]: action.record } }
        : state;
    case 'RECORD_MOCK':
      return { ...state, mockHistory: [...(state.mockHistory ?? []), action.result].slice(-60) };
    case 'KAKITORI_PROGRESS': {
      const map = state.kakitori ?? {};
      // 書き取りは「練習ツール」＝面(マスタリー)には計上しない(ユーザー方針2026-08-26)。
      // 手書き産出は難度が高く到達も遅いので、漢字の「覚えた」判定は 読み/意味/聞き取り/形 の4面で測る。
      // 書き取り自身の進捗(★/SRS due)は state.kakitori に従来どおり残る(練習の記録として)。
      const xp = action.step >= 3 && !action.skipped ? addStudyXp(state, 'writing', 5) : state;
      return { ...xp, kakitori: { ...map, [action.char]: applyKakitoriProgress(map[action.char], action) } };
    }
    case 'ADD_TO_MY_LIST':
      return { ...state, myList: toggleMyList(state.myList ?? [], action.ref) };
    case 'ADD_STUDY_SECONDS':
      return { ...state, studySeconds: (state.studySeconds ?? 0) + Math.max(0, Math.round(action.sec)) };
    case 'ADD_POINTS':
      return walletAdd(state, action.amount, action.now, { cap: action.cap });
    case 'AWARD_ONCE':
      return walletAwardOnce(state, action.key, action.amount);
    case 'BUY_ITEM':
      return walletBuy(state, action.item, action.now);
    case 'EQUIP_ITEM':
      return walletEquip(state, action.item);
    case 'SYNC_TICKETS':
      return syncMockTickets(state, action.now);
    case 'BUY_TICKET':
      return ticketBuy(state, action.now);
    case 'SPEND_TICKET':
      return spendMockTicket(state, action.now);
    case 'CLEAR_TICKET_NOTICE':
      return clearTicketNotice(state);
    case 'BUY_AVATAR_DRINK':
      return walletBuyAvatarDrink(state, action.now);
    case 'SPEND_AVATAR_CHANGE':
      return walletSpendAvatarChange(state, action.now);
    case 'CONSUME_SESSION':
      return quotaConsume(state, action.now);
    case 'GRANT_AD_BONUS':
      return quotaAdBonus(state, action.now);
    case 'SET_PURCHASE_ACTIVE':
      return proSetPurchase(state, action.active, action.now);
    case 'SET_PURCHASE_ACCESS':
      return proSetAccess(state, action.access, action.now, action.ownerId);
    case 'GRANT_PRO_DAYS':
      return proGrantDays(state, action.days, action.now);
    case 'MARK_STORY_SHOWN':
      // 出迎え(daily_greet)を「今日出した」と記録=減衰レイヤーで1日1回に絞る。付与ロジックには一切触れない。
      return { ...state, storyDecay: recordDecay(state.storyDecay, action.id, action.now, { skipped: action.skipped }) };
    case 'SET_COMPLETED': {
      // 学習完了(ご褒美画面に到達)＝適格学習日。qualifyingの時だけ当日を distinct 追加(1日1回)。
      if (!action.qualifying) return state;
      const days = recordQualifyingDay(state.referral?.qualifyingDays ?? [], action.day);
      return { ...state, referral: { ...state.referral, qualifyingDays: days } };
    }
    case 'SET_ENTERED_CODE':
      // 新規が初回に入力した紹介コードを保存(成立時にこのコードで報告する)。
      return { ...state, referral: { ...state.referral, enteredCode: action.code } };
    case 'SET_REFERRAL_STATS':
      // 自分が紹介した継続人数(サーバー集計)をキャッシュ。テレメトリ/アカウント画面が参照。
      return { ...state, referral: { ...state.referral, referredQualified: action.qualified } };
    case 'MARK_UNLOCK_SEEN':
      return (state.unlocksSeen ?? []).includes(action.key) ? state : { ...state, unlocksSeen: [...(state.unlocksSeen ?? []), action.key] };
    case 'SEED_UNLOCKS_SEEN':
      // 初回のみ(未定義時)現解禁分を無音記録。既存ユーザーが更新直後に一斉演出されるのを防ぐ。
      return state.unlocksSeen === undefined ? { ...state, unlocksSeen: action.keys } : state;
    case 'SET_TRIAL_START':
      // 「消えない別キー」由来のお試し起点を注入。既に同値なら不変(不要な再保存を避ける)。
      return state.trialStartedAt === action.at ? state : { ...state, trialStartedAt: action.at };
    case 'SET_PRO_UNTIL':
      // サーバー(entitlements.pro_until)由来の期限つきProを反映。絶対値で上書き=管理付与・紹介・失効を正しく反映。
      // 同値なら不変。proStatus が proUntil>now を isPro として拾う(課金purchaseActiveとは独立)。
      return state.entitlements?.proUntil === action.until ? state : { ...state, entitlements: { ...state.entitlements, proUntil: action.until } };
    case 'RESET':
      return INITIAL_STATE;
    default:
      return state;
  }
}

// updatedAt を進めない action(=クラウド同期LWWの基準を汚さないもの)。
//  ・HYDRATE=ディスクからの復元(変更ではない・読み込んだ値を保つ)
//  ・SYNC_TICKETS=起動毎に走る時刻由来の再計算(両端末で同じ結果=勝敗に使わない)
//  ・Pro/お試し/紹介統計=サーバーが真実(端末の updatedAt で上書き勝負をしない)
//  ・演出の既読フラグ=端末ローカルのUI状態
//  ・ADD_STUDY_SECONDS=アプリ利用秒の加算(App.tsx で前面中15秒ごと・非アクティブ化時に発火)。
//    「開いて閉じただけ」でも増えるので、これで updatedAt を刻むと勉強していない端末が
//    学習端末を LWW で上書きしてしまう(本修正が防ぐはずの多端末データ消失そのもの)。
//    総滞在秒は柔らかい統計ゆえ、実学習(QUIZ_ANSWER 等)が刻む updatedAt に相乗りで同期させる。
// ここを刻むと「勉強していない端末を開いただけ」で相手端末の学習を上書きする多端末データ消失が起きる。
const NO_STAMP: ReadonlySet<Action['type']> = new Set([
  'HYDRATE', 'SYNC_TICKETS', 'SET_PURCHASE_ACTIVE', 'SET_PURCHASE_ACCESS', 'GRANT_PRO_DAYS',
  'SET_REFERRAL_STATS', 'SET_TRIAL_START', 'SET_PRO_UNTIL', 'MARK_STORY_SHOWN',
  'MARK_UNLOCK_SEEN', 'SEED_UNLOCKS_SEEN', 'ADD_STUDY_SECONDS',
]);

// updatedAt は「本当のデータ変更のとき」だけ刻む(クラウド同期LWWの基準)。保存側は state をそのまま書く。
export function reducer(state: AppState, action: Action): AppState {
  const next = reduceCore(state, action);
  if (next === state) return state;            // 変更なし=刻まない
  if (NO_STAMP.has(action.type)) return next;  // 起動時/サーバー由来の housekeeping=刻まない
  const now = 'now' in action && typeof action.now === 'number' ? action.now : Date.now();
  return { ...next, updatedAt: now };
}
