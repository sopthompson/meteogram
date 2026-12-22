// Turns ensemble members into statements: what is likely, and which part is uncertain.
// Pure functions. Every model carries equal weight, however many members it has.
import { equalWeightedStats } from './lib.mjs';

const HOUR=36e5,finite=Number.isFinite;
const spread=sets=>{const used=sets.map(set=>set.filter(finite)).filter(set=>set.length);return used.length?equalWeightedStats(used.map(set=>set.map(value=>[value])),0):null};
const average=list=>list.length?list.reduce((n,v)=>n+v,0)/list.length:null;

function indicesBetween(times,start,end) { const out=[];for(let i=0;i<times.length&&times[i]<end;i++)if(times[i]>=start)out.push(i);return out }

// What the members do between two times. A model that covers under 75% of the window is left out.
// chance: % of members whose rain over the whole window reaches `threshold` mm.
export function windowSummary(models,start,end,threshold=.2) {
  const per=[];
  for (const model of models) {
    const idx=indicesBetween(model.times,start,end);
    if (!idx.length) continue;
    const step=model.times.length>1?model.times[1]-model.times[0]:HOUR;
    if (idx.length*step<.75*(end-start)) continue;
    const reduce=(key,fn,begin)=>(model.vars[key]?.members||[]).map(series=>{let acc=begin,n=0;for(const i of idx)if(finite(series[i])){acc=fn(acc,series[i]);n++}return n>=idx.length*.75?acc:null});
    const total=reduce('precip',(a,b)=>a+Math.max(0,b),0),peak=reduce('precip',Math.max,0),wet=total.filter(finite),rainy=peak.filter((v,i)=>finite(v)&&total[i]>=threshold);
    const sets={total,high:reduce('t2m',Math.max,-Infinity),low:reduce('t2m',Math.min,Infinity),wind:reduce('wind',Math.max,-Infinity),gust:reduce('gust',Math.max,-Infinity)};
    if (!wet.length&&!sets.high.some(finite)) continue;
    per.push({id:model.id,short:model.short,color:model.color,sets,chance:wet.length?100*rainy.length/wet.length:null,intensity:average(rainy),...Object.fromEntries(Object.entries(sets).map(([k,v])=>[k,spread([v])]))});
  }
  if (!per.length) return null;
  const pooled=key=>spread(per.map(p=>p.sets[key]));
  return {start,end,models:per,chance:average(per.map(p=>p.chance).filter(finite)),intensity:average(per.map(p=>p.intensity).filter(finite)),total:pooled('total'),high:pooled('high'),low:pooled('low'),wind:pooled('wind'),gust:pooled('gust')};
}

// The largest lasting temperature change: the mean of the 24 h after a time minus the 24 h before.
// Whole-day windows cancel the daily cycle. Each member is then timed separately.
export function temperatureShift(models,from,to,{minChange=4,memberChange=2.5,search=36}={}) {
  const usable=models.filter(m=>m.vars.t2m?.members.length);if(!usable.length)return null;
  const W=24,t0=Math.ceil(Math.max(from-W*HOUR,...usable.map(m=>+m.times[0]))/HOUR)*HOUR,t1=Math.min(to,...usable.map(m=>+m.times.at(-1))),n=Math.floor((t1-t0)/HOUR)+1;
  if (n<2*W+1) return null;
  const changes=usable.map(model=>{
    const at=new Map(model.times.map((t,i)=>[+t,i])),index=Array.from({length:n},(_,k)=>at.get(t0+k*HOUR));
    return model.vars.t2m.members.map(series=>{
      const sum=[0];for(let k=0;k<n;k++){const value=series[index[k]];if(!finite(value))return null;sum.push(sum[k]+value)}
      return Array.from({length:n},(_,k)=>k<W||k+W>n?null:{before:(sum[k]-sum[k-W])/W,after:(sum[k+W]-sum[k])/W});
    }).filter(Boolean);
  });
  if (changes.some(list=>!list.length)) return null;
  const mean=(k,pick)=>average(changes.map(list=>average(list.map(c=>pick(c[k])))));
  let best=null;
  for(let k=W;k+W<=n;k++){if(t0+k*HOUR<from)continue;const change=mean(k,c=>c.after-c.before);if(!best||Math.abs(change)>Math.abs(best.change))best={k,change}}
  if (!best||Math.abs(best.change)<minChange) return null;
  const sign=Math.sign(best.change),timings=changes.map(list=>list.map(c=>{let top=null;for(let k=Math.max(W,best.k-search);k<=Math.min(n-W,best.k+search);k++){const size=sign*(c[k].after-c[k].before);if(!top||size>top.size)top={k,size}}return top&&top.size>=memberChange?t0+top.k*HOUR:null}));
  const when=spread(timings);if(!when)return null;
  return {change:best.change,before:mean(best.k,c=>c.before),after:mean(best.k,c=>c.after),share:100*average(timings.map(list=>list.filter(finite).length/list.length)),
    time:when.median,early:when.p10,late:when.p90,models:usable.map((m,i)=>({id:m.id,short:m.short,time:spread([timings[i]])?.median??null})).filter(m=>m.time!=null)};
}

export function shiftTiming(shift) {
  const times=shift.models.map(m=>m.time);
  if (times.length>1&&Math.max(...times)-Math.min(...times)>=6*HOUR) return 'models';
  return shift.late-shift.early>=12*HOUR?'open':'settled';
}

// Rain has three separate questions: whether, when and how much. Returns the ones still open.
export function rainDoubts(day) {
  if (!finite(day?.chance)) return [];
  if (day.chance<15) return [];
  if (day.chance<70) return ['whether'];
  const out=[],parts=(day.parts||[]).filter(p=>finite(p?.chance));
  if (parts.length>1&&Math.max(...parts.map(p=>p.chance))<.75*day.chance) out.push('when');
  if (day.total&&day.total.p90>=5&&day.total.p90>=4*Math.max(day.total.p10,.5)) out.push('amount');
  return out;
}

const list=items=>items.length<2?items.join(''):`${items.slice(0,-1).join(', ')} and ${items.at(-1)}`;

// Models that give the same answer share one entry, largest group first.
function groupTimes(models,name) {
  const groups=new Map();for(const m of models){const key=name(m.time);groups.set(key,[...(groups.get(key)||[]),m.short])}
  return [...groups].sort((a,b)=>b[1].length-a[1].length);
}

// One short sentence for a day: the most useful thing its numbers do not say.
export function dayNote(day,shift,fmt) {
  if (shift&&shift.time>=day.start&&shift.time<day.end) {
    const kind=shiftTiming(shift),air=shift.change<0?'Colder':'Milder';
    return `${air} air arrives${kind==='models'?`: ${groupTimes(shift.models,fmt.part).map(([when,names])=>`${when} in ${list(names)}`).join('; ')}`:kind==='open'?', but the timing is uncertain':` ${fmt.part(shift.time)}`}`;
  }
  const ends=(value)=>{const usable=day.models.filter(m=>finite(value(m))).sort((a,b)=>value(a)-value(b));return usable.length>1?[usable[0],usable.at(-1)]:null};
  const heat=ends(m=>m.high?.median),wet=ends(m=>m.chance);
  if (heat&&heat[1].high.median-heat[0].high.median>=3) return `Models disagree on the high: ${fmt.temp(heat[0].high.median)} in ${heat[0].short}, ${fmt.temp(heat[1].high.median)} in ${heat[1].short}`;
  if (wet&&wet[1].chance-wet[0].chance>=35) return `Models disagree on rain: ${Math.round(wet[1].chance)}% in ${wet[1].short}, ${Math.round(wet[0].chance)}% in ${wet[0].short}`;
  const doubts=rainDoubts(day);
  if (doubts.includes('whether')) return day.chance<35?'Probably dry, with a small chance of rain':day.chance<=55?'Rain could go either way':'Rain is more likely than not';
  if (doubts.length===2) return 'Rain is likely, but when and how much are uncertain';
  if (doubts[0]==='when') return 'Rain is likely, but the timing is uncertain';
  if (doubts[0]==='amount') return 'Rain is likely, but the amount is uncertain';
  if (day.high&&day.high.p90-day.high.p10>=7) return 'Temperature is very uncertain';
  return day.chance>=70?'Rain is likely':'';
}

// Headline and up to three supporting sentences for the days given.
export function summarise(days,shift,fmt) {
  const full=days.filter(d=>finite(d.chance)&&d.total);if(!full.length)return null;
  const text=[],wettest=[...full].sort((a,b)=>b.chance*(b.total.median+.1)-a.chance*(a.total.median+.1))[0],driest=[...full].filter(d=>!d.partial).sort((a,b)=>a.chance-b.chance)[0];
  let headline;
  if (shift) {
    const colder=shift.change<0,kind=shiftTiming(shift);
    headline=`Turning ${colder?'colder':'milder'} ${fmt.on(shift.time)}`;
    text.push(`Temperatures ${colder?'fall':'rise'} by about ${fmt.degrees(Math.abs(shift.change))}, from a daily average of ${fmt.temp(shift.before)} to ${fmt.temp(shift.after)}.${shift.share<75?` About ${Math.round(shift.share)}% of forecasts show a clear change.`:''}`);
    text.push(kind==='models'?`The models disagree on when: ${groupTimes(shift.models,fmt.partOf).map(([when,names])=>`${list(names)} ${names.length>1?'say':'says'} ${when}`).join('; ')}.`:kind==='open'?`The timing is uncertain: anywhere from ${fmt.partOf(shift.early)} to ${fmt.partOf(shift.late)}.`:`Forecasts agree on the timing: ${fmt.partOf(shift.time)}.`);
  } else if (wettest.chance<30) headline=`Mostly dry ${fmt.until(full.at(-1).start)}`;
  else if (full[0].chance>=70) headline=`Rain likely ${fmt.on(full[0].start)}`;
  else if (wettest.chance>=70) headline=`Rain likely ${fmt.on(wettest.start)}`;
  else headline='Some rain possible, nothing certain';
  if (wettest.chance>=30) text.push(`The wettest day looks like ${fmt.name(wettest.start)}: ${Math.round(wettest.chance)}% chance of rain, most likely ${fmt.rainRange(wettest.total.p10,wettest.total.p90)}.`);
  if (driest&&driest!==wettest&&driest.chance<50) text.push(`${fmt.name(driest.start,true)} has the best chance of staying dry, at ${Math.round(100-driest.chance)}%.`);
  const windy=[...full].filter(d=>d.gust).sort((a,b)=>b.gust.median-a.gust.median)[0];
  if (windy&&windy.gust.median>=17) text.push(`Strongest gusts ${fmt.on(windy.start)}, around ${fmt.wind(windy.gust.median)}.`);
  return {headline,text};
}
