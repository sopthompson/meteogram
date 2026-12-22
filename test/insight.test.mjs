import test from 'node:test';
import assert from 'node:assert/strict';
import { windowSummary,temperatureShift,shiftTiming,rainDoubts,dayNote,summarise } from '../insight.mjs';

const H=36e5,T0=Date.UTC(2026,0,1);
const model=(id,count,hours,fns)=>({id,short:id,color:'#000',times:Array.from({length:hours},(_,i)=>new Date(T0+i*H)),vars:Object.fromEntries(Object.entries(fns).map(([key,fn])=>[key,{members:Array.from({length:count},(_,m)=>Array.from({length:hours},(_,i)=>fn(i,m)))}]))});
const cycle=i=>2*Math.sin(i/24*2*Math.PI);
const fmt={part:t=>`h${(t-T0)/H}`,partOf:t=>`h${(t-T0)/H}`,on:()=>'on X',name:()=>'X',until:()=>'until X',temp:v=>`${Math.round(v)}°`,degrees:v=>`${Math.round(v)}°`,wind:v=>`${v}`,rainRange:(a,b)=>`${a}-${b}`};

test('light rain spread over a window counts towards the threshold',()=>assert.equal(windowSummary([model('A',5,24,{precip:()=>.05,t2m:()=>5})],T0,T0+24*H,.2).chance,100));
test('a front is found when the start is not on the hour',()=>assert.ok(temperatureShift([model('A',5,144,{t2m:i=>i<72?12:5})],T0+24.6*H,T0+142.3*H)));
test('window chance weights models equally',()=>{
  const a=model('A',10,24,{precip:i=>i===5?1:0,t2m:()=>5}),b=model('B',40,24,{precip:()=>0,t2m:()=>9});
  const s=windowSummary([a,b],T0,T0+24*H,.2);
  assert.equal(s.chance,50);assert.equal(s.models.length,2);assert.equal(s.models[0].total.median,1);
  assert.equal(windowSummary([a],T0+6*H,T0+12*H,.2).chance,0);
});
test('a model that does not cover the window is left out',()=>{
  const s=windowSummary([model('A',5,48,{precip:()=>1,t2m:()=>5}),model('B',5,30,{precip:()=>0,t2m:()=>5})],T0+24*H,T0+48*H);
  assert.deepEqual(s.models.map(m=>m.id),['A']);
  assert.equal(windowSummary([model('B',5,30,{precip:()=>0})],T0+24*H,T0+48*H),null);
});
test('a front is timed per model, ignoring the daily cycle',()=>{
  const front=at=>i=>(i<at?12:5)+cycle(i),s=temperatureShift([model('A',5,144,{t2m:front(72)}),model('B',5,144,{t2m:front(84)})],T0+24*H,T0+143*H);
  assert.deepEqual(s.models.map(m=>(m.time-T0)/H),[72,84]);
  assert.ok(s.change<-5&&s.change>-8);assert.equal(s.share,100);assert.equal(shiftTiming(s),'models');
});
test('a daily cycle alone is not a change',()=>assert.equal(temperatureShift([model('A',5,144,{t2m:i=>10+3*cycle(i)})],T0+24*H,T0+143*H),null));
test('a shift with missing or short data returns null',()=>{
  assert.equal(temperatureShift([model('A',5,30,{t2m:()=>5})],T0,T0+29*H),null);
  assert.equal(temperatureShift([model('A',5,144,{t2m:()=>null})],T0+24*H,T0+143*H),null);
});
test('rain doubts separate whether, when and how much',()=>{
  assert.deepEqual(rainDoubts({chance:5}),[]);assert.deepEqual(rainDoubts({chance:50}),['whether']);
  assert.deepEqual(rainDoubts({chance:90,parts:[{chance:40},{chance:50}],total:{p10:1,p90:20}}),['when','amount']);
  assert.deepEqual(rainDoubts({chance:95,parts:[{chance:95},{chance:5}],total:{p10:4,p90:8}}),[]);
});
test('summary names the disagreement between models',()=>{
  const day={start:T0,end:T0+24*H,chance:90,total:{p10:2,median:5,p90:9},models:[],gust:{median:5}},shift={change:-6,before:12,after:6,share:100,time:T0+6*H,early:T0,late:T0+12*H,models:[{short:'A',time:T0},{short:'B',time:T0+12*H}]};
  const s=summarise([day],shift,fmt);
  assert.equal(s.headline,'Turning colder on X');assert.match(s.text.join(' '),/A says h0; B says h12/);
  assert.match(dayNote(day,shift,fmt),/h0 in A; h12 in B/);
  const three={...shift,models:[{short:'B',time:T0+12*H},{short:'A',time:T0},{short:'C',time:T0}]};
  assert.match(summarise([day],three,fmt).text.join(' '),/A and C say h0; B says h12/);
  assert.equal(summarise([{...day,chance:5}],null,fmt).headline,'Mostly dry until X');
});
