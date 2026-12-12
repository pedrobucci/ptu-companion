import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [browser, target, captures] = process.argv.slice(2);
const tempRoot = await realpath(tmpdir());
if(captures) await mkdir(captures,{recursive:true});
const profile = await mkdtemp(join(tempRoot, 'ptu-v21-chrome-'));
const chrome = spawn(browser, ['--headless=new', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], {stdio:'ignore'});
const closed = once(chrome,'close');

async function until(read){
  for(let attempt=0; attempt<120; attempt++){
    const value = await read().catch(() => undefined);
    if(value) return value;
    await delay(200);
  }
  throw new Error('Timed out waiting for Chrome or UI');
}
let socket;
try {
  const port = await until(async () => (await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
  const [page] = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject) => {socket.onopen=resolve; socket.onerror=reject;});
  let id = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const callback = pending.get(message.id);
    if(callback){pending.delete(message.id); callback(message);}
  };
  async function call(method,params={}){
    const current = ++id;
    const reply = await new Promise(resolve => {pending.set(current,resolve); socket.send(JSON.stringify({id:current,method,params}));});
    if(reply.error) throw new Error(reply.error.message);
    return reply.result;
  }
  async function evaluate(expression){
    const result = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const nav = () => evaluate("[...document.querySelectorAll('.mobile-bottom-nav small')].map(x=>x.textContent)");
  const click = selector => evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
  async function key(key){
    await call('Input.dispatchKeyEvent',{type:'keyDown',key,code:key});
    await call('Input.dispatchKeyEvent',{type:'keyUp',key,code:key});
  }
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
  await call('Page.navigate',{url:target});
  await until(async () => await evaluate("!!document.querySelector('.mobile-bottom-nav')")).catch(async error => {throw new Error(await evaluate("window.__PTU_STARTUP_ERROR__?.text || document.body.innerText.slice(0,300)"), {cause:error});});
  await evaluate("route('dashboard')");
  assert.deepEqual(await nav(), ['Home','Team','Combat','Backpack','All']);
  assert.equal(await evaluate("document.querySelectorAll('.mobile-team-card').length > 0"), true);
  await evaluate("window.roleFixtureGrants=JSON.stringify(trainer().gmGrants||[]);state.ui.gmOverride=true;render()");
  assert.equal(await evaluate("gmOverrideEnabled()"),false,'Android must ignore a stored Windows GM Override');
  assert.equal(await evaluate("document.querySelector('.gm-status')"),null,'Android player header must not display a GM control');
  await evaluate("openGlobalActions()");
  assert.equal(await evaluate("document.querySelector('#modal-root').textContent.includes('GM Override')"),false,'Android settings must not offer GM Override');
  assert.equal(await evaluate("document.documentElement.dataset.fieldAppearance"),'light');
  assert.ok(await evaluate("document.querySelector('.modal-close').getBoundingClientRect().width >= 48"));
  await key("Escape");
  await evaluate("document.getElementById('mobile-nav-all').focus()");
  await click("#mobile-nav-all");
  await click('#mobile-sheet [data-module-label="settings"]');
  assert.equal(await evaluate("document.activeElement.className"),"modal-close");
  assert.equal(await evaluate("document.querySelector('.pokedex-shell').inert"),true);
  await call("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"Tab",code:"Tab",modifiers:8,windowsVirtualKeyCode:9});
  await call("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",modifiers:8,windowsVirtualKeyCode:9});
  assert.equal(await evaluate("document.activeElement.closest('#modal-root')!==null && document.activeElement.className!=='modal-close'"),true);
  await key("Escape");
  assert.equal(await evaluate("document.activeElement.id"),"mobile-nav-all");
  assert.equal(await evaluate("document.querySelector('.pokedex-shell').inert"),false);
  await evaluate("closeModal();route('trainer')");
  await until(async()=>await evaluate("state.ui.screen==='trainer'"));
  assert.equal(await evaluate("document.querySelector('.trainer-page button[onclick=\"toggleGmOverride()\"]')"),null,'Android Trainer page must not offer GM Override');
  await evaluate("toggleGmOverride()");
  assert.equal(await evaluate("state.ui.gmOverride"),true,'Android role guard must not overwrite the saved setting');
  assert.equal(await evaluate("JSON.stringify(trainer().gmGrants||[])===window.roleFixtureGrants"),true,'Android role guard must preserve stored GM Grants');
  await evaluate("state.ui.gmOverride=false;route('dashboard')");
  await evaluate("openGlobalActions()");
  await click('.mobile-appearance input');
  assert.equal(await evaluate("document.documentElement.dataset.fieldAppearance"),'dark');
  await call('Page.reload');
  await until(()=>evaluate("!!document.querySelector('.mobile-bottom-nav') && document.documentElement.dataset.fieldAppearance==='dark'"));
  await evaluate("openGlobalActions()");
  await click('.mobile-appearance input');
  await evaluate("closeModal()");
  assert.equal(await evaluate("(()=>{const before=JSON.stringify(state.npcs);const archive=buildAndroidNpcJournalArchive();return archive.format==='ptu-companion-npc-journal'&&archive.version===1&&archive.sourceProfileId===String(state.activeProfileId||trainer().id)&&JSON.stringify(archive.npcs)===before&&JSON.stringify(state.npcs)===before})()"),true,'Android NPC export must include the active journal without changing it');
  await evaluate(`window.__TAURI__={app:{onBackButtonPress(handler){window.__ptuBackHandler=handler;return Promise.resolve({unregister(){window.__ptuBackHandler=null;return Promise.resolve()}})}},window:{getCurrentWindow(){return{close(){window.__ptuWindowClosed=true;return Promise.resolve()}}}}}`);
  await evaluate("route('trainer')");
  await until(async()=>await evaluate("typeof window.__ptuBackHandler==='function'"));
  await evaluate("route('rosters')");
  await until(async()=>await evaluate("state.ui.screen==='rosters'"));
  await evaluate("window.__ptuBackHandler({canGoBack:false})");
  await until(async()=>await evaluate("state.ui.screen==='trainer' && typeof window.__ptuBackHandler==='function'"));
  await evaluate("window.__ptuBackHandler({canGoBack:false})");
  await until(async()=>await evaluate("state.ui.screen==='dashboard' && window.__ptuBackHandler===null"));
  await evaluate("openGlobalActions()");
  await until(async()=>await evaluate("typeof window.__ptuBackHandler==='function'"));
  await evaluate("window.__ptuBackHandler({canGoBack:false})");
  await until(async()=>await evaluate("!document.querySelector('#modal-root .modal-backdrop') && window.__ptuBackHandler===null"));
  await click('#mobile-nav-all');
  assert.equal(await evaluate("document.querySelector('#mobile-sheet').open"), true);
  assert.equal(await evaluate("document.activeElement.classList.contains('mobile-sheet-close')"),true,'Opening All must not focus the search field');
  await until(async()=>await evaluate("typeof window.__ptuBackHandler==='function'"));
  await evaluate("window.__ptuBackHandler({canGoBack:false})");
  await until(async()=>await evaluate("!document.querySelector('#mobile-sheet').open && window.__ptuBackHandler===null"));
  await click('#mobile-nav-all');
  await evaluate("window.fixtureModuleSearch=document.querySelector('.mobile-search input');fixtureModuleSearch.focus()");
  await call('Input.insertText',{text:'po'});
  await call('Input.insertText',{text:'kédex'});
  assert.equal(await evaluate("document.activeElement===fixtureModuleSearch && fixtureModuleSearch.value==='pokédex'"),true);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('#mobile-sheet [data-module-label]:not([hidden])')].map(b=>b.dataset.moduleLabel)"), ['pokédex & rules']);
  await key('Escape');
  assert.equal(await evaluate("document.querySelector('#mobile-sheet').open"), false);
  await until(async () => await evaluate("document.activeElement.id === 'mobile-nav-all'"));
  await click('#mobile-edit-shortcuts');
  await evaluate("const form=document.querySelector('.mobile-shortcut-form'); [...form.elements.namedItem('shortcut')].forEach(x=>x.value='');form.elements.reduceMotion.checked=true;form.requestSubmit()");
  assert.deepEqual(await nav(), ['All']);
  await call('Page.reload');
  await until(async () => (await nav()).length === 1);
  assert.equal(await evaluate("document.documentElement.classList.contains('mobile-reduce-motion')"), true);
  await click('#mobile-edit-shortcuts');
  await evaluate("const config=document.querySelector('.mobile-shortcut-form'); const slots=[...config.elements.namedItem('shortcut')];slots[0].value='library';slots[3].value='trainer';config.requestSubmit()");
  assert.deepEqual(await nav(), ['Pokédex & Rules','Trainer','All']);
  await click('.mobile-team-card');
  await until(async () => await evaluate("state.ui.screen==='creature'"));
  await click('#mobile-nav-all');
  await click('#mobile-sheet [data-module-label="pokecenter"]');
  await until(async () => await evaluate("state.ui.screen==='pokecenter'"));
  await click('#mobile-nav-all');
  await click('#mobile-sheet [data-module-label="combat"]');
  await until(async () => await evaluate("state.ui.screen==='combat'"));
  await click('#mobile-nav-all');
  await click('#mobile-sheet [data-module-label="team"]');
  await until(async () => await evaluate("state.ui.screen==='rosters'"));
  const rosterPokemon = ".mobile-rosters-page .roster-grid .creature-card";
  await until(async () => await evaluate(`Boolean(document.querySelector('${rosterPokemon}'))`));
  await evaluate("const member=rosterMembers(roster().id)[0]; member.details.statusAfflictions=['Burned']; render()");
  const rosterCardLabel = await evaluate(`document.querySelector('${rosterPokemon}').getAttribute('aria-label')`);
  assert.match(rosterCardLabel, /Rosters: /);
  assert.match(rosterCardLabel, /HP \d+\/\d+, \d+ injuries, Burned/);
  await click(rosterPokemon);
  assert.equal(await evaluate(`document.querySelector('${rosterPokemon}').getAttribute('aria-pressed')`),'true');
  assert.equal(await evaluate("state.ui.screen"),'rosters');
  await call("Emulation.setDeviceMetricsOverride",{width:320,height:900,deviceScaleFactor:1,mobile:true});
  await evaluate("document.documentElement.style.fontSize='160%'");
  await evaluate(`(()=>{
    const member=rosterMembers(roster().id)[0];
    window.__filterFixtureOriginal=structuredClone(member.details);
    member.details.speciesDefinitionId="stage2-filter-fixture";
    member.details.capabilities=[{name:"Sky",capability_id:"sky",kind:"movement",value:4},{name:"Darkvision",kind:"special"}];
    member.details.abilities=["Levitate"];
    member.details.moves=[{name:"Shadow Ball",id:"shadow-ball"}];
  })()`);
  await click(".pokemon-filter-panel > summary");
  await until(()=>evaluate("document.querySelector('.pokemon-filter-panel').dataset.loaded"));
  assert.equal(await evaluate("document.querySelector('.screen-content').scrollWidth <= document.querySelector('.screen-content').clientWidth+1"),true,"Open filters must fit on a compact screen");
  const filterResult = await evaluate(`(()=>{
    const member=rosterMembers(roster().id)[0];
    const facts=pokemonFilterFacts(member);
    const form=document.querySelector(".pokemon-filter-panel form");
    for (const [field, values] of Object.entries(facts)) {
      if(values[0]) form.elements[field].value=formEventSlug(values[0]);
    }
    form.elements.capability.value="darkvision";
    form.elements.capability.dispatchEvent(new Event("change"));
    if(!form.elements.minCapability.disabled)throw Error("Non-numeric Capability must hide range");
    form.elements.capability.value="sky";
    form.elements.capability.dispatchEvent(new Event("change"));
    if(form.elements.minCapability.disabled)throw Error("Numeric Capability must show range");
    const screen=document.querySelector(".screen-content");
    if(screen.scrollWidth>screen.clientWidth+1)throw Error("Capability range must fit the compact screen");
    form.elements.minCapability.value=4;
    form.elements.maxCapability.value=4;
    form.elements.minLevel.value=member.level;
    form.elements.maxLevel.value=member.level;
    form.requestSubmit();
    return {fields:Object.keys(currentPokemonFilters()),count:filterTrainerPokemon(rosterMembers(roster().id)).length};
  })()`);
  assert.deepEqual(filterResult.fields,["type","capability","ability","move","minLevel","maxLevel","minCapability","maxCapability"]);
  assert(filterResult.count>0,"Roster member should match its combined filters");
  assert.equal(await evaluate("filterTrainerPokemon([{...rosterMembers(roster().id)[0],level:0}]).length"),0);
  assert.deepEqual(await evaluate(`[3,4,5].map(value=>{
    const p=structuredClone(rosterMembers(roster().id)[0]);
    p.details.capabilities[0].value=value;
    return filterTrainerPokemon([p]).length;
  })`),[0,1,0],"Capability range must compare the numeric value, independent of Pokémon level");
  await click('.mobile-rosters-page .selected-pokemon-actions .btn-primary');
  assert.equal(await evaluate("document.querySelector('.creature-selector-accordion').open"),true);
  assert.equal(await evaluate("document.querySelectorAll('.creature-selector-grid .creature-card').length"),await evaluate("filterTrainerPokemon(state.pokemon).length"));
  await click(".pokemon-filter-panel > summary");
  await click(".pokemon-filter-actions button[type=button]");
  await evaluate("rosterMembers(roster().id)[0].details=window.__filterFixtureOriginal; delete window.__filterFixtureOriginal; render()");
  assert.equal(await evaluate("Object.keys(currentPokemonFilters()).length"),0);
  await evaluate("document.documentElement.style.fontSize='100%'");
  await until(async () => await evaluate("state.ui.screen==='creature'"));
  assert.equal(await evaluate("document.querySelector('#creature-portrait .creature-vitals').textContent.includes('Burned')"),true);
  await click(".creature-tabs button[onclick*=moves]");
  assert.equal(await evaluate("document.querySelector('.creature-tabs [aria-pressed=true]').textContent"),'Moves');
  await click(".creature-tabs button[onclick*=abilities]");
  assert.equal(await evaluate("document.querySelector('.creature-tabs [aria-pressed=true]').textContent"),'Abilities');
  await evaluate("route('dashboard')");
  // Keep the default destinations visible so every matrix case exercises the full dock.
  await click('#mobile-edit-shortcuts');
  await click('.mobile-shortcut-form [onclick*=resetMobileShortcuts]');
  await click('.mobile-shortcut-form [type=submit]');
  await call('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});
  await evaluate("document.documentElement.style.fontSize='160%';beginPokemonBuilder()");
  await evaluate("setPokemonBuilderQuery('Sableye')");
  await until(()=>evaluate("pokemonBuilderState.rows.some(row=>row.name==='Sableye')"));
  await evaluate("selectPokemonBuilderSpecies(pokemonBuilderState.rows.find(row=>row.name==='Sableye').id)");
  await until(()=>evaluate("!!document.querySelector('.field-progression-page .builder-stat-table') && !!pokemonBuilderState.preview"));
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth+1 && document.querySelector('.screen-content').scrollWidth <= document.querySelector('.screen-content').clientWidth+1"),true,'Builder table should scroll within its own region');
  if(captures){
    await evaluate("document.querySelector('.builder-stat-table').scrollIntoView({block:'center'})");
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-builder-stats-320-text-160.png'),Buffer.from(data,'base64'));
  }
  await evaluate("setPokemonBuilderAbility(0,'')");
  await until(() => evaluate("pokemonBuilderState.preview?.selectedAbilities?.[0] === '' && !pokemonBuilderState.previewLoading"));
  const builderDraft = await evaluate("JSON.stringify(pokemonBuilderState.form)");
  await click(".builder-rule-options summary");
  for (const [selector, kind] of [
    [".builder-rule-options[open] .rule-info-button", "abilities"],
    [".builder-move-entry .rule-info-button", "moves"],
  ]) {
    const title = await evaluate(`document.querySelector(${JSON.stringify(selector)}).dataset.ruleTitle`);
    await click(selector);
    await until(() => evaluate(`document.querySelector("#modal-root .rule-reference-hero h3")?.textContent === ${JSON.stringify(title)}`));
    assert.match(await evaluate('document.querySelector("#modal-root .rule-reference-hero small").textContent'), new RegExp(kind));
    assert.match(await evaluate('document.querySelector("#modal-root .modal-content").textContent'), /EFFECT|SOURCE TEXT/);
    await click("#modal-root .modal-close");
    assert.equal(await evaluate("JSON.stringify(pokemonBuilderState.form)"), builderDraft);
  }
  await evaluate("beginTrainerProgression()");
  await until(()=>evaluate("!!document.querySelector('.field-progression-page .trainer-progress-layout')"));
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth+1 && document.querySelector('.screen-content').scrollWidth <= document.querySelector('.screen-content').clientWidth+1"),true,'Trainer progression should fit the compact layout');
  assert.equal(await evaluate("[...document.querySelectorAll('.trainer-progress-layout .progress-stat-list')].every(list=>list.scrollWidth<=list.clientWidth+1)"),true,'Trainer stat buttons should fit without horizontal scrolling');
  if(captures){
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-trainer-levelup-320-text-160.png'),Buffer.from(data,'base64'));
  }
  await evaluate("document.documentElement.style.fontSize='100%';route('dashboard')");
  await call("Emulation.setDeviceMetricsOverride",{width:320,height:700,deviceScaleFactor:1,mobile:true});
  await evaluate("document.documentElement.style.fontSize='160%'");
  for(const open of ["openGlobalActions()","openSaveTools()","openContentPackManager()"]){
    await evaluate(open);
    await until(()=>evaluate("!!document.querySelector('#modal-root [role=dialog]')"));
    const bounds=await evaluate(`(()=>{
      const card=document.querySelector("#modal-root [role=dialog]");
      const content=card.querySelector(".modal-content");
      const close=card.querySelector(".modal-close").getBoundingClientRect();
      const rect=card.getBoundingClientRect();
      content.scrollTop=content.scrollHeight;
      return {fits:rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight,
        contentFits:content.scrollWidth<=content.clientWidth+1,
        closeFits:close.left>=0&&close.right<=innerWidth&&close.top>=0&&close.bottom<=innerHeight,
        reachesEnd:content.scrollTop+content.clientHeight+1>=content.scrollHeight};
    })()`);
    assert.deepEqual(bounds,{fits:true,contentFits:true,closeFits:true,reachesEnd:true},open+" at 320 px and 160% text");
    await click("#modal-root .modal-close");
  }
  await evaluate("document.documentElement.style.fontSize='100%'");
  const viewports = [320,360,390,412,600].map(width=>({width,height:900,landscape:false}));
  viewports.push({width:900,height:412,landscape:true});
  const screens = [
    ['home','dashboard','.mobile-home'],
    ['trainer','trainer','.trainer-page .mobile-trainer-hero'],
    ['creature','creature','.creature-page .creature-header'],
    ['team','rosters','.mobile-rosters-page .roster-selector'],
    ['backpack','inventory','.field-inventory-page .inventory-layout'],
    ['quests','quests','.field-journal-page .quest-toolbar'],
    ['npcs','npcs','.field-journal-page .npc-layout'],
    ['library','library','.field-library-page .definition-toolbar'],
    ['combat','combat','.field-combat-page .form-grid'],
    ['storage','storage','.field-care-page .storage-layout'],
    ['pokecenter','pokecenter','.field-care-page .available-grid'],
    ['shop','shop','.field-care-page .shop-layout'],
    ['all','dashboard','#mobile-sheet']
  ];
  const campaign=()=>evaluate("JSON.stringify({trainer:trainer(),members:rosterMembers(roster().id)})");
  const beforeMatrix=await campaign();
  const issues=[];
  for(const {width,height,landscape} of viewports){
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true,
      screenOrientation:landscape?{type:'landscapePrimary',angle:90}:{type:'portraitPrimary',angle:0}});
    for(const textScale of [100,160]){
      await evaluate(`document.documentElement.style.fontSize='${textScale}%'`);
      for(const [screen,route,selector] of screens){
        await evaluate(`route('${route}');window.scrollTo(0,0)`);
        if(screen==='all') await click('#mobile-nav-all');
        const layout=await evaluate(`(() => {
          const el=document.querySelector(${JSON.stringify(selector)});
          const dock=document.querySelector('.mobile-bottom-nav');
          const content=document.querySelector('.screen-content');
          const viewport=document.documentElement.clientWidth;
          const bounds=el.getBoundingClientRect(), dockBounds=dock.getBoundingClientRect();
          const rosterActions=document.querySelector('.mobile-rosters-page .page-heading > .row-gap');
          const shopPresets=document.querySelector('.field-care-page .shop-presets');
          const actions=[...document.querySelectorAll(${JSON.stringify(screen==='all'
            ? '#mobile-sheet :is(input,button)' : '.mobile-bottom-nav button')})].filter(node=>node.offsetHeight);
          const wrapsWholeWords=[...dock.querySelectorAll('small')].every(label=>{
            if(label.textContent.includes(' ')) return true;
            const text=document.createRange();
            text.selectNodeContents(label);
            return text.getClientRects().length===1;
          });
          return {viewport,documentWidth:document.documentElement.scrollWidth,wrapsWholeWords,
            screenWidth:content.scrollWidth,contentWidth:content.clientWidth,left:bounds.left,right:bounds.right,
            actionHeight:Math.min(...actions.map(node=>node.offsetHeight)),
            dialogFits:el.tagName!=='DIALOG'||(el.open&&bounds.top>=-1&&bounds.bottom<=innerHeight+1),
            rosterActionsFit:!rosterActions||rosterActions.scrollWidth<=rosterActions.clientWidth+1,
            shopPresetsFit:!shopPresets||shopPresets.scrollWidth<=shopPresets.clientWidth+1,
            dockSpace:parseFloat(getComputedStyle(content).paddingBottom),dockHeight:dockBounds.height};
        })()`);
        const name=`${screen}-${width}x${height}-text-${textScale}`;
        if(layout.viewport!==width || layout.documentWidth>width+1 || layout.screenWidth>layout.contentWidth+1 ||
          layout.left< -1 || layout.right>width+1 || layout.actionHeight<48 || !layout.dialogFits ||
          layout.dockHeight>layout.dockSpace || !layout.wrapsWholeWords || !layout.rosterActionsFit || !layout.shopPresetsFit) issues.push({name,...layout});
        if(captures){
          const {data}=await call('Page.captureScreenshot',{format:'png'});
          await writeFile(join(captures,'android-'+name+'.png'),Buffer.from(data,'base64'));
        }
        if(screen==='all'){
          await key('Escape');
          await until(()=>evaluate("document.activeElement.id==='mobile-nav-all'"));
        }
      }
    }
  }
  assert.deepEqual(issues,[],'Responsive layout at default and amplified text');
  assert.equal(await campaign(),beforeMatrix,'Responsive navigation preserves trainer and roster data');
  await evaluate("document.documentElement.style.removeProperty('font-size')");

  await call('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:2,mobile:true});
  await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  await evaluate(`(() => {
    const accessible = {id:'sableye',name:'Sableye',anchor:{q:0,r:0}};
    window.fixtureSnapshot = {
      v:1,sessionId:'mobile-map',revision:'A'.repeat(43),canMove:true,
      player:{name:'Fixture',unitId:'sableye'},
      encounter:{id:'amber',name:'Amber station',units:[accessible],
        combat:{round:1,format:'league',phase:'pokemon',order:[{unitId:'sableye'}],turnIndex:0,positions:{sableye:{q:-1,r:0}}},
        map:{staggerAxis:'y',tileWidth:64,tileHeight:64,hexSideLength:32,layers:[
          {visible:true,visualElevation:2,tiles:[{q:-1,r:0,gid:1,elevation:0},{q:0,r:0,gid:1},{q:1,r:0,gid:1,elevation:4}]},
          {visible:true,visualElevation:3,tiles:[{q:1,r:0,gid:1,slowTerrain:true}]},
          {visible:false,tiles:[{q:2,r:0,gid:2},{q:-1,r:0,gid:1,slowTerrain:true}]}
        ]}
      }
    };
    window.__TAURI__={core:{Channel:class{},async invoke(command,args){
      if(command==='subscribe_tactical_lan'){
        window.lanEvent=args.events;
        return {sessionId:'mobile-map'};
      }
      if(command==='tactical_lan_local_network_access') return {status:'allowed'};
      if(command==='get_tactical_lan_snapshot') return structuredClone(window.fixtureSnapshot);
      if(command==='send_tactical_lan_move'){
        window.sentLanMove=args.command;
        (window.sentLanMoves??=[]).push(args.command);
        if(args.command.payload.mode==='Swim' && window.sentLanMoves.length===2) throw Error('socket interrupted');
      }
      if(command==='send_tactical_lan_attack'){
        (window.sentLanAttacks??=[]).push(args.command);
        if([1,4].includes(window.sentLanAttacks.length)) throw Error('socket interrupted');
      }
    }}};
    route('tactical-lan');
  })()`);
  await until(()=>evaluate('!!window.lanEvent?.onmessage && lanEncounter.watching'));
  await evaluate("window.lanEvent.onmessage({type:'SnapshotAvailable'})");
  await until(()=>evaluate("!!document.querySelector('#lan-map')?.redrawLanMap && !!document.querySelector('#lan-move-form')"));
  assert.equal(await evaluate("!!document.querySelector('#lan-move-mode')"),false);
  assert.match(await evaluate("document.querySelector('#lan-move-form button').textContent"),/Request Overland move/);
  assert.match(await evaluate("document.body.innerText"),/Round 1 · Pokémon turns/);
  assert.equal(await evaluate("lanEncounter.mapScene.cells.size"),3);
  assert.deepEqual(await evaluate("[...lanEncounter.mapScene.cells.values()].map(cell=>[cell.elevation,cell.slowTerrain])"),[[0,false],[2,false],[4,true]]);
  assert.equal(await evaluate("lanEncounter.mapScene.units[0].x"),-64);
  const slowMarker=await evaluate(`(() => {
    const canvas=document.querySelector('#lan-map'),{width,height}=canvas.getBoundingClientRect();
    const {x,y,scale}=lanEncounter.camera;
    const cell=lanEncounter.mapScene.cells.get('1,0');
    const [dx,dy]=lanEncounter.mapScene.corners[0];
    const ratio=Math.min(devicePixelRatio,2);
    const px=(width/2+(cell.x+dx*.6-x)*scale)*ratio;
    const py=(height/2+(cell.y+dy*.6-y)*scale)*ratio;
    return Array.from(canvas.getContext('2d').getImageData(Math.floor(px),Math.floor(py),1,1).data);
  })()`);
  assert.deepEqual(slowMarker,[255,218,137,255]);
  await evaluate("document.querySelector('#lan-map').scrollIntoView({block:'center'})");
  const tapPoint=await evaluate(`(() => {
    const {left,top,width,height}=document.querySelector('#lan-map').getBoundingClientRect();
    return {x:left+width/2+64*lanEncounter.camera.scale,y:top+height/2};
  })()`);
  await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[tapPoint]});
  await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.deepEqual(await evaluate("[Number(document.querySelector('#lan-q').value),Number(document.querySelector('#lan-r').value)]"),[1,0]);
  assert.equal(await evaluate("window.sentLanMove"),undefined);
  const before=await evaluate("lanEncounter.camera.scale");
  const left={x:tapPoint.x-50,y:tapPoint.y,id:0};
  const right={x:tapPoint.x-10,y:tapPoint.y,id:1};
  await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[left,right]});
  await call('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...left,x:left.x-20},{...right,x:right.x+20}]});
  await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.ok(await evaluate("lanEncounter.camera.scale")>before);
  assert.equal(await evaluate("Number(document.querySelector('#lan-q').value)"),1);
  await evaluate("document.querySelector('[data-zoom=reset]').click()");
  assert.equal(await evaluate("lanEncounter.camera.scale"),before);
  await evaluate("window.lanEvent.onmessage({type:'SnapshotAvailable'})");
  await until(()=>evaluate("!lanEncounter.busy && !!document.querySelector('#lan-move-form')"));
  assert.equal(await evaluate("Number(document.querySelector('#lan-q').value)"),1);
  if(captures){
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-map-390.png'),Buffer.from(data,'base64'));
  }
  await call('Emulation.setDeviceMetricsOverride',{width:900,height:412,deviceScaleFactor:1,mobile:true,
    screenOrientation:{type:'landscapePrimary',angle:90}});
  await until(()=>evaluate("document.querySelector('#lan-map').width===Math.round(document.querySelector('#lan-map').getBoundingClientRect().width*devicePixelRatio)"));
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.mobile-lan-layout')).gridTemplateColumns.split(' ').length"),2);
  if(captures){
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-map-landscape.png'),Buffer.from(data,'base64'));
  }
  await evaluate("document.querySelector('#lan-move-form').requestSubmit()");
  await until(()=>evaluate("!!window.sentLanMove"));
  assert.deepEqual(await evaluate("window.sentLanMove.payload"),{unitId:'sableye',mode:'Overland',destination:{q:1,r:0,altitude:0}});
  assert.equal(await evaluate("lanEncounter.snapshot.encounter.combat.positions.sableye.q"),-1);
  await evaluate(`(() => {
    window.fixtureSnapshot.encounter.combat.positions.sableye={q:1,r:0};
    window.fixtureSnapshot.canMove=false;
    window.lanEvent.onmessage({v:1,type:'Ack',outcome:'accepted',commandId:window.sentLanMove.commandId});
  })()`);
  await until(()=>evaluate("lanEncounter.snapshot.encounter.combat.positions.sableye.q===1"));
  assert.equal(await evaluate("!!document.querySelector('#lan-move-form')"),false);
  console.log('Android LAN map: touch destination, pinch, fit, refresh, landscape, layered Slow Terrain, host submission and authoritative position passed.');

  assert.equal(await evaluate("!!document.querySelector('#lan-attack-form')"),false,'legacy host without canAttack');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:2,mobile:true,
    screenOrientation:{type:'portraitPrimary',angle:0}});
  await evaluate(`(() => {
    fixtureSnapshot.canAttack=true;
    fixtureSnapshot.viewDigest='B'.repeat(43);
    fixtureSnapshot.encounter.units.push(
      {id:'aron',name:'Aron',anchor:{q:0,r:0}},
      {id:'reserve',name:'Reserve unit',anchor:{q:-1,r:0}}
    );
    fixtureSnapshot.encounter.combat.positions.aron={q:0,r:0};
    window.lanEvent.onmessage({type:'SnapshotAvailable'});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && !!document.querySelector('#lan-attack-form')"));
  assert.equal(await evaluate("!!document.querySelector('#lan-attack-weapon')"),false);
  assert.deepEqual(await evaluate("[...document.querySelector('#lan-attack-target').options].map(option=>option.value)"),['','aron']);
  await evaluate(`(() => {
    const target=document.querySelector('#lan-attack-target');
    target.value='aron';
    target.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('#lan-attack-move').focus();
  })()`);
  await call('Input.insertText',{text:'Shadow '});
  await evaluate("window.lanEvent.onmessage({type:'SnapshotAvailable'})");
  await until(()=>evaluate("!lanEncounter.busy && document.activeElement.id==='lan-attack-move'"));
  await call('Input.insertText',{text:'Punch'});
  assert.equal(await evaluate("document.querySelector('#lan-attack-move').value"),'Shadow Punch');
  assert.equal(await evaluate("document.querySelector('#lan-attack-target').value"),'aron');
  if(captures){
    await evaluate("document.querySelector('#lan-attack-form').scrollIntoView({block:'center'})");
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-attack-declare.png'),Buffer.from(data,'base64'));
  }
  await evaluate("document.querySelector('#lan-attack-form').requestSubmit()");
  await until(()=>evaluate("lanEncounter.attack.error"));
  const declaration=await evaluate('window.sentLanAttacks[0]');
  assert.match(declaration.commandId,/^[a-f0-9]{32}$/);
  assert.deepEqual(declaration,{v:1,type:'DeclareAction',sessionId:'mobile-map',commandId:declaration.commandId,
    expectedRevision:'A'.repeat(43),payload:{unitId:'sableye',targetId:'aron',moveId:'shadow-punch'}});
  await click('[onclick="sendPendingLanAttack()"]');
  await until(()=>evaluate("window.sentLanAttacks.length===2 && !lanEncounter.attack.sending"));
  await evaluate(`(() => {
    delete fixtureSnapshot.canAttack;
    window.lanEvent.onmessage({type:'Offline'});
  })()`);
  await until(()=>evaluate('lanEncounter.watching && !lanEncounter.live'));
  await evaluate("window.lanEvent.onmessage({type:'SnapshotAvailable'})");
  await until(()=>evaluate("window.sentLanAttacks.length===3 && !lanEncounter.attack.sending"));
  assert.deepEqual(await evaluate('window.sentLanAttacks'),[declaration,declaration,declaration]);
  await evaluate(`(() => {
    const commandId=window.sentLanAttacks[0].commandId;
    const reply={v:1,type:'ActionQueued',commandId};
    fixtureSnapshot.lastAttack={targetId:'aron',moveId:'shadow-punch',reply};
    window.lanEvent.onmessage(reply);
  })()`);
  assert.match(await evaluate("document.body.innerText"),/Attack declared\. Waiting for the GM/);
  assert.equal(await evaluate("lanEncounter.moveReply.commandId"),await evaluate('window.sentLanMove.commandId'));
  await evaluate(`(() => {
    const reply={...fixtureSnapshot.lastAttack.reply,type:'Ack',outcome:'accepted'};
    fixtureSnapshot.lastAttack.reply=reply;
    fixtureSnapshot.encounter.combat.lastAttackResult={actorId:'sableye',targetId:'aron',moveId:'shadow-punch',outcome:'hit',damage:13};
    window.lanEvent.onmessage({v:1,type:'ViewDelta',sessionId:fixtureSnapshot.sessionId,
      baseView:'B'.repeat(43),view:'C'.repeat(43),revision:'D'.repeat(43),sequence:1,
      changes:{combat:fixtureSnapshot.encounter.combat,canAttack:false,lastAttack:fixtureSnapshot.lastAttack}});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && document.body.innerText.includes('Damage 13')"));
  assert.match(await evaluate("document.body.innerText"),/Sableye → Aron · shadow-punch · hit · Damage 13/);
  assert.match(await evaluate("document.body.innerText"),/The GM resolved the attack/);
  assert.equal(await evaluate("lanEncounter.snapshot.viewDigest"),'C'.repeat(43));
  assert.equal(await evaluate("!!document.querySelector('#lan-attack-form')"),false);
  if(captures){
    await evaluate("[...document.querySelectorAll('[role=status]')].find(node=>node.textContent.includes('Damage 13')).scrollIntoView({block:'center'})");
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-attack-result.png'),Buffer.from(data,'base64'));
  }
  console.log('Android LAN attack: old host compatibility, public target selection, focused typing across refresh, same-ID manual retry/reconnect, queue and GM result passed.');

  await evaluate(`(() => {
    const snapshot=fixtureSnapshot;
    snapshot.viewDigest='E'.repeat(43);
    snapshot.revision='F'.repeat(43);
    snapshot.canMove=true;
    snapshot.moveModes=['Overland','Swim','Mixed'];
    snapshot.encounter.combat.positions.sableye={q:-1,r:0};
    const [ground,decoration,hidden]=snapshot.encounter.map.layers;
    ground.tiles[0].terrainType='underwater';
    ground.tiles[2].terrainType='underwater';
    decoration.tiles.push({q:-1,r:0,gid:1,elevation:0,terrainType:'regular'});
    hidden.tiles.push({q:1,r:0,gid:1,terrainType:'regular'},{q:0,r:0,gid:1,terrainType:'underwater'});
    window.lanEvent.onmessage({type:'SnapshotAvailable'});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && !!document.querySelector('#lan-move-mode')"));
  assert.deepEqual(await evaluate("[...document.querySelector('#lan-move-mode').options].map(option=>option.value)"),['Overland','Swim','Mixed']);
  assert.ok(await evaluate("document.querySelector('#lan-move-mode').getBoundingClientRect().height")>=48);
  assert.deepEqual(await evaluate("[...lanEncounter.mapScene.cells.values()].map(cell=>[cell.terrainType,cell.elevation,cell.slowTerrain])"),
    [['regular',0,false],[null,2,false],['underwater',4,true]]);
  assert.match(await evaluate("document.querySelector('.mobile-lan-board').textContent"),/Two blue stripes mark Deep Water/);
  const waterMarker=await evaluate(`(() => {
    const canvas=document.querySelector('#lan-map'),{width,height}=canvas.getBoundingClientRect();
    const {x,y,scale}=lanEncounter.camera;
    const cell=lanEncounter.mapScene.cells.get('1,0');
    const ratio=Math.min(devicePixelRatio,2);
    const px=(width/2+(cell.x-x)*scale)*ratio;
    const py=(height/2+(cell.y-y)*scale-Math.min(7,lanEncounter.mapScene.halfW*scale*.22)*.42)*ratio;
    return Array.from(canvas.getContext('2d').getImageData(Math.floor(px),Math.floor(py),1,1).data);
  })()`);
  assert.deepEqual(waterMarker,[124,233,255,255]);
  if(captures){
    await evaluate("document.querySelector('#lan-map').scrollIntoView({block:'center'})");
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-deep-water.png'),Buffer.from(data,'base64'));
  }
  await evaluate(`(() => {
    const form=document.querySelector('#lan-move-form');
    form.elements.q.value='1';
    form.elements.mode.value='Swim';
    form.elements.mode.dispatchEvent(new Event('input',{bubbles:true}));
    window.lanEvent.onmessage({type:'SnapshotAvailable'});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && document.querySelector('#lan-move-mode')?.value==='Swim'"));
  if(captures){
    await evaluate("document.querySelector('#lan-move-mode').scrollIntoView({block:'center'})");
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-swim.png'),Buffer.from(data,'base64'));
  }
  await evaluate("document.querySelector('#lan-move-form').requestSubmit()");
  await until(()=>evaluate("lanEncounter.moveError && !lanEncounter.sendingMove"));
  const swim=await evaluate("window.sentLanMoves[1]");
  assert.deepEqual(swim,{v:1,type:'MoveIntent',sessionId:'mobile-map',commandId:swim.commandId,expectedRevision:'F'.repeat(43),
    payload:{unitId:'sableye',mode:'Swim',destination:{q:1,r:0,altitude:0}}});
  assert.equal(await evaluate("lanEncounter.snapshot.encounter.combat.positions.sableye.q"),-1);
  await click('[onclick="sendPendingLanMove()"]');
  await until(()=>evaluate("window.sentLanMoves.length===3 && !lanEncounter.sendingMove"));
  await evaluate("window.lanEvent.onmessage({type:'Offline'})");
  await until(()=>evaluate('lanEncounter.watching && !lanEncounter.live'));
  await evaluate("window.lanEvent.onmessage({type:'SnapshotAvailable'})");
  await until(()=>evaluate("window.sentLanMoves.length===4 && !lanEncounter.busy && !lanEncounter.sendingMove"));
  assert.deepEqual(await evaluate("window.sentLanMoves.slice(1)"),[swim,swim,swim]);
  await evaluate(`(() => {
    const reply={v:1,type:'MoveQueued',commandId:window.sentLanMove.commandId};
    const lastMove={mode:'Swim',reply};
    fixtureSnapshot.lastMove=lastMove;
    window.lanEvent.onmessage({v:1,type:'ViewDelta',sessionId:'mobile-map',baseView:'E'.repeat(43),
      view:'G'.repeat(43),revision:'H'.repeat(43),sequence:1,changes:{lastMove}});
  })()`);
  assert.match(await evaluate("document.body.innerText"),/Swim move sent/);
  await evaluate(`(() => {
    const lastMove={mode:'Swim',reply:{v:1,type:'Ack',outcome:'accepted',commandId:window.sentLanMove.commandId}};
    fixtureSnapshot.lastMove=lastMove;
    window.lanEvent.onmessage({v:1,type:'ViewDelta',sessionId:'mobile-map',baseView:'G'.repeat(43),
      view:'I'.repeat(43),revision:'J'.repeat(43),sequence:2,changes:{lastMove}});
  })()`);
  assert.match(await evaluate("document.body.innerText"),/Swim move approved/);
  await evaluate(`(() => {
    const form=document.querySelector('#lan-move-form');
    form.elements.q.value='1';
    form.elements.mode.value='Mixed';
    form.requestSubmit();
  })()`);
  await until(()=>evaluate("window.sentLanMoves.length===5 && !lanEncounter.sendingMove"));
  assert.deepEqual(await evaluate("window.sentLanMove.payload"),{unitId:'sableye',mode:'Mixed',destination:{q:1,r:0,altitude:0}});
  await evaluate(`(() => {
    window.lanEvent.onmessage({v:1,type:'Ack',outcome:'rejected',commandId:window.sentLanMove.commandId});
    delete fixtureSnapshot.moveModes;
    delete fixtureSnapshot.lastMove;
    window.lanEvent.onmessage({type:'SnapshotAvailable'});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && !document.querySelector('#lan-move-mode') && !!document.querySelector('#lan-move-form')"));
  assert.match(await evaluate("document.querySelector('#lan-move-form button').textContent"),/Request Overland move/);
  console.log('Android LAN Swim: Deep Water shading with visible layer precedence, legacy Overland fallback, Swim retry with the same ID, mode receipts and Mixed payload passed.');

  await evaluate(`(() => {
    fixtureSnapshot.canAttack=true;
    fixtureSnapshot.armedAttacks=true;
    fixtureSnapshot.viewDigest='K'.repeat(43);
    fixtureSnapshot.revision='L'.repeat(43);
    window.lanEvent.onmessage({type:'SnapshotAvailable'});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && !!document.querySelector('#lan-attack-weapon')"));
  const enterMove=move=>evaluate(`(() => {
    const input=document.querySelector('#lan-attack-move');
    input.value=${JSON.stringify(move)};
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const weaponState=()=>evaluate(`(() => {
    const input=document.querySelector('#lan-attack-weapon');
    return [input.parentElement.hidden,input.disabled,input.checked];
  })()`);
  await enterMove('Shadow Sneak');
  assert.deepEqual(await weaponState(),[false,false,false]);
  await click('#lan-attack-weapon');
  assert.deepEqual(await weaponState(),[false,false,true]);
  await enterMove('Solar Beam');
  assert.deepEqual(await weaponState(),[true,true,false]);
  await enterMove('Shadow Punch');
  await click('#lan-attack-weapon');
  await evaluate("window.lanEvent.onmessage({type:'SnapshotAvailable'})");
  await until(()=>evaluate("!lanEncounter.busy && document.querySelector('#lan-attack-weapon')?.checked"));
  await evaluate("document.querySelector('#lan-attack-form').requestSubmit()");
  await until(()=>evaluate("lanEncounter.attack.error && !lanEncounter.attack.sending"));
  const armed=await evaluate("window.sentLanAttacks[3]");
  assert.deepEqual(armed,{v:1,type:'DeclareAction',sessionId:'mobile-map',commandId:armed.commandId,
    expectedRevision:'L'.repeat(43),payload:{unitId:'sableye',targetId:'aron',moveId:'shadow-punch',weaponAttack:true}});
  await click('[onclick="sendPendingLanAttack()"]');
  await until(()=>evaluate("window.sentLanAttacks.length===5 && !lanEncounter.attack.sending"));
  assert.deepEqual(await evaluate("window.sentLanAttacks[4]"),armed);

  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate(`(() => {
    fixtureSnapshot.encounter.combat.positions.sableye={q:1,r:0};
    const visualEffect={v:1,id:'attack-opaqueshadow',recipe:'shadow-arms',phase:'strike',
      origin:{unitId:'sableye',q:-1,r:0},target:{unitId:'aron',q:0,r:0},hands:2};
    fixtureSnapshot.encounter.combat.lastAttackResult={actorId:'sableye',targetId:'aron',
      moveId:'shadow-punch',outcome:'hit',damage:13,visualEffect};
    const lastAttack={targetId:'aron',moveId:'shadow-punch',
      reply:{v:1,type:'Ack',outcome:'accepted',commandId:window.sentLanAttacks[3].commandId}};
    fixtureSnapshot.lastAttack=lastAttack;
    window.lanEvent.onmessage({v:1,type:'ViewDelta',sessionId:'mobile-map',baseView:'K'.repeat(43),
      view:'M'.repeat(43),revision:'N'.repeat(43),sequence:1,changes:{canAttack:false,combat:fixtureSnapshot.encounter.combat,lastAttack}});
    window.readEffectPixel=(x,y)=>{
      const canvas=document.querySelector('#lan-map-effect');
      const rect=canvas.getBoundingClientRect();
      const ratio=Math.min(devicePixelRatio,2);
      return canvas.getContext('2d').getImageData(Math.floor(x*ratio),Math.floor(y*ratio),1,1).data[3];
    };
    const {x,y,scale}=lanEncounter.camera;
    const rect=document.querySelector('#lan-map-effect').getBoundingClientRect();
    window.effectMid={x:rect.width/2+(-32-x)*scale,y:rect.height/2-y*scale};
  })()`);
  assert.match(await evaluate("document.body.innerText"),/Shadow Arms \(2 hands\)/);
  const marks=await evaluate("[readEffectPixel(effectMid.x,effectMid.y-5),readEffectPixel(effectMid.x,effectMid.y),readEffectPixel(effectMid.x,effectMid.y+5)]");
  assert.ok(marks[0]>0 && marks[1]===0 && marks[2]>0,'two static strokes at the frozen hexes');
  assert.equal(await evaluate("lanVisualFrame===undefined"),true,'reduced motion schedules no drawing frames');
  if(captures){
    await evaluate("document.querySelector('#lan-map').scrollIntoView({block:'center'})");
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-shadow-arms.png'),Buffer.from(data,'base64'));
  }
  const started=await evaluate("lanVisualPlayback.active.started");
  await until(()=>evaluate("readEffectPixel(effectMid.x,effectMid.y-5)===0"));
  await evaluate("window.lanEvent.onmessage({type:'SnapshotAvailable'})");
  await until(()=>evaluate("!lanEncounter.busy"));
  assert.equal(await evaluate("lanVisualPlayback.active.started"),started);
  assert.equal(await evaluate("readEffectPixel(effectMid.x,effectMid.y-5)"),0);
  assert.deepEqual(await evaluate(`['hidden-unit','unknown-hex','bad-version'].map(scenario=>{
    const encounter=structuredClone(fixtureSnapshot.encounter);
    const result=encounter.combat.lastAttackResult, cue=result.visualEffect;
    if(scenario==='hidden-unit') encounter.units=encounter.units.filter(unit=>unit.id!==result.targetId);
    if(scenario==='unknown-hex') cue.target.q=99;
    if(scenario==='bad-version') cue.v=2;
    return lanMapScene(encounter).visualEffect;
  })`),[null,null,null]);

  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await evaluate(`(() => {
    localStorage.setItem(mobilePreferenceKey(),JSON.stringify({...mobilePreferences(),reduceMotion:false}));
    const result=fixtureSnapshot.encounter.combat.lastAttackResult;
    result.moveId='solar-beam';
    result.visualEffect={v:1,id:'attack-opaquesolar',recipe:'solar-beam',phase:'sunny',
      origin:{unitId:'sableye',q:-1,r:0},target:{unitId:'aron',q:0,r:0}};
    window.lanEvent.onmessage({type:'SnapshotAvailable'});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && lanVisualPlayback.active?.cue.phase==='sunny' && lanVisualFrame!==undefined"));
  await until(()=>evaluate("readEffectPixel(effectMid.x,effectMid.y)>0"));
  await until(()=>evaluate("lanVisualFrame===undefined && readEffectPixel(effectMid.x,effectMid.y)===0"));
  console.log('Android LAN Shadow Arms and Solar Beam: old host, explicit weapon declaration, retry, frozen public cues, two-hand reduced motion, visibility and resync deduplication passed.');

  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate(`(() => {
    fixtureSnapshot.canAttack=true;
    fixtureSnapshot.viewDigest='P'.repeat(43);
    delete fixtureSnapshot.encounter.combat.lastAttackResult;
    window.lanEvent.onmessage({type:'SnapshotAvailable'});
  })()`);
  await until(()=>evaluate("!lanEncounter.busy && !!document.querySelector('#lan-attack-move')"));
  await evaluate(`(() => {
    const field=document.querySelector('#lan-attack-move');
    field.focus();
    field.setSelectionRange(1,3);
    const combat=fixtureSnapshot.encounter.combat;
    const charge=(unitId,q,r=0)=>({v:1,recipe:'solar-beam',phase:'charge',origin:{unitId,q,r}});
    combat.solarBeamCharges=[charge('sableye',1),charge('aron',0),charge('hidden-unit',-1),charge('reserve',99)];
    window.lanEvent.onmessage({v:1,type:'ViewDelta',sessionId:'mobile-map',baseView:'P'.repeat(43),
      view:'Q'.repeat(43),revision:'R'.repeat(43),sequence:1,changes:{combat}});
    window.chargePixel=q=>{
      const canvas=document.querySelector('#lan-map-effect');
      const rect=canvas.getBoundingClientRect();
      const {x,y,scale}=lanEncounter.camera;
      const {halfW,halfH}=lanEncounter.mapScene;
      const radius=Math.max(5,Math.min(15,halfW*scale*.42,halfH*scale*.42))+4;
      return readEffectPixel(rect.width/2+(q*64-x)*scale,rect.height/2-y*scale-radius);
    };
  })()`);
  await until(()=>evaluate("document.activeElement.id==='lan-attack-move' && document.activeElement.selectionStart===1 && document.activeElement.selectionEnd===3"));
  assert.deepEqual(await evaluate("lanEncounter.mapScene.solarBeamCharges.map(charge=>charge.unitId)"),['sableye','aron']);
  assert.match(await evaluate("document.querySelector('.mobile-lan-board').textContent"),/Solar Beam charging · Sableye, Aron/);
  assert.ok(await evaluate("chargePixel(1)>0 && chargePixel(0)>0 && chargePixel(-1)===0 && lanVisualFrame===undefined"));
  if(captures){
    await evaluate("document.querySelector('#lan-map').scrollIntoView({block:'center'})");
    const {data}=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(captures,'android-lan-solar-beam-charging.png'),Buffer.from(data,'base64'));
  }
  await evaluate(`(() => {
    const combat=fixtureSnapshot.encounter.combat;
    combat.solarBeamCharges=combat.solarBeamCharges.filter(charge=>charge.origin.unitId==='aron');
    combat.lastAttackResult={actorId:'sableye',targetId:'aron',moveId:'solar-beam',outcome:'hit',damage:9,
      visualEffect:{v:1,id:'attack-charge-release',recipe:'solar-beam',phase:'release',
        origin:{unitId:'sableye',q:1,r:0},target:{unitId:'aron',q:0,r:0}}};
    window.lanEvent.onmessage({v:1,type:'ViewDelta',sessionId:'mobile-map',baseView:'Q'.repeat(43),
      view:'S'.repeat(43),revision:'T'.repeat(43),sequence:2,changes:{combat}});
  })()`);
  assert.deepEqual(await evaluate("lanEncounter.mapScene.solarBeamCharges.map(charge=>charge.unitId)"),['aron']);
  assert.ok(await evaluate("chargePixel(1)===0 && chargePixel(0)>0 && readEffectPixel(effectMid.x+64*lanEncounter.camera.scale,effectMid.y)>0"));
  await until(()=>evaluate("readEffectPixel(effectMid.x+64*lanEncounter.camera.scale,effectMid.y)===0"));
  assert.ok(await evaluate("chargePixel(0)>0"),'finishing the release keeps the other preparation');
  await evaluate(`(() => {
    const {encounter}=fixtureSnapshot;
    encounter.units=encounter.units.filter(unit=>unit.id!=='aron');
    delete encounter.combat.positions.aron;
    delete encounter.combat.solarBeamCharges;
    window.lanEvent.onmessage({v:1,type:'ViewDelta',sessionId:'mobile-map',baseView:'S'.repeat(43),
      view:'U'.repeat(43),revision:'V'.repeat(43),sequence:3,changes:{combat:encounter.combat,units:encounter.units}});
  })()`);
  assert.equal(await evaluate("lanEncounter.mapScene.solarBeamCharges.length"),0);
  assert.equal(await evaluate("chargePixel(0)"),0);
  assert.doesNotMatch(await evaluate("document.querySelector('.mobile-lan-board').textContent"),/Solar Beam charging/);
  console.log('Android Solar Beam charge: authorized static marks, focus, coexistence with release, independent expiry, and recall cleanup passed.');

  assert.equal(await evaluate('!window.__PTU_STARTUP_ERROR__'), true);
  console.log(`Android v2.1 Chrome: Back returns to the previous screen, dismisses app dialogs and mobile sheets; ${screens.length * viewports.length * 2} layouts (${screens.length} screens, ${viewports.length} viewports, text 100% and 160%), dock clearance, All search and focus, shortcut persistence, tabs and roster status passed. Back uses a mocked Tauri event; native device behavior remains unverified.`);
}finally{
  socket?.close();
  chrome.kill();
  await closed;
  const resolved=await realpath(profile);
  if(dirname(resolved)===tempRoot && basename(resolved).startsWith('ptu-v21-chrome-')){
    await rm(resolved,{recursive:true,maxRetries:8,retryDelay:100});
  }
}
