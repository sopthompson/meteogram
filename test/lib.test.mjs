import test from 'node:test';
import assert from 'node:assert/strict';
import { lambGrid,lambType,pressurePatternChances,niceScale,tickLabel,accumulateFrom,dayStarts,classifyDay,weatherTypeChances,scenarioClusters,scenarioLabel,quantile,statsAt,circularMeanAt,equalWeightedStats,parsePlaceQuery,parseUtc,normalizeModel,niceBounds,convert,unitFor,nearestIndex,dailySummary,formatValue } from '../lib.mjs';

test('quantiles interpolate and stats ignore missing values',()=>{
  assert.equal(quantile([0,10],.25),2.5);
  const stats=statsAt([[0],[1],[null],[3],[Number.NaN]],0,1);
  assert.deepEqual({min:stats.min,median:stats.median,max:stats.max,count:stats.count,probability:stats.probability},{min:0,median:1,max:3,count:3,probability:200/3});
});

test('normalizes dynamic member counts and control separately',()=>{
  const json={latitude:1,longitude:2,elevation:3,timezone:'GMT',hourly:{time:['2026-07-13T00:00'],temperature_2m:[10],temperature_2m_member01:[9],temperature_2m_member02:[11]}};
  const model=normalizeModel(json,{id:'test',name:'Test',short:'T',color:'#fff'});
  assert.equal(model.times[0].toISOString(),'2026-07-13T00:00:00.000Z');
  assert.deepEqual(model.vars.t2m.members,[[9],[11]]);
  assert.deepEqual(model.vars.t2m.control,[10]);
});

test('derives cumulative precipitation independently for every member',()=>{
  const json={hourly:{time:['2026-07-13T00:00','2026-07-13T01:00','2026-07-13T02:00'],precipitation:[1,2,3],precipitation_member01:[0,1,4],precipitation_member02:[2,0,1]}};
  const model=normalizeModel(json,{id:'test',name:'Test'});
  assert.deepEqual(model.vars.precipAccum.control,[1,3,6]);
  assert.deepEqual(model.vars.precipAccum.members,[[0,1,5],[2,2,3]]);
});

test('parses GMT API timestamps and finds nearest time',()=>{
  const times=['2026-01-01T00:00','2026-01-01T01:00','2026-01-01T02:00'].map(parseUtc);
  assert.equal(nearestIndex(times,Date.parse('2026-01-01T01:20Z')),1);
  assert.equal(nearestIndex(times,Date.parse('2026-01-01T01:40Z')),2);
});

test('wind direction uses circular rather than linear averaging',()=>{
  const mean=circularMeanAt([[350],[10]],0);
  assert.ok(mean<.001||mean>359.999);
  assert.equal(formatValue(225,'direction','metric'),'225° SW');
});

test('combined ensemble statistics weight models equally',()=>{
  const large=Array.from({length:50},()=>[0]),small=[[10],[10]];
  const stats=equalWeightedStats([large,small],0,.2,41);
  assert.equal(stats.median,5);
  assert.equal(stats.probability,50);
});

test('place searches recognise country qualifiers',()=>{
  assert.deepEqual(parsePlaceQuery('Southport UK'),{name:'Southport',countryCode:'GB'});
  assert.deepEqual(parsePlaceQuery('Paris, US'),{name:'Paris',countryCode:'US'});
  assert.deepEqual(parsePlaceQuery('Southport'),{name:'Southport',countryCode:null});
});

test('produces stable nice bounds',()=>{
  assert.deepEqual(niceBounds(3,17),{lo:2.5,hi:17.5,step:2.5});
  assert.deepEqual(niceBounds(0,100,[0,100]),{lo:0,hi:100,step:25});
});

test('converts unit families correctly',()=>{
  assert.equal(convert(0,'temperature','us'),32);
  assert.ok(Math.abs(convert(1,'wind','uk')-2.236936)<1e-8);
  assert.ok(Math.abs(convert(25.4,'precipitation','us')-1)<1e-8);
  assert.ok(Math.abs(convert(2.54,'snowfall','us')-1)<1e-8);
  assert.equal(unitFor('wind','metric'),'m/s');
  assert.equal(unitFor('wind','uk'),'mph');
});

test('daily summaries respect the selected slice',()=>{
  const times=['2026-07-13T00:00','2026-07-13T01:00','2026-07-14T00:00'].map(parseUtc);
  const model={times,vars:{t2m:{members:[[1,2,9]]},precip:{members:[[0,1,2]]},wind:{members:[[2,3,4]]},direction:{members:[[180,225,270]]},gust:{members:[[4,5,6]]}}};
  const result=dailySummary(model,1,3,.2,'UTC');
  assert.equal(result.length,2);
  assert.equal(result[0].min,2);
  assert.equal(result[0].direction,225);
  assert.equal(result[1].max,9);
});

test('daily summaries classify weather-clock hours with probability levels',()=>{
  const times=['2026-07-13T00:00','2026-07-13T01:00','2026-07-13T12:00','2026-07-13T13:00','2026-07-13T14:00'].map(parseUtc);
  const model={times,latitude:53,longitude:-1,vars:{t2m:{members:[[1,1,2,3,4]]},precip:{members:[[5,0,0,0,0],[5,0,0,0,0],[0,0,0,0,0],[0,0,0,0,0],[0,0,0,0,0]]},cloud:{members:[[100,10,10,45,95]]}}};
  const days=dailySummary(model,0,5,.2,'UTC');
  assert.deepEqual(days[0].hours,[
    {hour:0,kind:'rain',level:1,prob:40,cloud:100},
    {hour:1,kind:'night',level:2,prob:0,cloud:10},
    {hour:12,kind:'sun',level:2,prob:0,cloud:10},
    {hour:13,kind:'sun',level:1,prob:0,cloud:45},
    {hour:14,kind:'cloud',level:null,prob:0,cloud:95},
  ]);
});

test('daily precipitation is the median of member totals',()=>{
  const times=['2026-07-13T00:00','2026-07-13T01:00'].map(parseUtc);
  const model={times,vars:{t2m:{members:[[1,1]]},precip:{members:[[0,10],[10,0],[0,0]]}}};
  assert.equal(dailySummary(model,0,2,.2,'UTC')[0].rain,10);
});

test('axis scales use round steps, pin zero and respect a minimum span',()=>{
  assert.deepEqual(niceScale(3,17,{maxTicks:8}).ticks,[2,4,6,8,10,12,14,16,18]);
  assert.deepEqual(niceScale(-.01,.3,{zero:true,minSpan:1,maxTicks:4}),{lo:0,hi:1,step:.5,ticks:[0,.5,1]});
  const pressure=niceScale(1018,1019,{minSpan:10,maxTicks:5});
  assert.ok(pressure.hi-pressure.lo>=10&&pressure.lo<=1018&&pressure.hi>=1019);
  assert.deepEqual(niceScale(5,80,{fixed:[0,100]}).ticks,[0,25,50,75,100]);
  assert.equal(tickLabel(12.5,2.5),'12.5');
  assert.equal(tickLabel(0,.5),'0');
  assert.equal(tickLabel(1,.5),'1.0');
});

test('cumulative totals can restart at the first visible hour',()=>{
  assert.deepEqual(accumulateFrom([1,2,3,4],1),[null,0,3,7]);
  assert.deepEqual(accumulateFrom([1,2,3]),[1,3,6]);
});

test('local day boundaries follow daylight-saving changes',()=>{
  const days=dayStarts(Date.parse('2026-10-24T10:00Z'),Date.parse('2026-10-26T12:00Z'),'Europe/London');
  assert.deepEqual(days.map(d=>new Date(d.time).toISOString()),['2026-10-23T23:00:00.000Z','2026-10-24T23:00:00.000Z','2026-10-26T00:00:00.000Z']);
  assert.deepEqual(days.map(d=>d.key),['2026-10-24','2026-10-25','2026-10-26']);
  assert.equal(days[2].weekday,1);
});

test('member days are sorted into weather types',()=>{
  assert.equal(classifyDay({precip:0,snow:0,cloud:10}),'sunny');
  assert.equal(classifyDay({precip:.2,snow:0,cloud:50}),'bright');
  assert.equal(classifyDay({precip:0,snow:0,cloud:90}),'cloudy');
  assert.equal(classifyDay({precip:1,snow:0,cloud:90}),'showers');
  assert.equal(classifyDay({precip:5,snow:0,cloud:90}),'rain');
  assert.equal(classifyDay({precip:12,snow:0,cloud:90}),'heavy');
  assert.equal(classifyDay({precip:12,snow:3,cloud:90}),'snow');
});

const hours=n=>Array.from({length:n},(_,i)=>new Date(Date.parse('2026-07-13T00:00Z')+i*36e5));
const flat=(n,value)=>new Array(n).fill(value);
const DAY={start:Date.parse('2026-07-13T00:00Z'),end:Date.parse('2026-07-14T00:00Z')};

test('weather-type chances weight every model equally',()=>{
  const big={id:'big',times:hours(24),vars:{t2m:{members:Array.from({length:8},()=>flat(24,10))},precip:{members:Array.from({length:8},()=>flat(24,0))},cloud:{members:Array.from({length:8},()=>flat(24,10))}}};
  const small={id:'small',times:hours(24),vars:{t2m:{members:[flat(24,-1),flat(24,10)]},precip:{members:[flat(24,1),flat(24,1)]},cloud:{members:[flat(24,90),flat(24,90)]}}};
  const [day]=weatherTypeChances([big,small],[DAY]);
  assert.equal(day.types.sunny,50);
  assert.equal(day.types.heavy,50);
  assert.equal(day.frost,25);
  assert.equal(day.models,2);
  assert.equal(weatherTypeChances([big],[{start:DAY.end,end:DAY.end+864e5}])[0],null);
});

test('scenario clustering separates distinct member groups and repeats exactly',()=>{
  const n=72,times=hours(n),days=[0,1,2].map(d=>({start:DAY.start+d*864e5,end:DAY.start+(d+1)*864e5}));
  const temps=[],rains=[];
  for(let j=0;j<12;j++){const cold=j<4;temps.push(flat(n,(cold?2:9)+j*.05));rains.push(flat(n,cold?0:.4))}
  const model={id:'m',times,vars:{t2m:{members:temps},precip:{members:rains}}};
  const result=scenarioClusters([model],days),again=scenarioClusters([model],days);
  assert.deepEqual(result,again);
  assert.equal(result.clusters.length,2);
  assert.ok(Math.abs(result.clusters[0].share-8/12)<1e-9);
  assert.deepEqual(result.clusters[1].members.map(m=>m.member),[0,1,2,3]);
  assert.equal(result.clusters[1].label,'Colder and drier');
  assert.equal(result.clusters[0].label,'Milder and wetter');
  assert.equal(result.distinct,true);
  assert.equal(scenarioClusters([model],days.slice(0,1)),null);
  assert.equal(scenarioLabel({dTemp:.1,dRain:.2},{temp:8,rain:5}),'Close to the ensemble average');
});

// A pressure field p(lat,lon) sampled on the British Isles Lamb grid.
const lambField=fn=>lambGrid(53.4,-1.5).points.map(point=>fn(point.lat,point.lon));

test('Lamb grid uses the British Isles for UK places and follows other places',()=>{
  const uk=lambGrid(53.4,-1.5),berlin=lambGrid(52.52,13.4);
  assert.equal(uk.canonical,true);
  assert.deepEqual(uk.points[0],{lat:65,lon:-10});
  assert.deepEqual(uk.points[15],{lat:45,lon:0});
  assert.deepEqual(berlin.centre,{lat:52.5,lon:13.5});
  assert.equal(lambGrid(10,0),null);
  assert.equal(lambGrid(40,175).points[5].lon,-170);
});

test('Lamb types follow flow direction and vorticity',()=>{
  const type=fn=>lambType(lambField(fn)).type;
  assert.equal(type((lat)=>1010-1.5*(lat-55)),'W');
  assert.equal(type((lat)=>1010+1.5*(lat-55)),'E');
  assert.equal(type((lat,lon)=>1010+1.2*(lon+5)),'S');
  assert.equal(type((lat,lon)=>1010-1.2*(lon+5)),'N');
  assert.equal(type((lat,lon)=>1030-.08*((lat-55)**2+((lon+5)*.57)**2)),'A');
  assert.equal(type((lat,lon)=>990+.08*((lat-55)**2+((lon+5)*.57)**2)),'C');
  assert.equal(type(()=>1015),'U');
  const hybrid=lambType(lambField((lat,lon)=>1010-1.5*(lat-55)+.035*((lat-55)**2+((lon+5)*.57)**2)));
  assert.equal(hybrid.type,'CW');
  assert.deepEqual(hybrid.parts,{C:.5,W:.5});
  assert.equal(lambType([1,2,3]),null);
});

test('pressure-pattern chances weight every model equally',()=>{
  const day={start:Date.parse('2026-07-13T00:00Z'),end:Date.parse('2026-07-14T00:00Z')},times=[0,6,12,18].map(h=>day.start+h*36e5);
  const westerly=lambField(lat=>1010-1.5*(lat-55)),high=lambField((lat,lon)=>1030-.08*((lat-55)**2+((lon+5)*.57)**2));
  const build=(id,fields)=>({id,times,points:Array.from({length:16},(_,k)=>fields.map(field=>new Array(4).fill(field[k])))});
  const [result,missing]=pressurePatternChances([build('big',[westerly,westerly,westerly,westerly]),build('small',[high,westerly])],[day,{start:day.end,end:day.end+864e5}]);
  assert.equal(result.regimes.W,75);
  assert.equal(result.regimes.A,25);
  assert.equal(result.models,2);
  assert.equal(result.members,6);
  assert.equal(missing,null);
});
