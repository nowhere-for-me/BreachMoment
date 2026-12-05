'use strict';
/* Developer-only VM instrumentation. Never imported by the game build.
 * Captures original branch results, never calls RNG/scoring/pathfinding twice.
 * Exact anchors intentionally fail closed when engine structure changes. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '../..');
const enginePath = path.join(ROOT, 'app/src/js/engine.js');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
function load({ enabled = true, limit = 120000, rngOnly = false, engineSource } = {}) {
  const original = engineSource ?? fs.readFileSync(enginePath, 'utf8');
  const digest = hash(original);
  const step2 = engineSource !== undefined && digest === 'bb21c4c388ad7f708871b0bf061ad265e7303227ceb90109f9d50e90cda7aaaa';
  const step3 = engineSource !== undefined && digest === 'f62328cd0fd2e310cd7c12e990a21a6636dda84c76ba6048f6f911156bafa333';
  const legacy = step2 || step3;
  const step4 = engineSource !== undefined && digest === '64c403a948e939905bd79952fdf5e2ad93e85c2de08f91bff483afe66cee90ec';
  const historical = legacy || step4;
  const step5 = engineSource !== undefined && digest === '7e63218a9646152dcfb629a896ab285feed2c4083b6db4b0ac62e215bd008885';
  const current = !historical && !step5;
  const step6 = engineSource !== undefined && digest === '7f5f1d2c84abdfece60be7608be6ebf7b63919d5c62613325384eac71cdedae5';
  const step7 = engineSource !== undefined && digest === 'ecc9e7b58dad788b15bf1d6b186d4dde6d08d4fa7ebead499396e32f202052b5';
  const step8 = engineSource !== undefined && digest === '2402e54b732d2f90920f680745a7c58733389f66d4895cab0e8f279347f91a95';
  const step10 = engineSource !== undefined && digest === '3a3f182c9ccf577b6bd17f4a4963f98cf2a6a17e70912c5d6a3d4c013b717bf4';
  const step11 = digest === '68ea7d02ea0c909b88e321edcd9020a7c827ee5ff2d11afe803dda66c840cfc0';
  const sacrifice = digest === '7f7fca2cf9207d2794ba99a793ff1f0716300169312aba243486e012dc950159';
  const contactRecovery = digest === '72c8dd5ccb05e0e75337c56b2029501c9db81352f5266413cb8265614b27e978';
  const autonomy = contactRecovery || digest === '427aaa79aa8119d2b5ee2d7dcc3b40cd2dbe4b83336160f3adaa75fdd514fc36';
  const aiPlaytest = autonomy || digest === '7e640f9c17868ed7f5f79cf8d600bd2200040d699eb8d616c93b23b27a21329c';
  const teamAI = digest === '697d1cf78cd56e31f129382df521e783d46dcc1ee0878dfde6d50b65d3b09290' || aiPlaytest;
  if (current && !teamAI && !step6 && !step7 && !step8 && !step10 && !step11 && !sacrifice) throw Error('Engine changed: review diagnostic branch labels before rebasing.');
  let source = original;
  const records = []; let dropped = 0, seq = 0;
  function replace(a, b) {
    if (source.split(a).length !== 2) throw new Error('Diagnostic anchor changed: ' + a.slice(0, 95));
    source = source.replace(a, b);
  }
  replace('    opts = opts || {};\n\n    /* ---------- v3.0', `    opts = opts || {};
    function dd(kind, data) { root.__diagnostic(kind, Object.assign({t: typeof rtElapsed === 'number' ? rtElapsed : 0}, data)); }
    function du(o) { return o && {id:o.id,x:o.x,y:o.y,floor:o.floor,status:o.status,hp:o.hp,entered:o.entered,outside:o.outside,weapon:o.weapon,rounds:o.roundsInMag,spares:o.spareMags,reload:o.reloadT,cd:o.fireCd,jammed:o.jammed,suppressed:o.suppressed,stun:o.stun,busy:o.busy,dragging:o.dragging,contact:o.contactId,body:o.bodyT,stuck:o.stuckT,routeReason:o.routeReason,routeIdx:o.routeIdx,route:o.route,stairTarget:o.stairTarget,facing:o.facing}; }
    function dw(fn, kind) { return function () { var op=arguments[0], result; dd(kind+'-enter',{unit:du(op),intent:{posture:rtCmd.posture,retreat:rtCmd.retreat,contain:rtCmd.containId,priority:PLAN.priority},focusPair:focusPair}); try { result=fn.apply(null,arguments); return result; } finally { dd(kind+'-exit',{unit:du(op),returned:result===undefined?'undefined':result}); } }; }
    /* ---------- v3.0`);
  // Ordered labels include candidate-filter returns as well as whole-function exits.
  // *_excluded describes one candidate, never a conclusion that the operator cannot fire.
  function tagReturns(name, endName, labels) {
    const start = source.indexOf('    function ' + name + '(');
    const end = source.indexOf('    function ' + endName + '(', start);
    if (start < 0 || end < 0) throw Error('Missing function ' + name);
    let part = source.slice(start, end), n = 0;
    part = part.replace(/return(?: (false|true|'armor'))?;/g, (s, value, offset) => {
      // callback returns in opMove do not use this syntax except the explicit no-op skips;
      // labels include all matches, verified against a pinned list and unit tests.
      const reason = labels[n++]; if (!reason) throw Error('Unmapped '+name+' return');
      return `{ dd('${name}-branch',{id:op.id,reason:${JSON.stringify(reason)}}); return${value ? ' '+value : ''}; }`;
    });
    if (n !== labels.length) throw Error(name+' returns '+n+' expected '+labels.length);
    source = source.slice(0,start)+part+source.slice(end);
  }
  tagReturns('opMove',teamAI ? 'retreatGain' : 'routSpot', teamAI ? [
    'contain_or_rescue_busy','reload_wait','emergency_route',...(contactRecovery ? ['contact_lane_recovery'] : []),'dragging_route','route_in_progress','inactive_or_not_entered',
    'emergency_cover','retreat_delegate','assigned_cover',...(autonomy ? ['doorway_recovery','objective_delegate'] : ['rescue_handled',...(aiPlaytest ? ['doorway_recovery'] : [])]),'stair_wait','stair_route','stair_no_path','stair_edge_wait',
    'no_local_goal','no_foe','rescue_handled','clear_lane_step',...(aiPlaytest ? ['hold_for_shot'] : []),'cautious_cover','covered_advance','safe_reposition','hold_in_contact','hunt_route',
    'cautious_los','cover_hold','bounding_cover','los_route','no_spot','near_spot_with_los','near_spot_without_los','no_path'
  ] : [historical ? 'contain_busy' : 'contain_or_rescue_busy','reload_wait','dragging_route','route_in_progress','inactive_or_not_entered','retreat_delegate',...(historical ? [] : ['rescue_handled']),'stair_wait','stair_route','stair_no_path','stair_edge_wait','no_local_goal','no_foe','rescue_handled','hunt_route','cautious_los','cover_hold','bounding_cover','los_route','no_spot','near_spot_with_los','near_spot_without_los','no_path']);
  function tagShoot() { tagReturns('opShoot','noteOpCross', ['inactive','retreat','busy_rescue_or_contain','not_entered','reload_wait','tactical_reload','no_targetable','contain_target_excluded','other_floor_excluded',...(legacy ? ['out_of_range_excluded'] : []),'no_visible_pool',...(teamAI ? ['no_clear_lane'] : []),'no_zone_targets',...(teamAI ? ['no_eligible_shot'] : []),'empty_reload','dry','jam','armor_absorbed','shot_resolved']); }
  replace('      return s;\n    }\n\n    /* 压制战术窗口', `      dd('score',{op:op.id,target:e.id,score:s,cover:cover,distance:d,priority:PLAN.priority,hp:e.hp,armor:e.armorHp,behavior:e.behavior});
      return s;
    }

    /* 压制战术窗口`);
  if (teamAI) {
    replace('        return sb - sa;\n      });\n      var target = null,', `        dd('compare',{op:op.id,a:a.id,b:b.id,sa:sa,sb:sb,contact:contactE&&contactE.id,pair:focusPair,focus:focus,manual:rtCmd.focusId,rescue:rescueWatch});
        return sb - sa;
      });
      var target = null,`);
    const selectedTarget = autonomy
      ? '      if (RT_MODE && (op.roundsInMag > 0 || op.spareMags > 0)) rtSetNoFire(op, null);'
      : '      if (!target) return false;';
    replace(selectedTarget + '\n      /* v3.10.0 诊断', `${selectedTarget}
      dd('target',{op:op.id,target:target.id,rawBest:rawBest,pool:pool.map(function(e){return e.id;}),ordered:targets.map(function(e){return e.id;})});
      /* v3.10.0 诊断`);
  } else {
  replace('        return sb - sa;\n      });\n      var target = targets[0];', `        dd('compare',{op:op.id,a:a.id,b:b.id,sa:sa,sb:sb,contact:contactE&&contactE.id,pair:focusPair,focus:focus,manual:rtCmd.focusId,rescue:rescueWatch});
        return sb - sa;
      });
      var target = targets[0];`);
  replace('      var target = targets[0];\n      /* v3.10.0 诊断', `      var target = targets[0];
      dd('target',{op:op.id,target:target.id,rawBest:rawBest,pool:pool.map(function(e){return e.id;}),ordered:targets.map(function(e){return e.id;})});
      /* v3.10.0 诊断`);
  }
  replace('      if (!foe) op.coverAdvance = null;', `      dd('move-target',{op:op.id,target:foe&&foe.id,why:${JSON.stringify(legacy ? 'nearest_targetable_same_floor' : 'visible_priority_or_search')}});
      if (!foe) op.coverAdvance = null;`);
  replace('      if (!path || !path.length) return false;\n      /* v3.5.0', `      dd('route-request',{id:entity.id,side:side,reason:reason,path:path});
      if (!path || !path.length) { dd('route-reject',{id:entity.id,reason:'empty'}); return false; }
      /* v3.5.0`);
  replace('        path = rtAvoidBodies(entity, path);\n        if (!path || !path.length) return false;', `        path = rtAvoidBodies(entity, path);
        if (!path || !path.length) { dd('route-reject',{id:entity.id,reason:'body_avoid_failed'}); return false; }`);
  replace('      if (len < 0.6) return false;', `      if (len < 0.6) { dd('route-reject',{id:entity.id,reason:'too_short',length:len}); return false; }`);
  replace('          coverMove.held = true;', `          dd('route-reject',{id:entity.id,reason:'cover_return_held',length:len});
          coverMove.held = true;`);
  replace('        var rtSpd = rtSpeedOf(speed, side);', `        dd('route-accepted',{id:entity.id,side:side,reason:reason,length:len,path:path});
        var rtSpd = rtSpeedOf(speed, side);`);
  if (legacy) {
    replace('        if (TAC.dist(op.x, op.y, e.x, e.y) > visionBetween(opSp, op, e)) return false;\n        return opSp.sight(op.x, op.y, e.x, e.y);', `        var dv=TAC.dist(op.x,op.y,e.x,e.y), vv=visionBetween(opSp,op,e);
        if(dv>vv) { dd('sight',{op:op.id,target:e.id,distance:dv,range:vv,reason:'out_of_range'}); return false; }
        var sv=opSp.sight(op.x,op.y,e.x,e.y); dd('sight',{op:op.id,target:e.id,distance:dv,range:vv,reason:sv?'eligible':'blocked'}); return sv;`);
  } else {
    replace('        return canSeeTarget(op, e, opSp);', `        var visible=canSeeTarget(op, e, opSp);
        dd('sight',{op:op.id,target:e.id,reason:visible?'eligible':'blocked_or_out_of_range'});
        return visible;`);
    replace('        if (foe) ent.facing = Math.atan2(foe.y - ent.y, foe.x - ent.x);', `        dd('op-aim',{op:ent.id,target:foe&&foe.id,ineffective:!!foe&&(foe.id===rtCmd.containId||(MULTI&&foe.floor!==ent.floor)||foe.hidden||TAC.dist(ent.x,ent.y,foe.x,foe.y)>visionBetween(spOf(ent),ent,foe)||!spOf(ent).sight(ent.x,ent.y,foe.x,foe.y))});
        if (foe) ent.facing = Math.atan2(foe.y - ent.y, foe.x - ent.x);`);
    replace('      if (RT_MODE) {\n        op.lastShotTarget = target.id;', `      dd('shot-notified',{op:op.id,target:target.id,reports:reportQ.length-reportsBefore,crossfire:!!(target._ocf&&target._ocf[target._ocf.length-1].id===op.id)});
      if (RT_MODE) {
        op.lastShotTarget = target.id;`);
  }
  if (legacy) replace('        var foe = nearestEnemyOf(ent);', `        var foe = nearestEnemyOf(ent);
        dd('op-aim',{op:ent.id,target:foe&&foe.id,ineffective:!!foe&&(foe.id===rtCmd.containId||TAC.dist(ent.x,ent.y,foe.x,foe.y)>visionBetween(spOf(ent),ent,foe)||!spOf(ent).sight(ent.x,ent.y,foe.x,foe.y))});`);
  const cooldownLine = step2
    ? '          operators[oi].fireCd = fired ? rtOpCd(operators[oi]) : 0.5;'
    : '          else shooter.fireCd = shooter.reloadT > 0 ? 0 : 0.5;';
  const shooterRef = step2 ? 'operators[oi]' : 'shooter';
  replace(cooldownLine, `${cooldownLine}
          dd('fire-cooldown',{id:${shooterRef}.id,returned:fired===undefined?'undefined':fired,next:${shooterRef}.fireCd,reload:${shooterRef}.reloadT});`);
  replace('              o.roundsInMag = o.magSize;', `              o.roundsInMag = o.magSize;
              dd('reload-complete',{id:o.id,rounds:o.roundsInMag,spares:o.spareMags});`);
  if (!step2) {
    replace('    function recordOpShot(op, target) {', `    function recordOpShot(op, target) {
      var reportsBefore = reportQ.length;`);
    if (legacy) replace('      noteOpCross(target, op);\n    }', `      noteOpCross(target, op);
      dd('shot-notified',{op:op.id,target:target.id,reports:reportQ.length-reportsBefore,crossfire:!!(target._ocf&&target._ocf[target._ocf.length-1].id===op.id)});
    }`);
  }
  replace('    function rtSession() {', `    function rtSession() {
      if (!dd.wrapped) {
        opMove=dw(opMove,'move'); opShoot=dw(opShoot,'shoot'); dd.wrapped=true;
        spaces.forEach(function(space,floor) { var originalPath=space.findPath; space.findPath=function() { var args=Array.prototype.slice.call(arguments), result=originalPath.apply(space,args); dd('path-result',{floor:floor,from:{x:args[0],y:args[1]},to:{x:args[2],y:args[3]},bodyAware:!!args[4],found:!!result,path:result}); return result; }; });
      }
      root.__fixture={ops:operators,enemies:enemies,spOf:spOf,shoot:function(o){return opShoot(o,round);},move:function(o){return opMove(o,round);},commands:rtCmd,emitCover:function(o,e,p){return emitMove(o,'op',p,'advance',15,{foe:e});},advanceRoute:function(o,dt){return rtAdvanceRoute(o,dt,[]);},
         aim:function(o){rtAimTick(o,0.4,true);},autoContain:planContainCheck,setTimers:function(g,e){rtGuardSec=g;rtEscapeSec=e;}${legacy ? '' : ',search:searchContact'}${historical ? '' : ',rescueTick:rtRescue,beat:function(n){rtBeat=n;},rescueThreat:rtRescueThreat'}${current ? `,
         enemyStep:enemyStep,enemyShoot:enemyShoot,hearNoise:hearNoise,tickReports:tickReports,
         setElapsed:function(t){rtElapsed=t;},setAiCfg:function(a,id){aiCfg=buildAiCfg({ai:a,id:id});},setRng:function(fn){rng=fn;},
         rtEnemyThrows:rtEnemyThrows,rtTickStairs:rtTickStairs,planFloorCheck:planFloorCheck${teamAI ? ',enemyTickStairs:enemyTickStairs,enemyCheckFlank:enemyCheckFlank' : ''}${aiPlaytest ? ',decideCasualty:rtCasualtyDecision' : ''}${step6 || step7 || step8 || step10 ? '' : ',containTick:rtContain'}` : ''}};
`);
  tagShoot();
  if (step5 || current) replace('      noteCrossfire(target, enemy);', `      noteCrossfire(target, enemy);
      dd('enemy-fire',{id:enemy.id,target:target.id,floor:enemy.floor,hitChance:p});`);
  replace('    function ev(kind, data) {', `    function ev(kind, data) {
      dd('engine-event',{event:kind,data:data});`);
  replace('        score += rng() * 0.45;\n        if (score > bestScore)', `        score += rng() * 0.45;
        dd('spot-score',{op:op.id,foe:foe.id,x:s.x,y:s.y,score:score,cover:cover,distance:d,foeDistance:dFoe,claim:spotClaims[spotKeyOf(s)]});
        if (score > bestScore)`);
  replace('        else spotClaims[key] = op.id;\n      }\n      return best;', `        else spotClaims[key] = op.id;
      }
      dd('spot-choice',{op:op.id,foe:foe.id,best:best,score:bestScore});
      return best;`);
  replace('      return back <= hold + 0.45;', `      dd('cover-return-check',{op:op.id,foe:foe.id,from:prev.from,to:prev.to,end:end,hold:hold,back:back,blocked:back<=hold+0.45});
      return back <= hold + 0.45;`);
  replace('      if (endRange > visionBetween(sp, op, foe, end) || !sp.sight(end.x, end.y, foe.x, foe.y)) return true;', `      if (endRange > visionBetween(sp, op, foe, end) || !sp.sight(end.x, end.y, foe.x, foe.y)) {
        dd('cover-return-check',{op:op.id,foe:foe.id,from:prev.from,to:prev.to,end:end,blocked:true,reason:'return_loses_sight_or_range'});
        return true;
      }`);
  if (rngOnly) source = original;
  const rngStats = {}; let rngId = 0;

  replace('    return function () {\n      a |= 0;', '    var diagRngId = root.__newRng(a);\n    return function () {\n      a |= 0;');
  replace('      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;', '      var value = ((t ^ (t >>> 14)) >>> 0) / 4294967296; root.__rngValue(diagRngId,value); return value;');
  const sandbox = {module:{exports:{}}, console,
    __newRng:seed=>{const id=++rngId;rngStats[id]={seed,count:0,hash:crypto.createHash('sha256')};return id;},
    __rngValue:(id,v)=>{rngStats[id].count++;rngStats[id].hash.update(String(v)+';');},
    require:p=>require(path.resolve(path.dirname(enginePath),p)), __diagnostic:(kind,data)=>{
    if(!enabled) return;
    seq++; if(records.length>=limit) {dropped++;return;}
    records.push(JSON.parse(JSON.stringify({seq,kind,...data})));
  }};
  vm.runInNewContext(source,sandbox,{filename:'engine-diagnostic-vm.js'});
  return { engine:sandbox.module.exports, records, rng:()=>Object.fromEntries(Object.entries(rngStats).map(([id,v])=>[id,{seed:v.seed,count:v.count,digest:v.hash.copy().digest('hex')}])), fixture:()=>sandbox.__fixture, dropped:()=>dropped, engineHash:hash(original), instrumentedHash:hash(source), clear:()=>{records.length=0;dropped=0;seq=0;} };
}
module.exports={load,ROOT,hash};
