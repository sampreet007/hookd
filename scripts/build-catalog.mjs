// Builds catalog.json: YouTube songs for every language and genre HOOKD offers.
// Runs nightly on GitHub Actions (see .github/workflows/catalog.yml), so people using HOOKD never spend YouTube searches.
// The song rules (languages, genres, search words, filters) come straight from index.html, so the app and this script always agree.
import {readFile,writeFile} from 'node:fs/promises';

const KEY=process.env.YT_SERVER_KEY;
const API=process.env.YT_API_BASE||'https://www.googleapis.com/youtube/v3';
if(!KEY){console.error('YT_SERVER_KEY is not set. Add it under Settings → Secrets and variables → Actions.');process.exit(1)}

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const m=/SHARED-DETECT-START[^\n]*\n([\s\S]*?)\/\* ==== SHARED-DETECT-END/.exec(html);
if(!m)throw new Error('Shared song rules not found in index.html');
const R=new Function(m[1]+'\nreturn {YT_LANGS,ytGenres,ytWords,pickSong,tidySong,ACODE,ARTISTS,artistWords};')();

async function yt(path,params){
  const u=new URL(API+'/'+path);for(const [k,v] of Object.entries({...params,key:KEY}))u.searchParams.set(k,v);
  const r=await fetch(u);const j=await r.json().catch(()=>({}));
  if(!r.ok){const e=j.error||{},why=((e.errors||[])[0]||{}).reason||e.status||r.status;const x=new Error(`${path}: ${why} ${e.message||''}`);x.why=String(why);throw x}
  return j;
}

const ARTISTS_ONLY=process.env.ARTISTS_ONLY==='true';            // a manual run that only searches for artists, keeping the genre songs
const ARTIST_BUDGET=+process.env.ARTIST_BUDGET||35;              // artist searches a night (100 quota units each); the rest wait for the next nights
const KEEP=+process.env.KEEP_PER_LIST||200;                     // songs kept per language+genre (and per artist); the oldest unseen ones drop off past this
let old={songs:{}};try{old=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url),'utf8'))}catch(e){}
const out={at:new Date().toISOString(),songs:{},artists:{}},log=[];let searches=0,stop=false;
async function search(q,l,g){
  const code=Object.entries(R.ACODE).find(([,x])=>x===l);
  const s=await yt('search',{part:'snippet',type:'video',videoCategoryId:'10',videoEmbeddable:'true',videoSyndicated:'true',maxResults:50,order:'viewCount',
    q,regionCode:'IN',...(code?{relevanceLanguage:code[0]}:{})});searches++;
  const ids=(s.items||[]).map(it=>it.id.videoId).filter(Boolean);
  const v=ids.length?await yt('videos',{part:'snippet,contentDetails,status',id:ids.join(','),maxResults:50}):{items:[]};
  return (v.items||[]).map(x=>R.pickSong(x,{lang:l,g})).filter(Boolean).map(x=>R.tidySong(x,l,x.g)).filter(Boolean).map(({v,t,a,d,g})=>({v,t,a,d,g}));
}
const fresh=new Set();                                          // videos YouTube returned tonight (known alive)
function grow(now,before){                                     // tonight's songs first, then every earlier one not found again, each video once
  for(const x of now)fresh.add(x.v);
  const seen=new Set();return [...now,...(before||[])].filter(x=>!seen.has(x.v)&&seen.add(x.v)).slice(0,KEEP);
}
if(ARTISTS_ONLY)Object.assign(out.songs,old.songs);
else for(const l of R.YT_LANGS)for(const g of R.ytGenres(l)){
  const k=l+'|'+g;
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
const todo=R.YT_LANGS.flatMap(l=>R.ARTISTS[l].map((a,i)=>({l,name:a.split('|')[0],a,i}))).sort((x,y)=>(artAt[x.l+'|'+x.name]||0)-(artAt[y.l+'|'+y.name]||0)||x.i-y.i).slice(0,ARTIST_BUDGET);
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
// drop earlier songs whose video was deleted, made private or blocked from other sites (1 quota unit per 50 videos)
if(!stop&&!ARTISTS_ONLY){
  const lists=[...Object.values(out.songs),...Object.values(out.artists)];
  const check=[...new Set(lists.flat().map(x=>x.v))].filter(v=>!fresh.has(v)),gone=new Set();
  try{
    for(let i=0;i<check.length;i+=50){
      const ids=check.slice(i,i+50),r=await yt('videos',{part:'status',id:ids.join(','),maxResults:50}),ok=new Set();
      for(const x of r.items||[])if(x.status.embeddable!==false&&x.status.privacyStatus!=='private')ok.add(x.id);
      for(const v of ids)if(!ok.has(v))gone.add(v);
    }
    for(const o of [out.songs,out.artists])for(const k in o)o[k]=o[k].filter(x=>!gone.has(x.v));
    log.push(`checked ${check.length} earlier songs, removed ${gone.size}`);
  }catch(e){log.push(`check of earlier songs failed, kept them (${e.message})`)}
}
const total=Object.values(out.songs).reduce((a,x)=>a+x.length,0);
console.log(log.join('\n'));console.log(`${searches} searches, ${total} songs`);
if(!total){console.error('No songs found: keeping the old catalogue.');process.exit(1)}
await writeFile(new URL('../catalog.json',import.meta.url),JSON.stringify(out));
