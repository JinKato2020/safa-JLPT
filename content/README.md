# コンテンツ ファイル対応表

| ファイル接頭辞 | 大問(日本語) |
|---|---|
| `kanji_read` | 大問1 漢字読み |
| `orthography` | 大問2 表記 |
| `word_formation` | N2 語形成 |
| `context` | 大問3 文脈規定 |
| `synonym` | 大問4 言い換え類義 |
| `usage` | 大問5 用法 |
| `grammar_form` | 文法・大問1 文法形式判断 |
| `order` | 文法・大問2 文の組み立て |
| `passage_grammar` | 文法・大問3 文章の文法 |
| `naiyou_tan` | 読解 内容理解(短) |
| `naiyou_chu` | 読解 内容理解(中) |
| `choubun` | 読解 内容理解(長) |
| `joho` | 読解 情報検索 |
| `tougou_dokkai` | N2・N1 読解 統合理解 |
| `shuchou` | N2・N1 読解 主張理解 |
| `kadai` | 聴解 課題理解 |
| `point` | 聴解 ポイント理解 |
| `gaiyou` | 聴解 概要理解 |
| `hatsuwa` | 聴解 発話表現 |
| `sokuji` | 聴解 即時応答 |
| `tougou_choukai` | N2・N1 聴解 統合理解 |

## OTA で追加する

GitHub Actions の **JLPT 教材配信 (R2 / OTA)** を `main` から実行すると、影響する教材ファイルの目録が再生成されます。音声と掲載対象の教材が先に配信され、最後に目録が更新されます。アプリは起動中に差分を取得し、次の起動で反映します。

- **試験問題**は `problems/` の大問・級別ファイルに追加します。N1・N2は掲載する問題IDを `tools/content/upperReleasedIds.json` に登録します。既存の出題条件、IDの紐付け、通常練習と模試の区分に合わせて追加してください。
- **練習問題**は `practice/v1_N5.json` ～ `practice/v1_N1.json` に、追加したい教材を級ごとに記入します。指定できる配列は `vocab`、`grammar`、`kanji` です。既存の問題形式が各配列を出題元として使用します。すでに配信した追加項目は同じファイルに残してください。
- **音声付き問題**の聴解音声は `assets/audio/<問題ID>.m4a`、語彙音声は `assets/audio/vocab/<語彙ID>.mp3` に置きます。語彙・漢字の聞き取りは既存の端末読み上げも使用できます。

練習教材ファイルには `schema: 1` とファイル名に対応する `level` を指定します。IDは `n2-v-12345`、`n2-g-12345`、`n2-k-12345` のように、級と種類が分かる未使用の番号を使います。

| 配列 | 必須項目 | 追加できる出題用データ |
|---|---|---|
| `vocab` | `id`, `word`, `reading`, `meaning` | `example: {ja, en?}`、品詞などの `tags` |
| `grammar` | `id`, `point`, `meaning`, `exampleJa` | `exampleEn`、文法パズル用の `blank: {target, reading}`。`target` は例文に一度だけ含めます。 |
| `kanji` | `id`, `char`, `on`, `kun`, `meaning`, `strokes` | `examples` に音・訓の種別、ひらがなの読み、`{word, reading, gloss}` の順で例語を登録できます。書き取りには日本字形の `strokeData: {strokes, medians}` を使います。 |

漢字の追加教材は、リスト → 書き取り → 読み → 聞き取りの順で作成・確認します。まず対象級の漢字リストを確定します。次に書き取り用の日本字形と筆順、読みの一意性、聞き取り用の代表例と同音の誤答除外を確認します。リストへの掲載と各形式での出題の可否は別々に判定します。`node --import tsx tools/content/rebuild.ts` で、追加ファイルの形式、級、ID・漢字の重複を確認できます。

似た漢字の問題は、同じ練習教材ファイルに `forms` を設け、対象字に誤答候補3字以上を指定します。対象字はファイルと同じ級、誤答候補は同じ級または下位級の漢字リストから選びます。共通の部品や紛らわしい字形を確認し、意味と読みの手がかりで正解が一つに決まる組み合わせを登録します。同一セッションでは候補の組み合わせが異なる問題を優先します。

## 辞書だけを更新する

辞書OTA対応版では、次の2ファイルを編集し、**JLPT 教材配信 (R2 / OTA)** を `scope=dictionary` で実行します。

- `lexicon/grammarEnglish.json` の `items` で文法の英語見出しと例文を更新します。見出しには元の英語 `source` と修正後の `en`、例文には日本語 `ja`、対応する見出しの語義 `sense`、英訳 `en` を記録します。
- `lexicon/dictionaryChanges.json` の `additions.N1` などに `vocab`、`kanji`、`grammar` を追加できます。項目の形は `practice/v1_N*.json` と同じで、IDは未使用のものを指定します。非表示にするIDは `hiddenIds` に入れます。元に戻すときは `hiddenIds` から外します。保存済みカードと問題からの参照に使うため、追加済み項目の定義は残します。
- 文法例文は、同じファイルの `grammarExamples` に文法IDを指定して編集します。`remove` に日本語例文、`add` に `ja`、`en`、強調箇所の `target`、必要に応じて言語別の `tr` を指定します。同じ日本語を `add` に記載すると例文の訳を差し替えられます。

辞書のみの配信は、公開中の目録にこの2ファイルの差分を反映します。
