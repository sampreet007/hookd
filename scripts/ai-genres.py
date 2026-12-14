# Sorts label songs the rules couldn't place (ai-todo.json, written by build-catalog.mjs) into a genre, and adds only the confident ones to catalog.json.
# How: a free multilingual text model (intfloat/multilingual-e5-small, Hugging Face) turns each title into numbers, and a small classifier per language
# learns from the catalogue's own rule-sorted songs. Tested Dec 2026: right about 87% of the time at confidence 0.5+, but only ~9% of songs get there,
# so everything below that is left out. Added songs carry m:1; the nightly rules still move them if their title, tags or description name a genre.
import json, os, sys
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
TODO, CAT = os.path.join(ROOT, 'ai-todo.json'), os.path.join(ROOT, 'catalog.json')
MIN_CONF = float(os.environ.get('AI_MIN_CONF') or 0.5)
if not os.path.exists(TODO):
    print('AI genres: no skipped songs tonight'); sys.exit(0)

import numpy as np
from sentence_transformers import SentenceTransformer
from sklearn.linear_model import LogisticRegression

cat = json.load(open(CAT, encoding='utf8'))
have = {x['v'] for k in cat['songs'] for x in cat['songs'][k]}
todo, seen = [], set()
for x in json.load(open(TODO, encoding='utf8')):
    if x['v'] not in have and x['v'] not in seen:
        seen.add(x['v']); todo.append(x)
if not todo:
    print('AI genres: every skipped song is already in the catalogue'); sys.exit(0)

train = defaultdict(list)                                   # language -> [(title, genre)] from rule-sorted songs only
for k, songs in cat['songs'].items():
    l, g = k.split('|')
    for x in songs:
        if not x.get('m'): train[l].append((x.get('f') or x['t'], g))

model = SentenceTransformer('intfloat/multilingual-e5-small', device='cpu')
enc = lambda l, ts: model.encode([f'query: {l} song: {t}' for t in ts], batch_size=64, normalize_embeddings=True, show_progress_bar=False)
added = defaultdict(int)
for l in sorted({x['l'] for x in todo}):
    rows, items = train.get(l, []), [x for x in todo if x['l'] == l]
    if len({g for _, g in rows}) < 2: continue
    clf = LogisticRegression(max_iter=2000, C=4, class_weight='balanced').fit(enc(l, [t for t, _ in rows]), [g for _, g in rows])
    P = clf.predict_proba(enc(l, [x.get('f') or x['t'] for x in items]))
    for x, p in zip(items, P):
        i = int(p.argmax())
        if p[i] < MIN_CONF: continue
        g = clf.classes_[i]; k = l + '|' + g
        song = {key: x[key] for key in ('v', 't', 'f', 'a', 'd') if key in x}
        cat['songs'].setdefault(k, []).append({**song, 'g': g, 'n': x.get('n', 0), 'm': 1})
        added[k] += 1
for k in cat['songs']: cat['songs'][k].sort(key=lambda x: -(x.get('n') or 0))
json.dump(cat, open(CAT, 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
print(f'AI genres: {sum(added.values())} of {len(todo)} skipped songs added (confidence {MIN_CONF}+): ' + ', '.join(f'{k} {n}' for k, n in sorted(added.items())))
