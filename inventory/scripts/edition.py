# Modified for Draems Inventory. See DESKTOP-NOTICE.txt.
"""Draems on-disk summary, produced from the existing enumeration without opening source files."""
from collections import defaultdict
from datetime import datetime, timezone
import json
from pathlib import Path
import re

PROFILE = 'general'
TITLE = 'General business'
GUIDE = 'Review which systems produced the records and which cases have reliable identifiers, stages, dates and outcomes. Several files may belong to one case.'
SCHEMA = 'draems.archive/1.0'
FORMATS = json.loads((Path(getattr(__import__('sys'), '_MEIPASS', Path(__file__).resolve().parents[1])) / 'references' / 'formats.json').read_text(encoding='utf-8'))


def suffix_of(entry):
    if entry.credential:
        return 'Other'
    name = re.sub(r'\.(prt|asm|drw|lay|mfg)\.[0-9]+$', r'.\1', entry.name.lower())
    if name == 'dockerfile' and name in FORMATS:
        return name
    parts = name.rsplit('.', 2)
    if len(parts) == 3 and '.'.join(parts[1:]) in FORMATS:
        return '.'.join(parts[1:])
    if len(parts) == 1 or not parts[-1]:
        return 'No suffix'
    return parts[-1] if parts[-1] in FORMATS else 'Other'


def summarize(entries, timestamp):
    date = datetime.fromisoformat(timestamp).astimezone(timezone.utc).date()
    formats, years = defaultdict(lambda: [0, 0]), defaultdict(lambda: [0, 0])
    for entry in entries:
        year = 'Unknown'
        if entry.mtime_ns > 0 and not entry.credential:
            try:
                modified = datetime.fromtimestamp(entry.mtime_ns // 1_000_000_000, timezone.utc).year
                if 1800 <= modified <= date.year:
                    year = modified
            except (OSError, OverflowError, ValueError):
                pass
        for target in (formats[suffix_of(entry)], years[year]):
            target[0] += 1
            target[1] += entry.size
    def rows(group, key):
        return [{key: value, 'files': pair[0], 'bytes': pair[1]}
                for value, pair in sorted(group.items(), key=lambda item: str(item[0]))]
    return {'schema': SCHEMA, 'profile': PROFILE, 'asOf': date.isoformat(),
            'formats': rows(formats, 'suffix'), 'years': rows(years, 'year')}


def category_totals(spec):
    """For rendering, derive labels exclusively from this edition's own catalog."""
    summary = spec['draems']
    if not isinstance(summary, dict) or summary.get('schema') != SCHEMA or summary.get('profile') != PROFILE:
        raise ValueError('Choose a specification from the same Draems edition.')
    totals = spec['totals']
    grouped = defaultdict(lambda: [0, 0])
    for group, key, bound in [('formats', 'suffix', len(FORMATS)), ('years', 'year', 300)]:
        rows, seen = summary.get(group), set()
        if not isinstance(rows, list) or len(rows) > bound:
            raise ValueError('Check the summary.')
        count = size = 0
        for row in rows:
            if not isinstance(row, dict):
                raise ValueError('Invalid summary row.')
            value, n, b = row.get(key), row.get('files'), row.get('bytes')
            valid = (isinstance(value, str) and value in FORMATS) if key == 'suffix' else (
                value == 'Unknown' or (type(value) is int and 1800 <= value <= datetime.now(timezone.utc).year))
            if not valid or value in seen or type(n) is not int or type(b) is not int or n <= 0 or b < 0:
                raise ValueError('Invalid summary figures.')
            seen.add(value)
            count += n
            size += b
            if key == 'suffix':
                group_row = grouped[FORMATS[value]]
                group_row[0] += n
                group_row[1] += b
        if (count, size) != (totals['held_files'], totals['held_bytes']):
            raise ValueError('Summary disagrees with the on-disk file count or size.')
    return sorted(grouped.items(), key=lambda item: (-item[1][1], -item[1][0], item[0]))
