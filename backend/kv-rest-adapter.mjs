// Server-only adapter; not deployed. Publisher must be serialized externally.
export function createKvRestAdapter({accountId,namespaceId,token,fetchImpl=fetch}){
  if(!/^[a-f0-9]{32}$/i.test(accountId)||!/^[a-f0-9]{32}$/i.test(namespaceId)||!token)throw Error('invalid KV configuration');
  async function call(kind,method,body){
    if(!['full','war'].includes(kind))throw Error('invalid key');
    const url='https://api.cloudflare.com/client/v4/accounts/'+accountId+'/storage/kv/namespaces/'+namespaceId+'/values/'+kind;
    const r=await fetchImpl(url,{method,headers:{Authorization:'Bearer '+token,...(method==='PUT'?{'Content-Type':'text/plain'}:{})},body,redirect:'error',signal:AbortSignal.timeout(10000)});
    if(method==='GET'&&r.status===404)return null;
    if(!r.ok)throw Error('KV request failed: '+r.status);
    if(method==='GET')return r.text();
    if((await r.json()).success!==true)throw Error('KV write not confirmed');
  }
  return {get:kind=>call(kind,'GET'),put:(kind,body)=>call(kind,'PUT',body)};
}
