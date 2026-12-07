window.lanInvitationOriginError=function(origin){
  let url;
  try { url=new URL(origin); } catch { return 'Enter the GM’s HTTPS address from the same local network.'; }
  if(url.protocol!=='https:' || !url.hostname || url.username || url.password ||
    (url.pathname!==''&&url.pathname!=='/') || url.search || url.hash || url.port==='0'){
    return 'Enter the GM’s HTTPS address from the same local network.';
  }
  const host=url.hostname.toLowerCase().replace(/^\[|\]$/g,'');
  if(host==='localhost' || host.endsWith('.localhost') || host==='::1' || /^127(?:\.\d{1,3}){3}$/.test(host)){
    return 'This invitation points back to this phone. Ask the GM to share the Windows PC’s LAN address or generate a new QR code.';
  }
  return '';
};

function parseLanInvitationQr(text){
  if(typeof text!=='string' || text.length>2048) throw new Error('Invalid invitation QR code.');
  let data;
  try { data=JSON.parse(text); } catch {}
  if(!data || Array.isArray(data) || Object.keys(data).length!==3 ||
    !['origin','fingerprint','invite'].every(key=>Object.hasOwn(data,key) && typeof data[key]==='string')){
    throw new Error('Invalid invitation QR code.');
  }
  const {origin,fingerprint,invite}=data;
  if(!/^https:\/\/[^/?#\s\\]+\/?$/i.test(origin) ||
    !/^([0-9a-f]{64}|[0-9a-f]{2}(:[0-9a-f]{2}){31})$/i.test(fingerprint) ||
    !/^[A-Za-z0-9_-]{43}$/.test(invite)){
    throw new Error('Invalid invitation QR code.');
  }
  let url;
  try { url=new URL(origin); } catch {}
  if(!url || !url.hostname || url.username || url.password || url.port==='0' || origin.includes('@')){
    throw new Error('Invalid invitation QR code.');
  }
  const originError=window.lanInvitationOriginError(origin);
  if(originError) throw new Error(originError);
  return JSON.stringify({origin,fingerprint,invite});
}

window.scanLanInvitation=async function(){
  const view=lanEncounter;
  const textarea=document.getElementById('lan-pair-details');
  const core=window.__TAURI__?.core;
  if(!core?.invoke || !textarea || view.busy || !view.initialized || view.connection || view.recovery) return;
  view.draft=textarea.value;
  view.error='';
  const button=document.getElementById('lan-pair-scan');
  const submit=textarea.form?.querySelector('button[type="submit"]');
  if(button) button.disabled=true;
  if(submit) submit.disabled=true;
  textarea.disabled=true;
  view.busy=true;
  let scanned=false;
  try {
    const result=await core.invoke('plugin:ptu-tactical-lan|scan_invitation');
    if(result?.cancelled || state.ui.screen!=='tactical-lan') return;
    view.draft=parseLanInvitationQr(result?.text);
    scanned=true;
  } catch(error) {
    view.error=error instanceof Error ? error.message : 'Could not scan the invitation. Paste the pairing details instead.';
  } finally {
    view.busy=false;
    redrawLanEncounter();
    if(scanned) document.getElementById('lan-pair-details')?.focus();
  }
};
