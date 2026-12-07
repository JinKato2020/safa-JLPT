"""試験バンクのID規則。アプリと同じ大問コード表を使う。"""
import json
from pathlib import Path
import re


CODES_PATH = Path(__file__).resolve().parents[1] / "src/data/content/problemIdCodes.json"
CODES = json.loads(CODES_PATH.read_text(encoding="utf-8"))
OLD_CODES = {
    f"{level}-{number}": (level, daimon)
    for daimon, spec in CODES.items()
    for level, number in spec.get("legacy", {}).items()
}
OLD_ID = re.compile(r"(N[12]-\d+)([a-z]{0,3})(-q[1-9]\d*)?")
AUTHOR_CODES = {(level, CODES[daimon]["code"]): old for old, (level, daimon) in OLD_CODES.items()}
BANK_ID = re.compile(r"(N[12])-([VGD]-[A-Z])(?:-(\d{4})(-q[1-9]\d*)?)?")


def problem_prefix(level, daimon):
    return f"{level}-{CODES[daimon]['code']}-"


def problem_id(level, daimon, serial):
    if not 1 <= serial <= 9999:
        raise ValueError(f"{level}/{daimon}: 問題IDの4桁連番の範囲外です")
    return f"{problem_prefix(level, daimon)}{serial:04d}"


def canonical_problem_id(identifier):
    match = OLD_ID.fullmatch(identifier)
    if not match or match[1] not in OLD_CODES:
        return identifier
    level, daimon = OLD_CODES[match[1]]
    index = 0
    for letter in match[2]:
        index = index * 26 + ord(letter) - ord("a") + 1
    return problem_id(level, daimon, index + 1) + (match[3] or "")


def authoring_problem_id(identifier):
    """既存の事前配分台帳は旧IDで検索できるようにする。"""
    match = BANK_ID.fullmatch(identifier)
    if not match:
        return identifier
    prefix = AUTHOR_CODES.get((match[1], match[2]))
    if not prefix or match[3] == "0000":
        return identifier
    index = int(match[3] or "1") - 1
    suffix = ""
    while index:
        index, remainder = divmod(index - 1, 26)
        suffix = chr(ord("a") + remainder) + suffix
    return prefix + suffix + (match[4] or "")
