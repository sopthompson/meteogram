import { MODEL_DEFS,VARIABLE_DEFS,API_VARIABLES,WEATHER_TYPES,TYPE_LIMITS,PRESSURE_REGIMES,lambGrid,pressurePatternChances,parseUtc,statsAt,circularMeanAt,equalWeightedStats,parsePlaceQuery,normalizeModel,niceScale,tickLabel,accumulateFrom,dayStarts,weatherTypeChances,scenarioClusters,convert,unitFor,compass,formatValue,nearestIndex,dailySummary,solarElevation } from './lib.mjs';
import { renderOverview,resizeOverview } from './overview.js';
import { loadRadar,renderRadar } from './radar.js';
import { renderLoop } from './loop.js';
import { windowSummary } from './insight.mjs';

const API='https://ensemble-api.open-meteo.com/v1/ensemble';
const SEASONAL_API='https://seasonal-api.open-meteo.com/v1/seasonal';
const SINGLE_RUNS_API='https://single-runs-api.open-meteo.com/v1/forecast';
const ARCHIVE='https://archive-api.open-meteo.com/v1/archive';
const GEO='https://geocoding-api.open-meteo.com/v1/search';
const FORECAST='https://api.open-meteo.com/v1/forecast';
const DEFAULT_LOC={name:'Sheffield',lat:53.38,lon:-1.47,timezone:'Europe/London'};
const HISTORY_VARS='temperature_2m,precipitation,snowfall,wind_speed_10m,wind_direction_10m,cloud_cover,pressure_msl,freezing_level_height';
const SEASONAL_VARS='temperature_2m,precipitation,wind_speed_10m,wind_direction_10m,cloud_cover,pressure_msl';
const SEASONAL_DEF={id:'ecmwf_seasonal_seamless',name:'ECMWF seasonal seamless',short:'EC46 / SEAS5',members:51,horizon:5136,color:'#76519a'};
const RUN_MODEL_IDS={ecmwf_ifs025:'ecmwf_ifs025',gfs025:'gfs_seamless',icon_seamless:'icon_seamless',gem_global:'gem_seamless'};
const DEFAULT_PANELS=['t2m','precip','precipAccum','wind','cloud','mslp'];
const $=id=>document.getElementById(id);
const cv=$('cv'),ctx=cv.getContext('2d'),els={title:$('title'),meta:$('submeta'),fresh:$('freshness'),error:$('err'),note:$('note'),tip:$('tip'),loc:$('loc')};

const state={
  location:DEFAULT_LOC,models:new Map(),selected:new Set(['ecmwf_ifs025','gfs025']),primary:'ecmwf_ifs025',
  panels:new Set(DEFAULT_PANELS),view:'fan',fanMode:'members',boxMode:'separate',range:168,units:'metric',timeMode:'local',threshold:.2,tab:'overview',detail:'range',radar:null,
  cursor:null,outlook:null,patterns:null,scenario:null,layout:null,mode:'forecast',request:0,controller:null,cacheState:'network',loadedAt:null,conditions:null,runSelections:{},recent:readJSON('meteogram.recent',[]),favourites:readJSON('meteogram.favs',[])
};

function readJSON(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
function writeJSON(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{}}
function sameLoc(a,b){return a&&b&&Math.abs(a.lat-b.lat)<.015&&Math.abs(a.lon-b.lon)<.015}
function show(el,message){el.textContent=message||'';el.hidden=!message;if(el===els.error&&message)document.body.classList.remove('is-loading')}
function setLoading(message='Loading forecast…'){els.meta.textContent='';els.fresh.className='status loading';els.fresh.textContent=message.replace(/…$/,'');els.title.textContent=state.location.name;document.body.classList.add('is-loading')}
function formatDate(date,options={}){const timeZone=state.timeMode==='utc'?'UTC':(state.location.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone);return new Intl.DateTimeFormat(undefined,{timeZone,...options}).format(date)}
function timeZone(){return state.timeMode==='utc'?'UTC':(state.location.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone)}
function dateKey(date){return new Intl.DateTimeFormat('en-CA',{timeZone:timeZone(),year:'numeric',month:'2-digit',day:'2-digit'}).format(date)}

function openDb(){return new Promise((resolve,reject)=>{if(!('indexedDB'in window))return reject(new Error('no IndexedDB'));const r=indexedDB.open('meteogram-cache',1);r.onupgradeneeded=()=>r.result.createObjectStore('responses');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function dbGet(key){try{const db=await openDb();return await new Promise((resolve,reject)=>{const r=db.transaction('responses').objectStore('responses').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}catch{return null}}
async function dbSet(key,value){try{const db=await openDb();await new Promise((resolve,reject)=>{const r=db.transaction('responses','readwrite').objectStore('responses').put(value,key);r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error)})}catch{}}

async function fetchCached(url,key,ttl,signal){
  const cached=await dbGet(key);
  if(cached&&Date.now()-cached.savedAt<ttl)return{json:cached.json,source:'cache',savedAt:cached.savedAt};
  try{const response=await fetch(url,{signal});const json=await response.json().catch(()=>null);if(!response.ok||json?.error)throw new Error(json?.reason||`HTTP ${response.status}`);const item={json,savedAt:Date.now()};await dbSet(key,item);return{...item,source:'network'}}
  catch(error){if(error.name==='AbortError')throw error;if(cached)return{json:cached.json,source:'stale',savedAt:cached.savedAt,error};throw error}
}

function buildControls(){
  $('models').replaceChildren(...MODEL_DEFS.map((m,i)=>{const label=document.createElement('label');label.title=`${m.name} · approximately ${m.members} members`;const input=document.createElement('input');input.type='checkbox';input.value=m.id;input.checked=state.selected.has(m.id);input.addEventListener('change',()=>toggleModel(m.id,input.checked));const dot=document.createElement('span');dot.className='model-dot';dot.style.background=m.color;label.append(input,dot,document.createTextNode(m.short));return label}));
  $('panels').replaceChildren(...VARIABLE_DEFS.map(v=>{const label=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.value=v.key;input.checked=state.panels.has(v.key);input.addEventListener('change',()=>{input.checked?state.panels.add(v.key):state.panels.delete(v.key);render()});label.append(input,document.createTextNode(v.title));return label}));
  rebuildRunSelectors();
  rebuildPrimary();
}

function availableRunTimes(){const latest=new Date(Date.now()-8*3600000);latest.setUTCMinutes(0,0,0);latest.setUTCHours(Math.floor(latest.getUTCHours()/6)*6);return Array.from({length:8},(_,index)=>new Date(latest-index*6*3600000).toISOString().slice(0,16))}
function rebuildRunSelectors(){const container=$('model-runs');if(!container)return;container.replaceChildren(...MODEL_DEFS.filter(model=>state.selected.has(model.id)).map(model=>{const label=document.createElement('label'),select=document.createElement('select'),supported=RUN_MODEL_IDS[model.id];label.className='model-run';label.append(document.createTextNode(`${model.short} run `),select);select.append(new Option('Latest ensemble','latest'));if(supported){const selected=state.runSelections[model.id];if(selected&&selected!=='latest'&&!availableRunTimes().includes(selected))select.append(new Option(`${selected.replace('T',' ')}Z`,selected));for(const run of availableRunTimes())select.append(new Option(`${run.replace('T',' ')}Z`,run));select.title='Archived choices are deterministic model runs, not saved ensemble members'}else select.title='Archived individual runs are not available for this model';select.value=state.runSelections[model.id]||'latest';select.disabled=!supported;select.addEventListener('change',async()=>{state.runSelections[model.id]=select.value;updateUrl();await loadForecast()});return label}))}

function rebuildPrimary(){const select=$('primary');if(state.mode==='history'){select.replaceChildren(new Option('ERA5 reanalysis','era5',true,true));select.disabled=true;return}if(state.mode==='seasonal'){select.replaceChildren(new Option(SEASONAL_DEF.name,SEASONAL_DEF.id,true,true));select.disabled=true;return}const available=MODEL_DEFS.filter(m=>state.selected.has(m.id)&&(!state.models.size||state.models.has(m.id)));select.replaceChildren(...available.map(m=>new Option(m.name,m.id,m.id===state.primary,m.id===state.primary)));select.disabled=available.length<2}

async function toggleModel(id,checked){
  if(checked)state.selected.add(id);else state.selected.delete(id);
  if(!state.selected.size){state.selected.add(id);document.querySelector(`#models input[value="${id}"]`).checked=true;return}
  if(!state.selected.has(state.primary))state.primary=[...state.selected][0];
  rebuildRunSelectors();
  rebuildPrimary();
  updateUrl();await loadForecast();
}

function rebuildLocations(){
  const previous=state.location,all=[];els.loc.replaceChildren();
  const addGroup=(name,items)=>{if(!items.length)return;const group=document.createElement('optgroup');group.label=name;for(const loc of items){const index=all.push(loc)-1;const option=document.createElement('option');option.value=index;option.textContent=loc.name;group.append(option)}els.loc.append(group)};
  addGroup(state.favourites.length?'★ Favourites':'Default',state.favourites.length?state.favourites:[DEFAULT_LOC]);
  addGroup('Recent',state.recent.filter(x=>![...state.favourites,DEFAULT_LOC].some(y=>sameLoc(x,y))));
  els.loc._locations=all;const index=all.findIndex(x=>sameLoc(x,previous));if(index>=0)els.loc.value=index;
  updateFav();
}
function updateFav(){const saved=state.favourites.some(x=>sameLoc(x,state.location));$('fav').textContent=saved?'★ Saved':'☆ Save';$('fav').title=saved?'Remove from favourites':'Save to favourites'}

async function loadForecast(){
  const request=++state.request;state.controller?.abort();state.controller=new AbortController();state.mode='forecast';state.models.clear();state.conditions=null;state.patterns=null;state.radar=null;show(els.error,'');show(els.note,'');setLoading();const radarJob=refreshRadar(request);
  const defs=MODEL_DEFS.filter(m=>state.selected.has(m.id));
  const jobs=defs.map(async def=>{const run=state.runSelections[def.id]||'latest',archived=run!=='latest'&&RUN_MODEL_IDS[def.id],params=new URLSearchParams({latitude:state.location.lat,longitude:state.location.lon,models:archived?RUN_MODEL_IDS[def.id]:def.id,hourly:API_VARIABLES,wind_speed_unit:'ms',forecast_days:String(Math.ceil(Math.min(def.horizon,360)/24)),timezone:'GMT'});if(archived)params.set('run',run);else params.set('past_days','1');const key=archived?`run:v2:${def.id}:${run}:${state.location.lat.toFixed(4)},${state.location.lon.toFixed(4)}`:`forecast:v4:${def.id}:${state.location.lat.toFixed(4)},${state.location.lon.toFixed(4)}`,result=await fetchCached(`${archived?SINGLE_RUNS_API:API}?${params}`,key,archived?24*60*60*1000:60*60*1000,state.controller.signal),model=normalizeModel(result.json,{...def,name:archived?`${def.name} · ${run.replace('T',' ')}Z`:def.name,archivedRun:archived?run:null});if(archived)for(const variable of Object.values(model.vars))if(!variable.members.length&&variable.control){variable.members=[variable.control];variable.control=null}return{model,result}});
  const conditionsJob=loadCurrentConditions(state.controller.signal);
  const settled=await Promise.allSettled(jobs);if(request!==state.request)return;
  const errors=[];let oldest=Date.now(),source='network';
  for(let i=0;i<settled.length;i++){const item=settled[i];if(item.status==='fulfilled'){state.models.set(item.value.model.id,item.value.model);oldest=Math.min(oldest,item.value.result.savedAt);if(item.value.result.source==='stale')source='stale';else if(item.value.result.source==='cache'&&source!=='stale')source='cache'}else if(item.reason.name!=='AbortError')errors.push(`${defs[i].short}: ${item.reason.message}`)}
  if(!state.models.size){show(els.error,`Could not load forecast. ${errors.join(' · ')}`);els.meta.textContent='No forecast available';els.fresh.textContent='Unavailable';return}
  state.conditions=await conditionsJob;if(request!==state.request)return;
  if(!state.models.has(state.primary))state.primary=state.models.keys().next().value;
  state.loadedAt=oldest;state.cacheState=source;state.cursor=null;
  const archived=[...state.models.values()].filter(model=>model.archivedRun);if(errors.length)show(els.note,`Some models were unavailable: ${errors.join(' · ')}`);else if(archived.length)show(els.note,'Archived selections are deterministic model runs. They can be compared with latest ensembles, but do not contain saved ensemble-member spread.');
  finishLoad();loadPatterns(request);await radarJob;
}

async function loadCurrentConditions(signal){try{const params=new URLSearchParams({latitude:state.location.lat,longitude:state.location.lon,current:'temperature_2m,apparent_temperature,wind_speed_10m,wind_direction_10m,wind_gusts_10m,relative_humidity_2m,dew_point_2m,pressure_msl,weather_code,is_day',hourly:'temperature_2m',past_days:'1',forecast_days:'1',wind_speed_unit:'ms',timezone:'GMT'}),result=await fetchCached(`${FORECAST}?${params}`,`conditions:v3:${state.location.lat.toFixed(4)},${state.location.lon.toFixed(4)}`,15*60*1000,signal),json=result.json,times=(json.hourly?.time||[]).map(value=>new Date(`${value}Z`)),today=dateKey(new Date()),elapsed=(json.hourly?.temperature_2m||[]).filter((value,index)=>dateKey(times[index])===today&&times[index]<=new Date()&&Number.isFinite(value));return{temperature:json.current?.temperature_2m,apparent:json.current?.apparent_temperature,wind:json.current?.wind_speed_10m,direction:json.current?.wind_direction_10m,gust:json.current?.wind_gusts_10m,humidity:json.current?.relative_humidity_2m,dew:json.current?.dew_point_2m,pressure:json.current?.pressure_msl,code:json.current?.weather_code,day:json.current?.is_day===1,time:json.current?.time?new Date(`${json.current.time}Z`):new Date(),min:elapsed.length?Math.min(...elapsed):null,max:elapsed.length?Math.max(...elapsed):null}}catch{return null}}

async function loadHistory(){
  if(!$('from').value||!$('to').value)return show(els.error,'Choose both history dates.');
  if($('from').value>$('to').value)return show(els.error,'The start date is after the end date.');
  const request=++state.request;state.controller?.abort();state.controller=new AbortController();state.mode='history';state.models.clear();show(els.error,'');show(els.note,'');setLoading('Loading ERA5 reanalysis…');
  const params=new URLSearchParams({latitude:state.location.lat,longitude:state.location.lon,start_date:$('from').value,end_date:$('to').value,hourly:HISTORY_VARS,wind_speed_unit:'ms',models:'era5',timezone:'GMT'});
  try{const result=await fetchCached(`${ARCHIVE}?${params}`,`history:v3:era5:${state.location.lat.toFixed(4)},${state.location.lon.toFixed(4)}:${$('from').value}:${$('to').value}`,30*864e5,state.controller.signal);if(request!==state.request)return;const def={id:'era5',name:'ERA5 reanalysis',short:'ERA5',members:1,horizon:1,color:'#b86f00'};const model=normalizeModel(result.json,def);state.models.set(def.id,model);state.primary=def.id;state.loadedAt=result.savedAt;state.cacheState=result.source;state.cursor=null;finishLoad();show(els.note,'ERA5 is a model-assisted reconstruction of past weather, not a direct observation record.')}
  catch(error){if(error.name!=='AbortError'){show(els.error,`Could not load history: ${error.message}`);els.meta.textContent='History unavailable'}}
}

async function loadSeasonal(){
  const request=++state.request;state.controller?.abort();state.controller=new AbortController();state.mode='seasonal';state.models.clear();show(els.error,'');show(els.note,'');setLoading('Loading seven-month seasonal ensemble…');
  const params=new URLSearchParams({latitude:state.location.lat,longitude:state.location.lon,hourly:SEASONAL_VARS,models:SEASONAL_DEF.id,forecast_days:'214',wind_speed_unit:'ms',timezone:'GMT'});
  try{const result=await fetchCached(`${SEASONAL_API}?${params}`,`seasonal:v1:${state.location.lat.toFixed(4)},${state.location.lon.toFixed(4)}`,6*60*60*1000,state.controller.signal);if(request!==state.request)return;const model=normalizeModel(result.json,SEASONAL_DEF);state.models.set(model.id,model);state.primary=model.id;state.loadedAt=result.savedAt;state.cacheState=result.source;state.cursor=null;finishLoad();show(els.note,'Seasonal guidance is 6-hourly, 36 km and not bias-corrected. Use it for broad warmer/colder or wetter/drier signals, not precise local weather.')}
  catch(error){if(error.name!=='AbortError'){show(els.error,`Could not load the seasonal forecast: ${error.message}`);els.meta.textContent='Seasonal forecast unavailable'}}
}

function finishLoad(){
  statCache.clear();state.outlook=null;state.scenario=null;for(const model of state.models.values())model.accumStart=undefined;
  const primary=state.models.get(state.primary),ensembleSize=m=>(m.vars.t2m?.members.length||0)+(m.vars.t2m?.control?1:0);
  els.title.textContent=state.location.name;document.body.classList.remove('is-loading');
  document.title=`${state.location.name} weather`;
  const names=[...state.models.values()].map(m=>`${m.short} (${ensembleSize(m)})`).join(', ');
  els.meta.textContent=`${names} · ${primary.latitude.toFixed(2)}°, ${primary.longitude.toFixed(2)}° · ${Math.round(primary.elevation||0)} m · ${[...state.models.values()].reduce((n,m)=>n+ensembleSize(m),0)} member series · ${timeZone()}`;
  els.fresh.className=`status ${state.cacheState==='stale'?'stale':'fresh'}`;els.fresh.textContent=state.cacheState==='stale'?`Stale cache · ${age(state.loadedAt)}`:state.cacheState==='cache'?`Cached · ${age(state.loadedAt)}`:'Freshly fetched';
  rebuildPrimary();
  writeJSON('meteogram.last',state.location);render();updateUrl();
}
function age(time){const mins=Math.max(0,Math.round((Date.now()-time)/60000));return mins<2?'just now':mins<60?`${mins} min ago`:`${Math.round(mins/60)} h ago`}

function visible(){const primary=state.models.get(state.primary);if(!primary)return null;let start=0;if(state.mode==='forecast'){const now=Date.now();start=Math.max(0,primary.times.findIndex(t=>t.getTime()>=now));if(start<0)start=0}const span=state.mode==='forecast'?state.range:primary.times.length,end=Math.min(primary.times.length,start+span+1);return{primary,start,end,times:primary.times.slice(start,end)}}

function render(){
  if(!state.models.size)return;rebaseAccum();computeOutlook();showTab();
  if(state.tab==='overview'&&state.mode==='forecast'){const v=visible();renderOverview({models:state.outlook?.models||[],times:v.times,range:state.range,units:state.units,threshold:state.threshold,detail:state.detail,conditions:state.conditions,chances:state.outlook?.chances,dataId:state.outlook?.id,timeZone:timeZone(),lat:state.location.lat,lon:state.location.lon,stats:displayedCombinedStats,modelStats:displayedStats,modelIndex,nightSpans,dayStarts,dateKey,formatDate});drawRadar();return}
  renderScenarios();renderPatterns();renderLegend();renderDaily();draw();renderTable();
}
// Radar has its own five-minute refresh, so it never holds up or breaks the main forecast.
async function refreshRadar(request=state.request){
  const {lat,lon}=state.location;let radar=null;try{radar=await loadRadar({lat,lon},state.controller?.signal)}catch{radar=null}
  if(request!==state.request)return;state.radar=radar;state.radarAt=Date.now();drawRadar();
}
function drawRadar(){if(state.mode!=='forecast'||state.tab!=='overview')return;const hour=Math.floor(Date.now()/36e5)*36e5;renderRadar(state.radar,{modelChance:windowSummary(state.outlook?.models||[],hour,hour+3*36e5)?.chance,noun:state.conditions?.temperature<=2?'rain or snow':'rain',formatTime:radarTime});renderLoop(state.radar,radarTime)}
const radarTime=t=>formatDate(new Date(t),{hour:'2-digit',minute:'2-digit'});
setInterval(()=>{if(!document.hidden&&state.mode==='forecast')refreshRadar()},5*6e4);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.mode==='forecast'&&Date.now()-(state.radarAt||0)>3*6e4)refreshRadar()});
// History and seasonal data have no overview, so they always open in Explore.
function showTab(){const tab=state.mode==='forecast'?state.tab:'explore';$('overview').hidden=tab!=='overview';$('explore').hidden=tab!=='explore';document.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-pressed',b.dataset.tab===tab);b.disabled=b.dataset.tab==='overview'&&state.mode!=='forecast'})}
function renderLegend(){
  const fx=effective(),parts=[],key=(style,text)=>`<span class="legend-item"><i class="legend-line" style="${style}"></i>${text}</span>`;
  if(fx.combined)parts.push(key(`background:${COMBINED}`,`Combined: ${[...state.models.values()].filter(m=>m.vars.t2m?.members.length).map(m=>m.short).join(', ')} · each model weighted equally`));
  else for(const m of state.models.values()){const count=m.vars.t2m?.members.length||0;parts.push(key(`background:${m.color}`,`${m.name}${count&&state.mode!=='history'?` · ${count}${m.archivedRun?' run':' members'}`:''}${state.models.size>1&&m.id===state.primary?' · primary':''}`))}
  if(state.mode!=='history'){
    if(fx.box)parts.push(key('height:9px;background:rgba(82,105,121,.35);border:1px solid #526979','box: 25–75% · whiskers: 10–90% · bar: median'));
    else{parts.push(key('background:#526979',fx.members?'bold line: median · thin lines: members':'line: median · bands: 25–75% and 10–90%'));if(!fx.combined)parts.push(key('background:repeating-linear-gradient(90deg,#526979 0 5px,transparent 5px 8px)','control run'));if(state.panels.has('wind')&&[...state.models.values()].some(m=>m.vars.gust))parts.push(key('background:repeating-linear-gradient(90deg,#526979 0 2px,transparent 2px 5px)','gust median'))}
    if(activeScenario())parts.push(key('background:#102f40',`scenario mean · ${activeScenario().label.toLowerCase()}`));
  }
  $('legend').innerHTML=parts.join('');
}
function clockSvg(day){
  if(!day.hours?.some(h=>h.kind&&h.kind!=='night'))return'';
  const cx=31,cy=31,r=26,pt=(hour,radius)=>{const a=hour/24*2*Math.PI-Math.PI/2;return`${(cx+radius*Math.cos(a)).toFixed(2)} ${(cy+radius*Math.sin(a)).toFixed(2)}`};
  const fills={rain:'#7b6fc4',sun:'#f0a437',night:'#003b5c'};
  const alpha=h=>h.kind==='rain'?[.35,.65,1][h.level-1]:h.kind==='sun'?[.45,1][h.level-1]:[.08,.17,.28][h.level??0];
  const label=h=>h.kind==='rain'?`${h.prob.toFixed(0)}% chance of rain`:h.kind==='sun'?`sunny spells · ${h.cloud.toFixed(0)}% cloud`:(h.level==null?'night':`${['cloudy','partly cloudy','clear'][h.level]} night`)+(Number.isFinite(h.cloud)?` · ${h.cloud.toFixed(0)}% cloud`:'');
  const wedges=day.hours.filter(h=>fills[h.kind]).map(h=>`<path d="M${cx} ${cy} L${pt(h.hour,r)} A${r} ${r} 0 0 1 ${pt(h.hour+1,r)} Z" fill="${fills[h.kind]}" fill-opacity="${alpha(h)}"><title>${String(h.hour).padStart(2,'0')}:00 · ${label(h)}</title></path>`).join('');
  return`<svg class="day-clock" viewBox="0 0 62 62" role="img" aria-label="24-hour weather clock: midnight at the top, orange hours sunny, purple hours likely rain, blue night hours deeper when skies are clear">${wedges}${moonMarker(day.hours,cx,cy,r)}<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#7d93a2" stroke-width="1.5"/><line x1="${cx}" y1="${cy-r+1}" x2="${cx}" y2="${cy-r+6}" stroke="#203b4d" stroke-width="1.5"/></svg>`;
}
function moonMarker(hours,cx,cy,r){
  const night=hours.filter(h=>h.kind==='night');if(night.length<2)return'';
  const angle=h=>(h.hour+.5)/24*2*Math.PI-Math.PI/2;
  const mid=Math.atan2(night.reduce((n,h)=>n+Math.sin(angle(h)),0),night.reduce((n,h)=>n+Math.cos(angle(h)),0));
  const x=cx+Math.cos(mid)*r*.55,y=cy+Math.sin(mid)*r*.55,m=4.2;
  return`<path d="M${x.toFixed(2)} ${(y-m).toFixed(2)} A${m} ${m} 0 0 1 ${x.toFixed(2)} ${(y+m).toFixed(2)} A${(m*1.35).toFixed(2)} ${(m*1.35).toFixed(2)} 0 0 0 ${x.toFixed(2)} ${(y-m).toFixed(2)} Z" fill="#39566f" fill-opacity=".85"/>`;
}
function signed(value,digits=1){const text=Math.abs(value).toFixed(digits);return `${Number(text)===0?'±':value>0?'+':'−'}${text}`}
function renderScenarios(){
  const el=$('scenarios'),sc=state.outlook?.scenarios;if(!sc){el.hidden=true;el.replaceChildren();return}
  const day={weekday:'short',day:'numeric',month:'short'},names=state.outlook.models.map(m=>m.short).join(', '),tempStep=convert(1,'temperature',state.units)-convert(0,'temperature',state.units);
  const cards=sc.clusters.map((c,i)=>{
    const split=Object.entries(c.byModel).map(([id,m])=>`${state.models.get(id)?.short||id} ${m.count} of ${m.size}`).join(' · ');
    return `<button type="button" class="scenario" data-scenario="${i}" aria-pressed="${state.scenario===i}"><span class="scenario-rank">${i===0?'Most likely':'Alternative'}</span><span class="scenario-share">${Math.round(c.share*100)}%</span><span class="scenario-name">${c.label}</span><span class="scenario-meter"><i style="width:${(c.share*100).toFixed(1)}%"></i></span><span class="scenario-detail">Mean ${formatValue(c.temp,'temperature',state.units)} (${signed(c.dTemp*tempStep)}) · rain ${formatValue(c.rain,'precipitation',state.units)} (${signed(convert(c.dRain,'precipitation',state.units),state.units==='us'?2:1)})</span><span class="scenario-detail">${split}</span></button>`}).join('');
  el.innerHTML=`<div class="scenario-head"><h2>Scenarios <span>${formatDate(new Date(sc.start),day)} – ${formatDate(new Date(sc.end-1),day)}</span></h2><p>${sc.members} members from ${names}, grouped by how daily temperature and rainfall develop. Each model counts equally. Figures in brackets compare with the all-member average. Select a scenario to highlight its members on the charts.${sc.distinct?'':' The members agree closely over this period, so the scenarios differ only slightly.'}</p></div><div class="scenario-list">${cards}</div>`;
  el.hidden=false;
  el.querySelectorAll('.scenario').forEach(button=>button.addEventListener('click',()=>{const i=Number(button.dataset.scenario);state.scenario=state.scenario===i?null:i;el.querySelectorAll('.scenario').forEach(b=>b.setAttribute('aria-pressed',Number(b.dataset.scenario)===state.scenario));renderLegend();draw()}));
}
// Pressure patterns: member sea-level pressure on the 16-point Lamb grid, fetched after the main forecast.
async function loadPatterns(request){
  const grid=lambGrid(state.location.lat,state.location.lon),defs=MODEL_DEFS.filter(m=>state.models.has(m.id)&&!state.models.get(m.id).archivedRun);
  if(!grid||!defs.length){state.patterns={grid,models:[],failed:[]};renderPatterns();return}
  state.patterns={grid,loading:true};renderPatterns();
  const latitude=grid.points.map(p=>p.lat).join(','),longitude=grid.points.map(p=>p.lon).join(','),signal=state.controller.signal;
  const settled=await Promise.allSettled(defs.map(async def=>{
    const params=new URLSearchParams({latitude,longitude,models:def.id,hourly:'pressure_msl',forecast_days:String(Math.ceil(Math.min(def.horizon,360)/24)),temporal_resolution:'hourly_6',timezone:'GMT'});
    const result=await fetchCached(`${API}?${params}`,`patterns:v1:${def.id}:${grid.centre.lat},${grid.centre.lon}`,60*60*1000,signal),list=result.json;
    if(!Array.isArray(list)||list.length!==16||!list[0].hourly?.time)throw new Error('incomplete pressure grid');
    const keys=Object.keys(list[0].hourly).filter(k=>k.startsWith('pressure_msl_member')).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    if(!keys.length)throw new Error('no members');
    return{id:def.id,short:def.short,times:list[0].hourly.time.map(t=>+parseUtc(t)),points:list.map(item=>keys.map(k=>item.hourly[k]||[]))};
  }));
  if(request!==state.request)return;
  state.patterns={grid,models:settled.filter(s=>s.status==='fulfilled').map(s=>s.value),failed:defs.filter((_,i)=>settled[i].status==='rejected').map(d=>d.short)};
  renderPatterns();
}
function renderPatterns(){
  const el=$('patterns'),p=state.patterns;
  if(state.mode!=='forecast'||!p){el.hidden=true;el.replaceChildren();return}
  const grid=p.grid,degrees=(value,pos,neg)=>`${Math.abs(value)}°${value<0?neg:pos}`,region=!grid?'':grid.canonical?'the British Isles':`${degrees(grid.centre.lat,'N','S')} ${degrees(grid.centre.lon,'E','W')}`;
  const head=`<div class="scenario-head"><h2>Pressure patterns${grid?` <span>${grid.canonical?'Lamb weather types · British Isles':`centred on ${region}`}</span>`:''}</h2>`;
  el.hidden=false;
  if(!grid){el.innerHTML=`${head}<p>Pressure patterns are available for places between 30°N and 70°N.</p></div>`;return}
  if(p.loading){el.innerHTML=`${head}<p>Loading member pressure fields…</p></div>`;return}
  const starts=p.models.length?dayStarts(Date.now(),Math.max(...p.models.map(m=>m.times.at(-1)))+2*864e5,timeZone()):[],days=starts.slice(0,-1).map((day,i)=>({...day,start:day.time,end:starts[i+1].time}));
  const rows=pressurePatternChances(p.models,days,grid.centre.lat).map((chance,i)=>({day:days[i],chance})).filter(row=>row.chance);
  if(!rows.length){el.innerHTML=`${head}<p>Member pressure fields could not be loaded${p.failed.length?` (${p.failed.join(', ')})`:''}.</p></div>`;return}
  const label=day=>calendarLabel(day,{weekday:'short',day:'numeric'}),pct=value=>`${value.toFixed(0)}%`;
  const columns=rows.map(({day,chance})=>{
    const list=PRESSURE_REGIMES.map(r=>({...r,pct:chance.regimes[r.key]})).filter(r=>r.pct>=.5),top=[...list].sort((a,b)=>b.pct-a.pct)[0],detail=Object.entries(chance.types).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([type,value])=>`${type} ${pct(value)}`).join(', ');
    return `<div class="pattern-day"><strong>${label(day)}</strong><div class="pattern-stack" role="img" aria-label="${label(day)}: ${list.map(r=>`${r.label} ${pct(r.pct)}`).join(', ')}">${list.map(r=>`<i style="flex:${r.pct.toFixed(1)} 1 0;background:${r.color}" title="${label(day)} · ${r.label} ${pct(r.pct)} of members&#10;Lamb types: ${detail}"></i>`).join('')}</div><span>${top.label}</span><b>${pct(top.pct)}</b></div>`}).join('');
  const table=`<details class="pattern-table"><summary>Table of pattern chances</summary><div class="table-scroll"><table><thead><tr><th>Day</th>${PRESSURE_REGIMES.map(r=>`<th>${r.label}</th>`).join('')}<th>Members</th></tr></thead><tbody>${rows.map(({day,chance})=>`<tr><td>${label(day)}</td>${PRESSURE_REGIMES.map(r=>`<td>${pct(chance.regimes[r.key])}</td>`).join('')}<td>${chance.members}</td></tr>`).join('')}</tbody></table></div></details>`;
  el.innerHTML=`${head}<p>Each member's daily mean sea-level pressure field over ${grid.canonical?region:`the region centred on ${region}`} is typed by its flow direction and rotation (Jenkinson–Collison method). The bars show the share of members with each pattern, from ${p.models.map(m=>m.short).join(', ')}; each model counts equally and a hybrid type counts half to each part.${p.failed.length?` Not loaded: ${p.failed.join(', ')}.`:''}</p></div><p class="type-legend">${PRESSURE_REGIMES.map(r=>`<span title="${r.detail}"><i style="background:${r.color}"></i>${r.label}</span>`).join('')}</p><div class="pattern-days">${columns}</div>${table}`;
}
function typeChanceHtml(chance){
  if(!chance)return'';
  const name=t=>chance.daylight?t.label:(t.night||t.label),list=WEATHER_TYPES.map(t=>({...t,name:name(t),pct:chance.types[t.key]})).filter(t=>t.pct>=.5);
  const top=[...list].sort((a,b)=>b.pct-a.pct).filter((t,i)=>i===0||(i<3&&t.pct>=8));
  const risks=[];if(chance.frost>=5)risks.push(`Frost ${chance.frost.toFixed(0)}%`);if(chance.gust>=5)risks.push(`Gusts ≥ ${formatValue(20,'wind',state.units)} ${chance.gust.toFixed(0)}%`);
  return `<div class="type-bar" role="img" aria-label="Weather type chances: ${list.map(t=>`${t.name} ${t.pct.toFixed(0)}%`).join(', ')}">${list.map(t=>`<i style="flex:${t.pct.toFixed(1)} 1 0;background:${t.color}" title="${t.name} · ${t.pct.toFixed(0)}% of members"></i>`).join('')}</div><ul class="type-list">${top.map(t=>`<li><i style="background:${t.color}"></i>${t.name}<b>${t.pct.toFixed(0)}%</b></li>`).join('')}</ul>${risks.length?`<div class="risks">${risks.map(r=>`<span>${r}</span>`).join('')}</div>`:''}`;
}
function renderDaily(){
  const v=visible(),help=$('daily-help'),legend=$('type-legend');
  if(!v||state.mode!=='forecast'){$('daily').replaceChildren();help.hidden=true;legend.hidden=true;return}
  const today=dateKey(new Date()),todayStart=v.primary.times.findIndex(time=>dateKey(time)===today),start=todayStart>=0?todayStart:v.start;
  const summaries=dailySummary(v.primary,start,v.end,state.threshold,timeZone()).slice(0,Math.ceil(state.range/24)+1),threshold=`${formatValue(state.threshold,'precipitation',state.units)}/h`,degrees=value=>{const n=convert(value,'temperature',state.units);return n==null?'—':`${Math.round(n)}°`};
  $('daily').innerHTML=summaries.map(d=>{
    const key=dateKey(d.date),isToday=key===today,c=isToday?state.conditions:null,max=Number.isFinite(c?.max)?Math.max(d.max??-Infinity,c.max):d.max,min=Number.isFinite(c?.min)?Math.min(d.min??Infinity,c.min):d.min,chance=state.outlook?.chances.get(key);
    return `<article class="day-card"><header><strong>${formatDate(d.date,{weekday:'short',day:'numeric',month:'short'})}</strong>${chance?.partial?'<em>rest of day</em>':''}</header><div class="day-main">${clockSvg(d)}<div class="temp" title="${v.primary.short} median high / low${isToday&&c?', including the hours already elapsed today':''}">${degrees(max)}<small> / ${degrees(min)}</small></div></div>${typeChanceHtml(chance)}<span>Rain ${formatValue(d.rain,'precipitation',state.units)} · peak ${d.wet?.toFixed(0)??'—'}% ≥ ${threshold}</span><span>Wind ${formatValue(d.wind,'wind',state.units)}${Number.isFinite(d.direction)?` ${compass(d.direction)}`:''}${d.gust!=null?` · gusts ${formatValue(d.gust,'wind',state.units)}`:''}</span></article>`}).join('');
  help.hidden=false;
  const o=state.outlook,hasTypes=o?.chances.size>0,mm=value=>formatValue(value,'precipitation',state.units);
  legend.hidden=!hasTypes;
  if(hasTypes)legend.innerHTML=`<strong>Chance of each weather type</strong>${WEATHER_TYPES.map(t=>`<span><i style="background:${t.color}"></i>${t.label}</span>`).join('')}`;
  $('type-help').textContent=hasTypes?`Weather-type chances: the share of ensemble members (${o.models.map(m=>m.short).join(', ')}; each model counts equally) whose whole day falls in each type. A member's day is light rain from ${mm(TYPE_LIMITS.showers)}, rain from ${mm(TYPE_LIMITS.rain)}, heavy rain from ${mm(TYPE_LIMITS.heavy)} and snow from ${formatValue(TYPE_LIMITS.snow,'snowfall',state.units)} of snowfall. Drier days are split by mean daytime cloud: sunny below ${TYPE_LIMITS.sunny}%, sunny spells below ${TYPE_LIMITS.bright}%, otherwise cloudy. Frost means a member's minimum is at or below ${formatValue(0,'temperature',state.units)}. Temperatures, rain totals and wind on each card are ${v.primary.short} medians.`:'';
}

const statCache=new Map(),TOLERANCE=3700000;
function typeOf(key){return VARIABLE_DEFS.find(v=>v.key===key)?.type||(key==='gust'?'wind':'')}
function modelIndex(model,time){const index=nearestIndex(model.times,+time);return index<0||Math.abs(model.times[index]-time)>TOLERANCE?-1:index}
function statsFor(model,key,time){
  const variable=model.vars[key];if(!variable)return null;
  const index=modelIndex(model,time);if(index<0)return null;
  const id=`${model.id}|${key}|${index}`;if(statCache.has(id))return statCache.get(id);
  const members=variable.members.length?variable.members:(variable.control?[variable.control]:[]);let s;
  if(key==='direction'){const mean=circularMeanAt(members,index);s=mean==null?null:{min:0,p10:mean,p25:mean,median:mean,p75:mean,p90:mean,max:360,count:members.length,probability:0}}
  else s=statsAt(members,index,state.threshold);
  if(s)s.control=variable.control?.[index];
  statCache.set(id,s);return s;
}
function inUnits(s,type){if(!s)return null;const out={...s};for(const k of ['min','p10','p25','median','p75','p90','max','control'])out[k]=convert(s[k],type,state.units);return out}
function displayedStats(model,key,time){return inUnits(statsFor(model,key,time),typeOf(key))}
function combinedStats(key,time){
  const id=`*|${key}|${+time}`;if(statCache.has(id))return statCache.get(id);
  const sets=[],directions=[];
  for(const model of state.models.values()){const variable=model.vars[key];if(!variable?.members.length)continue;const index=modelIndex(model,time);if(index<0)continue;if(key==='direction'){const mean=circularMeanAt(variable.members,index);if(mean!=null)directions.push([mean])}else sets.push(variable.members.map(member=>[member[index]]))}
  let s=null;
  if(key==='direction'){const mean=circularMeanAt(directions,0);s=mean==null?null:{min:0,p10:mean,p25:mean,median:mean,p75:mean,p90:mean,max:360,probability:0,count:directions.length}}
  else if(sets.length)s=equalWeightedStats(sets,0,state.threshold);
  statCache.set(id,s);return s;
}
function displayedCombinedStats(key,time){return inUnits(combinedStats(key,time),typeOf(key))}
// Cumulative precipitation counts from the start of the visible forecast, not from yesterday's data.
function rebaseAccum(){const v=visible();if(!v)return;for(const model of state.models.values()){const p=model.vars.precip;if(!p)continue;const start=state.mode==='forecast'?Math.max(0,nearestIndex(model.times,+v.times[0])):-1;if(model.accumStart===start)continue;model.accumStart=start;const total=series=>accumulateFrom(series,start);model.vars.precipAccum={members:p.members.map(total),control:p.control?total(p.control):null};statCache.clear()}}

// Weather-type chances per day and member scenarios, pooled over every loaded ensemble.
function computeOutlook(){
  const v=visible();if(state.mode!=='forecast'||!v){state.outlook=null;state.scenario=null;return}
  const models=[...state.models.values()].filter(m=>!m.archivedRun&&(m.vars.t2m?.members.length||0)>=5);
  const id=[state.loadedAt,state.range,timeZone(),models.map(m=>m.id).join(),+v.times[0]].join('|');
  if(state.outlook?.id===id)return;
  state.scenario=null;state.outlook={id,models,chances:new Map(),scenarios:null};
  if(!models.length)return;
  const now=Date.now(),last=Math.max(...models.map(m=>+m.times.at(-1))),starts=dayStarts(now,last+2*864e5,timeZone());
  const days=starts.slice(0,-1).map((day,i)=>({...day,start:day.time,end:starts[i+1].time})).filter(day=>day.start<=last);
  weatherTypeChances(models,days,{from:now}).forEach((chance,i)=>{if(chance)state.outlook.chances.set(days[i].key,chance)});
  state.outlook.scenarios=scenarioClusters(models,days.filter(day=>day.start>=+v.times[0]&&day.end<=+v.times.at(-1)+36e5));
}
function activeScenario(){return state.scenario==null?null:state.outlook?.scenarios?.clusters[state.scenario]||null}

const INK='#14213d',MUTED='#5a6782',FONT='"Schibsted Grotesk",system-ui,sans-serif',COMBINED='#14213d';
const buffer=document.createElement('canvas'),calendarFormats=new Map();
const crisp=n=>Math.round(n)+.5;
function calendarLabel(day,options){const id=JSON.stringify(options);let format=calendarFormats.get(id);if(!format){format=new Intl.DateTimeFormat(undefined,{timeZone:'UTC',...options});calendarFormats.set(id,format)}return format.format(new Date(Date.UTC(day.year,day.month-1,day.day)))}
// Which statistics are on screen: history has one series, so it never shows members or a combined fan.
function effective(){const spread=state.mode!=='history',box=state.view==='box'&&spread,fanMode=spread?state.fanMode:'percentiles';return{box,fanMode,members:!box&&fanMode==='members',combined:spread&&(box?state.boxMode==='combined':fanMode==='combined')}}

// Time axis: ticks and labels follow the span, from hours (48 h) to years (long history).
function buildAxis(t0,t1,plotW){
  const days=dayStarts(t0,t1+3*864e5,timeZone()),span=Math.max((t1-t0)/864e5,1/24),pxDay=plotW/span,inside=t=>t>t0&&t<t1;
  const axis={major:[],minor:[],labels:[],hours:[],night:span<=20,twoRows:span<=3.5};
  if(span<=20){
    const every=pxDay>=20?1:Math.ceil(20/pxDay),options=pxDay>=50?{weekday:'short',day:'numeric'}:{day:'numeric'},step=span<=3.5?(pxDay/8>=30?3:6):(pxDay>=60?12:0);
    days.forEach((day,i)=>{
      const next=days[i+1]?.time??day.time+864e5;if(day.time>=t1||next<=t0)return;
      if(inside(day.time))axis.major.push(day.time);
      const a=Math.max(day.time,t0),b=Math.min(next,t1);
      if(i%every===0)axis.labels.push({time:(a+b)/2,text:calendarLabel(day,options),width:(b-a)/864e5*pxDay*every});
      if(step)for(let h=step;h<24;h+=step){const t=day.time+h*36e5;if(!inside(t))continue;axis.minor.push(t);if(span<=3.5)axis.hours.push({time:t,text:String(h).padStart(2,'0')})}
    });
  }else if(span<=120){
    const weekPx=pxDay*7,every=weekPx>=48?1:Math.ceil(48/weekPx);let week=0;
    for(const day of days){if(!inside(day.time))continue;if(day.weekday===1){axis.major.push(day.time);if(week++%every===0)axis.labels.push({time:day.time,text:calendarLabel(day,{day:'numeric',month:'short'}),width:Infinity})}else if(pxDay>=6)axis.minor.push(day.time)}
  }else{
    const pxMonth=pxDay*30.44,byYear=pxMonth<26,everyYear=Math.max(1,Math.ceil(34/(pxDay*365.25)));let first=true;
    for(const day of days){
      if(day.day!==1||!inside(day.time))continue;
      if(byYear){if(day.month===1){axis.major.push(day.time);if(day.year%everyYear===0)axis.labels.push({time:day.time,text:String(day.year),width:Infinity})}else if(pxMonth>=6)axis.minor.push(day.time)}
      else{axis.major.push(day.time);axis.labels.push({time:day.time,text:calendarLabel(day,day.month===1||first?{month:'short',year:'2-digit'}:{month:'short'}),width:Infinity});first=false}
    }
  }
  return axis;
}
function nightSpans(times,x){const spans=[];let open=null;for(let i=0;i<times.length-1;i++){const dark=solarElevation(new Date((+times[i]+ +times[i+1])/2),state.location.lat,state.location.lon)<0;if(dark&&open==null)open=x(times[i]);if(!dark&&open!=null){spans.push([open,x(times[i])]);open=null}}if(open!=null)spans.push([open,x(times.at(-1))]);return spans}
function drawTimeLabels(labels,x,y,lo,hi,font,color){ctx.font=font;ctx.fillStyle=color;ctx.textAlign='center';let lastRight=-Infinity;for(const label of labels){const w=ctx.measureText(label.text).width,xx=Math.max(lo+w/2,Math.min(hi-w/2,x(label.time)));if(w>label.width-4||xx-w/2<lastRight+6)continue;ctx.fillText(label.text,xx,y);lastRight=xx+w/2}}

// Vertical range of what is actually drawn: members when shown, otherwise the 10–90% band.
function panelExtent(panel,times,fx){
  let lo=Infinity,hi=-Infinity;const add=(...values)=>{for(const value of values)if(Number.isFinite(value)){if(value<lo)lo=value;if(value>hi)hi=value}};
  for(const time of times){
    if(fx.combined){const s=displayedCombinedStats(panel.key,time);if(s)add(s.p10,s.p90);if(panel.gust&&!fx.box)add(displayedCombinedStats(panel.gust,time)?.median);continue}
    for(const model of state.models.values()){const s=displayedStats(model,panel.key,time);if(!s)continue;if(fx.members)add(s.min,s.max);else add(s.p10,s.p90);if(!fx.box){add(s.control);if(panel.gust)add(displayedStats(model,panel.gust,time)?.median)}}
  }
  const scenario=activeScenario();
  if(scenario&&!fx.members)for(const m of scenario.members){const model=state.models.get(m.model),series=model?.vars[panel.key]?.members[m.member];if(!series)continue;for(const time of times){const index=modelIndex(model,time);if(index>=0)add(convert(series[index],panel.type,state.units))}}
  return[lo,hi];
}

function draw(){
  const v=visible();if(!v||!v.times.length)return;
  const fx=effective(),panels=VARIABLE_DEFS.filter(p=>state.panels.has(p.key)&&[...state.models.values()].some(m=>m.vars[p.key]));
  const dpr=devicePixelRatio||1,W=Math.max(300,$('chart').clientWidth),wide=W>=760,left=W<520?40:48,right=wide?44:12,head=24,gap=4,topBand=22;
  const t0=+v.times[0],t1=Math.max(+v.times.at(-1),t0+36e5),plotW=W-left-right,x=time=>left+(time-t0)/(t1-t0)*plotW;
  const axis=buildAxis(t0,t1,plotW),bottomBand=axis.twoRows?40:26,heights=panels.map(p=>Math.round(p.h*(wide?1.2:1))),total=topBand+heights.reduce((n,h)=>n+head+h+gap,0)+bottomBand;
  cv.width=Math.round(W*dpr);cv.height=Math.round(total*dpr);cv.style.height=`${total}px`;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,total);ctx.fillStyle='#fff';ctx.fillRect(0,0,W,total);
  const stride=Math.max(1,Math.floor(v.times.length/(plotW*1.5))),times=stride>1?v.times.filter((_,i)=>i%stride===0):v.times,night=axis.night?nightSpans(v.times,x):[];
  state.layout={left,right,W,plotW,t0,t1,dpr,panels:[],times:v.times,x};
  const dayFont=`600 11px ${FONT}`;
  drawTimeLabels(axis.labels,x,topBand-7,left,left+plotW,dayFont,MUTED);
  let y=topBand;
  panels.forEach((panel,pi)=>{
    const h=heights[pi],top=y+head,bot=top+h,[lo,hi]=panelExtent(panel,times,fx),factor=Math.abs((convert(1,panel.type,state.units)??1)-(convert(0,panel.type,state.units)??0))||1;
    const scale=niceScale(lo,hi,{fixed:panel.fixed,zero:panel.zero,minSpan:(panel.span||0)*factor,maxTicks:Math.max(2,Math.floor(h/20))}),Y=value=>bot-(value-scale.lo)/(scale.hi-scale.lo)*h;
    ctx.fillStyle='#f8fafb';ctx.fillRect(left,top,plotW,h);ctx.fillStyle='rgba(0,59,92,.06)';for(const [a,b] of night)ctx.fillRect(a,top,b-a,h);
    ctx.lineWidth=1;ctx.strokeStyle='rgba(29,65,86,.05)';ctx.beginPath();for(const t of axis.minor){ctx.moveTo(crisp(x(t)),top);ctx.lineTo(crisp(x(t)),bot)}ctx.stroke();
    ctx.strokeStyle='rgba(29,65,86,.15)';ctx.beginPath();for(const t of axis.major){ctx.moveTo(crisp(x(t)),top);ctx.lineTo(crisp(x(t)),bot)}ctx.stroke();
    ctx.strokeStyle='rgba(29,65,86,.10)';ctx.beginPath();for(const tick of scale.ticks){ctx.moveTo(left,crisp(Y(tick)));ctx.lineTo(left+plotW,crisp(Y(tick)))}ctx.stroke();
    const freezing=panel.type==='temperature'?convert(0,'temperature',state.units):null;
    if(freezing!=null&&freezing>scale.lo&&freezing<scale.hi){ctx.strokeStyle='rgba(0,111,158,.55)';ctx.beginPath();ctx.moveTo(left,crisp(Y(freezing)));ctx.lineTo(left+plotW,crisp(Y(freezing)));ctx.stroke()}
    ctx.save();ctx.beginPath();ctx.rect(left,top-1,plotW,h+2);ctx.clip();
    const scenario=activeScenario();ctx.globalAlpha=scenario?.28:1;
    if(fx.box)drawBoxes(panel,v.times,Y,x,plotW,fx);else drawFan(panel,times,Y,x,fx,scenario?.28:1);
    ctx.globalAlpha=1;if(scenario)drawScenario(scenario,panel,times,Y,x);
    ctx.restore();
    ctx.strokeStyle='rgba(29,65,86,.28)';ctx.lineWidth=1;ctx.strokeRect(crisp(left)-1,crisp(top)-1,plotW+1,h+1);
    if(!Number.isFinite(lo)){ctx.font=`12px ${FONT}`;ctx.fillStyle=MUTED;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('No data from the selected models',left+plotW/2,top+h/2)}
    ctx.font=`11px ${FONT}`;ctx.fillStyle=MUTED;ctx.textBaseline='middle';
    for(const tick of scale.ticks){const text=panel.type==='direction'?compass(tick):tickLabel(tick,scale.step),yy=Y(tick);ctx.textAlign='right';ctx.fillText(text,left-6,yy);if(wide){ctx.textAlign='left';ctx.fillText(text,left+plotW+6,yy)}}
    ctx.textBaseline='alphabetic';ctx.textAlign='left';ctx.fillStyle=INK;ctx.font=`600 12px ${FONT}`;ctx.fillText(panel.title,left,top-7);
    const titleW=ctx.measureText(panel.title).width,unit=unitFor(panel.type,state.units);ctx.font=`11px ${FONT}`;ctx.fillStyle=MUTED;ctx.fillText(unit,left+titleW+6,top-7);
    state.layout.panels.push({panel,top,bot,Y,scale,titleEnd:left+titleW+12+ctx.measureText(unit).width});y=bot+gap;
  });
  ctx.strokeStyle='rgba(29,65,86,.4)';ctx.lineWidth=1;ctx.beginPath();for(const t of axis.major){ctx.moveTo(crisp(x(t)),y-gap);ctx.lineTo(crisp(x(t)),y-gap+5)}for(const t of axis.minor){ctx.moveTo(crisp(x(t)),y-gap);ctx.lineTo(crisp(x(t)),y-gap+3)}ctx.stroke();
  if(axis.twoRows)drawTimeLabels(axis.hours.map(label=>({...label,width:Infinity})),x,y+11,left-8,left+plotW+8,`10px ${FONT}`,MUTED);
  drawTimeLabels(axis.labels,x,y+(axis.twoRows?27:14),left,left+plotW,dayFont,INK);
  buffer.width=cv.width;buffer.height=cv.height;buffer.getContext('2d').drawImage(cv,0,0);
  if(state.cursor!=null)paintCursor();
}

function pathLine(times,getValue,x,Y,color,width=2,dash=[],wrap=false){ctx.beginPath();let moved=false,previous=null;for(const time of times){const value=getValue(time);if(Number.isFinite(value)){const xx=x(time),yy=Y(value);if(!moved||(wrap&&Math.abs(value-previous)>180))ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy);moved=true;previous=value}else moved=false}ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineJoin='round';ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([])}
function fillBand(times,getStats,a,b,x,Y,color,alpha){ctx.beginPath();let started=false;for(const time of times){const s=getStats(time);if(s){ctx.lineTo(x(time),Y(s[a]));started=true}}for(let i=times.length-1;i>=0;i--){const s=getStats(times[i]);if(s)ctx.lineTo(x(times[i]),Y(s[b]))}if(started){ctx.closePath();ctx.fillStyle=color+alpha;ctx.fill()}}
function memberLine(times,model,member,type,x,Y,color,alpha,width=.7){ctx.beginPath();let moved=false,previous=null;for(const time of times){const index=modelIndex(model,time),value=index>=0?convert(member[index],type,state.units):null;if(Number.isFinite(value)){const wrapped=type==='direction'&&previous!=null&&Math.abs(value-previous)>180;if(!moved||wrapped)ctx.moveTo(x(time),Y(value));else ctx.lineTo(x(time),Y(value));moved=true;previous=value}else{moved=false;previous=null}}const before=ctx.globalAlpha;ctx.strokeStyle=color;ctx.lineWidth=width;ctx.globalAlpha=alpha;ctx.stroke();ctx.globalAlpha=before}
function drawFan(panel,times,Y,x,fx,base=1){
  const wrap=panel.type==='direction';
  if(fx.combined){const stats=time=>displayedCombinedStats(panel.key,time);if(!wrap){fillBand(times,stats,'p10','p90',x,Y,COMBINED,'28');fillBand(times,stats,'p25','p75',x,Y,COMBINED,'50')}pathLine(times,time=>stats(time)?.median,x,Y,COMBINED,2.2,[],wrap);if(panel.gust)pathLine(times,time=>displayedCombinedStats(panel.gust,time)?.median,x,Y,'#3e5665',1.2,[2,3]);return}
  for(const model of state.models.values()){
    const variable=model.vars[panel.key];if(!variable)continue;const stats=time=>displayedStats(model,panel.key,time);
    if(fx.members){const alpha=base*Math.max(.14,Math.min(.5,9/Math.max(1,variable.members.length)));for(const member of variable.members)memberLine(times,model,member,panel.type,x,Y,model.color,alpha)}
    else if(!wrap){fillBand(times,stats,'p10','p90',x,Y,model.color,'24');fillBand(times,stats,'p25','p75',x,Y,model.color,'48')}
    pathLine(times,time=>stats(time)?.median,x,Y,model.color,2,[],wrap);
    if(variable.control&&variable.members.length)pathLine(times,time=>stats(time)?.control,x,Y,model.color,1.1,[5,3],wrap);
    if(panel.gust)pathLine(times,time=>displayedStats(model,panel.gust,time)?.median,x,Y,model.color,1.2,[2,3]);
  }
}
// The selected scenario: its members in model colours, plus their mean as a dark line.
function drawScenario(scenario,panel,times,Y,x){
  const list=scenario.members.map(m=>{const model=state.models.get(m.model);return{model,weight:m.weight,series:model?.vars[panel.key]?.members[m.member]}}).filter(entry=>entry.series);
  for(const entry of list)memberLine(times,entry.model,entry.series,panel.type,x,Y,entry.model.color,.5,.9);
  if(panel.type==='direction'||!list.length)return;
  pathLine(times,time=>{let sum=0,weight=0;for(const entry of list){const index=modelIndex(entry.model,time),value=index>=0?entry.series[index]:null;if(Number.isFinite(value)){sum+=entry.weight*value;weight+=entry.weight}}return weight?convert(sum/weight,panel.type,state.units):null},x,Y,'#fff',4.5);
  pathLine(times,time=>{let sum=0,weight=0;for(const entry of list){const index=modelIndex(entry.model,time),value=index>=0?entry.series[index]:null;if(Number.isFinite(value)){sum+=entry.weight*value;weight+=entry.weight}}return weight?convert(sum/weight,panel.type,state.units):null},x,Y,'#102f40',2.4);
}
function drawBoxes(panel,times,Y,x,plotW,fx){const combined=fx.combined,models=combined?[{color:COMBINED}]:[...state.models.values()],baseHours=state.range<=48?3:state.range<=168?6:12,hours=combined&&state.range>48?Math.max(6,baseHours/2):baseHours,sample=times.filter((_,i)=>i%hours===0),group=Math.min(plotW/sample.length*.82,combined?18:30),bw=Math.max(2,group/models.length-1);for(const time of sample){models.forEach((model,mi)=>{const s=combined?displayedCombinedStats(panel.key,time):displayedStats(model,panel.key,time);if(!s)return;const xx=x(time)-group/2+(mi+.5)*group/models.length;ctx.strokeStyle=model.color;ctx.fillStyle=model.color+'55';ctx.lineWidth=1;if(panel.type==='direction'){ctx.beginPath();ctx.arc(xx,Y(s.median),Math.max(2,bw/2),0,Math.PI*2);ctx.fill();ctx.stroke();return}ctx.beginPath();ctx.moveTo(xx,Y(s.p10));ctx.lineTo(xx,Y(s.p90));ctx.stroke();ctx.fillRect(xx-bw/2,Y(s.p75),bw,Math.max(1,Y(s.p25)-Y(s.p75)));ctx.strokeRect(xx-bw/2,Y(s.p75),bw,Math.max(1,Y(s.p25)-Y(s.p75)));ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(xx-bw/2,Y(s.median));ctx.lineTo(xx+bw/2,Y(s.median));ctx.stroke();ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(xx-bw/3,Y(s.p10));ctx.lineTo(xx+bw/3,Y(s.p10));ctx.moveTo(xx-bw/3,Y(s.p90));ctx.lineTo(xx+bw/3,Y(s.p90));ctx.stroke()})}}

function cursorTime(clientX){const r=cv.getBoundingClientRect(),l=state.layout,px=(clientX-r.left)*l.W/r.width;return Math.max(l.t0,Math.min(l.t1,l.t0+(px-l.left)/l.plotW*(l.t1-l.t0)))}
function setCursor(time,clientX,clientY){if(!state.layout)return;state.cursor=time;paintCursor();renderTooltip(time,clientX,clientY)}
// Restores the finished chart from the buffer, then adds the cursor line, median markers and readouts.
function paintCursor(){
  const l=state.layout;if(!l)return;
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);ctx.drawImage(buffer,0,0);ctx.setTransform(l.dpr,0,0,l.dpr,0,0);
  if(state.cursor==null||!l.panels.length)return;
  const date=new Date(state.cursor),xx=l.x(state.cursor),fx=effective();
  ctx.strokeStyle='rgba(16,47,64,.75)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(crisp(xx),l.panels[0].top);ctx.lineTo(crisp(xx),l.panels.at(-1).bot);ctx.stroke();
  for(const {panel,top,Y,scale,titleEnd} of l.panels){
    const entries=(fx.combined?[{name:'Combined',color:COMBINED,s:combinedStats(panel.key,date)}]:[...state.models.values()].map(m=>({name:m.short,color:m.color,s:statsFor(m,panel.key,date)}))).filter(entry=>entry.s);
    for(const entry of entries){const value=convert(entry.s.median,panel.type,state.units);if(value==null||value<scale.lo||value>scale.hi)continue;ctx.beginPath();ctx.arc(xx,Y(value),4,0,Math.PI*2);ctx.fillStyle=entry.color;ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke()}
    ctx.font=`11px ${FONT}`;ctx.textBaseline='alphabetic';const texts=entries.map(entry=>`${entry.name} ${formatValue(entry.s.median,panel.type,state.units)}`),widths=texts.map(text=>ctx.measureText(text).width),need=widths.reduce((n,w)=>n+w+24,0);
    if(need>l.left+l.plotW-titleEnd)continue;
    let right=l.left+l.plotW;
    for(let i=entries.length-1;i>=0;i--){ctx.textAlign='right';ctx.fillStyle=INK;ctx.fillText(texts[i],right,top-7);ctx.beginPath();ctx.arc(right-widths[i]-8,top-11,4,0,Math.PI*2);ctx.fillStyle=entries[i].color;ctx.fill();right-=widths[i]+24}
  }
}
function renderTooltip(time,clientX,clientY){const l=state.layout,date=new Date(time),primary=state.models.get(state.primary),rows=[];for(const {panel} of l.panels){const s=statsFor(primary,panel.key,date);if(!s)continue;const extra=panel.key==='precip'?` · ${s.probability.toFixed(0)}% ≥ ${formatValue(state.threshold,'precipitation',state.units)}`:'';rows.push(`<div class="tip-row"><span>${panel.title}</span><b>${formatValue(s.median,panel.type,state.units)}${extra}</b></div>`);if(panel.type!=='direction')rows.push(`<div class="tip-row"><span>10–90%</span><span>${formatValue(s.p10,panel.type,state.units)} – ${formatValue(s.p90,panel.type,state.units)}</span></div>`)}rows.push(...[...state.models.values()].filter(m=>m.id!==state.primary).map(m=>{const s=statsFor(m,'t2m',date);return s?`<div class="tip-row"><span>${m.short} temperature</span><span>${formatValue(s.median,'temperature',state.units)}</span></div>`:''}));els.tip.innerHTML=`<strong>${formatDate(date,{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZoneName:'short'})}</strong>${rows.join('')}`;els.tip.hidden=false;const rect=$('chart').getBoundingClientRect(),tipW=els.tip.offsetWidth,tipH=els.tip.offsetHeight,x=clientX==null?l.x(date)-tipW/2:clientX-rect.left+12,y=clientY==null?8:clientY-rect.top+12;els.tip.style.left=`${Math.max(4,Math.min(rect.width-tipW-4,x))}px`;els.tip.style.top=`${Math.max(4,Math.min(rect.height-tipH-4,y))}px`}

function renderTable(){const v=visible(),panels=VARIABLE_DEFS.filter(p=>state.panels.has(p.key));$('table-head').innerHTML=`<tr><th>Valid time</th><th>Model</th>${panels.map(p=>`<th>${p.title}<br>${unitFor(p.type,state.units)}</th>`).join('')}</tr>`;const stride=Math.max(1,Math.round(v.times.length/60));const rows=[];for(let i=0;i<v.times.length;i+=stride)for(const model of state.models.values())rows.push(`<tr><td>${formatDate(v.times[i],{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</td><td>${model.short}</td>${panels.map(p=>{const s=statsFor(model,p.key,v.times[i]);return`<td>${s?`${formatValue(s.median,p.type,state.units)} (${formatValue(s.p10,p.type,state.units)}–${formatValue(s.p90,p.type,state.units)})`:'—'}</td>`}).join('')}</tr>`);$('table-body').innerHTML=rows.join('');$('table-caption').textContent=`${state.mode==='history'?'Reanalysis':'Forecast'} values; median and 10–90% range`}

async function chooseLocation(location){if($('place-dialog').open)$('place-dialog').close();state.location=location;state.recent=[location,...state.recent.filter(item=>!sameLoc(item,location))].slice(0,15);writeJSON('meteogram.recent',state.recent);rebuildLocations();await loadForecast()}
async function search(){const q=$('q').value.trim();if(!q)return;show($('place-err'),'');$('go').disabled=true;try{const parsed=parsePlaceQuery(q),params=new URLSearchParams({name:parsed.name,count:'10',language:'en',format:'json'});if(parsed.countryCode)params.set('countryCode',parsed.countryCode);const result=await fetchCached(`${GEO}?${params}`,`geo:v4:${parsed.name.toLowerCase()}:${parsed.countryCode||'*'}`,30*864e5);const places=(result.json.results||[]).map(x=>({name:[x.name,x.admin1,x.country].filter(Boolean).join(', '),detail:[x.admin2,Array.isArray(x.postcodes)?x.postcodes[0]:x.postcodes,x.country_code].filter(Boolean).join(' · '),lat:x.latitude,lon:x.longitude,timezone:x.timezone}));if(!places.length)return show($('place-err'),`No place found for “${q}”. Try the place name followed by a country, such as “Southport UK”.`);const list=$('search-results');list.replaceChildren(...places.map(place=>{const button=document.createElement('button');button.type='button';button.className='place-result';const name=document.createElement('strong'),detail=document.createElement('span'),coords=document.createElement('span');name.textContent=place.name;detail.textContent=place.detail||'Select this result';coords.className='coords';coords.textContent=`${place.lat.toFixed(3)}°, ${place.lon.toFixed(3)}°`;button.append(name,detail,coords);button.addEventListener('click',()=>{$('search-dialog').close();chooseLocation(place)});return button}));$('search-dialog').showModal()}catch(error){show($('place-err'),`Search failed: ${error.message}`)}finally{$('go').disabled=false}}
async function useLocation(){if(!navigator.geolocation)return show($('place-err'),'Geolocation is not supported by this browser.');navigator.geolocation.getCurrentPosition(async pos=>{state.location={name:'Current location',lat:pos.coords.latitude,lon:pos.coords.longitude,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone};state.recent.unshift(state.location);$('place-dialog').close();rebuildLocations();await loadForecast()},error=>show($('place-err'),`Could not use your location: ${error.message}`),{enableHighAccuracy:false,timeout:10000})}

let worldMap=null,mapMarker=null,mapPoint=null;
function openMap(){if(!window.L)return show($('place-err'),'The map library could not load. Check your connection and try again.');$('map-dialog').showModal();if(!worldMap){worldMap=L.map('world-map',{worldCopyJump:true}).setView([state.location.lat,state.location.lon],Math.abs(state.location.lat)>70?3:5);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(worldMap);worldMap.on('click',event=>setMapPoint(event.latlng.lat,event.latlng.lng))}else worldMap.setView([state.location.lat,state.location.lon],worldMap.getZoom());setTimeout(()=>worldMap.invalidateSize(),0)}
function setMapPoint(lat,lon){mapPoint={lat,lon};if(mapMarker)mapMarker.setLatLng([lat,lon]);else mapMarker=L.circleMarker([lat,lon],{radius:8,color:'#fff',weight:2,fillColor:'#007c91',fillOpacity:1}).addTo(worldMap);$('map-coordinates').textContent=`${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;$('use-map-location').disabled=false}
async function useMapLocation(){if(!mapPoint)return;const {lat,lon}=mapPoint;$('use-map-location').disabled=true;$('map-coordinates').textContent='Resolving local time zone…';let timezone='UTC';try{const params=new URLSearchParams({latitude:lat,longitude:lon,current:'temperature_2m',forecast_days:'1',timezone:'auto'}),result=await fetchCached(`${FORECAST}?${params}`,`timezone:v1:${lat.toFixed(2)},${lon.toFixed(2)}`,30*864e5);timezone=result.json.timezone||'UTC'}catch{}$('map-dialog').close();await chooseLocation({name:`Map point ${lat.toFixed(3)}°, ${lon.toFixed(3)}°`,lat,lon,timezone});$('use-map-location').disabled=false}

function updateUrl(){if(!state.location)return;const runs=[...state.selected].filter(id=>(state.runSelections[id]||'latest')!=='latest').map(id=>`${id}@${state.runSelections[id]}`).join(','),p=new URLSearchParams({lat:state.location.lat.toFixed(4),lon:state.location.lon.toFixed(4),name:state.location.name,tz:state.location.timezone||'',models:[...state.selected].join(','),primary:state.mode==='forecast'?state.primary:[...state.selected][0],mode:state.mode,runs,view:state.view,fan:state.fanMode,boxes:state.boxMode,range:state.range,tab:state.tab,detail:state.detail,units:state.units,time:state.timeMode,rain:state.threshold,panels:[...state.panels].join(',')});history.replaceState(null,'',`${location.pathname}?${p}`)}
function loadUrl(){const p=new URLSearchParams(location.search),lat=Number(p.get('lat')),lon=Number(p.get('lon'));if(p.has('lat')&&p.has('lon')&&Number.isFinite(lat)&&Number.isFinite(lon))state.location={name:p.get('name')||`${lat.toFixed(2)}, ${lon.toFixed(2)}`,lat,lon,timezone:p.get('tz')||Intl.DateTimeFormat().resolvedOptions().timeZone};else state.location=readJSON('meteogram.last',DEFAULT_LOC);const ids=(p.get('models')||'').split(',').filter(id=>MODEL_DEFS.some(m=>m.id===id));if(ids.length)state.selected=new Set(ids);if(['forecast','seasonal'].includes(p.get('mode')))state.mode=p.get('mode');for(const entry of (p.get('runs')||'').split(',')){const [id,run]=entry.split('@');if(RUN_MODEL_IDS[id]&&/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(run||''))state.runSelections[id]=run}if(['overview','explore'].includes(p.get('tab')))state.tab=p.get('tab');if(['range','models','members'].includes(p.get('detail')))state.detail=p.get('detail');if(['fan','box'].includes(p.get('view')))state.view=p.get('view');if(['members','percentiles','combined'].includes(p.get('fan')))state.fanMode=p.get('fan');if(['separate','combined'].includes(p.get('boxes')))state.boxMode=p.get('boxes');if([48,168,360].includes(Number(p.get('range'))))state.range=Number(p.get('range'));if(['metric','uk','us'].includes(p.get('units')))state.units=p.get('units');if(['local','utc'].includes(p.get('time')))state.timeMode=p.get('time');if(Number.isFinite(Number(p.get('rain')))&&Number(p.get('rain'))>0)state.threshold=Number(p.get('rain'));const panels=(p.get('panels')||'').split(',').filter(key=>VARIABLE_DEFS.some(v=>v.key===key));if(panels.length)state.panels=new Set(panels);state.primary=state.selected.has(p.get('primary'))?p.get('primary'):[...state.selected][0]}

function exportCsv(){const v=visible(),rows=[['valid_time','model','variable','member','value','unit']];for(const model of state.models.values())for(const time of v.times){const index=nearestIndex(model.times,time);for(const def of VARIABLE_DEFS.filter(p=>state.panels.has(p.key))){const variable=model.vars[def.key];if(!variable)continue;if(variable.control)rows.push([time.toISOString(),model.id,def.key,'control',convert(variable.control[index],def.type,state.units),unitFor(def.type,state.units)]);variable.members.forEach((member,mi)=>rows.push([time.toISOString(),model.id,def.key,`member${String(mi+1).padStart(2,'0')}`,convert(member[index],def.type,state.units),unitFor(def.type,state.units)]))}}download(new Blob([rows.map(r=>r.map(csvCell).join(',')).join('\n')],{type:'text/csv'}),`meteogram-${slug(state.location.name)}.csv`)}
function csvCell(v){const s=String(v??'');return/[",\n]/.test(s)?`"${s.replaceAll('"','""')}"`:s}function slug(s){return s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function exportPng(){cv.toBlob(blob=>blob&&download(blob,`meteogram-${slug(state.location.name)}.png`),'image/png')}
async function share(){updateUrl();try{await navigator.clipboard.writeText(location.href);$('share').textContent='Copied';setTimeout(()=>$('share').textContent='Copy link',1800)}catch{show(els.error,'Could not copy the link; copy it from the address bar.')}}

function bind(){
  $('go').addEventListener('click',search);$('q').addEventListener('keydown',e=>{if(e.key==='Enter')search()});$('near').addEventListener('click',useLocation);$('open-map').addEventListener('click',openMap);$('use-map-location').addEventListener('click',useMapLocation);els.loc.addEventListener('change',async()=>{state.location=els.loc._locations[Number(els.loc.value)];$('place-dialog').close();await loadForecast()});
  $('fav').addEventListener('click',()=>{const i=state.favourites.findIndex(x=>sameLoc(x,state.location));if(i>=0)state.favourites.splice(i,1);else state.favourites.push(state.location);writeJSON('meteogram.favs',state.favourites);rebuildLocations()});
  document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{state.view=b.dataset.view;document.querySelectorAll('[data-view]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',x===b)});updateUrl();render()}));
  $('fan-mode').addEventListener('change',()=>{state.fanMode=$('fan-mode').value;updateUrl();render()});
  $('box-mode').addEventListener('change',()=>{state.boxMode=$('box-mode').value;updateUrl();render()});
  document.querySelectorAll('[data-range]').forEach(b=>b.addEventListener('click',()=>{state.range=Number(b.dataset.range);syncControls();updateUrl();render()}));
  document.querySelectorAll('[data-detail]').forEach(b=>b.addEventListener('click',()=>{state.detail=b.dataset.detail;syncControls();updateUrl();render()}));
  document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{state.tab=b.dataset.tab;updateUrl();render();scrollTo(0,0)}));
  $('open-place').addEventListener('click',()=>{show($('place-err'),'');$('place-dialog').showModal()});$('open-settings').addEventListener('click',()=>$('settings-dialog').showModal());
  for(const id of ['place-dialog','settings-dialog'])$(id).addEventListener('click',e=>{if(e.target===$(id))$(id).close()});
  for(const id of ['history','seasonal','forecast'])$(id).addEventListener('click',()=>$('settings-dialog').close());
  $('units').addEventListener('change',()=>{state.units=$('units').value;updateUrl();render()});$('time-mode').addEventListener('change',()=>{state.timeMode=$('time-mode').value;finishLoad()});$('rain-threshold').addEventListener('change',()=>{state.threshold=Number($('rain-threshold').value);statCache.clear();updateUrl();render()});
  $('primary').addEventListener('change',()=>{state.primary=$('primary').value;updateUrl();render()});
  $('history').addEventListener('click',loadHistory);$('seasonal').addEventListener('click',loadSeasonal);$('forecast').addEventListener('click',loadForecast);$('share').addEventListener('click',share);$('csv').addEventListener('click',exportCsv);$('png').addEventListener('click',exportPng);
  cv.addEventListener('pointermove',e=>setCursor(cursorTime(e.clientX),e.clientX,e.clientY));cv.addEventListener('pointerdown',e=>setCursor(cursorTime(e.clientX),e.clientX,e.clientY));cv.addEventListener('pointerleave',()=>{if(!matchMedia('(pointer:coarse)').matches){els.tip.hidden=true;state.cursor=null;paintCursor()}});cv.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key)||!state.layout)return;e.preventDefault();const step=3600000*(e.key==='ArrowRight'?1:-1),current=state.cursor??state.layout.t0;setCursor(Math.max(state.layout.t0,Math.min(state.layout.t1,current+step)))});
  addEventListener('resize',()=>requestAnimationFrame(()=>$('explore').hidden?(resizeOverview(),drawRadar()):draw()));new ResizeObserver(()=>{if(!$('explore').hidden&&state.layout&&Math.abs($('chart').clientWidth-state.layout.W)>1)draw()}).observe($('chart'));
}

function initDates(){const max=new Date(Date.now()-6*864e5),iso=d=>d.toISOString().slice(0,10);$('from').min=$('to').min='1940-01-01';$('from').max=$('to').max=iso(max);$('to').value=iso(max);$('from').value=iso(new Date(max-6*864e5))}
function syncControls(){document.querySelectorAll('#models input').forEach(x=>x.checked=state.selected.has(x.value));document.querySelectorAll('[data-view]').forEach(x=>{x.classList.toggle('active',x.dataset.view===state.view);x.setAttribute('aria-pressed',x.dataset.view===state.view)});document.querySelectorAll('[data-range],[data-detail]').forEach(x=>{const on=x.dataset.range?Number(x.dataset.range)===state.range:x.dataset.detail===state.detail;x.classList.toggle('active',on);x.setAttribute('aria-pressed',on)});$('fan-mode').value=state.fanMode;$('box-mode').value=state.boxMode;$('units').value=state.units;$('time-mode').value=state.timeMode;if([...$('rain-threshold').options].some(o=>Number(o.value)===state.threshold))$('rain-threshold').value=state.threshold}

loadUrl();buildControls();syncControls();state.recent=[state.location,...state.recent.filter(x=>!sameLoc(x,state.location))].slice(0,15);rebuildLocations();initDates();bind();state.mode==='seasonal'?loadSeasonal():loadForecast();
if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
