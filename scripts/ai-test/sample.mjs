// Picks 600 catalogue songs (fixed seed, spread over languages) for the AI accuracy test. Writes ai-test-sample.json.
import {readFileSync,writeFileSync} from 'node:fs';
const h=readFileSync('index.html','utf8');
const m=/SHARED-DETECT-START[^\n]*\n([\s\S]*?)\/\* ==== SHARED-DETECT-END/.exec(h);
const R=new Function(m[1]+'\nreturn {learnGenre,ytGenres,YT_LANGS};')();
const c=JSON.parse(readFileSync('catalog.json','utf8'));
let seed=12345;const rnd=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
const all=[];for(const k in c.songs){const [l,g]=k.split('|');for(const x of c.songs[k])all.push({v:x.v,l,g,title:x.f||x.t,kw:R.learnGenre({title:x.f||x.t},l)===g})}
for(let i=all.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[all[i],all[j]]=[all[j],all[i]]}
const per=Math.ceil(600/R.YT_LANGS.length),out=[];
for(const l of R.YT_LANGS)out.push(...all.filter(x=>x.l===l).slice(0,per));
writeFileSync('ai-test-sample.json',JSON.stringify({genres:Object.fromEntries(R.YT_LANGS.map(l=>[l,R.ytGenres(l)])),songs:out.slice(0,600)}));
console.log('sample',out.length);
