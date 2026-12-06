import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import jlpt_author_review as author


class BlindReviewTest(unittest.TestCase):
    def setUp(self):
        self.block = {
            "id": "N2-13xx",
            "scene": "執筆工程のメモ",
            "body": "広い会場は車いすでは入口を使えない。\n係は移動しやすい場所に集まることを提案した。",
            "questions": [{
                "stem": "どうするとよいか。",
                "choices": ["別の会場を探す。", "広い会場に集まる。", "会を取りやめる。", "係は参加しない。"],
                "answer": 1,
                "notes": ["正答表の説明"],
                "readingReview": {"最終段落で残る肢": [1, 2]},
            }],
        }
        self.packet, (self.order,) = author.review_packet(self.block)

    def solution(self, chosen=1, issue=""):
        displayed = self.order.index(chosen) + 1
        return [{"問": 1, "選んだ肢": displayed, "判断軸": "会場の入場条件",
                 "根拠": ["車いすでは入口を使えない"],
                 "誤答": {str(n): {"引用": ["移動しやすい場所に集まる"], "理由": "移動条件と違う"}
                          for n in range(1, 5) if n != displayed}, "指摘": issue}]

    def test_fresh_calls_cover_full_and_last_paragraph(self):
        remaining = [self.order.index(n) + 1 for n in (1, 2)]
        with patch.object(author, "ask", side_effect=[self.solution(), {"残る肢": remaining, "理由": "場所が未指定"}]) as ask:
            result = author.review(self.block, ["fixture"])
        prompts = [call.args[1] for call in ask.call_args_list]
        self.assertEqual(len(prompts), 2)
        self.assertNotIn("車いす", prompts[1])
        self.assertNotIn("執筆工程のメモ", prompts[0])
        self.assertNotIn("正答表の説明", prompts[0])
        self.assertNotIn('"answer"', prompts[0])
        self.assertEqual(result["回答"][0]["選んだ肢"], 1)
        self.assertEqual(result["最終段落"]["残る肢"], [1, 2])

    def test_visible_only_or_ambiguous_answer_rejects(self):
        with patch.object(author, "ask", return_value=self.solution(2, "1番も成り立ちます")) as ask:
            with self.assertRaisesRegex(ValueError, "一致しません"):
                author.review(self.block, ["fixture"])
        ask.assert_called_once()

    def test_listening_review_checks_dialogue_without_disclosing_the_assignment(self):
        self.block["id"] = "N2-L2xx"
        self.block["話し言葉配分"] = {"対話": True, "決め手の発話": 4}
        del self.block["questions"][0]["readingReview"]
        with patch.object(author, "ask", return_value=self.solution(1, "終盤の確認だけで答えが分かる")) as ask:
            with self.assertRaisesRegex(ValueError, "終盤の確認だけで答えが分かる"):
                author.review(self.block, ["fixture"])
        self.assertIn("相づちの水増し", ask.call_args.args[1])
        self.assertNotIn("決め手の発話", ask.call_args.args[1])

    def test_last_paragraph_that_gives_away_answer_rejects(self):
        only_correct = [self.order.index(1) + 1]
        with patch.object(author, "ask", side_effect=[self.solution(), {"残る肢": only_correct, "理由": "条件がすべてある"}]):
            with self.assertRaisesRegex(ValueError, "最終段落"):
                author.review(self.block, ["fixture"])

    def test_quote_and_all_distractors_must_be_checked(self):
        result = self.solution()
        result[0]["根拠"] = ["本文に存在しない"]
        result[0]["誤答"] = {}
        issues, _ = author.check_solution(self.block, self.block["body"], [self.order], result)
        self.assertEqual(len(issues), 2)

    def test_fingerprint_changes_after_text_or_answer_edit(self):
        original = author.candidate_digest(self.block)
        self.block[author.RECORD] = {"問題指紋": original}
        self.assertEqual(original, author.candidate_digest(self.block))
        self.block["questions"][0]["answer"] = 2
        self.assertNotEqual(original, author.candidate_digest(self.block))

    def test_command_protocol_and_form_coverage(self):
        self.assertTrue(author.requires_review("N1-10by"))
        self.assertTrue(author.requires_review("N2-L1aa"))
        self.assertFalse(author.requires_review("N2-14a"))
        self.assertFalse(author.requires_review("N1-13a"))
        command = [sys.executable, "-X", "utf8", "-c", "import json, sys; print(json.dumps(sys.stdin.read()))"]
        self.assertEqual(author.reviewer_command(json.dumps(command)), command)
        self.assertEqual(author.ask(command, "UTF-8の校閲入力"), "UTF-8の校閲入力")


if __name__ == "__main__":
    unittest.main()
