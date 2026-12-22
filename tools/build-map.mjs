// Cuts Natural Earth (public domain) into the small map tiles in map/, for the radar map.
// Run: node tools/build-map.mjs <folder with the Natural Earth 1:10m geojson files>
// Units: the Web Mercator world is 65536 wide. A tile is 2048 wide, plus a margin of 640 on
// each side, so that one tile always covers the whole radar picture around any place in it.
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
const WORLD=65536,TILE=2048,MARGIN=640,TOLERANCE=1.1,from=process.argv[2],read=name=>JSON.parse(readFileSync(`${from}/${name}.json`)).features;
const project=([lon,lat])=>{const p=Math.max(-84,Math.min(84,lat))*Math.PI/180;return[(lon+180)/360*WORLD,(1-Math.asinh(Math.tan(p))/Math.PI)/2*WORLD]};
const polygons=g=>!g?[]:g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[],lines=g=>!g?[]:g.type==='LineString'?[g.coordinates]:g.type==='MultiLineString'?g.coordinates:[];
const shape=points=>{let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const[x,y]of points){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}return{points,x0,y0,x1,y1}};

const land=[],water=[],borders=[];
for(const name of ['ne_10m_land','ne_10m_minor_islands'])for(const f of read(name))for(const [outer,...holes] of polygons(f.geometry)){land.push(shape(outer.map(project)));for(const h of holes)water.push(shape(h.map(project)))}
for(const f of read('ne_10m_lakes'))for(const [outer] of polygons(f.geometry))water.push(shape(outer.map(project)));
for(const f of read('ne_10m_admin_0_boundary_lines_land'))for(const l of lines(f.geometry))borders.push(shape(l.map(project)));
const places=read('ne_10m_populated_places_simple').map(f=>{const[x,y]=project(f.geometry.coordinates);return{name:f.properties.name,x,y,pop:f.properties.pop_max||0,rank:f.properties.scalerank}});

function clipRing(points,box) { // Sutherland–Hodgman
  for(const [axis,limit,sign] of [[0,box.x0,1],[0,box.x1,-1],[1,box.y0,1],[1,box.y1,-1]]){
    const inside=p=>sign*(p[axis]-limit)>=0,out=[];
    points.forEach((p,i)=>{const q=points[(i+points.length-1)%points.length];if(inside(p)!==inside(q)){const t=(limit-q[axis])/(p[axis]-q[axis]);out.push([q[0]+t*(p[0]-q[0]),q[1]+t*(p[1]-q[1])])}if(inside(p))out.push(p)});
    points=out;if(!points.length)break;
  }
  return points;
}
function clipLine(points,box) {
  const near=p=>p[0]>=box.x0&&p[0]<=box.x1&&p[1]>=box.y0&&p[1]<=box.y1,out=[];let run=null;
  points.forEach((p,i)=>{if(near(p)||i&&near(points[i-1])||points[i+1]&&near(points[i+1])){if(!run)out.push(run=[]);run.push(p)}else run=null});
  return out.filter(l=>l.length>1);
}
function simplify(points) { // Douglas–Peucker
  const keep=new Uint8Array(points.length),stack=[[0,points.length-1]];keep[0]=keep[points.length-1]=1;
  while(stack.length){const[a,b]=stack.pop();let best=0,at=0;const[ax,ay]=points[a],dx=points[b][0]-ax,dy=points[b][1]-ay,len=Math.hypot(dx,dy);
    for(let i=a+1;i<b;i++){const px=points[i][0]-ax,py=points[i][1]-ay,d=len>1e-6?Math.abs(px*dy-py*dx)/len:Math.hypot(px,py);if(d>best){best=d;at=i}}
    if(best>TOLERANCE){keep[at]=1;stack.push([a,at],[at,b])}}
  return points.filter((_,i)=>keep[i]);
}
const pack=(points,ox,oy)=>{let px=0,py=0;const out=[];for(const p of points){const x=Math.round(p[0]-ox),y=Math.round(p[1]-oy);if(out.length&&x===px&&y===py)continue;out.push(x-px,y-py);px=x;py=y}return out};
const area=p=>Math.abs(p.reduce((n,a,i)=>{const b=p[(i+1)%p.length];return n+a[0]*b[1]-b[0]*a[1]},0)/2);

mkdirSync('map',{recursive:true});let bytes=0,files=0,largest=0;
for(let ty=3;ty<29;ty++)for(let tx=0;tx<WORLD/TILE;tx++){
  const ox=tx*TILE,oy=ty*TILE,box={x0:ox-MARGIN,y0:oy-MARGIN,x1:ox+TILE+MARGIN,y1:oy+TILE+MARGIN},hit=s=>s.x1>=box.x0&&s.x0<=box.x1&&s.y1>=box.y0&&s.y0<=box.y1;
  const rings=list=>list.filter(hit).map(s=>clipRing(s.points,box)).filter(p=>p.length>2&&area(p)>6).map(p=>pack(simplify(p),ox,oy)).filter(p=>p.length>=6);
  const tile={land:rings(land),water:rings(water),borders:borders.filter(hit).flatMap(s=>clipLine(s.points,box)).map(l=>pack(simplify(l),ox,oy)).filter(l=>l.length>=4),
    places:places.filter(p=>p.x>=box.x0&&p.x<=box.x1&&p.y>=box.y0&&p.y<=box.y1).sort((a,b)=>a.rank-b.rank||b.pop-a.pop).slice(0,120).map(p=>[p.name,Math.round(p.x-ox),Math.round(p.y-oy)])};
  const text=JSON.stringify(tile);writeFileSync(`map/${tx}-${ty}.json`,text);bytes+=text.length;files++;largest=Math.max(largest,text.length);
}
console.log(`${files} tiles, ${(bytes/1e6).toFixed(1)} MB, largest ${(largest/1e3).toFixed(0)} KB`);
