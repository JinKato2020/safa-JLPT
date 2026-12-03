# N1・N2辞書の作成手順

## 正本とID

見出し語・漢字・文法は `問題/正本リスト` のJSONから取り込む。語彙は `n2-v-465`、漢字は `n2-k-1`、文法は `n2-g-38` のように、作問と同じIDを使う。表記や読みの重なる語も、用法・級ごとに正本に付いたIDを保持する。問題データの `targetId`・`vocabId`・`kanjiId`・`pointId` は、辞書で解決できることを生成時に検査する。上級問題が参照する下位級の補正項目も辞書に収録する。

辞書を生成し、アプリの型と辞書関連テストを確認する。出題範囲と学習エンジンの級は、この作業では個別に扱わない。

```powershell
python -B -X utf8 tools/build_upper_dictionary.py
python -B -X utf8 tools/build_upper_dictionary.py --check
python -B -X utf8 tools/dictionary/check_upper_example_vocabulary.py
npm run tsc
node --import tsx --test src/data/dictView.test.ts
```

`src/data/dict/upperDictionary.json` は生成ファイル。共有の汎用辞書を取得できた場合も、まいにちJLPTの上級辞書は正本の級とIDを優先する。旧参考辞書の保存IDは従来のカードを表示するために引き続き解決できる。

## 教材を追加する順序

1. 漢字は音読み・訓読みを区別し、同じ読みにつき例語を1つ選ぶ。例えば「仰」はギョウを「仰天」、コウを「信仰」で示す。熟語の中で対象の漢字がその読みを担っているか、送り仮名や濁音が正しいかを確認する。書き下ろした例語と英訳は [漢字例語](../tools/dictionary/upper_kanji_examples.json) に正本IDで登録する。適切な例が見つからない読みは保留し、生成時の級別集計に残す。
2. 語彙には、見出しの意味と使い方が文脈から伝わる日本語例文を1つ付ける。漢字にはルビを付け、文中の活用形と英訳を [語彙例文](../tools/dictionary/upper_vocab_examples.json) に記録する。表記・読みが一致しても、意味が異なる語はそれぞれのIDで扱う。
3. 文法はN5〜N3と同じく、正本の基本例文に2文を加える。3文それぞれに、対象表現と、接続・表現の形・場面のどこが異なるかを [文法例文](../tools/dictionary/upper_grammar_examples.json) に記録する。「いかん」の項目なら「いかんにかかわらず」「いかんによらず」「いかんを問わず」を使い分ける。生成処理で3文の重複、パターン名の重複、対象表現の欠落を検査する。表現が自然で3文の違いが学習に役立つかは本文を読んで校閲する。

追加時は、既存問題が参照する語から着手する。特に「見送る」のような多義語は問題の正答解説も読み、出題される語義を例文で示す。生成処理は正本の総数に加え、出題済みIDのうち例文がそろった数を級別に表示する。

語彙の辞書テストでは、全N1・N2のIDに日英の例文と強調箇所があることを確認する。N2の語彙・文法例文に含まれるN1専用語は、語彙正本と形態素解析で検査する。

追加言語の訳文は原文・英訳との対応を確認し、語彙には `tr`、文法の基本例文には `baseTr`、追加例文には各例文の `tr` に登録する。たとえば「過半数」はちょうど半数を含まないので、どの言語でも「半数を超える」に相当する表現を選ぶ。

## 語彙・漢字例語の音声

N5〜N3と同じGoogle Cloud Text-to-Speechの `ja-JP-Neural2-B` を使う。既存と同様に同表記で読みが異なる語はかなを送り、音量を正規化する。出力は `assets/audio/vocab/<正本ID>.mp3`。漢字カードの例語は同じ表記・読みの語彙音源を再利用できる。現在の文法カードには音声再生ボタンがない。

```powershell
python -B -X utf8 '問題/tools/build_vocab_audio.py' --levels N2,N1 --check
python -B -X utf8 '問題/tools/build_vocab_audio.py' --levels N2,N1 --ids n2-v-465,n1-v-1335 --skip-xlsx
```

ローカルで `ffmpeg` が利用できない場合は、PyAVとNumPyが入った環境で `--codec pyav` を付ける。増産前に数語を試聴し、同形異読、アクセント、ことばの切れ、音量を確認する。
