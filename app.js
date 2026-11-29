'use strict';

const $ = id => document.getElementById(id);
const KEY = 'mobile-angel-pricebook-v1';
const CACHE = 'mobile-angel-published-v1';
const TIERS = {medium:'Среднее качество', good:'Хорошее качество', original:'Оригинал'};
const tiers = Object.keys(TIERS);
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = value => value == null ? '—' : new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value)+' ₽';
const date = iso => iso ? iso.split('-').reverse().join('.') : 'не указана';
const base = value => String(value || '').normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim();
function modelKey(value) {
  return base(value).replace(/самсунг|самсун|samsyng/g,'samsung')
    .replace(/(?:айфон|аифон|ифон|iphonе|ipnone|iphon(?!e))/g,'iphone').replace(/эппл|apple/g,'')
    .replace(/iphone\s*(?:икс\s*эр|хр)/g,'iphonexr').replace(/iphone\s*(?:икс\s*эс|хс)/g,'iphonexs')
    .replace(/iphone\s*икс/g,'iphonex').replace(/^iphone\s*10$/,'iphonex').replace(/iphone\s*се/g,'iphonese')
    .replace(/сяоми|ксиаоми|ксиоми|хиаоми/g,'xiaomi').replace(/редми/g,'redmi').replace(/хуавей/g,'huawei')
    .replace(/хонор|хонер/g,'honor').replace(/хуавеи/g,'huawei').replace(/текно|техно/g,'tecno').replace(/поко/g,'poco').replace(/айпад/g,'ipad').replace(/спарк/g,'spark').replace(/виво/g,'vivo').replace(/оппо/g,'oppo').replace(/инфиникс/g,'infinix').replace(/реалми|реалме/g,'realme')
    .replace(/галакси/g,'galaxy').replace(/(?:xiaomi\s*(?=redmi|poco)|galaxy)/g,'')
    .replace(/про/g,'pro').replace(/макс/g,'max').replace(/плюс|\+/g,'plus').replace(/мини/g,'mini')
    .replace(/ноут(?!бук)|ноте|нот(?=\s*\d)/g,'note').replace(/ультра/g,'ultra').replace(/лайт/g,'lite')
    .replace(/[асеорхмткву]/g,c=>({'а':'a','с':'c','е':'e','о':'o','р':'p','х':'x','м':'m','т':'t','к':'k','в':'b','у':'y'}[c]))
    .replace(/[^\p{L}\d]/gu,'');
}
function serviceKey(value) {
  return base(value).replace(/диспле[йя]|экрана?/g,'дисплей').replace(/батарейк[аиу]|батаре[ийяю]|аккумулятор[а]?|акб/g,'акб')
    .replace(/раз[ъь]?ем[а]?/g,'разъем').replace(/конн?ектор[а]?/g,'коннектор').replace(/заменить|поменять|замены/g,'замена')
    .replace(/[^\p{L}\d]+/gu,' ').trim();
}
const identity = row => modelKey(row.model)+'|'+serviceKey(row.service);
const literal = row => base(row.model)+'|'+base(row.service);
const sortRows = rows => rows.sort((a,b)=>a.model.localeCompare(b.model,'ru',{numeric:true})||a.service.localeCompare(b.service,'ru'));
const hasName = value => typeof value==='string' && value.trim().length>0 && value.length<=150;
const validAmount = n => typeof n==='number' && Number.isFinite(n) && n>=0 && n<=100000000;
function manualRow(row) {
  if(!row || !hasName(row.model) || !hasName(row.service)) throw Error('Не указана модель или услуга');
  const out={model:row.model.trim(),service:row.service.trim()};
  for(const tier of tiers) {
    const raw=row[tier];
    if(raw==null || raw==='') {out[tier]=null;continue;}
    if((typeof raw!=='number' && (typeof raw!=='string'||!/^\d+$/.test(raw))) || !validAmount(Number(raw)) || !Number.isSafeInteger(Number(raw))) throw Error('Проверьте сумму в рублях');
    out[tier]=Number(raw);
  }
  if(tiers.every(k=>out[k]===null)) throw Error('Укажите хотя бы одну цену');
  return out;
}
function checkStats(s) {
  if(!s || !Number.isSafeInteger(s.count)||s.count<1||!['mean','min','max','median'].every(k=>validAmount(s[k]))||s.min<=0||s.min>s.median||s.median>s.max||s.min>s.mean||s.mean>s.max||(s.last==null?s.datedCount!==0:!/^\d{4}-\d{2}-\d{2}$/.test(s.last))) throw Error('Некорректная статистика');
  for(const w of Object.values(s.windows||{})) {
    for(const segment of [w.current,w.previous]) if(segment && (!Number.isInteger(segment.count)||segment.count<1||!validAmount(segment.mean))) throw Error('Некорректный период');
  }
}
function checkedBook(book) {
  if(book?.schemaVersion!==1 || !hasName(book.version) || !Array.isArray(book.entries)) throw Error('Неверная версия общего прайса');
  const keys=new Set();
  for(const r of book.entries) {
    if(!hasName(r.model)||!hasName(r.service)||keys.has(identity(r))) throw Error('Некорректная или повторная позиция');
    keys.add(identity(r));
    if(r.approved) manualRow({...r.approved,model:r.model,service:r.service});
    if(r.history) checkStats(r.history);
    if(r.overall) checkStats(r.overall);
    for(const [tier,s] of Object.entries(r.qualityHistory||{})){if(!tiers.includes(tier)) throw Error('Неизвестное качество');checkStats(s);}
    if(!r.approved&&!r.history&&!Object.keys(r.qualityHistory||{}).length) throw Error('Пустая позиция');
  }
  return book;
}
let local=[], published=null, fresh=false, locked=false, editing=null, shown=40, entries=[], selected=null, timer;
function readLocal() {
  try {
    const raw=localStorage.getItem(KEY);
    const data=raw===null?[]:JSON.parse(raw);
    if(!Array.isArray(data)) throw Error();
    local=data.map(manualRow);
    if(raw!==null && !localStorage.getItem(KEY+'-original')) localStorage.setItem(KEY+'-original',raw);
    locked=false;
  } catch { locked=true; }
}
function saveLocal(next) {
  if(locked){alert('Исходные записи недоступны. Скачайте резервную копию перед восстановлением.');return false;}
  try {
    const prev=localStorage.getItem(KEY);
    if(JSON.stringify(local)!==JSON.stringify((prev?JSON.parse(prev):[]).map(manualRow))) {
      readLocal();resetForm();refresh();alert('Прайс изменился в другой вкладке. Проверьте новые данные и повторите изменение.');return false;
    }
    if(prev!==null) localStorage.setItem(KEY+'-backup',prev);
    localStorage.setItem(KEY,JSON.stringify(next));local=next;return true;
  } catch {alert('Браузер не сохранил изменения. Скачайте резервную копию.');return false;}
}
function rebuild() {
  const rows=(published?.entries||[]).map(r=>({...r}));
  const byKey=new Map(rows.map(r=>[identity(r),r]));
  for(const r of local) {
    let item=byKey.get(identity(r));
    // Older backups may contain two spellings of the same pair. Keep both editable.
    if(!item || item.local){item={model:r.model,service:r.service};rows.push(item);}
    item.local=r;
  }
  entries=sortRows(rows).map(row=>Object.assign(row,{mk:modelKey(row.model),aliases:(published?.modelAliases?.[row.model] || []).map(modelKey),sk:serviceKey(row.service)}));
}
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(timer);timer=setTimeout(()=>$('toast').classList.remove('show'),2700);}
function showSync(state) {
  $('sync').textContent=state;
  $('sourceStatus').textContent=published?'Версия '+published.version+' · '+published.entries.length+' общих позиций.':'Общий прайс пока недоступен.';
  if(locked)$('sourceStatus').textContent+=' Проверьте резервную копию локального прайса.';
  $('publishFile').disabled=!fresh || locked;
}
async function loadBook(){
  try{
    const response=await fetch('./pricebook.json',{cache:'no-store'});
    if(!response.ok)throw Error();
    published=checkedBook(await response.json());fresh=true;
    try{localStorage.setItem(CACHE,JSON.stringify(published));showSync('Общий прайс');}
    catch{showSync('Общий прайс · без офлайн-копии');}
  }catch{fresh=false;showSync(published?'Сохранённая версия':'Только ручные цены');}
  refresh();
}
function summary(s){
  if(s.count===1)return '1 ремонт · данных недостаточно';
  return 'Ремонтов: '+s.count+(s.count<5?' · небольшая выборка':'')+' · последняя известная дата '+date(s.last);
}
function historyView(s,title){
  let periods='';
  for(const m of [3,6,12]){
    const w=s.windows?.[m];if(!w)continue;
    const v=x=>x?money(x.mean)+' ('+x.count+')':'—';
    const diff=w.current&&w.previous?w.current.mean-w.previous.mean:null;
    const change=diff===null?'—':(diff>0?'+':'')+money(Math.round(diff*100)/100);
    periods+='<tr><th>'+m+' мес.</th><td>'+v(w.current)+'</td><td>'+v(w.previous)+'</td><td>'+change+'</td></tr>';
  }
  const recent=s.windows?.[3]?.current;
  const recentText=recent&&recent.count<s.count?'<p>За последние 3 месяца · '+money(recent.mean)+' ('+recent.count+' рем.)</p>':'';
  const cutoff=published?.asOf?' по '+date(published.asOf):'';
  return '<section class="history"><h3>'+esc(title)+'</h3><p class="estimate">'+money(s.mean)+'</p><p>'+summary(s)+'</p>'+recentText+'<p class="help">Предварительная цена. Уточните стоимость перед согласованием.</p><details><summary>Статистика ремонта</summary><p>Медиана '+money(s.median)+' · минимум '+money(s.min)+' · максимум '+money(s.max)+'</p><p>Последняя известная дата ремонта · '+date(s.last)+'</p>'+(s.datedCount<s.count?'<p>Без даты закрытия: '+(s.count-s.datedCount)+'. Эти ремонты учтены только в общей статистике.</p>':'')+''+(periods?'<p class="help">Сравнение с предыдущим периодом той же длины'+esc(cutoff)+'. В скобках — число ремонтов.</p><div class="trend-scroll" tabindex="0" aria-label="Сравнение периодов"><table><thead><tr><th>Период</th><th>Средняя (ремонтов)</th><th>До этого</th><th>Изменение</th></tr></thead><tbody>'+periods+'</tbody></table></div>':'')+'</details></section>';
}
function showFound(r){
  selected=r;
  const cards=tiers.map(k=>{
    const pub=r.approved?.[k],loc=r.local?.[k],h=r.qualityHistory?.[k];
    const val=pub??loc??h?.mean,source=pub!=null?'Утверждено · общий прайс':loc!=null?'Утверждено на устройстве':h?'Ориентир · '+summary(h):'Цена не указана';
    return '<div class="price-card"><div class="price-label">'+TIERS[k]+'</div><div><div class="price-value">'+money(val)+'</div><div class="price-source">'+esc(source)+'</div>'+(pub!=null&&loc!=null&&loc!==pub?'<div class="price-source">На устройстве '+money(loc)+'</div>':'')+'</div></div>';
  }).join('');
  $('result').innerHTML='<div class="result-heading"><div><div class="result-title">'+esc(r.model)+'</div><div class="result-service">'+esc(r.service)+'</div></div><button class="btn outline tiny" id="copy">Копировать цены</button></div><div class="price-grid">'+cards+'</div>'+ (r.history?historyView(r.history,'Ориентир по истории ремонтов · качество не указано'):'')+tiers.filter(k=>r.qualityHistory?.[k]).map(k=>historyView(r.qualityHistory[k],'История · '+TIERS[k])).join('')+(r.overall&&r.history?'<details class="history"><summary>Все ремонты по этой услуге</summary>'+historyView(r.overall,'Все качества вместе')+'</details>':'')+'<button class="btn secondary tiny" type="button" id="editFound">Ввести утверждённые цены</button>';
  $('editFound').onclick=()=>{
    const existing=local.findIndex(old=>identity(old)===identity(r));
    editPrices({...r.approved,...r.local,model:r.model,service:r.service},existing<0?null:existing);
  };
  $('copy').onclick=()=>copyPrices(r);
}
async function copyPrices(r){
  const lines=[r.model+' — '+r.service];
  for(const k of tiers){const v=r.approved?.[k]??r.local?.[k];const h=r.qualityHistory?.[k];if(v!=null)lines.push(TIERS[k]+': '+money(v));else if(h)lines.push(TIERS[k]+' — предварительно '+money(h.mean)+' ('+summary(h)+')');}
  if(r.history)lines.push('Ориентир по истории ремонтов: '+money(r.history.mean)+' ('+summary(r.history)+'). Требует подтверждения.');
  const text=lines.join('\n');
  try{if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(text);else{const el=document.createElement('textarea');el.value=text;document.body.append(el);el.select();const ok=document.execCommand('copy');el.remove();if(!ok)throw Error();}toast('Цены скопированы');}catch{alert(text);}
}
function options(id,values){$(id).replaceChildren(...[...new Set(values)].sort((a,b)=>a.localeCompare(b,'ru',{numeric:true})).map(s=>new Option(s,s)));}
function serviceOptions(){const m=modelKey($('model').value);const exact=entries.filter(r=>r.mk===m||r.aliases.includes(m));options('services',(exact.length?exact:entries).map(r=>r.service));}
function matchesService(key,q){return q.split(' ').every(word=>key.includes(word));}
function search(required=false){
  selected=null;const m=modelKey($('model').value),s=serviceKey($('service').value);
  const matches=$('matches');matches.hidden=true;matches.replaceChildren();
  const exact=m&&s?entries.filter(r=>(r.mk===m||r.aliases.includes(m))&&r.sk===s):[];
  if(exact.length===1){showFound(exact[0]);return;}
  let candidates=(m||s)?entries.filter(r=>(!m||r.mk.includes(m)||r.aliases.some(a=>a.includes(m)))&&(!s||matchesService(r.sk,s))):[];
  candidates.sort((a,b)=>Number(b.mk===m)-Number(a.mk===m)||Number(b.sk===s)-Number(a.sk===s));
  const note=!(m||s)?'Введите модель устройства и вид ремонта.':candidates.length?'Выберите модель и услугу из списка.':required?'По этому запросу цена не найдена. Проверьте модель или уточните работу у мастера.':'Подходящих позиций пока нет.';
  $('result').innerHTML='<div class="empty-result">'+note+'</div>';
  if(!candidates.length)return;matches.hidden=false;
  matches.innerHTML='<p class="matches-title">Подходящие варианты</p><div class="match-list">'+candidates.slice(0,10).map((r,i)=>'<button class="match" type="button" data-i="'+i+'"><span><strong>'+esc(r.model)+'</strong><small>'+esc(r.service)+'</small></span><span>›</span></button>').join('')+'</div>'+(candidates.length>10?'<p class="help">Найдено '+candidates.length+' · уточните запрос.</p>':'');
  matches.onclick=e=>{const b=e.target.closest('[data-i]');if(!b)return;const r=candidates[b.dataset.i];$('model').value=r.model;$('service').value=r.service;serviceOptions();showFound(r);matches.hidden=true;};
}
function renderRows(){
  const term=base($('filter').value);const records=local.map((r,i)=>({r,i})).filter(({r})=>!term||modelKey(r.model).includes(modelKey(term))||matchesService(serviceKey(r.service),serviceKey(term)));
  $('count').textContent=String(local.length);$('rows').innerHTML=records.slice(0,shown).map(({r,i})=>'<div class="entry"><div class="entry-body"><div class="entry-title">'+esc(r.model)+'</div><div class="entry-sub">'+esc(r.service)+'</div><div class="entry-prices">'+tiers.filter(k=>r[k]!=null).map(k=>'<span>'+TIERS[k]+' '+money(r[k])+'</span>').join('')+'</div></div><div class="entry-actions"><button class="btn secondary tiny" data-edit="'+i+'">Изменить</button><button class="btn danger tiny" data-remove="'+i+'">Удалить</button></div></div>').join('') || '<div class="admin-empty">Ручных цен по этому запросу нет.</div>';
  $('more').hidden=shown>=records.length;
}
function refresh(){rebuild();options('models',entries.map(r=>r.model));serviceOptions();renderRows();search();}
function resetForm(){$('priceForm').reset();editing=null;$('cancel').hidden=true;$('formTitle').textContent='Добавить услугу';}
$('priceForm').onsubmit=e=>{
  e.preventDefault();
  try{const r=manualRow({model:$('editModel').value,service:$('editService').value,...Object.fromEntries(tiers.map(k=>[k,$(k).value]))});
    if(local.some((other,i)=>i!==editing&&identity(other)===identity(r)))throw Error('Эта позиция уже есть в ручном прайсе. Нажмите «Изменить».');
    const next=[...local];if(editing===null)next.push(r);else next[editing]=r;
    if(!saveLocal(sortRows(next)))return;resetForm();$('model').value=r.model;$('service').value=r.service;refresh();toast('Ручные цены сохранены');}
  catch(err){alert(err.message);}
};
$('rows').onclick=e=>{const b=e.target.closest('button');if(!b)return;const i=Number(b.dataset.edit??b.dataset.remove),r=local[i];if(!r)return;
  if(b.hasAttribute('data-remove')){if(confirm('Удалить ручную цену для '+r.model+' — '+r.service+'?')&&saveLocal(local.filter((_,j)=>i!==j))){resetForm();refresh();}return;}
  editPrices(r,i);
};
function editPrices(r,index) {
  editing=index;
  $('editModel').value=r.model;
  $('editService').value=r.service;
  for(const k of tiers)$(k).value=r[k]??'';
  $('editor').open=true;
  $('cancel').hidden=false;
  $('formTitle').textContent='Утверждённые цены на устройстве';
  $('editModel').focus();
}
function download(name,content){const url=URL.createObjectURL(new Blob([content],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}
$('export').onclick=()=>{try{download('mobile-angel-pricebook.json',locked?localStorage.getItem(KEY)??'[]':JSON.stringify(local,null,2));}catch{alert('Браузер не разрешил чтение резервной копии.');}};
$('publishFile').onclick=()=>{
  if(!fresh||!published||locked)return;
  try {
    const out=structuredClone(published), by=new Map(out.entries.map(r=>[identity(r),r]));
    const localKeys=new Set();
    for(const r of local){const key=identity(r);if(localKeys.has(key))throw Error('Сначала объедините варианты написания в ручном прайсе');localKeys.add(key);
      let entry=by.get(key);if(!entry){entry={model:r.model,service:r.service};out.entries.push(entry);by.set(key,entry);}
      entry.approved=Object.fromEntries(tiers.map(k=>[k,r[k]??entry.approved?.[k]??null]));
    }
    out.version=new Date().toISOString();sortRows(out.entries);checkedBook(out);download('pricebook.json',JSON.stringify(out,null,2));
  }catch(err){alert(err.message);}
};
$('importBtn').onclick=()=>$('importFile').click();
$('importFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;
  try{if(f.size>5_000_000)throw Error('Файл слишком большой');const parsed=JSON.parse(await f.text());
    if(!Array.isArray(parsed)||parsed.length>10000)throw Error('Выберите резервную копию ручных цен');const incoming=parsed.map(manualRow);
    const keys=new Set();for(const r of incoming){if(keys.has(literal(r)))throw Error('В файле есть дубли');keys.add(literal(r));}
    const by=new Map(local.map(r=>[literal(r),r]));let replaced=0;
    for(const r of incoming){if(by.has(literal(r)))replaced++;by.set(literal(r),r);}
    if(!confirm('Добавить '+(incoming.length-replaced)+' позиций и заменить совпадающих: '+replaced+'?'))return;
    if(saveLocal(sortRows([...by.values()]))){resetForm();refresh();toast('Ручные цены загружены');}
  }catch(err){alert(err.message);}finally{e.target.value='';}};
$('find').onclick=()=>search(true);$('model').oninput=()=>{serviceOptions();search();};$('service').oninput=()=>search();
$('reset').onclick=()=>{$('model').value='';$('service').value='';serviceOptions();search();$('model').focus();};
for(const id of ['model','service'])$(id).onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search(true);if(id==='model'&&!$('service').value)$('service').focus();}};
$('filter').oninput=()=>{shown=40;renderRows();};$('more').onclick=()=>{shown+=40;renderRows();};$('cancel').onclick=resetForm;
document.addEventListener('keydown',e=>{if(e.key==='/'&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)&&!e.ctrlKey&&!e.metaKey){e.preventDefault();$('model').focus();}});
window.addEventListener('storage',e=>{if(e.key===KEY||e.key===null){readLocal();resetForm();refresh();}});
readLocal();try {const cached=localStorage.getItem(CACHE);if(cached)published=checkedBook(JSON.parse(cached));}catch{}
refresh();loadBook();window.addEventListener('online',loadBook);
if('serviceWorker' in navigator && location.protocol!=='file:') navigator.serviceWorker.register('./sw.js').catch(()=>{});
