import puppeteer from 'puppeteer-core';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
const p=await b.newPage();
await p.setViewport({width:412,height:915,deviceScaleFactor:1});
p.on('console',m=>{ if(m.type()==='error') console.log('PAGE ERR',m.text()); });
p.on('pageerror',e=>console.log('PAGE EXC',e.message));
await p.goto('http://127.0.0.1:8131/index.html',{waitUntil:'load'});
await p.evaluate(()=>localStorage.clear());
await p.reload({waitUntil:'load'});
await sleep(700);
await p.evaluate(()=>document.querySelector('#btn-start-action').click());
await sleep(500);
for(let i=0;i<120;i++){
  const st=await p.evaluate(()=>({d:document.querySelectorAll('[data-difficulty]').length,c:document.querySelectorAll('[data-recruit-candidate]').length,m:!!document.querySelector('.modal'),a:[...document.querySelectorAll('.screen')].find(el=>el.classList.contains('active'))?.id}));
  if(st.a==='screen-home'&&!st.m)break;
  if(st.d){await p.evaluate(()=>document.querySelectorAll('[data-difficulty]')[0].click());await sleep(600);continue;}
  if(st.c){await p.evaluate(()=>document.querySelectorAll('[data-recruit-candidate]')[0].click());await sleep(420);continue;}
  await sleep(250);
}
await sleep(600);
await p.evaluate(()=>{const n=[...document.querySelectorAll('[data-node]')].find(el=>el.getBoundingClientRect().width>0);if(n)n.click();});
await sleep(900);
await p.evaluate(()=>{const x=document.querySelector('#btn-execute');if(x)x.click();});
await sleep(500);
await p.evaluate(()=>{const x=document.querySelector('[data-go]');if(x)x.click();});
await sleep(1200);
// 采样单位 transform
const sample=async()=>await p.evaluate(()=>{
  const gs=[...document.querySelectorAll('#tac-view svg g')].filter(g=>g.style.transform);
  return gs.map(g=>g.style.transform).slice(0,12);
});
for(let i=0;i<46;i++){
  const row = await p.evaluate(()=>{
    const gs=[...document.querySelectorAll('#tac-view svg g')].filter(g=>g.style.transform);
    const pos = gs.map(g=>{
      const m=/translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(g.style.transform);
      return m ? Math.round(+m[1])+','+Math.round(+m[2]) : '?';
    }).slice(0,4);
    const lines=document.querySelectorAll('.tac-intent').length;
    const sub=[...document.querySelectorAll('.tac-intent')].map(t=>t.textContent).join('/').slice(0,26);
    return {pos, lines, sub};
  });
  console.log(i, row.pos.join(' | '), 'L'+row.lines, row.sub);
  await sleep(700);
}
await b.close();
