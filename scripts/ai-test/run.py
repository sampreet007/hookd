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
        sn = it['snippet']; meta[it['id']] = {'title': sn.get('title', ''), 'channel': sn.get('channelTitle', ''), 'tags': (sn.get('tags') or [])[:25], 'desc': (sn.get('description') or '')[:500], 'up': sn.get('publishedAt', '')[:4]}

GUIDE = """You sort Indian and English songs into the genres of a party DJ app. First recall the song's film or album and the year it came out. Use what you know about the song itself, not only the words in the text.
Genres:
- Party: a dance number (club, item song, peppy wedding-dance beat). A slow or mid-tempo love song is NOT Party.
- Romantic: love songs and melodies, including duets and soft love songs.
- Sad: heartbreak, separation, longing or pain, even if the singer usually makes dance songs.
- Chill: calm, soft, lofi, unplugged or acoustic songs that are not sad and not mainly about love.
- Mass: high-energy anthems that celebrate the film's hero (Telugu or Kannada). A love song is Romantic even in a big star's film.
- Kuthu: Tamil folk-dance beat songs. Gaana: Chennai street gaana songs.
- Bhangra: dhol-driven Punjabi dance songs only. A sad or romantic Punjabi song is Sad or Romantic.
- Folk: regional folk (Kannada janapada, Telugu folk and teenmaar, Malayalam nadan and mappila).
- Hip-hop: rap; for English songs also R&B.
- Sufi: sufi or qawwali songs. Retro: Hindi film songs that came out before 2000 (use the film's year).
- Wedding: songs made for weddings, sangeet, mehndi, haldi or bidaai.
- Pop: mainstream English pop hits that are not clearly a love ballad, dance/EDM track, rap or slow chill song.
- Remix: DJ remixes and remixed versions.
- Not a song: movie clips, scenes, sneak peeks, trailers, interviews, Q&As, ads, montages, concert footage with talking."""

llm = Llama(model_path=hf_hub_download(repo, fname), n_ctx=2048, n_threads=os.cpu_count(), verbose=False)
t0 = time.time(); rows = []
for x in songs:
    m = meta.get(x['v'])
    if not m: continue
    opts = G[x['l']] + ['Not a song']
    user = f"Language: {x['l']}. Pick exactly one of: {', '.join(opts)}.\nYouTube title: {m['title']}\nChannel: {m['channel']} (uploaded {m['up']})\nTags: {', '.join(m['tags'])}\nDescription: {m['desc']}"
    r = llm.create_chat_completion(messages=[{'role': 'system', 'content': GUIDE}, {'role': 'user', 'content': user}], temperature=0, max_tokens=80,
        response_format={'type': 'json_object', 'schema': {'type': 'object', 'properties': {'film_or_album': {'type': 'string'}, 'year': {'type': 'integer'}, 'genre': {'type': 'string', 'enum': opts}}, 'required': ['film_or_album', 'year', 'genre']}})
    try: a = json.loads(r['choices'][0]['message']['content']); p = a['genre']
    except Exception: a, p = {}, None
    y = a.get('year')
    if x['l'] == 'Hindi' and p and p != 'Not a song' and isinstance(y, int) and 1940 < y < 2000: p = 'Retro'   # the model knows the year better than it applies the rule
    rows.append({**x, 'yt': m['title'], 'pred': p, 'year': a.get('year')})
print(f'{fname} shard {shard}: {len(rows)} songs in {time.time()-t0:.0f}s, match {sum(r["pred"]==r["g"] for r in rows)}')
print('ROWS ' + json.dumps(rows, ensure_ascii=False))
