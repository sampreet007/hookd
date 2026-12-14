// Builds catalog.json: YouTube songs for every language and genre HOOKD offers.
// Runs nightly on GitHub Actions (see .github/workflows/catalog.yml), so people using HOOKD never spend YouTube searches.
// The song rules (languages, genres, search words, filters) come straight from index.html, so the app and this script always agree.
import {readFile,writeFile} from 'node:fs/promises';

const KEY=process.env.YT_SERVER_KEY;
const API=process.env.YT_API_BASE||'https://www.googleapis.com/youtube/v3';
const OEMBED=process.env.YT_OEMBED||'https://www.youtube.com/oembed';
if(!KEY){console.error('YT_SERVER_KEY is not set. Add it under Settings → Secrets and variables → Actions.');process.exit(1)}

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const m=/SHARED-DETECT-START[^\n]*\n([\s\S]*?)\/\* ==== SHARED-DETECT-END/.exec(html);
if(!m)throw new Error('Shared song rules not found in index.html');
const R=new Function(m[1]+'\nreturn {YT_LANGS,ytGenres,ytWords,pickSong,tidySong,shortTitle,ACODE,ARTISTS,artistWords,guessLang,learnGenre,langGenre,isoSec};')();

let units=0;                                                      // YouTube quota used tonight: a search costs 100, anything else 1 (10,000 a day)
async function yt(path,params){
  units+=path==='search'?100:1;
  const u=new URL(API+'/'+path);for(const [k,v] of Object.entries({...params,key:KEY}))u.searchParams.set(k,v);
  const r=await fetch(u);const j=await r.json().catch(()=>({}));
  if(!r.ok){const e=j.error||{},why=((e.errors||[])[0]||{}).reason||e.status||r.status;const x=new Error(`${path}: ${why} ${e.message||''}`);x.why=String(why);throw x}
  return j;
}

const ARTISTS_ONLY=process.env.ARTISTS_ONLY==='true';            // a manual run that only searches for artists, keeping the genre songs
const LABELS_ONLY=process.env.LABELS_ONLY==='true';              // a manual run that only reads label channels (cheap), keeping the searched songs
const TITLES_ONLY=process.env.TITLES_ONLY==='true';              // a manual run that only fetches full titles for songs saved without one (no quota used)
const GENRES_ONLY=process.env.GENRES_ONLY==='true';
const REREAD_LABELS=process.env.REREAD_LABELS==='true';          // a manual run that reads every label channel again from its newest upload, so skipped songs can be sorted by the AI step              // a manual run that only works out every saved song's genre again (1 quota unit per 50 songs)
const FEW_SONGS=+process.env.FEW_SONGS||0;                       // a manual run that only searches genres with fewer songs than this (e.g. new genres), no artists or labels
const ARTIST_BUDGET=+process.env.ARTIST_BUDGET||35;              // artist searches a night (100 quota units each); the rest wait for the next nights
const UNIT_BUDGET=+process.env.UNIT_BUDGET||9800;               // stop reading label channels before this much quota is used
const MIN_VIEWS=+process.env.MIN_VIEWS||500000;                  // label uploads below this many views are left out
// music label channels per language: their uploads are read 50 at a time for 2 quota units (a search costs 100 for 50)
const LABELS={
  Hindi:['@tseries','@zeemusiccompany','@tipsofficial','@yrf','@saregamamusic','@sonymusicindia'],
  Punjabi:['@speedrecords','@whitehillmusic','@tseriesapnapunjab','@desimelodies','@geetmp3'],
  Tamil:['@thinkmusicindia','@saregamatamil','@sonymusicsouth','@u1records'],
  Telugu:['@adityamusic','@saregamatelugu','@mangomusic','@laharimusictelugu'],
  Kannada:['@anandaudio','@prkaudio','@saregamakannada','@laharimusic','@a2music'],
  Malayalam:['@muzik247','@saregamamalayalam','@satyamaudios'],
  English:['@edsheeran','@taylorswift','@theweeknd','@dualipa','@brunomars','@justinbieber','@billieeilish','@coldplay','@imaginedragons','@calvinharris','@davidguetta','@alanwalkermusic','@shakira','@rihanna']};
let old={songs:{}};try{old=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url),'utf8'))}catch(e){if(e.code!=='ENOENT'){console.error('catalog.json could not be read, so nothing was changed: '+e.message);process.exit(1)}}
const out={at:new Date().toISOString(),songs:{},artists:{}},log=[];let searches=0,stop=false;
async function search(q,l,g){
  const code=Object.entries(R.ACODE).find(([,x])=>x===l);
  const s=await yt('search',{part:'snippet',type:'video',videoCategoryId:'10',videoEmbeddable:'true',videoSyndicated:'true',maxResults:50,order:'viewCount',
    q,regionCode:'IN',...(code?{relevanceLanguage:code[0]}:{})});searches++;
  const ids=(s.items||[]).map(it=>it.id.videoId).filter(Boolean);
  const v=ids.length?await yt('videos',{part:'snippet,contentDetails,status,statistics',id:ids.join(','),maxResults:50}):{items:[]};
  return (v.items||[]).map(x=>song(x,l,g)).filter(Boolean);
}
function song(x,l,g){                                            // one YouTube video → {v,t,f,a,d,g,n} (t = song name, f = full YouTube title, n = views), or null
  const s=R.pickSong(x,{lang:l,g}),t=s&&R.tidySong(s,l,s.g);
  return t&&{v:t.v,t:t.t,...(t.f?{f:t.f}:{}),a:t.a,d:t.d,g:t.g,n:+((x.statistics||{}).viewCount)||0};
}
const fresh=new Set();                                          // videos YouTube returned tonight (known alive)
function withTitle(x,raw,l){if(!raw)return x;const t=R.shortTitle(raw,l),{f,...y}=x;return {...y,t,...(t!==raw?{f:raw}:{})}}
function grow(now,before){                                     // tonight's songs first, then every earlier one not found again, each video once
  for(const x of now)fresh.add(x.v);
  const seen=new Set();return [...now,...(before||[])].filter(x=>!seen.has(x.v)&&seen.add(x.v));
}
if(TITLES_ONLY){                                                 // full titles from YouTube's oEmbed (no key, no quota), then the song names are worked out again
  const all=[...Object.values(old.songs||{}),...Object.values(old.artists||{})].flat(),need=[...new Set(all.filter(x=>!x.f).map(x=>x.v))],full=new Map();let i=0;
  await Promise.all(Array.from({length:8},async()=>{while(i<need.length){const v=need[i++];
    try{const r=await fetch(OEMBED+'?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+v));if(r.ok){const j=await r.json();if(j.title)full.set(v,j.title)}}catch(e){}}}));
  const fix=(x,l)=>{const raw=full.get(x.v)||x.f;if(!raw)return x;const t=R.shortTitle(raw,l);const{f,...y}=x;return {...y,t,...(t!==raw?{f:raw}:{})}};
  for(const o of ['songs','artists'])for(const k in old[o]||{})old[o][k]=old[o][k].map(x=>fix(x,k.split('|')[0]));
  old.at=new Date().toISOString();
  console.log(`full titles: ${full.size} of ${need.length} songs`);
  await writeFile(new URL('../catalog.json',import.meta.url),JSON.stringify(old));process.exit(0);
}
if(ARTISTS_ONLY||LABELS_ONLY||GENRES_ONLY)Object.assign(out.songs,old.songs);
else for(const l of R.YT_LANGS)for(const g of R.ytGenres(l)){
  const k=l+'|'+g;
  if(FEW_SONGS&&(old.songs[k]||[]).length>=FEW_SONGS){out.songs[k]=old.songs[k];continue}
  if(stop){out.songs[k]=old.songs[k]||[];continue}            // keep yesterday's songs if YouTube's limit ran out
  try{
    const songs=await search(R.ytWords(l,g),l,g);
    out.songs[k]=grow(songs,old.songs[k]);
    log.push(`${k}: ${songs.length}`);
  }catch(e){
    log.push(`${k}: failed (${e.message})`);out.songs[k]=old.songs[k]||[];
    if(/quota|dailyLimit|rateLimit|keyInvalid|API_KEY|forbidden|accessNotConfigured/i.test(e.why||e.message))stop=true;
  }
}
// artists for the artist screen: ones never searched first, then the longest ago, a few dozen a night
const artAt=old.artistsAt||{};out.artistsAt={...artAt};
const todo=R.YT_LANGS.flatMap(l=>R.ARTISTS[l].map((a,i)=>({l,name:a.split('|')[0],a,i}))).sort((x,y)=>(artAt[x.l+'|'+x.name]||0)-(artAt[y.l+'|'+y.name]||0)||x.i-y.i).slice(0,LABELS_ONLY||GENRES_ONLY||FEW_SONGS?0:ARTIST_BUDGET);
for(const k in old.artists||{})out.artists[k]=old.artists[k];
for(const x of todo){
  if(stop)break;
  const k=x.l+'|'+x.name;
  try{
    const songs=await search(R.artistWords(x.l,x.a),x.l,R.ytGenres(x.l)[0]);
    if(songs.length)out.artists[k]=grow(songs,out.artists[k]);out.artistsAt[k]=Date.now();log.push(`@${k}: ${songs.length}`);
  }catch(e){
    log.push(`@${k}: failed (${e.message})`);
    if(/quota|dailyLimit|rateLimit|keyInvalid|API_KEY|forbidden|accessNotConfigured/i.test(e.why||e.message))stop=true;
  }
}
// label channels: tonight's newest uploads, then one page further back each round, until the quota budget is used
const lab=out.labels={...(old.labels||{})},found={},skipped=[];let labelSongs=0,unsorted=0;
if(REREAD_LABELS)for(const h in lab)if(lab[h].u){delete lab[h].next;delete lab[h].done}
async function labelPage(h,l,tok){
  if(lab[h]&&!lab[h].u&&Date.now()-(lab[h].tried||0)<7*864e5)return null;   // not found lately: try again in a week
  if(!lab[h]||!lab[h].u){                                         // find the channel's uploads list once, then remember it
    let r=await yt('channels',{part:'contentDetails',forHandle:h});
    if(!(r.items||[]).length&&units+100<UNIT_BUDGET){const s=await yt('search',{part:'snippet',type:'channel',q:h.slice(1),maxResults:1});searches++;
      const id=((s.items||[])[0]||{}).id;r=id&&id.channelId?await yt('channels',{part:'contentDetails',id:id.channelId}):{items:[]}}
    const u=(((r.items||[])[0]||{}).contentDetails||{}).relatedPlaylists;
    if(!u||!u.uploads){log.push(`#${h}: channel not found`);lab[h]={u:'',tried:Date.now()};return null}
    lab[h]={u:u.uploads};
  }
  const r=await yt('playlistItems',{part:'contentDetails',playlistId:lab[h].u,maxResults:50,...(tok?{pageToken:tok}:{})});
  const ids=(r.items||[]).map(x=>x.contentDetails.videoId).filter(Boolean);
  const v=ids.length?await yt('videos',{part:'snippet,contentDetails,status,statistics',id:ids.join(','),maxResults:50}):{items:[]};
  for(const x of v.items||[]){
    if((+((x.statistics||{}).viewCount)||0)<MIN_VIEWS)continue;
    const sn=x.snippet||{},gl=R.guessLang({title:sn.title,channel:sn.channelTitle,desc:(sn.description||'').slice(0,400),audio:sn.defaultAudioLanguage||sn.defaultLanguage,tags:sn.tags});
    const sl=R.YT_LANGS.includes(gl)&&gl!=='English'?gl:l,lg=R.learnGenre({title:sn.title,tags:sn.tags,desc:sn.description},sl);
    if(!R.ytGenres(sl).includes(lg)){                             // no known genre from the title, tags or description: left out rather than guessed,
      unsorted++;                                                 // but saved for the AI step (scripts/ai-genres.py), which adds it only if it's confident
      const d=R.isoSec((x.contentDetails||{}).duration),raw=sn.title||'',st=x.status||{};
      if(d>=90&&d<=480&&st.embeddable!==false&&st.privacyStatus!=='private'){
        const t=R.shortTitle(raw,sl),y=R.tidySong({v:x.id,t,...(t!==raw?{f:raw}:{}),a:(sn.channelTitle||'').replace(/ - Topic$/,''),d},sl);
        if(y)skipped.push({...y,l:sl,n:+((x.statistics||{}).viewCount)||0});
      }
      continue;
    }
    const s=song(x,sl,lg);
    if(!s)continue;
    (found[sl+'|'+s.g]||(found[sl+'|'+s.g]=[])).push(s);labelSongs++;
  }
  return r.nextPageToken||'';
}
if(!ARTISTS_ONLY&&!GENRES_ONLY&&!FEW_SONGS&&!stop){
  const reserve=Math.ceil(Object.values(out.songs).concat(Object.values(out.artists)).reduce((a,x)=>a+x.length,0)/50)+50;   // keep enough for the check below
  const srcs=R.YT_LANGS.flatMap(l=>(LABELS[l]||[]).map(h=>({h,l}))),before=units;
  for(let round=0;!stop;round++){
    let any=false;
    for(const x of srcs){
      if(stop||units+4>UNIT_BUDGET-reserve)break;
      const st=lab[x.h]||{};
      if(round>0&&(!st.u||st.done))continue;
      try{
        const next=await labelPage(x.h,x.l,round?st.next:'');any=true;
        if(next===null)continue;
        if(round===0){if(lab[x.h].next===undefined)lab[x.h].next=next;if(!next)lab[x.h].done=true}
        else{lab[x.h].next=next;if(!next)lab[x.h].done=true}
      }catch(e){
        log.push(`#${x.h}: failed (${e.message})`);
        if(/playlistNotFound/.test(e.why||e.message))lab[x.h]={u:'',tried:Date.now()};   // uploads list gone: look the channel up again in a week
        else if(lab[x.h]&&round>0)delete lab[x.h].next;           // a stale page token starts over next night
        if(/quota|dailyLimit|rateLimit|keyInvalid|API_KEY|forbidden|accessNotConfigured/i.test(e.why||e.message))stop=true;
      }
    }
    if(!any||units+4>UNIT_BUDGET-reserve)break;
  }
  for(const k in found){const l=k.split('|')[0];if(R.ytGenres(l).includes(k.split('|')[1]))out.songs[k]=grow(found[k],out.songs[k])}
  log.push(`labels: ${labelSongs} songs with a genre, ${unsorted} left out with no known genre, ${units-before} quota units`);
}
const gone=new Set();
// drop earlier songs whose video was deleted, made private or blocked from other sites, refresh their full titles and work out their genre again (1 quota unit per 50 videos)
if(!stop&&!ARTISTS_ONLY){
  const lists=[...Object.values(out.songs),...Object.values(out.artists)];
  var views=new Map(),titles=new Map(),genres=new Map();
  const check=[...new Set(lists.flat().map(x=>x.v))].filter(v=>!fresh.has(v));
  try{
    for(let i=0;i<check.length;i+=50){
      const ids=check.slice(i,i+50),r=await yt('videos',{part:'snippet,status,statistics',id:ids.join(','),maxResults:50}),ok=new Set();
      for(const x of r.items||[])if(x.status.embeddable!==false&&x.status.privacyStatus!=='private'){ok.add(x.id);views.set(x.id,+((x.statistics||{}).viewCount)||0);if(x.snippet&&x.snippet.title)titles.set(x.id,x.snippet.title);if(x.snippet)genres.set(x.id,{title:x.snippet.title,tags:x.snippet.tags,desc:x.snippet.description})}
      for(const v of ids)if(!ok.has(v))gone.add(v);
    }
    for(const o of [out.songs,out.artists])for(const k in o)o[k]=o[k].filter(x=>!gone.has(x.v)).map(x=>views.has(x.v)?{...withTitle(x,titles.get(x.v),k.split('|')[0]),n:views.get(x.v)}:x);
    log.push(`checked ${check.length} earlier songs, removed ${gone.size}`);
    // each song goes to its own genre's list. If its genre can't be told any more (title or tags edited, rules changed), it stays where it was;
    // only a manual genres_only run leaves such songs out
    const sorted={};let moved=0,unknown=0;
    const genreOf=(x,l)=>{const was=R.langGenre(l,x.g)||x.g,g=genres.has(x.v)?R.learnGenre(genres.get(x.v),l):was;return R.ytGenres(l).includes(g)||GENRES_ONLY&&!x.m?g:was};   // m = genre from the AI step: kept unless the rules find a genre   // an old genre that was merged into another goes there
    for(const l of R.YT_LANGS)for(const g of R.ytGenres(l))sorted[l+'|'+g]=[];
    for(const k in out.songs){const l=k.split('|')[0];for(const x of out.songs[k]){
      const g=genreOf(x,l);
      if(!R.ytGenres(l).includes(g)){unknown++;continue}
      if(g!==k.split('|')[1])moved++;
      const to=sorted[l+'|'+g];if(!to.some(y=>y.v===x.v))to.push(g===x.g?x:{...x,g});
    }}
    out.songs=sorted;
    for(const k in out.artists){const l=k.split('|')[0];out.artists[k]=out.artists[k].map(x=>{const g=genreOf(x,l);return R.ytGenres(l).includes(g)?(g===x.g?x:{...x,g}):(unknown++,null)}).filter(Boolean)}
    log.push(`genres: ${moved} songs moved to their own genre, ${unknown} left out with no known genre`);
  }catch(e){log.push(`check of earlier songs failed, kept them (${e.message})`)}
}
// safety net: every song from the old catalogue stays unless its video is gone or its genre is no longer offered (or a genres_only run left it out)
const lost={songs:0,artists:0};
for(const o of ['songs','artists'])for(const k in old[o]||{}){
  const have=new Set((o==='songs'?Object.values(out.songs).flat():out.artists[k]||[]).map(x=>x.v)),l=k.split('|')[0];   // a song may sit in another genre now; an artist list keeps its own
  for(const x of old[o][k]){
    const g=R.langGenre(l,x.g);
    if(have.has(x.v)||gone.has(x.v)||GENRES_ONLY&&!x.m||!g)continue;
    const to=o==='songs'?l+'|'+g:k;(out[o][to]||(out[o][to]=[])).push(g===x.g?x:{...x,g});have.add(x.v);lost[o]++;
  }
}
if(lost.songs||lost.artists)log.push(`put back ${lost.songs} earlier songs and ${lost.artists} artist songs`);
for(const o of [out.songs,out.artists])for(const k in o)o[k]=o[k].slice().sort((a,b)=>(b.n||0)-(a.n||0));   // most viewed first, no limit: earlier songs are never pushed out
const total=Object.values(out.songs).reduce((a,x)=>a+x.length,0);
console.log(log.join('\n'));console.log(`${searches} searches, ${units} quota units, ${total} songs`);
if(!total){console.error('No songs found: keeping the old catalogue.');process.exit(1)}
await writeFile(new URL('../catalog.json',import.meta.url),JSON.stringify(out));
if(skipped.length)await writeFile(new URL('../ai-todo.json',import.meta.url),JSON.stringify(skipped));   // label songs with no known genre, for scripts/ai-genres.py (not saved in the repo)
