'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert');
const {ROOT}=require('./combat-diagnostic.cjs');
const dir=path.resolve(process.argv[2]||path.join(ROOT,'diagnostics/step1'));
const ids=['belfry','tinhouse','whitenoise','drydock','ward','multi-1','multi-2'];
const out={schema:1,note:'Baseline observations, not gameplay fixes. Known faults are recorded rather than accepted as correct behavior.',cases:[]};
for(const id of ids){
 const records=fs.readFileSync(path.join(dir,id+'.trace.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 const summary=JSON.parse(fs.readFileSync(path.join(dir,id+'.summary.json'),'utf8'));
 const byOp={},lastBranch={},armor=[],loops=[];
 for(const r of records){
  if(r.kind==='opShoot-branch')lastBranch[r.id]=r;
  if(r.kind==='fire-cooldown'&&lastBranch[r.id]?.reason==='armor_absorbed')armor.push({branch:lastBranch[r.id],cooldown:r});
  if(r.kind==='move-enter'){
   const a=byOp[r.unit.id]||(byOp[r.unit.id]=[]);a.push(r);
   if(a.length>=3){const x=a[a.length-3],y=a[a.length-2],z=r;
    const dist=(a,b)=>Math.hypot(a.unit.x-b.unit.x,a.unit.y-b.unit.y);
    if(x.unit.floor===z.unit.floor&&dist(x,z)<0.15&&dist(x,y)>2&&z.t-x.t<=4.1&&!x.unit.route&&!y.unit.route&&!z.unit.route){
     const context=records.filter(q=>q.t>=x.t&&q.t<=z.t&&(q.op===z.unit.id||q.unit?.id===z.unit.id||q.id===z.unit.id)&&['move-target','route-accepted','spot-choice','opMove-branch'].includes(q.kind));
     loops.push({op:z.unit.id,from:x.t,to:z.t,oneWayDistance:dist(x,y),positions:[x,y,z].map(q=>({t:q.t,x:q.unit.x,y:q.unit.y})),context});
    }
   }
  }
 }
 const reasonable={
  coverFire:records.filter(r=>r.kind==='opMove-branch'&&r.reason==='near_spot_with_los').slice(0,4),
  stairWait:records.filter(r=>r.kind==='opMove-branch'&&['stair_wait','stair_edge_wait'].includes(r.reason)).slice(0,4),
  reload:records.filter(r=>r.kind==='opShoot-branch'&&['reload_wait','tactical_reload','empty_reload'].includes(r.reason)).slice(0,4)
 };
 out.cases.push({id,elapsed:summary.elapsed,armorCooldownCount:armor.length,armorExamples:armor.slice(0,3),loopCount:loops.length,loops:loops.slice(0,8),reasonable});
 assert(summary.identical&&summary.completed&&!summary.dropped,id+' incomplete baseline');
}
assert(out.cases.find(c=>c.id==='drydock').loops.some(l=>l.op==='A3'),'drydock oscillation fixture changed; review baseline');
assert(out.cases.find(c=>c.id==='multi-2').loops.some(l=>l.op==='A1'),'multi-2 oscillation fixture changed; review baseline');
assert(out.cases.reduce((s,c)=>s+c.armorCooldownCount,0)>0,'armor cooldown fixture changed; review fix before rebasing');
fs.writeFileSync(path.join(dir,'evidence.json'),JSON.stringify(out,null,2));
console.log('PASS baseline evidence captured: '+out.cases.reduce((s,c)=>s+c.armorCooldownCount,0)+' armor/cooldown mismatches; '+out.cases.reduce((s,c)=>s+c.loopCount,0)+' coordinate-return windows (not all are defects)');
