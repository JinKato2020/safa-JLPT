"""情報検索の図表原稿について、事前配分・採点根拠・正本への追加を行う。"""
import argparse
from collections import Counter
from difflib import SequenceMatcher
from hashlib import sha256
import json
import operator
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from problem_ids import canonical_problem_id, problem_id, problem_prefix


ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "問題" / "N2N1作問"
LEVELS = {"N1": (641, 865), "N2": (558, 754)}
LAYOUTS = {
    "N1": ("募集要項", "利用規定", "手続案内", "日程掲示", "比較資料"),
    "N2": ("比較表・分岐図", "比較表・注記", "日程表・別案内", "料金表・追加条件", "条件表・変更通知"),
}
TOPICS = ("地域活動", "学習・研究", "仕事", "文化・制作", "交通・生活")
OPERATIONS = ("資格", "数量", "料金", "日程", "手続", "例外", "優先順位", "分岐")
BLOCK_TYPES = {"card", "notice", "table", "flow", "route"}
COMPARE = {"<=": operator.le, ">=": operator.ge, "=": operator.eq, "<": operator.lt, ">": operator.gt}
REPRESENTATIVE = re.compile(r"代理|代わりに|本人以外")
NAMED_ROLE = re.compile(r"同じ(?:団体|班|ゼミ|グループ|職場)|届出済み|付き添い|登録(?:した|済み)|委任を受けた")
PERSON_NAME = re.compile(r"(?:[一-龯々]{1,4}|[ァ-ヺー]{2,12})(?:さん|君)(?=[がはにのとをも、。]|$)")
CHOICE_FORMATS = ("候補", "事例", "手順", "計算", "組合せ")
PRICE_PATTERNS = ("最安", "条件付き", "分割比較")
BINARY_PATHS = (("はい", "はい"), ("はい", "いいえ"), ("いいえ", "はい"), ("いいえ", "いいえ"))
N2_DECISION_PATTERNS = {
    "比較表・分岐図": ("条件付き最安", "付帯費用と総額", "荷物の区分と枠料金", "上限と必要数"),
    "比較表・注記": ("条件と単価", "当日だけの総額比較", "付帯費用と総額", "上限と必要数"),
    "料金表・追加条件": ("用途と予算", "件数で変わる割引", "両用途の加工と受取日", "続き番号の加算"),
    "条件表・変更通知": ("移転先の候補", "移転先の受付締切", "移転しない側の窓口", "変更前後の利用可否"),
}
N2_SECOND_DECISIONS = {
    "比較表・分岐図": ("上限と分岐", "利用条件と分岐", "料金と分岐"),
    "比較表・注記": ("上限と受付条件", "接続の方法と受付条件", "受付の役割"),
    "日程表・別案内": ("当日の終了時刻", "書類の提出期限", "記録の受取り", "持参品の条件"),
}
DEADLINE = re.compile(r"まで|以内|当日|翌日|翌週|前日|時刻|\d時")
METHOD = re.compile(r"受付|窓口|提出|持参|用紙|電話|出す|渡す|連絡|入口|東口|西口|桟橋|玄関|箱|申請|受け?取")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def bank_path(level):
    return ROOT / "content" / "problems" / "dokkai" / f"joho_{level}.json"


def save(path, doc):
    with NamedTemporaryFile("w", encoding="utf-8", newline="\n", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        json.dump(doc, file, ensure_ascii=False, indent=2)
        file.write("\n")
    try:
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def allocate(level, existing, count):
    """既存の最大番号に続けて、場面・図表形式・正答位置の不足分を先に予約する。"""
    if count < 1:
        raise ValueError("作成素材数は1以上にしてください")
    prefix = problem_prefix(level, "joho")
    ids = [canonical_problem_id(item["id"]) for item in existing]
    last_serial = max((int(identifier[len(prefix):]) for identifier in ids if identifier.startswith(prefix)), default=0)
    previous = [item["searchDesign"] for item in existing if "searchDesign" in item]
    layouts = Counter(row["layout"] for row in previous)
    topics = Counter(row["topic"] for row in previous)
    positions = Counter(q["answerIndex"] for item in existing for q in item["questions"])
    formats = [Counter() for _ in range(2)]
    decision_patterns = Counter()
    second_decisions = Counter()
    price_patterns = Counter()
    routes = Counter()
    paths = Counter()
    exception_slots = Counter()
    multisource_slots = Counter()
    for item in existing:
        for i, q in enumerate(item["questions"]):
            proof = q.get("searchProof", {})
            formats[i][proof.get("format")] += 1
            if i == 0 and proof.get("decisionPattern"):
                decision_patterns[(item.get("searchDesign", {}).get("layout"), proof["decisionPattern"])] += 1
            if i == 1 and proof.get("decisionPattern"):
                second_decisions[(item.get("searchDesign", {}).get("layout"), proof["decisionPattern"])] += 1
            if "flowRoute" in proof:
                outcome, path = resolve_route(item["figure"], q)
                routes[outcome] += 1
                paths[path] += 1
            price = price_pattern(item.get("figure", {"blocks": []}), q)
            if price:
                price_patterns[price] += 1
            if proof.get("operation") == "例外":
                exception_slots[i] += 1
            if proof.get("conditions") and len(necessary_sources(proof["conditions"])) >= 2:
                multisource_slots[i] += 1

    def pick(axis, counts, key):
        value = min(axis, key=lambda name: (counts[name], sha256(f"{key}/{name}".encode()).digest()))
        counts[value] += 1
        return value

    plans = []
    for i in range(last_serial + 1, last_serial + count + 1):
        key = problem_id(level, "joho", i)
        layout = pick(LAYOUTS[level], layouts, key)
        topic = pick(TOPICS, topics, key)
        answers = [pick(list(range(4)), positions, key + f"/{step}") for step in (1, 2)]
        multi = pick((0, 1), multisource_slots, key + "/照合の順")
        minimum = [2, 2] if level == "N2" else [1, 1]
        minimum[multi] = 3 if level == "N1" and i % 3 == 1 else 2
        required_formats = []
        for step in (0, 1):
            choices = CHOICE_FORMATS
            if step == 1 and required_formats[0] == "組合せ":
                choices = CHOICE_FORMATS[:-1]
            required_formats.append(pick(choices, formats[step], key + f"/肢/{step}"))
        allocation = {"formats": required_formats, "minimumSources": minimum,
                      "exceptionQuestion": pick((0, 1), exception_slots, key + "/例外") if i % 2 else None}
        if level == "N2" and layout in ("比較表・分岐図", "比較表・注記"):
            allocation["pricePattern"] = pick(PRICE_PATTERNS, price_patterns, key + "/料金")
            allocation["formats"][0] = "計算" if allocation["pricePattern"] == "分割比較" else "候補"
            allocation["formats"][1] = "組合せ" if layout == "比較表・分岐図" else "手順"
            # 一つの素材で分岐と料金を問うため、例外は料金や受付の条件に組み込む。
            allocation["exceptionQuestion"] = None
        if level == "N2" and layout in N2_DECISION_PATTERNS:
            patterns = N2_DECISION_PATTERNS[layout]
            if allocation.get("pricePattern") == "分割比較":
                patterns = patterns[1:]
            elif allocation.get("pricePattern") == "最安":
                patterns = tuple(pattern for pattern in patterns if pattern != "荷物の区分と枠料金")
            _, decision = pick(tuple((layout, pattern) for pattern in patterns), decision_patterns, key + "/判断")
            allocation["decisionPattern"] = decision
        if level == "N2" and layout in N2_SECOND_DECISIONS:
            patterns = tuple((layout, pattern) for pattern in N2_SECOND_DECISIONS[layout])
            _, decision = pick(patterns, second_decisions, key + "/問2の判断")
            allocation["secondDecisionPattern"] = decision
        if level == "N2" and layout == "比較表・分岐図":
            allocation["flowOutcome"] = pick(tuple("PQRS"), routes, key + "/行先")
            allocation["flowPath"] = list(pick(BINARY_PATHS, paths, key + "/経路"))
        plans.append({"id": key, "level": level, "layout": layout, "topic": topic,
                      "answers": answers, "allocation": allocation})
    return plans


def text_length(value):
    without_ruby = re.sub(r"(?<=[一-龯々])（[ぁ-ゖァ-ヺー]+）", "", value)
    return len(re.sub(r"[\s|→✓×]", "", without_ruby))


def flow_text(node):
    if "outcome" in node:
        if not node["outcome"] or "branches" in node or "prompt" in node:
            raise ValueError("分岐の終点は候補・結果を一つ表示してください")
        return [node["outcome"], node.get("detail", "")]
    branches = node.get("branches", [])
    labels = [branch["label"] for branch in branches]
    if not node.get("prompt") or len(labels) < 2 or len(set(labels)) != len(labels) or not all(labels):
        raise ValueError("分岐に判定文と異なる二つ以上の経路を指定してください")
    return [node["prompt"], *(part for branch in branches for part in [branch["label"], *flow_text(branch["next"])])]


def block_text(block):
    kind = block["type"]
    if kind not in BLOCK_TYPES:
        raise ValueError(f"未対応の資料形式 {kind}")
    parts = [block.get("source", ""), block.get("title", "")]
    if kind == "table":
        table = block["table"]
        columns, rows = table["columns"], table["rows"]
        if len(columns) < 2 or len(rows) < 2 or not all(columns) or any(len(row) != len(columns) for row in rows):
            raise ValueError("表の列名と各行の列数を確認してください")
        parts.extend([table.get("caption", ""), *columns, *(cell for row in rows for cell in row)])
    if kind == "flow":
        parts.extend(flow_text(block["flow"]))
    if kind == "route":
        steps, edges = block["steps"], block.get("edges", [])
        if len(steps)<2 or (edges and len(edges) != len(steps)-1):
            raise ValueError("手順の段数と矢印の説明数が一致しません")
        parts.extend([*steps, *edges])
    for field in block.get("fields", []):
        parts.extend([field["label"], field["value"]])
    for badge in block.get("badges", []):
        parts.extend([badge.get("label", ""), badge["value"]])
    parts.extend([*block.get("lines", []), block.get("note", "")])
    return "\n".join(part for part in parts if part)


def scan_sources(figure):
    blocks = figure.get("blocks", [])
    ids = [block["id"] for block in blocks]
    if len(ids) < 3 or len(set(ids)) != len(ids) or not all(ids):
        raise ValueError("資料を空欄のない区画IDで三つ以上に分けてください")
    return {block["id"]: block_text(block) for block in blocks}


def condition_choices(condition):
    calc = condition.get("calculation")
    if calc is None:
        passed = condition["passes"]
        if not isinstance(passed, list) or any(type(i) is not int or not 0 <= i <= 3 for i in passed):
            raise ValueError("各条件で成立する肢を0～3の番号で記録してください")
        return set(passed)
    values = calc["values"]
    limit = calc["limit"]
    if len(values) != 4 or any(type(value) is not int for value in [*values, limit]):
        raise ValueError("四肢の数量・時刻・料金の再計算結果を整数で記録してください")
    return {i for i, value in enumerate(values) if COMPARE[calc["op"]](value, limit)}


def necessary_sources(conditions):
    masks = [(condition["source"], condition_choices(condition)) for condition in conditions]
    return sorted(source for source in {source for source, _ in masks} if len(set.intersection(
        set(range(4)), *(mask for origin, mask in masks if origin != source)
    )) > 1)


def table_prices(figure):
    for block in figure["blocks"]:
        table = block.get("table")
        if not table or table["columns"][0] != "候補":
            continue
        for column, label in enumerate(table["columns"][1:], 1):
            rows = [(row[0], re.fullmatch(r"([\d,]+)円", row[column])) for row in table["rows"]]
            if all(match for _, match in rows):
                yield block["id"], label, {key: int(match[1].replace(",", "")) for key, match in rows}


def price_pattern(figure, q):
    if q.get("searchProof", {}).get("operation") != "料金":
        return None
    choice = q["choices"][q["answerIndex"]]
    for _, _, amounts in table_prices(figure):
        candidates = [re.findall(r"(?<![A-Za-z])([A-D])(?![A-Za-z])", option) for option in q["choices"]]
        if all(len(row) == 1 for row in candidates):
            labels = [row[0] for row in candidates]
            if set(labels) == amounts.keys():
                return "最安" if amounts[labels[q["answerIndex"]]] == min(amounts.values()) else "条件付き"
        # 分割も選択肢として実際に比較させる。採用案は単枠でも分割でもよい。
        if any(re.search(r"[A-D](?:を|の)(?:二|2)枠", option) for option in q["choices"]) and (
            re.search(r"[A-D](?:を|の)(?:一|二|1|2)枠", choice)
            and ("分け" in q["q"] or any("分け" in option for option in q["choices"]))
        ):
            return "分割比較"
    return None


def flow_paths(node, path=()):
    if "outcome" in node:
        yield node["outcome"], path
        return
    for branch in node["branches"]:
        yield from flow_paths(branch["next"], (*path, branch["label"]))


def resolve_route(figure, q, *, required=False):
    declared = q["searchProof"].get("flowRoute")
    if not declared and not required:
        return None
    flows = {block["id"]: block["flow"] for block in figure["blocks"] if block["type"] == "flow"}
    if not declared or declared.get("source") not in flows:
        raise ValueError("分岐の設問では図の区画IDと正答の行先を記録してください")
    paths = list(flow_paths(flows[declared["source"]]))
    correct = declared.get("outcome")
    outcomes = [outcome for outcome, _ in paths]
    if len(set(outcomes)) != len(outcomes) or correct not in outcomes:
        raise ValueError("分岐図の行先は一意で、記録した行先が表示される必要があります")
    if not re.search(rf"(?<![A-Za-z]){re.escape(correct)}(?![A-Za-z])", q["choices"][q["answerIndex"]]):
        raise ValueError("分岐図の正答の行先と選択肢が一致しません")
    return correct, dict(paths)[correct]


def check_option_leaks(figure, q):
    """資料を読まず、表の語や金額の比較だけで肢が消えないかを見る。"""
    budget = re.search(r"([\d,]+)円(?:(?:を)?(?:上限|以内|以下|まで)|(?:が|の)?(?:予算))", q["q"])
    amounts = [re.search(r"([\d,]+)円(?![\d,])", choice) for choice in q["choices"]]
    if budget and sum(amount is not None for amount in amounts) >= 2:
        limit = int(budget[1].replace(",", ""))
        if any(int(amount[1].replace(",", "")) > limit for amount in amounts if amount):
            raise ValueError("設問の予算と肢の金額だけで消せる肢があります")
    answer = q["choices"][q["answerIndex"]]
    for block in figure["blocks"]:
        table = block.get("table")
        if not table:
            continue
        for row in table["rows"]:
            if row[0] not in answer:
                continue
            for cell in row[1:]:
                if (len(cell) >= 4 and cell in answer and cell in q["q"] and
                    sum(cell in option for option in q["choices"]) == 1 and
                    not re.fullmatch(r"[\d,.]+\s*(円|センチ|キロ|時|分|人|台|個)", cell)):
                    raise ValueError("正答の肢だけに表の条件を言い写しています")


def inferred_choice_parts(choices):
    """句読点と繰り返しのある表記から、二つの判断を組み合わせた肢を拾う。"""
    split = [[part.strip() for part in re.split(r"[、・／]", choice.rstrip("。"))] for choice in choices]
    return split if all(len(row) == 2 for row in split) else []


def combination_type(choices, parts):
    parts = parts or inferred_choice_parts(choices)
    if len(parts) != 4 or any(len(row) != 2 for row in parts):
        return None
    first, second = (set(axis) for axis in zip(*parts))
    if len(first) != 2 or len(second) != 2 or len({tuple(row) for row in parts}) != 4:
        return None
    if (all(DEADLINE.search(part) for part in first) and all(METHOD.search(part) for part in second)
        or all(DEADLINE.search(part) for part in second) and all(METHOD.search(part) for part in first)):
        return "期限×手段・場所"
    return "2×2"


def number_of_matching_axes(parts):
    """四肢のうち、一肢だけに別の手順を置く場合も総当たりに近い形として拾う。"""
    if len(parts) != 4 or any(len(row) != 2 for row in parts):
        return 0
    for ignored in range(4):
        three = [tuple(row) for i, row in enumerate(parts) if i != ignored]
        if len(set(three)) == 3 and all(len(set(axis)) == 2 for axis in zip(*three)):
            return 3
    return 0


def majority_cue(choices, parts, answer):
    if not parts:
        parts = inferred_choice_parts(choices)
        if not parts:
            return False
    if len(parts) != 4 or not parts[0] or any(len(row) != len(parts[0]) for row in parts):
        raise ValueError("組合せ型の肢は同じ個数の部品に分けてください")
    if any(part not in choice or not part for choice, row in zip(choices, parts) for part in row):
        raise ValueError("組合せの部品は実際の選択肢から引用してください")
    rankings = [Counter(axis) for axis in zip(*parts)]
    distinct = [i for i, counter in enumerate(rankings) if len(counter) > 1]
    if not distinct:
        return False
    strict = [i for i in distinct if rankings[i].most_common(2)[0][1] > rankings[i].most_common(2)[1][1]]
    winners = {i for i, row in enumerate(parts)
               if all(row[j] == rankings[j].most_common(1)[0][0] for j in strict)}
    return bool(strict) and winners == {answer}


def verify_item(item, plan=None, *, pilot=False):
    level = item["level"]
    prefix = problem_prefix(level, "joho")
    if not pilot and (not re.fullmatch(re.escape(prefix) + r"(?!0000)[0-9]{4}", canonical_problem_id(item["id"]))
                      or (plan and plan["level"] != level)):
        raise ValueError("素材の級と大問IDが一致しません")
    figure = item["figure"]
    sources = scan_sources(figure)
    material = "\n".join([figure.get("header", ""), figure.get("intro", ""), *sources.values(),
                           *figure.get("notes", []), figure.get("footer", "")])
    chars = text_length(material)
    low, high = LEVELS[level]
    if not low <= chars <= high:
        raise ValueError(f"資料{chars}字（{level}の目安{low}～{high}字）")
    if plan and plan.get("allocation") and level == "N1" and chars < 710:
        raise ValueError(f"資料{chars}字。新規のN1は710字以上を目安にしてください")
    if len(item["questions"]) != 2:
        raise ValueError("情報検索は一つの資料につき小問二つです")
    if "抽選結果" in material and not re.search(r"(?:場合|とき|超えると)[^。\n]{0,60}抽選(?:で|を|する)", material):
        raise ValueError("抽選結果を掲載する場合は、抽選を行う条件を示してください")
    if plan and any(item.get("searchDesign", {}).get(k) != plan[k] for k in ("layout", "topic")):
        raise ValueError("資料の構成と場面が事前配分と一致しません")
    if plan and plan["layout"] == "比較表・分岐図" and not {"table", "flow"} <= {b["type"] for b in figure["blocks"]}:
        raise ValueError("比較表と条件分岐の両方を表示してください")
    if plan and ("表" in plan["layout"] or plan["layout"] in ("比較資料", "日程掲示")) and not any(
        block["type"] == "table" for block in figure["blocks"]
    ):
        raise ValueError("予約した資料構成に必要な表を表示してください")
    operations = set()
    audits = []
    allocation = plan.get("allocation") if plan else None
    for number, q in enumerate(item["questions"], 1):
        if q["id"] != f"{item['id']}-q{number}":
            raise ValueError(f"問{number}の小問IDが素材と一致しません")
        options, idx = q["choices"], q["answerIndex"]
        if len(options) != 4 or len(set(options)) != 4 or not all(options) or type(idx) is not int or idx not in range(4):
            raise ValueError(f"問{number}は異なる四肢と正答番号が必要です")
        if plan and idx != plan["answers"][number - 1]:
            raise ValueError(f"問{number}の正答位置が事前配分と一致しません")
        lens = [text_length(c) for c in options]
        if REPRESENTATIVE.search(q["q"]) and not NAMED_ROLE.search(q["q"]):
            raise ValueError(f"問{number}で手続きを代わりに行う人の立場を明示してください")
        if level == "N1" and (not 15 <= text_length(q["q"]) <= 75 or max(lens) > 34 or min(lens) < 10):
            raise ValueError(f"問{number}の設問または選択肢を短い文にそろえてください")
        if lens[idx] == max(lens) and lens.count(lens[idx]) == 1 and (level == "N1" or not pilot):
            raise ValueError(f"問{number}は正答だけが最長です")
        if len(q["notes"]) != 4 or any(not note.strip() for note in q["notes"]):
            raise ValueError(f"問{number}で四肢それぞれの根拠を説明してください")
        source_ids = q["evidenceBlocks"]
        if not source_ids or not q["evidence"] or not all(q["evidence"]) or not set(source_ids) <= sources.keys() or not all(
            any(quote in sources[source] for source in source_ids) for quote in q["evidence"]
        ):
            raise ValueError(f"問{number}の根拠と参照先が資料の表示と一致しません")
        if pilot:
            continue
        proof = q["searchProof"]
        if allocation:
            if proof.get("format") != allocation["formats"][number - 1]:
                raise ValueError(f"問{number}の選択肢の型が事前配分と一致しません")
            if allocation["exceptionQuestion"] == number - 1 and proof["operation"] != "例外":
                raise ValueError(f"問{number}は例外規定の判断を割り付けています")
            if number == 1 and allocation.get("decisionPattern") and proof.get("decisionPattern") != allocation["decisionPattern"]:
                raise ValueError(f"問{number}の判断の手順が事前配分と一致しません")
            if number == 2 and allocation.get("secondDecisionPattern") and proof.get("decisionPattern") != allocation["secondDecisionPattern"]:
                raise ValueError(f"問{number}の判断の手順が事前配分と一致しません")
        if any(PERSON_NAME.search(value) for value in (q["q"], *options)):
            raise ValueError(f"問{number}の個人名を役割名に変更してください")
        check_option_leaks(figure, q)
        operation = proof["operation"]
        if operation not in OPERATIONS or operation in operations:
            raise ValueError("二つの設問で別の判断を問うてください")
        operations.add(operation)
        parts = proof.get("choiceParts", [])
        combination = combination_type(options, parts)
        if allocation and level == "N1":
            if proof["format"] == "組合せ" and not parts:
                raise ValueError(f"問{number}の選択肢は組合せの部品を記録してください")
            if combination and proof["format"] != "組合せ":
                raise ValueError(f"問{number}は2×2の組合せです。配分した型で作り直してください")
        if majority_cue(options, parts, idx):
            raise ValueError(f"問{number}は選択肢の部品の多数決だけで答えられます")
        labels = set(proof.get("candidateLabels", []))
        for block in figure["blocks"]:
            table = block.get("table")
            if table and table["columns"][0] in ("コース", "枠", "記号", "候補", "プラン"):
                labels.update(str(row[0]) for row in table["rows"] if len(str(row[0])) >= 3)
        if any(word in q["q"] and sum(word in option for option in options) == 1 and word in options[idx]
               for word in labels):
            raise ValueError(f"問{number}は設問の語と候補名を照合するだけで答えられます")
        conditions = proof["conditions"]
        masks = []
        for condition in conditions:
            source, quote = condition["source"], condition["quote"]
            if source not in source_ids or not quote or quote not in sources[source]:
                raise ValueError(f"問{number}の判定条件を、その区画から引用してください")
            terms = condition.get("triggerTerms", [])
            if not isinstance(terms, list) or any(not isinstance(term, str) or not term for term in terms):
                raise ValueError(f"問{number}の適用条件は語句の一覧で記録してください")
            if any(term not in q["q"] for term in terms):
                raise ValueError(f"問{number}で例外や加工を適用する条件を設問に明記してください")
            masks.append(condition_choices(condition))
        if len(masks) < 2 or len(set.intersection(set(range(4)), *masks)) != 1:
            raise ValueError(f"問{number}は資料の複数条件で一つの肢に決まるようにしてください")
        found, = set.intersection(set(range(4)), *masks)
        if found != idx:
            raise ValueError(f"問{number}の条件照合と正答番号が一致しません")
        if sum(len(mask) < 4 for mask in masks) < 2:
            raise ValueError(f"問{number}では決め手を複数の条件に分けてください")
        missing_sources = necessary_sources(conditions)
        pricing = price_pattern(figure, q)
        route = resolve_route(figure, q, required=bool(allocation and number == 2 and "flowOutcome" in allocation))
        if allocation:
            if len(missing_sources) < allocation["minimumSources"][number - 1]:
                raise ValueError(f"問{number}は必要区画を一つずつ隠し、他の資料だけでは答えが決まらない設問にしてください")
            if number == 1 and "pricePattern" in allocation and pricing != allocation["pricePattern"]:
                raise ValueError(f"問{number}の料金判断が事前配分と一致しません")
            if number == 2 and "flowOutcome" in allocation and (
                route[0] != allocation["flowOutcome"] or list(route[1]) != allocation["flowPath"]
            ):
                raise ValueError(f"問{number}の分岐図の行先または通過経路が事前配分と一致しません")
        audits.append({"question": number, "solved": found + 1, "sources": len(set(source_ids)),
                       "necessarySources": missing_sources, "operation": operation,
                       "format": proof.get("format"), "pricePattern": pricing, "flowRoute": route,
                       "combination": combination, "decisionPattern": proof.get("decisionPattern"),
                       "nearCombination": not combination and number_of_matching_axes(parts or inferred_choice_parts(options)) == 3,
                       "promptChars": text_length(q["q"]), "optionChars": lens})
    return chars, audits


def validate(items, plans):
    by_id = {p["id"]: p for p in plans}
    ids = [item["id"] for item in items]
    if len(ids) != len(set(ids)) or set(ids) != by_id.keys():
        raise ValueError("事前配分と完成原稿のID・件数が一致しません")
    if len({item["title"] for item in items}) != len(ids):
        raise ValueError("同じ場面の資料が複数あります")
    output = []
    previous = []
    sentences = {}
    for item in items:
        try:
            chars, audits = verify_item(item, by_id[item["id"]])
            text = "".join(scan_sources(item["figure"]).values())
            for clause in set(re.split("[。\n]", text)):
                if len(clause) >= 25:
                    sentences.setdefault((item["level"], clause), []).append(item["id"])
            for level, key, earlier in previous:
                if item["level"] == level and SequenceMatcher(None, earlier, text, autojunk=False).ratio() >= 0.82:
                    raise ValueError(f"{key}と資料の文章が近すぎます。名称や数字以外の内容を作り直してください")
            previous.append((item["level"], item["id"], text))
        except (KeyError, ValueError, TypeError) as error:
            raise ValueError(f"{item['id']} {error}") from error
        output.append({"id": item["id"], "資料字数": chars, "照合": audits})
    for level in LEVELS:
        questions = [q for result in output if by_id[result["id"]]["level"] == level for q in result["照合"]]
        pricing = Counter(q["pricePattern"] for q in questions if q["pricePattern"])
        paths = Counter(q["flowRoute"][1] for q in questions if q["flowRoute"])
        if sum(pricing.values()) >= 4 and pricing["最安"] * 2 > sum(pricing.values()):
            print(f"注意 {level} 表の最安が正答に集中しています: {dict(pricing)}", file=sys.stderr)
        if sum(paths.values()) >= 4 and max(paths.values()) * 2 > sum(paths.values()):
            print(f"注意 {level} 同じ経路が過半数です: {dict(paths)}", file=sys.stderr)
        if len(questions) >= 8 and sum(len(q["necessarySources"]) >= 2 for q in questions) * 2 < len(questions):
            print(f"注意 {level} 二区画以上が必要な設問が半数未満です", file=sys.stderr)
        if level == "N1" and len(questions) >= 8:
            for number in (1, 2):
                slot = [q for q in questions if q["question"] == number]
                if sum(bool(q["combination"]) for q in slot) * 2 > len(slot):
                    print(f"注意 N1 問{number}で2×2の組合せが過半数です", file=sys.stderr)
            if sum(q["combination"] == "期限×手段・場所" for q in questions) * 10 > len(questions):
                print("注意 N1 期限と手段・場所を組み合わせる設問が1割を超えました", file=sys.stderr)
        if level == "N1":
            for result in output:
                if by_id[result["id"]]["level"] != level:
                    continue
                if all(q["combination"] for q in result["照合"]):
                    print(f"注意 {result['id']} で2×2の組合せが続いています", file=sys.stderr)
                for q in result["照合"]:
                    if q["promptChars"] > 40:
                        print(f"注意 {result['id']} 問{q['question']} {q['promptChars']}字。判断に使わない前置きを確認してください",
                              file=sys.stderr)
                    if max(q["optionChars"]) > 25:
                        print(f"注意 {result['id']} 問{q['question']} は25字を超える肢があります", file=sys.stderr)
        for result in output:
            if by_id[result["id"]]["level"] != level:
                continue
            for q in result["照合"]:
                sizes = q["optionChars"]
                correct = sizes[q["solved"] - 1]
                if sorted(sizes)[1] - correct >= 4:
                    print(f"注意 {result['id']} 問{q['question']} の正答だけが4字以上短いです", file=sys.stderr)
                if level == "N2" and max(sizes) <= 9:
                    print(f"注意 {result['id']} 問{q['question']} の肢に手順や候補を具体的に記してください", file=sys.stderr)
        if level == "N2":
            for layout in N2_DECISION_PATTERNS:
                decisions = Counter(result["照合"][0]["decisionPattern"] for result in output
                                    if by_id[result["id"]]["layout"] == layout)
                decisions.pop(None, None)
                if sum(decisions.values()) >= 4 and max(decisions.values()) * 2 > sum(decisions.values()):
                    print(f"注意 N2 {layout}の問1で同じ判断手順が過半数です: {dict(decisions)}", file=sys.stderr)
    for (_, clause), row_ids in sentences.items():
        if len(row_ids) >= 3:
            print(f"注意 {', '.join(row_ids)} で資料の同じ文が出ています: {clause}", file=sys.stderr)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    plan = sub.add_parser("plan")
    plan.add_argument("--count", type=int, required=True)
    plan.add_argument("--out", type=Path, required=True)
    pilot = sub.add_parser("pilot")
    pilot.add_argument("--file", type=Path, default=HERE/"情報検索_N1N2_試作.json")
    blind = sub.add_parser("blind")
    blind.add_argument("--file", type=Path, required=True)
    for action in ("check", "register"):
        cmd = sub.add_parser(action)
        cmd.add_argument("--plan", type=Path, required=True)
        cmd.add_argument("--file", type=Path, required=True)
    args = parser.parse_args()
    if args.action == "plan":
        plans = [p for level in LEVELS for p in allocate(level, read(bank_path(level))["items"], args.count)]
        with args.out.open("x", encoding="utf-8") as file:
            json.dump(plans, file, ensure_ascii=False, indent=2)
        print(f"{len(plans)}素材を事前配分しました")
        return
    items = read(args.file)["items"]
    if args.action == "blind":
        for item in items:
            print(json.dumps({"id": item["id"], "level": item["level"], "body": item["body"], "figure": item["figure"],
                              "questions": [{key: q[key] for key in ("id", "q", "choices")} for q in item["questions"]]},
                             ensure_ascii=False))
        return
    if args.action == "pilot":
        for item in items:
            chars, _ = verify_item(item, pilot=True)
            print(item["id"], chars, "字・2問を確認")
        return
    for item in items:
        item["id"] = canonical_problem_id(item["id"])
        for question in item["questions"]:
            question["id"] = canonical_problem_id(question["id"])
    plans = read(args.plan)
    for plan in plans:
        plan["id"] = canonical_problem_id(plan["id"])
    checks = validate(items, plans)
    if args.action == "register":
        docs = {}
        for level in LEVELS:
            path = bank_path(level)
            doc = read(path)
            existing = {item["id"]: item for item in doc["items"]}
            new = [item for item in items if item["level"] == level]
            if any(item["id"] in existing and item != existing[item["id"]] for item in new):
                raise ValueError(f"{level} 事前配分後に同じIDが正本に登録されました")
            docs[path] = {**doc, "items": list((existing | {item["id"]: item for item in new}).values())}
        for path, doc in docs.items():
            save(path, doc)
    print(json.dumps(checks, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
