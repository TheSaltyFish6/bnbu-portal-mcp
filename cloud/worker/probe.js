const ORIGIN = 'https://ispace.bnbu.edu.cn';
const NAME = 'BNBU Campus · 北师港浸大校园助手';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
function json(value, status=200) { return Response.json(value, {status, headers}); }
async function probe(path, method) {
  const start = Date.now();
  try {
    const response = await fetch(ORIGIN + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: method === 'POST' ? {'Content-Type': 'application/x-www-form-urlencoded'} : {},
      ...(method === 'POST' ? {body: 'wsfunction=core_webservice_get_site_info&moodlewsrestformat=json'} : {}),
    });
    const type = response.headers.get('content-type') || '';
    let moodle_error = null;
    if (type.includes('json')) {
      const body = await response.json();
      if (body?.errorcode === 'invalidtoken') moodle_error = 'invalidtoken';
    } else await response.body?.cancel();
    return {path, method, status: response.status, content_type: type, moodle_error,
      reachable: response.ok && (method !== 'POST' || moodle_error === 'invalidtoken'), elapsed_ms: Date.now()-start};
  } catch (error) {
    return {path, method, reachable:false, error: error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_FAILURE', elapsed_ms: Date.now()-start};
  }
}
export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return json({error:'METHOD_NOT_ALLOWED'},405);
    if (url.pathname === '/api/connectivity') {
      const checks = await Promise.all([probe('/', 'GET'), probe('/webservice/rest/server.php','POST')]);
      return json({name:NAME, origin:ORIGIN, runtime:'Sites Cloudflare Worker', authenticated:false,
        checked_at:new Date().toISOString(), ok:checks.every(x=>x.reachable), checks});
    }
    if (url.pathname !== '/') return json({error:'NOT_FOUND'},404);
    return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${NAME}</title><style>body{font:16px system-ui;max-width:850px;margin:64px auto;padding:24px;background:#f5f7fb;color:#15213b}main{background:white;border:1px solid #d8e0ee;border-radius:16px;padding:32px}h1{font-size:28px}button{font:inherit;padding:12px 18px;border:0;border-radius:8px;background:#163e8a;color:white}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}p{line-height:1.7}</style><main><h1>${NAME}</h1><p>北师香港浸会大学（Beijing Normal-Hong Kong Baptist University）</p><p>部署前置检查：仅从 Sites 云端访问 ispace.bnbu.edu.cn，不发送账号或令牌。尚未启用 MCP 插件。</p><button id="test">检查云端连通性</button><pre id="result" aria-live="polite"></pre></main><script>document.getElementById('test').onclick=async()=>{const b=document.getElementById('test'),r=document.getElementById('result');b.disabled=true;r.textContent='检测中…';try{r.textContent=JSON.stringify(await(await fetch('/api/connectivity')).json(),null,2)}catch{r.textContent='检测失败'}finally{b.disabled=false}};</script></html>`, {headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'self' https://chatgpt.com"}});
  }
};
