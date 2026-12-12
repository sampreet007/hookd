// Builds catalog.json: songs for every language and genre HOOKD offers. Runs nightly on GitHub Actions
// (.github/workflows/catalog.yml), so people using HOOKD never spend YouTube searches.
// Sources: YouTube Music's song search and India charts (ytm-raw.json, from scripts/ytm_fetch.py, optional)
// plus the official YouTube Data API. Every video is checked with the official API, and the song rules
// (languages, genres, filters) come straight from index.html, so the app and this script always agree.
//   node scripts/build-catalog.mjs --combos   → prints the language/genre list for ytm_fetch.py
//   node scripts/build-catalog.mjs            → builds catalog.json (needs YT_SERVER_KEY)
import {readFile,writeFile} from 'node:fs/promises';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const m=/SHARED-DETECT-START[^\n]*\n([\s\S]*?)\/\* ==== SHARED-DETECT-END/.exec(html);
if(!m)throw new Error('Shared song rules not found in index.html');
const R=new Function(m[1]+'\nreturn {YT_LANGS,ytGenres,ytWords,pickSong,tidySong,guessLang,guessGenre,songName,ACODE};')();
const COMBOS=R.YT_LANGS.flatMap(l=>R.ytGenres(l).map(g=>({l,g,q:R.ytWords(l,g).split(' -')[0]})));
if(process.argv.includes('--combos')){console.log(JSON.stringify(COMBOS));process.exit(0)}

const KEY=process.env.YT_SERVER_KEY;
const API=process.env.YT_API_BASE||'https://www.googleapis.com/youtube/v3';
const MAX=60;
if(!KEY){console.error('YT_SERVER_KEY is not set. Add it under Settings → Secrets and variables → Actions.');process.exit(1)}
async function yt(path,params){
  const u=new URL(API+'/'+path);for(const [k,v] of Object.entries({...params,key:KEY}))u.searchParams.set(k,v);
  const r=await fetch(u);const j=await r.json().catch(()=>({}));
  if(!r.ok){const e=j.error||{},why=((e.errors||[])[0]||{}).reason||e.status||r.status;const x=new Error(`${path}: ${why} ${e.message||''}`);x.why=String(why);throw x}
  return j;
}
const info=new Map();                                        // video id → official details (1 unit per 50)
async function details(ids){
  const need=[...new Set(ids)].filter(id=>!info.has(id));
  for(let i=0;i<need.length;i+=50){
    const j=await yt('videos',{part:'snippet,contentDetails,status',id:need.slice(i,i+50).join(','),maxResults:50});
    for(const v of j.items||[])info.set(v.id,v);
    for(const id of need.slice(i,i+50))if(!info.has(id))info.set(id,null);   // removed or private
  }
}
let old={songs:{}};try{old=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url),'utf8'))}catch(e){}
let ytm={songs:{},trending:[]};try{ytm=JSON.parse(await readFile(new URL('../ytm-raw.json',import.meta.url),'utf8'))}catch(e){console.log('No YouTube Music data: using YouTube search only.')}
const name=(x,l)=>R.songName(x.t,l);
const out={at:new Date().toISOString(),songs:{}},log=[];let searches=0,stop=false;

for(const {l,g} of COMBOS){
  const k=l+'|'+g;
  if(stop){out.songs[k]=old.songs[k]||[];continue}            // keep yesterday's songs if YouTube's limit ran out
  try{
    // music videos from the official search: most-viewed first
    const code=Object.entries(R.ACODE).find(([,x])=>x===l);
    const s=await yt('search',{part:'snippet',type:'video',videoCategoryId:'10',videoEmbeddable:'true',videoSyndicated:'true',maxResults:50,order:'viewCount',
      q:R.ytWords(l,g),regionCode:'IN',...(code?{relevanceLanguage:code[0]}:{})});searches++;
    const vids=(s.items||[]).map(it=>it.id.videoId).filter(Boolean);
    // audio versions from YouTube Music's song search
    const aids=((ytm.songs||{})[k]||[]).map(x=>x.v);
    await details([...vids,...aids]);
    const pick=id=>{const v=info.get(id);const x=v&&R.pickSong(v,{lang:l,g});return x&&R.tidySong(x,l,g)};
    const videos=vids.map(pick).filter(Boolean),audio=aids.map(pick).filter(Boolean);
    const byName=new Map(videos.map(x=>[name(x,l),x])),list=[],seen=new Set();
    for(const x of audio){const n=name(x,l);if(seen.has(n))continue;seen.add(n);const alt=byName.get(n);list.push({...x,au:1,...(alt&&alt.v!==x.v?{alt:alt.v}:{})})}   // the video stays as a backup
    for(const x of videos){const n=name(x,l);if(seen.has(n))continue;seen.add(n);list.push(x)}
    out.songs[k]=list.length?list.slice(0,MAX):(old.songs[k]||[]);
    log.push(`${k}: ${audio.length} audio + ${videos.length} videos → ${out.songs[k].length}`);
  }catch(e){
    log.push(`${k}: failed (${e.message})`);out.songs[k]=old.songs[k]||[];
    if(/quota|dailyLimit|rateLimit|keyInvalid|API_KEY|forbidden|accessNotConfigured/i.test(e.why||e.message))stop=true;
  }
}

// trending: India's YouTube Music charts, per language where the chart says which
let hot=0;
if(!stop)for(const c of ytm.trending||[]){
  try{
    const ids=(c.songs||[]).map(x=>x.v);await details(ids);
    const chartLang=R.YT_LANGS.find(l=>new RegExp('\\b'+l+'\\b','i').test(c.title||''));
    for(const id of ids){
      const v=info.get(id);if(!v)continue;
      const sn=v.snippet,l=chartLang||R.guessLang({title:sn.title,channel:sn.channelTitle,desc:(sn.description||'').slice(0,400),audio:sn.defaultAudioLanguage||sn.defaultLanguage,tags:sn.tags});
      if(!R.YT_LANGS.includes(l))continue;
      const x0=R.pickSong(v,{lang:l,g:'Party'}),x=x0&&R.tidySong(x0,l,x0.g);if(!x)continue;
      const k=out.songs[l+'|'+x.g]?l+'|'+x.g:l+'|Party',list=out.songs[k]||(out.songs[k]=[]);
      const i=list.findIndex(y=>y.v===x.v||name(y,l)===name(x,l));
      if(i>=0)list[i]={...list[i],hot:1};else{list.unshift({...x,hot:1});if(list.length>MAX)list.pop()}
      hot++;
    }
  }catch(e){log.push(`chart ${c.title}: failed (${e.message})`)}
}

const total=Object.values(out.songs).reduce((a,x)=>a+x.length,0),audio=Object.values(out.songs).reduce((a,x)=>a+x.filter(y=>y.au).length,0);
console.log(log.join('\n'));console.log(`${searches} searches, ${total} songs (${audio} audio versions), ${hot} trending`);
if(!total){console.error('No songs found: keeping the old catalogue.');process.exit(1)}
await writeFile(new URL('../catalog.json',import.meta.url),JSON.stringify(out));
