// The animated radar map: the last 30 minutes, then the next hour as a forecast.
import { nowcastMap,rainRate,WET } from './nowcast.mjs';
import { CELL,project,tileFor,unpack,pickPlaces } from './map.mjs';

const $=id=>document.getElementById(id),COLS=192,ROWS=144,STEP=10*6e4,PAST=4;
const SCALE=[[WET,[143,189,240]],[2.5,[31,111,208]],[7.5,[59,26,120]]],UNKNOWN=[110,125,150];
const still=matchMedia('(prefers-reduced-motion: reduce)');
let show=null,index=0,timer=0,playing=!still.matches,seen=false,wired=false,job=0;
// A link to #radar keeps the map in view while the rest of the page loads, until the reader moves.
let jump=location.hash==='#radar';const stay=()=>{jump=false};for(const e of ['wheel','touchstart','pointerdown','keydown'])addEventListener(e,stay,{once:true,passive:true});setTimeout(stay,12e3);

function colour(rate) { // between the three key colours, by the logarithm of the rate
  const r=Math.log(Math.max(WET,rate));let i=0;while(i<SCALE.length-2&&r>Math.log(SCALE[i+1][0]))i++;
  const [a,ca]=SCALE[i],[b,cb]=SCALE[i+1],f=Math.min(1,(r-Math.log(a))/(Math.log(b)-Math.log(a)));return ca.map((v,k)=>v+(cb[k]-v)*f);
}
function picture(width,height,at) {
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const c=canvas.getContext('2d'),image=c.createImageData(width,height);
  for(let k=0;k<width*height;k++){const p=at(k);if(!p)continue;image.data.set([...p[0],255*p[1]],4*k)}
  c.putImageData(image,0,0);return canvas;
}
const seenPicture=(field,box)=>picture(box.width,box.height,k=>{const x=box.x+k%box.width,y=box.y+Math.floor(k/box.width),rate=rainRate(field.data[y*field.size+x]);return rate>=WET?[colour(rate),.88]:null});
const forecastPicture=m=>picture(m.width,m.height,k=>m.chance[k]<0?[UNKNOWN,.4]:m.chance[k]>=.05?[colour(m.rate[k]),.88*m.chance[k]]:null);

function drawMap(tile,view,width,height,dpr) {
  const canvas=document.createElement('canvas');canvas.width=width*dpr;canvas.height=height*dpr;const c=canvas.getContext('2d');c.scale(dpr,dpr);
  const at=([x,y])=>[(x-view.x)*view.k,(y-view.y)*view.k],trace=flat=>unpack(flat,tile.ox,tile.oy).forEach((p,i)=>{const[x,y]=at(p);i?c.lineTo(x,y):c.moveTo(x,y)});
  c.fillStyle='#d3e1f2';c.fillRect(0,0,width,height);c.lineJoin='round';
  for(const [list,fill] of [[tile.land,'#f5f7fa'],[tile.water,'#d3e1f2']]){c.beginPath();for(const f of list){trace(f);c.closePath()}c.fillStyle=fill;c.fill();c.strokeStyle='#9fb0c8';c.lineWidth=1;c.stroke()}
  c.beginPath();tile.borders.forEach(trace);c.strokeStyle='#7d8ca6';c.setLineDash([4,4]);c.stroke();
  return canvas;
}
function drawLabels(c,places,pin) {
  c.font='600 13px "Schibsted Grotesk",system-ui,sans-serif';c.textBaseline='middle';c.lineJoin='round';
  for(const p of places){c.beginPath();c.arc(p.x,p.y,2.5,0,7);c.fillStyle='#14213d';c.fill();c.strokeStyle='rgba(255,255,255,.9)';c.lineWidth=3;c.strokeText(p.name,p.x+7,p.y);c.fillText(p.name,p.x+7,p.y)}
  c.beginPath();c.arc(pin.x,pin.y,7,0,7);c.fillStyle='#14213d';c.fill();c.lineWidth=3;c.strokeStyle='#fff';c.stroke();
}

function paint() {
  if(!show)return;const f=show.steps[index],canvas=$('radar-map'),c=canvas.getContext('2d'),{width,height,dpr}=show;
  c.setTransform(dpr,0,0,dpr,0,0);c.drawImage(show.map,0,0,width,height);c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';c.drawImage(f.picture,0,0,width,height);drawLabels(c,show.places,show.pin);
  const label=`${show.formatTime(f.time)} ${f.forecast?'forecast':'radar'}`;$('radar-time').textContent=label;$('radar-time').classList.toggle('forecast',f.forecast);
  $('radar-step').value=index;$('radar-step').setAttribute('aria-valuetext',label);
}
function run() {
  clearTimeout(timer);$('radar-play').textContent=playing?'Pause':'Play';if(!playing||!show||!seen||document.hidden)return;
  const wait=index===show.steps.length-1?1600:index===PAST-1?1000:450;
  timer=setTimeout(()=>{index=(index+1)%show.steps.length;paint();run()},wait);
}
function wire() {
  if(wired)return;wired=true;
  $('radar-play').onclick=()=>{playing=!playing;run()};
  $('radar-step').oninput=e=>{playing=false;index=Number(e.target.value);paint();run()};
  new IntersectionObserver(([e])=>{seen=e.isIntersecting;run()}).observe($('radar'));document.addEventListener('visibilitychange',run);
}

const tiles=new Map();
async function loadTile(lat,lon) {
  const t=tileFor(lat,lon);if(!tiles.has(t.path)){const r=await fetch(t.path);if(!r.ok)throw new Error(`HTTP ${r.status}`);tiles.set(t.path,{...await r.json(),ox:t.ox,oy:t.oy})}
  return tiles.get(t.path);
}
export async function renderLoop(radar,formatTime) {
  const mine=++job,section=$('radar');
  if(radar?.status!=='ok'){show=null;clearTimeout(timer);section.hidden=true;return}
  let tile;try{tile=await loadTile(radar.lat,radar.lon)}catch{tile={land:[],water:[],borders:[],places:[],ox:0,oy:0}}
  if(mine!==job)return;
  section.hidden=false;wire();
  const box={x:Math.round(radar.px+.5-COLS/2),y:Math.round(radar.py+.5-ROWS/2),width:COLS,height:ROWS},canvas=$('radar-map'),width=canvas.clientWidth,height=canvas.clientHeight,dpr=Math.min(3,devicePixelRatio||1);if(!width)return;
  canvas.width=width*dpr;canvas.height=height*dpr;
  let steps=show?.radar===radar?show.steps:null;
  if(!steps){
    steps=radar.frames.slice(-PAST).map(f=>({time:f.time,forecast:false,picture:seenPicture(f.field,box)}));
    for(let time=radar.time+STEP;time<=Date.now()+60*6e4;time+=STEP)steps.push({time,forecast:true,picture:forecastPicture(nowcastMap(radar.frames,{box,time,cellKm:radar.cellKm,motion:radar.motion}))});
  }
  // The box's edge in world units, from the place itself.
  const p=project(radar.lat,radar.lon),k=width/(COLS*CELL),view={x:p.x-(radar.px+.5-box.x)*CELL,y:p.y-(radar.py+.5-box.y)*CELL,k},pin={x:(p.x-view.x)*k,y:(p.y-view.y)*k};
  const places=pickPlaces(tile.places.map(([name,x,y])=>({name,x:(x+tile.ox-view.x)*k,y:(y+tile.oy-view.y)*k})),{width,height,pin,max:width<500?6:11});
  if(!show||show.radar.lat!==radar.lat||show.radar.lon!==radar.lon)index=still.matches?PAST-1:0;index=Math.min(index,steps.length-1);
  show={radar,steps,map:drawMap(tile,view,width,height,dpr),places,pin,width,height,dpr,formatTime};
  $('radar-step').max=steps.length-1;const at=i=>`${100*i/(steps.length-1)}%`;
  $('radar-scale').innerHTML=`<span style="left:0">−30 min</span><span style="left:${at(PAST-1)}">Latest</span><span style="left:100%">In 1 hour</span>`;
  paint();run();if(jump)section.scrollIntoView();
}
