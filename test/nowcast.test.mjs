import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeField,pixelDbz,estimateMotion,nowcast,nowcastText,nearestRain,rainRate,level } from '../nowcast.mjs';

const N=128,T=Date.UTC(2026,0,1);
// Three uneven blobs moving at (vx,vy) cells per minute.
const field=(vx,vy,min,dbz=30)=>{const data=new Float32Array(N*N);for(const [bx,by,r] of [[30,64,7],[20,40,5],[44,92,6]])for(let y=0;y<N;y++)for(let x=0;x<N;x++){const d=Math.hypot(x-bx-vx*min,y-by-vy*min);if(d<r)data[y*N+x]=dbz-d}return{size:N,data}};
const frames=(vx,vy)=>Array.from({length:6},(_,i)=>({time:T+i*6e5,field:field(vx,vy,i*10)}));

test('rain rate follows Marshall-Palmer',()=>{assert.equal(rainRate(0),0);assert.ok(Math.abs(rainRate(23)-1)<.05);assert.equal(level(5),'moderate')});
test('blue tiles decode to dBZ',()=>{
  assert.equal(pixelDbz(0,0,0,0),0);assert.equal(pixelDbz(0xaa,0x9e,0x79,0x78),7);assert.equal(pixelDbz(0xce,0xc0,0x87,0x96),10);
  assert.equal(pixelDbz(0x88,0xdd,0xee,255),15);assert.equal(pixelDbz(0,0x55,0x88,255),30);assert.equal(pixelDbz(255,0xaa,0,255),40);
  const f=decodeField(Uint8ClampedArray.from([0,0x55,0x88,255,0,0,0,0]).slice(0,4),1);assert.ok(Math.abs(f.data[0]-30)<.01);
});
test('motion is recovered',()=>{const m=estimateMotion(frames(.45,-.12));assert.ok(Math.abs(m.x-.45)<.04&&Math.abs(m.y+.12)<.04,JSON.stringify(m))});
test('no rain gives no motion and a dry hour',()=>{const dry=Array.from({length:4},(_,i)=>({time:T+i*6e5,field:{size:N,data:new Float32Array(N*N)}}));assert.equal(estimateMotion(dry),null);assert.equal(nowcastText(nowcast(dry,{px:64,py:64,now:T+18e5}).points).kind,'dry')});
test('approaching rain arrives on time',()=>{
  // The first blob's centre is at 30+.5*50=55 at the last frame, so its edge (7 cells) meets x=74 about 24 minutes later.
  const r=nowcast(frames(.5,0),{px:74,py:64,now:T+50*6e4,cellKm:1.5}),first=r.points.find(p=>p.chance>=50);
  assert.ok(first.minute>=18&&first.minute<=30,`minute ${first.minute}`);assert.equal(nowcastText(r.points).kind,'soon');assert.ok(r.points[0].chance<5);
});
test('beyond the picture is unknown, not dry',()=>assert.equal(nowcastText(nowcast(frames(.5,0),{px:2,py:64,now:T+50*6e4}).points),null));
test('nearest rain has distance and bearing and skips stray cells',()=>{const data=new Float32Array(N*N);data[64*N+66]=30;for(const [x,y] of [[84,64],[85,64],[84,65],[85,65],[84,63]])data[y*N+x]=30;const r=nearestRain({size:N,data},64,64,1.5);assert.equal(r.km,30);assert.equal(r.bearing,90)});
test('wording follows the chance',()=>{
  const say=f=>nowcastText(Array.from({length:31},(_,i)=>({minute:i*2,chance:f(i*2),ifWet:1}))).text;
  assert.equal(say(()=>90),'Light rain for the next hour');assert.equal(say(m=>m<20?90:0),'Light rain, stopping in about 20 minutes');
  assert.equal(say(m=>m<20?90:m>50?45:0),'Light rain, stopping in about 20 minutes but may return');
  assert.equal(say(m=>m>=30?65:0),'Light rain likely in about 30 minutes');assert.equal(say(m=>m>=30&&m<44?90:0),'Light rain expected in about 30 minutes, for about 15 minutes');
  assert.equal(say(m=>m>=34?40:3),'Light rain might reach you in 30 to 60 minutes');assert.equal(say(()=>10),'No rain expected in the next hour');
});
test('a short spike does not name the hour',()=>assert.match(nowcastText(Array.from({length:31},(_,i)=>({minute:i*2,chance:90,ifWet:i===20?9:1}))).text,/^Light/));
