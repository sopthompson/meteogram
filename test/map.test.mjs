import test from 'node:test';import assert from 'node:assert/strict';import { readFileSync,existsSync } from 'node:fs';
import { project,tileFor,unpack,pickPlaces,TILE,CELL } from '../map.mjs';
import { nowcast,nowcastMap } from '../nowcast.mjs';
test('every place within the radar limits has a map tile, with room for the picture',()=>{for(let lat=-75;lat<=75;lat+=7.5)for(let lon=-180;lon<=180;lon+=15){const t=tileFor(lat,lon),p=project(lat,lon);assert.ok(existsSync(new URL(`../${t.path}`,import.meta.url)),t.path);assert.ok(p.x>=t.ox&&p.x<=t.ox+TILE,`${lat},${lon}`);assert.ok(p.y>=t.oy-640+72*CELL&&p.y<=t.oy+TILE+640-72*CELL,`${lat},${lon}`)}});
test('London is where the map says it is',()=>{const t=tileFor(51.5,-.12),tile=JSON.parse(readFileSync(new URL(`../${t.path}`,import.meta.url))),[,x,y]=tile.places.find(p=>p[0]==='London'),p=project(51.5,-.12);assert.ok(Math.hypot(x+t.ox-p.x,y+t.oy-p.y)<8)});
test('unpack adds up the offsets',()=>assert.deepEqual(unpack([1,2,3,-1],10,20),[[11,22],[14,21]]));
test('place names keep clear of each other and of the pin',()=>{const out=pickPlaces([{name:'A',x:100,y:100},{name:'B',x:110,y:105},{name:'C',x:300,y:100},{name:'D',x:205,y:202}],{width:400,height:300,pin:{x:200,y:200}});assert.deepEqual(out.map(p=>p.name),['A','C'])});
test('the map forecast agrees with the next-hour chart at the same place',()=>{
  const size=128,now=36e5,field=shift=>{const data=new Float32Array(size*size);for(let y=30;y<100;y++)for(let x=20;x<45;x++)data[y*size+x+shift]=32;return{size,data}},frames=[0,8,16].map((s,i)=>({time:now-(2-i)*6e5,field:field(s)}));
  const at=nowcast(frames,{px:70,py:64,now,cellKm:1.5}).points.find(p=>p.minute===20),map=nowcastMap(frames,{box:{x:70,y:64,width:1,height:1},time:now+20*6e4,step:1,cellKm:1.5});
  assert.ok(at.chance>5);assert.ok(Math.abs(map.chance[0]*100-at.chance)<1e-3);
});
test('rain from outside the picture is unknown, not dry',()=>{const size=64,data=new Float32Array(size*size),frames=[0,1,2].map(i=>({time:i*6e5,field:{size,data}}));const m=nowcastMap(frames,{box:{x:0,y:0,width:64,height:64},time:80*6e4,step:2,motion:{x:.3,y:0,spread:.1}});assert.equal(m.chance[16*32+2],-1);assert.equal(m.chance[16*32+30],0)});
