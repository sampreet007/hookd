# Accuracy test only (changes nothing in HOOKD): Claude reads each sampled song's title, tags and description,
# picks one of the language's HOOKD genres or "Not a song", and we compare with the genre HOOKD's rules gave it.
import json, os, sys, urllib.request, urllib.parse, collections
from concurrent.futures import ThreadPoolExecutor
import anthropic

S = json.load(open('ai-test-sample.json'))
songs, G = S['songs'], S['genres']
KEY = os.environ['YT_SERVER_KEY']
meta = {}
for i in range(0, len(songs), 50):
    ids = ','.join(x['v'] for x in songs[i:i+50])
    q = urllib.parse.urlencode({'part': 'snippet', 'id': ids, 'key': KEY, 'maxResults': 50})
    for it in json.load(urllib.request.urlopen('https://www.googleapis.com/youtube/v3/videos?' + q)).get('items', []):
        sn = it['snippet']; meta[it['id']] = {'title': sn.get('title', ''), 'channel': sn.get('channelTitle', ''), 'tags': (sn.get('tags') or [])[:30], 'desc': (sn.get('description') or '')[:700]}

GUIDE = """Genres (pick only from the list given for the song's language):
Party = upbeat dance, club or item numbers. Romantic = love songs and melodies. Sad = heartbreak, separation, pain.
Chill = calm, soft, lofi, unplugged songs that aren't sad. Mass = hero-elevation star anthems (Telugu/Kannada films).
Kuthu = Tamil folk-dance beat songs. Gaana = Chennai street gaana. Bhangra = dhol-driven Punjabi dance songs.
Folk = regional folk (Kannada janapada, Telugu folk/teenmaar, Malayalam nadan/mappila). Hip-hop = rap.
Sufi = sufi or qawwali. Retro = Hindi songs released before about 2000. Wedding = wedding, sangeet, mehndi or bidaai songs.
Pop = mainstream English pop. Remix = DJ remixes (English).
Answer "Not a song" for anything that isn't a full song: movie clips, scenes, trailers, interviews, Q&As, ads, jukeboxes, concerts with talking."""

client = anthropic.Anthropic()
def ask(model, x):
    m = meta.get(x['v'])
    if not m: return None
    opts = G[x['l']] + ['Not a song']
    schema = {'type': 'object', 'properties': {'genre': {'type': 'string', 'enum': opts}}, 'required': ['genre'], 'additionalProperties': False}
    prompt = f"{GUIDE}\n\nLanguage: {x['l']}. Allowed answers: {', '.join(opts)}.\nYouTube title: {m['title']}\nChannel: {m['channel']}\nTags: {', '.join(m['tags'])}\nDescription: {m['desc']}\n\nWhich genre fits this song best? Use what you know about the song itself, not just the words in the text."
    try:
        r = client.messages.create(model=model, max_tokens=4000, output_config={'effort': 'low', 'format': {'type': 'json_schema', 'schema': schema}},
                                   messages=[{'role': 'user', 'content': prompt}])
        if r.stop_reason == 'refusal': return 'refused'
        t = next(b.text for b in r.content if b.type == 'text')
        return json.loads(t)['genre']
    except Exception as e:
        print('error', x['v'], type(e).__name__, str(e)[:120]); return None

res = {}
for model in ['claude-haiku-5-5', 'claude-opus-5-5']:
    with ThreadPoolExecutor(8) as ex: res[model] = list(ex.map(lambda x: ask(model, x), songs))

rows = []
for i, x in enumerate(songs):
    rows.append({**x, 'yt': meta.get(x['v'], {}).get('title'), **{m: res[m][i] for m in res}})
json.dump(rows, open('ai-test-results.json', 'w'), ensure_ascii=False)
def pct(a, b): return f"{100*a/b:.0f}% of {b}" if b else '-'
for m in res:
    ok = [r for r in rows if r[m]]
    print(f"\n== {m}: matches HOOKD genre {pct(sum(r[m]==r['g'] for r in ok), len(ok))}; title-has-genre-word songs {pct(sum(r[m]==r['g'] for r in ok if r['kw']), sum(1 for r in ok if r['kw']))}; no-word songs {pct(sum(r[m]==r['g'] for r in ok if not r['kw']), sum(1 for r in ok if not r['kw']))}; called Not a song: {sum(r[m]=='Not a song' for r in ok)}")
    for l in G: s = [r for r in ok if r['l'] == l]; print(f"  {l}: {pct(sum(r[m]==r['g'] for r in s), len(s))}")
print('\nROWS ' + json.dumps(rows, ensure_ascii=False))
