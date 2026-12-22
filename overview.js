// The overview: headline, current conditions, main timeline and day list.
// Receives a context from app.js so that it holds no state apart from the cursor.
import { WEATHER_TYPES,TYPE_LIMITS,compass,convert,formatValue,niceScale,tickLabel,unitFor,solarElevation } from './lib.mjs';
import { windowSummary,temperatureShift,shiftTiming,summarise,dayNote } from './insight.mjs';

const HOUR=36e5,DAY=24*HOUR,$=id=>document.getElementById(id),finite=Number.isFinite;
const PARTS=[['Night',0,6],['Morning',6,12],['Afternoon',12,18],['Evening',18,24]];
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const n1=v=>v.toFixed(1);
let ctx=null,view=null,openDays=new Set(),cache=null;

// ---- Icons ----------------------------------------------------------------
const CLOUD='<path d="M9 25a6 6 0 0 1 .6-12A8 8 0 0 1 25 15.200a5 5 0 0 1-.6 9.800Z" fill="#a9b6c6"/>';
const drops=(n,color='#257de0')=>Array.from({length:n},(_,i)=>`<path d="M${16+(i-(n-1)/2)*5} 26.500l-1.500 4" stroke="${color}" stroke-width="2" stroke-linecap="round"/>`).join('');
const RAYS=Array.from({length:8},(_,i)=>{const a=i*Math.PI/4;return`<path d="M${n1(16+10*Math.cos(a))} ${n1(16+10*Math.sin(a))}L${n1(16+13*Math.cos(a))} ${n1(16+13*Math.sin(a))}" stroke="#f0a51c" stroke-width="2" stroke-linecap="round"/>`}).join('');
const MOON='<path d="M20 5a11 11 0 1 0 7 16A9.500 9.500 0 0 1 20 5Z" fill="#7d8fb3"/>';
const ICONS={
  sunny:`<circle cx="16" cy="16" r="6.500" fill="#f5b427"/>${RAYS}`,clear:MOON,
  bright:`<circle cx="21" cy="11" r="6" fill="#f5b427"/>${CLOUD}`,partlyNight:`<g transform="translate(9 -2) scale(.7)">${MOON}</g>${CLOUD}`,
  cloudy:CLOUD,showers:CLOUD+drops(1),rain:CLOUD+drops(2),heavy:CLOUD.replace('#a9b6c6','#76869b')+drops(3,'#174e96'),
  snow:`${CLOUD}<circle cx="12" cy="29" r="1.600" fill="#6aa5d8"/><circle cx="18" cy="30" r="1.600" fill="#6aa5d8"/>`,
};
const icon=(key,size=32)=>`<svg class="wx" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">${ICONS[key]||ICONS.cloudy}</svg>`;
function describeCode(code,day) {
  if (code<=1) return [day?'sunny':'clear',day?(code?'Mostly sunny':'Sunny'):(code?'Mostly clear':'Clear')];
  if (code===2) return [day?'bright':'partlyNight','Partly cloudy'];
  if (code===3) return ['cloudy','Overcast'];
  if (code<=48) return ['cloudy','Fog'];
  if (code<=57) return ['showers','Drizzle'];
  if ((code>=71&&code<=77)||code===85||code===86) return ['snow','Snow'];
  if (code>=95) return ['heavy','Thunderstorms'];
  return code===65||code===67||code===82?['heavy','Heavy rain']:code===61||code===80?['showers','Light rain']:['rain','Rain'];
}

// ---- Formatting -----------------------------------------------------------
const deg=v=>{const c=convert(v,'temperature',ctx.units);return c==null?'—':`${Math.round(c)}°`.replace(/^-0°/,'0°')};
const wind=v=>finite(v)?`${Math.round(convert(v,'wind',ctx.units))} ${unitFor('wind',ctx.units)}`:'—';
const rainNumber=v=>{const c=convert(v,'precipitation',ctx.units),us=ctx.units==='us';return c<(us?.01:.1)?'0':us?c.toFixed(2):c<3?c.toFixed(1):String(Math.round(c))};
const rainRange=(a,b)=>rainNumber(a)===rainNumber(b)?`${rainNumber(b)} ${unitFor('precipitation',ctx.units)}`:`${rainNumber(a)} to ${rainNumber(b)} ${unitFor('precipitation',ctx.units)}`;
const clock=t=>ctx.formatDate(new Date(t),{hour:'2-digit',minute:'2-digit'});
const hourOf=t=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:ctx.timeZone,hour:'2-digit',hourCycle:'h23'}).format(t));
const pct=v=>finite(v)?`${Math.round(v)}%`:'—';
function wording() {
  const today=ctx.dateKey(new Date()),tomorrow=ctx.dateKey(new Date(Date.now()+DAY)),key=t=>ctx.dateKey(new Date(t));
  const name=(t,start)=>{const s=key(t)===today?'today':key(t)===tomorrow?'tomorrow':ctx.formatDate(new Date(t),{weekday:'long'});return start?s[0].toUpperCase()+s.slice(1):s};
  const part=t=>{const h=hourOf(t);return h<6?'overnight':h<12?'morning':h<18?'afternoon':'evening'};
  return {temp:deg,wind,rainRange,name,part,on:t=>key(t)===today||key(t)===tomorrow?name(t):`on ${name(t)}`,until:t=>`until ${name(t)}`,
    degrees:v=>`${Math.round(ctx.units==='us'?v*1.8:v)}°`,
    partOf:t=>{const p=part(t);return p==='overnight'?`early ${name(t)}`:key(t)===today?`this ${p}`:`${name(t)} ${p}`}};
}

// ---- Data -----------------------------------------------------------------
function build() {
  const now=Date.now(),{models,times,range}=ctx,t0=+times[0],t1=+times.at(-1),week=ctx.dayStarts(now,now+7*DAY,ctx.timeZone).at(-1).time,until=Math.max(t1,week);
  // The headline and day list always cover a week, whatever the chart shows. A day needs the
  // same rain total as the "light rain" type, so its chance matches its weather types.
  const starts=ctx.dayStarts(now,until+2*DAY,ctx.timeZone),days=[],dayRain=Math.max(ctx.threshold,TYPE_LIMITS.showers);
  for (let i=0;i<starts.length-1&&starts[i].time<until;i++) {
    const start=starts[i].time,end=starts[i+1].time,from=Math.max(start,now);
    if (end-from<3*HOUR) continue;
    const day=windowSummary(models,from,end,dayRain);if(!day)continue;
    day.key=starts[i].key;day.dayStart=start;day.partial=from>start;
    day.parts=PARTS.map(([name,a,b])=>{const s=start+a*HOUR,e=b===24?end:start+b*HOUR;return e<=now+HOUR?{name,past:true}:{name,...windowSummary(models,Math.max(s,now),e,dayRain)}});
    if (day.partial&&ctx.conditions) for(const [k,limit,fn] of [['high',ctx.conditions.max,Math.max],['low',ctx.conditions.min,Math.min]]) if(day[k]&&finite(limit)) for(const q of ['p10','p25','median','p75','p90'])day[k][q]=fn(day[k][q],limit);
    days.push(day);
  }
  const steps=range===48?1:range===168?3:6,blocks=[];
  for (const start of starts) for(let h=0;h<24;h+=steps){const a=start.time+h*HOUR,b=a+steps*HOUR;if(b<=t0||a>=t1)continue;const s=windowSummary(models,Math.max(a,t0),b,ctx.threshold);if(s)blocks.push({...s,start:Math.max(a,t0),end:Math.min(b,t1)})}
  return {days,blocks,shift:temperatureShift(models,now,week+DAY)};
}

export function renderOverview(context) {
  ctx=context;
  const usable=ctx.models.length>0;
  $('overview-empty').hidden=usable;
  for (const id of ['forecast-head','timeline','day-section']) $(id).hidden=!usable;
  if (!usable){view=null;return}
  const id=[ctx.dataId,ctx.threshold,ctx.timeZone,ctx.range].join('|');
  if (cache?.id!==id) cache={id,...build()};
  renderHead();renderNow();drawTimeline();renderDays();
}

function renderHead() {
  const s=summarise(cache.days.slice(0,7),cache.shift,wording());
  $('headline').textContent=s?.headline||'Forecast';
  $('summary').textContent=s?.text.join(' ')||'';
}

function sunTimes() {
  const start=ctx.dayStarts(Date.now(),Date.now()+HOUR,ctx.timeZone)[0].time;let rise=null,set=null,last=solarElevation(new Date(start),ctx.lat,ctx.lon);
  for(let t=start+5*6e4;t<start+DAY;t+=5*6e4){const e=solarElevation(new Date(t),ctx.lat,ctx.lon);if(last<-.83&&e>=-.83)rise=t;if(last>=-.83&&e<-.83)set=t;last=e}
  return {rise,set};
}
function renderNow() {
  const c=ctx.conditions,el=$('now');if(!c||!finite(c.temperature)){el.hidden=true;return}
  const [key,label]=describeCode(c.code??3,c.day),{rise,set}=sunTimes();
  const facts=[['Feels like',deg(c.apparent)],['Wind',`${wind(c.wind)} ${compass(c.direction)}`],['Gusts',wind(c.gust)],['Humidity',pct(c.humidity)],['Dew point',deg(c.dew)],['Pressure',finite(c.pressure)?`${Math.round(c.pressure)} hPa`:'—'],['Sunrise',rise?clock(rise):'None today'],['Sunset',set?clock(set):'None today']];
  el.innerHTML=`<div class="now-main">${icon(key,56)}<p><b>${deg(c.temperature)}</b><span>${label} at ${clock(c.time)}</span></p></div><dl>${facts.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  el.hidden=false;
}

// ---- Timeline -------------------------------------------------------------
const TOP=30,LANES=[{key:'t2m',type:'temperature',title:'Temperature',h:170,span:8,full:2.5},{key:'rain',title:'Chance of rain',h:84},{key:'wind',type:'wind',title:'Wind',h:100,span:8,zero:true,full:3.5}],HEAD=52,FOOT=26;
const pathOf=points=>{let d='',pen=false;for(const [x,y] of points){if(y==null){pen=false;continue}d+=`${pen?'L':'M'}${n1(x)} ${n1(y)}`;pen=true}return d};
function rainColor(intensity){return intensity>=2?'#174e96':intensity>=.5?'#3f86dc':'#7fb0ec'}

function drawTimeline() {
  const scroller=$('tl-scroll'),{times,range,detail}=ctx,t0=+times[0],t1=+times.at(-1),spanDays=(t1-t0)/DAY;
  const W=Math.max(280,scroller.clientWidth,Math.round(spanDays*(range===48?320:range===168?92:62))),x=t=>(t-t0)/(t1-t0)*W;
  const stride=range===360?2:1,sample=times.filter((_,i)=>i%stride===0||i===times.length-1);
  const nights=ctx.nightSpans(times,x),days=ctx.dayStarts(t0,t1,ctx.timeZone),out=[],defs=[],gutter=[],titles=[];
  let y=TOP;const lanes=[];
  const H=TOP+LANES.reduce((n,l)=>n+HEAD+l.h,0)+FOOT,body=H-FOOT;
  for(const [a,b] of nights)out.push(`<rect x="${n1(a)}" y="${TOP}" width="${n1(b-a)}" height="${body-TOP}" class="night"/>`);
  days.forEach((d,i)=>{
    const a=Math.max(t0,d.time),b=Math.min(t1,days[i+1]?.time??d.time+DAY),w=x(b)-x(a);
    if(d.time>t0)out.push(`<path d="M${n1(x(d.time))} ${TOP-24}V${body}" class="day-line"/>`);
    if(w>=44)out.push(`<text x="${n1(x(a)+8)}" y="17" class="day-label">${ctx.formatDate(new Date(a),w>=74?{weekday:'short',day:'numeric'}:{weekday:'short'})}</text>`);
    if(range===48)for(let h=6;h<24;h+=6){const t=d.time+h*HOUR;if(t>t0+HOUR&&t<t1-HOUR)out.push(`<text x="${n1(x(t))}" y="${H-8}" class="hour-label">${String(h).padStart(2,'0')}:00</text>`)}
  });
  for (const lane of LANES) {
    const top=y+HEAD,bot=top+lane.h;titles.push({lane,y:y+8});
    if (lane.key==='rain') {
      for(const v of [0,50,100]){const yy=bot-v/100*lane.h;out.push(`<path d="M0 ${n1(yy)}H${W}" class="grid"/>`);gutter.push([yy,`${v}%`])}
      for (const b of cache.blocks) {
        const xa=x(b.start)+1,w=Math.min(24,Math.max(1,x(b.end)-x(b.start)-2)),left=xa+(x(b.end)-x(b.start)-2-w)/2,h=b.chance/100*lane.h,r=Math.min(4,w/2,h);
        if(h>=1)out.push(`<path d="M${n1(left)} ${bot}V${n1(bot-h+r)}q0 ${-r} ${r} ${-r}h${n1(w-2*r)}q${r} 0 ${r} ${r}V${bot}Z" fill="${rainColor(b.intensity)}"/>`);
      }
      lanes.push({lane,top,bot});y=bot;continue;
    }
    const stats=sample.map(t=>({t:+t,s:ctx.stats(lane.key,t)})).filter(p=>p.s);
    const shown=detail==='members'?['min','max']:['p10','p90'];let lo=Infinity,hi=-Infinity;
    for(const {s} of stats){lo=Math.min(lo,s[shown[0]]);hi=Math.max(hi,s[shown[1]])}
    const gusts=lane.key==='wind'&&detail==='range'?sample.map(t=>({t:+t,s:ctx.stats('gust',t)})).filter(p=>p.s):[];for(const {s} of gusts)hi=Math.max(hi,s.median);
    const factor=lane.type==='temperature'&&ctx.units==='us'?1.8:lane.type==='wind'&&ctx.units!=='metric'?2.24:1;
    const scale=niceScale(lo,hi,{zero:lane.zero,minSpan:lane.span*factor,maxTicks:Math.floor(lane.h/32)}),Y=v=>finite(v)?bot-(v-scale.lo)/(scale.hi-scale.lo)*lane.h:null;
    for(const tick of scale.ticks){out.push(`<path d="M0 ${n1(Y(tick))}H${W}" class="grid"/>`);gutter.push([Y(tick),`${tickLabel(tick,scale.step)}${lane.type==='temperature'?'°':''}`])}
    // Fading: the same amount of colour is spread over a wider range, so doubt looks pale.
    const stops=stats.filter((_,i)=>i%Math.max(1,Math.round(6/stride))===0).map(({t,s})=>`<stop offset="${((t-t0)/(t1-t0)).toFixed(4)}" stop-opacity="${Math.max(.2,Math.min(1,lane.full*factor/Math.max(.1,s.p90-s.p10))).toFixed(2)}"/>`).join('');
    defs.push(`<linearGradient id="fade-${lane.key}" gradientUnits="userSpaceOnUse" x1="0" x2="${W}" y1="0" y2="0">${stops}</linearGradient>`);
    const band=(a,b)=>`${pathOf(stats.map(p=>[x(p.t),Y(p.s[b])]))}${pathOf(stats.map(p=>[x(p.t),Y(p.s[a])]).reverse()).replace('M','L')}Z`;
    const zero=lane.type==='temperature'?convert(0,'temperature',ctx.units):null;
    if(stats.length&&detail!=='members')out.push(`<path d="${band('p10','p90')}" fill="url(#fade-${lane.key})" class="band outer"/><path d="${band('p25','p75')}" fill="url(#fade-${lane.key})" class="band inner"/>`);
    if(zero!=null&&zero>scale.lo&&zero<scale.hi)out.push(`<path d="M0 ${n1(Y(zero))}H${W}" class="freezing"/><text x="${W-6}" y="${n1(Y(zero)-5)}" class="anno" text-anchor="end">Freezing</text>`);
    if(detail==='members')for(const model of ctx.models){let d='';for(const series of model.vars[lane.key]?.members||[])d+=pathOf(sample.map(t=>{const i=ctx.modelIndex(model,t);return[x(+t),i<0?null:Y(convert(series[i],lane.type,ctx.units))]}));out.push(`<path d="${d}" class="member" stroke="${model.color}"/>`)}
    if(gusts.length&&detail==='range')out.push(`<path d="${pathOf(gusts.map(p=>[x(p.t),Y(p.s.median)]))}" class="gust"/>`);
    if(detail==='range')out.push(`<path d="${pathOf(stats.map(p=>[x(p.t),Y(p.s.median)]))}" class="median"/>`);
    else for(const model of ctx.models)out.push(`<path d="${pathOf(sample.map(t=>[x(+t),Y(ctx.modelStats(model,lane.key,t)?.median)]))}" class="median" style="stroke:${model.color}"/>`);
    if(lane.key==='t2m'){
      if(detail==='range')out.push(extremes(stats,x,Y,days,t0,t1,W));
      const s=cache.shift;
      if(s&&s.time<t1){const a=Math.max(4,x(s.early)),b=Math.min(W-4,Math.max(a+6,x(s.late))),flip=(a+b)/2>W-90?'end':(a+b)/2<90?'start':'middle',yy=bot-5;out.push(`<path d="M${n1(a)} ${yy-4}v8M${n1(a)} ${yy}H${n1(b)}M${n1(b)} ${yy-4}v8" class="bracket"/><circle cx="${n1(x(s.time))}" cy="${yy}" r="4" class="bracket-dot"/><text x="${n1((a+b)/2)}" y="${yy-11}" text-anchor="${flip}" class="anno strong">${s.change<0?'Colder':'Milder'} air arrives</text>`)}
    }
    lanes.push({lane,top,bot,Y});y=bot;
  }
  // Say where a model's data stops: the spread after that point covers fewer models.
  const ends=ctx.models.map(m=>({m,t:+m.times.findLast((_,i)=>m.vars.t2m.members.some(s=>finite(s[i])))})).filter(e=>e.t<t1-6*HOUR&&e.t>t0);
  ends.forEach(({m,t},i)=>out.push(`<path d="M${n1(x(t))} ${TOP}V${body}" class="model-end"/><text x="${n1(x(t)-5)}" y="${TOP+14+i*13}" text-anchor="end" class="anno">${esc(m.short)} ends</text>`));
  out.push(`<g id="tl-cursor" hidden><path d="M0 ${TOP}V${body}"/></g>`);
  const keep=scroller.scrollLeft;
  $('tl-svg').outerHTML=`<svg id="tl-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="Timeline of temperature, chance of rain and wind. Use the left and right arrow keys to read values. The day list below holds the same information as text."><defs>${defs.join('')}</defs>${out.join('')}</svg>`;
  scroller.scrollLeft=keep;
  $('tl-gutter').innerHTML=`<svg width="44" height="${H}" aria-hidden="true">${gutter.map(([yy,t])=>`<text x="38" y="${n1(yy+4)}" text-anchor="end">${t}</text>`).join('')}</svg>`;
  $('tl-titles').innerHTML=titles.map(({lane,y})=>`<div style="top:${y}px"><h3>${lane.title}</h3><p data-lane="${lane.key}"></p></div>`).join('');
  view={x,t0,t1,W,lanes};
  $('tl-legend').innerHTML=legend();
  bindTimeline();showCursor(null);
}

function extremes(stats,x,Y,days,t0,t1,W) {
  let out='';const placed=[];
  days.forEach((d,i)=>{
    const end=days[i+1]?.time??d.time+DAY,inDay=stats.filter(p=>p.t>=d.time&&p.t<end);if(inDay.length<4||(Math.min(end,t1)-Math.max(d.time,t0))<12*HOUR)return;
    const hi=inDay.reduce((a,b)=>b.s.median>a.s.median?b:a),lo=inDay.reduce((a,b)=>b.s.median<a.s.median?b:a);
    for(const [p,dy] of hi.s.median-lo.s.median<1.5?[[hi,-11]]:[[hi,-11],[lo,20]]){const xx=x(p.t),yy=Y(p.s.median)+dy;if(placed.some(([a,b])=>Math.abs(a-xx)<30&&Math.abs(b-yy)<18))continue;placed.push([xx,yy]);out+=`<circle cx="${n1(xx)}" cy="${n1(Y(p.s.median))}" r="4" class="point"/><text x="${n1(Math.max(14,Math.min(W-14,xx)))}" y="${n1(Y(p.s.median)+dy)}" class="value">${Math.round(p.s.median)}°</text>`}
  });
  return out;
}

function legend() {
  const swatch=(css,text)=>`<span><i style="${css}"></i>${text}</span>`,models=ctx.models.map(m=>swatch(`background:${m.color};height:3px`,esc(m.name)));
  const rain=`<span class="ramp"><i style="background:#7fb0ec"></i><i style="background:#3f86dc"></i><i style="background:#174e96"></i>Rain bars: taller is likelier, darker is heavier if it falls</span>`;
  if(ctx.detail==='models')return models.join('')+swatch('background:rgba(20,33,61,.18)','8 in 10 forecasts')+rain;
  if(ctx.detail==='members')return models.join('')+'<span>Thin lines are single forecasts, bold lines are each model’s middle</span>'+rain;
  return swatch('background:var(--ink);height:3px','Middle forecast')+swatch('background:linear-gradient(90deg,rgba(20,33,61,.55),rgba(20,33,61,.08))','8 in 10 forecasts, paler where they disagree')+swatch('background:var(--ink-3);height:2px','Gusts')+rain;
}

function showCursor(time) {
  if(!view)return;const g=$('tl-cursor');view.cursor=time;
  const label=$('tl-time');
  if(time==null){g.setAttribute('hidden','');label.textContent='Point at the chart, or tap it, to read any hour';for(const p of document.querySelectorAll('[data-lane]'))p.textContent='';return}
  g.removeAttribute('hidden');g.setAttribute('transform',`translate(${n1(view.x(time))} 0)`);
  const t=new Date(time);label.textContent=ctx.formatDate(t,{weekday:'long',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  g.querySelectorAll('circle').forEach(c=>c.remove());
  const per=(key,fmt)=>ctx.detail==='range'||ctx.models.length<2?'':ctx.models.map(m=>{const s=ctx.modelStats(m,key,t);return s?`, ${m.short} ${fmt(s.median)}`:''}).join('');
  for (const {lane,Y} of view.lanes) {
    const p=document.querySelector(`[data-lane="${lane.key}"]`);let text='No data';
    if(lane.key==='rain'){const b=cache.blocks.find(b=>time>=b.start&&time<=b.end);if(b)text=`${pct(b.chance)} between ${clock(b.start)} and ${clock(b.end)}${b.chance>=1&&b.total?`, ${rainRange(b.total.p10,b.total.p90)}`:''}`}
    else{
      const s=ctx.stats(lane.key,t),g2=lane.key==='wind'?ctx.stats('gust',t):null,unit=lane.key==='wind'?` ${unitFor('wind',ctx.units)}`:'°',r=v=>`${Math.round(v)}`;
      if(s){text=`${r(s.median)}${unit}, likely ${r(s.p10)} to ${r(s.p90)}${unit}${g2?`, gusts ${r(g2.median)}${unit}`:''}${per(lane.key,v=>r(v)+(lane.key==='wind'?'':'°'))}`;const c=document.createElementNS('http://www.w3.org/2000/svg','circle');c.setAttribute('cy',n1(Y(s.median)));c.setAttribute('r','4.500');if(ctx.detail==='range')g.append(c)}
    }
    p.textContent=text;
  }
}

function bindTimeline() {
  const svg=$('tl-svg'),at=e=>{const r=svg.getBoundingClientRect(),raw=view.t0+(e.clientX-r.left)/r.width*(view.t1-view.t0);return Math.max(view.t0,Math.min(view.t1,view.t0+Math.round((raw-view.t0)/HOUR)*HOUR))};
  svg.addEventListener('pointermove',e=>{if(e.pointerType==='mouse')showCursor(at(e))});
  svg.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')showCursor(null)});
  svg.addEventListener('click',e=>showCursor(at(e)));
  svg.addEventListener('keydown',e=>{
    if(e.key==='Escape')return showCursor(null);if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();
    const next=view.cursor==null?view.t0:Math.max(view.t0,Math.min(view.t1,view.cursor+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?6:1)*HOUR));showCursor(next);
    const s=$('tl-scroll'),xx=view.x(next);if(xx<s.scrollLeft+30||xx>s.scrollLeft+s.clientWidth-30)s.scrollLeft=xx-s.clientWidth/2;
  });
}
export function resizeOverview(){if(view&&!$('overview').hidden)drawTimeline()}

// ---- Day list -------------------------------------------------------------
function renderDays() {
  const days=cache.days,words=wording(),lo=Math.min(...days.map(d=>d.low?.p10??Infinity)),hi=Math.max(...days.map(d=>d.high?.p90??-Infinity)),pos=v=>(v-lo)/Math.max(1,hi-lo)*100;
  $('days').innerHTML=days.map(d=>{
    const chance=ctx.chances?.get(d.key),types=chance?WEATHER_TYPES.map(t=>({...t,name:chance.daylight?t.label:t.night||t.label,pct:chance.types[t.key]})).filter(t=>t.pct>=.5):[],{top,second}=likelyType(types);
    const nightIcon=top&&!chance.daylight?{sunny:'clear',bright:'partlyNight'}[top.key]:null,note=dayNote(d,cache.shift,words),date=new Date(d.dayStart+12*HOUR);
    const bar=d.high&&d.low?`<span class="temp-bar"><span class="track"><i class="reach" style="left:${n1(pos(d.low.p10))}%;right:${n1(100-pos(d.high.p90))}%;--a:${n1(100*(d.low.median-d.low.p10)/Math.max(.1,d.high.p90-d.low.p10))}%;--b:${n1(100*(d.high.median-d.low.p10)/Math.max(.1,d.high.p90-d.low.p10))}%"></i><i class="core" style="left:${n1(pos(d.low.median))}%;right:${n1(100-pos(d.high.median))}%"></i><b class="lo" style="right:${n1(100-pos(d.low.p10))}%">${deg(d.low.median)}</b><b class="hi" style="left:${n1(pos(d.high.p90))}%">${deg(d.high.median)}</b></span></span>`:'';
    return `<details class="day" data-day="${d.key}"${openDays.has(d.key)?' open':''}><summary>
      <span class="d-name"><b>${d.partial?'Rest of today':ctx.formatDate(date,{weekday:'long'})}</b><small>${ctx.formatDate(date,{day:'numeric',month:'short'})}</small></span>
      <span class="d-type">${top?`${icon(nightIcon||top.key)}<span>${top.name}${second?`<small>or ${second.name.toLowerCase()}</small>`:''}</span>`:''}</span>
      <span class="d-temp">${bar}</span>
      <span class="d-rain"><b>${pct(d.chance)}</b><small>${d.total&&d.chance>=5?rainRange(d.total.p10,d.total.p90):'dry'}</small></span>
      <span class="d-gust"><b>${wind(d.gust?.median)}</b><small>gusts</small></span>
      ${note?`<span class="d-note">${esc(note)}</span>`:''}</summary>${dayDetail(d,types,chance)}</details>`}).join('');
  for(const el of document.querySelectorAll('#days details'))el.addEventListener('toggle',()=>el.open?openDays.add(el.dataset.day):openDays.delete(el.dataset.day));
}
// First decide wet or dry, then name the likeliest type in that group. Taking the largest
// single type would show rain on a mostly dry day, because the dry days split three ways.
function likelyType(types) {
  const wetKeys=['showers','rain','heavy','snow'],sum=list=>list.reduce((n,t)=>n+t.pct,0),sorted=[...types].sort((a,b)=>b.pct-a.pct),wet=sorted.filter(t=>wetKeys.includes(t.key)),dry=sorted.filter(t=>!wetKeys.includes(t.key));
  const [lead,other]=sum(wet)>=50?[wet,dry]:[dry,wet],rest=[lead[1],other[0]].filter(t=>t?.pct>=25).sort((a,b)=>b.pct-a.pct);
  return {top:lead[0],second:rest[0]};
}
function dayDetail(d,types,chance) {
  const span=(s,f)=>s?`${f(s.p10)} to ${f(s.p90)}`:'—',row=(name,p,color)=>`<tr><th scope="row">${color?`<i style="background:${color}"></i>`:''}${esc(name)}</th>${p.past||!p.high&&!p.total?`<td colspan="4">${p.past?'Already passed':'No data'}</td>`:`<td>${pct(p.chance)}</td><td>${p.total?span(p.total,rainNumber):'—'}</td><td>${span(p.low&&p.high?{p10:p.low.p10,p90:p.high.p90}:null,deg)}</td><td>${span(p.gust,v=>Math.round(convert(v,'wind',ctx.units)))}</td>`}</tr>`;
  const table=(caption,rows)=>`<div class="d-table"><table><caption>${caption}</caption><thead><tr><th></th><th scope="col">Chance of rain</th><th scope="col">Rain, ${unitFor('precipitation',ctx.units)}</th><th scope="col">Temperature</th><th scope="col">Gusts, ${unitFor('wind',ctx.units)}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const risks=[];if(chance?.frost>=5)risks.push(`${pct(chance.frost)} chance of frost`);if(chance?.gust>=5)risks.push(`${pct(chance.gust)} chance of gusts over ${wind(20)}`);
  return `<div class="day-detail">${types.length?`<div class="types"><div class="type-bar">${types.map(t=>`<i style="flex:${n1(t.pct)} 1 0;background:${t.color}"></i>`).join('')}</div><p>${types.filter(t=>t.pct>=3).map(t=>`<span><i style="background:${t.color}"></i>${t.name} ${pct(t.pct)}</span>`).join('')}</p></div>`:''}${risks.length?`<p class="risk">${risks.join('. ')}.</p>`:''}<div class="d-tables">${table('Through the day',d.parts.map(p=>row(p.name,p)).join(''))}${table('What each model says',d.models.map(m=>row(m.short,m,m.color)).join(''))}</div></div>`;
}
