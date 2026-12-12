import csv, re, json, os
SRC = r'D:\Data\project\kouyu\temp\ecdict.csv'
OUT = r'D:\Data\project\kouyu\prepare\vocab\data\vocab_ielts_bnc3000.jsonl'
def norm(w): return re.sub(r'[^a-z0-9]', '', w.lower())
bnc = []; ielts_rows = []
with open(SRC, encoding='utf-8', newline='') as f:
    for row in csv.DictReader(f):
        tags = (row.get('tag') or '').lower().split()
        if 'ielts' in tags: ielts_rows.append(row)
        b = (row.get('bnc') or '').strip()
        if b.isdigit() and int(b) > 0: bnc.append((int(b), row))
bnc.sort(key=lambda x: x[0])
merged = {}
for _, r in bnc[:3000]: merged[norm(r['word'])] = r
for r in ielts_rows: merged[norm(r['word'])] = r   # ielts 覆盖，保留其义项
os.makedirs(os.path.dirname(OUT), exist_ok=True)
n = 0; nielts = 0; nph = 0
with open(OUT, 'w', encoding='utf-8') as o:
    for k, r in merged.items():
        w = (r.get('word') or '').strip()
        if not k: continue
        tags = (row_tags := (r.get('tag') or '').lower().split())
        is_ielts = 'ielts' in tags
        ph = (r.get('phonetic') or '').strip()
        obj = {
          'id': k, 'word': w, 'type': 'phrase' if ' ' in w else 'word',
          'phonetic': ph or None,
          'definition': (r.get('definition') or '').strip() or None,
          'translation': (r.get('translation') or '').strip() or None,
          'examples': [],
          'frequency': int(r['frq']) if (r.get('frq') or '').isdigit() else 0,
          'bnc': int(r['bnc']) if (r.get('bnc') or '').isdigit() else 0,
          'tags': tags, 'ielts': is_ielts, 'source': 'ecdict',
        }
        o.write(json.dumps(obj, ensure_ascii=False) + '\n')
        n += 1; nielts += int(is_ielts); nph += int(bool(ph))
print('WROTE', n, 'IELTS', nielts, 'WITH_PHONETIC', nph, '->', OUT)