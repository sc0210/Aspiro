"""The month's own income and the year's "earned" are one rule, kept in two languages."""

import re
from pathlib import Path

import pytest

from app.modules.transactions.repositories import TransactionRepository

SRC = Path(__file__).resolve().parents[2] / "frontend" / "src"


def test_earned_words_match_the_review_pages():
    if not SRC.exists():
        pytest.skip("frontend not checked out")
    groups = (SRC / "utils" / "expenseGroups.ts").read_text()
    sources = (SRC / "lib" / "review" / "incomeSources.ts").read_text()
    keywords = re.search(r"EARNED_INCOME_KEYWORDS = \[(.*?)\];", groups, re.S).group(1)
    words = re.findall(r"'([^']+)'", keywords)
    for name in ("BONUS", "INVESTMENT"):
        words += re.search(rf"^const {name} = /(.*)/i;", sources, re.M).group(1).split("|")
    assert sorted(words) == sorted(TransactionRepository.EARNED_PATTERNS)
