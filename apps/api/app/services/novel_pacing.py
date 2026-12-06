"""Plan serial episodes at source paragraph boundaries and measure their drawable pages."""

import re
from bisect import bisect_left, bisect_right

from fastapi import HTTPException

SERIAL_MIN = 24
SERIAL_TARGET = 32
SERIAL_MAX = 50
# A starting estimate for condensed prose. Dialogue-heavy passages also need room for reactions.
TEXT_PER_PAGE = 300
SENTENCES_PER_PAGE = 16
MIN_SOURCE_WEIGHT = SERIAL_MIN * TEXT_PER_PAGE // 4
_SENTENCE_END = re.compile(r"""(?:[。！？!?]+|\.+(?=[\s"'”’）]|$))["'”’」』）]*""")


def sentence_fragments(text):
    start = 0
    for match in _SENTENCE_END.finditer(text):
        yield text[start:match.end()]
        start = match.end()
    if text[start:].strip():
        yield text[start:]


def paragraph_size(text):
    sentences = sum(1 for _ in sentence_fragments(text))
    # Latin-script prose uses more characters for equivalent content.
    length = len(text) - len(text.encode("ascii", errors="ignore")) // 2
    return max(length, sentences * TEXT_PER_PAGE // SENTENCES_PER_PAGE), sentences


def serial_pages(weight, sentences):
    if sentences < SERIAL_MIN or weight < MIN_SOURCE_WEIGHT:
        raise HTTPException(422, f"这段原文不足以分配 {SERIAL_MIN} 页，请合并相邻正文，或切换手动短篇。")
    return min(sentences, SERIAL_MAX, max(SERIAL_MIN, round(weight / TEXT_PER_PAGE)))


def revised_serial_pages(paragraphs):
    weight = sentences = 0
    for p in paragraphs:
        size, count = paragraph_size(p.text)
        weight += size
        sentences += count
    return serial_pages(weight, sentences)


def serial_episodes(paragraphs, breaks, target_pages=SERIAL_TARGET, *, allow_short=False):
    weights, sentences = [0], [0]
    for p in paragraphs:
        weight, units = paragraph_size(p.text)
        weights.append(weights[-1] + weight)
        sentences.append(sentences[-1] + units)

    if allow_short and (weights[-1] < MIN_SOURCE_WEIGHT or sentences[-1] < SERIAL_MIN):
        pages = min(sentences[-1], SERIAL_MAX, max(1, round(weights[-1] / TEXT_PER_PAGE)))
        return [(paragraphs, max(1, pages))]
    start, end = 0, len(paragraphs)
    groups = []
    while weights[end] - weights[start] > SERIAL_MAX * TEXT_PER_PAGE:
        # Reserve enough distinct source sentences on both sides, even for a very short ending.
        first = max(bisect_left(sentences, sentences[start] + SERIAL_MIN),
                    bisect_left(weights, weights[start] + MIN_SOURCE_WEIGHT))
        last = min(bisect_right(sentences, sentences[end] - SERIAL_MIN),
                   bisect_right(weights, weights[end] - MIN_SOURCE_WEIGHT)) - 1
        if first > last:
            break
        # Prefer scene endings near the selected edition's usual length and balance a short remainder.
        remaining = weights[end] - weights[start]
        target = weights[start] + min(target_pages * TEXT_PER_PAGE, remaining // 2)
        low = max(first, bisect_left(weights, weights[start] + SERIAL_MIN * TEXT_PER_PAGE))
        high = min(last, bisect_right(weights, min(weights[start] + SERIAL_MAX * TEXT_PER_PAGE,
                                                   weights[end] - SERIAL_MIN * TEXT_PER_PAGE)) - 1)
        if low > high:  # An unusually long paragraph can straddle the preferred cut.
            low, high = first, last

        def cut_cost(i):
            p = paragraphs[i - 1]
            return abs(weights[i] - target) + (0 if (p.chapter_id, p.number) in breaks else 5 * TEXT_PER_PAGE)

        cut = min(range(low, high + 1), key=cut_cost)
        pages = serial_pages(weights[cut] - weights[start], sentences[cut] - sentences[start])
        groups.append((paragraphs[start:cut], pages))
        if len(groups) >= 100:
            raise HTTPException(422, "自动分话超过单个方案的 100 话上限，请按卷选择正文。")
        start = cut

    groups.append((paragraphs[start:], serial_pages(weights[end] - weights[start], sentences[end] - sentences[start])))
    return groups
