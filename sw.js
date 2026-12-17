/* 围棋级位测试6000题 · Service Worker
 *
 * 目标：装到主屏幕之后，断网也能做题。
 * 策略：安装时复用校验通过的缓存，下载新增或变化的文件→ 之后 cache-first。
 * 更新：build.py 会把 v1.0.19+5e5a0e166287 换成版本号和内容哈希，版本一变就换新缓存、删旧缓存。
 *
 * 注意：Service Worker 只在 https 或 localhost 下生效。
 * 用局域网 http://192.168.x.x 打开时不会注册，属于预期行为。
 */
const V = "v1.0.19+5e5a0e166287";
const CACHE = "panda-kids-" + V;
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./data.js",
  "./sounds.js",
  "./app.js", "./kids.js", "./narration.js", "./round900.woff2", "./round650.woff2", "./medals.js", "./kids.css", "./hero.png", "./panda.png",
  "./vendor/qrcode.js",
  "./vendor/jsqr.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png"
];

// 离线做题必须的资源：任一缓存失败就让 install 失败，
// 好过装出一个「断网打开白屏、还看不出原因」的新版本。
// 图标 / manifest / 首页别名只影响桌面图标，允许缺失。
const CRITICAL = [
  "./index.html",
  "./style.css",
  "./data.js",
  "./sounds.js",
  "./app.js", "./kids.js", "./narration.js", "./round900.woff2", "./round650.woff2", "./medals.js", "./kids.css", "./hero.png", "./panda.png",
  "./vendor/qrcode.js",
  "./vendor/jsqr.js"
];

const DIGESTS = {"./index.html":"6d5202f88eff385023fb0941cc0e649118acdd687e7c1bcd730033beae55d6ca","./style.css":"2302799fceeb2c074383d63cb7f0a8f7fdeb35dd89401c8010881a25a7691989","./data.js":"b8ee064e74a0a986c66803dec2688ab30fb22294b0c5e9e940159784e8d2abfc","./app.js":"44f86cf23de1f406e3a008f5c39a873c65a86b403c68a443afd756240a268531","./sounds.js":"a05b4155d21782b4b9cfcfb5f7586ffbc9fef48f712880a09bb3b5f4354ec8af","./vendor/jsqr.js":"bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859","./vendor/qrcode.js":"18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780","./round900.woff2":"ac3204e63503100f48928dea44b5280f8d885f9a05bbd2df53c6b857cec4ecb0","./round650.woff2":"4773bf65386f1cb0237d2b92a4e5d50725dbd1055ca683f3001dca67409ff8c8","./narration.js":"4f62c60a38969b93408d07cca9a87a6ab04e9a1a0882605094c86c991708fc41","./kids.js":"5e2b1320cc8e79b4784433e3d2e29f17301599083c9212dacd9618de886bac0d","./medals.js":"c25edcd6d670e87fe1160033c453cde8daa3ec7de4f180de0fecf079e696cb76","./kids.css":"8868793da2fb918e28beb87f5407eb0a317ba2cbe7c668d971e3c9d91af44918","./hero.png":"7c9a0ce7ae9d58b1eea89785579e1b9acb5a0ce49a11d71e48c24c60a754e1af","./panda.png":"6fd2e012999ba977b1651dcef33201e21842a2986efa21260d2544ac1ff288e9","./manifest.webmanifest":"e3f9ff06d9285cc78da8a0e03f7b3be963217206cbb4ad9d97ed6910ea37912a","./icon-192.png":"8786c729fc0e09ccf0f2ec771f08219f5458071e5b00b8c9c4d30509b2344daa","./icon-512.png":"3982482f381a55b69bce4185fe7e2212d27f383729dd6f091eabf531d16d961e","./apple-touch-icon.png":"9f6b4a67225fbbc74ce93e29e0fd3053aeea3aba89cd344d1bd4acf4cbc6a1e5"};
async function cachedAsset(path){
  if(!DIGESTS[path] || !self.crypto?.subtle)return null;
  try{
    const hit=await caches.match(path);
    if(!hit || !hit.ok)return null;
    const digest=await crypto.subtle.digest("SHA-256",await hit.clone().arrayBuffer());
    const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    if(hex===DIGESTS[path])return hit;
  }catch(_){ /* 缓存损坏或无法读取时走网络 */ }
  return null;
}
async function storeAsset(cache,path){
  const hit=await cachedAsset(path);
  if(hit)return cache.put(path,hit);
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),45000);
  try{
    const response=await fetch(path,{cache:"reload",signal:abort.signal});
    if(!response.ok)throw new Error("下载失败 "+path);
    if(path==="./index.html" && DIGESTS[path] &&
       !(await response.clone().text()).includes('class="ver">'+V.split("+")[0]+'<'))
      throw new Error("页面和缓存版本不一致");
    await cache.put(path,response);
  }finally{clearTimeout(timer)}
}
self.addEventListener("install", e=>{
  // 未完整安装时保留旧版。等待用户确认后再接管，不中断正在进行的练习。
  e.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await Promise.all(CRITICAL.map(path=>storeAsset(cache,path)));
    await cache.put("./",await cache.match("./index.html"));
    await Promise.allSettled(ASSETS.filter(a=>a!=="./" && !CRITICAL.includes(a))
      .map(path=>storeAsset(cache,path)));
  })());
});

self.addEventListener("message", (e) => {
  if (e.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        // 只清理本应用的缓存，别把同源下其它应用的缓存一起删了
        keys.filter((k) => (k.startsWith("panda-kids-") && k !== CACHE) ||
          (new URL(self.registration.scope).pathname==="/weiqi-6000/" && k==="gotest-v1.0.3+4af7da85faec"))
            .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // 只接管本站资源
  if (url.searchParams.has("dev")) return;      // 调试模式直连网络，不缓存

  e.respondWith(
    caches.match(req, { cacheName: CACHE, ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => {
        // 只有「页面导航」才配拿首页兜底。
        // 旧版对 data.js / app.js 也返回 index.html，浏览器拿到 HTML 当 JS 解析 → 白屏且无提示。
        if (req.mode === "navigate") return caches.match("./index.html", {cacheName: CACHE});
        return new Response("", { status: 503, statusText: "Offline asset missing" });
      });
    })
  );
});
