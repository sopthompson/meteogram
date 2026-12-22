// Next-hour rain from radar. Finds how the rain has been moving, then carries the latest
// radar pictures forward along that motion. Many slightly different versions give the chance.
// A field is {size,data}: a square grid of dBZ, north at the top, with the place near its centre.

export const WET=.1; // mm/h, about 7 dBZ: the lightest rain that counts
export const LEVELS=[{key:'light',from:WET},{key:'moderate',from:2.5},{key:'heavy',from:7.5}];
export const level=rate=>rate>=7.5?'heavy':rate>=2.5?'moderate':'light';
export const rainRate=dbz=>dbz>=5?(10**(dbz/10)/200)**.625:0; // Marshall-Palmer
const finite=Number.isFinite;

// RainViewer sends every tile in its "Universal Blue" scheme. These are its opaque colours, one
// per dBZ from 15 up. Below 15 dBZ the alpha channel alone gives the value, in steps of 10, which
// also survives the rounding that a canvas applies to the colour of see-through pixels.
const BLUE=('88ddee 6cd1eb 51c5e8 36bae5 1baee2 00a3e0 009ad5 0091ca 0088bf 007fb4 0077aa 0070a3 00699c 006295 005b8e 005588 005180 004e78 004a70 004768 ffee00 ffe000 ffd200 ffc500 ffb700 ffaa00 ff9f00 ff9500 ff8b00 ff8100 ff4400 f23600 e62800 d91b00 cd0d00 c10000 a80000 8f0000 760000 5d0000 ffaaff ff9fff ff95ff ff8bff ff81ff ff77ff ff6cff ff62ff ff58ff ff4eff ffffff').split(' ');
const OPAQUE=new Map(BLUE.map((hex,i)=>[parseInt(hex,16),15+i]));
export function pixelDbz(r,g,b,a) {
  if(a<115)return 0; // nothing, or under 7 dBZ
  if(a<250)return Math.min(14,Math.round((a-50)/10));
  return OPAQUE.get(r<<16|g<<8|b)??0;
}
export function decodeField(rgba,width,size=width) {
  const step=width/size,data=new Float32Array(size*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    let sum=0;for(let j=0;j<step;j++)for(let i=0;i<step;i++){const p=4*((y*step+j)*width+x*step+i);sum+=rainRate(pixelDbz(rgba[p],rgba[p+1],rgba[p+2],rgba[p+3]))}
    const rate=sum/(step*step);data[y*size+x]=rate>=WET*.75?10*Math.log10(200*rate**1.6):0;
  }
  return {size,data};
}

function sample(field,x,y) {
  const n=field.size,x0=Math.floor(x),y0=Math.floor(y);if(x0<0||y0<0||x0>=n-1||y0>=n-1)return null;
  const fx=x-x0,fy=y-y0,d=field.data,i=y0*n+x0;
  return rainRate(d[i])*(1-fx)*(1-fy)+rainRate(d[i+1])*fx*(1-fy)+rainRate(d[i+n])*(1-fx)*fy+rainRate(d[i+n+1])*fx*fy;
}

// How well picture b matches picture a moved by (dx,dy), for every shift up to `reach` cells.
function matchSurface(a,b,reach,stride) {
  const n=a.size,w=2*reach+1,out=new Float32Array(w*w),mid=n/2,points=[];
  for(let y=reach;y<n-reach;y+=stride)for(let x=reach;x<n-reach;x+=stride){const r2=((x-mid)**2+(y-mid)**2)/(n*.3)**2;points.push(y*n+x,Math.exp(-r2/2))}
  for(let dy=-reach;dy<=reach;dy++)for(let dx=-reach;dx<=reach;dx++){
    let ab=0,aa=0,bb=0;const off=dy*n+dx;
    for(let k=0;k<points.length;k+=2){const vb=b.data[points[k]],va=a.data[points[k]-off],g=points[k+1];ab+=g*va*vb;aa+=g*va*va;bb+=g*vb*vb}
    out[(dy+reach)*w+dx+reach]=aa&&bb?ab/Math.sqrt(aa*bb):0;
  }
  return out;
}
function peak(surface,reach) {
  const w=2*reach+1;let k=0;for(let i=1;i<surface.length;i++)if(surface[i]>surface[k])k=i;
  const x=k%w,y=Math.floor(k/w),refine=(l,c,r)=>{const d=l-2*c+r;return d<0?Math.max(-.5,Math.min(.5,.5*(l-r)/d)):0};
  return {score:surface[k],dx:x-reach+(x>0&&x<w-1?refine(surface[k-1],surface[k],surface[k+1]):0),dy:y-reach+(y>0&&y<w-1?refine(surface[k-w],surface[k],surface[k+w]):0)};
}

// frames: [{time,field}] oldest first. Returns cells per minute, or null when there is
// too little rain, or too poor a match, to measure any motion.
export function estimateMotion(frames,{reach=16,stride=2}={}) {
  const w=2*reach+1,total=new Float32Array(w*w),pairs=[];let minutes=0;
  for(let i=1;i<frames.length;i++){
    const gap=(frames[i].time-frames[i-1].time)/6e4;if(gap<4||gap>16)continue;
    const surface=matchSurface(frames[i-1].field,frames[i].field,reach,stride),p=peak(surface,reach);if(p.score<.2)continue;
    for(let k=0;k<total.length;k++)total[k]+=surface[k];pairs.push({x:p.dx/gap,y:p.dy/gap});minutes+=gap;
  }
  if(!pairs.length)return null;
  const best=peak(total,reach),gap=minutes/pairs.length,x=best.dx/gap,y=best.dy/gap;
  const spread=Math.sqrt(pairs.reduce((n,p)=>n+Math.min(1,(p.x-x)**2+(p.y-y)**2),0)/pairs.length/2);
  return {x,y,spread,score:best.score/pairs.length};
}

function random(seed) { let s=seed;const u=()=>{s=(s+0x6D2B79F5)|0;let t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296};return()=>Math.sqrt(-2*Math.log(1-u()))*Math.cos(2*Math.PI*u()) }
const quantile=(v,q)=>{const p=(v.length-1)*q,b=Math.floor(p);return v[b+1]===undefined?v[b]:v[b]+(p-b)*(v[b+1]-v[b])};

// The forecast versions. Each varies the motion, the starting picture and the strength.
function versionsOf(frames,{versions,cellKm,seed,motion}) {
  const normal=random(seed),v=motion||{x:0,y:0,spread:.35},wobble=Math.max(v.spread*.6,.1*Math.hypot(v.x,v.y),4/60/cellKm),recent=frames.slice(-3).reverse();
  return Array.from({length:versions},(_,i)=>{const pick=recent[Math.min(recent.length-1,i%6<4?0:i%6-3)];return{pick,vx:v.x+wobble*normal(),vy:v.y+wobble*normal(),ox:normal(),oy:normal(),gain:normal()}});
}
// Where a version looks for its rain at a time, and how much it scales it. The drift from the best guess grows.
function reach(p,time,cellKm) {const lead=Math.max(0,(time-p.pick.time)/6e4),blur=(.7+lead*.045)/cellKm;return{dx:-p.vx*lead+p.ox*blur,dy:-p.vy*lead+p.oy*blur,gain:Math.exp(p.gain*Math.min(.6,lead*.01))}}

// Rain at cell (px,py) for each minute offset from `now`.
export function nowcast(frames,{px,py,now,minutes=60,step=2,versions=90,cellKm=1.5,seed=11,motion=estimateMotion(frames)}) {
  const members=versionsOf(frames,{versions,cellKm,seed,motion}),points=[];
  for(let m=0;m<=minutes;m+=step){
    const time=now+m*6e4,rates=[];
    for(const p of members){
      const r=reach(p,time,cellKm),rate=sample(p.pick.field,px+r.dx,py+r.dy);
      if(rate!=null)rates.push(rate*r.gain);
    }
    if(rates.length<versions*.6){points.push({time,minute:m,chance:null});continue}
    rates.sort((a,b)=>a-b);const wet=rates.filter(r=>r>=WET);
    points.push({time,minute:m,chance:100*wet.length/rates.length,rate:quantile(rates,.5),p10:quantile(rates,.1),p90:quantile(rates,.9),ifWet:wet.length?quantile(wet,.5):0});
  }
  return {motion,points};
}

// The same forecast for a whole map at one time: the chance of rain (0 to 1, or -1 where it is
// unknown) and the mean rate if it is wet, for each `step` cells of the box {x,y,width,height}.
export function nowcastMap(frames,{box,time,step=2,versions=90,cellKm=1.5,seed=11,motion=estimateMotion(frames)}) {
  const members=versionsOf(frames,{versions,cellKm,seed,motion}).map(p=>({field:p.pick.field,...reach(p,time,cellKm)}));
  const width=Math.ceil(box.width/step),height=Math.ceil(box.height/step),chance=new Float32Array(width*height),rate=new Float32Array(width*height);
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const x=box.x+(i+.5)*step-.5,y=box.y+(j+.5)*step-.5;let known=0,wet=0,sum=0;
    for(const m of members){let r=sample(m.field,x+m.dx,y+m.dy);if(r==null)continue;known++;r*=m.gain;if(r>=WET){wet++;sum+=r}}
    const k=j*width+i;chance[k]=known<versions*.6?-1:wet/known;rate[k]=wet?sum/wet:0;
  }
  return {width,height,step,chance,rate};
}

// Distance and direction to the closest rain on the latest picture. Single stray cells are ignored.
export function nearestRain(field,px,py,cellKm) {
  const n=field.size,d=field.data;let best=null;
  for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){const i=y*n+x;if(!d[i])continue;const r=Math.hypot(x-px,y-py);if(best&&r>=best.r)continue;if([1,-1,n,-n].filter(o=>d[i+o]).length<2)continue;best={r,x,y}}
  return best&&{km:best.r*cellKm,bearing:(Math.atan2(best.x-px,py-best.y)*180/Math.PI+360)%360,dx:best.x-px,dy:best.y-py};
}

// One sentence. Certainty is in the wording: "likely" from 70%, "might" from 25%.
export function nowcastText(points,noun='rain') {
  const known=points.filter(p=>finite(p.chance));if(known.length<points.length*.5)return null;
  const top=Math.max(...known.map(p=>p.chance)),cap=s=>s[0].toUpperCase()+s.slice(1),about=m=>`about ${Math.max(5,Math.round(m/5)*5)} minutes`;
  const strongest=list=>{const wet=list.filter(p=>p.chance>=25).map(p=>p.ifWet).sort((a,b)=>a-b);return level(quantile(wet,.75))}; // not the maximum, so a two-minute spike does not name the hour
  if(top<25)return {kind:'dry',text:`No ${noun} expected in the next hour`};
  if(top<60){const from=Math.floor(known.find(p=>p.chance>=25).minute/10)*10;return {kind:'maybe',text:`${cap(strongest(known))} ${noun} might ${known[0].chance>=25?'fall':'reach you'} ${from>=20&&from<=50?`in ${from} to 60 minutes`:'in the next hour'}`,chance:top}}
  const wet=p=>p.chance>=50,first=known.findIndex(wet),end=known.findIndex((p,i)=>i>first&&!wet(p)&&known.slice(i,i+3).every(q=>!wet(q))),run=known.slice(first,end<0?undefined:end),name=strongest(run),likely=Math.max(...run.map(p=>p.chance))>=80?'':' likely';
  if(first===0)return {kind:'wet',text:end<0?`${cap(name)} ${noun}${likely} for the next hour`:`${cap(name)} ${noun}${likely}, stopping in ${about(known[end].minute)}${Math.max(...known.slice(end+3).map(p=>p.chance),0)>=40?' but may return':''}`,chance:top};
  return {kind:'soon',text:`${cap(name)} ${noun}${likely||' expected'} in ${about(known[first].minute)}${end<0?'':`, for ${about(known[end].minute-known[first].minute)}`}`,chance:top};
}
