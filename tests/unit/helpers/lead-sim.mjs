// Hidden acceptance simulation. usage: node sim.mjs <rendererDir> <scenario|all> [runs]
import fs from 'fs';import {pathToFileURL} from 'url';import {execFile} from 'child_process';import {fileURLToPath} from 'url';
const [dir,which='all',runsArg]=process.argv.slice(2);
const SC={
 perfect:{}, mixed:{sub:.05,drop:.02,rep:.015,empty:.01,shrink:.1}, revise:{reword:.25,shrink:.15}, empties:{empty:.08},
 repeats:{rep:.05}, stutter:{stut:.08}, noisy:{sub:.12,drop:.05,shrink:.05}, skip:{sub:.05,drop:.02,rep:.015,empty:.01,shrink:.1,skip:.04},
 skip2:{sub:.05,skip:.04,skipN:2}, adlib:{sub:.05,adlib:.12,shrink:.1}, reread:{sub:.04,reread:.06}, longutt:{sub:.05,shrink:.05,len:60}, numbers:{digits:1,sub:.03},
};
if(which==='all'){const me=fileURLToPath(import.meta.url);await Promise.all(Object.keys(SC).map(s=>new Promise(r=>execFile(process.execPath,[me,dir,s,runsArg||'40'],{timeout:55000,maxBuffer:1e7},(e,o,er)=>{process.stdout.write(o||`${s} FAILED ${String(e).slice(0,200)} ${er.slice(0,400)}\n`);r()}))));process.exit()}
const {parseScript}=await import(pathToFileURL(dir+'/script-parser.mjs'));const {createTracker}=await import(pathToFileURL(dir+'/tracker.mjs'));
const base=fs.readFileSync('scripts/wattscale.txt','utf8');
const rep=`# A\n`+Array.from({length:8},(_,i)=>`Let us look at region ${i+1} now. We see the same pattern again and the numbers are close to what we expected. The team in this region did a good job and I want to thank them. Sales grew while costs stayed flat.`).join('\n\n');
const rng=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const AD='so um let me add a quick personal note here because somebody asked me yesterday about this and honestly it was a really good point'.split(' ');
const NUM={three:'3',nine:'9',two:'2',one:'1',five:'5'};
function run(text,seed,o){const r=rng(seed*7919+13),P=parseScript(text),W=P.words,N=W.length,t=createTracker(W.map(w=>({n:w.n,raw:w.raw})));
 let i=0,clock=0,prev=0,m={leap:0,err:0,n:0,far:0,over:0,rec:[]};let recover=null,heard=0;
 while(i<N){const len=(o.len||6)+Math.floor(r()*(o.len?20:12));let end=Math.min(N,i+len);const sp=[];
  for(let k=i;k<end;k++){if(r()<(o.drop||0))continue;let w=W[k].raw;if(o.digits){const q=NUM[W[k].n];if(q)w=q;if(W[k].n==='percent'&&sp.length){sp.at(-1)[0]+='%';sp.at(-1)[1]=k;continue}}
   if(r()<(o.sub||0))w=W[Math.floor(r()*N)].raw;if(r()<(o.stut||0))sp.push([W[k].raw,k-1]);sp.push([w,k]);if(r()<(o.rep||0)&&sp.length>=3)sp.push(...sp.slice(-3).map(x=>[x[0],k]));}
  let skipped=false;if(o.adlib&&r()<o.adlib)sp.push(...AD.slice(0,6+Math.floor(r()*18)).map(x=>[x,end-1]));
  let nexti=end;
  if(o.skip&&r()<o.skip){let s=W[Math.min(end,N-1)].s+(o.skipN||1);nexti=Math.min(N,P.sentences[s+0]??N);if(nexti<=end)nexti=end;else skipped=true}
  if(o.reread&&r()<o.reread){nexti=Math.min(end,P.sentences[Math.max(0,W[end-1].s)]);if(nexti===end||end-nexti<4)nexti=end}
  const go=(q,f,truth)=>{const a=t.update({text:q.map(x=>x[0]).join(' '),isFinal:f,start:clock,duration:q.length*.35});const p=t.pointer;const d=p-truth;if(p>prev&&d>6&&p-prev>6)m.leap++;m.over=Math.max(m.over,d);m.err+=Math.abs(d);m.n++;if(Math.abs(d)>12)m.far++;if(recover){if(Math.abs(d)<=3){m.rec.push(heard-recover);recover=null}}prev=p};
  let c=0;while(c<sp.length){const step=1+Math.floor(r()*3);c=Math.min(sp.length,c+step);heard+=step;const T=sp[c-1][1]+1;
   if(r()<(o.empty||0))go([],false,T);if(r()<(o.shrink||0)&&c>4)go(sp.slice(0,c-1-Math.floor(r()*3)),false,T);
   if(r()<(o.reword||0)&&c>3){const q=sp.slice(0,c).map(x=>[...x]);for(let z=0;z<2;z++)q[q.length-1-z][0]=W[Math.floor(r()*N)].raw;go(q,false,T)}
   go(sp.slice(0,c),false,T);}
  if(sp.length)go(sp,true,sp.at(-1)[1]+1);clock+=sp.length*.35;i=nexti;if(skipped&&i<N)recover=heard;}
 m.end=Math.abs(N-prev)<=8;return m;}
const o=SC[which],R=+runsArg||40;for(const [nm,tx] of [['wattscale',base],['repeated',rep]]){const a={leap:0,err:0,n:0,far:0,over:0,end:0,rec:[]};const t0=performance.now();
 for(let s=1;s<=R;s++){const m=run(tx,s,o);a.leap+=m.leap;a.err+=m.err;a.n+=m.n;a.far+=m.far;a.over=Math.max(a.over,m.over);a.end+=m.end;a.rec.push(...m.rec)}
 a.rec.sort((x,y)=>x-y);console.log(`${which.padEnd(8)} ${nm.padEnd(9)} leaps ${String(a.leap).padStart(3)} | mean err ${(a.err/a.n).toFixed(2)} | >12 off ${(100*a.far/a.n).toFixed(2)}% | worst over ${String(a.over).padStart(3)} | end ok ${a.end}/${R} | recover med ${a.rec[a.rec.length>>1]??'-'} p90 ${a.rec[Math.floor(a.rec.length*.9)]??'-'} | ${((performance.now()-t0)/a.n).toFixed(3)} ms/update`);}
