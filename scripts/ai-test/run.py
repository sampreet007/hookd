# Accuracy test only (changes nothing in HOOKD): a free open-source model (Qwen2.5, run locally with llama.cpp) reads each
# sampled song's title, channel, tags and description, picks one of the language's HOOKD genres or "Not a song",
# and we compare with the genre HOOKD's rules gave it. Usage: run.py REPO FILE SHARD SHARDS
import json, os, sys, time, urllib.request, urllib.parse
from huggingface_hub import hf_hub_download
from llama_cpp import Llama

repo, fname, shard, shards = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
S = json.load(open('ai-test-sample.json'))
G = S['genres']; songs = S['songs'][shard::shards]
KEY = os.environ['YT_SERVER_KEY']; meta = {}
for i in range(0, len(songs), 50):
    q = urllib.parse.urlencode({'part': 'snippet', 'id': ','.join(x['v'] for x in songs[i:i+50]), 'key': KEY, 'maxResults': 50})
    for it in json.load(urllib.request.urlopen('https://www.googleapis.com/youtube/v3/videos?' + q)).get('items', []):
        sn = it['snippet']; meta[it['id']] = {'title': sn.get('title', ''), 'channel': sn.get('channelTitle', ''), 'tags': (sn.get('tags') or [])[:25], 'desc': (sn.get('description') or '')[:500]}

GUIDE = """You sort Indian and English songs into genres. Use what you know about the song, its film, singer and composer, not only the words in the text.
Party = upbeat dance, club or item numbers. Romantic = love songs and melodies. Sad = heartbreak, separation, pain.
Chill = calm, soft, lofi or unplugged songs that aren't sad. Mass = hero-elevation star anthems (Telugu/Kannada films).
Kuthu = Tamil folk-dance beat songs. Gaana = Chennai street gaana. Bhangra = dhol-driven Punjabi dance songs.
Folk = regional folk (Kannada janapada, Telugu folk/teenmaar, Malayalam nadan/mappila). Hip-hop = rap.
Sufi = sufi or qawwali. Retro = Hindi songs released before about 2000. Wedding = wedding, sangeet, mehndi or bidaai songs.
Pop = mainstream English pop. Remix = DJ remixes.
Answer "Not a song" for anything that isn't a full song: movie clips, scenes, trailers, interviews, Q&As, ads, concerts with talking."""

llm = Llama(model_path=hf_hub_download(repo, fname), n_ctx=2048, n_threads=os.cpu_count(), verbose=False)
t0 = time.time(); rows = []
for x in songs:
    m = meta.get(x['v'])
    if not m: continue
    opts = G[x['l']] + ['Not a song']
    user = f"Language: {x['l']}. Pick exactly one of: {', '.join(opts)}.\nYouTube title: {m['title']}\nChannel: {m['channel']}\nTags: {', '.join(m['tags'])}\nDescription: {m['desc']}"
    r = llm.create_chat_completion(messages=[{'role': 'system', 'content': GUIDE}, {'role': 'user', 'content': user}], temperature=0, max_tokens=20,
        response_format={'type': 'json_object', 'schema': {'type': 'object', 'properties': {'genre': {'type': 'string', 'enum': opts}}, 'required': ['genre']}})
    try: p = json.loads(r['choices'][0]['message']['content'])['genre']
    except Exception: p = None
    rows.append({**x, 'yt': m['title'], 'pred': p})
print(f'{fname} shard {shard}: {len(rows)} songs in {time.time()-t0:.0f}s, match {sum(r["pred"]==r["g"] for r in rows)}')
print('ROWS ' + json.dumps(rows, ensure_ascii=False))
