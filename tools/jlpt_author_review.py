"""A second, answer-blind pass for N1/N2 reading and listening drafts."""
from hashlib import sha256
import json
import os
from random import Random
import re
import subprocess


RECORD = "blindReview"
VERSION = 1
MAX_ATTEMPTS = 3


def requires_review(identifier):
    match = re.fullmatch(r"(N[12])-(L?\d+)[a-z]*", identifier)
    if not match:
        return False
    level, form = match.groups()
    return form in ("L1", "L2", "L3", "L4", "L5") or form in (
        ("8", "9", "10", "11", "12") if level == "N1" else ("10", "11", "12", "13")
    )


def reviewer_command(option, writer=None):
    configured = option or os.environ.get("JLPT_REVIEWER_COMMAND")
    if configured:
        try:
            command = json.loads(configured)
        except ValueError as exc:
            raise ValueError("--reviewer はコマンドと引数のJSON配列で指定してください") from exc
        if not isinstance(command, list) or not command or not all(isinstance(arg, str) and arg for arg in command):
            raise ValueError("--reviewer は空でない文字列のJSON配列で指定してください")
        return command
    if writer:
        return writer
    raise ValueError("読解・聴解の校閲を実行するコマンドを --reviewer または JLPT_REVIEWER_COMMAND に設定してください")


def ask(command, prompt):
    try:
        output = subprocess.run(command, input=prompt, capture_output=True, encoding="utf-8",
                                check=True, timeout=600).stdout
    except subprocess.SubprocessError as exc:
        raise ValueError(f"作問・校閲コマンドが完了しませんでした（{type(exc).__name__}）") from exc
    try:
        return json.loads(output.lstrip("\ufeff"))
    except ValueError as exc:
        raise ValueError("作問・校閲コマンドは前置きのないJSONを返してください") from exc


def candidate_digest(block):
    data = {key: value for key, value in block.items() if key != RECORD}
    return sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def review_packet(block):
    """Only candidate-visible text is sent. Indices are mapped back in Python."""
    packets, permutations = [], []
    for number, question in enumerate(block["questions"], 1):
        choices = question["choices"]
        order = list(range(1, len(choices) + 1))
        seed = sha256(f"{block['body']}\n{question['stem']}\n{number}".encode()).digest()
        Random(seed).shuffle(order)
        permutations.append(order)
        packets.append({"問": number, "設問": question["stem"], "選択肢": [choices[i-1] for i in order]})
    return {"本文・台本": block["body"], "小問": packets}, permutations


def quotes_in(quotes, text):
    return (isinstance(quotes, list) and bool(quotes) and
            all(isinstance(value, str) and len(value.strip()) >= 4 and value in text for value in quotes))


def prose(value):
    return isinstance(value, str) and bool(value.strip())


def check_solution(block, visible, orders, result):
    problems, evidence, focuses = [], [], {}
    if not isinstance(result, list) or len(result) != len(orders):
        return ["独立校閲の回答数が小問数と一致しません"], []
    for i, (question, order, row) in enumerate(zip(block["questions"], orders, result, strict=True), 1):
        prefix = f"独立校閲 問{i}"
        if not isinstance(row, dict) or type(row.get("問")) is not int or row["問"] != i:
            problems.append(f"{prefix} 問番号と回答形式を確認してください")
            continue
        number = row.get("選んだ肢")
        if type(number) is not int or not 1 <= number <= len(order):
            problems.append(f"{prefix} 正答を一つ選べません。{row.get('指摘') or '設問と選択肢を見直してください'}")
            continue
        chosen = order[number - 1]
        if chosen != question["answer"]:
            problems.append(f"{prefix} 原順{chosen}番が選ばれ、執筆側の答えと一致しません。{row.get('指摘') or ''}")
        if prose(row.get("指摘")):
            problems.append(f"{prefix} {row['指摘']}")
        if not quotes_in(row.get("根拠"), visible):
            problems.append(f"{prefix} 正答を支持する原文の引用がありません")
        focus = re.sub(r"[\W_]+", "", row.get("判断軸", "")) if prose(row.get("判断軸")) else ""
        if not focus:
            problems.append(f"{prefix} 何を判断したかを記録してください")
        elif focus in focuses:
            problems.append(f"{prefix} 問{focuses[focus]}と同じ判断です")
        else:
            focuses[focus] = i
        wrong = row.get("誤答")
        expected = {str(index) for index in range(1, len(order) + 1) if index != number}
        if not isinstance(wrong, dict) or set(wrong) != expected:
            problems.append(f"{prefix} 選ばなかった全肢について排除理由を照合してください")
        else:
            for index, proof in wrong.items():
                if (not isinstance(proof, dict) or not quotes_in(proof.get("引用"), visible)
                        or not prose(proof.get("理由"))):
                    problems.append(f"{prefix} 原順{order[int(index)-1]}番を排除する原文と理由が必要です")
        evidence.append({"問": i, "選んだ肢": chosen, "根拠": row.get("根拠"), "判断軸": row.get("判断軸"),
                         "誤答": {str(order[int(n)-1]): wrong[n] for n in expected} if isinstance(wrong, dict)
                         and expected <= wrong.keys() else {}})
    return problems, evidence


def review(block, command):
    packet, orders = review_packet(block)
    dialogue_instruction = ()
    listening_instruction = ()
    if "-L" in block["id"]:
        # The spoken section is the evidence. The introduction may describe the setting.
        visible = "\n".join(line for line in block["body"].splitlines() if not line.startswith("案内："))
        listening_instruction = (
            "短い肢にした結果、「最初に」「全員」「一部」「担当者」などの範囲や順序が曖昧になり、"
            "別の肢も同じ行動を表していないか確かめてください。即時応答は、直接の返事だけでなく、"
            "丁寧な訂正・婉曲な返事・引き継ぎの一手として自然に成立する別肢も検討してください。",
        )
        if block.get("話し言葉配分", {}).get("対話"):
            dialogue_instruction = (
                "会話の短い発話が直前の発言に応じているか、会話を前に進めるかも読んでください。"
                "相づちの水増し、説明の朗読になっている箇所、最後の確認の一言だけで解ける箇所は「指摘」に書いてください。",
            )
    else:
        visible = block["body"]
    result = ask(command, "\n".join((
        "JLPTの原稿を受験者として解く独立校閲です。正答表や執筆側の説明はありません。",
        "文面・発話から一意に成立する肢を選んでください。成立する別解、根拠不足、場面にない前提、"
        "本文を使わずに解ける手掛かり、複数問で同じ判断を問う箇所は必ず「指摘」に書いてください。",
        *listening_instruction,
        *dialogue_instruction,
        "決められないときは「選んだ肢」をnullにします。理由を埋めるための推測は避けてください。",
        "選んだ肢と誤答の根拠は意味を判断できる長さ（4字以上）の連続した原文を引用します。"
        "案内、設問、選択肢は引用元に含めません。",
        "回答の番号はこの一覧での位置です。肢の文中の数字や、物品・施設に付いた番号とは区別してください。",
        '小問順にJSON配列だけを返してください。各要素は {"問":1,"選んだ肢":2,"根拠":["原文"],'
        '"判断軸":"判断した論点","誤答":{"1":{"引用":["原文"],"理由":"支持されない理由"}},"指摘":""}。'
        "誤答は番号をキーに、選ばなかった全肢を入れてください。",
        json.dumps(packet, ensure_ascii=False),
    )))
    problems, evidence = check_solution(block, visible, orders, result)
    tail_review = None
    index = len(orders) - 1
    question, order = block["questions"][index], orders[index]
    proof = question.get("readingReview") or {}
    if isinstance(proof, dict) and "最終段落で残る肢" in proof and not problems:
        last = [p for p in block["body"].splitlines() if p.strip()][-1]
        partial = {"最終段落": last, "小問": packet["小問"][index]}
        verdict = ask(command, "\n".join((
            "読解問題を最終段落だけで検査します。元の本文・正答は知りません。",
            "この段落だけで明確に排除できない肢をすべて挙げ、その理由を説明してください。",
            'JSONのみ {"残る肢":[1,2],"理由":"段落に書かれたことと足りない情報"}',
            json.dumps(partial, ensure_ascii=False),
        )))
        candidates = verdict.get("残る肢") if isinstance(verdict, dict) else None
        remaining = set()
        if isinstance(candidates, list) and all(type(n) is int and 1 <= n <= len(order) for n in candidates):
            remaining = {order[n-1] for n in candidates}
        authored = proof["最終段落で残る肢"]
        if (not isinstance(verdict, dict) or not prose(verdict.get("理由")) or question["answer"] not in remaining
                or not isinstance(authored, list) or len(remaining & {n for n in authored if type(n) is int}) < 2):
            problems.append(f"独立校閲 問{index+1} 最終段落だけで残る肢を見直してください。"
                            f"{verdict.get('理由', '') if isinstance(verdict, dict) else ''}")
        else:
            tail_review = {"問": index + 1, "残る肢": sorted(remaining), "理由": verdict["理由"]}
    if problems:
        raise ValueError(f"{block['id']}\n" + "\n".join(problems))
    return {"version": VERSION, "問題指紋": candidate_digest(block), "回答": evidence, "最終段落": tail_review}
