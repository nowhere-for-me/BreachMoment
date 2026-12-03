import puppeteer from 'puppeteer-core';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
const p=await b.newPage();
await p.setViewport({width:412,height:915});
p.on('pageerror',e=>console.log('EXC',e.message));
await p.goto('http://127.0.0.1:8131/index.html',{waitUntil:'load'});
await p.evaluate(()=>localStorage.clear());
await p.reload({waitUntil:'load'});
await sleep(700);
await p.evaluate(()=>{
  const orig=window.CQBEngine.simulate; let hit=null;
  window.CQBEngine.simulate=function(m,pl,l,seed,r,o){
    if(hit)return hit;
    for(let i=0;i<600;i++){const s=orig(m,pl,l,'hp-probe-'+i,r,o);
      if(s.valid&&s.events.some(e=>e.kind==='downed')&&s.events.some(e=>e.kind==='revive')){hit=s;return s;}}
    return orig(m,pl,l,seed,r,o);
  };
});
await p.evaluate(()=>document.querySelector('#btn-start-action').click());
await sleep(500);
for(let i=0;i<140;i++){
  const st=await p.evaluate(()=>({d:document.querySelectorAll('[data-difficulty]').length,c:document.querySelectorAll('[data-recruit-candidate]').length,m:!!document.querySelector('.modal'),a:[...document.querySelectorAll('.screen')].find(el=>el.classList.contains('active'))?.id}));
  if(st.a==='screen-home'&&!st.m)break;
  if(st.d){await p.evaluate(()=>document.querySelectorAll('[data-difficulty]')[0].click());await sleep(620);continue;}
  if(st.c){await p.evaluate(()=>document.querySelectorAll('[data-recruit-candidate]')[0].click());await sleep(420);continue;}
  await sleep(250);
}
await sleep(600);
await p.evaluate(()=>{const n=[...document.querySelectorAll('[data-node]')].find(el=>el.getBoundingClientRect().width>0);if(n)n.click();});
await sleep(900);
await p.evaluate(()=>{const x=document.querySelector('#btn-execute');if(x)x.click();});
await sleep(500);
await p.evaluate(()=>{const x=document.querySelector('[data-go]');if(x)x.click();});
await sleep(1500);
for(let i=0;i<400;i++){
  const dump=await p.evaluate(()=>{
    const gs=[...document.querySelectorAll('#tac-view svg g.tac-unit')];
    return gs.map(g=>({
      id:g.getAttribute('data-id'), cls:g.getAttribute('class'),
      core:g.querySelector('.tac-core')?getComputedStyle(g.querySelector('.tac-core')).fill:'',
      pool:g.querySelector('.tac-pool')?getComputedStyle(g.querySelector('.tac-pool')).opacity:'',
      hpFill:g.querySelector('.tac-hp-fill')?g.querySelector('.tac-hp-fill').getAttribute('width'):'',
      hpOp:g.querySelector('.tac-hp-fill')?getComputedStyle(g.querySelector('.tac-hp-fill')).opacity:''
    }));
  });
  const bad=dump.find(d=>d.cls.includes('downed'));
  if(bad){console.log(JSON.stringify(dump,null,1));break;}
  await sleep(200);
}
await b.close();
