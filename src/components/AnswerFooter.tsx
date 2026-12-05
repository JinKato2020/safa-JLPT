// 全ドリル共通の「回答フッター」。下端固定バー: 左=正誤(正解/ざんねん・色)＋任意の答えヒント / 右=次へボタン。
// 単語タブ・試験タブのすべての問題後UIをこれ1本に統一(見た目・文言・挙動を揃える)。i18n=answer.*(全10言語)。
// 呼び出し側は「回答済みのときだけ」マウントする(correct に正誤を渡す)。nextKind で次へ/結果/終わる を切替。
import { View, Text, Image, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { spacing, radius, type as ty, useSimpleMode, type ThemeColors } from '../theme';
import { useStudyColors } from './StudyPresentation';
import { useT } from '../i18n';

export type NextKind = 'next' | 'result' | 'finish';

export default function AnswerFooter({ correct, onNext, nextKind = 'next', answerHint, study = false, label, progressLabel, disabled = false }: {
  correct?: boolean;      // 正誤(true=正解)。省略時は正誤を出さず「次へ」ボタンのみ(セット型=複数問一括の画面用)
  onNext: () => void;     // 次へ/結果へ
  nextKind?: NextKind;    // ボタン文言: next=次へ / result=結果を見る / finish=終わる
  answerHint?: string;    // 任意: 「答え ◯◯」等を正誤の下に小さく
  study?: boolean;        // 書斎の紙面と緑のボタン。模試などは従来の配色を維持。
  label?: string;         // 予習からテストへ進む場合も、同じ操作バーで表示する。
  progressLabel?: string;
  disabled?: boolean;
}) {
  const c = useStudyColors(study);
  const simple = useSimpleMode();
  const { width, fontScale } = useWindowDimensions();
  const companion = study && !simple && correct && width >= 380 && fontScale <= 1.2;
  const t = useT();
  const s = makeStyles(c);
  const nextLabel = label ?? (nextKind === 'result' ? t('answer.result') : nextKind === 'finish' ? t('answer.finish') : t('answer.next'));
  const soloBtn = correct === undefined && !progressLabel;
  return (
    <View style={s.footer}>
      {correct !== undefined && (
        <View style={s.left}>
          {companion && <Image source={require('../../assets/shop/companion/shiba1.png')} style={s.companion} resizeMode="contain" accessible={false} accessibilityElementsHidden importantForAccessibility="no" />}
          <View style={s.judgement}>
            <Text style={[s.judge, correct ? s.ok : s.ng]}>{correct ? t('answer.correct') : t('answer.wrong')}</Text>
            {!!answerHint && <Text style={s.hint} numberOfLines={1}>{answerHint}</Text>}
          </View>
        </View>
      )}
      {progressLabel ? <Text accessibilityLiveRegion="polite" style={s.progress}>{progressLabel}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
        style={[s.cta, soloBtn && s.ctaFull, disabled && s.ctaDisabled]} onPress={onNext} hitSlop={6}>
        <Text style={s.ctaTxt}>{nextLabel}</Text>
      </Pressable>
    </View>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.bg },
  left: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minWidth: 120 },
  judge: { fontSize: ty.h2, fontWeight: '800' },
  ok: { color: c.green },
  ng: { color: c.red },
  hint: { fontSize: ty.small, color: c.mute },
  progress: { flexGrow: 1, fontSize: ty.small, color: c.ink2 },
  cta: { backgroundColor: c.blue, borderRadius: radius.md, maxWidth: '100%', minHeight: 48, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
  ctaFull: { flex: 1 },
  ctaDisabled: { opacity: 0.5 },
  ctaTxt: { color: '#fff', fontSize: ty.h2, fontWeight: '800' },
  judgement: { flex: 1, gap: 2 },
  companion: { width: 40, height: 46 },
});
