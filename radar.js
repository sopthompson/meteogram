// Loads recent radar for a place, runs the nowcast and draws the "next hour" section.
import { decodeField,estimateMotion,nowcast,nearestRain,nowcastText,level } from './nowcast.mjs';
import { compass } from './lib.mjs';

const MAPS='https://api.rainviewer.com/public/weather-maps.json',ZOOM=6,CELLS=256,WORLD=2**ZOOM*CELLS,FRAMES=7,$=id=>document.getElementById(id),n1=v=>v.toFixed(1);
const mercX=lon=>(lon+180)/360,mercY=lat=>(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2;
const fields=new Map();

async function pixels(url,size,signal) {
  const response=await fetch(url,{signal});if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const bitmap=await createImageBitmap(await response.blob(),{premultiplyAlpha:'none',colorSpaceConversion:'none'}),canvas=document.createElement('canvas');canvas.width=canvas.height=size;
  const c=canvas.getContext('2d',{willReadFrequently:true});c.drawImage(bitmap,0,0);return c.getImageData(0,0,size,size).data;
}

// Returns {status:'ok'|'uncovered'|'old', ...}. The place is rounded to 0.1° in the request;
// the exact position is worked out here.
export async function loadRadar({lat,lon},signal) {
  if(Math.abs(lat)>75)return {status:'uncovered'};
  const maps=await (await fetch(MAPS,{signal,cache:'no-cache'})).json(),recent=(maps.radar?.past||[]).slice(-FRAMES),now=Date.now();
  if(recent.length<3||now-recent.at(-1).time*1e3>35*6e4)return {status:'old'};
  const la=lat.toFixed(1),lo=lon.toFixed(1),px=(CELLS-1)/2+(mercX(lon)-mercX(+lo))*WORLD,py=(CELLS-1)/2+(mercY(lat)-mercY(+la))*WORLD;
  const cover=await pixels(`${maps.host}/v2/coverage/0/256/${ZOOM}/${la}/${lo}/0/0_0.png`,256,signal);
  if(cover[4*(Math.round(py)*256+Math.round(px))+3]>0)return {status:'uncovered'};
  const wanted=new Set(),frames=await Promise.all(recent.map(async f=>{const url=`${maps.host}${f.path}/512/${ZOOM}/${la}/${lo}/2/0_0.png`;wanted.add(url);if(!fields.has(url))fields.set(url,decodeField(await pixels(url,512,signal),512,CELLS));return{time:f.time*1e3,field:fields.get(url)}}));
  for(const key of fields.keys())if(!wanted.has(key))fields.delete(key);
  const cellKm=40075*Math.cos(lat*Math.PI/180)/WORLD;
  return {status:'ok',lat,lon,frames,px,py,cellKm,motion:estimateMotion(frames),time:frames.at(-1).time};
}

const COMPASS={N:'north',NE:'north-east',E:'east',SE:'south-east',S:'south',SW:'south-west',W:'west',NW:'north-west'};
function nearestText(radar) {
  const near=nearestRain(radar.frames.at(-1).field,radar.px,radar.py,radar.cellKm),m=radar.motion;
  if(!near)return 'No rain on radar within about 150 km.';
  const base=`Nearest rain is ${Math.round(near.km)} km to the ${COMPASS[compass(near.bearing)]}`;if(near.km<3)return '';
  const speed=m?Math.hypot(m.x,m.y):0;if(speed*60*radar.cellKm<6)return `${base} and barely moving.`;
  const towards=-(near.dx*m.x+near.dy*m.y)/speed,miss=Math.abs(near.dx*m.y-near.dy*m.x)/speed*radar.cellKm;
  return `${base}, ${towards<=0?'moving away':miss<12?'heading this way':'set to pass by'}.`;
}

const HEIGHT=104,Y=rate=>HEIGHT-Math.sqrt(Math.min(rate,30)/30)*HEIGHT;
export function renderRadar(radar,{formatTime,noun,modelChance}) {
  const el=$('next-hour'),chart=$('nh-chart');
  if(!radar||radar.status==='old'){el.hidden=true;return}
  el.hidden=false;chart.hidden=true;chart.replaceChildren();$('nh-title').textContent='';$('nh-source').textContent='';
  if(radar.status==='uncovered'){el.classList.add('quiet');$('nh-detail').textContent='No rain radar covers this place, so there is no next-hour forecast.';return}
  const {points}=nowcast(radar.frames,{px:radar.px,py:radar.py,now:Date.now(),cellKm:radar.cellKm,motion:radar.motion}),said=nowcastText(points,noun);
  if(!said){el.hidden=true;return}
  const speed=radar.motion?Math.hypot(radar.motion.x,radar.motion.y)*60*radar.cellKm:0,known=points.filter(p=>p.chance!=null);
  $('nh-title').textContent=said.text;$('nh-detail').textContent=said.kind==='dry'?nearestText(radar):speed>=6?`Rain is moving ${COMPASS[compass((Math.atan2(radar.motion.x,-radar.motion.y)*180/Math.PI+360)%360)]} at about ${Math.round(speed/5)*5} km/h.`:'Rain is barely moving.';
  if(said.kind!=='dry'&&modelChance<15)$('nh-detail').textContent+=' The forecast models do not show it.';
  $('nh-source').innerHTML=`Radar from ${formatTime(radar.time)}, <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>`;
  el.classList.toggle('quiet',said.kind==='dry');if(said.kind==='dry')return;
  chart.hidden=false;
  const W=Math.max(260,chart.clientWidth),left=86,right=22,x=m=>left+m/60*(W-left-right),smooth=known.map((p,i)=>{const w=known.slice(Math.max(0,i-1),i+2);return{...p,ifWet:w.reduce((n,q)=>n+q.ifWet,0)/w.length}});
  const line=smooth.map((p,i)=>`${i?'L':'M'}${n1(x(p.minute))} ${n1(Y(p.ifWet))}`).join(''),stops=smooth.map(p=>`<stop offset="${(p.minute/60).toFixed(3)}" stop-opacity="${(p.chance/100).toFixed(2)}"/>`).join('');
  const bands=[['Heavy',7.5,30],['Moderate',2.5,7.5],['Light',0,2.5]];
  chart.innerHTML=`<svg width="${W}" height="${HEIGHT+48}" viewBox="0 0 ${W} ${HEIGHT+48}" tabindex="0" role="img" aria-label="Rain in the next hour. ${[0,10,20,30,40,50,60].map(m=>{const p=known.find(q=>q.minute===m);return p?`${m} minutes: ${Math.round(p.chance)}% chance`:''}).filter(Boolean).join(', ')}."><defs><linearGradient id="nh-fade" gradientUnits="userSpaceOnUse" x1="${left}" x2="${n1(x(60))}" y1="0" y2="0">${stops}</linearGradient></defs>
    ${bands.map(([name,a,b])=>`<path d="M${left} ${n1(Y(a))}H${n1(x(60))}" class="grid"/><text x="${left-22}" y="${n1((Y(a)+Y(b))/2+4)}" text-anchor="end" class="anno">${name}</text>`).join('')}
    <path d="${line}L${n1(x(known.at(-1).minute))} ${HEIGHT}L${n1(x(known[0].minute))} ${HEIGHT}Z" fill="url(#nh-fade)" class="nh-area"/><path d="${line}" stroke="url(#nh-fade)" class="nh-line"/>
    ${[0,10,20,30,40,50,60].map(m=>{const p=known.find(q=>q.minute===m);return `<text x="${n1(x(m))}" y="${HEIGHT+20}" class="hour-label">${m===0?'Now':W<420&&m%20?'':`${m} min`}</text>${p?`<text x="${n1(x(m))}" y="${HEIGHT+40}" class="nh-chance">${Math.round(p.chance)}%</text>`:''}`}).join('')}<text x="${left-22}" y="${HEIGHT+40}" text-anchor="end" class="anno">Chance</text>
    <path id="nh-cursor" d="M0 0V${HEIGHT}" hidden/></svg>`;
  const svg=chart.firstElementChild,cursor=$('nh-cursor'),source=$('nh-detail').textContent;let at=null;
  const read=m=>{at=m;if(m==null){cursor.setAttribute('hidden','');$('nh-detail').textContent=source;return}const p=known.reduce((a,b)=>Math.abs(b.minute-m)<Math.abs(a.minute-m)?b:a);cursor.removeAttribute('hidden');cursor.setAttribute('transform',`translate(${n1(x(p.minute))} 0)`);$('nh-detail').textContent=`${formatTime(p.time)}: ${Math.round(p.chance)}% chance${p.chance>=5?`, ${level(p.ifWet)} if it falls (${p.ifWet<1?p.ifWet.toFixed(1):Math.round(p.ifWet)} mm an hour)`:''}.`};
  const minute=e=>{const r=svg.getBoundingClientRect();return Math.max(0,Math.min(60,((e.clientX-r.left)*W/r.width-left)/(W-left-right)*60))};
  svg.addEventListener('pointermove',e=>{if(e.pointerType==='mouse')read(minute(e))});svg.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')read(null)});svg.addEventListener('click',e=>read(minute(e)));
  svg.addEventListener('keydown',e=>{if(e.key==='Escape')return read(null);if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();read(Math.max(0,Math.min(60,(at??-2)+(e.key==='ArrowRight'?2:-2))))});
}
