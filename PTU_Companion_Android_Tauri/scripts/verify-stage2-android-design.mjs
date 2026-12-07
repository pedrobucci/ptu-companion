import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const [chromePath, output, prototype = fileURLToPath(new URL('../../docs/ETAPA_2_ANDROID.html', import.meta.url))] = process.argv.slice(2);
if (!chromePath || !output) throw new Error('Usage: node verify-stage2-android-design.mjs <Chrome> <capture-directory> [prototype.html]');
const profile = await mkdtemp(join(tmpdir(), 'ptu-stage2-android-design-'));
const chrome = spawn(chromePath, ['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
const closed = once(chrome,'close'); closed.catch(()=>{});
let socket;
async function until(read){for(let i=0;i<60;i++){const value=await read().catch(()=>undefined);if(value)return value;if(chrome.exitCode!==null)throw new Error('Chrome exited: '+chrome.exitCode);await delay(150)}throw new Error('Timed out waiting for Chrome')}
try {
  const port=await until(async()=>(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
  const [page]=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  const pending=new Map();let sequence=0;socket.onmessage=event=>{const m=JSON.parse(event.data);pending.get(m.id)?.(m)};
  async function call(method,params={}){const id=++sequence;try{const m=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Timeout '+method)),5000);pending.set(id,x=>{clearTimeout(timeout);resolve(x)});socket.send(JSON.stringify({id,method,params}))});if(m.error)throw Error(m.error.message);return m.result}finally{pending.delete(id)}}
  async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
  async function click(selector){const p=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center',inline:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]});await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
  await mkdir(output,{recursive:true});
  await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const url=pathToFileURL(prototype).href;
  const cases=[{width:390,height:844,name:'390x844'},{width:320,height:720,name:'320x720'},{width:412,height:915,name:'412x915'},{width:844,height:390,name:'landscape-844x390'}];
  for(const skin of ['caderno','noite']){
    await call('Page.navigate',{url});await until(()=>evaluate("document.querySelectorAll('.member').length===6"));
    if(skin==='noite')await click('[data-skin-choice=noite]');
    for(const c of cases){
      await call('Emulation.setDeviceMetricsOverride',{width:c.width,height:c.height,deviceScaleFactor:1,mobile:true,screenOrientation:c.width>c.height?{type:'landscapePrimary',angle:90}:{type:'portraitPrimary',angle:0}});
      const layout=await evaluate(`(()=>{const buttons=[...document.querySelectorAll('button')].filter(b=>b.getClientRects().length);return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,smallestButton:Math.min(...buttons.map(b=>b.getBoundingClientRect().height)),dock:document.querySelector('.dock').getBoundingClientRect().height,theme:document.documentElement.dataset.skin}})()`);
      assert.equal(layout.scrollWidth<=c.width,true,`${skin} horizontal overflow at ${c.name}`);
      assert.ok(layout.smallestButton>=48,`${skin} tap target is below 48 CSS px at ${c.name}`);
      assert.ok(await evaluate("document.querySelector('.combat-preview').getClientRects().length>0 && document.querySelector('.trainer').nextElementSibling.matches('.combat-preview')"),`${skin} should keep the same Home structure at ${c.name}`);
      const {data}=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(output,`${skin}-${c.name}.png`),Buffer.from(data,'base64'));
      if(c.name==='390x844'&&skin==='caderno'){
        assert.equal(await evaluate("document.querySelector('#hp-value').textContent"),'56 / 56');
        await click('[data-member="2"]');await until(()=>evaluate("document.querySelector('#focus-title').textContent==='Gempy'").then(ok=>ok?ok:undefined));
        assert.equal(await evaluate("document.querySelector('#hp-value').textContent"),'28 / 48');
        await evaluate("document.querySelector('#hp-minus').scrollIntoView({block:'center'})");
        await click('#hp-minus');await until(()=>evaluate("document.querySelector('#hp-value').textContent==='27 / 48'").then(ok=>ok?ok:undefined));
      }
    }
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await click('[data-dock=team]');await until(()=>evaluate("!document.querySelector('#screen-surface').hidden && document.querySelector('#screen-surface').innerText.includes('Equipe Pokémon')").then(ok=>ok?ok:undefined));
    assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true,`${skin} team screen overflow`);
    assert.ok(await evaluate("Math.min(...[...document.querySelectorAll('#screen-surface button')].map(b=>b.getBoundingClientRect().height))>=48"));
    let shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(output,`${skin}-team-390x844.png`),Buffer.from(shot.data,'base64'));
    await click('[data-roster-member="2"]');assert.equal(await evaluate("document.querySelector('[data-open-sheet]').textContent"),'Ver ficha de Gempy');
    await click('[data-open-sheet]');assert.equal(await evaluate("document.querySelector('#screen-surface h1').textContent"),'Gempy');
    await evaluate("document.querySelector('.toast').classList.remove('show')");
    await delay(250);
    shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(output,`${skin}-creature-390x844.png`),Buffer.from(shot.data,'base64'));
    await click('[data-tab=Movimentos]');assert.equal(await evaluate("document.querySelector('[role=tabpanel] h2').textContent"),'Movimentos');
    await click('[data-tab=Habilidades]');assert.equal(await evaluate("document.querySelector('[role=tabpanel] h2').textContent"),'Habilidades');
    assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true,`${skin} creature screen overflow`);
    const detailHpBefore=await evaluate('team[selected].hp');
    await evaluate("document.querySelector('#detail-minus').scrollIntoView({block:'center'})");await click('#detail-minus');await until(()=>evaluate('team[selected].hp==='+JSON.stringify(detailHpBefore-1)).then(ok=>ok?ok:undefined));
    await click('[data-back=team]');assert.equal(await evaluate("!document.querySelector('#screen-surface').hidden"),true);
    await click('[data-dock=home]');assert.equal(await evaluate("document.querySelector('#screen-surface').hidden"),true);
    await click('[data-dock=backpack]');await until(()=>evaluate("document.querySelectorAll('#screen-surface .bag-item').length===4").then(ok=>ok?ok:undefined));
    assert.equal(await evaluate("document.querySelector('#screen-surface h1').textContent"),'Mochila');
    assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true,`${skin} backpack screen overflow`);
    assert.ok(await evaluate("Math.min(...[...document.querySelectorAll('#screen-surface button')].map(b=>b.getBoundingClientRect().height))>=48"),`${skin} backpack tap target below 48 CSS px`);
    shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(output,`${skin}-backpack-390x844.png`),Buffer.from(shot.data,'base64'));
    await evaluate("(()=>{const input=document.querySelector('#bag-search');input.value='Focus';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.bag-item h2')].map(x=>x.textContent)"),['Focus Band']);
    await evaluate("(()=>{const input=document.querySelector('#bag-search');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}))})()");
    await click('.bag-item[data-item="potion"] [data-item-action="use"]');
    assert.equal(await evaluate("document.querySelector('.bag-item[data-item=potion] .bag-qty').textContent"),'2');
    await click('.bag-item[data-item="oran-berry"] [data-item-action="equip"]');
    assert.equal(await evaluate("document.querySelector('.bag-item[data-item=oran-berry] [data-item-action=equip]').getAttribute('aria-pressed')"),'true');
    await click('[data-back=home]');
    await click('[data-dock=combat]');
    assert.equal(await evaluate("document.querySelector('#screen-surface h1').textContent"),'Encontro');
    assert.equal(await evaluate("document.querySelector('.combat-note').textContent.includes('não aplica dano')"),true);
    const hpBeforeCombat=await evaluate('team[selected].hp');
    await click('[data-demo-move="1"]');
    assert.equal(await evaluate("document.querySelector('[data-demo-move=\"1\"]').getAttribute('aria-pressed')"),'true');
    await click('[data-demo-target="1"]');
    await click('[data-demo-confirm]');
    assert.equal(await evaluate("document.querySelector('.toast').textContent.includes('Sentinela')"),true);
    assert.equal(await evaluate('team[selected].hp'),hpBeforeCombat,'combat prototype must not alter HP');
    await evaluate("document.querySelector('.toast').classList.remove('show');window.scrollTo({top:0,behavior:'instant'})");
    await delay(200);
    for(const c of [{width:390,height:844,name:'390x844'},{width:320,height:720,name:'320x720'},{width:844,height:390,name:'landscape-844x390'}]){
      await call('Emulation.setDeviceMetricsOverride',{width:c.width,height:c.height,deviceScaleFactor:1,mobile:true,screenOrientation:c.width>c.height?{type:'landscapePrimary',angle:90}:{type:'portraitPrimary',angle:0}});
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,`${skin} combat overflow at ${c.name}`);
      if(c.width>c.height){const landscape=await evaluate("(()=>{const turn=document.querySelector('.turn-card').getBoundingClientRect(),dock=document.querySelector('.dock').getBoundingClientRect();return{grid:getComputedStyle(document.querySelector('#screen-surface')).display,app:document.querySelector('.app').clientWidth,turnBottom:turn.bottom,dockTop:dock.top}})()");assert.equal(landscape.grid==='grid'&&landscape.app>=700&&landscape.turnBottom<=landscape.dockTop,true,`${skin} combat should show the active turn above navigation in landscape: ${JSON.stringify(landscape)}`)}
      assert.ok(await evaluate("Math.min(...[...document.querySelectorAll('#screen-surface button')].filter(b=>b.getClientRects().length).map(b=>b.getBoundingClientRect().height))>=48"),`${skin} combat target below 48 CSS px at ${c.name}`);
      const combatShot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(output,`${skin}-combat-${c.name}.png`),Buffer.from(combatShot.data,'base64'));
    }
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await click('[data-back=home]');
    await click('#open-trainer');
    assert.equal(await evaluate("document.querySelector('#screen-surface h1').textContent"),'Trainer');
    assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true,`${skin} Trainer screen overflow`);
    assert.ok(await evaluate("Math.min(...[...document.querySelectorAll('#screen-surface button')].map(b=>b.getBoundingClientRect().height))>=48"),`${skin} Trainer tap target below 48 CSS px`);
    shot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(output,`${skin}-trainer-390x844.png`),Buffer.from(shot.data,'base64'));
    for(const c of [{width:320,height:720,name:'320x720'},{width:412,height:915,name:'412x915'},{width:844,height:390,name:'landscape-844x390'}]){
      await call('Emulation.setDeviceMetricsOverride',{width:c.width,height:c.height,deviceScaleFactor:1,mobile:true,screenOrientation:c.width>c.height?{type:'landscapePrimary',angle:90}:{type:'portraitPrimary',angle:0}});
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true,`${skin} Trainer overflow at ${c.name}`);
      assert.ok(await evaluate("Math.min(...[...document.querySelectorAll('#screen-surface button')].map(b=>b.getBoundingClientRect().height))>=48"),`${skin} Trainer tap target below 48 CSS px at ${c.name}`);
      const responsiveShot=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(output,`${skin}-trainer-${c.name}.png`),Buffer.from(responsiveShot.data,'base64'));
    }
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await click('[data-trainer-tab="Perícias"]');assert.equal(await evaluate("document.querySelector('#screen-surface .detail-card h2').textContent"),'Perícias');
    await click('[data-trainer-tab="Avanço"]');assert.equal(await evaluate("document.querySelector('#xp-value').textContent"),'24');
    await click('[data-xp-add="5"]');assert.equal(await evaluate("document.querySelector('#xp-value').textContent"),'29');
    await click('[data-trainer-hp="-1"]');assert.equal(await evaluate("document.querySelector('#trainer-hp-value').textContent"),'38 / 46');
    await click('[data-back=home]');
  }
  console.log('Alternativas visuais Android passaram em Chrome: 2 direções × 4 janelas; Home, ficha do Trainer, equipe, ficha Pokémon e mochila; combate demonstrativo em 390×844, 320×720 e 844×390, com seleção de ação/alvo sem mutar HP; sem overflow e sem alvos abaixo de 48 CSS px. Os dados são fictícios e não persistidos.');
} finally {
  socket?.close();chrome.kill();await closed.catch(()=>{});await rm(profile,{recursive:true,force:true});
}
