'use strict';
// Controlled state fixtures test diagnostic labels, not the frequency of faults in play.
const assert=require('assert'),fs=require('fs'),path=require('path');
const {load,ROOT}=require('./combat-diagnostic.cjs');const {input}=require('./combat-baseline.cjs');
function setup(){const d=load(),f=input('belfry');const s=d.engine.simulate(f.mission,f.plan,f.loadout,f.seed,f.roster,f.opts);assert(s.valid);const t=d.fixture(),op=t.ops[0],e=t.enemies[0],sp=t.spOf(op);for(const x of t.enemies){x.status='down';x.hp=0;}
 e.status='active';e.hp=100;e.hidden=false;e.floor=op.floor;e.armorHp=0;
 const pt=sp.nearestFree(op.x+5,op.y+5);e.x=pt.x;e.y=pt.y;
 op.entered=true;op.outside=false;op.status='ok';op.route=null;op.roundsInMag=60;op.reloadT=0;op.busy=null;t.commands.retreat=false;
 d.clear();return {d,s,t,op,e};}
const results=[];
function test(name,fn,expected){const t=setup();fn(t);assert(t.d.records.some(r=>r.kind==='opShoot-branch'&&r.reason===expected),name);results.push({name,expected,source:'controlled-state',events:t.d.records});}
test('reload wait',t=>{t.op.reloadT=0.7;t.t.shoot(t.op);},'reload_wait');
test('retreat prohibits shooting',t=>{t.t.commands.retreat=true;t.t.shoot(t.op);},'retreat');
test('rescue busy prohibits shooting',t=>{t.op.busy='rescue';t.t.shoot(t.op);},'busy_rescue_or_contain');
test('hidden target is not targetable',t=>{t.e.hidden=true;t.t.shoot(t.op);},'no_targetable');
test('unentered cannot shoot',t=>{t.op.entered=false;t.t.shoot(t.op);},'not_entered');
test('no ammunition reports dry rather than a real shot',t=>{t.e.x=t.op.x;t.e.y=t.op.y;t.op.roundsInMag=0;t.op.spareMags=0;t.t.shoot(t.op);},'dry');
test('empty magazine starts a reload',t=>{t.e.x=t.op.x;t.e.y=t.op.y;t.op.roundsInMag=0;t.op.spareMags=2;t.t.shoot(t.op);},'empty_reload');
{
 const t=setup();t.op.route=[{x:t.op.x+8,y:t.op.y}];t.t.move(t.op);assert(t.d.records.some(r=>r.reason==='route_in_progress'));results.push({name:'existing route is not replanned each beat',expected:'route_in_progress',source:'controlled-state',events:t.d.records});
}
if(require.main===module){const out=path.join(ROOT,'diagnostics/step1');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'controls.json'),JSON.stringify(results,null,2));console.log('PASS '+results.length+' controlled waiting gates');}
module.exports=results;
