"""Fetches YouTube Music data for the nightly catalogue (run by .github/workflows/catalog.yml).

- Songs: YouTube Music's own song search (audio versions) for every language and genre in combos.json.
- Trending: India's chart playlists, including the per-language charts.

Uses ytmusicapi, an unofficial library: if anything here fails, the catalogue is still built from the
official YouTube Data API, so a YouTube Music change can never empty HOOKD.
Usage: python scripts/ytm_fetch.py combos.json > ytm-raw.json
"""
import json, sys, time
from ytmusicapi import YTMusic

def artists(r):
    return ', '.join(a.get('name', '') for a in (r.get('artists') or []) if a.get('name'))

def song(r):
    return {'v': r['videoId'], 't': r.get('title') or '', 'a': artists(r), 'd': r.get('duration_seconds') or 0}

combos = json.load(open(sys.argv[1]))
yt = YTMusic(language='en', location='IN')
out = {'songs': {}, 'trending': [], 'errors': []}

for c in combos:
    key = c['l'] + '|' + c['g']
    try:
        res = yt.search(c['q'], filter='songs', limit=40)
        out['songs'][key] = [song(r) for r in res if r.get('videoId')]
    except Exception as e:
        out['errors'].append(f'{key}: {e}')
    time.sleep(0.4)

try:
    ch = yt.get_charts('IN')
    lists = []
    for section in ('languages', 'videos', 'genres'):
        for p in ch.get(section) or []:
            if isinstance(p, dict) and p.get('playlistId'):
                lists.append(p)
    for p in lists[:12]:
        try:
            pl = yt.get_playlist(p['playlistId'], limit=100)
            out['trending'].append({'title': p.get('title', ''), 'songs': [song(r) for r in pl.get('tracks') or [] if r.get('videoId')]})
        except Exception as e:
            out['errors'].append(f"chart {p.get('title')}: {e}")
        time.sleep(0.4)
except Exception as e:
    out['errors'].append(f'charts: {e}')

print(f"YouTube Music: {sum(len(v) for v in out['songs'].values())} songs, "
      f"{len(out['trending'])} chart lists, {len(out['errors'])} errors", file=sys.stderr)
for e in out['errors'][:10]:
    print('  ' + e, file=sys.stderr)
json.dump(out, sys.stdout)
