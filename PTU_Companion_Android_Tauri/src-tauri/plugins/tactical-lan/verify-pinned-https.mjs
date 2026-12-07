import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {X509Certificate} from 'node:crypto';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const gitSsl = process.platform === 'win32' && process.env.ProgramFiles
  ? join(process.env.ProgramFiles,'Git','mingw64','bin','openssl.exe') : null;
const openssl = process.env.OPENSSL || (gitSsl && existsSync(gitSsl) ? gitSsl : 'openssl');
const root = await realpath(tmpdir());
const dir = await mkdtemp(join(root,'ptu-pinned-https-'));
let host;
try {
  const keyFile = join(dir,'key.pem'), certFile = join(dir,'cert.pem');
  execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',keyFile,
    '-out',certFile,'-subj','/CN=fixture.invalid','-addext','subjectAltName=IP:127.0.0.1'],
    {stdio:'ignore',windowsHide:true,env:{...process.env,MSYS2_ARG_CONV_EXCL:'*'}});
  const [key,cert] = await Promise.all([readFile(keyFile),readFile(certFile)]);
  const pin = new X509Certificate(cert).fingerprint256;
  const calls = [];
  host = createServer({key,cert},async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({url:req.url,method:req.method,authorization:req.headers.authorization,
      viewDelta:req.headers['x-ptu-view-delta'],actionIntent:req.headers['x-ptu-action-intent'],body:Buffer.concat(chunks).toString()});
    if (req.url === '/v1/redirect') {
      res.writeHead(302,{location:'/v1/snapshot'}).end();
      return;
    }
    res.writeHead(200,{'Content-Type':'application/json'}).end('{"v":1,"sessionId":"fixture"}');
  });
  host.listen(0,'127.0.0.1');
  await once(host,'listening');
  const native = fileURLToPath(new URL('android/src/main/java/com/ptu/companion/lan/PinnedHttps.java',import.meta.url));
  const harness = join(dir,'PinHarness.java');
  await writeFile(harness,`
package com.ptu.companion.lan;
public final class PinHarness {
  public static void main(String[] args) throws Exception {
    boolean pair = args[2].equals("/v1/pair");
    System.out.println(PinnedHttps.request(args[0], args[1], args[2],
       pair ? "{\\"invite\\":\\"fixture-invite\\"}" : null, pair ? null : "fixture-token"));
  }
}
`);
  execFileSync('javac',['--release','8','-d',dir,native,harness],{stdio:'pipe',windowsHide:true});
  const run = (origin,fingerprint,path) => promisify(execFile)('java',
    ['-cp',dir,'com.ptu.companion.lan.PinHarness',origin,fingerprint,path],{windowsHide:true,timeout:15000});
  const origin = `https://127.0.0.1:${host.address().port}`;
  assert.equal(JSON.parse((await run(origin,pin,'/v1/pair')).stdout).sessionId,'fixture');
  assert.equal(JSON.parse((await run(origin,pin.replaceAll(':','').toLowerCase(),'/v1/snapshot')).stdout).v,1);
  assert.deepEqual(calls,[
    {url:'/v1/pair',method:'POST',authorization:undefined,viewDelta:undefined,actionIntent:undefined,body:'{"invite":"fixture-invite"}'},
    {url:'/v1/snapshot',method:'GET',authorization:'Bearer fixture-token',viewDelta:'1',actionIntent:'1',body:''}
  ]);
  await assert.rejects(run(origin,'00'.repeat(32),'/v1/pair'),/Invalid leaf certificate fingerprint/);
  await assert.rejects(run(origin.replace('127.0.0.1','localhost'),pin,'/v1/snapshot'),/certificate.*localhost|hostname/i);
  await assert.rejects(run(origin.replace('https','http'),pin,'/v1/pair'),/Use an HTTPS host origin/);
  await assert.rejects(run(origin+'/other',pin,'/v1/pair'),/Use an HTTPS host origin/);
  assert.equal(calls.length,2);
  await assert.rejects(run(origin,pin,'/v1/redirect'),/Non-successful HTTP status/);
  assert.equal(calls.length,3);
  assert.equal(calls.at(-1).url,'/v1/redirect');
  console.log('Pinned HTTPS JVM: pair/snapshot, fingerprint mismatch, hostname mismatch and redirects passed.');
} finally {
  if(host?.listening) await new Promise(resolve => host.close(resolve));
  const resolved = await realpath(dir);
  if(dirname(resolved)===root && basename(resolved).startsWith('ptu-pinned-https-')) {
    await rm(resolved,{recursive:true,maxRetries:5,retryDelay:100});
  }
}
