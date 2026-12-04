"""Lekka korekta mechaniczna tekstów wzorcowych (błędy ekstrakcji z PDF), bez zmiany treści."""
import collections
import os
import re
import sys

src, dst = sys.argv[1], sys.argv[2]
REPORT = collections.Counter()


def common(s):
    s = s.replace('\r\n', '\n').replace('\r', '\n')
    s, n = re.subn(r'(?m)^[ \t]*\d{1,3}[ \t]*$\n?', '', s)  # numery stron
    REPORT['page numbers'] += n
    s = re.sub(r'[ \t]{2,}', ' ', s)  # justowanie
    s = re.sub(r'(?m)^[ \t]+|[ \t]+$', '', s)  # wcięcia i spacje końcowe
    s = re.sub(r'\n{3,}', '\n\n', s)
    return s.strip() + '\n'


def fix_en(s):
    s = s.replace('\r\n', '\n')
    # Inicjały rozdziałów wyciągnięte w złe miejsce: usuń samotne litery, dopisz na początku rozdziału.
    for letter in 'MPH':
        s, n = re.subn(r'\n' + letter + r' *\n', '\n', s, count=1)
        assert n == 1, letter
    for wrong, right in [
        ('R. PHILEAS FOGG lived', 'MR. PHILEAS FOGG lived'),
        ('AITH,” muttered', 'FAITH,” muttered'),
        ('HILEAS FOGG, h aving shut', 'PHILEAS FOGG, h aving shut'),
        ('AVING won twenty', 'HAVING won twenty'),
    ]:
        assert s.count(wrong) == 1, wrong
        s = s.replace(wrong, right)
    s = common(s)
    vocab = collections.Counter(re.findall(r'[A-Za-z]+', s))
    return join_fragments(s, vocab).replace('mi nd', 'mind')


def join_fragments(s, vocab):
    """Skleja fragmenty słów rozbitych spacją. Tokeny: [nie-słowo, słowo, nie-słowo, ...]."""
    parts = re.split(r'([A-Za-z]+)', s)
    words = range(1, len(parts), 2)
    garbage = lambda w: len(w) == 1 and w not in ('a', 'A', 'I')
    rare = lambda w: vocab[w] < 2
    i = 1
    while i < len(parts):
        w = parts[i]
        left_ok = i >= 3 and parts[i - 1] == ' ' and not parts[i - 2].endswith(('’', "'"))
        right_ok = i + 2 < len(parts) and parts[i + 1] == ' '
        if garbage(w) and not (i >= 2 and parts[i - 1].endswith(('’', "'"))):
            left = parts[i - 2] + w if left_ok else None
            right = w + parts[i + 2] if right_ok else None
            if left and vocab[left] >= 1 and (not right or vocab[left] >= vocab[right]):
                parts[i - 2:i + 1] = [left]
                REPORT['joined words'] += 1
                i -= 2
                continue
            if right:
                parts[i:i + 3] = [right]
                REPORT['joined words'] += 1
                continue
        elif right_ok and len(w) > 1 and rare(w) and rare(parts[i + 2]) and vocab[w + parts[i + 2]] >= 1:
            parts[i:i + 3] = [w + parts[i + 2]]
            REPORT['joined words'] += 1
            continue
        i += 2
    return ''.join(parts)


PL_MAP = {
    chr(0x0C17): 'j',  # TELUGU GA
    chr(0x0C1D): 'ł',  # TELUGU JHA
    chr(0x0C21): 'ż',  # TELUGU DDA
    chr(0x0C1F): 'ś',  # TELUGU TTA
    chr(0x0C1C): 'ę',  # TELUGU JA
    chr(0x01F1): 'Dz',
    chr(0x01F2): 'Dz',
    chr(0x01F3): 'dz',
    chr(0xFB01): 'fi',
    chr(0xFB02): 'fl',
    chr(0xEECA): 'fr',
}


def fix_pl(s):
    # Cyfry i kapitaliki z prywatnego obszaru fontu: U+F7xx → ASCII.
    out = []
    for c in s:
        if 0xF720 <= ord(c) <= 0xF77F:
            REPORT['PUA glyphs'] += 1
            out.append(chr(ord(c) - 0xF700))
        else:
            out.append(c)
    s = ''.join(out)
    for a, b in PL_MAP.items():
        REPORT['glyph ' + hex(ord(a))] += s.count(a)
        s = s.replace(a, b)
    s = s.replace('\r\n', '\n')
    s, n = re.subn(r'(\w)-\n(?=[a-ząćęłńóśźż])', r'\1', s)  # dzielenie wyrazów na końcu wiersza
    REPORT['dehyphenated'] += n
    s, n = re.subn(r'\bT ([a-ząćęłńóśźż])', r'T\1', s)  # „T o” → „To”
    REPORT['T-split'] += n
    s = s.replace('projektuWolne Lekturyprzez', 'projektu Wolne Lektury przez')
    s = s.replace('rozmow a', 'rozmowa')  # kerning litery „w”
    return common(s)


def fix_fr(s):
    return common(s)


lang = os.path.basename(src)[:2]
text = open(src, encoding='utf-8').read()
result = {'en': fix_en, 'pl': fix_pl, 'fr': fix_fr}[lang](text)
leftover = sorted({hex(ord(c)) for c in result if 0x0C00 <= ord(c) <= 0x0C7F or 0xE000 <= ord(c) <= 0xF8FF})
assert not leftover, leftover
open(dst, 'w', encoding='utf-8', newline='\n').write(result)
print(lang, len(text), '->', len(result), dict(REPORT))
