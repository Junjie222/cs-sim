// Offscreen audit of installed maps. Run after npm run build.
// node tools/smoke/map-sweep.mjs build/map-sweep [de_mirage ...]
import { launchApp, sleep } from './app-session.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';
import catalog from '../../src/prepared-catalog.cjs';

function prepareSweep() {
  const perf = window.__strafePerf();
  const {course, nav, sites, render, createPlayer, stepPlayer, standingPosition, movement} = perf.mapSweep();
  const xyz = ({x,y,z}) => ({x,y,z});
  const dist = (a,b) => Math.hypot(a.x-b.x, 1.6*(a.y-b.y), a.z-b.z);
  const nodes = nav?.nodes.filter(n => n.edges.length >= 2) ?? [];
  const points = [];
  function add(p, label) {
    if (!p || !Number.isFinite(p.x+p.y+p.z) || points.some(q=>dist(p,q)<1)) return;
    points.push({...xyz(p),label});
  }
  for (const side of ['t','ct']) add(course.teamSpawns?.[side]?.[0], side);
  for (const p of sites) {
    const nearest = nodes.reduce((a,b)=> !a || dist(p,b)<dist(p,a) ? b : a,null);
    add(nearest, p.id);
  }
  for (const p of course.checkpoints) add(p, p.id);
  if (!nodes.length) {
    for (const portal of course.traversal?.portals ?? []) {
      const [x,y,z] = portal.destination;
      add({x,y,z},'portal');
    }
    // Jump courses have no bot graph. Sample standing surfaces near each room entrance.
    for(const point of points) for(let dx=-24;dx<=24;dx+=3) for(let dz=-24;dz<=24;dz+=3) {
      const x=point.x+dx,z=point.z+dz;
      const solids=course.nearbySolids(x,z,.6,point.y-6,point.y+8);
      for(const s of solids) {
        if(Math.abs(s.x-x)>s.w/2 || Math.abs(s.z-z)>s.d/2)continue;
        const p=standingPosition({x,y:s.y+s.h/2,z},solids);
        if(p){nodes.push(p);break}
      }
    }
  }
  const min = nodes.map(n=>Math.min(...points.map(p=>dist(n,p))));
  while (nodes.length && points.length < 48) {
    let i=0;
    for(let j=1;j<min.length;j++) if(min[j]>min[i]) i=j;
    if(min[i]<9) break;
    add(nodes[i],'route');
    for(let j=0;j<min.length;j++) min[j]=Math.min(min[j],dist(nodes[i],nodes[j]));
  }
  const report={points, nodes:nodes.length, radius:nodes.length?Math.max(...min):null, unsupported:[], runs:0, blocked:[], falls:[], trapped:[]};
  report.playerClips=Boolean(course.nearbyPlayerSolids);
  const query = p => (course.nearbyPlayerSolids ?? course.nearbySolids)(p.x,p.z,0.85,p.y-1,p.y+2.1);
  const step = (p,forward) => stepPlayer(p,{forward},query(p),movement);
  report.edgeRuns=0;
  report.stalls=[];
  for (const n of nav?.nodes ?? nodes) {
    const p=createPlayer(n);
    for(let i=0;i<24&&!p.grounded;i++)step(p,0);
    if(!p.grounded)report.unsupported.push(xyz(n));
    if(n.edges?.length){
      const next=n.edges[n.index%n.edges.length];
      p.yaw=Math.atan2(n.x-next.x,n.z-next.z);
      for(let i=0;i<32;i++)step(p,1);
      report.edgeRuns++;
      if(Math.hypot(p.x-n.x,p.z-n.z)<.12) {
        report.stalls.push([xyz(n),xyz(next)]);
        let escaped=false;
        for(let i=0;i<8&&!escaped;i++){
          const q=createPlayer({...n,yaw:i*Math.PI/4});
          for(let j=0;j<32;j++)step(q,1);
          escaped=Math.hypot(q.x-n.x,q.z-n.z)>.25;
        }
        if(!escaped)report.trapped.push(xyz(n));
      }
    }
  }
  for (const n of points) {
    for(let i=0;i<8;i++) {
      const p=createPlayer({...n,yaw:i*Math.PI/4});
      for(let j=0;j<64;j++)step(p,1);
      report.runs++;
      if(p.y<n.y-2 || !Number.isFinite(p.x+p.z+p.y)) {
        for(let j=0;j<128&&!p.grounded;j++)step(p,0);
        report.falls.push({from:n,to:xyz(p),i,landed:p.grounded});
      }
      if(Math.hypot(p.x-n.x,p.z-n.z)<0.15) report.blocked.push({from:n,i});
    }
  }
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  window.captureSweep=(start,count,width)=>{
    const height=Math.round(width*9/16);
    canvas.width=width*4;canvas.height=count*height;
    for(let row=0;row<count;row++)for(let dir=0;dir<4;dir++){
      const p=points[start+row];
      render({...p,eyeY:p.y+1.6256,yaw:dir*Math.PI/2,pitch:-0.13,grounded:true});
      ctx.drawImage(perf.renderer.domElement,dir*width,row*height,width,height);
    }
    return canvas.toDataURL('image/jpeg',0.93).split(',')[1];
  };
  return report;
}
const [out,...wanted]=process.argv.slice(2);
for(const map of catalog.maps.filter(m=>m.external&&(!wanted.length||wanted.includes(m.code)))){
 const dir=path.resolve(out,map.code);
 const app=await launchApp(dir,{size:'1280x720',benchmark:true});
 try{
  await app.waitForMenu();
  const tab='document.querySelector(\'.map-tab[data-map-name="'+map.name+'"]\')';
  await app.waitFor('Boolean('+tab+')',20000,'tab');
  await app.evaluate(tab+'.click(),true');
  await app.setValue('lobby-mode',map.solo?'practice':'match');
  await app.evaluate("document.getElementById('play-haven').click(),true");
  await app.waitFor("document.body.classList.contains('screen-live')",150000,'live');
  await sleep(500);
  const report=await app.evaluate('('+prepareSweep.toString()+')()');
  await fs.writeFile(path.join(dir,'report.json'),JSON.stringify(report));
  console.log(map.code,report.nodes,report.points.length,report.unsupported.length,report.runs,report.blocked.length,report.falls.length);
  for(let i=0;i<report.points.length;i+=4){
   const shot=await app.evaluate('window.captureSweep('+[i,Math.min(4,report.points.length-i),480].join(',')+')');
   await fs.writeFile(path.join(dir,i+'.jpg'),Buffer.from(shot,'base64'));
  }
  console.log('finished',map.code,app.consoleErrors.slice(0,2));
 } catch(error){console.error(map.code,error.message.slice(0,350));process.exitCode=1;}
 finally{await app.close()}
}
