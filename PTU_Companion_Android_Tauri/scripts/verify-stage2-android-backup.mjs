import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';

const [chromePath, url] = process.argv.slice(2);
if (!chromePath || !url) throw new Error('Usage: node verify-stage2-android-backup.mjs <Chrome> <http://127.0.0.1:port/index.html>');
const profile = await mkdtemp(join(tmpdir(), 'ptu-stage2-android-backup-'));
const chrome = spawn(chromePath, ['--headless=new','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
const closed = once(chrome,'close'); closed.catch(()=>{});
let socket;
async function until(read){for(let i=0;i<120;i++){const value=await read().catch(()=>undefined);if(value)return value;if(chrome.exitCode!==null)throw new Error('Chrome exited: '+chrome.exitCode);await delay(150)}throw new Error('Timed out waiting for Android app')}
try {
  const port=await until(async()=>(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
  const [page]=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  const pending=new Map();let sequence=0;socket.onmessage=event=>{const m=JSON.parse(event.data);pending.get(m.id)?.(m)};
  async function call(method,params={}){const id=++sequence;const m=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Timeout '+method)),10000);pending.set(id,x=>{clearTimeout(timeout);resolve(x)});socket.send(JSON.stringify({id,method,params}))});if(m.error)throw Error(m.error.message);return m.result}
  async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
const pack={manifest:{id:'stage2-backup-fixture',name:'Backup fixture',version:'1.2.3',priority:900,kind:'custom',dependencies:[]},archiveSha256:'a'.repeat(64),archiveFilename:'backup-fixture.ptucp',counts:{},definitions:{},evolutionEdges:[],evolutionFamilies:[],enabledRulesets:['all-provided-material'],warnings:[]};
  const injection=`(()=>{const pack=${JSON.stringify(pack)};let imports=0;window.__backupExportText=null;window.__backupPack=pack;window.__backupPackImports=()=>imports;window.__TAURI__={core:{invoke:async(command,args)=>{if(command==='load_content_packs')return [];if(command==='export_content_pack_archives')return [{packId:pack.manifest.id,version:pack.manifest.version,manifest:pack.manifest,archiveFilename:pack.archiveFilename,sha256:pack.archiveSha256,archiveB64:'RklYVFVSRQ==',enabledRulesets:pack.enabledRulesets}];if(command==='import_content_pack'){if(args.expectedSha256!==pack.archiveSha256)throw Error('Content pack SHA-256 does not match the backup manifest.');imports++;return pack}if(command==='set_content_pack_enabled')return {...pack,enabledRulesets:args.enabled?[args.rulesetId]:[]};throw Error('Unexpected native command: '+command)}},dialog:{save:async()=>'/synthetic/backup.json'},fs:{writeTextFile:async(path,text)=>{window.__backupExportText=text}}}})()`;
  await call('Page.navigate',{url});
  await until(()=>evaluate("!!document.querySelector('.mobile-bottom-nav')"));
  await evaluate(injection);
  const setup=await evaluate(`(async()=>{const get=async(url,init)=>{const r=await fetch(url,init);const body=await r.json();if(!r.ok)throw Error(body.error||url);return body};await get('/api/profiles');const created=await get('/api/profiles',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Segundo perfil sintético',title:'Fixture'})});const active=await get('/api/state');active.state.inventory.push({id:'backup-pack-reference',name:'Item sintético',qty:1,contentPackId:'stage2-backup-fixture'});await get('/api/state',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:active.state})});const ids=(await get('/api/profiles')).profiles.map(p=>p.id);for(const id of ids)localStorage.setItem('ptu-mobile-shell-v1:'+id,JSON.stringify({shortcuts:[id],reduceMotion:id===ids[0]}));return{ids,active:created.state.activeProfileId}})()`);
  assert.equal(setup.ids.length,2,'fixture must contain two independent profiles');
  await evaluate("window.__toastCaptured=null;window.toast=(...args)=>{window.__toastCaptured=args.join('|')}");
  await evaluate('exportAndroidBackup()');
  const exportSignal=await until(()=>evaluate("window.__backupExportText?'exported':window.__toastCaptured||''").then(value=>value||undefined));
  assert.equal(exportSignal,'exported','full backup export failed: '+exportSignal);
  const backup=JSON.parse(await evaluate('window.__backupExportText'));
  assert.equal(backup.format,'ptu-companion-android-backup');
  assert.equal(backup.version,1);
  assert.equal(Object.keys(backup.store.states).length,2);
  assert.deepEqual(Object.keys(backup.preferences).sort(),[...setup.ids].sort());
  assert.ok(backup.store.revisions[setup.active]?.length,'profile revisions included');
  assert.equal(backup.contentPackArchives[0].sha256,'a'.repeat(64));
  assert.equal(backup.contentPackArchives[0].manifest.id,'stage2-backup-fixture');
  const originalStore=JSON.stringify(backup.store);
  const missingPackBackup=structuredClone(backup);missingPackBackup.contentPackArchives=[];
  const missingPack=await evaluate(`(async()=>{const confirm=window.styledConfirm;window.styledConfirm=async()=>true;window.__toastCaptured=null;try{await importAndroidBackupFile({text:async()=>${JSON.stringify(JSON.stringify(missingPackBackup))}});return window.__toastCaptured||''}finally{window.styledConfirm=confirm}})()`);
  assert.match(missingPack,/missing Content Pack.*stage2-backup-fixture/i,'missing profile dependency should reject restore');
  assert.equal(await evaluate("localStorage.getItem('ptu-companion-android-store-v1')"),originalStore,'missing referenced pack must leave every profile untouched');
  assert.equal(await evaluate('window.__backupPackImports()'),0,'missing pack should fail before native installation');
  const conflict=await evaluate(`(async()=>{
    const confirm=window.styledConfirm;
    const fetchPackList=window.fetch;
    window.styledConfirm=async()=>true;
    window.fetch=(url,options)=>url==="/api/content-packs"
      ? Promise.resolve(new Response(JSON.stringify({packs:[{id:"stage2-backup-fixture",version:"1.2.3",archive_sha256:"b".repeat(64)}]})))
      : fetchPackList(url,options);
    try{
      await importAndroidBackupFile({text:async()=>${JSON.stringify(JSON.stringify(backup))}});
      return window.__toastCaptured;
    }finally{window.fetch=fetchPackList;window.styledConfirm=confirm;}
  })()`);
  assert.match(conflict,/Installed Content Pack .* differs from this backup/);
  assert.equal(await evaluate("window.__backupPackImports()"),0,"conflicting installed pack must never be overwritten");
  assert.equal(await evaluate("localStorage.getItem('ptu-companion-android-store-v1')"),originalStore);
  const rejectedBackup=structuredClone(backup);rejectedBackup.contentPackArchives[0].sha256='b'.repeat(64);
  const storeWithPendingEdit=structuredClone(backup.store);
  storeWithPendingEdit.states[setup.active].trainer.notes='Edit saved during confirmation';
  const rejected=await evaluate(`(async()=>{const confirm=window.styledConfirm;window.styledConfirm=async()=>{saveQueue=saveQueue.then(()=>new Promise(resolve=>setTimeout(()=>{localStorage.setItem("ptu-companion-android-store-v1",${JSON.stringify(JSON.stringify(storeWithPendingEdit))});resolve()},25)));return true};window.__toastCaptured=null;try{await importAndroidBackupFile({text:async()=>${JSON.stringify(JSON.stringify(rejectedBackup))}});return window.__toastCaptured||''}finally{window.styledConfirm=confirm}})()`);
  assert.match(rejected,/sha-256.*does not match/i,'wrong pack hash should reject restore');
  assert.equal(await evaluate("localStorage.getItem('ptu-companion-android-store-v1')"),JSON.stringify(storeWithPendingEdit),'invalid pack must preserve edits saved during confirmation');
  assert.equal(await evaluate('window.__backupPackImports()'),0,'native layer must reject wrong hash before installing the pack');
  await evaluate(`(async()=>{const id=${JSON.stringify(setup.active)};const r=await fetch('/api/profiles/'+encodeURIComponent(id),{method:'DELETE'});if(!r.ok)throw Error('fixture mutation failed')})()`);
  await evaluate("localStorage.setItem('ptu-mobile-shell-v1:orphan-fixture',JSON.stringify({shortcuts:['combat']}))");
  const afterDelete=JSON.parse(await evaluate("localStorage.getItem('ptu-companion-android-store-v1')"));
  assert.equal(Object.keys(afterDelete.states).length,1,'mutation should remove one profile before restore');
  const readStorage = `JSON.stringify(Object.entries(localStorage).filter(([key])=>
    ["ptu-companion-android-store-v1","ptu-companion-functional-v14"].includes(key)||key.startsWith("ptu-mobile-shell-v1:")
  ).sort(([a],[b])=>a.localeCompare(b)))`;
  const beforePartialWrite = await evaluate(readStorage);
  const failedWrite = await evaluate(`(async()=>{
    const confirm=window.styledConfirm;
    const setItem=Storage.prototype.setItem;
    const payload=${JSON.stringify(JSON.stringify(backup))};
    let interrupted=false;
    window.styledConfirm=async()=>true;
    Storage.prototype.setItem=function(key,value){
      if(!interrupted && key.startsWith("ptu-mobile-shell-v1:")){
        const current=JSON.parse(this.getItem("ptu-companion-android-store-v1"));
        interrupted=Object.keys(current.states).length===2;
        throw new DOMException("Synthetic quota failure","QuotaExceededError");
      }
      return setItem.call(this,key,value);
    };
    try{
      await importAndroidBackupFile({text:async()=>payload});
      return {interrupted,toast:window.__toastCaptured};
    }finally{
      window.styledConfirm=confirm;
      Storage.prototype.setItem=setItem;
    }
  })()`);
  assert.equal(failedWrite.interrupted,true,"failure must occur after the new profiles have been written");
  assert.match(failedWrite.toast,/restore failed.*quota failure/i);
  assert.equal(await evaluate(readStorage),beforePartialWrite,"rollback must restore profiles, active cache, and preferences");
  const restoreResult=await evaluate(`(async()=>{const confirm=window.styledConfirm;const timer=window.setTimeout;window.styledConfirm=async()=>true;window.setTimeout=(fn,ms,...args)=>ms===0?0:timer(fn,ms,...args);try{await importAndroidBackupFile({text:async()=>${JSON.stringify(JSON.stringify(backup))}});return window.__toastCaptured||''}finally{window.styledConfirm=confirm;window.setTimeout=timer}})()`);
  assert.match(restoreResult,/Full backup restored/i);
  const restored=JSON.parse(await evaluate("localStorage.getItem('ptu-companion-android-store-v1')"));
  assert.equal(JSON.stringify(restored),originalStore,'all profiles and revisions restored byte-for-byte');
  assert.equal(await evaluate('window.__backupPackImports()'),2,'validated pack is installed on each restore attempt');
  const restoredPrefs=await evaluate(`JSON.stringify(Object.fromEntries(${JSON.stringify(setup.ids)}.map(id=>[id,JSON.parse(localStorage.getItem('ptu-mobile-shell-v1:'+id))])))`);
  assert.deepEqual(JSON.parse(restoredPrefs),backup.preferences);
  assert.equal(await evaluate("localStorage.getItem('ptu-mobile-shell-v1:orphan-fixture')"),null,'orphan profile preferences should not survive full replacement');
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('ptu-companion-functional-v14')).activeProfileId"),setup.active,'active profile cache restored');
  console.log('Backup Android: export/restauração sintéticas passaram com dois perfis, revisões, preferências e dependência presente; dependência ausente e hash incorreto foram rejeitados antes da instalação, sem alterar fichas; recuperação após remoção passou. Arquivo .ptucp e Tauri real permanecem fora deste ensaio.');
} finally {socket?.close();chrome.kill();await closed.catch(()=>{});await rm(profile,{recursive:true,force:true});}
