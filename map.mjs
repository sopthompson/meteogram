// The drawn map under the radar loop. Tiles come from tools/build-map.mjs (Natural Earth).
// Units: the Web Mercator world is 65536 wide, so 1 radar cell is 4 units.
export const WORLD=65536,TILE=2048,CELL=4;
export const project=(lat,lon)=>({x:(lon+180)/360*WORLD,y:(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*WORLD});
export const tileFor=(lat,lon)=>{const p=project(lat,lon),tx=Math.min(31,Math.floor(p.x/TILE)),ty=Math.min(28,Math.max(3,Math.floor(p.y/TILE)));return{path:`map/${tx}-${ty}.json`,ox:tx*TILE,oy:ty*TILE}};
// Offsets back to points: [dx,dy,dx,dy…] → [[x,y]…] in world units.
export function unpack(flat,ox,oy){const out=[];let x=ox,y=oy;for(let i=0;i<flat.length;i+=2){x+=flat[i];y+=flat[i+1];out.push([x,y])}return out}
// Places to name: the most important first, none too close to another, to the edge or to the pin.
export function pickPlaces(places,{width,height,pin,max=9,gapX=84,gapY=30}) {
  const out=[];
  for(const p of places){
    if(out.length>=max)break;if(p.x<8||p.x+p.name.length*7+14>width||p.y<14||p.y>height-12)continue;
    if([...out,{...pin,name:''}].some(q=>Math.abs(p.x-q.x)<gapX&&Math.abs(p.y-q.y)<gapY))continue;out.push(p);
  }
  return out;
}
