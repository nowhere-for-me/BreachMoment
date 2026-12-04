'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert'),crypto=require('crypto');
const {load,ROOT,hash}=require('./combat-diagnostic.cjs');
const DATA=require(path.join(ROOT,'app/src/js/missions'));global.CQB_DATA=DATA;
const RUN=require(path.join(ROOT,'app/src/js/run')),GEN=require(path.join(ROOT,'app/src/js/generator'));
const clone=v=>JSON.parse(JSON.stringify(v));
function input(id){
 const roster=DATA.SQUAD.map((o,i)=>({...o,hpMax:100,callsign:'DIAG-'+(i+1)}));
 const generated=id.startsWith('multi-');
 const m=generated?GEN.generate('diag-'+id):RUN.missionForNode({seed:'diag-fixed',difficulty:'standard',alert:0},{id:'DIAG-'+id,layer:0,index:0,kind:'battle',tier:1,missionId:id,mods:{enemyBonus:0,alertBonus:0}});
 const posture=id==='tinhouse'?'rescue':id==='whitenoise'?'stealth':'assault';
 const loadout=RUN.autoLoadout(m,posture,roster).loadout;
 const plan=Object.assign(RUN.autoPlan(m,posture,loadout,roster).plan,{priority:'threat',sweepOrder:'none',retreatHp:0,retreatLoss:0,reloadAt:0.35,gearWhen:'auto'});
 return {id,mission:m,plan,loadout,roster,seed:'combat-baseline-'+id,opts:{realtime:true,hold:true,difficulty:RUN.difficultyById('standard'),specials:{}},dt:0.1,maxSteps:3600};
}
function execute(engine,fixture,diag,observe){
 const s=engine.simulate(clone(fixture.mission),clone(fixture.plan),clone(fixture.loadout),fixture.seed,clone(fixture.roster),clone(fixture.opts));
 assert(s.valid,JSON.stringify(s.errors));
 const digest=crypto.createHash('sha256');let steps=0,events=0; const last=new Map(),windows=[],samples=[];
 const consume=v=>digest.update(JSON.stringify(v));consume(s.snapshot());consume(s.drain());
 while(!s.done()&&steps<fixture.maxSteps){
  s.step(fixture.dt);steps++;
  const snap=s.snapshot(), ev=s.drain();consume(snap);consume(ev);events+=ev.length;
  if(observe)observe(s.elapsed(),snap);
  if(steps%10===0&&diag){
   const intern=diag.fixture();
   for(const o of intern.ops){
    const data=clone({t:s.elapsed(),id:o.id,x:o.x,y:o.y,floor:o.floor,status:o.status,route:o.route,idx:o.routeIdx,reason:o.routeReason,contact:o.contactId,stuck:o.stuckT,body:o.bodyT,cd:o.fireCd,reload:o.reloadT,busy:o.busy,suppressed:o.suppressed});samples.push(data);
    const prev=last.get(o.id);if(prev&&o.status==='ok'&&prev.floor===o.floor){const d=Math.hypot(o.x-prev.x,o.y-prev.y);if(d<0.15&&o.route&&o.route.length) windows.push({t:s.elapsed(),id:o.id,reason:o.routeReason,contact:o.contactId||null,body:o.bodyT||0,stuck:o.stuckT||0});}
    last.set(o.id,{x:o.x,y:o.y,floor:o.floor});
   }
  }
 }
 const completed=s.done(), elapsed=s.elapsed();const result=completed?s.result():null;consume(result);
 return {digest:digest.digest('hex'),completed,elapsed,steps,events,result,windows,samples};
}
function summarize(d,run){
 const counts={},branches={},rejects={},outcomes={};const changed=[],previous={};let armorUndefined=0;
 for(const r of d.records){counts[r.kind]=(counts[r.kind]||0)+1;if(r.kind.endsWith('-branch'))branches[r.reason]=(branches[r.reason]||0)+1;
  if(r.kind==='route-reject')rejects[r.reason]=(rejects[r.reason]||0)+1;
  if(r.kind==='target'){if(previous[r.op]&&previous[r.op]!==r.target)changed.push({t:r.t,op:r.op,from:previous[r.op],to:r.target,rawBest:r.rawBest});previous[r.op]=r.target;}
  if(r.kind==='opShoot-branch')outcomes[r.id]=r.reason;
  if(r.kind==='fire-cooldown'&&outcomes[r.id]==='armor_absorbed'&&r.returned==='undefined'&&r.next===0.5)armorUndefined++;
 }
 return {counts,branches,rejects,targetChanges:changed.length,targetChangeExamples:changed.slice(0,10),armorUndefinedCooldown:armorUndefined,stationaryRouteSamples:run.windows.length,stationaryExamples:run.windows.slice(0,12),dropped:d.dropped()};
}
function main(){
 const ENGINE=require(path.join(ROOT,'app/src/js/engine'));
 const arg=process.argv.slice(2),caseAt=arg.indexOf('--case'),outAt=arg.indexOf('--out');
 const replayAt=arg.indexOf('--replay');
 const replay=replayAt>=0?JSON.parse(fs.readFileSync(arg[replayAt+1],'utf8')):null;
 const ids=replay?[replay.id]:caseAt>=0?[arg[caseAt+1]]:['belfry','tinhouse','whitenoise','drydock','ward','multi-1','multi-2'];
 const out=path.resolve(outAt>=0?arg[outAt+1]:path.join(ROOT,'diagnostics/step4/trace'));fs.mkdirSync(out,{recursive:true});
 const results=[];
 for(const id of ids){
  const f=replay||input(id),d=load(),off=load({enabled:false});
  const a=execute(ENGINE,f),b=execute(off.engine,f),c=execute(d.engine,f,d);
  const rngBaseline=load({rngOnly:true,enabled:false});const r=execute(rngBaseline.engine,f);
  assert.strictEqual(a.digest,r.digest);assert.deepStrictEqual(rngBaseline.rng(),d.rng(),id+' RNG differs');assert.deepStrictEqual(off.rng(),d.rng(),id+' RNG off differs');
  assert.strictEqual(a.digest,b.digest,id+' trace-off differs');assert.strictEqual(a.digest,c.digest,id+' trace-on differs');assert(a.completed,id+' truncated');
  const summary={id,engineHash:d.engineHash,inputHash:hash(JSON.stringify(f)),rng:d.rng(),snapshotEventResultHash:a.digest,identical:true,completed:a.completed,elapsed:a.elapsed,steps:a.steps,events:a.events,...summarize(d,c)};
  fs.writeFileSync(path.join(out,id+'.input.json'),JSON.stringify(f,null,2));
  fs.writeFileSync(path.join(out,id+'.trace.jsonl'),d.records.map(r=>JSON.stringify(r)).join('\n')+'\n');
  fs.writeFileSync(path.join(out,id+'.samples.json'),JSON.stringify(c.samples));
  fs.writeFileSync(path.join(out,id+'.summary.json'),JSON.stringify(summary,null,2));
  results.push(summary);console.log(id,'equivalent',a.elapsed.toFixed(2)+'s',d.records.length+' records','armor-cooldown',summary.armorUndefinedCooldown,'stationary-route',summary.stationaryRouteSamples);
 }
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify({schema:1,node:process.version,cases:results},null,2));
}
if(require.main===module)main();
module.exports={input,execute,summarize};
