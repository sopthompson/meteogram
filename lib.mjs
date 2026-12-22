export const MODEL_DEFS = [
  { id:'ecmwf_ifs025', name:'ECMWF IFS', short:'IFS', members:51, horizon:360, color:'#6a4ce2' },
  { id:'ecmwf_aifs025', name:'ECMWF AIFS', short:'AIFS', members:51, horizon:360, color:'#e8622a' },
  { id:'gfs025', name:'NOAA GEFS', short:'GEFS', members:31, horizon:240, color:'#00b894' },
  { id:'icon_seamless', name:'DWD ICON EPS', short:'ICON', members:40, horizon:180, color:'#f2a600' },
  { id:'gem_global', name:'CMC GEPS', short:'GEPS', members:21, horizon:384, color:'#ee7fac' },
];

export const VARIABLE_DEFS = [
  { key:'t2m', api:'temperature_2m', title:'2 m temperature', type:'temperature', color:'#c43b48', h:150, span:5 },
  { key:'precip', api:'precipitation', title:'Hourly precipitation', type:'precipitation', color:'#007caa', zero:true, h:104, span:1 },
  { key:'precipAccum', title:'Cumulative precipitation', type:'precipitation', color:'#005f73', zero:true, h:112, span:5 },
  { key:'wind', api:'wind_speed_10m', title:'10 m wind & gusts', type:'wind', color:'#2e7d4f', zero:true, gust:'gust', h:116, span:5 },
  { key:'direction', api:'wind_direction_10m', title:'Wind direction', type:'direction', color:'#227c72', fixed:[0,360], h:84 },
  { key:'cloud', api:'cloud_cover', title:'Cloud cover', type:'percent', color:'#607d8b', fixed:[0,100], h:88 },
  { key:'mslp', api:'pressure_msl', title:'Mean sea-level pressure', type:'pressure', color:'#76519a', h:104, span:10 },
  { key:'snow', api:'snowfall', title:'Snowfall', type:'snowfall', color:'#4386a8', zero:true, h:90, span:1 },
  { key:'freezing', api:'freezing_level_height', title:'Freezing level', type:'height', color:'#306fa3', zero:true, h:100, span:500 },
];

export const API_VARIABLES = [...VARIABLE_DEFS.map(v=>v.api).filter(Boolean),'wind_gusts_10m'].join(',');

const COUNTRY_ALIASES={uk:'GB','united kingdom':'GB',gb:'GB',usa:'US','united states':'US',us:'US',canada:'CA',australia:'AU','new zealand':'NZ',ireland:'IE',france:'FR',germany:'DE',spain:'ES',italy:'IT',netherlands:'NL',belgium:'BE',switzerland:'CH'};
export function parsePlaceQuery(query) {
  const clean=query.trim().replace(/\s+/g,' '),lower=clean.toLowerCase();
  for(const alias of Object.keys(COUNTRY_ALIASES).sort((a,b)=>b.length-a.length))if(lower.endsWith(` ${alias}`)||lower.endsWith(`, ${alias}`)){const name=clean.slice(0,clean.length-alias.length).replace(/[\s,]+$/,'');if(name)return{name,countryCode:COUNTRY_ALIASES[alias]}}
  const match=clean.match(/^(.*?)[,\s]+([A-Z]{2})$/);return match&&match[1]?{name:match[1].trim(),countryCode:match[2]}:{name:clean,countryCode:null};
}

export function quantile(sorted,q) {
  if (!sorted.length) return null;
  const p=(sorted.length-1)*q,b=Math.floor(p),r=p-b;
  return sorted[b+1]===undefined?sorted[b]:sorted[b]+r*(sorted[b+1]-sorted[b]);
}

export function statsAt(members,index,threshold=.2) {
  const values=members.map(m=>m[index]).filter(Number.isFinite).sort((a,b)=>a-b);
  if (!values.length) return null;
  return { min:values[0],p10:quantile(values,.1),p25:quantile(values,.25),median:quantile(values,.5),p75:quantile(values,.75),p90:quantile(values,.9),max:values.at(-1),probability:100*values.filter(v=>v>=threshold).length/values.length,count:values.length };
}

export function circularMeanAt(members,index) {
  const values=members.map(m=>m[index]).filter(Number.isFinite);if(!values.length)return null;
  const rad=Math.PI/180,sin=values.reduce((n,v)=>n+Math.sin(v*rad),0),cos=values.reduce((n,v)=>n+Math.cos(v*rad),0);
  return (Math.atan2(sin,cos)/rad+360)%360;
}

export function equalWeightedStats(memberSets,index,threshold=.2,sampleCount=41) {
  const mixture=[];
  for (const members of memberSets) {
    const values=members.map(m=>m[index]).filter(Number.isFinite).sort((a,b)=>a-b);if(!values.length)continue;
    for(let i=0;i<sampleCount;i++)mixture.push(quantile(values,(i+.5)/sampleCount));
  }
  return statsAt(mixture.map(value=>[value]),0,threshold);
}

export function parseUtc(value) {
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value)?value:`${value}Z`);
}

export function normalizeModel(json,def) {
  if (!json?.hourly?.time) throw new Error(`${def.name}: response has no hourly data`);
  const hourly=json.hourly,vars={};
  for (const variable of VARIABLE_DEFS.filter(v=>v.api).concat({key:'gust',api:'wind_gusts_10m',type:'wind'})) {
    const members=Object.keys(hourly)
      .filter(k=>k.startsWith(`${variable.api}_member`))
      .sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))
      .map(k=>hourly[k]);
    if (members.length || hourly[variable.api]) vars[variable.key]={members,control:hourly[variable.api]||null};
  }
  if(vars.precip){const accumulate=series=>{let total=0;return series.map(value=>Number.isFinite(value)?total+=value:null)};vars.precipAccum={members:vars.precip.members.map(accumulate),control:vars.precip.control?accumulate(vars.precip.control):null}}
  return { ...def, times:hourly.time.map(parseUtc), vars, latitude:json.latitude, longitude:json.longitude, elevation:json.elevation, timezone:json.timezone, fetchedAt:Date.now() };
}

export function niceBounds(lo,hi,fixed) {
  if (fixed) return {lo:fixed[0],hi:fixed[1],step:(fixed[1]-fixed[0])/4};
  if (!Number.isFinite(lo)||!Number.isFinite(hi)) return {lo:0,hi:1,step:.25};
  if (lo===hi) { lo-=1; hi+=1; }
  const span=hi-lo,base=10**Math.floor(Math.log10(span/4));
  let step=base;
  for (const m of [1,2,2.5,5,10]) if (span/(base*m)<=6) { step=base*m; break; }
  return {lo:Math.floor(lo/step)*step,hi:Math.ceil(hi/step)*step,step};
}

export function convert(value,type,units='metric') {
  if (!Number.isFinite(value)) return null;
  if (type==='temperature'&&units==='us') return value*9/5+32;
  if (type==='wind') return units==='metric'?value:units==='uk'?value*2.236936:value*2.236936;
  if (type==='precipitation'&&units==='us') return value/25.4;
  if (type==='snowfall'&&units==='us') return value/2.54;
  if (type==='height'&&units==='us') return value*3.28084;
  return value;
}

export function unitFor(type,units='metric') {
  return {temperature:units==='us'?'°F':'°C',wind:units==='metric'?'m/s':'mph',precipitation:units==='us'?'in':'mm',snowfall:units==='us'?'in':'cm',percent:'%',pressure:'hPa',direction:'°',height:units==='us'?'ft':'m'}[type]||'';
}

export function compass(deg) {
  if (!Number.isFinite(deg)) return '—';
  return ['N','NE','E','SE','S','SW','W','NW'][Math.round((((deg%360)+360)%360)/45)%8];
}

export function formatValue(value,type,units='metric') {
  const v=convert(value,type,units); if (v==null) return '—';
  if (type==='direction') return `${v.toFixed(0)}° ${compass(v)}`;
  const digits=['pressure','height','direction','percent'].includes(type)?0:(Math.abs(v)<10?1:0);
  return `${v.toFixed(digits)} ${unitFor(type,units)}`;
}

export function nearestIndex(times,target) {
  if (!times.length) return -1;
  let lo=0,hi=times.length-1;
  while (lo<hi) { const mid=Math.floor((lo+hi)/2); if (times[mid].getTime()<target) lo=mid+1; else hi=mid; }
  if (lo>0&&Math.abs(times[lo-1]-target)<Math.abs(times[lo]-target)) return lo-1;
  return lo;
}

export function dailySummary(model,start=0,end=model.times.length,threshold=.2,timeZone='UTC') {
  const days=new Map(),temp=model.vars.t2m,precip=model.vars.precip,wind=model.vars.wind,direction=model.vars.direction,gust=model.vars.gust,cloud=model.vars.cloud;
  const hourOf=new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',hourCycle:'h23'});
  model.times.slice(start,end).forEach((date,offset)=>{
    const i=start+offset;
    const key=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
    if (!days.has(key)) days.set(key,{date,temps:[],wind:[],direction:[],gust:[],wet:[],indices:[],hours:[]});
    const d=days.get(key),ts=temp?statsAt(temp.members,i):null,ps=precip?statsAt(precip.members,i,threshold):null,ws=wind?statsAt(wind.members,i):null,ds=direction?circularMeanAt(direction.members,i):null,gs=gust?statsAt(gust.members,i):null;
    d.indices.push(i); if (ts) d.temps.push(ts.median); if (ps) d.wet.push(ps.probability); if (ws){d.wind.push(ws.median);d.direction.push(ds)} if(gs)d.gust.push(gs.median);
    const cs=cloud?statsAt(cloud.members,i):null;
    d.hours.push({hour:Number(hourOf.format(date)),...hourKind(ps,cs,Number.isFinite(model.latitude)&&Number.isFinite(model.longitude)?solarElevation(date,model.latitude,model.longitude)>0:null),prob:ps?ps.probability:null,cloud:cs?cs.median:null});
  });
  return [...days.values()].map(d=>{const totals=precip?.members.map(member=>d.indices.reduce((sum,i)=>sum+(Number.isFinite(member[i])?member[i]:0),0))||[],rain=totals.length?statsAt(totals.map(v=>[v]),0)?.median:null,wind=d.wind.length?Math.max(...d.wind):null,windIndex=d.wind.indexOf(wind);return{date:d.date,min:d.temps.length?Math.min(...d.temps):null,max:d.temps.length?Math.max(...d.temps):null,rain,wet:d.wet.length?Math.max(...d.wet):null,wind,direction:windIndex>=0?d.direction[windIndex]:null,gust:d.gust.length?Math.max(...d.gust):null,hours:d.hours}});
}

export function hourKind(precipStats,cloudStats,daylight) {
  if (precipStats&&precipStats.probability>=30) return {kind:'rain',level:precipStats.probability>=75?3:precipStats.probability>=50?2:1};
  if (daylight&&cloudStats&&cloudStats.median<60) return {kind:'sun',level:cloudStats.median<30?2:1};
  if (daylight===false) return {kind:'night',level:cloudStats?(cloudStats.median<30?2:cloudStats.median<60?1:0):null};
  return {kind:cloudStats?'cloud':null,level:null};
}

export function solarElevation(date,lat,lon) {
  const rad=Math.PI/180,n=date.getTime()/86400000+2440587.5-2451545,L=(280.460+.9856474*n)%360,g=(357.528+.9856003*n)%360;
  const lambda=L+1.915*Math.sin(g*rad)+.020*Math.sin(2*g*rad),epsilon=23.439-.0000004*n,decl=Math.asin(Math.sin(epsilon*rad)*Math.sin(lambda*rad))/rad;
  const gmst=(280.46061837+360.98564736629*n)%360,ra=Math.atan2(Math.cos(epsilon*rad)*Math.sin(lambda*rad),Math.cos(lambda*rad))/rad,ha=((gmst+lon-ra)%360+540)%360-180;
  return Math.asin(Math.sin(lat*rad)*Math.sin(decl*rad)+Math.cos(lat*rad)*Math.cos(decl*rad)*Math.cos(ha*rad))/rad;
}

// ---- Axis scaling -------------------------------------------------------

// Round, evenly spaced axis ticks. `zero` pins the axis to 0, `minSpan` stops a
// quiet signal from being magnified into noise, `maxTicks` follows panel height.
export function niceScale(lo,hi,{fixed,zero=false,minSpan=0,maxTicks=5}={}) {
  const build=(a,b,step)=>{const n=Math.round((b-a)/step);return{lo:a,hi:b,step,ticks:Array.from({length:n+1},(_,i)=>Number((a+i*step).toPrecision(12)))}};
  if (fixed) return build(fixed[0],fixed[1],(fixed[1]-fixed[0])/4);
  if (!Number.isFinite(lo)||!Number.isFinite(hi)) { lo=0; hi=zero?Math.max(minSpan,1):1; }
  if (zero) lo=0;
  if (hi<lo) hi=lo;
  if (hi-lo<minSpan||hi===lo) {
    const span=Math.max(minSpan,hi===lo?1:0);
    if (zero) hi=lo+span; else { const mid=(lo+hi)/2; lo=mid-span/2; hi=mid+span/2; }
  }
  const raw=(hi-lo)/Math.max(2,maxTicks),base=10**Math.floor(Math.log10(raw));
  const step=base*[1,2,5,10].find(m=>base*m>=raw*(1-1e-9));
  return build(zero?0:Math.floor(lo/step+1e-9)*step,Math.ceil(hi/step-1e-9)*step,step);
}

export function tickLabel(value,step) {
  let digits=0; while (digits<4&&Math.abs(step*10**digits-Math.round(step*10**digits))>1e-9) digits++;
  const text=value.toFixed(digits); return Number(text)===0?'0':text;
}

// Running total that starts at `start` (earlier points are blank). start < 0 keeps every point.
export function accumulateFrom(series,start=-1) {
  let total=0; return series.map((value,i)=>i<start?null:i===start?0:Number.isFinite(value)?total+=value:null);
}

// ---- Local calendar days --------------------------------------------------

const zoneFormats=new Map();
function zoneParts(ms,timeZone) {
  let format=zoneFormats.get(timeZone);
  if (!format) { format=new Intl.DateTimeFormat('en-US',{timeZone,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'}); zoneFormats.set(timeZone,format); }
  const out={}; for (const part of format.formatToParts(new Date(ms))) if (part.type!=='literal') out[part.type]=Number(part.value);
  return out;
}
export function zoneOffset(ms,timeZone) {
  const p=zoneParts(ms,timeZone); return Date.UTC(p.year,p.month-1,p.day,p.hour%24,p.minute,p.second)-Math.floor(ms/1000)*1000;
}
function localMidnight(year,month,day,timeZone) {
  const guess=Date.UTC(year,month-1,day),first=guess-zoneOffset(guess,timeZone); return guess-zoneOffset(first,timeZone);
}
// Local midnights from the day containing t0 up to t1, with calendar parts.
export function dayStarts(t0,t1,timeZone='UTC') {
  const p=zoneParts(t0,timeZone),out=[];
  for (let i=0;i<40000;i++) {
    const utc=new Date(Date.UTC(p.year,p.month-1,p.day+i)),year=utc.getUTCFullYear(),month=utc.getUTCMonth()+1,day=utc.getUTCDate(),time=localMidnight(year,month,day,timeZone);
    if (time>t1) break;
    out.push({time,year,month,day,weekday:utc.getUTCDay(),key:`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`});
  }
  return out;
}

// ---- Weather types and scenarios -----------------------------------------

export const WEATHER_TYPES = [
  { key:'sunny', label:'Sunny', night:'Clear', color:'#e07b00' },
  { key:'bright', label:'Sunny spells', night:'Clear spells', color:'#f5cf85' },
  { key:'cloudy', label:'Cloudy', color:'#7f8c97' },
  { key:'showers', label:'Light rain', color:'#b9aef0' },
  { key:'rain', label:'Rain', color:'#7b6fc4' },
  { key:'heavy', label:'Heavy rain', color:'#3f327f' },
  { key:'snow', label:'Snow', color:'#17a398' },
];
export const TYPE_LIMITS={ showers:.4, rain:2, heavy:10, snow:1, sunny:30, bright:70 };

// One member's day → one weather type. precip in mm, snow in cm, cloud in % (daytime mean).
export function classifyDay({precip=0,snow=0,cloud=null}) {
  if (snow>=TYPE_LIMITS.snow) return 'snow';
  if (precip>=TYPE_LIMITS.heavy) return 'heavy';
  if (precip>=TYPE_LIMITS.rain) return 'rain';
  if (precip>=TYPE_LIMITS.showers) return 'showers';
  if (!Number.isFinite(cloud)) return 'cloudy';
  return cloud<TYPE_LIMITS.sunny?'sunny':cloud<TYPE_LIMITS.bright?'bright':'cloudy';
}

function lowerBound(times,target) {
  let lo=0,hi=times.length; while (lo<hi) { const mid=(lo+hi)>>1; if (times[mid]<target) lo=mid+1; else hi=mid; } return lo;
}

// Per day and per member: totals and means used to classify and cluster.
// days: [{start,end}] in ms. A day the model covers less than 75% of is null.
export function memberDayFeatures(model,days,from=-Infinity) {
  const v=model.vars,times=model.times,count=Math.max(v.t2m?.members.length||0,v.precip?.members.length||0);
  const located=Number.isFinite(model.latitude)&&Number.isFinite(model.longitude);
  return days.map(day=>{
    const begin=Math.max(day.start,from),idx=[];
    for (let i=lowerBound(times,begin);i<times.length&&times[i]<day.end;i++) idx.push(i);
    if (!count||!idx.length||day.end-begin<3*36e5) return null;
    const step=idx.length>1?times[idx[1]]-times[idx[0]]:36e5;
    if (idx.length<.75*(day.end-begin)/step) return null;
    const light=idx.map(i=>located?solarElevation(times[i],model.latitude,model.longitude)>0:true),daylight=light.some(Boolean);
    const members=[];
    for (let j=0;j<count;j++) {
      let precip=0,wet=0,snow=0,cloudSum=0,cloudN=0,gust=-Infinity,tmin=Infinity,tmax=-Infinity,tsum=0,tn=0;
      idx.forEach((i,k)=>{
        const p=v.precip?.members[j]?.[i],s=v.snow?.members[j]?.[i],c=v.cloud?.members[j]?.[i],g=v.gust?.members[j]?.[i],t=v.t2m?.members[j]?.[i];
        if (Number.isFinite(p)) { precip+=Math.max(0,p); wet++; }
        if (Number.isFinite(s)) snow+=Math.max(0,s);
        if (Number.isFinite(c)&&(light[k]||!daylight)) { cloudSum+=c; cloudN++; }
        if (Number.isFinite(g)&&g>gust) gust=g;
        if (Number.isFinite(t)) { tsum+=t; tn++; if (t<tmin) tmin=t; if (t>tmax) tmax=t; }
      });
      members.push(wet<idx.length*.75&&tn<idx.length*.75?null:{precip,snow,cloud:cloudN?cloudSum/cloudN:null,gust:gust>-Infinity?gust:null,tmin:tn?tmin:null,tmax:tn?tmax:null,tmean:tn?tsum/tn:null});
    }
    return {members,daylight,partial:begin>day.start};
  });
}

// Chance of each weather type per day, as a percentage. Every model carries equal
// weight however many members it has. Also gives frost and strong-gust chances.
export function weatherTypeChances(models,days,{from=-Infinity,frost=0,gust=20}={}) {
  const per=models.map(model=>memberDayFeatures(model,days,from));
  return days.map((day,d)=>{
    const types=Object.fromEntries(WEATHER_TYPES.map(t=>[t.key,0]));
    let used=0,members=0,frostChance=0,gustChance=0,daylight=false,partial=false;
    for (const features of per) {
      const f=features[d],list=f?.members.filter(Boolean)||[];
      if (!list.length) continue;
      used++; members+=list.length; daylight||=f.daylight; partial||=f.partial;
      for (const m of list) {
        types[classifyDay(m)]+=1/list.length;
        if (m.tmin!=null&&m.tmin<=frost) frostChance+=1/list.length;
        if (m.gust!=null&&m.gust>=gust) gustChance+=1/list.length;
      }
    }
    if (!used) return null;
    for (const key of Object.keys(types)) types[key]*=100/used;
    return {types,frost:100*frostChance/used,gust:100*gustChance/used,models:used,members,daylight,partial};
  });
}

function mulberry32(seed) {
  return ()=>{ seed=(seed+0x6D2B79F5)|0; let t=Math.imul(seed^(seed>>>15),1|seed); t=(t+Math.imul(t^(t>>>7),61|t))^t; return ((t^(t>>>14))>>>0)/4294967296; };
}
const dist2=(a,b)=>{let n=0;for(let i=0;i<a.length;i++){const d=a[i]-b[i];n+=d*d}return n};

// Weighted k-means with seeded k-means++ restarts, so results repeat exactly.
export function kmeans(vectors,weights,k,seed=1,restarts=12) {
  const random=mulberry32(seed),dims=vectors[0].length;let best=null;
  for (let run=0;run<restarts;run++) {
    const centres=[];
    while (centres.length<k) {
      const score=vectors.map((v,i)=>weights[i]*(centres.length?Math.min(...centres.map(c=>dist2(v,c))):1)),total=score.reduce((a,b)=>a+b,0);
      let pick=random()*total,index=0; while (index<score.length-1&&(pick-=score[index])>0) index++;
      centres.push([...vectors[total>0?index:Math.floor(random()*vectors.length)]]);
    }
    let assign=new Array(vectors.length).fill(-1),inertia=0;
    for (let iteration=0;iteration<60;iteration++) {
      let changed=false; inertia=0;
      vectors.forEach((v,i)=>{let bestC=0,bestD=Infinity;centres.forEach((c,ci)=>{const d=dist2(v,c);if(d<bestD){bestD=d;bestC=ci}});if(assign[i]!==bestC){assign[i]=bestC;changed=true}inertia+=weights[i]*bestD});
      if (!changed) break;
      centres.forEach((c,ci)=>{const sum=new Array(dims).fill(0);let w=0;vectors.forEach((v,i)=>{if(assign[i]===ci){w+=weights[i];for(let d=0;d<dims;d++)sum[d]+=weights[i]*v[d]}});if(w>0)for(let d=0;d<dims;d++)c[d]=sum[d]/w});
    }
    if (!best||inertia<best.inertia-1e-12) best={assign:[...assign],inertia};
  }
  return best;
}

// Group ensemble members into a few scenarios by how daily mean temperature and
// daily rainfall evolve. Uses only days that every model covers in full.
export function scenarioClusters(models,days,{maxK=3,minShare=.1,minGain=.08,seed=7}={}) {
  const per=models.map(model=>memberDayFeatures(model,days));
  const useDays=days.filter((_,d)=>per.length&&per.every(f=>f[d]&&!f[d].partial)),dayIndex=days.map((_,d)=>d).filter(d=>per.length&&per.every(f=>f[d]&&!f[d].partial));
  if (useDays.length<2) return null;
  const items=[];
  models.forEach((model,mi)=>{
    const total=per[mi][dayIndex[0]].members.length,start=items.length;
    for (let j=0;j<total;j++) {
      const temps=[],rains=[];
      for (const d of dayIndex) { const m=per[mi][d].members[j]; if (!m||m.tmean==null) break; temps.push(m.tmean); rains.push(m.precip); }
      if (temps.length===dayIndex.length) items.push({model:model.id,member:j,temps,rains});
    }
    for (let i=start;i<items.length;i++) items[i].size=items.length-start;
  });
  const modelCount=new Set(items.map(item=>item.model)).size;
  if (items.length<6) return null;
  for (const item of items) item.weight=1/(modelCount*item.size);
  const wmean=(list,get)=>{let s=0,w=0;for(const item of list){s+=item.weight*get(item);w+=item.weight}return w?s/w:0};
  const n=dayIndex.length,meanT=[],meanR=[];let varT=0,varR=0;
  for (let d=0;d<n;d++) {
    meanT.push(wmean(items,x=>x.temps[d])); meanR.push(wmean(items,x=>Math.sqrt(x.rains[d])));
    varT+=wmean(items,x=>(x.temps[d]-meanT[d])**2)/n; varR+=wmean(items,x=>(Math.sqrt(x.rains[d])-meanR[d])**2)/n;
  }
  const sdT=Math.max(.25,Math.sqrt(varT)),sdR=Math.max(.2,Math.sqrt(varR));
  const vectors=items.map(x=>[...x.temps.map((t,d)=>(t-meanT[d])/sdT),...x.rains.map((r,d)=>(Math.sqrt(r)-meanR[d])/sdR)]),weights=items.map(x=>x.weight);
  const avg=list=>({temp:wmean(list,x=>x.temps.reduce((a,b)=>a+b,0)/n),rain:wmean(list,x=>x.rains.reduce((a,b)=>a+b,0)),temps:Array.from({length:n},(_,d)=>wmean(list,x=>x.temps[d])),rains:Array.from({length:n},(_,d)=>wmean(list,x=>x.rains[d]))});
  const overall=avg(items);
  // Keep a third scenario only when it is big enough and explains a real share of the spread.
  const spread=vectors.reduce((sum,v,i)=>sum+weights[i]*v.reduce((a,x)=>a+x*x,0),0),runs=new Map();
  const run=k=>{if(!runs.has(k)){const result=kmeans(vectors,weights,k,seed);runs.set(k,{inertia:result.inertia,groups:Array.from({length:k},(_,c)=>items.filter((_,i)=>result.assign[i]===c)).filter(list=>list.length)})}return runs.get(k)};
  let groups=null;
  for (let k=Math.min(maxK,Math.floor(items.length/3));k>=2&&!groups;k--) {
    const candidate=run(k);
    if (k===2||(candidate.groups.every(list=>list.reduce((a,x)=>a+x.weight,0)>=minShare)&&run(k-1).inertia-candidate.inertia>=minGain*spread)) groups=candidate.groups;
  }
  if (!groups) return null;
  const clusters=groups.map(list=>{
    const a=avg(list),byModel={};
    for (const item of list) (byModel[item.model]??={count:0,size:item.size}).count++;
    return {...a,share:list.reduce((s,x)=>s+x.weight,0),dTemp:a.temp-overall.temp,dRain:a.rain-overall.rain,byModel,members:list.map(x=>({model:x.model,member:x.member,weight:x.weight}))};
  }).sort((a,b)=>b.share-a.share);
  for (const cluster of clusters) cluster.label=scenarioLabel(cluster,overall);
  const distinct=clusters.some(c=>c.label!==NEAR_AVERAGE);
  return {clusters,overall,distinct,start:useDays[0].start,end:useDays.at(-1).end,days:n,members:items.length,models:modelCount};
}

const NEAR_AVERAGE='Close to the ensemble average';
// Plain-words name for a scenario relative to the all-member average:
// at least 0.5 °C from it, or 1.5 mm and 20% of its rainfall.
export function scenarioLabel(cluster,overall) {
  const warm=overall.temp>=15,limit=Math.max(1.5,.2*overall.rain),words=[];
  if (cluster.dTemp>=.5) words.push(warm?'Warmer':'Milder'); else if (cluster.dTemp<=-.5) words.push(warm?'Cooler':'Colder');
  if (cluster.dRain>=limit) words.push('wetter'); else if (cluster.dRain<=-limit) words.push('drier');
  if (!words.length) return NEAR_AVERAGE;
  const text=words.join(' and '); return text[0].toUpperCase()+text.slice(1);
}

// ---- Pressure patterns (objective Lamb weather types) ---------------------

// Jenkinson–Collison classification: 16 sea-level pressure points give the
// flow direction, flow strength and vorticity over a region about 30° wide.
export const PRESSURE_REGIMES = [
  { key:'C', label:'Cyclonic', detail:'low pressure over the area', color:'#257de0' },
  { key:'A', label:'Anticyclonic', detail:'high pressure over the area', color:'#f47230' },
  { key:'N', label:'Northerly', detail:'flow from the north-west to north-east', color:'#00b894' },
  { key:'E', label:'Easterly', detail:'flow from the north-east to south-east', color:'#f2a600' },
  { key:'S', label:'Southerly', detail:'flow from the south-east to south-west', color:'#ee7fac' },
  { key:'W', label:'Westerly', detail:'flow from the south-west to north-west', color:'#008a17' },
  { key:'U', label:'Light flow', detail:'weak pressure gradient, no clear type', color:'#8e9aa5' },
];

// Grid rows north to south at +10, +5, 0, −5, −10° latitude; columns at −15, −5, +5, +15° longitude.
const LAMB_OFFSETS=[[10,-5],[10,5],[5,-15],[5,-5],[5,5],[5,15],[0,-15],[0,-5],[0,5],[0,15],[-5,-15],[-5,-5],[-5,5],[-5,15],[-10,-5],[-10,5]];

// The classic British Isles grid (centre 55°N 5°W) for places in or near the
// British Isles, otherwise a grid centred on the place. Null outside 30–70°N.
export function lambGrid(lat,lon) {
  if (!Number.isFinite(lat)||!Number.isFinite(lon)||lat<30||lat>70) return null;
  const canonical=lat>=49&&lat<=61&&lon>=-11&&lon<=2,centre=canonical?{lat:55,lon:-5}:{lat:Math.round(lat*2)/2,lon:Math.round(lon*2)/2};
  const wrap=value=>((value+540)%360)-180;
  return {centre,canonical,points:LAMB_OFFSETS.map(([dLat,dLon])=>({lat:centre.lat+dLat,lon:wrap(centre.lon+dLon)}))};
}

// p: 16 pressures (hPa) in grid order. Returns the Lamb type and how it counts
// toward each regime; a hybrid such as AW counts half to each of its parts.
export function lambType(p,centreLat=55) {
  if (p.length!==16||!p.every(Number.isFinite)) return null;
  const rad=Math.PI/180,phi=centreLat*rad;
  const W=.5*(p[11]+p[12])-.5*(p[3]+p[4]);
  const S=(1/Math.cos(phi))*(.25*(p[4]+2*p[8]+p[12])-.25*(p[3]+2*p[7]+p[11]));
  const F=Math.hypot(W,S);
  const ZW=(Math.sin(phi)/Math.sin(phi-5*rad))*(.5*(p[14]+p[15])-.5*(p[7]+p[8]))-(Math.sin(phi)/Math.sin(phi+5*rad))*(.5*(p[7]+p[8])-.5*(p[0]+p[1]));
  const ZS=(1/(2*Math.cos(phi)**2))*(.25*(p[5]+2*p[9]+p[13])-.25*(p[4]+2*p[8]+p[12])-.25*(p[3]+2*p[7]+p[11])+.25*(p[2]+2*p[6]+p[10]));
  const Z=ZW+ZS,direction=(Math.atan2(W,S)/rad+180)%360,point=['N','NE','E','SE','S','SW','W','NW'][Math.round(direction/45)%8],quadrant=['N','E','S','W'][Math.round(direction/90)%4],spin=Z>0?'C':'A';
  let type,parts;
  if (F<6&&Math.abs(Z)<6) { type='U'; parts={U:1}; }
  else if (Math.abs(Z)<F) { type=point; parts={[quadrant]:1}; }
  else if (Math.abs(Z)>2*F) { type=spin; parts={[spin]:1}; }
  else { type=spin+point; parts={[spin]:.5,[quadrant]:.5}; }
  return {type,parts,W,S,F,Z,direction};
}

// models: [{id,times:[ms],points:[16 × members × steps]}]. For each day, every
// member's day-mean pressure field is typed; each model then has equal weight.
export function pressurePatternChances(models,days,centreLat=55) {
  return days.map(day=>{
    const regimes=Object.fromEntries(PRESSURE_REGIMES.map(r=>[r.key,0])),types={};let used=0,members=0;
    for (const model of models) {
      const idx=[];for (let i=lowerBound(model.times,day.start);i<model.times.length&&model.times[i]<day.end;i++) idx.push(i);
      const step=model.times.length>1?model.times[1]-model.times[0]:36e5;
      if (!idx.length||idx.length<.75*(day.end-day.start)/step) continue;
      const results=[];
      for (let j=0;j<(model.points[0]?.length||0);j++) {
        const field=model.points.map(point=>{let sum=0,n=0;for (const i of idx) { const value=point[j]?.[i]; if (Number.isFinite(value)) { sum+=value; n++; } }return n>=idx.length*.75?sum/n:NaN});
        const result=lambType(field,centreLat);if (result) results.push(result);
      }
      if (!results.length) continue;
      used++; members+=results.length;
      for (const result of results) { types[result.type]=(types[result.type]||0)+1/results.length; for (const [key,share] of Object.entries(result.parts)) regimes[key]+=share/results.length; }
    }
    if (!used) return null;
    for (const key of Object.keys(regimes)) regimes[key]*=100/used;
    for (const key of Object.keys(types)) types[key]*=100/used;
    return {regimes,types,models:used,members};
  });
}
