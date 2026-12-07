window.addEventListener('resize',mountLanMap);

const lanMapReducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
lanMapReducedMotion.addEventListener('change',mountLanMap);
const lanVisualDuration=900;
let lanVisualFrame,lanVisualClear;
const lanVisualPlayback={sessionId:null,encounterId:null,seen:new Set(),active:null};

function projectedLanVisualPoint(origin,unitId,visibleIds,cells){
  if(typeof unitId!=='string' || origin?.unitId!==unitId || !visibleIds.has(unitId) ||
    !Number.isSafeInteger(origin.q) || !Number.isSafeInteger(origin.r)) return null;
  const cell=cells.get(origin.q+','+origin.r);
  return cell?{x:cell.x,y:cell.y}:null;
}

function projectedLanSolarCharges(charges,visibleIds,cells){
  if(!Array.isArray(charges)) return [];
  const marks=new Map();
  for(const charge of charges){
    if(charge?.v!==1 || charge.recipe!=='solar-beam' || charge.phase!=='charge') continue;
    const unitId=charge.origin?.unitId;
    const origin=projectedLanVisualPoint(charge.origin,unitId,visibleIds,cells);
    if(origin) marks.set(unitId,{unitId,...origin});
  }
  return [...marks.values()];
}

function projectedLanVisual(result,visibleIds,cells){
  const cue=result?.visualEffect;
  if(cue?.v!==1 || typeof cue.id!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(cue.id)) return null;
  const solar=cue.recipe==='solar-beam' && result.moveId==='solar-beam' &&
    ['release','sunny'].includes(cue.phase) && !Object.hasOwn(cue,'hands');
  const weapon=cue.recipe==='shadow-arms' && ['shadow-punch','shadow-sneak'].includes(result.moveId) &&
    cue.phase==='strike' && [1,2].includes(cue.hands);
  if(!solar && !weapon) return null;
  const origin=projectedLanVisualPoint(cue.origin,result.actorId,visibleIds,cells);
  const target=projectedLanVisualPoint(cue.target,result.targetId,visibleIds,cells);
  return origin && target?{id:cue.id,recipe:cue.recipe,phase:cue.phase,origin,target,...(weapon?{hands:cue.hands}:{})}:null;
}

function currentLanVisual(snapshot,cue){
  const playback=lanVisualPlayback;
  if(snapshot.sessionId!==playback.sessionId || snapshot.encounter.id!==playback.encounterId){
    playback.sessionId=snapshot.sessionId;
    playback.encounterId=snapshot.encounter.id;
    playback.seen.clear();
    playback.active=null;
  }
  if(!cue || playback.active?.cue.id!==cue.id){
    playback.active=null;
    if(cue && !playback.seen.has(cue.id)){
      playback.seen.add(cue.id);
      playback.active={cue,started:performance.now()};
    }
  }
  return playback.active;
}

function drawLanVisual(ctx,cue,project,progress,reducedMotion){
  const origin=project(cue.origin),target=project(cue.target);
  const dx=target.x-origin.x,dy=target.y-origin.y;
  const distance=Math.hypot(dx,dy)||1;
  const travel=reducedMotion?1:Math.min(progress*2.5,1);
  const tip={x:origin.x+dx*travel,y:origin.y+dy*travel};
  const shadow=cue.recipe==='shadow-arms';
  const color=shadow?'#c99cff':cue.phase==='sunny'?'#ffdc72':'#d7fa78';
  ctx.save();
  ctx.globalAlpha=reducedMotion ? .9 : 1-progress*.75;
  ctx.lineCap='round';
  ctx.strokeStyle=color;
  const trace=(offset,width)=>{
    const x=-dy/distance*offset,y=dx/distance*offset;
    ctx.lineWidth=width;
    ctx.beginPath();
    ctx.moveTo(origin.x+x,origin.y+y);
    ctx.lineTo(tip.x+x,tip.y+y);
    ctx.stroke();
  };
  if(shadow){
    for(const offset of cue.hands===2?[-5,5]:[0]) trace(offset,4);
  }else{
    trace(0,8);
    ctx.strokeStyle='#fffdec';
    trace(0,2);
  }
  ctx.strokeStyle=color;
  ctx.lineWidth=2;
  ctx.beginPath();
  ctx.arc(tip.x,tip.y,reducedMotion?9:5+7*progress,0,2*Math.PI);
  ctx.stroke();
  ctx.restore();
}

function lanMapScene(encounter){
  const map=encounter.map;
  if(!Array.isArray(map?.layers) || !['x','y'].includes(map.staggerAxis)) return null;
  const flat=map.staggerAxis==='x';
  // The LAN projection carries axial cells, not Tiled offsets or private layers.
  const width=Number.isFinite(map.tileWidth) && map.tileWidth>0?map.tileWidth:64;
  const height=Number.isFinite(map.tileHeight) && map.tileHeight>0?map.tileHeight:64;
  const halfSide=Math.max(0,Math.min((flat?width:height)/2,(map.hexSideLength||0)/2));
  const halfW=width/2,halfH=height/2;
  const corners=flat
    ? [[halfW,0],[halfSide,halfH],[-halfSide,halfH],[-halfW,0],[-halfSide,-halfH],[halfSide,-halfH]]
    : [[0,halfH],[-halfW,halfSide],[-halfW,-halfSide],[0,-halfH],[halfW,-halfSide],[halfW,halfSide]];
  const step=flat?halfW+halfSide:halfH+halfSide;
  const center=({q,r})=>flat
    ? {x:q*step,y:(r+q/2)*height}
    : {x:(q+r/2)*width,y:r*step};
  const key=({q,r})=>q+','+r;
  const coordinates=cell=>Number.isInteger(cell?.q) && Number.isInteger(cell?.r);
  const cells=new Map();
  for(const layer of map.layers){
    if(layer.visible!==true || !Array.isArray(layer.tiles)) continue;
    for(const tile of layer.tiles){
      if(!coordinates(tile) || !Number.isInteger(tile.gid) || tile.gid<=0) continue;
      const elevation=Math.max(0,Math.min(16,tile.elevation??layer.visualElevation??0));
      const id=key(tile);
      const previous=cells.get(id);
      const slowTerrain=previous?.slowTerrain===true || tile.slowTerrain===true;
      const explicitType=tile.terrainType==='underwater' || tile.terrainType==='regular';
      const terrainType=explicitType?tile.terrainType:previous?.terrainType;
      if(elevation>=(previous?.elevation??0)){
        cells.set(id,{q:tile.q,r:tile.r,...center(tile),elevation,slowTerrain,terrainType});
      }else{
        previous.slowTerrain=slowTerrain;
        previous.terrainType=terrainType;
      }
    }
  }
  const combat=encounter.combat;
  const units=encounter.units.flatMap(unit=>{
    const live=combat?.positions;
    const position=live && Object.hasOwn(live,unit.id)?live[unit.id]:unit.anchor;
    return coordinates(position)?[{...unit,...center(position)}]:[];
  });
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity,hasDeepWater=false;
  for(const points of [cells.values(),units]){
    for(const point of points){
      left=Math.min(left,point.x-halfW);
      top=Math.min(top,point.y-halfH);
      right=Math.max(right,point.x+halfW);
      bottom=Math.max(bottom,point.y+halfH);
      hasDeepWater ||= point.terrainType==='underwater';
    }
  }
  if(!Number.isFinite(left)) return null;
  const visibleIds=new Set(units.map(unit=>unit.id));
  return {cells,units,corners,flat,step,halfW,halfH,left,right,top,bottom,hasDeepWater,
    visualEffect:projectedLanVisual(combat?.lastAttackResult,visibleIds,cells),
    solarBeamCharges:projectedLanSolarCharges(combat?.solarBeamCharges,visibleIds,cells),
    current:combat?.order?.[combat.turnIndex]?.unitId};
}

function mountLanMap(){
  cancelAnimationFrame(lanVisualFrame);
  clearTimeout(lanVisualClear);
  lanVisualFrame=undefined;
  lanVisualClear=undefined;
  const canvas=document.getElementById('lan-map');
  if(!canvas) return;
  const view=lanEncounter,snapshot=view.snapshot;
  const scene=view.mapScene;
  const ctx=canvas.getContext('2d');
  if(!scene || !ctx) return;
  const box=canvas.getBoundingClientRect();
  if(!box.width || !box.height) return;
  const ratio=Math.min(window.devicePixelRatio||1,2);
  const width=box.width,height=box.height;
  canvas.width=Math.round(width*ratio);
  canvas.height=Math.round(height*ratio);
  ctx.scale(ratio,ratio);
  const middle={x:width/2,y:height/2};
  const home={
    x:(scene.left+scene.right)/2,y:(scene.top+scene.bottom)/2,
    scale:Math.min((width-20)/(scene.right-scene.left),(height-20)/(scene.bottom-scene.top),40/Math.max(scene.halfW,scene.halfH))
  };
  const camera=view.camera??={...home};
  const project=point=>({x:(point.x-camera.x)*camera.scale+middle.x,y:(point.y-camera.y)*camera.scale+middle.y});
  const unitRadius=()=>Math.max(5,Math.min(15,scene.halfW*camera.scale*.42,scene.halfH*camera.scale*.42));
  const effectCanvas=document.getElementById('lan-map-effect');
  const effectContext=effectCanvas?.getContext('2d');
  const visual=currentLanVisual(snapshot,scene.visualEffect);
  const reducedMotion=lanMapReducedMotion.matches || document.documentElement.classList.contains('mobile-reduce-motion');
  if(effectContext){
    effectCanvas.width=canvas.width;
    effectCanvas.height=canvas.height;
    effectContext.scale(ratio,ratio);
  }
  const drawEffect=(now=performance.now())=>{
    if(!effectContext) return false;
    effectContext.clearRect(0,0,width,height);
    if(scene.solarBeamCharges.length){
      const radius=unitRadius()+4;
      effectContext.strokeStyle='#d7fa78';
      effectContext.lineWidth=2;
      for(const charge of scene.solarBeamCharges){
        const {x,y}=project(charge);
        effectContext.beginPath();
        effectContext.arc(x,y,radius,0,2*Math.PI);
        effectContext.stroke();
      }
    }
    if(!visual) return false;
    const progress=Math.max(0,(now-visual.started)/lanVisualDuration);
    if(progress>=1) return false;
    drawLanVisual(effectContext,visual.cue,project,progress,reducedMotion);
    return true;
  };
  const colors=['#1e3549','#264454','#315462','#3b596d'];
  const path=(x,y)=>{
    ctx.beginPath();
    for(const [dx,dy] of scene.corners) ctx.lineTo(x+dx*camera.scale,y+dy*camera.scale);
    ctx.closePath();
  };
  const draw=()=>{
    ctx.clearRect(0,0,width,height);
    const hw=scene.halfW*camera.scale,hh=scene.halfH*camera.scale;
    const inView=(x,y)=>x>=-hw && x<=width+hw && y>=-hh && y<=height+hh;
    const selected=view.destination?.cell;
    for(const cell of scene.cells.values()){
      const {x,y}=project(cell);
      if(!inView(x,y)) continue;
      const active=selected?.q===cell.q && selected?.r===cell.r;
      path(x,y);
      ctx.fillStyle=active?'#286757':colors[cell.elevation]??`hsl(204 30% ${33+cell.elevation}%)`;
      ctx.fill();
      ctx.strokeStyle=active?'#70e4c0':'#53647a';
      ctx.lineWidth=active?2:.75;
      ctx.stroke();
      if(cell.slowTerrain){
        const radius=Math.min(4,hw*.16);
        ctx.fillStyle='#ffda89';
        ctx.strokeStyle='#101b2c';
        ctx.lineWidth=Math.min(1,radius/2);
        for(let i=0;i<scene.corners.length;i+=2){
          const [dx,dy]=scene.corners[i], px=x+dx*camera.scale*.6, py=y+dy*camera.scale*.6;
          ctx.beginPath();
          ctx.moveTo(px-radius,py);
          ctx.lineTo(px,py-radius);
          ctx.lineTo(px+radius,py);
          ctx.lineTo(px,py+radius);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
      if(cell.terrainType==='underwater'){
        const radius=Math.min(7,hw*.22);
        ctx.fillStyle='#7ce9ff';
        ctx.strokeStyle='#101b2c';
        ctx.lineWidth=Math.min(1,radius/3);
        for(const offset of [-.42,.42]){
          const high=y+(offset-.22)*radius,low=y+(offset+.22)*radius;
          ctx.beginPath();
          ctx.moveTo(x-radius,low);
          ctx.lineTo(x-.72*radius,high);
          ctx.lineTo(x+radius,high);
          ctx.lineTo(x+.72*radius,low);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    for(const unit of scene.units){
      const {x,y}=project(unit);
      if(!inView(x,y)) continue;
      const radius=unitRadius();
      const own=unit.id===snapshot.player.unitId;
      ctx.beginPath();
      ctx.arc(x,y,radius,0,2*Math.PI);
      ctx.fillStyle=own?'#70e4c0':'#e2daf5';
      ctx.fill();
      ctx.strokeStyle=scene.current===unit.id?'#ffca75':'#172238';
      ctx.lineWidth=scene.current===unit.id?3:1;
      ctx.stroke();
      ctx.fillStyle='#0d1423';
      ctx.font='700 '+Math.max(7,radius)+'px system-ui';
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillText(Array.from(unit.name.trim())[0]?.toUpperCase()??'?',x,y+.5);
    }
    drawEffect();
  };
  const zoom=(factor,at=middle)=>{
    const before=camera.scale;
    const cap=Math.max(home.scale,110/Math.max(scene.halfW,scene.halfH));
    camera.scale=Math.max(home.scale/2,Math.min(cap,before*factor));
    camera.x+=(at.x-middle.x)*(1/before-1/camera.scale);
    camera.y+=(at.y-middle.y)*(1/before-1/camera.scale);
  };
  const point=event=>{
    const rect=canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left,y:event.clientY-rect.top};
  };
  function select(at){
    const form=document.getElementById('lan-move-form');
    if(!form) return;
    const x=(at.x-middle.x)/camera.scale+camera.x;
    const y=(at.y-middle.y)/camera.scale+camera.y;
    // Axial cube rounding maps a continuous point back to the nearest hex.
    const {flat,step,halfW,halfH}=scene;
    const q=flat?x/step:x/(2*halfW)-y/step/2;
    const r=flat?y/(2*halfH)-q/2:y/step;
    const s=-q-r;
    let aq=Math.round(q),ar=Math.round(r);
    const as=Math.round(s);
    if(Math.abs(q-aq)>Math.max(Math.abs(r-ar),Math.abs(s-as))) aq=-ar-as;
    else if(Math.abs(r-ar)>Math.abs(s-as)) ar=-aq-as;
    // A Tiled hex can have a non-regular side ratio. Test the rounded cell and its neighbors against the drawn outline.
    const offsets=[[0,0],[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]];
    const cell=offsets.map(([dq,dr])=>scene.cells.get((aq+dq)+','+(ar+dr))).find(candidate=>{
      if(!candidate) return false;
      path((candidate.x-camera.x)*camera.scale+middle.x,(candidate.y-camera.y)*camera.scale+middle.y);
      return ctx.isPointInPath(at.x*ratio,at.y*ratio);
    });
    if(!cell) return;
    form.elements.q.value=cell.q;
    form.elements.r.value=cell.r;
    updateLanDestination(form);
  }

  const pointers=new Map();
  let origin,moved=false;
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  canvas.onpointerdown=event=>{
    if(event.button!==0 || pointers.size>=2) return;
    const at=point(event);
    if(!pointers.size){origin=at;moved=false;}
    else moved=true;
    pointers.set(event.pointerId,at);
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove=event=>{
    const before=pointers.get(event.pointerId);
    if(!before) return;
    const at=point(event);
    if(!moved && distance(origin,at)<5) return;
    const other=[...pointers.entries()].find(([id])=>id!==event.pointerId)?.[1];
    const start=other?midpoint(before,other):before;
    const end=other?midpoint(at,other):at;
    camera.x-=(end.x-start.x)/camera.scale;
    camera.y-=(end.y-start.y)/camera.scale;
    if(other && distance(before,other)>0) zoom(distance(at,other)/distance(before,other),end);
    pointers.set(event.pointerId,at);
    moved=true;
    draw();
  };
  canvas.onpointerup=event=>{
    if(!pointers.delete(event.pointerId)) return;
    if(!moved) select(point(event));
  };
  canvas.onpointercancel=canvas.onlostpointercapture=event=>pointers.delete(event.pointerId);
  const toolbar=document.getElementById('lan-map-tools');
  toolbar.onclick=event=>{
    const action=event.target.closest('button')?.dataset.zoom;
    if(!action) return;
    if(action==='reset') Object.assign(camera,home);
    else zoom(action==='in'?1.4:1/1.4);
    draw();
  };
  canvas.redrawLanMap=draw;
  draw();
  if(visual && effectContext){
    const remaining=lanVisualDuration+visual.started-performance.now();
    if(remaining>0 && reducedMotion) lanVisualClear=setTimeout(()=>drawEffect(visual.started+lanVisualDuration),remaining);
    if(remaining>0 && !reducedMotion){
      const animate=now=>{
        lanVisualFrame=undefined;
        if(effectCanvas.isConnected && drawEffect(now)) lanVisualFrame=requestAnimationFrame(animate);
      };
      lanVisualFrame=requestAnimationFrame(animate);
    }
  }
}
