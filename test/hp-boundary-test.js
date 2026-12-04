'use strict';
/* Instrument a VM-only copy: exercise rare HP boundaries without exporting test hooks in the game. */
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const DATA=require('../app/src/js/missions');global.CQB_DATA=DATA;
const RUN=require('../app/src/js/run');
const GEN=require('../app/src/js/generator');
let source=fs.readFileSync(require.resolve('../app/src/js/engine'),'utf8');
const marker='    function rtSession() {';
assert(source.includes(marker));
source=source.replace(marker,marker+`
      root.__hpTest = {
        ops: operators, enemies: enemies, blast: function (op, dmg, t) { blastHurtOp(op, dmg * op.hpScale, t, 1); }, rescue: finishRescue,
        floorClear: planFloorCheck, retreat: planRetreatCheck,
        contain: rtContain, events: events,
        setElapsed: function (v) { rtElapsed = v; },
        commands: function () { return rtCmd; }
      };
`);
const root={module:{exports:{}},require: p=>require('../app/src/js/'+p.replace('./','')),console};
vm.runInNewContext(source,root,{filename:'engine-hp-test-copy.js'});
const ENGINE=root.module.exports;
function session(multi){
 const roster=DATA.SQUAD.map((o,i)=>({...o,hpMax:i===1?11:100,elite:i===1}));
 const run=RUN.createRun(RUN.defaultMeta(),'det:hp-boundary',roster);
 const mission=multi ? GEN.generate('hp-boundary-multi') : RUN.missionForNode(run,{id:'HP',layer:0,index:0,kind:'battle',tier:1,missionId:'belfry',mods:{enemyBonus:0,alertBonus:0}});
 const primary=mission.entries.find(e=>e.door==='wood')||mission.entries[0];
 const s=ENGINE.simulate(mission,{primaryEntry:primary.id,secondaryEntry:null,formation:'file',sniper:false,suppression:false,throwable:null,timing:'wait'},{breachTool:'ram',gear:{},throwables:{flash:0,smoke:0,frag:0}},'hp-boundary',roster,{realtime:true,hold:true});
 assert(s.valid);return root.__hpTest;
}
{
 const t=session(),normal=t.ops[0],elite=t.ops[1];
 t.blast(normal,2,{ownerLabel:'test',ownerId:'test'}); t.blast(elite,2,{ownerLabel:'test',ownerId:'test'});
 assert.strictEqual(normal.hp,80);assert.strictEqual(normal.hpLost,20);
 assert.strictEqual(elite.hp,9);assert.strictEqual(elite.hpLost,2);
 normal.status='downed';normal.hp=0;elite.status='ok';
 t.rescue(elite,normal);assert.strictEqual(normal.hp,30);assert.strictEqual(normal.status,'ok');
 elite.status='downed';elite.hp=0;
 t.rescue(normal,elite);assert.strictEqual(elite.hp,3);assert.strictEqual(elite.status,'ok');
}
{
 const t=session(true);t.ops[0].hp=40;t.ops[1].hp=4;
 for(const e of t.enemies){e.floor=0;e.status='down';e.hp=0;}
 t.floorClear();assert.strictEqual(t.ops[0].hp,50);assert.strictEqual(t.ops[1].hp,5);
}
{
 const t=session();for(const o of t.ops)o.status='kia';
 t.ops[0].status='ok';t.ops[0].hp=60;
 t.ops[1].status='ok';t.ops[1].hp=0.1;
 t.setElapsed(7);t.retreat();assert.strictEqual(t.commands().retreat,true,'mixed-scale fallback retreat normalizes both HP and cap');
}
{
 const t=session(),op=t.ops[0],enemy=t.enemies[0];
 op.busy='contain';op.containT=4;op.containHp0=100;op.containTarget=enemy.id;
 op.x=enemy.x;op.y=enemy.y;op.floor=enemy.floor;op.hp=80;
 t.contain(0.01);assert.strictEqual(op.busy,'contain','20/100 damage must not trip old 3-point interrupt');
 op.hp=70;t.contain(0.01);assert.notStrictEqual(op.busy,'contain','30/100 damage interrupts');
}
console.log('PASS: mixed-scale grenades, cross-type rescue, quantized floor recovery, fallback retreat and containment interruption.');
