import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source = readFileSync(new URL('../www/tactical-lan-scan.js',import.meta.url),'utf8');
const html = readFileSync(new URL('../www/index.html',import.meta.url),'utf8');
assert.ok(html.includes('<script src="tactical-lan-scan.js"></script>'));
const screen = readFileSync(new URL('../www/tactical-lan.js',import.meta.url),'utf8');
assert.match(screen,/type="button".*onclick="scanLanInvitation\(\)"/);
assert.match(screen,/<textarea id="lan-pair-details"/);
const nativeHttps=readFileSync(new URL('../src-tauri/plugins/tactical-lan/android/src/main/java/com/ptu/companion/lan/PinnedHttps.java',import.meta.url),'utf8');
assert.match(nativeHttps,/host\.equals\("localhost"\).*?host\.equals\("::1"\).*?host\.matches\("127\(\?:\\\\\.\[0-9\]\{1,3\}\)\{3\}"\)/s);
assert.match(nativeHttps,/This invitation points back to this phone/);

const pair = {
  origin:'https://192.168.17.50:47821',
  fingerprint:Array.from({length:32},(_,index)=>index.toString(16).padStart(2,'0').toUpperCase()).join(':'),
  invite:Buffer.alloc(32,129).toString('base64url')
};
const calls = [];
const submit = {};
const elements = {
  'lan-pair-details':{value:'prior draft',form:{querySelector:()=>submit},focus(){this.focused=true;}},
  'lan-pair-scan':{}
};
const view = {busy:false,initialized:true,draft:'',error:''};
let scanResult = {text:JSON.stringify(pair)};
let redraws = 0;
const window = {__TAURI__:{core:{async invoke(command){
  calls.push(command);
  if(scanResult instanceof Error) throw scanResult;
  return scanResult;
}}}};
const scope = createContext({
  window, URL, state:{ui:{screen:'tactical-lan'}},lanEncounter:view,
  document:{getElementById:id=>elements[id]},
  redrawLanEncounter(){redraws++;elements['lan-pair-details'].value=view.draft;}
});
const parse = runInContext(source+'\nparseLanInvitationQr',scope);
assert.deepEqual(JSON.parse(parse(JSON.stringify(pair))),pair);
for(const [key,value] of [
  ['origin','http://192.168.17.50:47821'],
  ['origin','https://192.168.17.50:0'],
  ['origin','https://192.168.17.50/path'],
  ['origin','https://user@192.168.17.50'],
  ['fingerprint','invalid'],
  ['invite','short']
]) assert.throws(()=>parse(JSON.stringify({...pair,[key]:value})),/Invalid invitation QR code/);
for(const origin of ['https://127.0.0.1:47821','https://127.24.5.6:47821','https://localhost:47821','https://device.localhost:47821','https://[::1]:47821']){
  assert.throws(()=>parse(JSON.stringify({...pair,origin})),/points back to this phone/);
}
assert.throws(()=>parse(JSON.stringify({...pair,other:'data'})),/Invalid invitation QR code/);
assert.throws(()=>parse(JSON.stringify({origin:pair.origin})),/Invalid invitation QR code/);
assert.throws(()=>parse(' '.repeat(2049)),/Invalid invitation QR code/);

await window.scanLanInvitation();
assert.deepEqual(calls,['plugin:ptu-tactical-lan|scan_invitation']);
assert.equal(view.draft,JSON.stringify(pair));
assert.equal(elements['lan-pair-details'].focused,true);
assert.equal(view.busy,false);
assert.equal(redraws,1);

elements['lan-pair-details'].value='preserve my manual draft';
scanResult={cancelled:true};
await window.scanLanInvitation();
assert.equal(view.draft,'preserve my manual draft');
assert.equal(view.error,'');
scanResult={text:'not a PTU invitation'};
await window.scanLanInvitation();
assert.equal(view.draft,'preserve my manual draft');
assert.match(view.error,/Invalid invitation QR code/);
scanResult={text:JSON.stringify({...pair,origin:'https://127.0.0.1:47821'})};
await window.scanLanInvitation();
assert.equal(view.draft,'preserve my manual draft');
assert.match(view.error,/points back to this phone/);
console.log('Android LAN invite QR: real-format payload, scanner bridge, loopback rejection, explicit pairing, cancel and paste fallback passed.');
