const CACHE='mobile-angel-shell-20261129-v1';
const assets=['./','./index.html','./app.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(assets)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(names=>Promise.all(names.filter(k=>k.startsWith('mobile-angel-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||!assets.some(p=>new URL(p,self.registration.scope).href===e.request.url))return;
  e.respondWith(fetch(e.request).then(async r=>{
    if(!r.ok)throw Error('Unavailable');const cache=await caches.open(CACHE);await cache.put(e.request,r.clone());return r;
  }).catch(()=>caches.match(e.request)));
});
