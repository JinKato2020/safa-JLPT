import unittest

from audio_plan import spoken
from tts_lint import invalid_joined_readings, raw_force_kana


class JoinedReadingTest(unittest.TestCase):
    def test_warns_on_split_or_wrong_reading(self):
        for text, expected in (
            ('大人（おとな）数で行う', '大人数（おおにんずう）'),
            ('大人数（おとなすう）で行う', '大人数（おおにんずう）'),
            ('大人数で行う', '大人数（おおにんずう）'),
            ('一日（いちにち）千秋の思い', '一日千秋（いちじつせんしゅう）'),
        ):
            with self.subTest(text=text):
                self.assertEqual(list(invalid_joined_readings(text)), [expected])

    def test_whole_word_uses_its_own_reading(self):
        for text, expected in (
            ('大人数（おおにんずう）で行う', 'おおにんずうで行う'),
            ('一日千秋（いちじつせんしゅう）の思い', 'いちじつせんしゅうの思い'),
        ):
            with self.subTest(text=text):
                self.assertEqual(list(invalid_joined_readings(text)), [])
                self.assertEqual(spoken(text), expected)

    def test_valid_suffixes_are_not_warned_about(self):
        for text in ('一日（いちにち）中', '三日（みっか）以内', '二日（ふつか）間', '大人（おとな）向け'):
            with self.subTest(text=text):
                self.assertEqual(list(invalid_joined_readings(text)), [])
                self.assertEqual(raw_force_kana(spoken(text), upper=True), [])

    def test_context_readings_reach_gemini_as_kana(self):
        for text, expected in (
            ('もう十分（じゅうぶん）です。', 'もうじゅうぶんです。'),
            ('三十分（さんじゅっぷん）待つ。', 'さんじゅっぷん待つ。'),
            ('器の縁（ふち）を見る。', '器のふちを見る。'),
            ('申し訳（わけ）ありません。共通語の訳（やく）を入れます。', '申しわけありません。共通語のやくを入れます。'),
        ):
            with self.subTest(text=text):
                self.assertEqual(spoken(text), expected)
                self.assertEqual(raw_force_kana(expected, upper=True), [])


if __name__ == '__main__':
    unittest.main()
