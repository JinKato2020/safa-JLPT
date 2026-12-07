from collections import Counter
from copy import deepcopy
import unittest

import jlpt_info_search as search
from problem_ids import canonical_problem_id


class InfoSearchTests(unittest.TestCase):
    def test_balanced_plans_extend_existing_ids(self):
        existing = [{"id": "N1-13", "questions": [{"answerIndex": 0}, {"answerIndex": 1}]}]
        plan = search.allocate("N1", existing, 20)
        self.assertEqual(len({p["id"] for p in plan}), 20)
        self.assertEqual([p["id"] for p in plan], [f"N1-D-J-{i:04d}" for i in range(2, 22)])
        self.assertEqual(set(Counter(p["layout"] for p in plan).values()), {4})
        self.assertEqual(set(Counter(p["topic"] for p in plan).values()), {4})
        self.assertTrue(all(max(p["allocation"]["minimumSources"]) >= 2 for p in plan))

    def test_n2_price_and_flow_are_preallocated_from_the_bank(self):
        rows = search.read(search.bank_path("N2"))["items"]
        new = search.allocate("N2", rows, 40)
        routes = Counter(p["allocation"]["flowOutcome"] for p in new if "flowOutcome" in p["allocation"])
        self.assertEqual(routes, Counter(dict.fromkeys("PQRS", 2)))
        paths = Counter(tuple(p["allocation"]["flowPath"]) for p in new if "flowPath" in p["allocation"])
        self.assertEqual(paths, Counter(dict.fromkeys(search.BINARY_PATHS, 2)))
        prices = {p["allocation"]["pricePattern"] for p in new if "pricePattern" in p["allocation"]}
        self.assertEqual(prices, set(search.PRICE_PATTERNS))

    def test_majority_cue(self):
        self.assertTrue(search.majority_cue(["甲、早い、東", "乙、早い、東", "甲、遅い、東", "甲、早い、西"],
            [["甲","早い","東"],["乙","早い","東"],["甲","遅い","東"],["甲","早い","西"]], 0))
        self.assertFalse(search.majority_cue(["甲、東", "乙、東", "甲、西", "乙、西"], [], 0))

    def test_combination_does_not_depend_on_a_format_label(self):
        self.assertEqual(search.combination_type([
            "前日までに、窓口へ出す。", "前日までに、電話で連絡する。",
            "当日に、窓口へ出す。", "当日に、電話で連絡する。",
        ], []), "期限×手段・場所")
        self.assertIsNone(search.combination_type([
            "前日までに、窓口へ出す。", "前日までに、電話で連絡する。",
            "当日に、窓口へ出す。", "予約票の番号を受付に示す。",
        ], []))

    def test_prompt_must_include_the_fact_that_triggers_a_rule(self):
        items = search.read(search.bank_path("N2"))["items"]
        original = next(item for item in items if item["id"] == canonical_problem_id("N2-14m"))
        altered = deepcopy(original)
        altered["questions"][0]["q"] = altered["questions"][0]["q"].replace("雨具", "上着")
        with self.assertRaisesRegex(ValueError, "適用する条件を設問に明記"):
            search.verify_item(altered)

    def test_text_only_budget_cue_is_rejected(self):
        question = {
            "q": "追加料を4,200円以内にしたい。適した予約はどれか。",
            "choices": ["甲館で3,000円。", "乙館で4,000円。", "乙館で6,000円。", "丙館で4,400円。"],
            "answerIndex": 1,
        }
        with self.assertRaisesRegex(ValueError, "予算と肢の金額"):
            search.check_option_leaks({"blocks": []}, question)

    def test_revision_does_not_allow_a_distractor_to_be_rescued(self):
        n2 = next(item for item in search.read(search.bank_path("N2"))["items"] if item["id"] == canonical_problem_id("N2-14r"))
        fees = {row[0]: int(row[1].removesuffix("円")) for row in n2["figure"]["blocks"][1]["table"]["rows"]}
        self.assertIn("候補Aを一枚の伝票で三件以上", search.scan_sources(n2["figure"])["s2"])
        options = [(1, 2, 0, 7), (0, 0, 0, 10), (3, 0, 7, 0), (3, 0, 0, 7)]
        totals = [sum(fees[c] * count for c, count in zip("ABCD", counts))
                  - (fees["A"] if counts[0] >= 3 else 0) for counts in options]
        self.assertEqual(totals, n2["questions"][0]["searchProof"]["conditions"][2]["calculation"]["values"])
        self.assertGreater(totals[0], 1400)
        self.assertLessEqual(totals[3], 1400)

        n1 = next(item for item in search.read(search.bank_path("N1"))["items"] if item["id"] == canonical_problem_id("N1-13z"))
        altered = deepcopy(n1)
        altered["questions"][0]["q"] = altered["questions"][0]["q"].replace("刷り直さずに", "")
        with self.assertRaisesRegex(ValueError, "適用する条件を設問に明記"):
            search.verify_item(altered)

    def test_incomplete_flow_and_bad_condition_are_rejected(self):
        with self.assertRaises(ValueError):
            search.flow_text({"prompt": "用紙はありますか", "branches": [{"label": "はい", "next": {"outcome": "甲"}}]})
        self.assertEqual(search.condition_choices({"calculation": {"op": "<=", "values": [300, 500, 501, 400], "limit": 500}}), {0, 1, 3})

    def test_structured_content_contains_twenty_verified_sets_per_level(self):
        for level in search.LEVELS:
            rows = [row for row in search.read(search.bank_path(level))["items"] if "searchDesign" in row]
            self.assertGreaterEqual(len(rows), 20)
            for row in rows:
                self.assertEqual(len(search.verify_item(row)[1]), 2, row["id"])

    def test_pilot_regressions(self):
        path = search.HERE / "情報検索_N1N2_試作.json"
        if not path.is_file():
            self.skipTest("作業フォルダに試作資料がありません")
        n1 = next(item for item in search.read(path)["items"] if item["level"] == "N1")
        search.verify_item(n1, pilot=True)
        elongated = deepcopy(n1)
        q = elongated["questions"][0]
        q["choices"][q["answerIndex"]] = "一台を移し、届出の二か所で見守って測る。"
        with self.assertRaisesRegex(ValueError, "最長"):
            search.verify_item(elongated, pilot=True)
        ambiguous = deepcopy(n1)
        ambiguous["questions"][1]["q"] = "最終日に故障を伝えた。代理返却に必要な書類と期限は。"
        with self.assertRaisesRegex(ValueError, "立場"):
            search.verify_item(ambiguous, pilot=True)

    def test_reviewed_bank_rates_and_failure_cases(self):
        for level in search.LEVELS:
            cohort = [row for row in search.read(search.bank_path(level))["items"] if "searchDesign" in row][:20]
            audits = [search.verify_item(row)[1] for row in cohort]
            self.assertTrue(all(any(len(q["necessarySources"]) >= 2 for q in pairs) for pairs in audits))
            if level != "N2":
                self.assertLessEqual(sum(bool(pairs[1]["combination"]) for pairs in audits), 10)
                self.assertLessEqual(sum(q["combination"] == "期限×手段・場所" for pairs in audits for q in pairs), 4)
                continue
            prices = Counter(q["pricePattern"] for pairs in audits for q in pairs if q["pricePattern"])
            self.assertEqual(prices, {"最安": 2, "条件付き": 5, "分割比較": 1})
            routes = {q["flowRoute"][0] for pairs in audits for q in pairs if q["flowRoute"]}
            self.assertEqual(routes, set("PQRS"))
            j = deepcopy(next(row for row in cohort if row["id"] == canonical_problem_id("N2-14j")))
            j["questions"][1]["searchProof"]["flowRoute"]["outcome"] = "Q"
            with self.assertRaisesRegex(ValueError, "行先と選択肢"):
                search.verify_item(j)

    def test_repeated_or_redundant_sources_do_not_count(self):
        conditions = [
            {"source": "table", "passes": [0, 1]},
            {"source": "rule", "passes": [0, 2]},
            {"source": "notice", "passes": [0, 1, 2]},
        ]
        self.assertEqual(search.necessary_sources(conditions), ["rule", "table"])
        conditions.append({"source": "other", "passes": [0]})
        self.assertEqual(search.necessary_sources(conditions), [])
