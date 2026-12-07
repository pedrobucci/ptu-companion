const lanDiscovery={open:false,wifi:null,tables:[],target:null,error:'',searching:false,request:0,working:false};

window.lanDiscoveryPanel=function(){
  const view=lanDiscovery;
  const pairing=lanEncounter.connection===null;
  if(!view.open){
    return '<button type="button" class="mobile-link" onclick="openLanDiscovery()">Wi-Fi and nearby tables</button>';
  }
  const busy=view.working||lanEncounter.busy?'disabled':'';
  let draft;
  try { draft=JSON.parse(lanEncounter.draft); } catch {}
  if(draft?.origin!==view.target?.origin) draft=null;
  const status=view.error?`<p role="alert">${esc(view.error)}</p>`:'';
  return `<section class="mobile-lan-panel" aria-label="Wi-Fi and nearby tables">
    <h2>Wi-Fi and nearby tables</h2>
    ${status}
    ${view.wifi?`
      <label>Wi-Fi for this encounter
        <select onchange="chooseLanWifi(this.value)" ${busy}>
          <option value="">Automatic Wi-Fi</option>
          ${view.wifi.networks.map(network=>`<option value="${esc(network.id)}"
            ${view.wifi.selected===network.id?'selected':''}>Wi-Fi · ${esc(network.address)}</option>`).join('')}
        </select>
      </label>
      ${!view.wifi.networks.length?'<p>Connect to the GM’s Wi-Fi. Internet is optional.</p>':''}
    `:'<p>Choose the Wi-Fi connected to the GM’s network.</p>'}
    <div class="mobile-sheet-actions">
      <button type="button" class="mobile-link" onclick="refreshLanWifi()" ${busy}>Refresh Wi-Fi</button>
      ${pairing?`<button type="button" class="mobile-primary" onclick="findLanTables()" ${busy||view.searching?'disabled':''}>${view.searching?'Searching…':'Find nearby tables'}</button>`:''}
    </div>
    ${pairing && view.tables.length?`<ul>${view.tables.map(table=>`<li>
      <button type="button" class="mobile-link" data-session="${esc(table.sessionId)}" onclick="useDiscoveredLanHost(this.dataset.session)" ${busy}>
        PTU Companion ${esc(table.sessionId.slice(0,8))} · ${esc(table.origin.slice(8))}
      </button></li>`).join('')}</ul>`:''}
    ${pairing && view.target?`
      <form class="mobile-lan-move" onsubmit="event.preventDefault();pairDiscoveredLanHost(this)">
        <p>Confirm the certificate fingerprint with the GM for ${esc(view.target.origin)}.</p>
        <label>Certificate fingerprint <input name="fingerprint" value="${esc(draft?.fingerprint??'')}" maxlength="95" autocomplete="off" required ${busy}></label>
        <label>One-use invitation <input name="invite" value="${esc(draft?.invite??'')}" maxlength="43" autocomplete="off" required ${busy}></label>
        <button type="submit" class="mobile-primary" ${busy}>Pair with discovered table</button>
      </form>`:''}
  </section>`;
};

async function openLanDiscovery(){
  lanDiscovery.open=true;
  redrawLanEncounter();
  await refreshLanWifi();
}

async function updateLanWifi(command, args){
  const view=lanDiscovery;
  if(view.working||lanEncounter.busy) return;
  view.working=true;
  view.error='';
  redrawLanEncounter();
  try {
    const result=await window.__TAURI__.core.invoke(command,args);
    view.wifi={
      selected:typeof result?.selected==='string'?result.selected:'',
      networks:(Array.isArray(result?.networks)?result.networks:[]).filter(network=>
        /^\d{1,20}$/.test(network?.id??'') && /^(\d{1,3}\.){3}\d{1,3}$/.test(network.address??''))
    };
    if(command==='select_tactical_lan_wifi'){
      view.tables=[];
      view.target=null;
      cancelLanDiscovery();
      clearTimeout(lanEncounter.retry);
      lanEncounter.retry=null;
      lanEncounter.watching=false;
      lanEncounter.live=false;
    }
  } catch(error) {
    view.error=String(error?.message??error);
  } finally {
    view.working=false;
    redrawLanEncounter();
  }
}

function refreshLanWifi(){
  return updateLanWifi('tactical_lan_wifi_status');
}

function chooseLanWifi(id){
  return updateLanWifi('select_tactical_lan_wifi',{id});
}

function isDiscoveredLanTable(table){
  if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(table?.sessionId??'')) return false;
  const origin=/^https:\/\/(\d{1,3})(\.\d{1,3}){3}:([1-9]\d{0,4})$/.exec(table.origin??'');
  if(!origin || Number(origin[3])>65535) return false;
  const ip=table.origin.slice(8,table.origin.lastIndexOf(':')).split('.').map(Number);
  if(ip.some(octet=>octet>255)) return false;
  return ip[0]===10 || (ip[0]===172&&ip[1]>=16&&ip[1]<=31) || (ip[0]===192&&ip[1]===168);
}

async function findLanTables(){
  const view=lanDiscovery;
  if(lanEncounter.access!=='allowed'||view.searching||view.working||lanEncounter.busy||lanEncounter.connection) return;
  const request=++view.request;
  view.searching=true;
  view.error='';
  view.tables=[];
  view.target=null;
  redrawLanEncounter();
  try {
    const result=await window.__TAURI__.core.invoke('discover_tactical_lan_tables');
    if(request!==view.request || result?.cancelled) return;
    const tables=Array.isArray(result?.tables)?result.tables:[];
    view.tables=tables.filter(isDiscoveredLanTable).slice(0,24);
    if(!view.tables.length) view.error='No tables found. Use the GM’s QR code or paste the invitation.';
  } catch(error) {
    if(request===view.request && !lanPermissionRequired(error)) view.error=String(error?.message??error);
  } finally {
    if(request===view.request){
      view.searching=false;
      redrawLanEncounter();
    }
  }
}

function cancelLanDiscovery(){
  if(!lanDiscovery.searching) return;
  lanDiscovery.request++;
  lanDiscovery.searching=false;
  window.__TAURI__?.core?.invoke('stop_tactical_lan_discovery')?.catch(()=>{});
}

window.lanDiscoveryVisibility=function(){
  if(!lanScreenVisible()) cancelLanDiscovery();
};

function useDiscoveredLanHost(sessionId){
  lanDiscovery.target=lanDiscovery.tables.find(table=>table.sessionId===sessionId)??null;
  redrawLanEncounter();
}

function pairDiscoveredLanHost(form){
  const target=lanDiscovery.target;
  if(!target) return;
  const details={origin:target.origin,fingerprint:form.elements.fingerprint.value.trim(),invite:form.elements.invite.value.trim()};
  return pairLanEncounter({elements:{details:{value:JSON.stringify(details)}}});
}
