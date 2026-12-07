function emptyLanAttack(){
  return {targetId:'',moveId:'',weaponAttack:false,pending:null,reply:null,sending:false,retryOnSync:false,error:''};
}

const lanEncounter={
  attack:emptyLanAttack(),
  sheetOpen:false,pokemonSheetOpen:false,sharedPokemonId:'',sharingSheet:false,sheetReview:null,sheetKind:'',sheetMessage:'',sheetError:false,
  busy:false,initialized:false,access:'checking',accessPending:false,connection:null,snapshot:null,error:'',draft:'',
  recovery:false,live:false,terminal:false,watching:false,retry:null,delay:1000,refreshPending:false,viewSequence:null,
  sendingMove:false,moveInFlight:null,moveReply:null,moveError:'',moveMode:'Overland',mapScene:null,camera:null,destination:null
};
let lanWatchCommands=Promise.resolve();

document.addEventListener('visibilitychange',()=>{
  if(lanScreenVisible() && lanEncounter.initialized) refreshLanAccess();
  syncLanEncounter();
});

function lanAccessPanel(view){
  if(view.access==='allowed' || !view.initialized) return '';
  const blocked=view.access==='blocked';
  const prompt=view.access==='prompt';
  const message=view.access==='unavailable'
    ? 'Could not check local network permission.'
    : 'Allow local network access to find the table, pair with the GM and reconnect.';
  const action=blocked?'settings':prompt?'request':'check';
  const label=blocked?'Open Android app settings':prompt?'Allow local network access':'Check access again';
  return `<section class="mobile-lan-panel" aria-label="Local network access">
    <p role="status">${message}</p>
    <button type="button" class="mobile-primary" onclick="refreshLanAccess('${action}')" ${view.accessPending?'disabled':''}>${label}</button>
    ${blocked?`<button type="button" class="mobile-link" onclick="refreshLanAccess()" ${view.accessPending?'disabled':''}>Check access again</button>`:''}
  </section>`;
}

async function refreshLanAccess(action='check'){
  const view=lanEncounter;
  if(view.accessPending) return;
  const before=view.access;
  view.accessPending=true;
  if(action!=='check') redrawLanEncounter();
  try {
    const result=await window.__TAURI__.core.invoke('tactical_lan_local_network_access',{action});
    view.access=['allowed','prompt','blocked'].includes(result?.status)?result.status:'unavailable';
  } catch {
    view.access='unavailable';
  } finally {
    view.accessPending=false;
    if(view.access!=='allowed'){
      window.cancelLanDiscovery?.();
      clearTimeout(view.retry);
      view.retry=null;
      view.live=false;
      setLanWatch(false);
    }
    if(before!==view.access || action!=='check') redrawLanEncounter();
  }
}

function lanPermissionRequired(error){
  if(!String(error?.message??error).includes('LAN_PERMISSION_REQUIRED')) return false;
  refreshLanAccess();
  return true;
}

function lanEncounterScreen(){
  const view=lanEncounter;
  const notice=view.error?`<p role="alert" class="mobile-lan-error">${esc(view.error)}</p>`:'';
  const canAccess=view.access==='allowed';
  const pending=view.busy||!view.initialized||!canAccess?'disabled':'';
  if(!window.__TAURI__?.core?.invoke || !window.__TAURI__.core.Channel){
    return '<div class="mobile-home mobile-lan"><h1>LAN encounter</h1><p>Pairing is available in the Android app.</p></div>';
  }
  const snapshot=view.snapshot;
  const encounter=snapshot?.encounter;
  const names=new Map((encounter?.units??[]).map(unit=>[unit.id,unit.name]));
  const combat=encounter?.combat;
  const leaguePhase=combat?.format==='league'?{'trainer-declare':'Trainer declarations','trainer-resolve':'Trainer actions',pokemon:'Pokémon turns'}[combat.phase]:null;
  const status=view.initialized && !canAccess?'LAN access paused':view.terminal?'Reconnect requires a new pairing':view.live && !view.error
    ? (snapshot?'Live':'Waiting for the first snapshot')
    : (snapshot?'Offline · last received snapshot':'Connecting to the GM');
  return `<div class="mobile-home mobile-lan">
    <h1>LAN encounter</h1>
    ${notice}
    ${lanAccessPanel(view)}
    ${canAccess && !view.connection?window.lanDiscoveryPanel?.()??'':''}
    ${view.connection?`
      <section class="mobile-lan-panel" aria-label="Encounter state">
        <h2>${esc(encounter?.name??'Connected to the GM')}</h2>
        <p>${status}${snapshot?` · Player ${esc(snapshot.player.name)}`:''}</p>
        <div class="mobile-lan-layout">
          ${view.mapScene?`<section class="mobile-lan-board" aria-label="Tactical map">
            <div class="mobile-lan-map-frame">
              <canvas id="lan-map" aria-label="Map of visible hexes. Unit positions and destination controls follow."></canvas>
              <canvas id="lan-map-effect" aria-hidden="true"></canvas>
            </div>
            <div id="lan-map-tools">
              <button type="button" class="mobile-link" data-zoom="out" aria-label="Zoom out">−</button>
              <button type="button" class="mobile-link" data-zoom="in" aria-label="Zoom in">+</button>
              <button type="button" class="mobile-link" data-zoom="reset">Fit map</button>
            </div>
            ${view.mapScene.hasDeepWater?'<small>Two blue stripes mark Deep Water.</small>':''}
            ${view.mapScene.solarBeamCharges.length?`<small>Solar Beam charging · ${view.mapScene.solarBeamCharges
              .map(charge=>esc(names.get(charge.unitId))).join(', ')}</small>`:''}
          </section>`:''}
          <div class="mobile-lan-turn">
            ${combat?`<p>Round ${esc(combat.round??'')}${leaguePhase?' · '+leaguePhase:''}${combat.turnIndex===null?' · Waiting for the GM':` · ${esc(names.get(combat.order[combat.turnIndex]?.unitId)??'Combatant')}'s turn`}</p>`:''}
            ${lanMoveControls(view)}
            ${lanAttackControls(view,names)}
            ${combat?`<details><summary>Initiative</summary>
                <ol>${combat.order.map((row,index)=>`<li ${index===combat.turnIndex?'aria-current="step"':''}>${esc(names.get(row.unitId)??'Combatant')}</li>`).join('')}</ol>
              </details>`:''}
            ${encounter?.units.length?`<details><summary>Visible units</summary><ul>${encounter.units.map(unit=>{
              const position=combat?.positions[unit.id]??unit.anchor;
              return `<li>${esc(unit.name)} · ${esc(position.q)}, ${esc(position.r)}</li>`;
            }).join('')}</ul></details>`:''}
          </div>
        </div>
        ${lanTrainerSharePanel(view)}
        ${lanPokemonSharePanel(view)}
        <div class="mobile-sheet-actions">
          <button type="button" class="mobile-primary" onclick="refreshLanEncounter()" ${view.terminal?'disabled':pending}>Refresh encounter</button>
          <button type="button" class="mobile-link" onclick="disconnectLanEncounter()" ${view.busy?'disabled':''}>Disconnect</button>
        </div>
      </section>
      ${canAccess?window.lanDiscoveryPanel?.()??'':''}`:`
      ${view.recovery?'<button type="button" class="mobile-link" onclick="disconnectLanEncounter()">Clear saved pairing</button>':`
      ${!view.initialized||canAccess?`<form class="mobile-lan-panel" onsubmit="event.preventDefault();pairLanEncounter(this)">
        <p>Scan the GM invitation or paste the pairing details. Then confirm the certificate fingerprint with the GM.</p>
        <button id="lan-pair-scan" type="button" class="mobile-link" onclick="scanLanInvitation()" ${pending}>Scan invitation QR</button>
        <label for="lan-pair-details">Pairing details</label>
        <textarea id="lan-pair-details" name="details" rows="5" maxlength="2048" autocomplete="off" spellcheck="false" required ${pending}>${esc(view.draft)}</textarea>
        <button type="submit" class="mobile-primary" ${pending}>${!view.initialized?'Checking for a saved session…':view.busy?'Pairing…':'Pair with GM'}</button>
      </form>`:''}`}`}
  </div>`;
}

function lanTrainerShareData(){
  const t=trainer();
  const {maxHp}=trainerDerived(t);
  return {
    kind:'trainer',name:String(t.name??'').trim(),title:String(t.title??'').trim(),level:Number(t.level),
    stats:Object.fromEntries(TRAINER_STAT_KEYS.map(name=>[name,Number(t.stats?.[name])])),
    skills:TRAINER_SKILLS.map(name=>({name,rank:rankValue(name)})),
    currentHp:Number(t.details?.currentHp??maxHp),maxHp
  };
}

function lanTrainerSharePanel(view){
  if(typeof trainer!=='function') return '';
  const available=view.access==='allowed' && view.live && !view.terminal && !view.sharingSheet;
  const {name,title,level,stats,skills,currentHp,maxHp}=lanTrainerShareData();
  return `<details class="mobile-lan-share-sheet" ${view.sheetOpen?'open':''} ontoggle="if(this.isConnected)lanEncounter.sheetOpen=this.open">
    <summary>Share Trainer sheet with the GM</summary>
    <p>${esc(name)} · Level ${esc(level)}${title?' · '+esc(title):''} · HP ${esc(currentHp)}/${esc(maxHp)}</p>
    <p>The GM receives a copy with your base stats and skill ranks. You can withdraw it while paired.</p>
    <ul>${Object.entries(stats).map(([key,value])=>`<li>${lanSheetStatLabels[key]} · ${esc(value)}</li>`).join('')}
    ${skills.map(skill=>`<li>${esc(skill.name)} · ${esc(skill.rank)}</li>`).join('')}</ul>
    <div class="mobile-sheet-actions">
      <button id="share-lan-trainer" type="button" class="mobile-primary" onclick="sendLanTrainerSheet(false)" ${available?'':'disabled'}>Review this sheet</button>
      <button id="withdraw-lan-trainer" type="button" class="mobile-link" onclick="sendLanTrainerSheet(true)" ${available?'':'disabled'}>Withdraw shared sheet</button>
    </div>
    ${lanSheetReviewPanel(view,'trainer',available)}
    ${view.sheetKind==='trainer' && view.sheetMessage?`<p role="${view.sheetError?'alert':'status'}">${esc(view.sheetMessage)}</p>`:''}
  </details>`;
}

const lanSheetStatLabels={hp:'HP stat',attack:'Attack',defense:'Defense',spAttack:'Sp. Attack',spDefense:'Sp. Defense',speed:'Speed'};

function lanSelectedPokemon(){
  return (state.pokemon??[]).find(row=>row.id===lanEncounter.sharedPokemonId);
}

function lanPokemonShareData(p){
  const permanent=p.details?.finalStats;
  const stat=(name,key=name)=>{
    const value=permanent?.[key]??permanent?.[name];
    return Number.isInteger(value)?value:null;
  };
  return {
    kind:'pokemon',name:String(p.name??'').trim(),species:String(p.species??'').trim(),
    level:Number(p.level),types:(p.types??[]).map(type=>String(type).trim()),
    stats:{hp:stat('hp'),attack:stat('attack'),defense:stat('defense'),
      spAttack:stat('spAttack','special_attack'),spDefense:stat('spDefense','special_defense'),speed:stat('speed')},
    currentHp:Number(p.hp),maxHp:Number(p.maxHp)
  };
}

function selectLanSharePokemon(value){
  if(lanEncounter.sharingSheet) return;
  lanEncounter.sharedPokemonId=value;
  if(lanEncounter.sheetReview?.kind==='pokemon') lanEncounter.sheetReview=null;
  if(lanEncounter.sheetKind==='pokemon') lanEncounter.sheetMessage='';
  redrawLanEncounter();
}

function lanPokemonSharePanel(view){
  const available=view.access==='allowed' && view.live && !view.terminal && !view.sharingSheet;
  const selected=lanSelectedPokemon();
  const sheet=selected?lanPokemonShareData(selected):null;
  return `<details class="mobile-lan-share-sheet" ${view.pokemonSheetOpen?'open':''} ontoggle="if(this.isConnected)lanEncounter.pokemonSheetOpen=this.open">
    <summary>Share Pokémon sheets with the GM</summary>
    <label>Pokémon <select id="lan-share-pokemon" onchange="selectLanSharePokemon(this.value)" ${view.sharingSheet?'disabled':''}>
      <option value="">Choose a Pokémon</option>
      ${(state.pokemon??[]).map(p=>`<option value="${esc(p.id)}" ${p===selected?'selected':''}>${esc(p.name)} · ${esc(p.species)} · Lv. ${esc(p.level)}</option>`).join('')}
    </select></label>
    ${sheet?`<p>${esc(sheet.species)} · Level ${esc(sheet.level)} · HP ${esc(sheet.currentHp)}/${esc(sheet.maxHp)}</p>
      ${sheet.types.length?`<p>${sheet.types.map(esc).join(' · ')}</p>`:''}
      <ul>${Object.entries(sheet.stats).map(([key,value])=>`<li>${lanSheetStatLabels[key]} · ${esc(value??'—')}</li>`).join('')}</ul>`:''}
    <div class="mobile-sheet-actions">
      <button id="share-lan-pokemon" type="button" class="mobile-primary" onclick="sendLanPokemonSheet('share')" ${available&&sheet?'':'disabled'}>Review this Pokémon</button>
      <button type="button" class="mobile-link" onclick="sendLanPokemonSheet('withdraw')" ${available&&sheet?'':'disabled'}>Withdraw this Pokémon</button>
      <button type="button" class="mobile-link" onclick="sendLanPokemonSheet('clear')" ${available?'':'disabled'}>Withdraw all Pokémon sheets</button>
    </div>
    ${lanSheetReviewPanel(view,'pokemon',available)}
    ${view.sheetKind==='pokemon' && view.sheetMessage?`<p role="${view.sheetError?'alert':'status'}">${esc(view.sheetMessage)}</p>`:''}
  </details>`;
}

function lanSheetReviewFields(proposed,shared){
  if(!proposed || !shared || proposed.kind!==shared.kind) return [];
  const rows=[
    ['name','Name',[proposed.name],[shared.name]],
    ['level','Level',[proposed.level],[shared.level]],
    ['health','HP',[proposed.currentHp,proposed.maxHp],[shared.currentHp,shared.maxHp]]
  ];
  if(proposed.kind==='trainer'){
    rows.push(['title','Title',[proposed.title],[shared.title]],['skills','Skill ranks',proposed.skills,shared.skills]);
  } else {
    rows.push(['species','Species and types',[proposed.species,...proposed.types],[shared.species,...shared.types]]);
  }
  for(const [key,label] of Object.entries(lanSheetStatLabels)){
    if(Object.hasOwn(proposed.stats,key) && Object.hasOwn(shared.stats,key)){
      rows.push([key,label,[proposed.stats[key]],[shared.stats[key]]]);
    }
  }
  return rows.filter(([, ,left,right])=>JSON.stringify(left)!==JSON.stringify(right));
}

function formatLanSheetField(key,values){
  if(key==='health') return values.join(' / ');
  if(key==='skills') return values.map(row=>row.name+' '+row.rank).join(', ');
  return values.map(value=>value??'—').join(' · ')||'—';
}

function lanSheetReviewPanel(view,kind,available){
  const review=view.sheetReview;
  if(!review || review.kind!==kind || review.profile!==state.activeProfileId) return '';
  const {submission,current,legacy,choices,pending}=review;
  const fields=lanSheetReviewFields(submission.sheet,current?.sheet);
  const withdraw=submission.sheet===null;
  return `<section class="mobile-lan-panel" aria-label="Review shared copy">
    <h3>${withdraw?'Confirm withdrawal':'Review shared copy'}</h3>
    ${legacy?'<p>This host supports direct sharing. Confirm using the values shown above.</p>':
      withdraw? `<p>${submission.characterId===null
        ? 'Shared Pokémon copies to withdraw · '+current.sheetCount
        : current.sheet?'Withdraw the shared copy of '+esc(current.sheet.name)+'?':'There is no shared copy to withdraw.'}</p>`:
      fields.length? `<p>Compare the values below. Keep a shared value by selecting it.</p>
        ${fields.map(([key,label,local,host])=>`<fieldset class="mobile-lan-share-field"><legend>${label}</legend>
          <p>On this device · ${esc(formatLanSheetField(key,local))}</p>
          <label><input type="checkbox" ${choices.has(key)?'checked':''} ${!available||pending?'disabled':''}
            onchange="selectLanSharedSheetValue('${key}',this.checked)"> Keep shared · ${esc(formatLanSheetField(key,host))}</label>
        </fieldset>`).join('')}`:
        `<p>${current.sheet?'The shared copy already matches.':'This is the first shared copy.'}</p>`}
    <div class="mobile-sheet-actions">
      <button id="lan-confirm-sheet" type="button" class="mobile-primary" onclick="confirmLanSheetReview()" ${available?'':'disabled'}>${pending?'Retry confirmation':withdraw?'Confirm withdrawal':'Confirm shared copy'}</button>
      <button type="button" class="mobile-link" onclick="cancelLanSheetReview()" ${view.sharingSheet?'disabled':''}>Cancel review</button>
    </div>
  </section>`;
}

function selectLanSharedSheetValue(key,selected){
  const review=lanEncounter.sheetReview;
  if(!review || review.pending || lanEncounter.sharingSheet) return;
  if(!lanSheetReviewFields(review.submission.sheet,review.current?.sheet).some(([field])=>field===key)) return;
  if(selected) review.choices.add(key);
  else review.choices.delete(key);
}

function reconciledLanSheet(review){
  const {submission,current,choices}=review;
  if(!submission.sheet || !current?.sheet || !choices.size) return submission.sheet;
  const sheet={...submission.sheet,stats:{...submission.sheet.stats}};
  const shared=current.sheet;
  for(const key of choices){
    if(key==='health') Object.assign(sheet,{currentHp:shared.currentHp,maxHp:shared.maxHp});
    else if(key==='species') Object.assign(sheet,{species:shared.species,types:shared.types});
    else if(Object.hasOwn(lanSheetStatLabels,key)) sheet.stats[key]=shared.stats[key];
    else sheet[key]=shared[key];
  }
  return sheet;
}

function cancelLanSheetReview(){
  if(lanEncounter.sharingSheet) return;
  lanEncounter.sheetReview=null;
  lanEncounter.sheetMessage='';
  lanEncounter.sheetError=false;
  redrawLanEncounter();
}

function sendLanTrainerSheet(withdraw){
  return beginLanSheetReview({v:1,sheet:withdraw?null:lanTrainerShareData()},'trainer');
}

function sendLanPokemonSheet(action){
  const p=lanSelectedPokemon();
  if(action!=='clear' && !p) return;
  const characterId=action==='clear'?null:JSON.stringify([state.activeProfileId,p.id]);
  return beginLanSheetReview({v:1,characterId,sheet:action==='share'?lanPokemonShareData(p):null},'pokemon');
}

function validLanSheetReview(value,submission){
  if(value?.v!==1 || typeof value.revision!=='string' || !/^[0-9a-f]{32}$/.test(value.revision)) return false;
  const {sheet,receivedAt,sheetCount}=value;
  if(submission.characterId===null){
    return sheet===null && receivedAt===null && Number.isInteger(sheetCount) && sheetCount>=0 && sheetCount<=30;
  }
  if(sheet===null) return receivedAt===null;
  if(!sheet || typeof receivedAt!=='string' || typeof sheet.name!=='string' ||
     ![sheet.level,sheet.currentHp,sheet.maxHp].every(Number.isInteger) ||
     !sheet.stats || typeof sheet.stats!=='object' || Array.isArray(sheet.stats) ||
     Object.values(sheet.stats).some(stat=>stat!==null && !Number.isInteger(stat))) return false;
  if(Object.hasOwn(submission,'characterId')){
    return sheet.kind==='pokemon' && typeof sheet.species==='string' && Array.isArray(sheet.types) &&
      sheet.types.every(type=>typeof type==='string');
  }
  return sheet.kind==='trainer' && typeof sheet.title==='string' && Array.isArray(sheet.skills) &&
    sheet.skills.every(skill=>typeof skill?.name==='string' && Number.isInteger(skill.rank));
}

function sendLanSheetRequest(submission){
  return window.__TAURI__.core.invoke('share_tactical_lan_sheet',{submission});
}

async function beginLanSheetReview(submission,kind){
  const view=lanEncounter,connection=view.connection,profile=state.activeProfileId;
  if(!connection || view.access!=='allowed' || !view.live || view.terminal || view.sharingSheet) return;
  view.sharingSheet=true;
  view.sheetReview=null;
  view.sheetKind=kind;
  if(kind==='trainer') view.sheetOpen=true;
  else view.pokemonSheetOpen=true;
  view.sheetError=false;
  view.sheetMessage='Loading the shared copy…';
  redrawLanEncounter();
  try {
    const read={v:1,operation:'review'};
    if(Object.hasOwn(submission,'characterId')) read.characterId=submission.characterId;
    const current=await sendLanSheetRequest(read);
    if(!validLanSheetReview(current,submission)) throw new Error('Invalid review response.');
    if(view.connection===connection){
      view.sheetReview={kind,profile,submission,current,choices:new Set()};
      view.sheetMessage='';
    }
  } catch(error) {
    if(view.connection===connection){
      if(String(error?.message??error).includes('Tactical LAN host returned HTTP 404.')){
        view.sheetReview={kind,profile,submission,legacy:true,choices:new Set()};
        view.sheetMessage='';
      }else{
        view.sheetError=true;
        view.sheetMessage='Could not load the shared copy. Reconnect and try again.';
        lanPermissionRequired(error);
      }
    }
  } finally {
    if(view.connection===connection){
      view.sharingSheet=false;
      redrawLanEncounter();
      if(view.sheetReview && lanScreenVisible()) document.getElementById?.('lan-confirm-sheet')?.focus({preventScroll:true});
    }
  }
}

async function confirmLanSheetReview(){
  const view=lanEncounter,connection=view.connection,review=view.sheetReview;
  if(!connection || !review || review.profile!==state.activeProfileId ||
     view.access!=='allowed' || !view.live || view.terminal || view.sharingSheet) return;
  const {submission,kind,legacy}=review;
  const withdraw=submission.sheet===null;
  if(!review.pending){
    const batch={...submission,sheet:reconciledLanSheet(review)};
    const commandId=legacy?null:Array.from(window.crypto.getRandomValues(new Uint8Array(16)),
      byte=>byte.toString(16).padStart(2,'0')).join('');
    review.pending=legacy?batch:{...batch,expectedRevision:review.current.revision,commandId};
  }
  const pending=review.pending;
  view.sharingSheet=true;
  view.sheetError=false;
  view.sheetMessage=withdraw?'Withdrawing sheet…':'Sharing sheet…';
  redrawLanEncounter();
  try {
    const receipt=await sendLanSheetRequest(pending);
    if(view.connection!==connection) return;
    if(!legacy && receipt?.v===1 && receipt.commandId===pending.commandId && receipt.outcome==='conflict' &&
        validLanSheetReview(receipt.current,submission)){
      Object.assign(review,{current:receipt.current,choices:new Set(),pending:null});
      view.sheetMessage='The shared copy changed while you were reviewing it. Compare the latest values and confirm again.';
      return;
    }
    if(receipt?.v!==1 || (!legacy && (receipt.outcome!=='applied' || receipt.commandId!==pending.commandId)) ||
        (withdraw?receipt.receivedAt!==null:typeof receipt.receivedAt!=='string')){
      throw new Error('No valid host receipt.');
    }
    view.sheetReview=null;
    view.sheetMessage=withdraw
      ? (submission.characterId===null?'All shared Pokémon sheets were withdrawn.':'The GM’s shared copy was withdrawn.')
      : (kind==='trainer'?'Trainer sheet shared with the GM.':'Pokémon sheet shared with the GM.');
  } catch(error) {
    if(view.connection===connection){
      view.sheetError=true;
      view.sheetMessage='The host did not confirm the change. Retry this confirmation or cancel to review it again.';
      lanPermissionRequired(error);
    }
  } finally {
    if(view.connection===connection){
      view.sharingSheet=false;
      redrawLanEncounter();
    }
  }
}

const lanMoveModeLabels={Overland:'Overland',Swim:'Swim',Mixed:'Mixed (Overland + Swim)'};
const isLanMoveMode=mode=>typeof mode==='string' && Object.hasOwn(lanMoveModeLabels,mode);

function lanMoveModes(snapshot){
  return !Array.isArray(snapshot?.moveModes)?['Overland']:[...new Set(snapshot.moveModes.filter(isLanMoveMode))];
}

function lanMoveControls(view){
  const reply=view.moveReply;
  const snapshot=view.snapshot;
  const lastMove=snapshot?.lastMove;
  const modes=lanMoveModes(snapshot);
  const mode=modes.includes(view.moveMode)?view.moveMode:modes[0];
  const recentMode=view.moveInFlight?.payload.mode??(lastMove?.reply?.commandId===reply?.commandId?lastMove?.mode:null);
  const move=recentMode==='Swim'?'Swim move':recentMode==='Mixed'?'Mixed move':'Move';
  const message=view.moveError || (view.moveInFlight?'Awaiting host receipt…'
    :reply?.type==='MoveQueued'?`${move} sent. Waiting for the GM.`
    :reply?.outcome==='accepted'?`${move} approved.`
    :reply?.error==='STALE_REVISION'?'The encounter changed. Review the latest position before trying again.'
    :reply?.outcome==='rejected'?'The move was rejected.':'');
  const unit=snapshot?.encounter.units.find(row=>row.id===snapshot.player.unitId);
  const position=unit && (snapshot.encounter.combat?.positions[unit.id]??unit.anchor);
  const q=view.destination?.q??position?.q;
  const r=view.destination?.r??position?.r;
  const canSend=view.access==='allowed' && view.live && !view.terminal && !view.busy;
  return `
    ${message?`<p role="status">${esc(message)}</p>`:''}
    ${canSend && view.moveInFlight && view.moveError && !view.sendingMove
      ?'<button type="button" class="mobile-link" onclick="sendPendingLanMove()">Retry move request</button>':''}
    ${canSend && snapshot?.canMove && position && mode && !view.moveInFlight && reply?.type!=='MoveQueued'?`
      <form id="lan-move-form" class="mobile-lan-move" oninput="updateLanDestination(this)" onsubmit="event.preventDefault();requestLanMove(this)">
        ${view.mapScene?'<p>Tap a hex or enter its coordinates to choose a destination.</p>':''}
        <div class="mobile-lan-coordinates">
          <label>Destination Q <input id="lan-q" name="q" type="number" step="1" value="${esc(q)}" required></label>
          <label>Destination R <input id="lan-r" name="r" type="number" step="1" value="${esc(r)}" required></label>
        </div>
        ${modes.length>1?`<label for="lan-move-mode">Movement mode</label>
          <select id="lan-move-mode" name="mode">${modes.map(value=>`<option value="${value}" ${value===mode?'selected':''}>${lanMoveModeLabels[value]}</option>`).join('')}</select>`:''}
        <button type="submit" class="mobile-primary">Request ${modes.length>1?'move':mode+' move'}</button>
      </form>`:''}`;
}

function updateLanDestination(form){
  const {q,r,mode}=form.elements;
  if(mode) lanEncounter.moveMode=mode.value;
  lanEncounter.destination={q:q.value,r:r.value,cell:{q:q.valueAsNumber,r:r.valueAsNumber}};
  document.getElementById('lan-map')?.redrawLanMap?.();
}

function receiveLanMoveReply(reply){
  const view=lanEncounter;
  if(!reply || reply.v!==1 || typeof reply.commandId!=='string' ||
    !(reply.type==='MoveQueued' || (reply.type==='Ack' && ['accepted','rejected'].includes(reply.outcome)))) return;
  if(view.moveInFlight && view.moveInFlight.commandId!==reply.commandId) return;
  if(view.moveReply?.type==='Ack' && view.moveReply.commandId===reply.commandId && reply.type==='MoveQueued') return;
  view.moveInFlight=null;
  view.moveReply=reply;
  if(reply.type==='Ack' && reply.outcome==='accepted') view.destination=null;
  view.moveError='';
}

function requestLanMove(form){
  const view=lanEncounter;
  const snapshot=view.snapshot;
  if(view.access!=='allowed' || !view.live || view.terminal || view.busy || !snapshot?.canMove || !snapshot.player.unitId || view.moveInFlight ||
    view.moveReply?.type==='MoveQueued') return;
  const modes=lanMoveModes(snapshot),mode=form.elements.mode?.value??modes[0];
  if(!modes.includes(mode)) return;
  const q=form.elements.q.valueAsNumber;
  const r=form.elements.r.valueAsNumber;
  if(![q,r].every(value=>Number.isInteger(value) && value>=-2147483648 && value<=2147483647)) return;
  const commandId=Array.from(window.crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  view.moveInFlight={
    v:1,type:'MoveIntent',sessionId:snapshot.sessionId,expectedRevision:snapshot.revision,commandId,
    payload:{unitId:snapshot.player.unitId,mode,destination:{q,r,altitude:0}}
  };
  view.moveReply=null;
  return sendPendingLanMove();
}

async function sendPendingLanMove(){
  const view=lanEncounter;
  const command=view.moveInFlight;
  if(!command || command.sessionId!==view.connection?.sessionId || view.access!=='allowed' || !view.live || view.terminal || view.sendingMove) return;
  view.sendingMove=true;
  view.moveError='';
  redrawLanEncounter();
  try {
    await window.__TAURI__.core.invoke('send_tactical_lan_move',{command});
  } catch(error) {
    if(!lanPermissionRequired(error) && view.moveInFlight===command) view.moveError='Awaiting a host receipt. Retry after reconnecting.';
  } finally {
    view.sendingMove=false;
    redrawLanEncounter();
  }
}

const lanAttackMoveId=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const normalizeLanAttackMove=value=>value.trim().toLowerCase().replace(/\s+/g,'-');
const lanCanChooseShadowArms=(snapshot,moveId)=>snapshot?.armedAttacks===true &&
  ['shadow-punch','shadow-sneak'].includes(moveId);
const lanAttackTargets=snapshot=>{
  const positions=snapshot?.encounter.combat?.positions??{};
  return (snapshot?.encounter.units??[]).filter(unit=>unit.id!==snapshot.player.unitId && Object.hasOwn(positions,unit.id));
};
const lanCanSendAttack=view=>view.access==='allowed' && view.live && !view.terminal && !view.busy;

function lanAttackControls(view,names){
  const {snapshot,attack}=view;
  const {reply,pending,sending,error}=attack;
  const result=snapshot?.encounter.combat?.lastAttackResult;
  const weaponChoice=lanCanChooseShadowArms(snapshot,normalizeLanAttackMove(attack.moveId));
  const effect=view.mapScene?.visualEffect;
  const weaponDetail=effect?.recipe==='shadow-arms'?` · Shadow Arms (${effect.hands} ${effect.hands===1?'hand':'hands'})`:'';
  const actor=names.get(result?.actorId),target=names.get(result?.targetId);
  const publicResult=actor && target && typeof result.moveId==='string' && lanAttackMoveId.test(result.moveId) &&
    ['hit','miss','blocked'].includes(result.outcome) && Number.isInteger(result.damage) && result.damage>=0
    ? `<p role="status">${esc(actor)} → ${esc(target)} · ${esc(result.moveId)} · ${esc(result.outcome)} · Damage ${esc(result.damage)}${weaponDetail}</p>`
    : '';
  const status=error || (pending?'Awaiting host receipt…'
    :reply?.type==='ActionQueued'?'Attack declared. Waiting for the GM.'
    :reply?.outcome==='accepted'?'The GM resolved the attack.'
    :reply?.error==='STALE_REVISION'?'The encounter changed. Review the latest state before declaring again.'
    :reply?.outcome==='rejected'?'The attack declaration was rejected.':'');
  const targets=lanAttackTargets(snapshot);
  const form=snapshot?.canAttack===true && names.has(snapshot.player.unitId) && targets.length
    ? `<form id="lan-attack-form" class="mobile-lan-move" oninput="rememberLanAttack(this)" onsubmit="event.preventDefault();requestLanAttack(this)">
        <label for="lan-attack-target">Attack target</label>
        <select id="lan-attack-target" name="targetId" required>
          <option value="">Choose a visible unit</option>
          ${targets.map(unit=>`<option value="${esc(unit.id)}" ${unit.id===attack.targetId?'selected':''}>${esc(unit.name)}</option>`).join('')}
        </select>
        <label for="lan-attack-move">Move</label>
        <input id="lan-attack-move" name="moveId" value="${esc(attack.moveId)}" placeholder="e.g. Shadow Punch" maxlength="128" autocomplete="off" required>
        ${snapshot.armedAttacks===true?`<label for="lan-attack-weapon" class="mobile-lan-weapon-option" ${weaponChoice?'':'hidden'}>
          <input type="checkbox" id="lan-attack-weapon" name="weaponAttack" ${weaponChoice && attack.weaponAttack?'checked':''} ${weaponChoice?'':'disabled'}>
          Use Shadow Arms as a weapon attack
        </label>`:''}
        <button type="submit" class="mobile-primary" ${!lanCanSendAttack(view)||pending||reply?.type==='ActionQueued'?'disabled':''}>Declare attack</button>
      </form>`
    : '';
  return publicResult+(status?`<p role="status">${esc(status)}</p>`:'')+
    (pending && !sending && lanCanSendAttack(view)?'<button type="button" class="mobile-link" onclick="sendPendingLanAttack()">Retry same declaration</button>':'')+form;
}

function rememberLanAttack(form){
  const {attack,snapshot}=lanEncounter;
  attack.targetId=form.elements.targetId.value;
  attack.moveId=form.elements.moveId.value;
  const weapon=form.elements.weaponAttack;
  if(weapon){
    const available=lanCanChooseShadowArms(snapshot,normalizeLanAttackMove(attack.moveId));
    weapon.disabled=!available;
    weapon.parentElement.hidden=!available;
    if(!available) weapon.checked=false;
  }
  attack.weaponAttack=weapon?.checked===true;
}

function requestLanAttack(form){
  const view=lanEncounter,{snapshot,attack}=view;
  if(!lanCanSendAttack(view) || snapshot?.canAttack!==true || attack.pending || attack.reply?.type==='ActionQueued') return;
  const unitId=snapshot.player.unitId;
  if(!snapshot.encounter.units.some(unit=>unit.id===unitId)) return;
  rememberLanAttack(form);
  const targetId=attack.targetId,moveId=normalizeLanAttackMove(attack.moveId);
  if(!lanAttackTargets(snapshot).some(unit=>unit.id===targetId) || moveId.length>128 || !lanAttackMoveId.test(moveId)){
    attack.error='Choose a visible target on the map and enter a Move such as Shadow Punch.';
    redrawLanEncounter();
    return;
  }
  const commandId=Array.from(window.crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  attack.pending={v:1,type:'DeclareAction',sessionId:snapshot.sessionId,expectedRevision:snapshot.revision,commandId,
    payload:{unitId,targetId,moveId,...(attack.weaponAttack?{weaponAttack:true}:{})}};
  attack.reply=null;
  return sendPendingLanAttack();
}

function receiveLanAttackReply(reply){
  const attack=lanEncounter.attack;
  if(!reply || reply.v!==1 || typeof reply.commandId!=='string' ||
    !(reply.type==='ActionQueued' || (reply.type==='Ack' && ['accepted','rejected'].includes(reply.outcome)))) return;
  if(attack.pending && attack.pending.commandId!==reply.commandId) return;
  if(attack.reply?.type==='Ack' && attack.reply.commandId===reply.commandId && reply.type==='ActionQueued') return;
  attack.pending=null;
  attack.reply=reply;
  attack.error='';
}

async function sendPendingLanAttack(){
  const view=lanEncounter, {attack}=view,command=attack.pending;
  if(!command || !lanCanSendAttack(view) || command.sessionId!==view.connection?.sessionId || attack.sending) return;
  attack.sending=true;
  attack.error='';
  redrawLanEncounter();
  try {
    await window.__TAURI__.core.invoke('send_tactical_lan_attack',{command});
  } catch(error) {
    if(view.attack===attack && attack.pending===command && !lanPermissionRequired(error)){
      attack.error='The host has not confirmed the declaration. Retry the same request after reconnecting.';
    }
  } finally {
    attack.sending=false;
    if(view.attack===attack) redrawLanEncounter();
  }
}

function redrawLanEncounter(){
  if(state.ui.screen==='tactical-lan') render();
}

function lanScreenVisible(){
  return typeof state!=='undefined' && state.ui.screen==='tactical-lan' && !document.hidden;
}

function setLanWatch(active){
  if(lanEncounter.watching===active) return;
  lanEncounter.watching=active;
  lanWatchCommands=lanWatchCommands.then(async()=>{
    if(lanEncounter.watching!==active) return;
    try {
      await window.__TAURI__.core.invoke('set_tactical_lan_active',{active});
    } catch(error) {
      if(!lanPermissionRequired(error) && active && lanEncounter.watching) onLanEvent({type:'Offline'});
    }
  });
}

function syncLanEncounter(){
  window.lanDiscoveryVisibility?.();
  const core=window.__TAURI__?.core;
  if(!core?.invoke || !core.Channel) return;
  const view=lanEncounter;
  if(!lanScreenVisible()){
    clearTimeout(view.retry);
    view.retry=null;
    view.live=false;
    setLanWatch(false);
    return;
  }
  if(!view.initialized){
    if(!view.busy) restoreLanEncounter(core);
    return;
  }
  if(view.access==='allowed' && view.connection && !view.terminal && view.retry===null) setLanWatch(true);
}

async function restoreLanEncounter(core){
  const view=lanEncounter;
  view.busy=true;
  const events=new core.Channel();
  events.onmessage=onLanEvent;
  try {
    const saved=await core.invoke('subscribe_tactical_lan',{events});
    if(typeof saved?.sessionId==='string') view.connection=saved;
  } catch {
    view.recovery=true;
    view.error='The saved LAN pairing could not be restored.';
  } finally {
    await refreshLanAccess();
    view.initialized=true;
    view.busy=false;
    redrawLanEncounter();
  }
}

function onLanEvent(event){
  const view=lanEncounter;
  if(!view.connection || !view.watching || !lanScreenVisible() || view.terminal) return;
  if(['MoveQueued','ActionQueued','Ack'].includes(event?.type)){
    if(event.type==='ActionQueued' || (event.type==='Ack' &&
      [view.attack.pending?.commandId,view.attack.reply?.commandId].includes(event.commandId))){
      receiveLanAttackReply(event);
    }else if(event.type==='MoveQueued' || [view.moveInFlight?.commandId,view.moveReply?.commandId].includes(event.commandId)){
      receiveLanMoveReply(event);
    }
    redrawLanEncounter();
    if(event.type==='Ack' && (!view.snapshot?.viewDigest || event.error==='STALE_REVISION')) refreshLanEncounter();
    return;
  }
  if(event?.type==='ViewDelta'){
    if(!view.live) return;
    if(view.busy) view.refreshPending=true;
    else if(!applyLanViewDelta(event)) refreshLanEncounter();
    else redrawLanEncounter();
    return;
  }
  if(event?.type==='SnapshotAvailable'){
    const reconnected=!view.live;
    view.live=true;
    if(reconnected && view.moveInFlight) sendPendingLanMove();
    if(reconnected && view.attack.pending) view.attack.retryOnSync=true;
    view.delay=1000;
    if(view.busy) view.refreshPending=true;
    else refreshLanEncounter();
    return;
  }
  if(!['Offline','Unauthorized','IdentityError','ProtocolError'].includes(event?.type)) return;
  view.watching=false;
  view.live=false;
  if(event.type==='Offline') refreshLanAccess();
  view.terminal=event.type!=='Offline';
  view.error=({
    Offline:'The LAN connection was interrupted. Reconnecting…',
    Unauthorized:'The GM revoked this pairing or the session was replaced.',
    IdentityError:'The host TLS identity changed or could not be verified.',
    ProtocolError:'The host sent an unsupported LAN message.'
  })[event.type];
  if(!view.terminal && view.retry===null){
    view.retry=setTimeout(()=>{
      view.retry=null;
      syncLanEncounter();
    },view.delay);
    view.delay=Math.min(view.delay*2,8000);
  }
  redrawLanEncounter();
}

async function pairLanEncounter(form){
  const view=lanEncounter;
  if(view.access!=='allowed' || view.busy || !view.initialized || view.connection || view.recovery) return;
  view.draft=form.elements.details.value;
  let details;
  try { details=JSON.parse(view.draft); } catch {}
  if(!details || !['origin','fingerprint','invite'].every(key=>typeof details[key]==='string'&&details[key].length)){
    view.error='The pairing details are incomplete.';
    redrawLanEncounter();
    return;
  }
  const {origin,fingerprint,invite}=details;
  const originError=window.lanInvitationOriginError?.(origin);
  if(originError){view.error=originError;redrawLanEncounter();return;}
  view.busy=true;
  view.error='';
  redrawLanEncounter();
  try {
    const paired=await window.__TAURI__.core.invoke('pair_tactical_lan',{origin,fingerprint,invite});
    if(typeof paired?.sessionId!=='string') throw new Error('Unsupported pairing response.');
    view.connection=paired;
    view.draft='';
  } catch(error) {
    if(!lanPermissionRequired(error)) view.error=String(error?.message??error);
  } finally {
    view.busy=false;
    redrawLanEncounter();
  }
}

function applyLanViewDelta(event){
  const view=lanEncounter,snapshot=view.snapshot;
  const {sessionId,baseView,sequence,revision,view:nextDigest,changes}=event;
  const digest=value=>typeof value==='string' && /^[A-Za-z0-9_-]{43}$/.test(value);
  if(event.v!==1 || !snapshot?.viewDigest || sessionId!==snapshot.sessionId || baseView!==snapshot.viewDigest ||
    !digest(nextDigest) || !digest(revision) || !Number.isSafeInteger(sequence) || sequence<1 ||
    (view.viewSequence!==null && sequence!==view.viewSequence+1) ||
    !changes || typeof changes!=='object' || Array.isArray(changes)) return false;
  const keys=Object.keys(changes);
  if(!keys.length || keys.some(key=>!['units','combat','canMove','lastMove','canAttack','lastAttack'].includes(key))) return false;
  if(Object.hasOwn(changes,'units') && !Array.isArray(changes.units)) return false;
  if(Object.hasOwn(changes,'combat') && changes.combat!==null &&
    (!Array.isArray(changes.combat?.order) || !changes.combat?.positions)) return false;
  if(Object.hasOwn(changes,'canMove') && typeof changes.canMove!=='boolean') return false;
  if(Object.hasOwn(changes,'lastMove') && changes.lastMove!==null && !changes.lastMove?.reply) return false;
  if(Object.hasOwn(changes,'canAttack') && typeof changes.canAttack!=='boolean') return false;
  if(Object.hasOwn(changes,'lastAttack') && changes.lastAttack!==null && !changes.lastAttack?.reply) return false;
  const encounter=Object.hasOwn(changes,'units') || Object.hasOwn(changes,'combat')
    ? {...snapshot.encounter,units:changes.units??snapshot.encounter.units,
      combat:Object.hasOwn(changes,'combat')?changes.combat:snapshot.encounter.combat}
    : snapshot.encounter;
  const next={...snapshot,encounter,revision,viewDigest:nextDigest,canMove:changes.canMove??snapshot.canMove};
  if(Object.hasOwn(changes,'lastMove')){
    if(changes.lastMove===null) delete next.lastMove;
    else next.lastMove=changes.lastMove;
  }
  if(Object.hasOwn(changes,'canAttack')) next.canAttack=changes.canAttack;
  if(Object.hasOwn(changes,'lastAttack')){
    if(changes.lastAttack===null) delete next.lastAttack;
    else next.lastAttack=changes.lastAttack;
  }
  view.viewSequence=sequence;
  acceptLanSnapshot(next);
  return true;
}

function acceptLanSnapshot(snapshot){
  const view=lanEncounter;
  if(view.snapshot?.encounter.id!==snapshot.encounter.id){
    view.camera=null;
    view.destination=null;
    view.moveMode='Overland';
  }
  const modes=lanMoveModes(snapshot);
  if(!modes.includes(view.moveMode)) view.moveMode=modes[0]??'Overland';
  if(view.snapshot?.encounter!==snapshot.encounter){
    view.mapScene=window.lanMapScene?.(snapshot.encounter)??null;
  }
  view.snapshot=snapshot;
  if(snapshot.armedAttacks!==true) view.attack.weaponAttack=false;
  const stored=snapshot.lastMove?.reply;
  if(stored && (!view.moveReply || stored.commandId===view.moveReply.commandId)){
    receiveLanMoveReply(stored);
  }
  const attackReply=snapshot.lastAttack?.reply;
  if(attackReply && (!view.attack.reply || attackReply.commandId===view.attack.reply.commandId)){
    receiveLanAttackReply(attackReply);
  }
  view.error=view.live?'':'Automatic updates are reconnecting.';
}

async function refreshLanEncounter(){
  const view=lanEncounter;
  if(view.access!=='allowed' || view.busy || !view.connection || view.terminal) return;
  const {sessionId}=view.connection;
  view.busy=true;
  let synced=false;
  view.refreshPending=false;
  redrawLanEncounter();
  try {
    const snapshot=await window.__TAURI__.core.invoke('get_tactical_lan_snapshot');
    if(snapshot?.v!==1 || snapshot.sessionId!==sessionId || !Array.isArray(snapshot.encounter?.units)){
      throw new Error('The snapshot did not come from the paired session.');
    }
    if(!view.terminal){
      view.viewSequence=null;
      acceptLanSnapshot(snapshot);
      synced=true;
    }
  } catch(error) {
    if(!lanPermissionRequired(error) && !view.terminal) view.error=String(error?.message??error);
  } finally {
    view.busy=false;
    redrawLanEncounter();
  }
  if(view.refreshPending && lanScreenVisible()) refreshLanEncounter();
  else if(synced && view.attack.retryOnSync && view.live && lanScreenVisible()){
    view.attack.retryOnSync=false;
    sendPendingLanAttack();
  }
}

async function disconnectLanEncounter(){
  const view=lanEncounter;
  if(view.busy) return;
  view.busy=true;
  try {
    await window.__TAURI__.core.invoke('forget_tactical_lan');
    clearTimeout(view.retry);
    Object.assign(view,{
      sheetOpen:false,pokemonSheetOpen:false,sharedPokemonId:'',sharingSheet:false,sheetReview:null,sheetKind:'',sheetMessage:'',sheetError:false,
      attack:emptyLanAttack(),connection:null,snapshot:null,error:'',draft:'',recovery:false,live:false,
      watching:false,terminal:false,retry:null,delay:1000,refreshPending:false,viewSequence:null,
      sendingMove:false,moveInFlight:null,moveReply:null,moveError:'',moveMode:'Overland',mapScene:null,camera:null,destination:null
    });
  } catch(error) {
    view.error=String(error?.message??error);
  } finally {
    view.busy=false;
    redrawLanEncounter();
  }
}
