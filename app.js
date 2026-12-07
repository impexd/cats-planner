"use strict";
const tg = window.Telegram?.WebApp;
const standalone = window.PlannerStandalone;
const authorized = () => !!(tg?.initData || standalone?.hasSession());
tg?.ready();
tg?.expand();

function plannerScroller(){return document.documentElement.classList.contains('planner-iphone-pwa')?document.getElementById('plannerScroll'):null}
function plannerScrollY(){return plannerScroller()?.scrollTop??window.scrollY}
function plannerScrollTo(...args){const scroller=plannerScroller();if(scroller)scroller.scrollTo(...args);else window.scrollTo(...args)}

// 1.1.1: the document retains window scrolling; only modal sizing follows the
// visual viewport. Do not shrink the document to keyboard height or pinch zoom.
(function installPlannerViewport(){
 const root=document.documentElement,v=window.visualViewport;
 const installed=()=>!tg?.initData&&(navigator.standalone===true||matchMedia('(display-mode: standalone)').matches);
 // Only the installed iPhone canvas uses full screen metrics; dialogs keep the visual viewport.
 const iphonePwa=()=>installed()&&/iPhone|iPod/i.test(navigator.userAgent);
 let fullHeight=0,lastWidth=0,lastScreenHeight=0;
 let frame=0;
 function update(){
  frame=0;const h=Math.max(1,root.clientHeight||0,window.innerHeight||0);
  root.classList.toggle('planner-installed',installed());
  const ios=iphonePwa();root.classList.toggle('planner-iphone-pwa',ios);
  const w=window.innerWidth,sh=window.screen.height,sw=window.screen.width;
  if(Math.abs(w-lastWidth)>2||sh!==lastScreenHeight){fullHeight=0;lastWidth=w;lastScreenHeight=sh;}
  const screenFits=ios&&sh>=sw&&Math.abs(sw-w)<=2&&sh>=h&&sh-h<=100;
  if(ios)fullHeight=Math.max(fullHeight,h,screenFits?sh:0);else fullHeight=h;
  root.style.setProperty('--planner-full-height',Math.round(fullHeight)+'px');
  const unzoomed=!v||Math.abs(v.scale-1)<0.05;
  const vh=unzoomed&&v&&v.height>0?Math.min(h,v.height):h;
  const top=unzoomed&&v?Math.max(0,Math.min(h-vh,v.offsetTop||0)):0;
  const gap=Math.max(0,h-vh-top);
  const active=document.activeElement;
  const keyboard=unzoomed&&(h-vh>100)&&!!active?.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]),textarea,[contenteditable=true]');
  const set=(key,value)=>{const px=Math.round(value)+'px';if(root.style.getPropertyValue(key)!==px)root.style.setProperty(key,px)};
  set('--planner-layout-height',h);set('--planner-vv-height',vh);set('--planner-vv-top',top);set('--planner-vv-bottom',gap);
  root.classList.toggle('planner-keyboard',keyboard);
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(update)}
 update();for(const event of ['resize','orientationchange','pageshow','focusin','focusout'])window.addEventListener(event,schedule,{passive:true});
 v?.addEventListener('resize',schedule,{passive:true});v?.addEventListener('scroll',schedule,{passive:true});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()});
 try{tg?.onEvent?.('viewportChanged',schedule)}catch{}
})();


const $ = (id) => document.getElementById(id);
let state = { items: [], categories: [], uid: 0, enabled: true, profiles: [], dates: [], prefs: null };
let page = 'home', cat = null, editing = null, month = new Date(), selectedDay = null, loading = false, showHiddenCategories = false, editingCategory = null, listOrigin = 'home';

const defaultCategoryColors = ['#8b6fbf','#f59eb1','#7d85e8','#7e96d9','#88c7d8','#f7b686','#a98fe0','#94c7a8'];
const defaultIcons = ['📋','🎁','🎬','📍','🛒','✈️','📅','💡'];

function node(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function btn(text, fn, cls='secondary') {
  const b = node('button', text, cls);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
function error(e) { $('error').textContent = e?.message || String(e); }

async function api(path, method='GET', body, generation=state.generation) {
  if(!authorized())throw Error('Войдите в приложение с подключением к интернету');
  const secretMessage=path==='secret-message';
  const endpoint=secretMessage?window.PLANNER_API.replace(/\/planner\/?$/,'/secret-message'):window.PLANNER_API+'/api/'+path;
  const r = await fetch(endpoint, {
    method,
    headers: {
      'X-Telegram-Init-Data': tg?.initData || '',
      ...(!tg?.initData ? standalone?.headers() : {}),
      'Content-Type': 'application/json',
      'X-Planner-Generation': String(generation||''),
      ...(secretMessage?{'Authorization':'Bearer '+window.PLANNER_ANON_KEY}: {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store'
  });
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) {const e=Error(typeof data.detail==='string'?data.detail:'Проверьте введённые данные');e.status=r.status;if(r.status===401&&!tg?.initData)standalone?.invalid(e.message);throw e;}
  if (path === 'items' && method === 'POST' && data?.ok !== true) {
    throw Error('Сервер не подтвердил создание записи');
  }
  return data;
}
let refreshTask;
function refresh() {
  if (loading) return refreshTask;
  refreshTask=refreshNow(); return refreshTask;
}
async function refreshNow() {
  loading = true; document.body.classList.add('syncing');
  try {
    const next=await api('state'); if(state.generation&&next.generation&&state.generation!==next.generation){pendingWrites.clear();editorDrafts.clear();psClearTransient();settingsTimers.forEach(t=>clearTimeout(t));settingsTimers.clear();for(const d of document.querySelectorAll('dialog[open]'))d.close();cat=null;layoutOverride=null;collapsedMemory.clear();listScrollMemory.clear();settingsFailed={};go('home');try{for(const k of Object.keys(localStorage))if(k==='cats-layout-'+state.uid||k==='cats-haptic-'+state.uid||k.startsWith('cats-collapse-'+state.uid+'-'))localStorage.removeItem(k)}catch{}} if(vaultKey&&Number(next.uid)!==vaultUid){vaultKey=null;vaultUid=0;pendingWrites.clear();editorDrafts.clear();psClearTransient()} if(state.uid&&Number(next.uid)!==Number(state.uid))psClearTransient();const same=JSON.stringify(next)===JSON.stringify(state); state=next; void persistVault(); connectionState(pendingWrites.size?'Ожидают отправки: '+pendingWrites.size:''); $('error').textContent=''; if(same){updateUnread();followPlanRoute();if(page==='list')renderQueuedRecords();return;}
    applyPrefs();
    if (!cat && state.categories.length) cat = visibleCategories()[0]?.id ?? state.categories[0].id;
    $('error').textContent = '';
    render();
    followPlanRoute();
    updateUnread();
  } catch (e) { error(e); if(e.status===401||e.status===403){vaultKey=null;vaultUid=0;state={items:[],categories:[],uid:0,enabled:false,profiles:[],dates:[],prefs:null};pendingWrites.clear();editorDrafts.clear();psClearTransient();for(const d of document.querySelectorAll('dialog[open]'))d.close();go('home');connectionState('Откройте приложение через Telegram заново')}else{connectionState('Нет связи · показаны последние данные');if(!state.uid&&!e.status)void offerVaultUnlock()} }
  finally { loading = false; document.body.classList.remove('syncing'); }
}
async function mutate(path, method, body) {
  try {
    await api(path, method, body);
    if(loading) await refreshTask;
    await refresh();
    haptic(true);
    return true;
  } catch (e) {
    error(e);
    return false;
  }
}
function go(p) {
  if(p!==page){bulkMode=false;bulkSelected.clear();}
  const changed=page!==p;if(changed&&page==='list')listScrollMemory.set(cat,plannerScrollY()); page = p;
  for (const s of ['home','list','books','calendar','stats','more','searchPage']) $(s).hidden = s !== p;
  render();
  if(changed){plannerScrollTo(0,p==='list'?(listScrollMemory.get(cat)||0):0);haptic(false);}else if(p!=='list'){plannerScrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});}
}
function local(s) {
  return s ? new Date(s).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }) : '';
}
function relativeDate(s){if(!s)return '';const d=new Date(s),now=new Date();if(!Number.isFinite(+d))return '';const day=x=>Date.UTC(x.getFullYear(),x.getMonth(),x.getDate())/86400000;const n=day(d)-day(now),time=d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});return (n===0?'Сегодня':n===1?'Завтра':n===-1?'Вчера':n>1&&n<7?'Через '+n+' '+(n<5?'дня':'дней'):d.toLocaleDateString('ru-RU',{dateStyle:'medium'}))+' · '+time;}
function localInput(s) {
  if (!s) return '';
  const d = new Date(s);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function daykey(d) { return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`; }
function hexToRgba(hex, alpha=0.22){
  const h = (hex||'#8b6fbf').replace('#','');
  const v = h.length===3 ? h.split('').map(x=>x+x).join('') : h;
  const n = parseInt(v,16);
  if (!Number.isFinite(n)) return `rgba(139,111,191,${alpha})`;
  const r=(n>>16)&255, g=(n>>8)&255, b=n&255;
  return `rgba(${r},${g},${b},${alpha})`;
}
function sortedCategories() {
  const order=state.prefs?.category_order||[],rank=new Map(order.map((id,i)=>[Number(id),i]));return [...state.categories].sort((a,b)=>(rank.get(Number(a.id))??1e9)-(rank.get(Number(b.id))??1e9)||(a.sort_order??0)-(b.sort_order??0)||a.id-b.id);
}
function visibleCategories() {
  return sortedCategories().filter(c => categoryType(c)!=='calendar'||c.wishlist_owner||state.items.some(r=>r.category===c.id&&!r.due)).filter(c=>showHiddenCategories||!c.archived);
}
function categoryType(c){return c?.wishlist_owner?'wish':c?.system_type||({'Наши дела':'task','Что посмотреть':'movie','Куда сходить':'place','Покупки':'shopping','Путешествия':'travel','Календарь':'calendar','Наши идеи':'idea'}[c?.name]||'custom')}
function categoryName(c){if(!c.wishlist_owner)return c.name;const name=(state.profiles||[]).find(p=>Number(p.id)===Number(c.wishlist_owner))?.name?.trim();return Number(c.wishlist_owner)===Number(state.uid)?'Мой вишлист':name?'Вишлист · '+name:'Вишлист партнёра'}
function catById(id) { return state.categories.find(c => c.id === id); }
const BOOK_TAG='книга';
function isBookItem(r){return (r.tags||[]).includes(BOOK_TAG)}
function itemsInCat(id) { return state.items.filter(r => r.category === id && !isBookItem(r)); }
function activeItemsInCat(id) { return state.items.filter(r => r.category === id && !r.done && !isBookItem(r)); }

function layoutMode(){try{return localStorage.getItem('cats-layout-'+state.uid)==='list'?'list':'tiles'}catch{return 'tiles'}}
let layoutOverride=null;
function currentLayout(){return layoutOverride?.uid===state.uid?layoutOverride.mode:state.prefs?.layout||layoutMode()}
async function setLayout(mode){layoutOverride={uid:state.uid,mode};render();try{localStorage.setItem('cats-layout-'+state.uid,mode)}catch{}await mutate('profile','PUT',{layout:mode});layoutOverride=null;render()}
function categoryCard(c) {
  const el = node('article', undefined, 'tile');
  el.dataset.kind=categoryType(c);
  el.dataset.glyph=categoryGlyph(c.icon)||'';
  el.style.setProperty('--cat-soft', hexToRgba(c.color || '#8b6fbf'));
  if (c.archived) el.classList.add('archived');
  const open = btn('', ()=>openList(c.id,'active','home'), 'tile-open');
  const icon=node('span',undefined,'tile-icon'); icon.style.color=c.color||'var(--accent)';const symbol=categoryGlyph(c.icon);if(c.wishlist_owner){icon.append(psAvatar(c.wishlist_owner,'ps-avatar-category'));}else if(symbol)icon.append(lineIcon(symbol));else icon.textContent=c.icon||'📁';
  const content=node('span',undefined,'tile-content');
  const active=activeItemsInCat(c.id).length,total=itemsInCat(c.id).length;content.append(node('strong',categoryName(c)));if(state.prefs?.category_compact&&currentLayout()==='list'){if(active)content.append(node('small',String(active),'hf-count'));if(c.archived)content.append(node('small','Скрыта','hf-hidden'));}else if(total||c.archived)content.append(node('small',[active?active+' активных':'',total?total+' всего':'',c.archived?'скрыта':''].filter(Boolean).join(' · ')));
  open.append(icon,content);
  const manage=btn('',()=>openCategoryDialog(c),'mini-btn');manage.append(lineIcon('dots'));bindLongPress(open,()=>openCategoryDialog(c));
  manage.setAttribute('aria-label','Управление: '+categoryName(c));
  el.append(open,manage);return el;
}
function openList(id,filter='active',origin='home') {
  if(cat!==id){if(page==='list')listScrollMemory.set(cat,plannerScrollY());bulkMode=false;bulkSelected.clear()}cat=id; listOrigin=origin; $('search').value=''; $('filter').value=filter; $('subFilter').value='';$('tagFilter').value='';
  $('back').textContent=origin==='stats'?'‹ Статистика':'‹ Все списки'; go('list');
}

const expandedRecords=new Set();
// Shared record renderer for all categories and collection contexts.
function recordActionMenu(r,mode,opener){
 const d=node('dialog',undefined,'hf4-record-menu glass-confirm'),head=node('div',undefined,'editor-heading'),close=btn('',()=>d.close(),'secondary editor-close');close.append(lineIcon('close'));close.setAttribute('aria-label','Закрыть');head.append(node('h2','Действия записи'),close);d.append(head,node('p',r.title,'hf4-menu-caption'));
 const list=node('div',undefined,'hf4-menu-list');const action=(label,icon,fn,danger=false)=>{const b=btn('',()=>{d.close();fn()},'secondary hf4-menu-action'+(danger?' hf4-danger':''));b.append(node('span',label),lineIcon(icon));list.append(b)};
 if(mode==='archive'||mode==='trash'){action('Восстановить','history',()=>life(r,mode==='archive'?'unarchive':'restore'));if(mode==='archive')action('В корзину','trash',()=>life(r,'trash',true),true);if(mode==='trash')action('Удалить навсегда','trash',()=>purgeRecord(r),true)}else{
 action('Редактировать','edit',()=>edit(r));action('Комментарии','chat',()=>openComments(r));if(!r.done)action('Перенести срок','calendar',()=>psPostpone(r));action('Сохранить как шаблон','copy',()=>psSaveTemplate(r));action(r.pinned?'Открепить':'Закрепить','hf4pin',()=>coupleMutate('items/'+r.id,'PUT',{...r,pinned:!r.pinned}));action('Дублировать','copy',()=>duplicateRecord(r));action('Переместить','folder',()=>moveRecord(r));action('В архив','archive',()=>life(r,'archive'));action('В корзину','trash',()=>life(r,'trash',true),true)}
 d.append(list);document.body.append(d);opener.setAttribute('aria-expanded','true');d.addEventListener('close',()=>{d.remove();opener.setAttribute('aria-expanded','false');if(opener.isConnected&&!document.querySelector('dialog[open]:not(#libraryDialog)'))opener.focus({preventScroll:true})},{once:true});d.showModal();d.addEventListener('click',e=>{if(e.target===d){const b=d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)d.close()}});
}
function entry(r,context='mixed',options={}) {
 const mode=typeof context==='string'?context:'mixed',library=mode==='archive'||mode==='trash';const el=node('article',undefined,'entry compact-record hf4-record'+(r.done?' hf4-done':'')+(library?' hf4-library-record':''));el.dataset.recordId=String(r.id);el.dataset.recordContext=mode;
 const catObj=catById(r.category),head=node('div',undefined,'record-head');
 const check=btn('',async()=>{check.disabled=true;if(!await mutate('items/'+r.id,'PUT',{...r,done:!r.done,private:!!r.private})){check.disabled=false;showMessage($('error').textContent)}},'secondary record-check');check.append(lineIcon(r.done?'checkCircle':'circle'));check.setAttribute('aria-label',r.done?'Вернуть в активные':'Отметить выполненным');check.setAttribute('aria-pressed',String(!!r.done));if(library){check.disabled=true;check.tabIndex=-1;check.setAttribute('aria-label',r.done?'Выполнено':'Не выполнено')}
 const content=node('div',undefined,'hf4-record-content'),key=mode+':'+r.id,details=node('div',undefined,'record-details');details.hidden=!expandedRecords.has(key);
 const title=btn('',()=>{details.hidden=!details.hidden;if(details.hidden)expandedRecords.delete(key);else expandedRecords.add(key);title.setAttribute('aria-expanded',String(!details.hidden))},'secondary record-title');title.setAttribute('aria-expanded',String(!details.hidden));if(r.pinned)title.append(lineIcon('hf4pin'));if(r.private)title.append(lineIcon('lock'));title.append(node('span',r.title));title.setAttribute('aria-label',[r.pinned?'Закреплено':'',r.private?'Только мне':'',r.title].filter(Boolean).join(' · '));if(r.done)title.classList.add('completed');content.append(title);
 const meta=node('div',undefined,'hf4-record-meta meta');const addMeta=(icon,text)=>{if(!text)return;const span=node('span',undefined,'hf4-meta-part');if(icon)span.append(lineIcon(icon));span.append(node('span',text));meta.append(span)};
 if(mode!=='category'&&catObj&&!(mode==='today'&&categoryType(catObj)==='calendar'))addMeta(categoryGlyph(catObj.icon)||'folder',categoryName(catObj));if(r.assignee&&r.assignee!=='both')addMeta('',(r.assignee==='owner')===(Number(r.owner)===Number(state.uid))?'Мне':'Партнёру');if(r.priority&&r.priority!=='normal')addMeta('flag',r.priority==='high'?'Высокий':'Низкий');if(r.due&&mode!=='calendar')addMeta(options.dueTimeOnly?'hf5clock':'calendar',options.dueTimeOnly?(r.ps_all_day?'Весь день':new Date(r.due).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})):r.ps_all_day?psPeriod(r):relativeDate(r.due));if(r.reminder)addMeta('bell',relativeDate(r.reminder));if(r.ps_qty)addMeta('',r.ps_qty);if(mode==='category'&&catObj&&categoryType(catObj)==='shopping'&&!r.private)addMeta('check','В общем списке');if(r.ps_year||r.ps_minutes)addMeta('',[r.ps_year,r.ps_minutes?r.ps_minutes+' мин':''].filter(Boolean).join(' · '));if(r.ps_address)addMeta('folder',r.ps_address);if(r.ps_end||(r.ps_all_day&&mode==='calendar'))addMeta('calendar',psPeriod(r));if(r.ps_reminders?.length)addMeta('bell','Ещё '+r.ps_reminders.length+' напом.');if(r.price!=null&&r.price!=='')addMeta('',rub(r.price));if(r.subcategory)addMeta('',r.subcategory);if(r.checklist?.length)addMeta('checklist',r.checklist.filter(x=>x.done).length+'/'+r.checklist.length);if(r.comment_count>0)addMeta('chat',String(r.comment_count));if(r.link){const tag=slTag(r.link);if(tag)meta.append(tag);}if(library)addMeta('',(mode==='archive'?'В архиве: ':'Удалено: ')+local(r.deleted_at||r.archived_at));if(meta.children.length)content.append(meta);if(r.notes)content.append(node('p',r.notes,'hf4-note-preview'));
 head.append(check,content);if(r.photo){const img=node('img',undefined,'cover hf4-thumb');img.alt='Фото записи';img.loading='lazy';head.append(img);setItemImage(img,r.photo,r.id,true)}const menu=btn('',()=>recordActionMenu(r,mode,menu),'secondary record-menu');menu.append(lineIcon('dots'));menu.setAttribute('aria-label','Действия записи');menu.setAttribute('aria-haspopup','dialog');menu.setAttribute('aria-expanded','false');head.append(menu);el.append(head);
 details.append(node('div',[r.repeat_rule&&r.repeat_rule!=='none'?'Повтор: '+repeatLabel(r.repeat_rule):'',r.done&&r.completed_at?'Выполнено '+local(r.completed_at):'',''].filter(Boolean).join(' · '),'meta'));if(r.notes)details.append(node('p',r.notes));if(r.link)slDetails(r,details);
 const author=node('div',undefined,'ps-author');author.append(psAvatar(r.owner),node('span','Автор: '+person(r.owner)));details.append(author);if(r.ps_photos?.length)psDetailGallery(r,details);else if(r.photo&&['movie','travel'].includes(categoryType(catObj))){const cover=node('img',undefined,'ps-expanded-cover');cover.alt='Обложка';cover.loading='lazy';details.append(cover);setItemImage(cover,r.photo,r.id,true)}if(r.ps_address){const a=node('a','Открыть адрес на карте ↗');a.href='https://maps.apple.com/?q='+encodeURIComponent(r.ps_address);a.target='_blank';a.rel='noopener noreferrer';details.append(a)}if(!library&&!r.private&&state.personal_space===true){const reaction=btn('',async()=>{reaction.disabled=true;try{await api('items/'+r.id+'/reaction','PUT',{version:r.version,liked:!(r.ps_likes||[]).map(Number).includes(Number(state.uid))});await refresh()}catch(e){await glassNotice(e.message);await refresh()}finally{reaction.disabled=false}},'secondary ps-reaction');const liked=(r.ps_likes||[]).map(Number);reaction.textContent=(liked.includes(Number(state.uid))?'♥ ':'♡ ')+(liked.length===2?'Нравится вам обоим':liked.includes(Number(state.uid))?'Нравится вам':liked.length?'Нравится '+person(liked[0]):'Мне нравится');reaction.setAttribute('aria-pressed',String(liked.includes(Number(state.uid))));details.append(reaction)}if(library){if(r.checklist?.length)details.append(node('p','Подзадачи: '+r.checklist.map(x=>(x.done?'✓ ':'○ ')+x.text).join(' · '),'meta'));if(r.tags?.length)details.append(node('p',r.tags.map(x=>'#'+x).join(' · '),'meta'));el.append(details);return el;}
  if(r.subcategory||(r.tags||[]).length)details.append(node('p',[r.subcategory,...(r.tags||[]).map(t=>'#'+t)].filter(Boolean).join(' · '),'meta'));if(r.checklist?.length){const cl=node('div',undefined,'checklist');cl.append(node('strong',`Подзадачи ${r.checklist.filter(x=>x.done).length}/${r.checklist.length}`));r.checklist.forEach((x,i)=>{const l=node('label',undefined,'check'),b=node('input');b.type='checkbox';b.checked=x.done;b.onchange=async()=>{b.disabled=true;const list=r.checklist.map((v,k)=>k===i?{...v,done:b.checked}:v);if(!await mutate('items/'+r.id,'PUT',{...r,checklist:list})){showMessage($('error').textContent);b.checked=x.done;b.disabled=false}};l.append(b,node('span',x.text));cl.append(l)});details.append(cl)}el.append(details);bindEntrySwipe(el,r);bindLongPress(title,()=>recordActionMenu(r,mode,menu));return el;
}

function renderHome() {
  renderExtrasHome();
  renderCoupleHome();psRenderProfiles();
  const root = $('categories');
  const mode=currentLayout(); root.classList.toggle('list-mode',mode==='list');root.classList.toggle('hf-compact-list',mode==='list'&&!!state.prefs?.category_compact);
  const toggle=$('layoutToggle'); toggle.replaceChildren(lineIcon(mode==='tiles'?'list':'more')); toggle.setAttribute('aria-label',mode==='tiles'?'Переключить на список':'Переключить на плитки'); toggle.title=toggle.getAttribute('aria-label');
  root.replaceChildren();
  const list = visibleCategories();
  if (!list.length) {
    root.append(node('p', 'Нет отображаемых категорий. Создай новую категорию или включи показ скрытых.', 'meta'));
  } else {
    const bookPosition=Math.max(0,list.findLastIndex(c=>!!c.wishlist_owner)+1);
    list.forEach((c,i)=>{if(i===bookPosition)root.append(booksShortcut());root.append(categoryCard(c))});
    if(bookPosition===list.length)root.append(booksShortcut());
  }
  if(!list.length)root.append(booksShortcut());
  const eye=$('toggleHidden');eye.replaceChildren(lineIcon(showHiddenCategories?'eyeoff':'eye'));eye.setAttribute('aria-label',showHiddenCategories?'Скрыть скрытые категории':'Показать скрытые категории');eye.title=eye.getAttribute('aria-label');eye.setAttribute('aria-pressed',String(showHiddenCategories));renderHomeSearch();
}

function renderList() {
  const c = catById(cat);
  if(!c){go(listOrigin);return;}
  const title=$('listtitle'),glyph=categoryGlyph(c.icon);title.replaceChildren(glyph?lineIcon(glyph):node('span',c.icon||'📁'),node('span',categoryName(c)));
  const q = $('search').value.toLowerCase(), f = $('filter').value;
  renderTaxonomy(c);const sub=$('subFilter').value,tag=$('tagFilter').value;const rows = itemsInCat(cat).filter(r => (!sub||r.subcategory===sub)&&(!tag||(r.tags||[]).includes(tag)) && (f === 'all' || (f === 'done') === !!r.done) && matchText(r,q));
  rows.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||sortRecords(a,b));
  renderListTools(c);if(categoryType(c)==='shopping'&&f!=='done'&&!bulkMode&&state.personal_space===true)psShopping(c);
  $('add').hidden=f==='done'||bulkMode; renderBulk(rows);renderQueuedRecords();
  $('items').replaceChildren(...(rows.length ? rows.map(r=>bulkMode?bulkRow(r):entry(r,'category')) : [emptyList(c,f,q,sub,tag)]));
}

function renderCalendar() {
  const y=month.getFullYear(),m=month.getMonth(),today=daykey(new Date());
  $('month').textContent=month.toLocaleDateString('ru-RU',{month:'long',year:'numeric'});
  $('calendarToday').hidden=y===new Date().getFullYear()&&m===new Date().getMonth()&&(!selectedDay||selectedDay===today);
  const grid=$('days');grid.replaceChildren();
  ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].forEach((x,i)=>{const n=node('small',x);if(i>4)n.classList.add('weekend');grid.append(n)});
  const offset=(new Date(y,m,1).getDay()+6)%7;
  for(let i=0;i<offset;i++)grid.append(node('span',''));
  for(let d=1;d<=new Date(y,m+1,0).getDate();d++){
    const key=daykey(new Date(y,m,d)),n=state.items.filter(r=>!isBookItem(r)&&psOnDay(r,new Date(y,m,d))).length+(state.dates||[]).filter(r=>{const v=dateInYear(r,y);return v&&daykey(v)===key}).length;
    const b=btn('',()=>{selectedDay=selectedDay===key?null:key;haptic(false);renderCalendar()},'calendar-day');b.append(node('span',String(d),'day-number'),node('i',undefined,n?'event-dot':'event-dot empty'));
    b.classList.toggle('ps-range',state.items.some(r=>{if(isBookItem(r))return false;const range=psRange(r);return range&&range[0]!==range[1]&&psOnDay(r,new Date(y,m,d))}));b.classList.toggle('today',key===today);if(key===today)b.setAttribute('aria-current','date');b.classList.toggle('chosen',key===selectedDay);b.classList.toggle('weekend',(offset+d-1)%7>4);b.setAttribute('aria-pressed',String(key===selectedDay));b.setAttribute('aria-label',new Date(y,m,d).toLocaleDateString('ru-RU')+(key===today?' · Сегодня':'')+' · событий: '+n);grid.append(b);
  }
  const rows=state.items.filter(r=>!isBookItem(r)&&r.due&&(selectedDay?psOnDay(r,new Date(...selectedDay.split('-').map((x,i)=>Number(x)-(i===1?1:0)))):psInMonth(r,y,m))).sort((a,b)=>a.due.localeCompare(b.due));
  const root=$('events'),heading=node('div',undefined,'screen-heading');let label='События месяца';if(selectedDay){const [yy,mm,dd]=selectedDay.split('-').map(Number);label=new Date(yy,mm-1,dd).toLocaleDateString('ru-RU',{day:'numeric',month:'long'})}const countWord=rows.length%10===1&&rows.length%100!==11?'событие':rows.length%10>=2&&rows.length%10<=4&&(rows.length%100<12||rows.length%100>14)?'события':'событий';heading.append(node('h3',label),node('small',rows.length+' '+countWord));root.replaceChildren(heading);
  const group=node('div',undefined,'glass-group schedule');if(!rows.length){const blank=node('div',undefined,'empty-state');blank.append(lineIcon('moon'),node('strong','Свободный день'),node('small','Время для себя и друг друга.'));group.append(blank)}else for(const r of rows){const row=node('div',undefined,'schedule-row'),time=node('span',r.ps_all_day?'Весь день':new Date(r.due).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),'schedule-time'),bar=node('i',undefined,'schedule-bar');bar.style.background='var(--soft-progress)';row.append(time,bar,entry(r,'calendar'));group.append(row)}root.append(group);renderDates(y,m);
}

let statsPeriod='all';
function statisticsRecords(){return [...state.items,...(state.archivedItems||[]).filter(r=>r.done)].filter(r=>!r.deleted_at&&!isBookItem(r))}
function periodRows(){const now=new Date(),start=new Date(now.getFullYear(),now.getMonth(),now.getDate());if(statsPeriod==='week')start.setDate(start.getDate()-6);else if(statsPeriod==='month')start.setDate(1);return statisticsRecords().filter(r=>statsPeriod==='all'||(r.done? r.completed_at&&new Date(r.completed_at)>=start&&new Date(r.completed_at)<=now : r.due&&new Date(r.due)>=start&&new Date(r.due)<=now))}
function openCompletedHistory(){
 const sheet=psDialog('Выполненные записи');
 sheet.setAttribute('aria-label','Выполненные записи');
 const list=node('div',undefined,'completed-history-list');
 sheet.append(node('p',{week:'Неделя',month:'Месяц',all:'Всё время'}[statsPeriod],'meta'),list);
 const completed=periodRows().filter(r=>r.done).sort((a,b)=>(b.completed_at||'').localeCompare(a.completed_at||''));
 let shown=0;
 const more=btn('Показать ещё',appendPage,'secondary wide');
 function appendPage(){
  for(const record of completed.slice(shown,shown+25)){
   const row=node('div',undefined,'hf2-completed-row'),words=node('div');
   words.append(node('strong',record.title),node('small',record.completed_at?local(record.completed_at):'Дата не записана'));
   row.append(lineIcon('check'),words);
   list.append(row);
  }
  shown=list.childElementCount;
  more.hidden=shown>=completed.length;
 }
 sheet.append(more);
 appendPage();
 if(!completed.length)list.append(node('p','За этот период выполненных записей пока нет.','meta'));
 sheet.showModal();
}
function renderStats(){
 const tabs=$('statsPeriod');tabs.replaceChildren(...[['week','Неделя'],['month','Месяц'],['all','Всё время']].map(([id,label])=>{const b=btn(label,()=>{statsPeriod=id;renderStats()},'period-tab');b.setAttribute('aria-pressed',String(statsPeriod===id));return b}));
 const rows=periodRows(),done=rows.filter(r=>r.done),active=rows.length-done.length,percent=rows.length?Math.round(done.length/rows.length*100):0;
 const hist=$('historyStats');hist.replaceChildren();const overview=node('article',undefined,'glass-group stats-overview'),info=node('div');info.append(node('small',statsPeriod==='all'?'Наш общий прогресс':'Дела за период'),node('strong',percent+'%','stats-number'),node('p',done.length+' выполнено'),node('p',active+(statsPeriod==='all'?' в планах':' со сроком в периоде'),'meta'));const ring=node('div',undefined,'stats-ring');ring.style.setProperty('--progress',percent+'%');const center=node('div');center.append(node('strong',String(done.length)),node('small','готово'));ring.append(center);overview.append(info,ring);hist.append(overview);
 const known=statisticsRecords().filter(r=>r.done&&r.completed_at&&Number.isFinite(Date.parse(r.completed_at))),now=new Date(),months=[];for(let i=5;i>=0;i--){const d=new Date(now.getFullYear(),now.getMonth()-i,1);months.push({label:d.toLocaleDateString('ru-RU',{month:'short'}),n:known.filter(r=>{const x=new Date(r.completed_at);return x.getMonth()===d.getMonth()&&x.getFullYear()===d.getFullYear()}).length})}const chart=node('article',undefined,'glass-group activity-chart');chart.append(node('h3','Активность'),node('small','Последние 6 месяцев'));const bars=node('div',undefined,'activity-bars'),max=Math.max(1,...months.map(x=>x.n));for(const x of months){const col=node('div',undefined,'activity-col'),bar=node('i');bar.style.height=Math.max(3,x.n/max*65)+'px';col.append(node('span',String(x.n)),bar,node('small',x.label));bars.append(col)}chart.append(bars);hist.append(chart);
 const root=$('statistics');
 const history=btn('',openCompletedHistory,'glass-group completed-history-link');
 history.setAttribute('aria-haspopup','dialog');
 history.append(lineIcon('check'),node('strong','Выполненные записи'),node('span',String(done.length)),node('span','›'));
 root.replaceChildren(history);
 if(statsPeriod!=='all'&&statisticsRecords().some(r=>r.done&&!r.completed_at))root.append(node('p','Старые дела без даты выполнения доступны в разделе «Всё время».','meta'));
}

function render() {
  if (page === 'home') renderHome();
  if (page === 'list') renderList();
  if (page === 'books') renderBooks();
  if (page === 'calendar') renderCalendar();
  if (page === 'stats') renderStats();
  if (page === 'more') renderMore(); if(page==='searchPage')renderGlobal();updateActiveNav();$('inboxBell').hidden=page!=='home';psProfilesButton.hidden=page!=='home'||!state.uid;psQuickButton.hidden=!state.uid;
}

function populateCategorySelect(select, includeArchived=true, excludeId=null) {
  const list = sortedCategories().filter(c => (includeArchived || !c.archived) && c.id !== excludeId);
  select.replaceChildren(...list.map(c => {
    const o = node('option', `${c.icon || '📁'} ${categoryName(c)}`);
    o.value = c.id;
    o.dataset.categoryIcon=c.icon||'📁';o.dataset.categoryName=categoryName(c);
    return o;
  }));
}

function edit(r) {
  editing = r; editorDraftId=nextDraftId||(r?'edit:'+r.id:'new:'+String(cat));nextDraftId=null;
  const f = $('editform'), v = f.elements;
  f.reset();
  populateCategorySelect(v.category, true);
  v.category.value = String(r?.category || cat || visibleCategories()[0]?.id || state.categories[0]?.id || '');
  for (const k of ['title','notes','link','assignee','priority']) if (r) v[k].value = r[k];
  v.due.value = localInput(r?.due);
  v.reminder.value = localInput(r?.reminder);psLoadEditor(r);
  v.private.checked = !!r?.private;
  v.private.disabled = !!r && r.owner !== state.uid;
  v.done.checked = !!r?.done;
  v.price.value=r?.price??'';v.pinned.checked=!!r?.pinned;v.repeat_rule.value=r?.repeat_rule||'none';itemPhotoData=r?.photo||null;preview('itemPreview','removePhoto',itemPhotoData);
  $('editheading').textContent = r ? 'Редактирование записи' : 'Новая запись';
  v.subcategory.value=r?.subcategory||'';v.tags.value=(r?.tags||[]).join(', ');drawChecklist(r?.checklist||[]);editorRequest=crypto.randomUUID();draftBaseline=editorSnapshot();restoreDraft();adaptEditor();$('editor').showModal();
}

function openCategoryDialog(c=null) {
  editingCategory = c;
  const form = $('categoryForm');
  form.reset();
  form.elements.id.value = c?.id || '';
  form.elements.name.value = c ? categoryName(c) : '';
  form.elements.name.readOnly=!!c?.wishlist_owner;
  form.elements.archived.disabled=!!c?.wishlist_owner;
  form.elements.icon.value = c?.icon || '';
  form.elements.color.value = c?.color || defaultCategoryColors[state.categories.length % defaultCategoryColors.length];
  form.elements.archived.checked = !!c?.archived;
  $('catHeading').textContent = c ? 'Редактирование категории' : 'Новая категория';
  $('hf2SaveCategory').textContent=c?'Сохранить':'Создать категорию';
  $('catMeta').textContent = c ? `Записей: ${itemsInCat(c.id).length}. Активных: ${activeItemsInCat(c.id).length}.` : '';
  $('catMeta').hidden=!c;
  $('moveUp').parentElement.hidden=!c;
  $('deleteCategory').hidden = !c || !!c.wishlist_owner;
  $('moveUp').hidden = !c;
  $('moveDown').hidden = !c;
  const wrap = $('transferWrap');
  if (c && !c.wishlist_owner && state.categories.length > 1) {
    populateCategorySelect(form.elements.transferTo, true, c.id);
    wrap.hidden = true;
  } else {
    wrap.hidden = true;
  }
  $('hf2IconPanel').hidden=true;syncCategoryPreview();categoryBaseline=categorySnapshot();
  if(!$('categoryDialog').open) $('categoryDialog').showModal();
}

async function moveCategory(dir){if(!editingCategory)return;const order=sortedCategories().map(c=>c.id),i=order.indexOf(editingCategory.id),j=i+dir;if(i<0||j<0||j>=order.length)return;[order[i],order[j]]=[order[j],order[i]];if(await mutate('profile','PUT',{category_order:order})){editingCategory=catById(editingCategory.id)||editingCategory;syncCategoryPreview()}else showMessage($('error').textContent)}

$('editform').onsubmit = async (e) => {
  e.preventDefault();
  const v = e.target.elements;
  const data = {
    category: Number(v.category.value),
    title: v.title.value,
    notes: v.notes.value,
    link: v.link.value,
    due: v.due.value ? new Date(v.due.value).toISOString() : null,
    reminder: v.reminder.value ? new Date(v.reminder.value).toISOString() : null,
    private: v.private.checked,
    done: v.done.checked,
    assignee: v.assignee.value,
    priority: v.priority.value,
    price:v.price.value===''?null:Number(v.price.value),photo:itemPhotoData,pinned:v.pinned.checked,repeat_rule:v.repeat_rule.value,
    subcategory:v.subcategory.value,tags:v.tags.value.split(',').map(x=>x.trim()).filter(Boolean),checklist:readChecklist(),version: editing?.version || 0
  };
  try{Object.assign(data,psEditorData(data));}catch(err){await glassNotice(err.message);return;}
  const submit = e.target.querySelector('[type=submit]');
  if(submit.disabled)return;submit.disabled = true;data.request_id=editorRequest;
  try {
    if (await saveEditor(data)) {editorDrafts.delete(draftKey());await persistVault();$('editor').close();if(page==='list')renderList();}
    else await glassNotice($('error').textContent);
  } finally { submit.disabled = false; }
};

$('categoryForm').onsubmit = async (e) => {
  e.preventDefault();
  const v = e.target.elements;
  const payload = {
    name: v.name.value,
    icon: v.icon.value,
    color: v.color.value,
    archived: v.archived.checked
  };
  const submit=e.target.querySelector('[type=submit]');if(submit.disabled||categoryDeleteBusy)return;submit.disabled=true;
  try {const ok=editingCategory?await mutate(`categories/${editingCategory.id}`,'PUT',payload):await mutate('categories','POST',payload);if(ok){categoryBaseline=categorySnapshot();$('categoryDialog').close()}else showMessage($('error').textContent)}finally{submit.disabled=false}
};

let categoryDeleteBusy=false;
$('deleteCategory').onclick = async () => {
 if(categoryDeleteBusy||!editingCategory||editingCategory.wishlist_owner)return;
 const source=editingCategory,targets=sortedCategories().filter(c=>c.id!==source.id&&!c.wishlist_owner);
 const custom=source.system_type==='custom';
 categoryDeleteBusy=true;try{
 let mode='transfer';
 if(custom){
  const choices=[{label:'Удалить категорию и содержимое',value:'purge',danger:true},...(targets.length?[{label:'Перенести записи и удалить категорию',value:'transfer',primary:true}]:[]),{label:'Отмена',value:null}];
  mode=await confirmSheet({heading:'Удаление категории',title:'Что сделать с записями?',subject:categoryName(source),detail:'Можно удалить категорию вместе с записями или сохранить их в другом списке.',icon:'folder',vertical:true,choices});
  if(!mode)return;
 }
 let ok;
 if(mode==='purge'){
  const records=[...(state.items||[]),...(state.archivedItems||[]),...(state.trashItems||[])].filter(r=>r.category===source.id);
  const expected=Object.fromEntries(records.map(r=>[String(r.id),r.version]));
  ok=await confirmSheet({heading:'Удаление категории',title:'Удалить категорию навсегда?',subject:categoryName(source),detail:`Будут окончательно удалены все доступные записи категории, включая архив и корзину (видимых записей: ${records.length}). Общие записи исчезнут у обоих партнёров. Восстановление невозможно.`,icon:'trash',accept:'Удалить всё',danger:true,run:async()=>{await api('categories/'+source.id+'/purge','POST',{delete_contents:true,expected})}});
 }else{
  if(!targets.length){showMessage('Нет другой общей категории для безопасного переноса. Создайте её сначала.');return}
  const extra=node('label',undefined,'confirm-destination');extra.append(node('span','Перенести все записи в:'));const sel=node('select');sel.setAttribute('aria-label','Категория для переноса');
  for(const c of targets){const option=node('option',categoryName(c)+(c.archived?' · скрыта':''));option.value=String(c.id);sel.append(option)}extra.append(sel);
  const saved=$('categoryForm').elements.transferTo.value;if(targets.some(c=>String(c.id)===saved))sel.value=saved;
  ok=await confirmSheet({heading:'Удаление категории',title:'Перенести записи и удалить категорию?',subject:categoryName(source),detail:'Все записи, включая архив, корзину и личные записи, будут перенесены без изменения их статусов и приватности. Удалится только категория.',icon:'folder',extra,accept:'Перенести и удалить',run:async()=>{if(!sel.value||Number(sel.value)===source.id)throw Error('Выберите другую категорию');await api('categories/'+source.id+'?transferTo='+encodeURIComponent(sel.value),'DELETE')}});
 }
 if(ok){if(loading)await refreshTask;await refresh();if(cat===source.id)cat=visibleCategories()[0]?.id??sortedCategories()[0]?.id??null;$('categoryDialog').close();go('home')}
 }finally{categoryDeleteBusy=false}
};

$('moveUp').onclick = ()=> moveCategory(-1);
$('moveDown').onclick = ()=> moveCategory(1);
$('cancelCategory').onclick = ()=> closeCategorySafely();
$('cancel').onclick = $('closeEditor').onclick = ()=> $('editor').close();
$('add').onclick = ()=> edit(null);
$('back').onclick = ()=> go(listOrigin);
$('search').oninput = render;
$('filter').onchange = render;
$('newcat').onclick = ()=> openCategoryDialog(null);
$('layoutToggle').onclick=()=>setLayout(currentLayout()==='tiles'?'list':'tiles');
$('toggleHidden').onclick = ()=> { showHiddenCategories = !showHiddenCategories; render(); };
$('closePrefsTop').onclick = ()=> $('prefs').close();
$('closeCoupleTop').onclick = ()=> $('coupleDialog').close();
$('notify').onchange = ()=> mutate('settings', 'PUT', { enabled: $('notify').checked });
$('closeprefs').onclick = ()=> $('prefs').close();
$('prev').onclick = ()=> { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); selectedDay = null; render(); };
$('next').onclick = ()=> { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); selectedDay = null; render(); };
document.querySelectorAll('nav button').forEach(b => b.onclick = ()=> go(b.dataset.page));


// v0.5 feature layer
let itemPhotoData=null,avatarData=null,commentItem=null,editingDate=null,backupData=null,randomPick=null;
function rub(x){return Number(x).toLocaleString('ru-RU',{style:'currency',currency:'RUB'})}
function person(id){if(id==null)return 'неизвестно';const p=(state.profiles||[]).find(x=>Number(x.id)===Number(id));return p?.name||(Number(id)===Number(state.uid)?'Я':'Партнёр')}
function repeatLabel(x){return ({daily:'ежедневно',weekly:'еженедельно',monthly:'ежемесячно',yearly:'ежегодно'})[x]||''}
function setItemImage(img,value,id,lazy=false){img.dataset.media=value?.startsWith('storage:')?value:'';if(!value?.startsWith('storage:')){img.classList.remove('stable-loading-media');img.src=value;return}img.removeAttribute('src');img.classList.add('stable-loading-media');if(!id)return;const expected=value,uid=state.uid,generation=state.generation;const load=async()=>{try{const r=await api('items/'+id+'/photo');if(img.dataset.media===expected&&state.uid===uid&&state.generation===generation&&r.photo?.startsWith('data:image/')){img.src=r.photo;img.classList.remove('stable-loading-media')}}catch{img.alt='Фото временно недоступно'}};if(lazy&&typeof IntersectionObserver!=='undefined'){const watcher=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){watcher.disconnect();void load()}},{rootMargin:'100px'});watcher.observe(img)}else void load()}
function preview(id,remove,data){const img=$(id);img.hidden=!data;$(remove).hidden=!data;if(data){if(id==='itemPreview')setItemImage(img,data,editing?.id||null);else img.src=data}else{img.dataset.media='';img.removeAttribute('src')}}
async function compress(file){if(!file||!file.type.startsWith('image/')||file.size>20*1024*1024)throw Error('Выберите изображение до 20 МБ');const u=URL.createObjectURL(file);try{const img=new Image();img.src=u;await img.decode();const c=document.createElement('canvas');for(const size of [800,600,400,250]){const ratio=Math.min(1,size/Math.max(img.width,img.height));c.width=Math.max(1,Math.round(img.width*ratio));c.height=Math.max(1,Math.round(img.height*ratio));const ctx=c.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);for(const quality of [.8,.6,.4]){const v=c.toDataURL('image/jpeg',quality);if(v.length<=240000)return v}}throw Error('Не удалось уменьшить фото')}finally{URL.revokeObjectURL(u)}}
function bindPhoto(input,form,cb){$(input).onchange=async()=>{const f=$(input).files[0];if(!f)return;const b=$(form).querySelector('[type=submit]');b.disabled=true;try{cb(await compress(f))}catch(e){showMessage(e.message)}finally{b.disabled=false;$(input).value=''}}}
bindPhoto('itemPhoto','editform',v=>{itemPhotoData=v;preview('itemPreview','removePhoto',v)});$('removePhoto').onclick=()=>{itemPhotoData=null;preview('itemPreview','removePhoto',null)};
bindPhoto('avatarFile','profileForm',v=>{avatarData=v;preview('avatarPreview','removeAvatar',v)});$('removeAvatar').onclick=()=>{avatarData=null;preview('avatarPreview','removeAvatar',null)};
function applyPrefs(){const p=state.prefs||{};document.body.dataset.theme=p.theme||'dreamy';document.documentElement.style.setProperty('--accent',p.accent||'#aa8cf0');document.documentElement.style.setProperty('--card-opacity',String((p.opacity??85)/100));document.documentElement.style.setProperty('--text-scale',String((p.scale??100)/100));applyStyle(p);}
function openPrefs(){const p=state.prefs||{},v=$('profileForm').elements;$('notify').checked=state.enabled;v.name.value=p.name||'';v.theme.value=p.theme||'dreamy';v.accent.value=p.accent||'#aa8cf0';v.opacity.value=p.opacity??85;v.scale.value=p.scale??100;v.layout.value=currentLayout();avatarData=p.avatar||null;preview('avatarPreview','removeAvatar',avatarData);loadStyleForm();renderHiddenNavLinks();$('prefs').showModal()}
$('profileForm').onsubmit=async e=>{e.preventDefault();const v=e.target.elements,b=e.target.querySelector('[type=submit]');b.disabled=true;try{if(await mutate('profile','PUT',{name:v.name.value,avatar:avatarData,theme:v.theme.value,accent:v.accent.value,opacity:Number(v.opacity.value),scale:Number(v.scale.value),layout:v.layout.value,...stylePayload()})){$('prefs').close()}else showMessage($('error').textContent)}finally{b.disabled=false}};
function renderExtrasHome(){const pin=$('pinnedHome'),rows=state.items.filter(r=>r.pinned&&!r.done&&!isBookItem(r));pin.hidden=!rows.length;pin.replaceChildren(node('h2','📌 Закреплённые планы'),...rows.map(entry));const d=nextDates()[0],u=$('upcoming');u.hidden=!d;u.replaceChildren();if(d)u.append(node('strong','💕 '+d.row.title),node('p',countdown(d.date)),btn('Все важные даты',()=>go('calendar')))}
function renderListTools(c){const el=$('listTools');el.replaceChildren();if(['movie','place'].includes(categoryType(c))){el.append(btn('🎲 Случайный выбор',()=>{const rows=activeItemsInCat(c.id);if(!rows.length){showMessage('Нет активных вариантов');return}const r=rows[Math.floor(Math.random()*rows.length)];randomPick=r.id;$('randomResult').replaceChildren(node('p','Случайный выбор','meta'),entry(r,'category'),btn('Открыть запись',()=>edit(r),'secondary wide'))},'secondary wide'));const result=node('div');result.id='randomResult';el.append(result);const picked=activeItemsInCat(c.id).find(r=>r.id===randomPick);if(picked){result.append(node('p','Случайный выбор','meta'),entry(picked,'category'),btn('Открыть запись',()=>edit(picked),'secondary wide'))}}}
function dateInYear(row,y){const [yy,m,d]=row.event_date.split('-').map(Number);if(!row.annual&&yy!==y)return null;const last=new Date(y,m,0).getDate();return new Date(y,m-1,Math.min(d,last))}
function todayDate(){const d=new Date();d.setHours(0,0,0,0);return d}
function nextDates(){const today=todayDate(),y=today.getFullYear();return (state.dates||[]).map(row=>{let date=row.annual?dateInYear(row,y):new Date(row.event_date+'T00:00:00');if(row.annual&&date<today)date=dateInYear(row,y+1);return {row,date}}).filter(x=>x.date>=today).sort((a,b)=>a.date-b.date)}
function countdown(d){const t=todayDate(),n=Math.round((Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())-Date.UTC(t.getFullYear(),t.getMonth(),t.getDate()))/86400000);return d.toLocaleDateString('ru-RU')+(n===0?' · сегодня':n>0?' · через '+n+' дн.':' · прошло '+(-n)+' дн.')}
function renderDates(y,m){const el=$('importantDates');el.replaceChildren(node('h3','💕 Важные даты'));const rows=(state.dates||[]).map(row=>({row,date:dateInYear(row,y)})).filter(x=>x.date&&(selectedDay?daykey(x.date)===selectedDay:x.date.getMonth()===m)).sort((a,b)=>a.date-b.date);for(const x of rows){const c=node('article',undefined,'entry');c.append(node('strong',x.row.title),node('p',countdown(x.date)+(x.row.annual?' · ежегодно':''),'meta'),btn('Изменить',()=>openDate(x.row)));el.append(c)}if(!rows.length)el.append(node('p','Нет важных дат за этот период','meta'));const upcoming=nextDates();if(upcoming.length){const c=node('article',undefined,'entry');c.append(node('strong','Ближайшие даты'));for(const x of upcoming.slice(0,5))c.append(btn(x.row.title+' · '+countdown(x.date),()=>openDate(x.row),'secondary wide'));el.append(c)}}
function openDate(r){editingDate=r;const f=$('dateForm'),v=f.elements;f.reset();v.title.value=r?.title||'';v.event_date.value=r?.event_date||localInput(new Date()).slice(0,10);v.annual.checked=r?.annual??true;$('deleteDate').hidden=!r;$('dateDialog').showModal()}
$('newDate').onclick=()=>openDate(null);$('closeDate').onclick=()=>$('dateDialog').close();$('dateForm').onsubmit=async e=>{e.preventDefault();const v=e.target.elements;if(await mutate(editingDate?'dates/'+editingDate.id:'dates',editingDate?'PUT':'POST',{title:v.title.value,event_date:v.event_date.value,annual:v.annual.checked}))$('dateDialog').close();else showMessage($('error').textContent)};$('deleteDate').onclick=async()=>{const date=editingDate;if(date&&await confirmSheet({title:'Удалить важную дату?',subject:date.title,accept:'Удалить',danger:true,icon:'calendar',run:()=>api('dates/'+date.id,'DELETE')})){$('dateDialog').close();await refresh()}};
async function loadComments(){const r=commentItem;if(!r)return;try{const data=await api('items/'+r.id+'/comments');if(commentItem!==r)return;const el=$('commentsRows');el.replaceChildren();for(const c of data.comments){const div=node('article',undefined,'entry stable-comment'+(Number(c.author)===Number(state.uid)?' mine':''));const head=node('div',undefined,'ps-comment-head');head.append(psAvatar(c.author),node('strong',person(c.author)));div.append(head,node('p',c.body),node('p',local(c.created_at),'meta'));if(Number(c.author)===Number(state.uid))div.append(btn('Удалить',async()=>{if(await confirmSheet({title:'Удалить комментарий?',detail:'Комментарий исчезнет из обсуждения.',accept:'Удалить',danger:true,icon:'chat',run:()=>api('items/'+r.id+'/comments/'+c.id,'DELETE')}))await loadComments()},'danger-soft'));el.append(div)}if(!data.comments.length)el.append(node('p','Пока нет комментариев','meta'))}catch(e){$('commentsRows').textContent=e.message}}
function openComments(r){commentItem=r;$('commentsTitle').textContent='💬 '+r.title;$('commentsRows').textContent='Загрузка…';$('commentsForm').reset();$('commentsDialog').showModal();loadComments()}
$('closeComments').onclick=()=>$('commentsDialog').close();$('commentsDialog').onclose=()=>{commentItem=null};$('commentsForm').onsubmit=async e=>{e.preventDefault();if(!commentItem)return;const r=commentItem,b=e.target.querySelector('[type=submit]');b.disabled=true;try{await api('items/'+r.id+'/comments','POST',{body:e.target.elements.body.value});e.target.reset();await loadComments()}catch(e){showMessage(e.message)}finally{b.disabled=false}};
$('backup').onclick=async()=>{try{backupData=JSON.stringify(await api('backup'),null,2);$('backupText').value=backupData;$('backupDialog').showModal()}catch(e){showMessage(e.message)}};$('downloadBackup').onclick=()=>{if(!backupData)return;const u=URL.createObjectURL(new Blob([backupData],{type:'application/json'}));const a=node('a');a.href=u;a.download='cats-planner-backup-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000)};$('closeBackup').onclick=()=>{$('backupDialog').close();$('backupText').value='';backupData=null};
// v0.6 Couple Edition
const widgets={today:['todayWidget','Ближайшие планы'],dates:['upcoming','💕 Важные даты'],pinned:['pinnedHome','📌 Закреплённые планы']};
const widgetDefaults=Object.keys(widgets);
function coupleButton(text,fn,cls='secondary'){return btn(text,fn,cls)}
function sectionCard(title){const e=node('article',undefined,'entry couple-card');e.append(node('h3',title));return e}
async function coupleMutate(path,method,data){const ok=await mutate(path,method,data);if(!ok)showMessage($('error').textContent);return ok}
// Hotfix 5: select the nearest local calendar day with unfinished scheduled plans.
// Keep the existing preference key `today`, so enabled/order/collapse settings survive.
let lastPlansDay=null;
function nearestPlans(rows,now=new Date()){
 const start=new Date(now);start.setHours(0,0,0,0);
 const ordered=rows.filter(r=>!r.done&&!r.archived_at&&!r.deleted_at&&r.due&&Number.isFinite(+new Date(r.due))).map(r=>({r,d:psOnDay(r,now)&&psRange(r)?.[0]<psYmd(now)?new Date(start):r.ps_all_day&&r.ps_day?new Date(r.ps_day+'T00:00:00'):new Date(r.due)})).sort((a,b)=>a.d-b.d||Number(a.r.id)-Number(b.r.id));
 const overdue=ordered.filter(x=>x.d<start),first=ordered.find(x=>x.d>=start);
 const date=first?.d||null,nearest=date?ordered.filter(x=>daykey(x.d)===daykey(date)):[];
 const offset=date?(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())-Date.UTC(start.getFullYear(),start.getMonth(),start.getDate()))/86400000:null;
 return {date,nearest,overdue,offset,title:offset===0?'Сегодня':offset===1?'Завтра':date?'Ближайшие планы':'Просроченные планы',icon:offset===0?'hf5sun':offset===1?'calendar':'hf5clock'};
}
function renderToday(){
  const root=$('todayWidget'),now=new Date(),key=daykey(now),plans=nearestPlans(state.items.filter(r=>!isBookItem(r)),now);lastPlansDay=key;root.replaceChildren();
 // Important dates have their own widget; retain today's dates here if that widget is disabled.
 const important=(state.prefs?.home_widgets??widgetDefaults).includes('dates')?[]:nextDates().filter(x=>daykey(x.date)===key);
 if(important.length&&plans.offset!==0){plans.date=now;plans.offset=0;plans.nearest=[];plans.title='Сегодня';plans.icon='hf5sun';}
 root.hidden=!plans.nearest.length&&!plans.overdue.length&&!important.length; if(root.hidden)return;
 const card=node('article',undefined,'entry couple-card hf5-plans');const heading=node('h3',plans.title);heading.dataset.icon=plans.icon;card.append(heading);
 if(plans.date){const dateText=plans.date.toLocaleDateString('ru-RU',{day:'numeric',month:'long',weekday:'long',...(plans.date.getFullYear()!==now.getFullYear()?{year:'numeric'}:{})});card.append(node('p',dateText+(plans.offset>1?' · Через '+plans.offset+' '+(plans.offset%100>=11&&plans.offset%100<=14?'дней':plans.offset%10===1?'день':plans.offset%10>=2&&plans.offset%10<=4?'дня':'дней'):''),'meta hf5-plan-date'));for(const {r} of plans.nearest)card.append(entry(r,'today',{dueTimeOnly:true}));}
 for(const d of important){const row=node('p',undefined,'hf5-important-date');row.append(lineIcon('calendar'),node('span',d.row.title));card.append(row);}
 if(plans.overdue.length){if(plans.nearest.length||important.length)card.append(node('h4','Просроченные','hf5-overdue-title'));for(const {r} of plans.overdue)card.append(entry(r,'today'));}
 root.append(card);
}
function refreshPlansDay(){if(page!=='home'||document.hidden||document.querySelector('dialog[open]')||lastPlansDay===daykey(new Date()))return;renderExtrasHome();renderCoupleHome();}
function renderCoupleHome(){renderToday();const order=(state.prefs?.home_widgets??widgetDefaults).filter(k=>Object.hasOwn(widgets,k));for(const k of [...order,...widgetDefaults.filter(x=>!order.includes(x))]){const el=$(widgets[k][0]);$('homeWidgets').append(el);if(!order.includes(k))el.hidden=true;if(!el.hidden)collapseWidget(k,el)}}
let heartInFlight=false;
function openFuggler(){const dialog=$('fugglerDialog');if(!dialog.open)dialog.showModal()}
$('closeFuggler').onclick=()=>$('fugglerDialog').close();
function openSecretMessage(){
 const d=$('secretMessageDialog'),form=$('secretMessageForm'),area=form.elements.body,sendButton=$('secretMessageSend'),status=$('secretMessageStatus');
 if(d.open)return;
 form.reset();status.textContent='';sendButton.disabled=true;
 const partner=(state.profiles||[]).find(p=>Number(p.id)!==Number(state.uid));
 $('secretMessageRecipient').textContent='В чат Telegram · '+(partner?.name||'партнёру');
 d.showModal();
}
$('closeSecretMessage').onclick=()=>$('secretMessageDialog').close();
$('secretMessageForm').elements.body.oninput=e=>{$('secretMessageSend').disabled=!e.target.value.trim()};
$('secretMessageForm').onsubmit=async e=>{
 e.preventDefault();
 const form=e.currentTarget,area=form.elements.body,body=area.value.trim(),button=$('secretMessageSend'),status=$('secretMessageStatus');
 if(!body||button.disabled)return;
 button.disabled=true;area.readOnly=true;status.textContent='Отправляем…';
 try{await api('secret-message','POST',{body,request_id:crypto.randomUUID()});$('secretMessageDialog').close();showMessage('💌 Сообщение отправлено партнёру')}
 catch(err){status.textContent=err.message}
 finally{area.readOnly=false;button.disabled=!area.value.trim()}
};
function installHeartGesture(container){
 const art=container.querySelector('svg'),status=node('p','','heart-status');
 art.setAttribute('role','button');
 art.setAttribute('aria-label','Послать партнёру сердечко семью нажатиями');
 art.setAttribute('tabindex','0');
 status.setAttribute('role','status');
 container.append(status);
 let count=0,last=0,resumeAfterFuggler=false,holdTimer=0,held=false,holdStart=null;
 function tap(){
  const now=performance.now();
  count=resumeAfterFuggler||now-last<=1800?count+1:1;
  resumeAfterFuggler=false;
  last=now;
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches)art.animate([{transform:'scale(1)'},{transform:'scale(1.035)'},{transform:'scale(1)'}],200);
  if(count===7){
   count=0;
   if(!heartInFlight){
    heartInFlight=true;status.textContent='Отправляем…';
    void (async()=>{try{await api('heart','POST',{request_id:crypto.randomUUID()});status.textContent='💜 Сердечко отправлено'}catch(e){status.textContent=e.message}finally{heartInFlight=false}})();
   }
  }
  if(count===3){resumeAfterFuggler=true;openFuggler()}
 }
 art.onpointerdown=e=>{
  if(e.button!==0)return;
  held=false;holdStart={x:e.clientX,y:e.clientY};
  clearTimeout(holdTimer);
  holdTimer=setTimeout(()=>{held=true;count=0;resumeAfterFuggler=false;openSecretMessage()},700);
 };
 art.onpointermove=e=>{if(holdStart&&Math.hypot(e.clientX-holdStart.x,e.clientY-holdStart.y)>12){clearTimeout(holdTimer);holdStart=null}};
 for(const event of ['pointerup','pointercancel','pointerleave'])art.addEventListener(event,()=>{clearTimeout(holdTimer);holdStart=null});
 art.oncontextmenu=e=>e.preventDefault();
 art.onclick=()=>{if(held){held=false;return}tap()};
 art.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(e.shiftKey){openSecretMessage();return}if(!e.repeat)void tap()}};
 art.setAttribute('aria-label','Кот и лиса. Удерживайте, чтобы написать партнёру; семь нажатий отправляют сердечко');
}
function renderMore(){const e=$('moreContent');e.replaceChildren();const groups=[['',[['archive','Архив','Сохранённые записи',()=>openLibrary('archive')],['trash','Корзина','Удалённые записи',()=>openLibrary('trash')],...(editorDrafts.size?[['history','Черновики','Продолжить редактирование',openDraftManager]]:[]),['settings','Настройки','Профиль и оформление',openPrefs]]]];for(const [title,entries] of groups){if(title)e.append(node('h3',title,'more-label'));const grid=node('div',undefined,'more-grid');for(const [icon,title,desc,fn] of entries){const b=btn('',fn,'secondary more-tile');b.dataset.icon=icon;const badge=node('span',undefined,'more-symbol');badge.append(lineIcon(icon));b.append(badge,node('strong',title),node('small',desc));grid.append(b)}e.append(grid)}const mascots=node('div',undefined,'hf-mascots');mascots.innerHTML=mascotSvg;installHeartGesture(mascots);const caption=btn('Маленькие планы, большие мечты.',openSecretMessage,'hf-mascots-caption');caption.setAttribute('aria-label','Написать партнёру тайное послание');mascots.append(caption);e.append(mascots)}

let widgetEdit=[];function drawWidgetOrder(){const e=$('widgetOrder');e.replaceChildren();for(let i=0;i<widgetEdit.length;i++){const w=widgetEdit[i],row=node('div',undefined,'widget-setting'),label=node('label',undefined,'check'),input=node('input');input.type='checkbox';input.checked=w.enabled;input.onchange=()=>w.enabled=input.checked;label.append(input,node('span',widgets[w.key][1]));row.append(label,btn('↑',()=>{if(i){[widgetEdit[i-1],widgetEdit[i]]=[widgetEdit[i],widgetEdit[i-1]];drawWidgetOrder()}}),btn('↓',()=>{if(i<widgetEdit.length-1){[widgetEdit[i+1],widgetEdit[i]]=[widgetEdit[i],widgetEdit[i+1]];drawWidgetOrder()}}));e.append(row)}}
function toTime(n){return n==null?'':String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')}function fromTime(s){return s?Number(s.slice(0,2))*60+Number(s.slice(3)):null}
function openCoupleSettings(){const p=state.prefs||{},order=(p.home_widgets??widgetDefaults).filter(k=>Object.hasOwn(widgets,k));widgetEdit=[...order,...widgetDefaults.filter(k=>!order.includes(k))].map(key=>({key,enabled:order.includes(key)}));drawWidgetOrder();const v=$('coupleForm').elements;v.tone.value=p.tone||'care';for(const k of ['notify_reminders','notify_updates'])v[k].checked=p[k]!==false;v.quiet_start.value=toTime(p.quiet_start);v.quiet_end.value=toTime(p.quiet_end);$('coupleDialog').showModal()};$('coupleSettings').onclick=openCoupleSettings;$('closeCoupleSettings').onclick=()=>$('coupleDialog').close();$('coupleForm').onsubmit=async e=>{e.preventDefault();const v=e.target.elements;if(!!v.quiet_start.value!==!!v.quiet_end.value){showMessage('Укажи обе границы тихих часов или очисти обе');return}if(await coupleMutate('profile','PUT',{home_widgets:widgetEdit.filter(w=>w.enabled).map(w=>w.key),tone:v.tone.value,notify_reminders:v.notify_reminders.checked,notify_updates:v.notify_updates.checked,quiet_start:fromTime(v.quiet_start.value),quiet_end:fromTime(v.quiet_end.value),tz:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'}))$('coupleDialog').close()};

function renderTaxonomy(c){const rows=itemsInCat(c.id),subs=[...new Set(rows.map(r=>r.subcategory).filter(Boolean))].sort(),tags=[...new Set(rows.flatMap(r=>r.tags||[]))].sort();for(const [id,values,label] of [['subFilter',subs,'Все подкатегории'],['tagFilter',tags,'Все теги']]){const s=$(id),old=s.value;s.replaceChildren(...['',...values].map(v=>{const o=node('option',v||label);o.value=v;return o}));s.value=values.includes(old)?old:'';s.hidden=!values.length}$('taxonomyFilters').hidden=!subs.length&&!tags.length}
$('subFilter').onchange=render;$('tagFilter').onchange=render;
let bgData=null,navDraft=[];
const navLabels={home:['🏠','Главная'],calendar:['📅','Календарь'],stats:['📊','Статистика'],search:['🔍','Поиск'],more:['✨','Ещё']};
function drawNav(){const e=$('navEditor');e.replaceChildren();navDraft.forEach((x,i)=>{const r=node('div',undefined,'widget-setting'),l=node('label',undefined,'check'),b=node('input');b.type='checkbox';b.checked=x.on;b.disabled=['home','more'].includes(x.key);b.onchange=()=>x.on=b.checked;l.append(b,node('span',navLabels[x.key][1]));r.append(l,btn('↑',()=>{if(i){[navDraft[i-1],navDraft[i]]=[navDraft[i],navDraft[i-1]];drawNav()}}),btn('↓',()=>{if(i<navDraft.length-1){[navDraft[i],navDraft[i+1]]=[navDraft[i+1],navDraft[i]];drawNav()}}));e.append(r)})}
function loadStyleForm(){const p=state.prefs||{},v=$('profileForm').elements;bgData=p.background||null;preview('backgroundPreview','removeBackground',bgData);v.corner.value=p.corner??20;v.compact.checked=!!p.compact;v.card_size.value=p.card_size||'normal';const a=p.nav_pages||['home','calendar','stats','more'];navDraft=[...a,...Object.keys(navLabels).filter(k=>!a.includes(k))].map(key=>({key,on:a.includes(key)}));drawNav()}
function stylePayload(){const v=$('profileForm').elements;return {background:bgData,corner:Number(v.corner.value),compact:v.compact.checked,card_size:v.card_size.value,nav_pages:navDraft.filter(x=>x.on).map(x=>x.key)}}
function applyStyle(p){const root=document.documentElement;root.style.setProperty('--corner',(p.corner??20)+'px');document.body.dataset.compact=String(!!p.compact);document.body.dataset.cardSize=p.card_size||'normal';const sky=document.querySelector('.sky');sky.style.backgroundImage=p.background?`url("${p.background}")`:'';if(p.background&&sky.style.backgroundImage)root.style.setProperty('--planner-wallpaper',sky.style.backgroundImage);else root.style.removeProperty('--planner-wallpaper');document.body.classList.toggle('custom-bg',!!p.background);const nav=document.querySelector('nav');nav.replaceChildren(...(p.nav_pages||['home','calendar','stats','more']).filter(k=>k!=='search').map(k=>{const b=btn(navLabels[k][0],()=>go(k==='search'?'searchPage':k));b.dataset.page=k;b.replaceChildren();const cap=node('div',undefined,'nav-cap');cap.append(lineIcon(k));b.append(cap,node('span',navLabels[k][1]));b.setAttribute('aria-label',navLabels[k][1]);return b}))}
bindPhoto('backgroundFile','profileForm',v=>{bgData=v;preview('backgroundPreview','removeBackground',v)});$('removeBackground').onclick=()=>{bgData=null;preview('backgroundPreview','removeBackground',null)};
function addCheckRow(x={text:'',done:false}){const r=node('div',undefined,'check-edit'),c=node('input'),t=node('input');c.type='checkbox';c.checked=x.done;t.value=x.text;t.maxLength=200;t.placeholder='Подзадача';r.append(c,t,btn('×',()=>r.remove()));$('checkEditor').append(r)}
function drawChecklist(rows){$('checkEditor').replaceChildren();rows.forEach(addCheckRow)}
function readChecklist(){return [...$('checkEditor').children].map(r=>({text:r.children[1].value.trim(),done:r.children[0].checked})).filter(x=>x.text)}
$('addCheck').onclick=()=>{if($('checkEditor').children.length<50)addCheckRow()};
function matchText(r,q){return [r.title,r.notes,r.link,r.subcategory,...(r.tags||[]),...(r.checklist||[]).map(x=>x.text),catById(r.category)?categoryName(catById(r.category)):''].join(' ').toLowerCase().replaceAll('ё','е').includes(q.trim().toLowerCase().replaceAll('ё','е'))}
function renderGlobal(){const q=$('globalSearch').value.trim(),root=$('globalRows');const rows=q?[...state.items,...(state.archivedItems||[])].filter(r=>!isBookItem(r)&&matchText(r,q)):[];root.replaceChildren(...(rows.length?rows.map(r=>r.archived_at?archiveCard(r,'archive'):entry(r)):[node('p',q?'Ничего не найдено':'Введите запрос','meta')]))}
$('globalSearch').oninput=renderGlobal;
function archiveCard(r,mode){return entry(r,mode)}
const purgingRecords=new Set();
async function purgeRecord(r){
 if(purgingRecords.has(r.id)||lifecycleBusy.has(r.id))return;
 purgingRecords.add(r.id);
 try{
  if(!await recordConfirm(r,'purge',()=>api('items/'+r.id+'/lifecycle','PUT',{action:'purge',version:r.version})))return;
  if(loading)await refreshTask;
  state.trashItems=(state.trashItems||[]).filter(x=>x.id!==r.id);void persistVault();
  if(!undoBar.hidden)undoBar.hidden=true;
  await refresh();haptic(true);
  if($('libraryDialog').open&&libraryMode==='trash')await openLibrary('trash');
 }catch(e){if(e.status===409||e.status===404){await refresh();if($('libraryDialog').open&&libraryMode==='trash')await openLibrary('trash')}showMessage(e.message||'Не удалось удалить запись')}
 finally{purgingRecords.delete(r.id)}
}
let libraryMode='';const lifecycleBusy=new Set();async function life(r,action,confirm=false){if(lifecycleBusy.has(r.id)||purgingRecords.has(r.id))return;lifecycleBusy.add(r.id);try{const run=()=>api('items/'+r.id+'/lifecycle','PUT',{action,version:r.version});if(confirm){if(!await recordConfirm(r,action,run))return}else await run();if(loading)await refreshTask;await refresh();haptic(true);if(action==='archive'||action==='trash')offerUndo(r.id,action);if($('libraryDialog').open)await openLibrary(libraryMode)}catch(e){await refresh();showMessage(e.message||'Не удалось изменить запись')}finally{lifecycleBusy.delete(r.id)}}
const inboxLogo = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwQDAwQEBAQFBQQFBwsHBwYGBw4KCggLEA4RERAOEA8SFBoWEhMYEw8QFh8XGBsbHR0dERYgIh8cIhocHRz/2wBDAQUFBQcGBw0HBw0cEhASHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBz/wAARCABwAHADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxvbU8VvE9vM7z7JkK7ItpO/PXnoMVZWFPLk3ozOQNhBwFOe/rxRHBllU4GTjJ6V924jTGWtpLcyiOOKSVyCAqDJJp32SQHBXBr074VeKLD4f+KpL6/sodQjiR0R4sMVfBwyMeOemfQ1f1Wzl+KHjiaTQtL8r7Yw8u3RVURqAMk4AGOpJrheJlCq4yjaCV+a51RpJxvfU8tj0tndRGd+QCSBjn0ruPD/wc8UeI40ltNKlEDciabEafm2M/hX0z4K+EGjeDbeOaeCPUdW7zSLmOI+iKev1P6Vt+M/GVh4O08XN4TLduP3VuDy3ufQV4OI4ilOr7HBw5mdMMNG12fPK/s0eIzHue70xGx90zMf1C1xfif4Sa94ZjeWeO3nhQZZ7adZNvuVzuH5V0fi/4oa74jmkV7t4rc5xBASqAfh1/GuKjFtd2F9PcXxiu4gphhKFvOyefm7YHPNerhVj1aeIkvRJv8b/oZ1I0tkclJAynFRNGT65rYW1luZUjRCXc/L2z+JqIWzHkDkV7KaOJxZmGMrkMCCOoNW9J0a81e7WG0s57rBBdYULELnn6Vsaboh1eWVp9QtLbByz3UhBY+wwSa9h8P6j4e8GaCtnBfW8jFjJLNuXdIT04HPHas6lTl0Suzahh/aO8nZG81rHBFFFbx7I1UKiYxtGOBisy5j2k5IyPSnjX7XUYxNbXsMikdQ4yPw7VzWq+LdL05yklwZZcZKwjdj6npTp1ZbHdUjBK7Z5Y1twOOKt2ujyXju8eVtkPMkg6eg46k+grVtLe2N3b/a94ti48wx/e255x74rq/Ft5osGpNbeFJJ/7L2Da0w+ZWP3scZGeOevv2pVqslNU4rfr0X/B7Hnwppq7OTtdIJnSCKNt5IGGHzE/Tt9K+ufh94Lg8C6GkXlqdWulDXUuOV7iMH0Hf1NeMfBbw+l/4utZp0DQ2ga4YEcEr0/8eIr6btojNPvflc5Oa+K4kx0+aOFg/NnfRgormZHFcR2kEskzEIil2PYADJr5U8aardeMfEkhMqK077I/McKiL2GTwAK+ofFjxy6FqqQDEht3HA68V8i6pZyTXJVFLO5wAoySajhqjHmnO+q0RrJ+5zW3OPmt3M/lp8zltoCnOT04qtNbCOeWFXDvFwwGfz56j36V6B4T8I3GpeIY7baA6qz7gQQMcZyPQn8xXR/Fb4dTi/0jUrCNYsJ9mfHooymR9Mj8q93GZ1DC1403qrXf9fImjgJV4tre9kjxdIiWAOfpX0d8PfCPgK88AyzanJGL+5VhJ5syLKhTn90D0yMdeteM6r4cudMlRvLJjYbgwGQD3GfrVuXw7eWGnR32qzGwtZRmNZFJllHqqDnHucD3rXG1aOJw8aka3JF2affy/wCAYwoVKdR03HVHLarFCt3MLYMIQx2buuO2azCpHHrXVQ6De6ppl1qdlYS/2dbKXa4unCeYB12KByfxx71loqwJcxtbxymRQqu+cx8g5XB68Y5zwa9LC4qnWTVN3sc1ejODvJWuYwgeRwqjc54AHemiL2rSNkygFlIz0z3r0PwB8OZ7+9ttR1ayK6QEMiiQgecf4Rjrt/niuipWhTjzSZlSoTqy5Yo1j8J9Snty0F3ayXGM+Tyu72DHjP5VytjpkVvqSQ6ms8USOVmCKPMXHUYPfNe3aZqgRsO3HrUt94Q0PxBe3Fy/nRXVzg+ckmVDY6lT+teZVxkqbaqbd10PW+qRklKnuUPgqiQ6reIOslsyrnrwwP8AIV3fifxdrGh6jDZaPZWVw/kGeb7U7qSN21VUr06Hkg15rokV94J1y1nuIWCI/wB4cq69Dg/Su98ZX1np+pabrbyg6dd2skXm9sqQ6j6kbx9a+SzWhzY1VUuZSWnqjopQi5KNTYzbD41aRc3Mlj4h0+50W+UHcsn76Jx/ssozg/T8a8q1XxLosTapLoaXlxNIGjtpXiCCDP3m5OdwHA475rI1fW5/E+o+fPjYpIiTH3FrtvhZoej63q5Z76xuDGrbrZZVZ5OCPujsM10ww1LBKU1dXWqvoCitbPQt+Ctd0fSdN0udGH2q2t1tplZcMVYj5l9cMB+BNdPq2pNqzBXYOqnKjA2r9PX61leK/hgzyxR+H41aJ9xlluJMRwgcbQVBZmz27Y5NUNM8Lat4f+0S3N/JLaW0Je5ilLS44JDxEjcRwwK89OK+fzWHtP3lF+qPVwdSmnzT37miIHjB2MRnrg1n3GiWXiDUY/7bmL25bc5cnLn0J7CrWpXkunW9vMthf3a3A3ILa3ZjtxnJBxjr3xVCHV7fU4pPLSaOWM4khuImjkQ+6sP16V4dJ1KbU7bHrNwqXinqzf8AiJZ2uleELyO1VEiljSCNE6AHGcfgDXjOn2miQ6Lc3lxPI2spKBDa+XmNk7kn1/wrs/GGrX+qWdrbyqRawqEDf3yOv49KwbbwXcXmgX2tLNbrBaOqNGzgO2fQflX6TkajHCe0qStztf5JfM+TzGMlVUN3FFfwn4M/4SaSa/v5/JsIn2sE+/I2M4H6cn1r1TUdajLBIEG1QAPQDHAFeVW3i7UrFPJzHJAo2iIoAB9MYqteeKtSuQwUxwoeyLz+Zr3JYWdWfNLZbHNTxFKjC0d3ubdv4pkTBlt0PshINWv+Eyu3kRbWFY19G+Yk1hw20X2iPztwh3Ddt6474rT1+TStJ1C5vNG8+Sxt03xecPn3Y4/In9KdfkUrON9G/IinOpbc7jTtf0TSYifEuqS3N23WyiJEUZ/uuR1Prjge9cZ4h+IVp4ngj0F9lrpk0ytEtuqqEYH353HOOtc3pWi2mrQi+1u9aw09jwVTdNN67B/7MePrWjPL4Qso5Y7Dw6l1bbTmW+zJK3H3uTgH6CvBnSj7S7vJ/gv6+bOtNv8A4J32h/Dvw/DDGLu0upHc/LDcy+Y8v1ReMf5Neq2PkaNZxpNaNaQDCocKFTsB8p+WvnvwtrbW8ENj4baWG8vGJlkZtxt4xjG0nhV5z+Fe22fhe08SxPbXviS/1KKIq0kSFIlb0JKrkjI7HqK8rHJRqJVJ69uv3GrkuTyNe51U22kz6la2ZmtljMvEo8yRQM5Cnjn3Irwzw/8AH20n1W8uNXtoltLt1WOIHc0UY4UHsTyT+Ne5p4S8PadZJaw2n2mAEApc3MkkSqeMkEkY4AxjAot9D0eKV9mgaYhBX57W3Q7WOeC2OSAByPWuOUIuLSIp1kul/U5e/wDih4Vt/LtReRzSSjdt35wPcnOKo6h408O2cKtc2shMgPlqYvMVvow4/PFL8RPhbpHi5Y72SOW0vIF2iSHCMVz0YdD61y3hH4eXVrpU769P5tnaTsltHLkeeobhzjnHoB1rhxNBQj7WLuuqe56WFdLaV1fs/wACnbTR65dO8qmysJBk2sLmRg3Zsnj8P1qprXhqWytnuLO4F1Yjh2UbWj/317fXkV2ctyoTZCBAi8COEbFH4Csw6lLZStIrbwQVdJPmDr3B9qeW55VwklFawvt/kd2KwCxMb7S9fzPMZLby3JCq3BHIyORUL2arAsgkUszEGMZyMY5P5/pXW3Ojtd6kLawjL+cQYlzzgjIGfbp+FYrWhDEEcjiv1HD4iNWKlF7pP5PY+PrUXCTTWxpRWLzsqoCzsQoUDkk16HL8NNN07QLmfXryZJDCzNFbgfuhjPLHqR7Vh+Dnjh8R2LOBwxK5/vYO39cV1fjb7Tqui6hbqGzLC6AgE8kEc15OOqVpVFSg7LqzroU01zdj5uv9buNc1Em1gWO3B2xxk4CIOAPwFaUFhqUkYWFoS5+6C2BWDp0hszsdSr4wR6Hv+te6fDLRkCpqNwSGYDy0eNSrKR1B/wAMVniZewhoh0V7R6njY0rWdO1iPTr+zlsknkEjCX5FKKCQ27oVBP6V9X+BvEOhTS21np1tEt1cQh3mgjISTaOuSBkdeen51neONLsPEXhTULO5iAKQs8MirlonAyCPbjkdxmue+GHjAx6BYafptrLqEcMohklhjISPJ5w2eQB3IAOK+bxlZ17Tas+yX4t/cdCp+44fqer2uo6hc6l5bQrHbRq244zvPYZ7Ad8+1WWN0F2pHbRL2GScfgAKwtRhlm1GNpbvFqrrKYuTkD6c4znjpwOetaN1LbhiZr5xu5CCXbx7AYNYySdmjlcLNWGXSs8flzsh8w7SUUgYPXqT2zSXEsajG0YAwF9B6VlalcwQQLLA0m2KRXcsHI25weW9iaw9a8TWunu4uLqKEDkl3AwPX6VhKm5S1O2lS5kmVdc0NJXkuRd+VjLPuA2gewFea6jqSfOsbblPAPc16XYpJ4rs5n06S1uLblGnZ90IPpxncfYVzd98L5FkDf2xC7E/OPKKcf7POKhZd7SolBep7FDGRpxcZyvYZpHg+XW/Dtve29yBeYbEDjG4BjjDev1rkJ7doZHjdSrqSCpGCDXr2lsmmW0dvEG2RgKM9sVwvjMRya7PIgALqrPj+9jmvusvU6VqL1SWh8/jLTbqLqzHDPHIrqSrKcgg8g16lLdm+tomRz5Mihsr34rE8SaBb/Y2vbZFjeMjzEX7pB7isHTNbn0kGIgTWx5KE42/Q9q0qWr2nHdGcL0W4y2Y3Xvh3o2q3L3cEk1tqJIfcxDROw/vLjv3xWvocU0ITT7K2fzIxnyFydgzzgn+HPQ1o6Vq2nalOFCSbwpco4GDj3BrYfXFtwVjjVB32gDNclaM5+6ld+ZtDlXvJkF1barZ2ss8tq4iVSzFSGwAO4FeTfCHxDLpqTaZp6NNqN0hm8sFVjjGeBlvvHGOOPrXs2l65PLNtLADqSeMVgv8MtFPii715L6e2+04f7PZhUUPjDNkg9eDjHWvNrUGlKnV0v26+Ram7qSVzrU1HyraCW/uktbpogsyRkHJ7gDnuTWff+OrPS4UFvbPO2VjUM6xluw68n8q43xd8Mbu8j+1aN4ivFjXLSwTYYlf9grtGfYg1yL/AAfn8pLtrrUC8ZEiySAAZByP4aijgac43c/kJyV/hPSr7xhrBhea40q3t7FQTK8jl9q9z2Fcw/inw5dWF5Z4hvXnidVigQlnYrgZOScD9K6K41iXU4jYPazS2EqsmOnLDBGD259avaBpGleDbER6XZwRXUwzNKoyx9snt7U8LhpWvUhZ6Wt/nrY3rSS0p2sO0O6j0bwbo9naQfZ41tlAXGPmx8xPuTk/jUdtJJcud+SxOKt3F7JdxvJdMFgQbmZugHrXE6h4wkkhkgsoBAHyplJy2Pb0r1qNLdRjq9zlclBXbNa98UWFoH8lmnmGQF24XPuf8K49IrzWr12jjaaeQ7iFHT/AVVjhLkDqT2r1bTrGHw9pscKAeewBlbuzf4CuxtUFaOrZhFSrPXRIqQaijw+XJCrxt13DINTah4f0/V7CSS3hSG6RSylBgNjsRXLW120L8nKnqK6DTtZSHgc8dzXLiKM171PRnRCcZK0jh0EtrMksLFJEOQRW7D4gt5V/0qF437tHyD+HauqM2n3203FrBKQMA7cEflXP6t4bh8x5bCVPLIyIWPI9QDTjiFN8s00yHSlFXi7i2+qWd0THBKY5B0EmBu+lXEa6zyWNcXPZNC2HUq3vUeJdpAkcL6ZNdPs+zMvaPqj0221GW0QEoMnoRUw1S4nfKls49a8wgvryz4guJEHoDx+VWTr2rFdovZFH+zgH8wK55YNN8ySNFiF1O01K9s9HUPdnbLIflijGW+uOwrDvPGECrts4Hkf+/MMAfQA1yjxySyF5GZ2PJZjkmtPTdKkvmIXaiL9526CtVh4xV5u5DrTk7RViSbVrrU5YEvpCLMsCY4sKMZ6/X610Q8OaLq2sl9OMg0yGNWkDcFm9B3GcZqWy0zTdKtwZY0urhurMPlH0FJNq0NnE8dpFHCX5YoMVzyjKcr0rrp5eti1FLWo7mvMNOtlEMdpbqg6DYKwtU1lp5GCHCjv3NYsuoylmYux/Gs+a4L9OK78PhFHV6mVXEX0Wh//Z';
function inboxGreeting(r){return r.body==="🐱 Cat's planner — ваши общие планы и желания."}
function inboxParts(body){const text=String(body||'');const m=text.match(/^(?:[\p{Extended_Pictographic}\uFE0F\u200D]+\s*)?(Обновление[^:]*|Добавлена запись|Выполнено|Изменена запись|Возвращено в планы|Удалена запись|В корзину|В архив|Восстановлено|Возвращено из архива|Новый комментарий|Добавлена важная дата):\s*(.*)$/u);return m?{kind:m[1],detail:m[2]}:{kind:'Уведомление',detail:text};}
async function inboxAction(path,method,body){try{await api(path,method,body);haptic(true);await updateUnread();if(libraryMode==='inbox'&&$('libraryDialog').open)await openLibrary('inbox')}catch(e){showMessage(e.message)}}
function openPlan(id) {
  const item=state.items.find(r=>r.id===Number(id));
  if(!item){void glassNotice('Запись уже недоступна в активных планах.');return}
  expandedRecords.add('category:'+item.id);
  openList(item.category,item.done?'done':'active');
  requestAnimationFrame(()=>$('items').querySelector('[data-record-id="'+item.id+'"]')?.scrollIntoView({block:'center'}));
}
let requestedRoute=new URL(location.href).searchParams;
function followPlanRoute(){
  if(!state.uid||!authorized()||document.querySelector('dialog[open]'))return;
  const item=requestedRoute.get('item'),day=requestedRoute.get('day');
  if(!item&&!day&&!requestedRoute.has('inbox')&&!requestedRoute.has('secret'))return;
  const inbox=requestedRoute.has('inbox'),secret=requestedRoute.has('secret');
  requestedRoute=new URLSearchParams();
  const url=new URL(location.href);
  for(const k of ['item','day','inbox','secret'])url.searchParams.delete(k);
  history.replaceState(history.state,'',url);
  if(item&&/^\d+$/.test(item))openPlan(item);
  else if(day&&/^\d{4}-\d{2}-\d{2}$/.test(day)){
    const d=new Date(day+'T12:00:00');
    if(Number.isFinite(+d)){month=d;selectedDay=daykey(d);go('calendar')}
  }else if(inbox)void openLibrary('inbox');
  else if(secret)openSecretMessage();
}
navigator.serviceWorker?.addEventListener('message',e=>{
  if(e.data?.type!=='planner-notification')return;
  requestedRoute=new URLSearchParams(e.data.item?{item:String(e.data.item)}:{inbox:'1'});
  if(authorized())void refresh().then(followPlanRoute);
});
document.addEventListener('close',()=>queueMicrotask(followPlanRoute),true);
const inboxDate = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', year:'numeric'});
const inboxClock = new Intl.DateTimeFormat('ru-RU', {hour:'2-digit', minute:'2-digit'});
let inboxRows = [], libraryRequest = 0;
const stagedInbox = new Map();
const sendingInbox = new Set();
let inboxUndoTimer;
const inboxUndoBar = node('div', undefined, 'timeline-undo');
inboxUndoBar.hidden = true;
$('libraryDialog').append(inboxUndoBar);

function refreshTimeline() {
  if (libraryMode === 'inbox' && $('libraryDialog').open) drawTimeline($('libraryRows'));
}

function undoInboxDeletes() {
  clearTimeout(inboxUndoTimer);
  stagedInbox.clear();
  inboxUndoBar.hidden = true;
  refreshTimeline();
}

async function commitInboxDeletes() {
  const batch = [...stagedInbox.values()];
  stagedInbox.clear();
  inboxUndoBar.hidden = true;
  const failures = [];
  for (const op of batch) sendingInbox.add(op.id);
  for (const op of batch) {
    try {
      if (state.uid !== op.uid || state.generation !== op.generation || !authorized()) continue;
      await api('inbox/' + op.id, 'DELETE', undefined, op.generation);
      if (state.uid === op.uid && state.generation === op.generation)
        inboxRows = inboxRows.filter(r => r.id !== op.id);
    } catch (e) { failures.push(e); }
    finally { sendingInbox.delete(op.id); }
  }
  if (libraryMode === 'inbox' && $('libraryDialog').open) await openLibrary('inbox');
  if (failures.length) showMessage('Не удалось подтвердить удаление. Проверьте связь и откройте уведомления ещё раз.');
}

function stageInboxDelete(r) {
  if (!r.read_at || stagedInbox.has(r.id) || sendingInbox.has(r.id)) return;
  stagedInbox.set(r.id, {id:r.id, uid:state.uid, generation:state.generation});
  clearTimeout(inboxUndoTimer);
  inboxUndoTimer = setTimeout(commitInboxDeletes, 6000);
  refreshTimeline();
  inboxUndoBar.querySelector('button')?.focus({preventScroll:true});
}

function timelineRow(r, date) {
  const row = node('article', undefined, 'timeline-row');
  const time = node('time', inboxClock.format(date), 'timeline-time');
  time.dateTime = r.created_at;
  const mark = node('span', undefined, r.read_at ? 'timeline-mark' : 'timeline-mark is-new');
  mark.setAttribute('aria-label', r.read_at ? 'Прочитано' : 'Новое');
  mark.setAttribute('role','img');
  const {kind,detail} = inboxParts(r.body);
  const content = node('div', undefined, 'timeline-content');
  content.append(node('small', kind, 'meta'), node('strong', detail));
  if (r.item_id) {
    const open = btn('Открыть план', () => {
      $('libraryDialog').close();
      openPlan(r.item_id);
    }, 'timeline-link');
    content.append(open);
  }
  const actions = node('div', undefined, 'timeline-actions');
  actions.id = 'inbox-actions-' + r.id;
  actions.hidden = true;
  const more = btn('···', () => reveal(actions.hidden), 'timeline-more');
  more.setAttribute('aria-label','Действия: ' + detail);
  more.setAttribute('aria-controls',actions.id);
  more.setAttribute('aria-expanded','false');
  function reveal(on) {
    for (const other of row.parentElement.querySelectorAll('.timeline-actions:not([hidden])')) {
      other.hidden = true;
      other.parentElement.querySelector('.timeline-more').setAttribute('aria-expanded','false');
    }
    actions.hidden = !on;
    more.setAttribute('aria-expanded',String(on));
  }
  const act = btn(r.read_at ? 'Удалить' : 'Отметить прочитанным', async () => {
    if (r.read_at) { stageInboxDelete(r); return; }
    act.disabled = true;
    try { await inboxAction('inbox/' + r.id,'PUT',{}); }
    finally { act.disabled = false; }
  }, r.read_at ? 'timeline-delete' : 'secondary');
  actions.append(act);
  row.append(time, mark, content, more, actions);
  row.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !actions.hidden) {
      e.preventDefault();e.stopPropagation();reveal(false);more.focus();
    }
  });
  let start;
  row.addEventListener('touchstart', e => {
    start = e.touches.length === 1 && !e.target.closest('button') ? e.touches[0] : null;
  }, {passive:true});
  row.addEventListener('touchcancel', () => { start = null; });
  row.addEventListener('touchend', e => {
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.clientX;
    const dy = e.changedTouches[0].clientY - start.clientY;
    start = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)*1.5) reveal(dx < 0);
  }, {passive:true});
  return row;
}

function drawTimeline(root) {
  root.replaceChildren();
  const visible = inboxRows.filter(r => !stagedInbox.has(r.id) && !sendingInbox.has(r.id))
    .sort((a,b) => Date.parse(b.created_at)-Date.parse(a.created_at) || b.id-a.id);
  if (visible.filter(r => !r.read_at).length > 1) {
    const bar = node('div', undefined, 'inbox-toolbar');
    bar.append(btn('Прочитать все', () => inboxAction('inbox','PUT',{}),'secondary'));
    root.append(bar);
  }
  let group, lastDay;
  for (const r of visible) {
    const date = new Date(r.created_at), day = inboxDate.format(date);
    if (day !== lastDay) {
      group = node('section', undefined, 'timeline-day');
      group.append(node('h3', day));
      root.append(group);
      lastDay = day;
    }
    group.append(timelineRow(r,date));
  }
  if (!visible.length) root.append(node('p','Пока нет уведомлений','meta'));
  const n = stagedInbox.size;
  inboxUndoBar.hidden = !n;
  if (n) {
    const status = node('span', n === 1 ? 'Уведомление удалено' : 'Удалено уведомлений: '+n);
    status.setAttribute('role','status');
    inboxUndoBar.replaceChildren(status,btn('Отменить',undoInboxDeletes,'timeline-link'));
  }
}
async function openLibrary(mode){const seq=++libraryRequest;libraryMode=mode;inboxUndoBar.hidden=true;const root=$('libraryRows');$('libraryTitle').textContent=({archive:'Архив',trash:'Корзина',history:'История изменений',inbox:'Уведомления'})[mode];root.replaceChildren(node('p','Загрузка…','meta'));if(!$('libraryDialog').open)$('libraryDialog').showModal();try{if(mode==='archive'||mode==='trash'){const rows=mode==='archive'?state.archivedItems:state.trashItems;root.replaceChildren();for(const r of rows||[])root.append(archiveCard(r,mode))}else{const data=await api(mode);if(seq!==libraryRequest||libraryMode!==mode||!$('libraryDialog').open)return;root.replaceChildren();const rows=mode==='inbox'?data.rows.filter(r=>!inboxGreeting(r)):data.rows;if(mode==='inbox'){inboxRows=rows;drawTimeline(root)}else for(const r of rows){const e=sectionCard(r.title);e.classList.add('library-record');e.append(node('p',r.action+' · '+(r.actor?person(r.actor):'Система')+' · '+local(r.created_at),'meta'));root.append(e)}if(!rows.length&&mode!=='inbox')root.append(node('p','Пока пусто','meta'))}if(!root.children.length)root.append(node('p','Пока пусто','meta'))}catch(e){if(seq!==libraryRequest)return;root.replaceChildren(node('p',e.message))}}

$('closeLibrary').onclick=()=>$('libraryDialog').close();


// v0.7.2 Clean UI: no schema changes.
const glyphs={home:'<path d="M3 10 12 3l9 7v10H3z"/><path d="M9 20v-7h6v7"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2"/>',stats:'<path d="M4 20V4m0 16h16M9 16v-5m5 5V7m5 9V4"/>',more:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4"/>',eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',eyeoff:'<path d="m3 3 18 18M10 5c7-2 12 7 12 7s-1 2-3 4M6 6c-3 2-4 6-4 6s4 7 10 7c2 0 4-1 5-2"/>',trophy:'<path d="M7 3h10v7a5 5 0 0 1-10 0zm0 2H3v3a4 4 0 0 0 4 4m10-7h4v3a4 4 0 0 1-4 4m-5 3v5m-5 1h10"/>',paw:'<ellipse cx="12" cy="16" rx="6" ry="4"/><ellipse cx="5" cy="9" rx="2" ry="3"/><ellipse cx="10" cy="5" rx="2" ry="3"/><ellipse cx="15" cy="5" rx="2" ry="3"/><ellipse cx="20" cy="9" rx="2" ry="3"/>',archive:'<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v13h14V8m-9 5h4"/>',trash:'<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="m10 3 4 0 1 3 3 1 3 3v4l-3 1-1 3-3 3h-4l-1-3-3-1-3-3v-4l3-1 1-3z"/>',history:'<path d="M3 12a9 9 0 1 1 3 7M3 5v7h7m2-5v5l4 2"/>'};
Object.assign(glyphs,{check:'<path d="m5 12 4 4L19 6"/>',circle:'<circle cx="12" cy="12" r="9"/>',up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',moon:'<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>'});
Object.assign(glyphs,{checkCircle:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',edit:'<path d="m15 5 4 4M4 20l5-1L20 8l-4-4L5 15z"/>',chat:'<path d="M21 11a9 8 0 0 1-9 8H5l-3 2 2-6a8 8 0 1 1 17-4Z"/>',hf4pin:'<path d="m9 3 6 0 0 6 3 4v2H6v-2l3-4zM12 15v6"/>',copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',folder:'<path d="M3 6h7l2 2h9v12H3z"/>',lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',flag:'<path d="M5 21V3l14 2-3 5 3 5-14-2"/>',link:'<path d="m9 15 6-6M8 16l-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m2 2 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0"/>'});
Object.assign(glyphs,{info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',hf5sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',hf5clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'});
function lineIcon(k){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','1.8');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');s.setAttribute('aria-hidden','true');s.classList.add('line-icon');s.innerHTML=glyphs[k]||glyphs.more;return s}
function haptic(success){try{if(success)tg?.HapticFeedback?.notificationOccurred('success');else tg?.HapticFeedback?.selectionChanged()}catch{}}
function updateActiveNav(){for(const b of document.querySelectorAll('nav button')){const active=b.dataset.page===(page==='list'?listOrigin:page==='books'?'home':page==='searchPage'?'search':page);b.classList.toggle('selected',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')}}
let inboxSeq=0;async function updateUnread(){const seq=++inboxSeq;try{const d=await api('unread');if(seq!==inboxSeq)return;const n=d.count;const badge=$('unreadBadge');badge.hidden=n===0;badge.textContent=n>99?'99+':String(n);$('inboxBell').setAttribute('aria-label',n?'Уведомления, непрочитанных: '+n:'Уведомления')}catch{if(seq===inboxSeq)$('unreadBadge').hidden=true}}
function renderHomeSearch(){const q=$('homeSearch').value.trim(),root=$('homeSearchResults');$('homeNormal').hidden=!!q;root.hidden=!q;$('clearHomeSearch').hidden=!q;if(!q){root.replaceChildren();return}const rows=[...state.items,...(state.archivedItems||[])].filter(r=>!isBookItem(r)&&matchText(r,q));root.replaceChildren(node('p','Найдено: '+rows.length,'meta'),...rows.map(r=>r.archived_at?archiveCard(r,'archive'):entry(r)));if(!rows.length)root.append(node('p','Ничего не найдено','meta'))}
const collapsedMemory=new Map();function collapseWidget(k,el){const key='cats-collapse-'+state.uid+'-'+k;let closed=collapsedMemory.get(key)||false;try{closed=localStorage.getItem(key)==='1'||(localStorage.getItem(key)===null&&closed)}catch{}const details=node('details',undefined,'clean-widget');details.open=!closed;const summary=node('summary',widgets[k][1]);if(k==='today'){const heading=el.querySelector('h3');if(heading){const label=node('span',undefined,'hf5-plan-heading');label.append(lineIcon(heading.dataset.icon||'calendar'),node('span',heading.textContent));summary.replaceChildren(label);}}details.append(summary);const content=node('div',undefined,'widget-body');for(const child of [...el.childNodes])content.append(child);const heading=content.querySelector(k==='today'?'h3':k==='pinned'?'h2':'none');if(heading)heading.remove();details.append(content);details.ontoggle=()=>{collapsedMemory.set(key,!details.open);try{localStorage.setItem(key,details.open?'0':'1')}catch{}};el.replaceChildren(details)}
function renderHiddenNavLinks(){const root=$('hiddenNavLinks');root.replaceChildren();const active=state.prefs?.nav_pages||['home','calendar','stats','more'];for(const [k,label] of [['calendar','Календарь'],['stats','Статистика']])if(!active.includes(k))root.append(btn('Открыть: '+label,async()=>{await closeSettings();if(!$('prefs').open)go(k)},'secondary wide'))}
const releases=[["1.2.18","Скрытое окно для личного послания партнёру через Telegram-бота."],["1.2.17","Кривой появляется после трёх нажатий; сердечко отправляется после семи."],["1.2.16","Окно Кривого приведено к макету: один крестик, один маркер и мягкие облака."],["1.2.15","Пасхалка с Кривым после десяти нажатий; сердечко по-прежнему отправляется после семи."],["1.2.14","Книги показываются только в своём разделе; вишлисты и их счётчики больше не дублируют книги."],["1.2.13","Книги получили общий значок, стеклянный переключатель владельца и отдельную личную библиотеку."],['1.2.12','Книги расположены рядом с вишлистами; имя партнёра помещается на вкладке.'],['1.2.11','Добавлен раздел книг: два списка, планы покупок и купленные книги.'],['1.2.10','Поиск, заголовок списков и нижняя панель оформлены по макету Windows 98.'],['1.2.9','Убраны подписи внутри значков категорий в режиме Windows 98.'],['1.2.8','Улучшены события календаря и значки раздела «Ещё» в режиме Windows 98.'],['1.2.7','Исправлено оформление Windows 98 на главной, в календаре, статистике и окнах.'],['1.2.6','В настройках оформления появился режим Windows 98.'],['1.2.5','Тихие обновления и компактное окно быстрых заметок.'],['1.2.4','Быстрые личные заметки, создание с главной и сердечко партнёру.'],['1.2.3','Быстрое создание записей и отдельная история выполненных планов.'],['1.2.2','Ключ доступа можно отключить в настройках устройства.'],['1.2.1','Лента уведомлений по времени, действия свайпом и отмена удаления.'],['1.2.0','Вход ключом при открытии, офлайн-копия, сравнение правок и переход к плану из уведомлений.'],['1.1.3-rc.4','Нижняя панель установленной iPhone PWA ближе к краю экрана.'],['1.1.3-rc.3','Локальные цветные ссылки, без запросов к магазинам. Уточнение полноэкранной прокрутки iPhone.'],['1.1.3-rc.2','Smart Links: предпросмотр шести сервисов, единые круглые кнопки.'],['1.1.3-rc.1','Личные профили, быстрые покупки, календарь и планирование (кандидат).'],['1.1.2','Фон на всю высоту iPhone, включая короткие страницы PWA.'],['1.1.1','Исправление высоты экрана iPhone, нижней панели и прокрутки всплывающих окон.'],['1.1.0','Самостоятельная PWA: вход через Telegram, устройства, ключи доступа и Web Push.'],['1.0.0-rc.4-hotfix.9','Удаление пользовательских категорий: выбор между окончательным удалением содержимого и переносом.'],['1.0.0-rc.4-hotfix.8','Круглые аватары без выхода за границы карточек профиля.'],['1.0.0-rc.4-hotfix.7','Единые стеклянные подтверждения, безопасный перенос категорий и защита черновиков.'],['1.0.0-rc.4-hotfix.6','Окончательное удаление записей из корзины с подтверждением.'],['1.0.0-rc.4-hotfix.5','Динамический виджет ближайших планов: сегодня, завтра или следующая дата без пустых счётчиков.'],['1.0.0-rc.4-hotfix.4','Единые стеклянные записи и проверка изменений каждые 5 секунд.'],['1.0.0-rc.4-hotfix.3','Все выпадающие списки в едином стиле Liquid Glass.'],['1.0.0-rc.4-hotfix.2','Единые шапки окон, новая форма категорий, читаемые подсказки, компактные вишлисты и статистика.'],['1.0.0-rc.4-hotfix.1','Без игровой механики: компактная главная, уведомления, навигация, персональный порядок категорий.'],['1.0.0-rc.4','Чистка купонов, черновики и статистика архива.'],['1.0.0-rc.3','Стеклянный редактор, фильтры, просмотр фото и запуск бота.'],['1.0.0-rc.2','Массовые действия, интерактивные напоминания, недельная сводка и уточнение интерфейса.'],['1.0.0-rc.1','Единый стиль окон, адаптивный редактор, улучшения надёжности и синхронизации.'],['0.7.7','Настройки доведены до iPhone-стиля: новый список разделов, аккуратные строки, аватар, правильная навигация и единый Liquid Glass.'],['0.7.6','Настройки в стиле iOS: подразделы, автосохранение, предпросмотр и перетаскивание.'],['0.7.5','Информативные уведомления, новый значок, очистка прочитанных сообщений.'],['0.7.4','Приглушённая статистика, единый стеклянный календарь без фонов под обычными датами, общий прогресс без сравнения партнёров.'],['0.7.3','Единый стеклянный стиль: календарь, статистика, записи, меню и центрирование иконок.'],['0.7.2','Liquid Glass, сгруппированные списки, плавающая панель, жесты и адаптация под iPhone.'],['0.7.1','Компактная главная, поиск, колокольчик, плитки меню, новая навигация и единые настройки.'],['0.7.0','Анимация питомца, чек-листы, теги, архив, корзина, история действий и оформление.'],['0.6.2','Настройки перенесены в «Ещё», крестики в окнах.'],['0.6.1','Компактная главная, переключатель вида, крестик редактора.'],['0.6.0','Питомец, магазин, достижения, купоны, Inline, виджет «Сегодня».'],['0.5.0','Профили, фото, бюджет, комментарии, повторы, важные даты, резервные копии.'],['0.4.2','Список и плитки, исправление поиска и нажатий.'],['0.4.1','Раскрываемые списки выполненных дел.'],['0.4.0','Два вишлиста и расширение статистики.'],['0.3.0','Сказочный фон и управление категориями.'],['0.2.0','GitHub Pages и Supabase.'],['0.1.0','Первая версия планировщика.']];
function openUpdates(){const root=$('updateRows');root.replaceChildren();for(const [v,d] of releases){const el=node('article',undefined,'release');el.append(node('strong','v'+v),node('p',d));root.append(el)}$('updatesDialog').showModal()}
$('closeUpdates').onclick=()=>$('updatesDialog').close();$('bellIcon').append(lineIcon('bell'));$('homeSearchIcon').append(lineIcon('search'));$('inboxBell').onclick=()=>openLibrary('inbox');$('homeSearch').oninput=renderHomeSearch;$('clearHomeSearch').onclick=()=>{$('homeSearch').value='';renderHomeSearch()};$('actionHistory').onclick=()=>openLibrary('history');


// iOS Edition: gestures use the existing versioned API and never delete directly.
Object.assign(glyphs,{
 clipboard:'<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6m-6 4h6"/>',
 gift:'<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8C4 8 5 1 9 3c2 1 3 5 3 5s1-4 3-5c4-2 5 5-3 5"/>',
 heart:'<path d="M20 5a5 5 0 0 0-8 1 5 5 0 0 0-8-1c-5 5 3 11 8 15 5-4 13-10 8-15Z"/>',
 film:'<rect x="3" y="8" width="18" height="13" rx="2"/><path d="m3 8 17-5M7 7l2 4m4-6 2 4M3 13h18"/>',
 pin:'<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
 cart:'<path d="M2 4h3l3 12h11l3-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>',
 plane:'<path d="m3 13 8-3 1-7 2-1 2 7 5-1 1 2-6 4-1 7-2 1-2-7-6 1Z"/>',
 bulb:'<path d="M9 18h6m-5 3h4M8 15c0-3-3-3-3-7a7 7 0 0 1 14 0c0 4-3 4-3 7Z"/>',
 folder:'<path d="M3 7V5h6l2 3h10v12H3Z"/>',dots:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/>'});
function categoryGlyph(i){return {'📋':'clipboard','🎁':'gift','💝':'heart','🎬':'film','📍':'pin','🛒':'cart','✈️':'plane','📅':'calendar','💡':'bulb','📁':'folder','❤️':'heart','📚':'book','☕':'coffee','🎵':'music','📷':'picture','🎮':'game','🏠':'home','🍴':'food','🐾':'paw','⭐':'star','🎧':'headphones','🌸':'flower'}[i]}
function bindLongPress(el,action){let timer=null,start=null,fired=false;const cancel=()=>{clearTimeout(timer);timer=null;start=null};el.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'||!e.isPrimary)return;fired=false;start=[e.clientX,e.clientY];timer=setTimeout(()=>{timer=null;fired=true;haptic(false);action()},550)});el.addEventListener('pointermove',e=>{if(start&&Math.hypot(e.clientX-start[0],e.clientY-start[1])>10)cancel()});for(const k of ['pointerup','pointercancel','pointerleave'])el.addEventListener(k,cancel);el.addEventListener('contextmenu',e=>{if(e.pointerType==='touch'||fired)e.preventDefault()});el.addEventListener('click',e=>{if(fired){e.preventDefault();e.stopImmediatePropagation();fired=false}},true)}
function bindEntrySwipe(el,r){let start=null,dx=0,locked=false;const reset=()=>{el.style.transform='';el.classList.remove('swiping');start=null;dx=0;locked=false};el.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch'||!e.isPrimary||e.target.closest('button,input,textarea,select,a,label,summary'))return;start=[e.clientX,e.clientY];dx=0});el.addEventListener('pointermove',e=>{if(!start)return;dx=e.clientX-start[0];const dy=e.clientY-start[1];if(!locked&&Math.abs(dy)>12&&Math.abs(dy)>Math.abs(dx)){reset();return}if(Math.abs(dx)>18&&Math.abs(dx)>Math.abs(dy)*1.5){locked=true;el.classList.add('swiping');el.style.transform=`translateX(${Math.max(-70,Math.min(70,dx*.45))}px)`}});el.addEventListener('pointercancel',reset);el.addEventListener('pointerup',async()=>{const d=dx,ok=locked;reset();if(!ok||Math.abs(d)<75)return;haptic(false);if(d>0){if(await glassConfirm(r.done?'Вернуть запись в активные?':'Отметить запись выполненной?',r.done?'Вернуть':'Выполнить'))mutate('items/'+r.id,'PUT',{...r,done:!r.done,private:!!r.private})}else await life(r,'archive',true)})}
function updateSafeInsets(){const r=document.documentElement;const a=tg?.initData?tg.safeAreaInset||{}:{},b=tg?.initData?tg.contentSafeAreaInset||{}:{};for(const side of ['top','bottom','left','right'])r.style.setProperty('--tg-safe-'+side,Math.max(0,Number(a[side]||0),Number(b[side]||0))+'px')}
updateSafeInsets();try{tg?.onEvent?.('safeAreaChanged',updateSafeInsets);tg?.onEvent?.('contentSafeAreaChanged',updateSafeInsets)}catch{}

const calendarAdd=btn('＋ Событие',()=>{const c=state.categories.find(c=>categoryType(c)==='calendar');if(c)cat=c.id;edit(null);if(c) $('editform').elements.category.value=c.id;const day=selectedDay?selectedDay.split('-').map(Number):[month.getFullYear(),month.getMonth()+1,month.getDate()];$('editform').elements.due.value=localInput(new Date(day[0],day[1]-1,day[2],12));adaptEditor()},'secondary wide');$('newDate').before(calendarAdd);
$('calendarToday').onclick=()=>{month=new Date();selectedDay=daykey(month);renderCalendar();haptic(false)};
let calendarTouch=null;const calendarBox=$('days');calendarBox.addEventListener('touchstart',e=>{calendarTouch={x:e.touches[0].clientX,y:e.touches[0].clientY}},{passive:true});calendarBox.addEventListener('touchend',e=>{if(!calendarTouch)return;const t=e.changedTouches[0],dx=t.clientX-calendarTouch.x,dy=t.clientY-calendarTouch.y;calendarTouch=null;if(Math.abs(dx)>75&&Math.abs(dx)>Math.abs(dy)*1.6){month=new Date(month.getFullYear(),month.getMonth()+(dx<0?1:-1),1);selectedDay=null;renderCalendar();haptic(false)}},{passive:true});calendarBox.addEventListener('touchcancel',()=>calendarTouch=null,{passive:true});
// v1.0.0-rc.4-hotfix.1: refined iPhone-style settings with cleaner navigation and Liquid Glass alignment.
const settingsSections=[['profile','Мой профиль','Имя и аватар','person'],['appearance','Оформление','Тема, фон и карточки','palette'],['home','Главная страница','Виджеты и вид категорий','home'],['nav','Нижняя панель','Вкладки и порядок','more'],['notifications','Уведомления','Напоминания и тихие часы','bell'],['bot','Характер бота','Стиль общения','message'],['general','Основные','Тактильный отклик и поведение','settings'],['data','Данные и безопасность','Экспорт и история','archive'],['about','О приложении','Версия 1.1.3-rc.2','history']];
Object.assign(glyphs,{person:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',palette:'<path d="M12 3a9 9 0 1 0 0 18h2a2 2 0 0 0 1-4c-2-1-1-3 1-3h2a3 3 0 0 0 3-3 9 9 0 0 0-9-8Z"/><path d="M7 9h.01M12 6h.01M17 9h.01M6 14h.01"/>',message:'<path d="M21 11a9 9 0 0 1-9 9 10 10 0 0 1-4-1l-5 2 2-5a9 9 0 1 1 16-5Z"/>'});
let settingsPage='main', settingsQueue=Promise.resolve(), settingsPending=0, settingsFailed={}, settingsDraft={}, settingsTimers=new Map(), settingsPhotoBusy=0;
Object.assign(glyphs,{left:'<path d="m15 5-7 7 7 7"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>'});const settingsRoot=$('prefs');
const settingsHead=node('div',undefined,'settings-head');
const settingsBack=btn('‹',()=>showSettingsPage('main'),'settings-icon');
settingsBack.setAttribute('aria-label','Назад к списку настроек');settingsBack.replaceChildren(lineIcon('left'));
const settingsTitle=node('h2','Настройки');
const settingsClose=$('closePrefsTop');
settingsClose.className='settings-icon';settingsClose.replaceChildren(lineIcon('close'));
settingsClose.setAttribute('aria-label','Закрыть настройки');settingsClose.autofocus=true;
settingsClose.onclick=()=>settingsPage==='main'?closeSettings():showSettingsPage('main');
const settingsStatus=node('div','','settings-status');
settingsStatus.setAttribute('role','status');
settingsHead.append(settingsBack,settingsTitle,settingsClose,settingsStatus);
const settingsBody=node('div',undefined,'settings-body');
const settingsPanels={};
for(const k of ['main',...settingsSections.map(s=>s[0])]){const el=node('section',undefined,'settings-panel');el.dataset.settingsPage=k;settingsPanels[k]=el;settingsBody.append(el)}
function settingsGroup(panel,title){if(title)panel.append(node('h3',title,'settings-caption'));const g=node('div',undefined,'settings-grouped');panel.append(g);return g}
function settingLink(title,subtitle,icon,fn){const b=btn('',fn,'settings-link');const mark=node('span',undefined,'settings-symbol');mark.append(lineIcon(icon));const words=node('span',undefined,'settings-words');words.append(node('strong',title));if(subtitle)words.append(node('small',subtitle));b.append(mark,words,node('span','›','settings-chevron'));return b}
const profileForm=$('profileForm'),pv=profileForm.elements, cv=$('coupleForm').elements;
const fields={};for(const key of ['name','theme','accent','opacity','scale','layout','corner','card_size','compact'])fields[key]=pv[key];for(const key of ['tone','notify_reminders','notify_updates','quiet_start','quiet_end'])fields[key]=cv[key];
const photoFields={avatar:[$('avatarFile'),$('avatarPreview'),$('removeAvatar')],background:[$('backgroundFile'),$('backgroundPreview'),$('removeBackground')]};
const photoSync={};
function moveField(key,group,label){const f=fields[key];const wrap=node('label',undefined,'setting-field');wrap.dataset.field=key;wrap.append(node('span',label,'setting-title'));if(f.type==='range'){wrap.classList.add('setting-range-row');const value=node('output');const update=()=>value.textContent=f.value+(key==='corner'?' px':'%');f.addEventListener('input',update);f.settingsUpdate=update;wrap.append(value)}if(f.type==='checkbox')wrap.classList.add('setting-switch-row');else if(f.type==='text'||f.type==='time'||f.tagName==='SELECT')wrap.classList.add('setting-stack-row');f.removeAttribute('form');wrap.append(f);group.append(wrap);return wrap}
function photoPicker(key,group,title,subtitle=''){const [input,img,remove]=photoFields[key];const wrap=node('div',undefined,'settings-photo-card'+(key==='avatar'?' avatar-card':''));const hero=node('div',undefined,key==='avatar'?'settings-avatar-shell':'settings-cover-shell');const placeholder=node('div',key==='avatar'?'☾':'✦','settings-photo-placeholder'+(key==='avatar'?' avatar':''));if(key==='avatar'){placeholder.replaceChildren(lineIcon('person'));}img.classList.add('settings-image');if(key==='avatar')img.classList.add('avatar');hero.append(img,placeholder);const text=node('div',undefined,'settings-photo-text');text.append(node('strong',key==='avatar'?'Фотография профиля':'Свой фон'));if(subtitle)text.append(node('small',subtitle));const pick=btn(title,()=>input.click(),'settings-chip');const clear=btn(key==='avatar'?'Убрать фото':'Стандартный фон',async()=>{if(!await confirmSheet({title:key==='avatar'?'Удалить фотографию профиля?':'Вернуть стандартный фон?',detail:'Изменится только ваше оформление.',accept:key==='avatar'?'Удалить':'Вернуть',danger:key==='avatar',icon:'picture'}))return;settingsDraft[key]=null;preview(img.id,remove.id,null);queueSetting('profile',{[key]:null});sync();refreshSettingsPreview()},'settings-chip subtle');const actions=node('div',undefined,'settings-photo-actions');actions.append(pick,clear);input.hidden=true;remove.hidden=true;wrap.append(hero,text,actions,input,remove);group.append(wrap);const sync=()=>{const has=!!img.getAttribute('src');placeholder.hidden=has;clear.hidden=!has;remove.hidden=true;hero.classList.toggle('empty',!has)};photoSync[key]=sync;input.onchange=async()=>{const file=input.files[0];if(!file)return;settingsPhotoBusy++;updateSettingsStatus();try{const data=await compress(file);settingsDraft[key]=data;preview(img.id,remove.id,data);queueSetting('profile',{[key]:data});refreshSettingsPreview();sync()}catch(e){showMessage(e.message)}finally{settingsPhotoBusy--;input.value='';updateSettingsStatus()}};sync()}
const mainProfile=settingsGroup(settingsPanels.main);
const profileLink=settingLink('Мой профиль','Имя и аватар','person',()=>showSettingsPage('profile'));
profileLink.classList.add('profile-settings-link');mainProfile.append(profileLink);
for(const [title,keys] of [['Интерфейс',['appearance','home','nav']],['Общение',['notifications','bot']],['Приложение',['general','data','about']]]){const g=settingsGroup(settingsPanels.main,title);for(const k of keys){const s=settingsSections.find(x=>x[0]===k);g.append(settingLink(s[1],s[2],s[3],()=>showSettingsPage(k)))}}
const profileHero=settingsGroup(settingsPanels.profile);
photoPicker('avatar',profileHero,'Выбрать фото','Имя используется в вишлистах, записях и комментариях. Фото отображается в вашем профиле.');
moveField('name',profileHero,'Отображаемое имя');
settingsPanels.profile.append(node('p','Оформление, вкладки и остальные параметры сохраняются отдельно для каждого пользователя.','settings-note'));
const appearance=settingsPanels.appearance,themeGroup=settingsGroup(appearance,'Цветовая тема');
// Interface mode belongs to this installation; profile wallpaper and colours are independent.
const modeGroup=settingsGroup(appearance,'Интерфейс на этом устройстве');
appearance.prepend(modeGroup.previousElementSibling,modeGroup);
const modePicker=node('div',undefined,'interface-modes');
modePicker.setAttribute('role','group');
modePicker.setAttribute('aria-label','Стиль интерфейса');
modeGroup.append(modePicker);
const modeKey='cats-planner-interface-mode';
function setInterfaceMode(mode){
 document.documentElement.dataset.interface=mode==='win98'?'win98':'classic';
 for(const choice of modePicker.children)choice.setAttribute('aria-pressed',String(choice.dataset.mode===document.documentElement.dataset.interface));
}
for(const [id,title] of [['classic','Обычный'],['win98','Windows 98']]){
 const choice=btn(title,()=>{
  setInterfaceMode(id);
  try{localStorage.setItem(modeKey,id)}catch{void glassNotice('Стиль выбран до закрытия приложения: сохранение на устройстве недоступно.')}
 },'secondary');
 choice.dataset.mode=id;modePicker.append(choice);
}
let savedMode='classic';
try{savedMode=localStorage.getItem(modeKey)}catch{}
setInterfaceMode(savedMode);
window.addEventListener('storage',e=>{if(e.key===modeKey||e.key===null)setInterfaceMode(e.newValue)});
const themeGrid=node('div',undefined,'settings-themes');
themeGroup.append(themeGrid);
const themeColors={dreamy:['#7268a9','#3a3b65'],night:['#25283d','#40445e'],rose:['#b481a1','#70516f'],light:['#d6c8ee','#f0e8fc'],forest:['#769d91','#365b58'],peach:['#d7a38c','#896678'],midnight:['#181d2f','#303953']};
for(const o of fields.theme.options){const b=btn('',()=>{fields.theme.value=o.value;fields.theme.dispatchEvent(new Event('change'))},'settings-theme');b.dataset.value=o.value;const sw=node('span',undefined,'theme-swatch');sw.style.background=themeColors[o.value][0];for(let i=0;i<2;i++){const stripe=node('i');stripe.style.background=themeColors[o.value][1];sw.append(stripe)}b.append(sw,node('small',o.textContent.replace(' (котики)','')));themeGrid.append(b)}
fields.theme.hidden=true;themeGroup.append(fields.theme);moveField('accent',themeGroup,'Акцент');photoPicker('background',settingsGroup(appearance,'Фоновое изображение'),'Выбрать изображение','Можно вернуть стандартный фон в любой момент.');
const appearanceControls=settingsGroup(appearance,'Карточки и текст');
for(const [k,l] of [['opacity','Непрозрачность'],['scale','Размер текста'],['corner','Скругление'],['card_size','Размер карточек']])moveField(k,appearanceControls,l);
const visualPreview=node('div',undefined,'settings-preview');const sample=node('div',undefined,'settings-preview-card');sample.append(lineIcon('home'),node('span','Наши дела'),node('small','2 активных · 5 всего'));visualPreview.append(sample);settingsGroup(appearance,'Предпросмотр').append(visualPreview);
const reset=settingLink('Сбросить оформление','Вернуть стандартный Liquid Glass','history',async()=>{if(!await confirmSheet({title:'Сбросить оформление?',detail:'Будут восстановлены стандартные цвета, фон и размеры. Записи останутся без изменений.',accept:'Сбросить',icon:'history'}))return;const p={theme:'dreamy',accent:'#aa8cf0',opacity:85,scale:100,corner:20,card_size:'normal',compact:false,background:null};for(const [k,v] of Object.entries(p)){if(fields[k]){if(fields[k].type==='checkbox')fields[k].checked=v;else fields[k].value=v}}Object.assign(settingsDraft,p);preview('backgroundPreview','removeBackground',null);photoSync.background?.();queueSetting('profile',p);refreshSettingsPreview()});settingsGroup(appearance).append(reset);
const homeGroup=settingsGroup(settingsPanels.home,'Вид категорий');moveField('layout',homeGroup,'Категории');moveField('compact',homeGroup,'Компактный режим');const widgetGroup=settingsGroup(settingsPanels.home,'Виджеты на главной');widgetGroup.append($('widgetOrder'));settingsPanels.home.append(node('p','Виджет «Ближайшие планы» показывает ближайший день с незавершёнными планами и просроченные дела. Если таких записей нет, он скрывается. Строки можно переставлять за ручку справа.','settings-note'));
settingsGroup(settingsPanels.nav,'Вкладки').append($('navEditor'));settingsPanels.nav.append(node('p','Главная и «Ещё» всегда доступны. Перетаскивайте строки за ручку справа.','settings-note'));const navPreview=node('div',undefined,'settings-nav-preview');settingsGroup(settingsPanels.nav,'Предпросмотр').append(navPreview);const links=$('hiddenNavLinks');settingsPanels.nav.append(links);
const notificationGroup=settingsGroup(settingsPanels.notifications,'Сообщения от бота');const notify=$('notify');const notifyRow=node('label',undefined,'setting-field setting-switch-row');notifyRow.append(node('span','Разрешить уведомления','setting-title'),notify);notificationGroup.append(notifyRow);moveField('notify_reminders',notificationGroup,'Напоминания о делах');moveField('notify_updates',notificationGroup,'Изменения общих записей');const quietGroup=settingsGroup(settingsPanels.notifications,'Тихие часы');const quietToggle=node('input');quietToggle.type='checkbox';const quietRow=node('label',undefined,'setting-field setting-switch-row');quietRow.append(node('span','Не беспокоить','setting-title'),quietToggle);quietGroup.append(quietRow);const quietStartRow=moveField('quiet_start',quietGroup,'Начало');const quietEndRow=moveField('quiet_end',quietGroup,'Окончание');const quietPreview=node('p','','settings-note');quietGroup.append(quietPreview);
function previewQuiet(){
 const start=fields.quiet_start.value,end=fields.quiet_end.value;
 quietPreview.textContent=quietToggle.checked&&start&&end&&start!==end?'С '+start+' до '+end+' ваши уведомления отложены до '+end+'. У партнёра своё расписание.':'';
}
quietGroup.addEventListener('change',previewQuiet);
settingsPanels.notifications.append(node('p','Тихие часы откладывают отправку в Telegram. События сохраняются в центре уведомлений.','settings-note'));
const botGroup=settingsGroup(settingsPanels.bot,'Стиль общения');moveField('tone',botGroup,'Характер бота');const botExample=node('p',undefined,'settings-example');settingsGroup(settingsPanels.bot,'Пример сообщения').append(botExample);
const generalGroup=settingsGroup(settingsPanels.general,'Поведение');const hapticToggle=node('input');hapticToggle.type='checkbox';const hapticRow=node('label',undefined,'setting-field setting-switch-row');hapticRow.append(node('span','Тактильный отклик','setting-title'),hapticToggle);generalGroup.append(hapticRow,node('p','Часовой пояс определяется автоматически по устройству.','settings-note'));
const dataGroup=settingsGroup(settingsPanels.data,'Резервное копирование');dataGroup.append(settingLink('Экспорт данных','Резервная копия JSON','archive',()=>$('backup').click()),settingLink('История действий','Изменения записей','history',()=>openLibrary('history')));settingsPanels.data.append(node('p','Личные записи партнёра не включаются в экспорт. Храните копию в безопасном месте.','settings-note'));
const aboutGroup=settingsGroup(settingsPanels.about,'О приложении');const logo=node('img',undefined,'settings-logo');logo.src=inboxLogo;logo.alt='Cat’s Planner';aboutGroup.append(logo,node('h3',"Cat's Planner · v1.2.18",'settings-about-title'),settingLink('История обновлений','Что нового','history',openUpdates));settingsPanels.about.append(node('p','Настройки выполнены в стиле iPhone и адаптированы под ваш Liquid Glass дизайн.','settings-note'));
const legacy=node('div');legacy.hidden=true;for(const el of [$('backup'),$('actionHistory'),$('coupleSettings'),$('closeprefs'),profileForm])legacy.append(el);settingsRoot.replaceChildren(settingsHead,settingsBody,legacy);
function updateProfileLink(){const p=state.prefs||{};profileLink.querySelector('strong').textContent=p.name||'Мой профиль';const icon=profileLink.querySelector('.settings-symbol');icon.replaceChildren();if(p.avatar){const im=node('img');im.src=p.avatar;im.alt='';icon.append(im)}else icon.append(lineIcon('person'))}
function showSettingsPage(k){if(settingsPage==='main'&&k!=='main')settingsMainScroll=settingsBody.scrollTop;settingsPage=k;for(const [id,p] of Object.entries(settingsPanels))p.hidden=id!==k;settingsBack.hidden=k==='main';settingsTitle.textContent=k==='main'?'Настройки':settingsSections.find(s=>s[0]===k)[1];settingsBody.scrollTop=k==='main'?settingsMainScroll:0;if(k==='home')drawCategoryOrder();settingsPanels[k].classList.remove('settings-enter');void settingsPanels[k].offsetWidth;settingsPanels[k].classList.add('settings-enter');refreshSettingsPreview()}
function updateSettingsStatus(){const fail=Object.keys(settingsFailed).length;settingsStatus.textContent=settingsPending||settingsPhotoBusy?'Сохранение…':fail?'Не сохранено · нажми для повтора':'Сохранено';settingsStatus.classList.toggle('failed',!!fail&&!settingsPending);settingsStatus.onclick=fail?()=>{for(const [path,p] of Object.entries(settingsFailed))queueSetting(path,p)}:null}
function queueSetting(path,payload){const queuedGeneration=state.generation;settingsPending++;updateSettingsStatus();settingsQueue=settingsQueue.then(async()=>{try{if(queuedGeneration!==state.generation)throw Error('Настройки предыдущего поколения');await api(path,'PUT',payload);if(settingsFailed[path]){for(const k of Object.keys(payload))delete settingsFailed[path][k];if(!Object.keys(settingsFailed[path]).length)delete settingsFailed[path]}if(path==='profile'){state.prefs={...state.prefs,...payload};if('name' in payload||'avatar' in payload){state.profiles=(state.profiles||[]).map(p=>Number(p.id)===Number(state.uid)?{...p,...('name' in payload?{name:payload.name.trim()}:{}),...('avatar' in payload?{avatar:payload.avatar}:{})}:p)}if('layout' in payload){layoutOverride=null;try{localStorage.setItem('cats-layout-'+state.uid,payload.layout)}catch{}}}else if(path==='settings')state.enabled=payload.enabled;applyPrefs();render();renderHiddenNavLinks();updateProfileLink();}catch(e){settingsFailed[path]={...settingsFailed[path],...payload};settingsStatus.title=e.message}finally{settingsPending--;updateSettingsStatus()}});return settingsQueue}
function queueField(k){const f=fields[k];let value=f.type==='checkbox'?f.checked:f.type==='range'?Number(f.value):f.value;settingsDraft[k]=value;queueSetting('profile',{[k]:value});refreshSettingsPreview()}
for(const k of ['name','theme','accent','opacity','scale','layout','corner','card_size','compact','tone','notify_reminders','notify_updates']){const f=fields[k];f.onchange=()=>{if(settingsTimers.has(k)){clearTimeout(settingsTimers.get(k));settingsTimers.delete(k)}queueField(k)};if(['name','opacity','scale','corner','accent'].includes(k))f.oninput=()=>{settingsDraft[k]=f.type==='range'?Number(f.value):f.value;refreshSettingsPreview();clearTimeout(settingsTimers.get(k));settingsTimers.set(k,setTimeout(()=>{settingsTimers.delete(k);queueField(k)},350))}}
notify.onchange=()=>queueSetting('settings',{enabled:notify.checked});function saveQuiet(){quietStartRow.hidden=quietEndRow.hidden=!quietToggle.checked;if(quietToggle.checked&&(!fields.quiet_start.value||!fields.quiet_end.value))return;queueSetting('profile',{quiet_start:quietToggle.checked?fromTime(fields.quiet_start.value):null,quiet_end:quietToggle.checked?fromTime(fields.quiet_end.value):null,tz:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'})}quietToggle.onchange=()=>{if(quietToggle.checked){fields.quiet_start.value||='23:00';fields.quiet_end.value||='08:00'}saveQuiet()};fields.quiet_start.onchange=fields.quiet_end.onchange=saveQuiet;
function hapticEnabled(){try{return localStorage.getItem('cats-haptic-'+state.uid)!=='0'}catch{return true}}const priorHaptic=haptic;haptic=function(success){if(hapticEnabled())priorHaptic(success)};hapticToggle.onchange=()=>{try{localStorage.setItem('cats-haptic-'+state.uid,hapticToggle.checked?'1':'0')}catch{}haptic(false)};
function refreshSettingsPreview(){for(const b of themeGrid.children)b.setAttribute('aria-pressed',String(b.dataset.value===fields.theme.value));for(const k of ['opacity','scale','corner'])fields[k].settingsUpdate();const colors=themeColors[fields.theme.value]||themeColors.dreamy;visualPreview.style.backgroundColor=colors[0];visualPreview.style.backgroundImage=settingsDraft.background?`url("${settingsDraft.background}")`:fields.theme.value==='dreamy'?"url('assets/dreamy-theme-reference.png')":'';sample.style.backgroundColor=colors[1]+Math.round(Number(fields.opacity.value)*2.55).toString(16).padStart(2,'0');sample.style.borderRadius=fields.corner.value+'px';sample.style.fontSize=16*Number(fields.scale.value)/100+'px';sample.style.padding=fields.card_size.value==='small'?'8px':fields.card_size.value==='large'?'20px':'12px';sample.style.color=fields.theme.value==='light'?'#3e3451':'#fff';sample.querySelector('svg').style.color=fields.accent.value;botExample.textContent=({care:'💕 Напоминаю о вашем уютном вечере. Хорошего вам дня!',meme:'🗿 Легенда, дело само себя не сделает.',sarcasm:'Помнишь этот план? Он тоже тебя помнит.',plain:'Напоминание: сегодня запланировано дело.'})[fields.tone.value]||'';navPreview.replaceChildren(...navDraft.filter(x=>x.on).map(x=>{const r=node('span');r.append(lineIcon(x.key),node('small',navLabels[x.key][1]));return r}));photoSync.avatar?.();photoSync.background?.();}
function reorderSettings(root,list,enabledKey,labelFor,save,redraw){root.replaceChildren();list.forEach((x,i)=>{const row=node('div',undefined,'settings-order-row');row.dataset.index=i;const title=node('div',labelFor(x),'settings-order-title');const input=node('input');input.type='checkbox';input.checked=x[enabledKey];input.disabled=root.id==='navEditor'&&['home','more'].includes(x.key);input.onchange=()=>{x[enabledKey]=input.checked;save();refreshSettingsPreview()};const handle=btn('⋮⋮',null,'settings-drag');handle.setAttribute('aria-label','Переместить '+labelFor(x));const move=(j)=>{if(j<0||j>=list.length||j===i)return;const [v]=list.splice(i,1);list.splice(j,0,v);redraw();save();refreshSettingsPreview()};handle.onkeydown=e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();move(i+(e.key==='ArrowUp'?-1:1));root.children[i+(e.key==='ArrowUp'?-1:1)]?.querySelector('.settings-drag')?.focus()}};handle.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();handle.setPointerCapture(e.pointerId);let target=i;row.classList.add('dragging');const over=ev=>{const hit=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('.settings-order-row');if(hit?.parentNode===root)target=Number(hit.dataset.index);for(const r of root.children)r.classList.toggle('drag-target',Number(r.dataset.index)===target&&target!==i)};const end=()=>{handle.removeEventListener('pointermove',over);handle.removeEventListener('pointerup',end);handle.removeEventListener('pointercancel',cancel);row.classList.remove('dragging');for(const r of root.children)r.classList.remove('drag-target');move(target)};const cancel=()=>{target=i;end()};handle.addEventListener('pointermove',over);handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',cancel)};row.append(title,input,handle);root.append(row)})}
drawNav=function(){reorderSettings($('navEditor'),navDraft,'on',x=>navLabels[x.key][1],()=>queueSetting('profile',{nav_pages:navDraft.filter(x=>x.on).map(x=>x.key)}),drawNav)};drawWidgetOrder=function(){reorderSettings($('widgetOrder'),widgetEdit,'enabled',x=>widgets[x.key][1],()=>queueSetting('profile',{home_widgets:widgetEdit.filter(x=>x.enabled).map(x=>x.key)}),drawWidgetOrder)};
openPrefs=function(){if(settingsRoot.open)return;const p=state.prefs||{};settingsDraft={...p};for(const [k,v] of Object.entries({name:p.name||'',theme:p.theme||'dreamy',accent:p.accent||'#aa8cf0',opacity:p.opacity??85,scale:p.scale??100,layout:currentLayout(),corner:p.corner??20,card_size:p.card_size||'normal',tone:p.tone||'care',quiet_start:toTime(p.quiet_start),quiet_end:toTime(p.quiet_end)}))fields[k].value=v;for(const k of ['notify_reminders','notify_updates'])fields[k].checked=p[k]!==false;fields.compact.checked=!!p.compact;notify.checked=state.enabled;quietToggle.checked=p.quiet_start!=null&&p.quiet_end!=null;quietStartRow.hidden=quietEndRow.hidden=!quietToggle.checked;previewQuiet();hapticToggle.checked=hapticEnabled();preview('avatarPreview','removeAvatar',p.avatar||null);preview('backgroundPreview','removeBackground',p.background||null);photoSync.avatar?.();photoSync.background?.();const nav=(p.nav_pages||['home','calendar','stats','more']).filter(k=>k!=='search');navDraft=[...nav,...Object.keys(navLabels).filter(k=>k!=='search'&&!nav.includes(k))].map(key=>({key,on:nav.includes(key)}));const order=(p.home_widgets??widgetDefaults).filter(k=>Object.hasOwn(widgets,k));widgetEdit=[...order,...widgetDefaults.filter(k=>!order.includes(k))].map(key=>({key,enabled:order.includes(key)}));drawNav();drawWidgetOrder();renderHiddenNavLinks();updateProfileLink();settingsMainScroll=0;showSettingsPage('main');updateSettingsStatus();settingsRoot.showModal();settingsClose.focus({preventScroll:true});settingsBody.scrollTop=0};
async function closeSettings(){for(const [k,t] of settingsTimers){clearTimeout(t);queueField(k)}settingsTimers.clear();if(settingsPhotoBusy){showMessage('Изображение ещё обрабатывается');return}await settingsQueue;if(Object.keys(settingsFailed).length&&!await glassConfirm('Некоторые изменения не сохранены. Закрыть настройки?','Закрыть'))return;settingsRoot.close();await refresh()};settingsRoot.addEventListener('cancel',e=>{e.preventDefault();closeSettings()});


// v1 release candidate: shared editor components, session drafts and explicit retry.
const listScrollMemory=new Map(),editorDrafts=new Map();let editorRequest='', editorDraftId=null, nextDraftId=null;
const connection=node('div','','connection-status');connection.setAttribute('role','status');$('error').after(connection);connection.hidden=true;
function connectionState(text){connection.textContent=text;connection.hidden=!text}
const sortSelect=node('select');sortSelect.setAttribute('aria-label','Сортировка');for(const [value,label] of [['default','По умолчанию'],['title','По названию'],['due','По сроку'],['price','По стоимости'],['priority','По приоритету']]){const o=node('option',label);o.value=value;sortSelect.append(o)}$('filter').parentNode.append(sortSelect);sortSelect.onchange=renderList;
function sortRecords(a,b){switch(sortSelect.value){case'title':return a.title.localeCompare(b.title,'ru');case'due':return (a.due||'9999').localeCompare(b.due||'9999');case'price':return (a.price??Infinity)-(b.price??Infinity)||0;case'priority':return ['high','normal','low'].indexOf(a.priority)-['high','normal','low'].indexOf(b.priority);default:return 0}}
const ef=$('editform'),ev=ef.elements;const basic=node('div',undefined,'editor-glass-group'),additional=node('details',undefined,'editor-glass-group editor-extra');additional.append(node('summary','Дополнительные параметры'));const footer=node('div',undefined,'editor-footer');const groupFields=['title','notes','category','due','price','link'];for(const k of groupFields){const l=ev[k].closest('label');l.dataset.field=k;basic.append(l)}const checklistGroup=node('div',undefined,'editor-glass-group');checklistGroup.append(node('h3','Подзадачи'),$('checkEditor'),$('addCheck'));for(const k of ['subcategory','tags','reminder','assignee','priority','repeat_rule','pinned','private','done'])additional.append(ev[k].closest('label'));additional.append($('itemPhoto').closest('label'),$('itemPreview'),$('removePhoto'));const submitEditor=ef.querySelector('[type=submit]');footer.append(submitEditor,$('cancel'));ef.append(basic,checklistGroup,additional,footer);
function adaptEditor(){const c=catById(Number(ev.category.value)),n=c?.name||'';const type=categoryType(c)==='custom'?'task':categoryType(c);const primary={wish:['price','link'],shopping:['price','link'],movie:['link','subcategory'],place:['link','price'],travel:['price','link'],calendar:['reminder'],idea:['link'],task:[]}[type];for(const k of ['price','link','subcategory','reminder']){const row=ev[k].closest('label');(primary.includes(k)?basic:additional).append(row)}ev.title.placeholder={wish:'Чего хочется?',shopping:'Что купить?',movie:'Название фильма',place:'Название места',travel:'Куда поедем?',calendar:'Название события',idea:'Какая появилась идея?',task:'Что запланируем?'}[type];ev.subcategory.closest('label').querySelector('.rc3-label-text').textContent=type==='movie'?'Жанр':'Подкатегория';ev.notes.placeholder=type==='place'?'Адрес, детали или заметка…':type==='travel'?'Маршрут, даты и заметки…':'Добавить заметку…';psAdaptEditor();additional.open=!!(ev.tags.value||ev.private.checked||ev.pinned.checked||ev.repeat_rule.value!=='none'||ev.priority.value!=='normal'||itemPhotoData||psExtraPhotoData.length||psRemRows.some(x=>x.value)||ev.ps_for.value||(!primary.includes('subcategory')&&ev.subcategory.value)||(!primary.includes('reminder')&&ev.reminder.value)||(!primary.includes('price')&&ev.price.value)||(!primary.includes('link')&&ev.link.value));}
function draftKey(){return editorDraftId||(editing?'edit:'+editing.id:'new:'+String(cat))}
let draftBaseline='';function editorSnapshot(){const values={};for(const el of ef.elements){if(el.name&&el.type!=='file')values[el.name]=el.type==='checkbox'?el.checked:el.value}return JSON.stringify({values:Object.fromEntries(Object.entries(values).sort(([a],[b])=>a.localeCompare(b))),checklist:readChecklist(),photo:itemPhotoData,extraPhotos:[...psExtraPhotoData]})}function captureDraft(){if(!$('editor').open)return;const snapshot=editorSnapshot();if(snapshot===draftBaseline){editorDrafts.delete(draftKey());return}editorDrafts.set(draftKey(),{...JSON.parse(snapshot),version:editing?.version,request:editorRequest})}
function restoreDraft(){const d=editorDrafts.get(draftKey());if(!d||d.version!==editing?.version)return;for(const [k,v] of Object.entries(d.values)){if(!ev[k])continue;if(ev[k].type==='checkbox')ev[k].checked=v;else ev[k].value=v}drawChecklist(d.checklist);itemPhotoData=d.photo;preview('itemPreview','removePhoto',itemPhotoData);if(Array.isArray(d.extraPhotos)){psExtraPhotoData=[...d.extraPhotos];psDrawExtraPhotos(editing)}editorRequest=d.request}
ef.addEventListener('input',captureDraft);ev.category.addEventListener('change',adaptEditor);let editorClosing=false;async function closeEditorSafely(){const d=$('editor');if(!d.open||editorClosing||submitEditor.disabled)return;if(editorSnapshot()===draftBaseline){editorDrafts.delete(draftKey());d.close();return}editorClosing=true;try{captureDraft();const choice=await confirmSheet({title:'Закрыть редактор?',detail:'У вас есть несохранённые изменения.'+(vaultKey?' Черновик сохраняется в защищённой локальной копии.':' Без включённой офлайн-копии черновик хранится только в текущем сеансе.'),icon:'edit',vertical:true,choices:[{label:'Сохранить черновик',value:'draft',primary:true},{label:'Продолжить редактирование',value:null},{label:'Отбросить изменения',value:'discard',danger:true}]});if(!d.open)return;if(choice==='draft'){captureDraft();d.close()}else if(choice==='discard'){clearTimeout(draftVaultTimer);editorDrafts.delete(draftKey());d.close();void persistVault()}}finally{editorClosing=false}}
$('cancel').onclick=$('closeEditor').onclick=closeEditorSafely;$('editor').addEventListener('cancel',e=>{e.preventDefault();void closeEditorSafely()});
async function duplicateRecord(r){let duplicatePhoto=r.photo||null,duplicateExtras=[];if(r.ps_photos?.length){try{duplicateExtras=(await api('items/'+r.id+'/gallery')).photos||[];if(duplicateExtras.length!==r.ps_photos.length)throw Error('gallery')}catch{await glassNotice('Не удалось загрузить все фотографии.');return}}if(duplicatePhoto?.startsWith('storage:')){try{duplicatePhoto=(await api('items/'+r.id+'/photo')).photo}catch(e){await glassNotice('Не удалось загрузить фото. Повторите дублирование онлайн.');return}}nextDraftId='copy:'+crypto.randomUUID();edit(null);ev.reminder.value='';ev.done.checked=false;ev.pinned.checked=false;ev.title.value=r.title;ev.category.value=r.category;for(const k of ['notes','link','assignee','priority','subcategory','repeat_rule'])ev[k].value=r[k]|| (k==='repeat_rule'?'none':'');ev.tags.value=(r.tags||[]).join(', ');ev.due.value=localInput(r.due);psLoadEditor(r);psExtraPhotoData=duplicateExtras;psDrawExtraPhotos(null);for(const v of psRemRows)v.value='';ev.ps_for.value='';ev.price.value=r.price??'';ev.private.checked=!!r.private;drawChecklist((r.checklist||[]).map(x=>({...x,done:false})));itemPhotoData=duplicatePhoto;preview('itemPreview','removePhoto',itemPhotoData);editorRequest=crypto.randomUUID();adaptEditor();captureDraft()}
// No durable plaintext cache of private records. Pending writes live only in this Mini App session.
const pendingWrites=new Map();
async function saveEditor(data) {
  const base=editing, path=base?'items/'+base.id:'items', method=base?'PUT':'POST';
  const generation=state.generation, uid=state.uid;
  if(base)data.write_id=data.request_id;
  const operation={path,method,data,base,generation};
  try {
    await api(path,method,data,generation);
    pendingWrites.delete(data.request_id);
    await refresh();
    return true;
  } catch(e) {
    if(state.uid!==uid || state.generation!==generation)return false;
    if(e.status===409 && base){
      await refresh();
      const remote=state.items.find(r=>r.id===base.id);
      if(state.generation!==generation || !remote || remote.version===base.version){error(e);return false}
      pendingWrites.set(data.request_id,operation);
      await persistVault();
      await resolveWriteConflict(data.request_id,operation,remote);
      return !pendingWrites.has(data.request_id);
    }
    if(e.status){error(e);return false}
    pendingWrites.set(data.request_id,operation);
    captureDraft();
    const stored=await persistVault();
    connectionState(stored?'Нет связи · запись в зашифрованной очереди':'Нет связи · очередь только до закрытия приложения');
    if(!stored&&!await glassConfirm('Нет связи. Запись останется только в памяти до закрытия приложения. Закрыть редактор?','Закрыть')){
      pendingWrites.delete(data.request_id);return false;
    }
    return true;
  }
}
let replayBusy=false;
async function retryPending(){if(replayBusy||!pendingWrites.size)return;replayBusy=true;try{let current;try{current=await api('state')}catch(e){connectionState('Не удалось подтвердить аккаунт для синхронизации');return}if(Number(current.uid)!==Number(state.uid)){connectionState('Очередь другого аккаунта не отправлена');return}if(!current.generation||current.generation!==state.generation){connectionState('Старая локальная копия. Отправка заблокирована.');return}let conflict=null;for(const [id,p] of [...pendingWrites]){if(p.generation!==current.generation){connectionState('Старая операция не отправлена');continue}try{await api(p.path,p.method,p.data,p.generation);pendingWrites.delete(id);await persistVault()}catch(e){if(!e.status||[401,403,503].includes(e.status))break;if(e.status===409&&p.method==='PUT'&&!conflict){const remote=[...current.items,...(current.archivedItems||[]),...(current.trashItems||[])].find(r=>'items/'+r.id===p.path);if(remote)conflict=[id,p,remote]}connectionState('Есть неотправленные изменения')}}await refresh();if(conflict)await resolveWriteConflict(...conflict)}finally{replayBusy=false}}


window.addEventListener('online',retryPending);window.addEventListener('offline',()=>connectionState('Нет связи · показаны последние данные'));document.addEventListener('visibilitychange',()=>{if(authorized()&&!document.hidden&&!document.querySelector('dialog[open]')){refreshPlansDay();refresh()}});
let pullStart=null;document.addEventListener('touchstart',e=>{if(plannerScrollY()===0&&!document.querySelector('dialog[open]'))pullStart=e.touches[0].clientY},{passive:true});document.addEventListener('touchend',e=>{if(pullStart!==null&&e.changedTouches[0].clientY-pullStart>95)refresh();pullStart=null},{passive:true});
// A consistent heading and close action for legacy dialogs without their own header.
for(const d of document.querySelectorAll('dialog:not(#prefs):not(#editor):not(#coupleDialog):not(#fugglerDialog)')){if(d.querySelector('.editor-heading'))continue;const heading=d.querySelector('h2');if(!heading)continue;const bar=node('div',undefined,'editor-heading');heading.before(bar);const x=btn('',()=>d.close(),'secondary editor-close');x.append(lineIcon('close'));x.setAttribute('aria-label','Закрыть');bar.append(heading,x)}
for(const b of document.querySelectorAll('.editor-close'))b.replaceChildren(lineIcon('close'));
const diagnostics=settingLink('Диагностика','Версия и состояние соединения','settings',()=>psDiagnostics());settingsGroup(settingsPanels.general).append(diagnostics);
// ConfirmSheet: shared accessible dialog; destructive actions never run on Escape or backdrop.
const confirmDialog=node('dialog',undefined,'glass-confirm confirm-sheet');document.body.append(confirmDialog);
let confirmBusy=false;
function confirmSheet(opts){
 if(confirmBusy)return Promise.resolve(null);
 confirmBusy=true;
 return new Promise(resolve=>{
  const d=confirmDialog,previous=document.activeElement;let result=null,busy=false,finished=false,blocked=false;
  const head=node('div',undefined,'confirm-head'),heading=node('h2',opts.heading||'Подтверждение');heading.id='confirm-sheet-heading';
  const close=btn('',()=>dismiss(),'confirm-close secondary');close.append(lineIcon('close'));close.setAttribute('aria-label','Закрыть');head.append(heading,close);
  const content=node('div',undefined,'confirm-content'),mark=node('span',undefined,'confirm-mark'+(opts.danger?' is-danger':''));mark.append(lineIcon(opts.icon||'checklist'));content.append(mark);
  const title=node('h3',opts.title,'confirm-title');title.id='confirm-sheet-title';content.append(title);
  if(opts.subject)content.append(node('p',opts.subject,'confirm-subject'));
  if(opts.detail)content.append(node('p',opts.detail,'confirm-detail'));
  if(opts.extra)content.append(opts.extra);
  const status=node('p','','confirm-status');status.setAttribute('role','status');status.hidden=true;content.append(status);
  const actions=node('div',undefined,'confirm-actions'+(opts.vertical?' is-vertical':''));
  const choices=opts.choices||[{label:'Отмена',value:null},{label:opts.accept||'Подтвердить',value:true,danger:opts.danger,primary:true}];
  const buttons=[],controls=[...(opts.extra?.querySelectorAll('input,select,textarea')||[])].map(e=>[e,e.disabled]);function setBusy(v){busy=v;close.disabled=v;buttons.forEach(b=>b.disabled=v);for(const [el,disabled] of controls)el.disabled=v||disabled;d.setAttribute('aria-busy',String(v))}
  function dismiss(){if(!busy&&!finished){finished=true;result=null;d.close()}}
  async function choose(choice){if(choice.validate&&!choice.validate()){status.hidden=false;status.textContent='Выберите версию для каждого спорного поля';return}if(busy||finished||(blocked&&choice.primary))return;if(choice.value===null){dismiss();return}
   if(choice.run||opts.run&&choice.primary){setBusy(true);status.hidden=false;status.textContent='Выполняется…';try{await (choice.run||opts.run)();}catch(e){if(finished||!d.open)return;setBusy(false);blocked=true;buttons.forEach((b,i)=>{if(choices[i].primary||choices[i].run)b.disabled=true});status.textContent=(e?.message||'Не удалось выполнить действие')+' · Закройте окно и обновите данные перед повторной попыткой.';return}}
   if(finished||!d.open)return;finished=true;result=choice.value;d.close();
  }
  for(const choice of choices){const b=btn(choice.label,()=>void choose(choice),'secondary confirm-button'+(choice.danger?' is-danger':choice.primary?' is-primary':''));buttons.push(b);actions.append(b)}
  d.replaceChildren(head,content,actions);d.setAttribute('aria-labelledby','confirm-sheet-title');d.setAttribute('aria-describedby','confirm-sheet-heading');d.setAttribute('aria-busy','false');
  const viewport=window.visualViewport;const position=()=>{d.style.setProperty('--confirm-top',(viewport?.offsetTop||0)+'px');d.style.setProperty('--confirm-height',(viewport?.height||innerHeight)+'px')};
  const cancel=e=>{e.preventDefault();dismiss()};d.addEventListener('cancel',cancel);window.addEventListener('resize',position);viewport?.addEventListener('resize',position);viewport?.addEventListener('scroll',position);
  d.addEventListener('close',()=>{finished=true;confirmBusy=false;d.removeEventListener('cancel',cancel);window.removeEventListener('resize',position);viewport?.removeEventListener('resize',position);viewport?.removeEventListener('scroll',position);d.replaceChildren();if(previous?.isConnected)previous.focus({preventScroll:true});resolve(result)},{once:true});
  position();d.showModal();(buttons.find((b,i)=>choices[i].value===null)||close).focus({preventScroll:true});
 });
}
async function glassConfirm(text,acceptLabel='Подтвердить',danger=false){return (await confirmSheet({title:text,accept:acceptLabel,danger,icon:danger?'trash':'checklist'}))===true}
async function recordConfirm(r,action,run){const opts=action==='purge'?{title:'Удалить навсегда?',detail:'Восстановить запись будет невозможно.'+(!r.private?' Общая запись исчезнет у обоих партнёров.':''),accept:'Удалить',danger:true,icon:'trash'}:action==='trash'?{title:'Переместить в корзину?',detail:'Запись можно будет восстановить позже.',accept:'В корзину',icon:'trash'}:action==='archive'?{title:'Переместить в архив?',detail:'Запись останется доступна в разделе «Архив».',accept:'В архив',icon:'archive'}:{title:'Восстановить запись?',detail:'Запись вернётся в свою категорию.',accept:'Восстановить',icon:'history'};return (await confirmSheet({...opts,subject:r.title,run}))===true}

let undoTimer;const undoBar=node('div',undefined,'undo-bar');undoBar.hidden=true;document.body.append(undoBar);function offerUndo(id,action){clearTimeout(undoTimer);const expected=[...(state.trashItems||[]),...(state.archivedItems||[])].find(x=>x.id===id);if(!expected)return;undoBar.replaceChildren(node('span',action==='archive'?'Запись в архиве':'Запись в корзине'),btn('Отменить',async()=>{undoBar.hidden=true;await life(expected,action==='archive'?'unarchive':'restore')},'secondary'));undoBar.hidden=false;undoTimer=setTimeout(()=>undoBar.hidden=true,7000)}
let lastRevision=null,lastFull=0,lastUnreadPoll=0,pollBusy=false;
const SYNC_INTERVAL_MS=5000;
function canPoll(){return authorized()&&!document.hidden&&!document.querySelector('dialog[open]')&&!document.activeElement?.closest('.ps-shopping')&&navigator.onLine!==false;}
async function pollChanges(){if(pollBusy||loading||bulkBusy||!canPoll())return;pollBusy=true;try{const d=await api('sync');if(!canPoll())return;if(d.revision==null||d.revision!==lastRevision||Date.now()-lastFull>300000){await refresh();if(!$('error').textContent){lastRevision=d.revision;lastFull=Date.now();lastUnreadPoll=Date.now()}else lastRevision=null;}else if(Date.now()-lastUnreadPoll>=60000){lastUnreadPoll=Date.now();await updateUnread()}}catch(e){lastRevision=null;connectionState('Нет связи · показаны последние данные')}finally{pollBusy=false}}

// Conservative import: own active records only, never overwrite existing IDs or restore private partner data.
const importPicker=node('input');importPicker.type='file';importPicker.accept='.json,application/json';importPicker.hidden=true;settingsPanels.data.append(importPicker);dataGroup.append(settingLink('Восстановить записи','Только отсутствующие личные активные записи','archive',()=>importPicker.click()));importPicker.onchange=async()=>{const f=importPicker.files[0];importPicker.value='';if(!f)return;try{if(f.size>20*1024*1024)throw Error('Файл превышает 20 МБ');const data=JSON.parse(await f.text());if(data.uid!==state.uid||!Array.isArray(data.items))throw Error('Нужна резервная копия своего аккаунта');const rows=data.items.filter(r=>r.owner===state.uid&&!r.done&&!r.archived_at&&!r.deleted_at&&(!r.repeat_rule||r.repeat_rule==='none'));if(rows.length>100)throw Error('В этой версии допускается до 100 записей за раз');if(!await glassConfirm('Восстановить отсутствующие записи из '+rows.length+'? Существующие записи не изменятся.','Восстановить'))return;const result=await api('restore-items','POST',{uid:state.uid,items:rows});showMessage('Восстановлено: '+result.restored+' · пропущено: '+result.skipped);await refresh()}catch(e){showMessage(e.message)}};
// RC2: batch selection, version-checked individual operations and explicit partial failures.
let bulkMode=false,bulkBusy=false;const bulkSelected=new Set();const bulkBar=node('div',undefined,'bulk-bar');$('items').before(bulkBar);
function bulkRow(r){const row=node('label',undefined,'bulk-row glass-group');const box=node('input');box.type='checkbox';box.checked=bulkSelected.has(r.id);box.disabled=bulkBusy;box.onchange=()=>{box.checked?bulkSelected.add(r.id):bulkSelected.delete(r.id);renderList()};row.append(box,node('span',r.title),node('small',r.done?'Готово':'В планах'));return row}
function renderBulk(rows){bulkBar.replaceChildren();const toggle=$('bulkToggle');toggle.setAttribute('aria-label',bulkMode?'Отмена':'Выбрать записи');toggle.title=toggle.getAttribute('aria-label');toggle.replaceChildren(lineIcon(bulkMode?'close':'checklist'));toggle.setAttribute('aria-pressed',String(bulkMode));toggle.disabled=bulkBusy;if(!bulkMode)return;const ids=new Set(rows.map(r=>r.id));for(const id of bulkSelected)if(!ids.has(id))bulkSelected.delete(id);const all=btn('Выбрать все',()=>{rows.forEach(r=>bulkSelected.add(r.id));renderList()},'secondary');all.disabled=bulkBusy;bulkBar.append(all,node('small','Выбрано: '+bulkSelected.size));for(const [act,title] of [['done','Выполнить'],['archive','В архив'],['trash','В корзину']]){const b=btn(title,()=>runBulk(rows,act),'secondary');b.disabled=bulkBusy||!bulkSelected.size;bulkBar.append(b)}}
async function runBulk(rows,act){if(bulkBusy)return;const picked=rows.filter(r=>bulkSelected.has(r.id));if(!picked.length||!await confirmSheet({title:({done:'Отметить выполненными?',archive:'Переместить в архив?',trash:'Переместить в корзину?'})[act],subject:'Выбрано записей: '+picked.length,detail:act==='trash'?'Записи можно будет восстановить позже.':'Действие применяется к выбранным записям.',accept:({done:'Выполнить',archive:'В архив',trash:'В корзину'})[act],icon:act==='trash'?'trash':act==='archive'?'archive':'checklist'}))return;bulkBusy=true;renderList();let ok=0,failed=0;for(const r of picked){try{if(act==='done'){if(!r.done)await api('items/'+r.id,'PUT',{...r,done:true,private:!!r.private})}else await api('items/'+r.id+'/lifecycle','PUT',{action:act,version:r.version});ok++;bulkSelected.delete(r.id)}catch{failed++}}bulkBusy=false;bulkMode=failed>0;await refresh();renderList();await glassNotice('Обработано: '+ok+' · Не удалось: '+failed+(failed?' — обновите список и повторите для оставшихся.':''))}
async function glassNotice(message){while(confirmBusy)await new Promise(resolve=>confirmDialog.addEventListener('close',resolve,{once:true}));await confirmSheet({heading:'Cat’s Planner',title:'Сообщение',detail:String(message),icon:'info',vertical:true,choices:[{label:'Понятно',value:true,primary:true}]})}
// Preserve successful writes when refresh fails; serialize replays and distinguish conflict from offline.
const weeklyToggle=node('input');weeklyToggle.type='checkbox';const weeklyRow=node('label',undefined,'setting-field setting-switch-row');weeklyRow.append(node('span','Еженедельная сводка','setting-title'),weeklyToggle);settingsGroup(settingsPanels.notifications,'Совместная неделя').append(weeklyRow);settingsPanels.notifications.append(node('p','По понедельникам с 09:00 по вашему часовому поясу. Только общие планы.','settings-note'));weeklyToggle.onchange=()=>queueSetting('profile',{weekly_digest:weeklyToggle.checked,tz:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'});const openPrefsRC1=openPrefs;openPrefs=function(){weeklyToggle.checked=!!state.prefs?.weekly_digest;openPrefsRC1()};
// RC3: shared record editor and list presentation. Keep approved main screens untouched.
Object.assign(glyphs,{checklist:'<path d="m3 6 2 2 4-4m-6 9 2 2 4-4M12 6h9m-9 7h9M12 20h9"/>',plus:'<path d="M12 5v14M5 12h14"/>',picture:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="2"/><path d="m3 17 6-5 4 4 4-6 4 5"/>'});
const pendingSection=node('div',undefined,'rc3-pending');$('items').before(pendingSection);function renderQueuedRecords(){pendingSection.replaceChildren();for(const [id,p] of pendingWrites){if(Number(p.data.category)!==Number(cat)||isBookItem(p.data))continue;const row=node('div',undefined,'entry');row.append(node('strong',p.data.title),node('p',(p.data.ps_qty ? p.data.ps_qty+' · ' : '')+'Ожидает отправки · '+(p.method==='PUT'?'изменение':'новая запись'),'meta'),btn('Отменить отправку',async()=>{if(!await glassConfirm('Убрать неотправленное изменение из очереди? Если сервер уже принял запрос, запись может остаться на сервере.','Убрать',true))return;pendingWrites.delete(id);await persistVault();renderList()},'secondary'));pendingSection.append(row)}pendingSection.hidden=!pendingSection.childElementCount}
const bulkToggle=$('bulkToggle');bulkToggle.onclick=()=>{if(bulkBusy)return;bulkMode=!bulkMode;bulkSelected.clear();renderList()};
function emptyList(c,f,q,sub,tag){const d=node('div',undefined,'rc3-empty');d.append(lineIcon(categoryGlyph(c.icon)||'checklist'),node('strong',q||sub||tag?'Ничего не найдено':f==='done'?'Пока нет выполненных записей':'Место для новых планов'),node('small',q||sub||tag?'Попробуйте изменить фильтры.':f==='done'?'Завершённые дела появятся здесь.':'Добавьте первую запись, когда будете готовы.'));return d}
const editScroll=node('div',undefined,'rc3-editor-scroll');const oldHeading=ef.querySelector('.editor-heading');for(const child of [...ef.children])if(child!==oldHeading&&child!==footer)editScroll.append(child);ef.insertBefore(editScroll,footer);const repeatHelp=editScroll.querySelector('p.meta');if(repeatHelp)additional.append(repeatHelp);
for(const k of ['title','notes','category','due','price','link','subcategory','tags','reminder','assignee','priority','repeat_rule']){const f=ev[k];const row=f.closest('label');row.classList.add('rc3-field');if(['title','notes'].includes(k))row.classList.add('rc3-writing');if(f.tagName==='SELECT'||f.type==='datetime-local')row.classList.add('rc3-choice');}
const writingGroup=node('div',undefined,'editor-glass-group rc3-writing-group');basic.before(writingGroup);for(const k of ['title','notes'])writingGroup.append(ev[k].closest('label'));
const fieldGlyphs={category:'folder',due:'calendar',price:'wallet',link:'link',subcategory:'folder',tags:'tag',reminder:'bell',assignee:'person',priority:'flag',repeat_rule:'repeat'};
Object.assign(glyphs,{wallet:'<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 9h18m-5 5h2"/>',link:'<path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2m2 5a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2"/>',tag:'<path d="M3 4h7l11 11-6 6L3 9V4Z"/><circle cx="7" cy="8" r="1"/>',flag:'<path d="M5 21V4m0 1c4-3 7 3 11 0v10c-4 3-7-3-11 0"/>',repeat:'<path d="m16 3 4 4-4 4M4 11V9a2 2 0 0 1 2-2h14m-12 14-4-4 4-4m12 0v2a2 2 0 0 1-2 2H4"/>'});
for(const [key,icon] of Object.entries(fieldGlyphs)){const f=ev[key],row=f.closest('label'),caption=node('span',undefined,'rc3-field-label');const label=node('span',row.firstChild.textContent.trim(),'rc3-label-text');caption.append(lineIcon(icon),label);row.replaceChildren(caption,f);row.classList.add('rc3-icon-field');if(key==='price')row.classList.add('rc3-choice')}
for(const k of ['private','pinned','done']){const row=ev[k].closest('label');const label=node('span',row.textContent.trim());row.replaceChildren(label,ev[k]);row.classList.add('rc3-toggle')}
ev.notes.rows=2;ev.notes.placeholder='Добавить заметку…';const picker=$('itemPhoto');const pickerLabel=picker.closest('label');const pickButton=btn('Добавить фотографию',()=>picker.click(),'secondary rc3-photo-pick');pickButton.prepend(lineIcon('picture'));picker.hidden=true;pickerLabel.replaceChildren(pickButton,picker);$('addCheck').replaceChildren(lineIcon('plus'),node('span','Добавить подзадачу'));submitEditor.replaceChildren(lineIcon('check'),node('span','Сохранить запись'));$('add').replaceChildren(lineIcon('plus'),node('span','Добавить запись'));
ef.addEventListener('invalid',e=>{if(additional.contains(e.target))additional.open=true},true);
const oldEdit=edit;edit=function(r){oldEdit(r);editScroll.scrollTop=0};
async function moveRecord(r){const sel=node('select');populateCategorySelect(sel,true);sel.value=String(r.category);sel.setAttribute('aria-label','Категория для переноса');const extra=node('label',undefined,'confirm-destination');extra.append(node('span','Новая категория'),sel);if(await confirmSheet({title:'Переместить запись?',subject:r.title,detail:'Запись сохранит своё содержимое и статус.',extra,icon:'folder',accept:'Переместить',run:()=>api('items/'+r.id,'PUT',{...r,category:Number(sel.value),private:!!r.private})})){await refresh();haptic(true)}}
// Full-size photo viewer; only already authorized images received through the existing API.
const viewer=node('dialog',undefined,'rc3-photo-viewer');const viewImage=node('img');viewImage.alt='Фото записи';const closeViewer=btn('',()=>viewer.close(),'secondary editor-close');closeViewer.append(lineIcon('close'));closeViewer.setAttribute('aria-label','Закрыть фото');const zoomPhoto=btn('Увеличить',()=>{const z=viewer.classList.toggle('zoomed');zoomPhoto.textContent=z?'Уменьшить':'Увеличить'},'secondary rc3-zoom');viewer.append(closeViewer,zoomPhoto,viewImage);document.body.append(viewer);viewer.addEventListener('close',()=>{viewImage.removeAttribute('src');viewer.classList.remove('zoomed');zoomPhoto.textContent='Увеличить'});document.addEventListener('click',e=>{const img=e.target.closest('img.cover');if(!img||img.hidden||!img.getAttribute('src'))return;viewImage.src=img.src;viewer.showModal()});
// Preserve drafts in the current authenticated session; avoid unencrypted persistent private data.
const prevCapture=captureDraft;let draftVaultTimer;captureDraft=function(){prevCapture();clearTimeout(draftVaultTimer);draftVaultTimer=setTimeout(()=>void persistVault(),600)};ef.removeEventListener('input',prevCapture);ef.addEventListener('input',captureDraft);$('checkEditor').addEventListener('click',()=>queueMicrotask(captureDraft));ef.addEventListener('change',captureDraft);const photoChange=picker.onchange;picker.onchange=async e=>{await photoChange(e);captureDraft()};const removePhotoRC2=$('removePhoto').onclick;$('removePhoto').onclick=async()=>{if(!await confirmSheet({title:'Удалить фотографию?',detail:'Фото будет убрано из записи после сохранения.',accept:'Удалить',danger:true,icon:'picture'}))return;removePhotoRC2();captureDraft()};$('editor').addEventListener('close',()=>{editScroll.scrollTop=0;clearTimeout(draftVaultTimer);void persistVault();if(page==='more')renderMore()});
// Use visualViewport only for the editor so keyboard resizing never changes the approved main screens.
function editorViewport(){const v=window.visualViewport;if(v){$('editor').style.setProperty('--compose-bottom',(v.offsetTop+v.height)+'px');$('editor').style.setProperty('--editor-height',Math.max(200,v.height-12)+'px');const focused=document.activeElement;if($('editor').open&&focused&&editScroll.contains(focused)&&focused.matches('input,textarea,select')){const a=focused.getBoundingClientRect(),r=editScroll.getBoundingClientRect();if(a.bottom>r.bottom-12||a.top<r.top+8)focused.scrollIntoView({block:'nearest',behavior:'instant'})}}}window.visualViewport?.addEventListener('resize',editorViewport);editorViewport();


// RC3 optional encrypted local vault. Never store Telegram initData or API secrets.
let vaultKey=null,vaultUid=0,vaultSalt=null,vaultWrite=Promise.resolve(),vaultUnlockBusy=false;
function vaultDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open('cats-planner-vault',1);r.onupgradeneeded=()=>r.result.createObjectStore('vault');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function vaultAccess(mode,uid,value){const db=await vaultDb();try{return await new Promise((resolve,reject)=>{const t=db.transaction('vault',mode),store=t.objectStore('vault');const r=mode==='readonly'?store.get(String(uid)):value===null?store.delete(String(uid)):store.put(value,String(uid));let result;r.onsuccess=()=>{result=r.result};t.oncomplete=()=>resolve(result);t.onabort=t.onerror=()=>reject(t.error||r.error)})}finally{db.close()}}
async function vaultDerive(password,salt){const raw=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
function persistVault(){if(!vaultKey||!vaultUid||Number(state.uid)!==vaultUid)return Promise.resolve(false);const key=vaultKey,uid=vaultUid,salt=vaultSalt;const data=JSON.stringify({state,drafts:[...editorDrafts],pending:[...pendingWrites]});vaultWrite=vaultWrite.catch(()=>false).then(async()=>{if(vaultKey!==key)return false;const iv=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('cats-vault:'+uid)},key,new TextEncoder().encode(data));await vaultAccess('readwrite',uid,{salt,iv,cipher});return true}).catch(()=>{connectionState('Локальная копия не сохранена');return false});return vaultWrite}
function localUid(){if(!tg?.initData&&standalone?.uid())return standalone.uid();try{const raw=tg?.initData||new URLSearchParams(location.hash.slice(1)).get('tgWebAppData')||'';return Number(JSON.parse(new URLSearchParams(raw).get('user')||'{}').id)||0}catch{return 0}}
function passwordDialog(title,description){return new Promise(resolve=>{const d=node('dialog',undefined,'glass-confirm'),input=node('input');input.type='password';input.autocomplete='off';input.placeholder='Пароль (не менее 10 символов)';input.setAttribute('aria-label','Пароль локальной копии');let value=null;const ok=btn('Продолжить',()=>{if(input.value.length<10){input.setCustomValidity('Не менее 10 символов');input.reportValidity();return}value=input.value;input.value='';d.close()});input.oninput=()=>input.setCustomValidity('');d.append(node('h2',title),node('p',description),input,ok,btn('Отмена',()=>d.close()));document.body.append(d);d.addEventListener('close',()=>{d.remove();resolve(value)},{once:true});d.showModal()})}
async function unlockVault(uid,record,password){const salt=new Uint8Array(record.salt),key=await vaultDerive(password,salt);const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:new TextEncoder().encode('cats-vault:'+uid)},key,record.cipher);const data=JSON.parse(new TextDecoder().decode(bytes));if(Number(data.state?.uid)!==uid||!Array.isArray(data.pending)||!Array.isArray(data.drafts))throw Error('Копия другого аккаунта');if(state.generation&&data.state.generation!==state.generation)throw Error('Копия предыдущего поколения базы. Удалите её в настройках.');vaultKey=key;vaultUid=uid;vaultSalt=salt;for(const [k,v] of data.drafts)editorDrafts.set(k,v);for(const [k,v] of data.pending)pendingWrites.set(k,v);return data.state}
async function offerVaultUnlock(uid=localUid()){if(vaultUnlockBusy||!crypto.subtle||!uid)return;vaultUnlockBusy=true;try{const r=await vaultAccess('readonly',uid);if(!r)return;const password=await passwordDialog('Открыть офлайн-копию','Локальная копия может содержать устаревшие записи. Для отправки изменений потребуется интернет и действующая авторизация приложения.');if(!password)return;state=await unlockVault(uid,r,password);applyPrefs();cat=visibleCategories()[0]?.id??null;go('home');connectionState('Офлайн-копия · изменения партнёра пока недоступны');$('error').textContent='';return true;}catch{await glassNotice('Не удалось открыть локальную копию. Проверьте пароль.')}finally{vaultUnlockBusy=false}}
async function configureVault(){if(!state.uid||!crypto.subtle){await glassNotice('Нужен вход в приложение и защищённое соединение.');return}try{const uid=Number(state.uid);const existing=await vaultAccess('readonly',uid);if(existing){const password=await passwordDialog('Открыть локальную копию','Введите ранее выбранный пароль. Сохранённая очередь будет восстановлена.');if(!password)return;await unlockVault(uid,existing,password);await persistVault();await glassNotice('Локальная копия открыта.');if(navigator.onLine)await retryPending();return}const password=await passwordDialog('Защищённая локальная копия','Записи будут храниться зашифрованными на этом устройстве. Запомните пароль — восстановить его невозможно.');if(!password)return;const repeated=await passwordDialog('Повторите пароль','Проверьте пароль перед включением локальной копии.');if(password!==repeated){await glassNotice('Пароли не совпадают. Локальная копия не создана.');return}vaultSalt=crypto.getRandomValues(new Uint8Array(16));vaultKey=await vaultDerive(password,vaultSalt);vaultUid=uid;if(!await persistVault())throw Error('Не удалось сохранить копию');await glassNotice('Локальная копия включена. После перезапуска потребуется пароль.')}catch{await glassNotice('Не удалось открыть или сохранить локальную копию. Проверьте пароль и доступность хранилища.')}}
dataGroup.append(settingLink('Повторить синхронизацию','Отправить сохранённые изменения','history',async()=>{await retryPending();if(!pendingWrites.size)await glassNotice('Очередь пуста.');else connectionState('Осталось в очереди: '+pendingWrites.size)}),settingLink('Локальная офлайн-копия','Шифрование паролем · включить или открыть','archive',configureVault),settingLink('Удалить локальную копию','Не затрагивает Supabase','history',async()=>{if(!state.uid||!await glassConfirm('Удалить локальную копию и её очередь? Неотправленные изменения могут быть потеряны.','Удалить',true))return;const uid=Number(state.uid);vaultKey=null;vaultUid=0;pendingWrites.clear();editorDrafts.clear();await vaultWrite;await vaultAccess('readwrite',uid,null);await glassNotice('Локальная копия удалена.')}));
const editGroups=[
  ['Название','title'],['Описание','notes'],['Категория','category','subcategory'],
  ['Срок и напоминания','due','reminder','repeat_rule','ps_reminders','ps_all_day','ps_day','ps_end_day','ps_end','ps_remind_for'],
  ['Видимость','private'],['Статус','done'],['Исполнитель','assignee'],['Приоритет','priority'],
  ['Закрепление','pinned'],['Ссылка','link'],['Фото','photo','ps_photos'],['Подзадачи','checklist'],
  ['Метки','tags'],['Цена','price'],['Количество','ps_qty'],['Адрес','ps_address'],
  ['Год','ps_year'],['Длительность','ps_minutes']
];
function editValue(key,v){
  if(v==null)return null;
  if(['due','reminder','ps_end'].includes(key))return Date.parse(v);
  if(key==='ps_reminders')return v.map(x=>Date.parse(x));
  if(key==='price')return Number(v);
  return v;
}
function groupChanges(base,local,remote){
  return editGroups.map(([label,...keys])=>{
    const diff=(a,b)=>keys.some(k=>JSON.stringify(editValue(k,a[k]))!==JSON.stringify(editValue(k,b[k])));
    return {label,keys,mine:diff(base,local),theirs:diff(base,remote),different:diff(local,remote)};
  }).filter(g=>g.mine||g.theirs);
}
function describeGroup(keys,record,base){
  return keys.filter(k=>JSON.stringify(editValue(k,record[k]))!==JSON.stringify(editValue(k,base[k]))).map(k=>{
    const v=record[k];
    if(k==='photo'||k==='ps_photos')return 'фото обновлено';
    if(k==='checklist')return (v||[]).map(x=>x.text).join(', ');
    if(['due','reminder','ps_end'].includes(k)&&v)return local(v);
    if(k==='category')return catById(v)?.name||'Категория';
    if(typeof v==='boolean')return v?'Да':'Нет';
    return String(v??'убрано');
  }).join(' · ').slice(0,200);
}
async function mergeEditorChanges(id,p,remote){
  const localData={...p.base,...p.data}, groups=groupChanges(p.base,localData,remote);
  const extra=node('div'), choices=new Map();
  for(const g of groups){
    const row=node('div',undefined,'entry');row.append(node('strong',g.label));
    if(g.theirs)row.append(node('p','Партнёр: '+describeGroup(g.keys,remote,p.base),'meta'));
    if(g.mine)row.append(node('p','Вы: '+describeGroup(g.keys,localData,p.base),'meta'));
    if(g.mine&&g.theirs&&g.different){
      const pick=node('select');pick.setAttribute('aria-label',g.label);
      for(const [value,text] of [['','Выберите значение'],['local','Моя версия'],['remote','Версия партнёра']]){
        const option=node('option',text);option.value=value;pick.append(option);
      }
      choices.set(g,pick);row.append(pick);
    }
    extra.append(row);
  }
  const selected=await confirmSheet({heading:'Совместное редактирование',title:remote.title,extra,vertical:true,
    choices:[{label:'Сохранить выбранные правки',value:true,primary:true,validate:()=>[...choices.values()].every(x=>x.value),run:async()=>{
      if(p.generation!==state.generation)throw Error('Изменилось поколение данных');
      const data={...remote,version:remote.version,write_id:crypto.randomUUID()};
      for(const g of groups)if(g.mine&&choices.get(g)?.value!=='remote')for(const k of g.keys)data[k]=localData[k];
      // Persist the exact retry before sending in case the response is lost.
      const merged={...p,base:remote,data};
      pendingWrites.set(id,merged);await persistVault();
      await api(p.path,'PUT',data,p.generation);
      pendingWrites.delete(id);await persistVault();
    }},{label:'Решить позже',value:null}]});
  if(selected)await refresh();
}
async function resolveWriteConflict(id,p,remote){if(p.base&&!remote.archived_at&&!remote.deleted_at)return mergeEditorChanges(id,p,remote);const choice=await confirmSheet({heading:'Конфликт синхронизации',title:'Запись изменена партнёром',subject:'Ваша версия: '+p.data.title,detail:'На сервере: '+remote.title+'. Серверная версия не будет перезаписана. Можно сохранить свою отдельной записью или удалить только локальное изменение.',icon:'history',vertical:true,choices:[{label:'Сохранить отдельной записью',value:'copy',primary:true,run:async()=>{if(p.generation!==state.generation)throw Error('Очередь предыдущего поколения');let data={...p.data,version:0,request_id:id};if(data.photo?.startsWith('storage:')){if(remote.photo!==data.photo)throw Error('Исходная обложка изменена. Сохраните запись вручную.');data.photo=(await api(p.path+'/photo')).photo}if(data.ps_photos?.some(x=>x.startsWith('storage:'))){const g=await api(p.path+'/gallery');data.ps_photos=data.ps_photos.map(x=>{if(!x.startsWith('storage:'))return x;const idx=(remote.ps_photos||[]).indexOf(x);if(idx<0||!g.photos?.[idx])throw Error('Одно из исходных фото изменено. Черновик сохранён.');return g.photos[idx]})}await api('items','POST',data,p.generation);pendingWrites.delete(id);await persistVault()}},{label:'Решить позже',value:null},{label:'Удалить локальное изменение',value:'discard',danger:true,run:async()=>{pendingWrites.delete(id);await persistVault()}}]});if(choice)await refresh()}
dataGroup.append(settingLink('Перенести фотографии в Storage','Закрытое хранилище · резерв для отката','archive',async()=>{if(!await glassConfirm('Перенести свои фотографии, аватар и фон в закрытое хранилище? Проверенные оригиналы останутся в отдельной резервной таблице для отката.','Перенести'))return;let after=0,copied=0,failed=0;try{for(let i=0;i<100;i++){const r=await api('media/migrate','POST',{after});copied+=r.copied;failed+=r.failed;if(r.next==null){await glassNotice('Перенесено изображений: '+copied+' · Ошибок: '+failed+'. Резервные оригиналы сохранены.');return}if(!Number.isSafeInteger(r.next)||r.next<=after)throw Error('Некорректная позиция');after=r.next}await glassNotice('Достигнут предел одного запуска. Исходные данные сохранены.')}catch(e){await glassNotice('Копирование остановлено: '+e.message+'. Оригиналы не удалены.')}}));
function openDraftManager(){const d=node('dialog',undefined,'glass-confirm');const rows=node('div',undefined,'stable-drafts');d.append(node('h2','Черновики'),rows,btn('Закрыть',()=>d.close()));const draw=()=>{rows.replaceChildren();if(!editorDrafts.size)rows.append(node('p','Нет черновиков','meta'));for(const [key,value] of editorDrafts){const line=node('div',undefined,'stable-draft-row');const item=key.startsWith('edit:')?[...state.items,...(state.archivedItems||[])].find(x=>'edit:'+x.id===key):null;line.append(node('strong',value.values?.title||'Без названия'),btn('Продолжить',()=>{if(key.startsWith('edit:')&&(!item||item.version!==value.version)){showMessage('Исходная запись изменилась. Черновик сохранён.');return}d.close();nextDraftId=key;edit(item||null)},'secondary'),btn('Удалить',async()=>{if(await confirmSheet({title:'Удалить черновик?',subject:value.values?.title||'Без названия',detail:'Несохранённый текст будет потерян.',accept:'Удалить',danger:true,icon:'trash'})){editorDrafts.delete(key);await persistVault();draw();if(page==='more')renderMore()}},'danger-soft'));rows.append(line)}};draw();document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});d.showModal()}
dataGroup.append(settingLink('Автоочистка корзины','Общая настройка для двоих','archive',()=>{const d=node('dialog',undefined,'glass-confirm'),sel=node('select');for(const [v,t] of [['','Отключена'],['30','30 дней'],['60','60 дней'],['90','90 дней']]){const o=node('option',t);o.value=v;sel.append(o)}sel.value=state.trash_retention_days??'';d.append(node('h2','Хранение корзины'),node('p','Автоочистка необратимо удаляет старые записи из корзины у обоих партнёров. По умолчанию выключена.'),sel,btn('Сохранить',async()=>{if(sel.value&&!await glassConfirm('Включить необратимое удаление старых записей?','Включить',true))return;if(await mutate('trash-retention','PUT',{days:sel.value?Number(sel.value):null}))d.close()}),btn('Отмена',()=>d.close()));document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});d.showModal()}));
dataGroup.append(settingLink('Черновики','Продолжить или удалить','history',openDraftManager));
function glassText(title,initial){return new Promise(resolve=>{const d=node('dialog',undefined,'glass-confirm'),input=node('input');input.value=initial;input.maxLength=40;let result=null;d.append(node('h2',title),input,btn('Сохранить',()=>{if(!input.value.trim())return;result=input.value.trim();d.close()}),btn('Отмена',()=>d.close()));document.body.append(d);d.addEventListener('close',()=>{d.remove();resolve(result)},{once:true});d.showModal()})}
let messageQueue=Promise.resolve();function showMessage(message){messageQueue=messageQueue.catch(()=>{}).then(()=>glassNotice(String(message)));return messageQueue}


// RC4 hotfix: shared visual controls and personal list preferences.
let settingsMainScroll=0,categoryOrderDraft=[];
const compactCategories=node('input');compactCategories.type='checkbox';compactCategories.setAttribute('aria-label','Компактный список категорий');
const compactRow=node('label',undefined,'setting-field setting-switch-row');compactRow.append(node('span','Компактный список iOS','setting-title'),compactCategories);homeGroup.append(compactRow);
compactCategories.onchange=()=>queueSetting('profile',{category_compact:compactCategories.checked});
const categoryOrderRoot=node('div');categoryOrderRoot.id='hfCategoryOrder';settingsGroup(settingsPanels.home,'Личный порядок категорий').append(categoryOrderRoot);
function drawCategoryOrder(){compactCategories.checked=!!state.prefs?.category_compact;categoryOrderDraft=sortedCategories().map(c=>({key:String(c.id),on:true}));redrawCategoryOrder()}
function redrawCategoryOrder(){reorderSettings(categoryOrderRoot,categoryOrderDraft,'on',x=>categoryName(catById(Number(x.key))||{name:'Категория'}),()=>queueSetting('profile',{category_order:categoryOrderDraft.map(x=>Number(x.key))}),redrawCategoryOrder);for(const el of categoryOrderRoot.querySelectorAll('input')){el.hidden=true;el.disabled=true;el.tabIndex=-1}}
settingsPanels.home.append(node('p','Порядок и компактный список относятся только к твоему профилю. Для изменения порядка перетащи строку за ручку или используй стрелки клавиатуры.','settings-note'));
// Swipe left reveals delete; a visible keyboard-accessible button remains on desktop.
// Pull on the modal handle, not the scrolling form. Use the existing close handler to retain drafts.
let sheetStart=null;document.addEventListener('touchstart',e=>{if(e.touches.length!==1)return;const d=e.target.closest('dialog[open]');if(!d||d.classList.contains('glass-confirm')||d.classList.contains('rc3-photo-viewer'))return;const r=d.getBoundingClientRect(),p=e.touches[0];if(p.clientY-r.top>34||e.target.closest('input,textarea,select,button'))return;sheetStart={d,x:p.clientX,y:p.clientY}},{passive:true});document.addEventListener('touchend',e=>{const s=sheetStart;sheetStart=null;if(!s||!s.d.open)return;const p=e.changedTouches[0],dy=p.clientY-s.y;if(dy<70||Math.abs(p.clientX-s.x)>dy*.65)return;const close=s.d.querySelector('.editor-close,#closePrefsTop');if(close)close.click();else if(s.d.dispatchEvent(new Event('cancel',{cancelable:true})))s.d.close()},{passive:true});document.addEventListener('touchcancel',()=>sheetStart=null,{passive:true});
// Avoid trapping iPhone keyboard on non-input actions. Do not blur while selecting text.
document.addEventListener('pointerdown',e=>{const el=document.activeElement;if(el?.matches('input:not([type=checkbox]):not([type=range]),textarea')&&!e.target.closest('input,textarea,select,label,button,a,[contenteditable]')&&e.target.closest('dialog'))el.blur()},{passive:true});
const mascotSvg=`<svg viewBox="0 0 300 145" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Рыжий котик и лисичка"><g fill="#f2d8ac"><path d="M157 6a20 20 0 1 0 13 34 21 21 0 0 1-13-34Z"/><path d="m40 14 2 6 6 2-6 2-2 6-2-6-6-2 6-2Zm220 14 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/></g><ellipse cx="150" cy="130" rx="115" ry="10" fill="#b7a5db" opacity=".22"/><g class="hf-mascot-cat"><path d="M74 116Q16 125 30 81" fill="none" stroke="#d58e64" stroke-width="17" stroke-linecap="round"/><ellipse cx="100" cy="106" rx="40" ry="27" fill="#e5a377"/><path d="M58 76 60 28 88 50 112 50 138 28 141 76Z" fill="#e5a377"/><path d="m67 40 2 19 14-9m47-10-2 19-14-9" fill="#e7b6b0"/><ellipse cx="100" cy="80" rx="43" ry="32" fill="#ebba91"/><path d="m94 51 3 12m9-12-3 12M65 70l12 4m58-4-12 4" fill="none" stroke="#c78961" stroke-width="4" stroke-linecap="round"/><ellipse cx="100" cy="93" rx="25" ry="13" fill="#f7ddc5"/><path d="M76 78q7 8 14 0m20 0q7 8 14 0" fill="none" stroke="#684b56" stroke-width="2.5" stroke-linecap="round"/><path d="M95 89q5-4 10 0l-5 5Z" fill="#af757c"/><ellipse cx="83" cy="127" rx="15" ry="7" fill="#f5d6b6"/><ellipse cx="116" cy="127" rx="15" ry="7" fill="#f5d6b6"/></g><g class="hf-mascot-fox"><path d="M207 118Q270 135 279 88Q246 91 218 105Z" fill="#d99a70"/><path d="M253 125Q275 115 279 88Q264 89 249 99Q260 108 253 125Z" fill="#f4dec8"/><ellipse cx="199" cy="107" rx="37" ry="26" fill="#d99a70"/><path d="M161 72 164 25 193 48 210 48 239 25 240 72Z" fill="#de9d75"/><path d="m170 37 3 18 12-7m48-11-3 18-12-7" fill="#9e6c72"/><path d="M157 74Q165 45 199 47Q236 45 244 74Q230 96 201 108Q173 96 157 74Z" fill="#e5ad82"/><path d="M158 76Q178 70 200 95Q222 70 243 76Q226 99 200 108Q173 99 158 76Z" fill="#f5dec7"/><path d="M174 78q7 7 14 0m23 0q7 7 14 0" fill="none" stroke="#674b55" stroke-width="2.5" stroke-linecap="round"/><path d="M194 96q6-5 12 0l-6 5Z" fill="#614c58"/><ellipse cx="182" cy="128" rx="15" ry="6" fill="#f5dec7"/><ellipse cx="216" cy="128" rx="15" ry="6" fill="#f5dec7"/></g><path d="M150 91C131 74 132 64 142 65Q148 65 150 72Q154 65 160 65C170 64 170 76 150 91Z" fill="#e7adc8"/></svg>`;

const storageBuckets={backup:settingsGroup(settingsPanels.data,'Копии и восстановление'),offline:settingsGroup(settingsPanels.data,'Локальные данные'),service:settingsGroup(settingsPanels.data,'Обслуживание')};
for(const link of [...dataGroup.children]){const title=link.querySelector('strong')?.textContent||'';const key=/экспорт|импорт|восстанов/i.test(title)?'backup':/синхронизац|офлайн|локальн|черновик/i.test(title)?'offline':'service';storageBuckets[key].append(link)}
const dataCaption=[...settingsPanels.data.querySelectorAll('.settings-caption')].find(x=>x.textContent==='Резервное копирование');dataCaption?.remove();dataGroup.remove();


// HF2: shared category editor. Native emoji remains the storage format.
Object.assign(glyphs,{book:'<path d="M3 4h6a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H3zM21 4h-6a3 3 0 0 0-3 3v14a4 4 0 0 1 4-3h5z"/>',coffee:'<path d="M4 8h13v7a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 9h2a3 3 0 1 1 0 6h-2M7 3v2m5-2v2"/>',music:'<path d="M9 18V6l11-3v12M9 9l11-3"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="15" rx="3" ry="2"/>',game:'<path d="M8 7h8a5 5 0 0 1 5 5l1 4a3 3 0 0 1-5 3l-3-3h-4l-3 3a3 3 0 0 1-5-3l1-4a5 5 0 0 1 5-5zM7 10v5m-2.5-2.5h5m7-1h.01m2 3h.01"/>',food:'<path d="M5 3v7a3 3 0 0 0 6 0V3M8 3v18M19 3q-4 4-4 10h4v8"/>',star:'<path d="m12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>',headphones:'<path d="M3 14v-3a9 9 0 0 1 18 0v3M3 13h4v7H5a2 2 0 0 1-2-2zm18 0h-4v7h2a2 2 0 0 0 2-2z"/>',flower:'<circle cx="12" cy="12" r="3"/><path d="M9 9C2 6 6 1 10 6 10 0 17 1 15 8 21 3 25 11 18 12 25 16 20 23 15 17 16 24 8 24 9 17 2 22 0 14 6 12 0 8 6 3 9 9Z"/>'});
const hf2Form=$('categoryForm'),hf2Fields=hf2Form.elements;
let categoryBaseline='',categoryClosing=false;
const hf2Icons=[['📋','Дела'],['❤️','Сердце'],['🎁','Подарок'],['🎬','Кино'],['📍','Место'],['🛒','Покупки'],['✈️','Путешествия'],['📅','Календарь'],['💡','Идеи'],['📁','Папка'],['📚','Книги'],['☕','Кофе'],['🎵','Музыка'],['📷','Фото'],['🎮','Игры'],['🏠','Дом'],['🍴','Еда'],['🐾','Лапка'],['⭐','Звезда'],['🎧','Наушники'],['🌸','Цветок']];
const hf2Colors=['#bda5e8','#e4aec9','#9ccac5','#a8bfe9','#e4c18f','#dda58f','#b8c6a0'];
function categorySnapshot(){return JSON.stringify([hf2Fields.name.value,hf2Fields.icon.value,hf2Fields.color.value,hf2Fields.archived.checked])}
function drawCategorySymbol(el,emoji){const g=categoryGlyph(emoji);el.replaceChildren(g?lineIcon(g):node('span',emoji||'📁'));}
function syncCategoryPreview(){const emoji=hf2Fields.icon.value.trim()||'📁',color=hf2Fields.color.value;for(const id of ['hf2PreviewIcon','hf2CurrentIcon']){const el=$(id);drawCategorySymbol(el,emoji);el.style.setProperty('--category-color',color)}$('hf2PreviewName').textContent=hf2Fields.name.value.trim()||'Новая категория';for(const b of $('hf2IconGrid').children)b.setAttribute('aria-pressed',String(b.dataset.emoji===emoji));for(const b of $('hf2ColorGrid').children)b.setAttribute('aria-pressed',String(b.dataset.color===color.toLowerCase()));$('hf2SaveCategory').disabled=!hf2Fields.name.value.trim();$('hf2IconToggle').setAttribute('aria-expanded',String(!$('hf2IconPanel').hidden));}
function toggleCategoryIcons(){ $('hf2IconPanel').hidden=!$('hf2IconPanel').hidden;syncCategoryPreview();if(!$('hf2IconPanel').hidden)$('hf2IconToggle').scrollIntoView({block:'nearest'}); }
for(const [emoji,label] of hf2Icons){const b=btn('',()=>{hf2Fields.icon.value=emoji;$('hf2IconPanel').hidden=true;syncCategoryPreview()},'secondary hf2-icon-choice');b.dataset.emoji=emoji;b.setAttribute('aria-label',label);drawCategorySymbol(b,emoji);$('hf2IconGrid').append(b)}
for(const color of hf2Colors){const b=btn('',()=>{hf2Fields.color.value=color;syncCategoryPreview()},'secondary hf2-color-choice');b.dataset.color=color;b.style.setProperty('--swatch',color);b.setAttribute('aria-label','Цвет '+color);b.append(lineIcon('check'));$('hf2ColorGrid').append(b)}
$('hf2IconToggle').onclick=$('hf2PreviewIcon').onclick=toggleCategoryIcons;hf2Form.addEventListener('input',syncCategoryPreview);hf2Form.addEventListener('change',syncCategoryPreview);
async function closeCategorySafely(){if(categoryClosing||!$('categoryDialog').open)return;categoryClosing=true;try{if(categorySnapshot()===categoryBaseline||await glassConfirm('Закрыть категорию без сохранения изменений?','Не сохранять',true))$('categoryDialog').close()}finally{categoryClosing=false}}
$('categoryDialog').addEventListener('cancel',e=>{e.preventDefault();void closeCategorySafely()});

/* HF3: a shared, accessible glass picker. Native selects remain the form's
   source of truth; existing handlers, validation and payloads are unchanged. */
const glassSelects = new WeakMap();
let activeGlassPicker = null, glassPickerSequence = 0;
function glassChevron(){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','1.8');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');s.innerHTML='<path d="m6 9 6 6 6-6"/>';return s}
function glassSelectLabel(s){return s.getAttribute('aria-label')||s.closest('label')?.querySelector('.rc3-field-label,.setting-title')?.textContent.trim()||s.closest('label')?.firstChild?.textContent.trim()||'Выбрать значение'}
function renderGlassOption(el,opt){const name=opt?.dataset.categoryName||opt?.textContent.trim()||'Не выбрано',icon=opt?.dataset.categoryIcon||'';const key=JSON.stringify([name,icon]);if(el.dataset.optionKey===key)return;el.dataset.optionKey=key;el.replaceChildren();if(icon){const mark=node('span',undefined,'lg-category-icon');drawCategorySymbol(mark,icon);el.append(mark)}el.append(node('span',name,'lg-option-text'))}
function syncGlassSelect(s){const x=glassSelects.get(s);if(!x)return;const label=s.selectedOptions[0]?.dataset.categoryName||s.selectedOptions[0]?.textContent.trim()||'Не выбрано';renderGlassOption(x.text,s.selectedOptions[0]);if(x.wrap.hidden!==s.hidden)x.wrap.hidden=s.hidden;const disabled=s.matches(':disabled')||!s.options.length;if(x.trigger.disabled!==disabled)x.trigger.disabled=disabled;const name=glassSelectLabel(s)+': '+label;if(x.trigger.getAttribute('aria-label')!==name)x.trigger.setAttribute('aria-label',name);if(activeGlassPicker?.source===s&&(s.hidden||disabled||!s.isConnected))activeGlassPicker.dialog.close()}
function enhanceGlassSelect(s){if(glassSelects.has(s)||s.multiple||s.size>1)return;const wrap=node('span',undefined,'lg-select');const trigger=btn('',()=>openGlassPicker(s),'lg-select-trigger');const text=node('span',undefined,'lg-select-value');trigger.append(text,glassChevron());trigger.setAttribute('aria-haspopup','listbox');trigger.addEventListener('click',e=>e.preventDefault());trigger.setAttribute('aria-expanded','false');s.before(wrap);wrap.append(s,trigger);s.classList.add('lg-select-source');s.tabIndex=-1;s.setAttribute('aria-hidden','true');glassSelects.set(s,{wrap,trigger,text});
 // App code often assigns value without an event (editor, settings, filters).
 for(const key of ['value','selectedIndex']){const prop=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,key);if(prop?.get&&prop?.set)Object.defineProperty(s,key,{configurable:true,get(){return prop.get.call(this)},set(v){prop.set.call(this,v);syncGlassSelect(this)}})}
 s.addEventListener('input',()=>syncGlassSelect(s));s.addEventListener('change',()=>syncGlassSelect(s));s.addEventListener('click',e=>{e.preventDefault();if(!trigger.disabled)trigger.click()});s.addEventListener('invalid',()=>trigger.focus());syncGlassSelect(s)
}
function closeGlassPicker(){if(activeGlassPicker?.dialog.open)activeGlassPicker.dialog.close()}
function openGlassPicker(source){const x=glassSelects.get(source);if(!x||x.trigger.disabled||!source.isConnected)return;if(activeGlassPicker){closeGlassPicker();return}syncGlassSelect(source);const prior=document.activeElement;if(prior instanceof HTMLElement&&prior!==x.trigger)prior.blur();const d=node('dialog',undefined,'lg-picker');const list=node('div',undefined,'lg-picker-list');const id='lg-picker-'+(++glassPickerSequence);list.id=id;list.setAttribute('role','listbox');list.setAttribute('aria-label',glassSelectLabel(source));d.setAttribute('aria-label',glassSelectLabel(source));d.append(list);const entries=[];let group=null;
 for(const opt of source.options){const g=opt.parentElement.tagName==='OPTGROUP'?opt.parentElement:null;if(g&&g!==group)list.append(node('div',g.label,'lg-picker-group'));group=g;if(opt.hidden||g?.hidden)continue;const selected=opt===source.selectedOptions[0];const b=btn('',()=>{if(opt.disabled||g?.disabled||!source.isConnected||!Array.from(source.options).includes(opt))return;const changed=source.selectedIndex!==opt.index;source.selectedIndex=opt.index;d.close();if(changed){source.dispatchEvent(new Event('input',{bubbles:true}));source.dispatchEvent(new Event('change',{bubbles:true}));haptic(false)}},'lg-picker-option');b.setAttribute('role','option');b.setAttribute('aria-selected',String(selected));b.disabled=opt.disabled||!!g?.disabled;b.tabIndex=-1;const optionLabel=node('span',undefined,'lg-option-label');renderGlassOption(optionLabel,opt);b.append(optionLabel);const mark=lineIcon('check');mark.classList.add('lg-option-check');b.append(mark);entries.push(b);list.append(b)}
 if(!entries.length)return;document.body.append(d);activeGlassPicker={source,dialog:d};x.trigger.setAttribute('aria-expanded','true');x.trigger.setAttribute('aria-controls',id);
 const position=()=>{if(!d.open)return;const a=x.trigger.getBoundingClientRect(),v=window.visualViewport,vl=v?.offsetLeft||0,vt=v?.offsetTop||0,vw=v?.width||innerWidth,vh=v?.height||innerHeight,pad=8,gap=6;const bottom=vt+vh-pad,top=vt+pad;const below=Math.max(0,bottom-a.bottom-gap),above=Math.max(0,a.top-gap-top);const ideal=Math.min(list.scrollHeight+12,330);const upward=below<ideal&&above>below;const available=upward?above:below;const height=Math.min(ideal,Math.max(44,available),vh-2*pad);const width=Math.min(Math.max(a.width,250),vw-2*pad);const left=Math.max(vl+pad,Math.min(a.right-width,vl+vw-pad-width));const y=Math.max(top,Math.min(upward?a.top-gap-height:a.bottom+gap,bottom-height));Object.assign(d.style,{left:left+'px',top:y+'px',width:width+'px',maxHeight:height+'px'});list.style.maxHeight=Math.max(28,height-12)+'px';d.dataset.direction=upward?'up':'down'};
 const availableEntries=()=>entries.filter(b=>!b.disabled);function focusOption(b){if(!b)return;for(const e of entries)e.tabIndex=e===b?0:-1;b.focus({preventScroll:true});b.scrollIntoView({block:'nearest'})}
 d.addEventListener('keydown',e=>{const enabled=availableEntries();if(!enabled.length)return;const n=enabled.indexOf(document.activeElement);let target;if(e.key==='ArrowDown')target=enabled[(n+1)%enabled.length];else if(e.key==='ArrowUp')target=enabled[(n<0?0:n-1+enabled.length)%enabled.length];else if(e.key==='Home')target=enabled[0];else if(e.key==='End')target=enabled.at(-1);else if(e.key==='Tab'){e.preventDefault();target=enabled[(n+(e.shiftKey?-1:1)+enabled.length)%enabled.length]}else if(e.key.length===1&&e.key!==' '&&!e.ctrlKey&&!e.metaKey&&!e.altKey){target=enabled.find(b=>b.textContent.trim().toLocaleLowerCase().startsWith(e.key.toLocaleLowerCase()))}if(target){e.preventDefault();focusOption(target)}});
 d.addEventListener('cancel',e=>{e.preventDefault();d.close()});d.addEventListener('pointerdown',e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){e.preventDefault();d.close()}});
 const viewport=window.visualViewport;window.addEventListener('resize',position);viewport?.addEventListener('resize',position);viewport?.addEventListener('scroll',position);
 d.addEventListener('close',()=>{window.removeEventListener('resize',position);viewport?.removeEventListener('resize',position);viewport?.removeEventListener('scroll',position);x.trigger.setAttribute('aria-expanded','false');x.trigger.removeAttribute('aria-controls');if(activeGlassPicker?.dialog===d)activeGlassPicker=null;d.remove();if(x.trigger.isConnected&&x.trigger.getClientRects().length)x.trigger.focus({preventScroll:true})},{once:true});
 try{d.showModal();position();focusOption(entries.find(b=>b.getAttribute('aria-selected')==='true'&&!b.disabled)||availableEntries()[0])}catch(e){if(d.open)d.close();else{activeGlassPicker=null;d.remove();x.trigger.setAttribute('aria-expanded','false');x.trigger.removeAttribute('aria-controls');window.removeEventListener('resize',position);viewport?.removeEventListener('resize',position);viewport?.removeEventListener('scroll',position)}console.warn('Glass picker:',e)}
}
function refreshGlassSelects(){for(const s of document.querySelectorAll('select')){enhanceGlassSelect(s);syncGlassSelect(s)}if(activeGlassPicker&&!activeGlassPicker.source.isConnected)closeGlassPicker()}
refreshGlassSelects();
const glassSelectObserver=new MutationObserver(records=>{if(records.some(r=>r.type==='attributes'?r.target.matches('select,option,optgroup,fieldset'):r.target.closest?.('select')||[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&(n.matches('select')||n.querySelector('select')))))refreshGlassSelects()});
glassSelectObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','disabled','selected','label'],characterData:true});
document.addEventListener('reset',()=>queueMicrotask(refreshGlassSelects),true);

// 1.1: optional PWA controls. Use the same ConfirmSheet and authenticated API.
if(standalone){
 const pwaSettings=settingsGroup(settingsPanels.main,'Устройства и вход');
 pwaSettings.append(settingLink('Подключённые устройства','Управление отдельными приложениями','person',openPwaDevices));
 pwaSettings.append(settingLink('Установить приложение','iPhone, Android и компьютер','picture',()=>standalone.install()));
 if(standalone.standalone()){
  pwaSettings.append(settingLink('Ключ доступа','Включить или отключить на этом устройстве','person',async()=>{try{if(standalone.desc()?.passkey){if(await glassConfirm('Отключить вход по ключу на этом устройстве? Пока действует сессия, приложение будет открываться без Face ID.','Отключить')){await standalone.disablePasskey();await glassNotice('Вход по ключу отключён на этом устройстве.')}return;}if(!await glassConfirm('Включить ключ доступа? После перезапуска и длительного сворачивания потребуется системная проверка пользователя. Для разблокировки нужен интернет.','Включить'))return;await standalone.registerPasskey();await glassNotice('Ключ доступа включён.')}catch(e){await glassNotice(e.message)}}));
  pwaSettings.append(settingLink('Заблокировать приложение','При включённом ключе доступа','person',async()=>{if(!standalone.desc()?.passkey){await glassNotice('Сначала включите ключ доступа.');return;}if(await glassConfirm('Заблокировать приложение? Незавершённые записи должны быть сохранены в черновиках.','Заблокировать')){await persistVault();await standalone.lock(true)}}));
  pwaSettings.append(settingLink('Web Push','Уведомления непосредственно на устройстве','bell',openPwaPush));
  pwaSettings.append(settingLink('Выйти из аккаунта','Отозвать это устройство и очистить локальную копию','history',async()=>{if(!await glassConfirm('Выйти? Локальные несинхронизированные изменения и черновики на этом устройстве будут удалены. Серверные записи останутся.','Выйти',true))return;try{await standalone.signout(id=>api('pwa/revoke','POST',{device:id}))}catch(e){document.body.classList.remove('pwa-privacy');await glassNotice('Выход не завершён: '+e.message)}}));
 }
}
async function openPwaDevices(){try{const data=await api('pwa/devices');const d=node('dialog',undefined,'pwa-help');d.append(node('h2','Подключённые устройства'),node('p','Только ваши самостоятельные приложения. Telegram Mini App управляется отдельно.','meta'));for(const r of data.rows||[]){const box=node('div',undefined,'entry');box.append(node('strong',r.label+(standalone?.desc()?.device===r.id?' · Это устройство':'')),node('p','Последняя активность: '+local(r.last_seen)+(r.passkey?' · Ключ доступа':'')+(r.push?' · Push':''),'meta'),btn('Отключить',async()=>{if(!await glassConfirm('Отозвать доступ этого устройства?','Отключить',true))return;try{if(standalone?.desc()?.device===r.id){await standalone.signout(id=>api('pwa/revoke','POST',{device:id}));return;}await api('pwa/revoke','POST',{device:r.id});d.close();await openPwaDevices()}catch(e){document.body.classList.remove('pwa-privacy');await glassNotice(e.message)}},'danger-soft'));d.append(box)}if(!data.rows?.length)d.append(node('p','Подключённых веб-приложений пока нет.','meta'));d.append(btn('Закрыть',()=>d.close()));document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});d.showModal()}catch(e){await glassNotice(e.message)}}
async function openPwaPush(){const d=node('dialog',undefined,'pwa-help');d.append(node('h2','Push-уведомления'),node('p','На iPhone сначала установите приложение на экран «Домой». Сообщения не содержат названий личных записей. Telegram-уведомления продолжают работать.','meta'));let busy=false;for(const [title,fn] of [['Включить',()=>standalone.pushEnable()],['Отправить тест',()=>standalone.request('push-test',{},true)],['Отключить',()=>standalone.pushDisable()]])d.append(btn(title,async()=>{if(busy)return;busy=true;try{await fn();await glassNotice('Запрос выполнен.')}catch(e){await glassNotice(e.message)}finally{busy=false}}));d.append(btn('Закрыть',()=>d.close()));document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});d.showModal()}
async function clearPwaLocal(uid,removeCopy){psClearTransient();vaultKey=null;vaultUid=0;pendingWrites.clear();editorDrafts.clear();await vaultWrite;if(removeCopy){await vaultAccess('readwrite',uid,null);try{for(const k of Object.keys(localStorage))if(k==='cats-layout-'+uid||k==='cats-haptic-'+uid||k.startsWith('cats-collapse-'+uid+'-'))localStorage.removeItem(k)}catch{}}}

// Personal Space RC1. Existing profile/avatar, important-date and draft mechanisms are reused.
function psAvatar(id,extra=''){
 const p=(state.profiles||[]).find(x=>Number(x.id)===Number(id)),el=node('span',undefined,'ps-avatar '+extra);const src=p?.avatar;
 if(typeof src==='string'&&/^data:image\/(jpeg|png|webp);base64,/i.test(src)){const im=node('img');im.src=src;im.alt='';el.append(im)}else el.append(node('span',(p?.name?.trim()||'').slice(0,1).toUpperCase()||'•'));return el;
}
function psDialog(title){const d=node('dialog',undefined,'ps-sheet glass-confirm'),head=node('div',undefined,'editor-heading'),close=btn('×',()=>d.close(),'secondary editor-close');close.setAttribute('aria-label','Закрыть');head.append(node('h2',title),close);d.append(head);document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});return d;}
function psOpenProfiles(){const d=psDialog('Наши профили'),pair=node('div',undefined,'ps-pair');for(const p of [...state.profiles].sort((a,b)=>Number(b.id===state.uid)-Number(a.id===state.uid))){const own=Number(p.id)===Number(state.uid),el=node('div',undefined,'ps-profile');el.append(psAvatar(p.id,'ps-avatar-large'),node('strong',p.name||person(p.id)),node('small',own?'Вы':'Партнёр','meta'));pair.append(el)}d.append(pair,node('p','Два человека. Одно пространство.','ps-caption'),btn('Редактировать мой профиль',()=>{d.close();openPrefs();showSettingsPage('profile')},'secondary wide'));const wish=state.categories.find(c=>c.wishlist_owner&&Number(c.wishlist_owner)!==Number(state.uid)&&!c.archived);if(wish)d.append(btn(categoryName(wish),()=>{d.close();openList(wish.id)},'secondary wide'));d.showModal()}
const psProfilesButton=btn('',psOpenProfiles,'icon-btn ps-profiles');psProfilesButton.setAttribute('aria-label','Наши профили');psProfilesButton.hidden=true;$('inboxBell').before(psProfilesButton);
function psRenderProfiles(){psProfilesButton.replaceChildren(...[...state.profiles].sort((a,b)=>Number(b.id===state.uid)-Number(a.id===state.uid)).map(p=>psAvatar(p.id)));if(!psProfilesButton.children.length)psProfilesButton.append(lineIcon('person'));}
function psQuickAdd(){
 const categories=sortedCategories().filter(c=>!c.archived&&(!c.wishlist_owner||Number(c.wishlist_owner)===Number(state.uid)));
 const first=categories.find(c=>categoryType(c)==='task')||categories[0];
 if(!first){void glassNotice('Сначала добавьте категорию.');return false}
 cat=first.id;
 edit(null);
 return true;
}
glyphs.psPlus='<path d="M12 5v14M5 12h14"/>';const psQuickButton=btn('',psQuickAdd,'icon-btn clean-icon ps-quick');psQuickButton.append(lineIcon('psPlus'));psQuickButton.setAttribute('aria-label','Быстро добавить запись');psQuickButton.hidden=true;$('layoutToggle').after(psQuickButton);
const psFields={};
function psField(key,label,type,where,opts={}){const l=node('label',undefined,'ps-field'),v=node(type==='select'?'select':'input');v.name=key;if(type==='select'){for(const [a,b] of opts.options||[]){const o=node('option',b);o.value=a;v.append(o)}}else{v.type=type;for(const [k,x] of Object.entries(opts))v[k]=x}l.append(node('span',label),v);where.append(l);psFields[key]={row:l,v};return v;}
const psDateGroup=node('div',undefined,'ps-fields');ev.due.closest('label').after(psDateGroup);
psField('ps_all','Весь день','checkbox',psDateGroup);psField('ps_start_day','Дата начала','date',psDateGroup);psField('ps_end_day','Дата окончания (необязательно)','date',psDateGroup);psField('ps_end','Окончание (необязательно)','datetime-local',psDateGroup);
const psDetailsGroup=node('div',undefined,'ps-fields');basic.append(psDetailsGroup);
psField('ps_qty','Количество','text',psDetailsGroup,{maxLength:40,placeholder:'1 л, 2 шт.'});psField('ps_year','Год фильма','number',psDetailsGroup,{min:1888,max:2100,step:1});psField('ps_minutes','Продолжительность, мин','number',psDetailsGroup,{min:1,max:1440,step:1});psField('ps_address','Адрес / место','text',psDetailsGroup,{maxLength:300,placeholder:'Город, улица, дом'});
const psForGroup=node('div',undefined,'ps-fields');additional.append(psForGroup);psField('ps_for','Кому напомнить','select',psForGroup,{options:[['','Как назначено в записи'],['both','Нам обоим'],['me','Мне'],['partner','Партнёру']]});
const psRemRows=[];for(let i=1;i<=4;i++){const v=psField('ps_rem_'+i,'Доп. напоминание '+i,'datetime-local',psForGroup);psRemRows.push(v);v.closest('label').hidden=true;}const psRemAdd=btn('＋ Ещё напоминание',()=>{const v=psRemRows.find(x=>x.closest('label').hidden);if(v){v.closest('label').hidden=false;v.focus()}},'secondary wide');psForGroup.append(psRemAdd,node('p','Личные записи напоминают только автору. Дополнительные напоминания — до пяти всего.','meta'));
function psAdaptEditor(){const active=state.personal_space===true,t=categoryType(catById(Number(ev.category.value))),all=psFields.ps_all.v.checked;psTemplateButton.hidden=!active;psExtraGroup.hidden=!active;slRenderEditor();for(const v of psRemRows)v.closest('label').hidden=!v.value;psDateGroup.hidden=!active;psDetailsGroup.hidden=!active;psForGroup.hidden=!active;psFields.ps_start_day.row.hidden=!all;psFields.ps_end_day.row.hidden=!all;psFields.ps_end.row.hidden=all;ev.due.closest('label').hidden=active&&all;for(const [k,types] of Object.entries({ps_qty:['shopping'],ps_year:['movie'],ps_minutes:['movie'],ps_address:['place','travel']}))psFields[k].row.hidden=!types.includes(t)&&!psFields[k].v.value;}
psFields.ps_all.v.addEventListener('change',()=>{if(psFields.ps_all.v.checked&&!psFields.ps_start_day.v.value)psFields.ps_start_day.v.value=ev.due.value.slice(0,10)||localInput(new Date()).slice(0,10);if(!psFields.ps_all.v.checked&&psFields.ps_start_day.v.value&&!ev.due.value)ev.due.value=psFields.ps_start_day.v.value+'T09:00';psAdaptEditor()});
function psLoadEditor(r){for(const k of ['ps_qty','ps_year','ps_minutes','ps_address'])psFields[k].v.value=r?.[k]??'';psFields.ps_all.v.checked=!!r?.ps_all_day;psFields.ps_start_day.v.value=r?.ps_day||'';psFields.ps_end_day.v.value=r?.ps_end_day||'';psFields.ps_end.v.value=localInput(r?.ps_end);psRemRows.forEach((v,i)=>{v.value=localInput(r?.ps_reminders?.[i]);v.closest('label').hidden=!v.value});psExtraPhotoData=[...(r?.ps_photos||[])];psPhotoSeq++;psPhotoCache.clear();psDrawExtraPhotos(r);const who=r?.ps_remind_for;psFields.ps_for.v.value=who==='both'?'both':who==='owner'?(Number(r.owner)===Number(state.uid)?'me':'partner'):who==='partner'?(Number(r.owner)===Number(state.uid)?'partner':'me'):'';}
function psEditorData(data){if(state.personal_space!==true)return {};const all=psFields.ps_all.v.checked;let day=all?psFields.ps_start_day.v.value:null,endDay=all?psFields.ps_end_day.v.value||day:null,end=!all&&psFields.ps_end.v.value?new Date(psFields.ps_end.v.value).toISOString():null,due=data.due;if(all){if(!day||endDay<day)throw Error('Проверьте даты события');due=new Date(day+'T00:00:00Z').toISOString()}if(end&&(!due||end<due))throw Error('Окончание не может быть раньше начала');const reminders=[data.reminder,...psRemRows.map(v=>v.value?new Date(v.value).toISOString():null)].filter(Boolean).sort();if(new Set(reminders).size!==reminders.length)throw Error('Укажите разные даты напоминаний');if((all||end||reminders.length>1)&&data.repeat_rule!=='none')throw Error('Для повторяющихся записей пока используйте обычную дату и время.');const who=psFields.ps_for.v.value,owner=Number(editing?.owner??state.uid);return {due,reminder:reminders[0]||null,ps_reminders:reminders.slice(1),ps_photos:[...psExtraPhotoData],ps_all_day:all,ps_day:day,ps_end_day:endDay,ps_end:end,ps_qty:psFields.ps_qty.v.value.trim(),ps_year:psFields.ps_year.v.value?Number(psFields.ps_year.v.value):null,ps_minutes:psFields.ps_minutes.v.value?Number(psFields.ps_minutes.v.value):null,ps_address:psFields.ps_address.v.value.trim(),ps_remind_for:!who?null:who==='both'?'both':(who==='me')===(owner===Number(state.uid))?'owner':'partner'};}
function psYmd(d){return localInput(d).slice(0,10)}
function psRange(r){if(!r.due)return null;if(r.ps_all_day&&r.ps_day)return [r.ps_day,r.ps_end_day||r.ps_day];return [psYmd(r.due),psYmd(r.ps_end||r.due)]}
function psOnDay(r,d){const range=psRange(r),key=psYmd(d);return !!range&&range[0]<=key&&range[1]>=key}
function psInMonth(r,y,m){const range=psRange(r);return !!range&&range[0]<=psYmd(new Date(y,m+1,0))&&range[1]>=psYmd(new Date(y,m,1))}
function psPeriod(r){if(r.ps_all_day)return 'Весь день · '+new Date(r.ps_day+'T00:00:00').toLocaleDateString('ru-RU')+(r.ps_end_day&&r.ps_end_day!==r.ps_day?' — '+new Date(r.ps_end_day+'T00:00:00').toLocaleDateString('ru-RU'):'');return r.ps_end?'До '+local(r.ps_end):''}
function psPostpone(r){const d=psDialog('Перенести на…'),picker=node('input');picker.type='date';picker.value=psRange(r)?.[0]||psYmd(new Date());let busy=false;async function move(date){if(busy)return;if(!date)return;busy=true;try{const next=new Date(date+(r.ps_all_day?'T00:00:00Z':'T00:00:00')),old=r.due?new Date(r.due):null;if(old&&!r.ps_all_day)next.setHours(old.getHours(),old.getMinutes(),old.getSeconds(),old.getMilliseconds());const due=next.toISOString(),delta=old?+next-+old:0,patch={...r,due,reminder:r.reminder&&old?new Date(Date.parse(r.reminder)+delta).toISOString():r.reminder};if(r.ps_end)patch.ps_end=new Date(Date.parse(r.ps_end)+delta).toISOString();if(r.ps_reminders?.length)patch.ps_reminders=r.ps_reminders.map(x=>new Date(Date.parse(x)+delta).toISOString());if(r.ps_all_day){const days=(Date.parse(r.ps_end_day||r.ps_day)-Date.parse(r.ps_day))/86400000;patch.ps_day=date;const x=new Date(date+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+days);patch.ps_end_day=x.toISOString().slice(0,10)}if(await coupleMutate('items/'+r.id,'PUT',patch))d.close()}finally{busy=false}}const now=new Date();const tomorrow=new Date(now);tomorrow.setDate(now.getDate()+1);const weekend=new Date(now);weekend.setDate(now.getDate()+((6-now.getDay()+7)%7||7));const monday=new Date(now);monday.setDate(now.getDate()+((8-now.getDay())%7||7));for(const [label,x] of [['Завтра',tomorrow],['В субботу',weekend],['Следующий понедельник',monday]])d.append(btn(label+' · '+x.toLocaleDateString('ru-RU'),()=>move(psYmd(x)),'secondary wide'));d.append(picker,btn('Перенести на выбранную дату',()=>move(picker.value),'wide'));if((r.repeat_rule||'none')==='none')d.append(btn('Без даты',async()=>{if(busy||!await glassConfirm('Убрать срок и связанные напоминания?','Убрать дату'))return;busy=true;try{if(await coupleMutate('items/'+r.id,'PUT',{...r,due:null,reminder:null,ps_reminders:[],ps_all_day:false,ps_day:null,ps_end_day:null,ps_end:null}))d.close()}finally{busy=false}},'secondary wide'));d.showModal()}
let psShoppingDraft={cat:null,title:'',qty:''},psShoppingBusy=false;
async function saveShoppingItem(category, title, quantity) {
  const {uid, generation} = state;
  const data = {
    category, title, ps_qty: quantity, request_id: crypto.randomUUID(),
    notes: '', link: '', due: null, reminder: null, private: false,
    done: false, assignee: 'both', priority: 'normal'
  };
  try {
    await api('items', 'POST', data, generation);
  } catch (err) {
    if (state.uid !== uid || state.generation !== generation) return false;
    if (err.status && err.status < 500) {
      showMessage(err.message);
      return false;
    }
    pendingWrites.set(data.request_id, {path: 'items', method: 'POST', data, generation});
    const stored = await persistVault();
    connectionState(stored ? 'Покупка ожидает синхронизации' : 'Покупка в очереди только до закрытия приложения');
    if (!stored) showMessage('Покупка ожидает отправки. Оставьте приложение открытым до синхронизации.');
    return true;
  }
  if (loading) await refreshTask;
  await refresh();
  return true;
}

function psShopping(c) {
  const form = node('form', undefined, 'ps-shopping');
  const name = node('input'), qty = node('input'), add = node('button', '+');
  name.placeholder = 'Добавить продукт…';
  name.setAttribute('aria-label', 'Название продукта');
  name.maxLength = 200;
  name.required = true;
  qty.placeholder = 'Кол-во';
  qty.setAttribute('aria-label', 'Количество');
  qty.maxLength = 40;
  add.type = 'submit';
  add.setAttribute('aria-label', 'Добавить покупку');
  if (psShoppingDraft.cat === c.id) {
    name.value = psShoppingDraft.title;
    qty.value = psShoppingDraft.qty;
  }
  const remember = () => {
    psShoppingDraft = {cat: c.id, title: name.value, qty: qty.value};
  };
  name.oninput = qty.oninput = remember;
  form.append(name, qty, add);
  form.onsubmit = async event => {
    event.preventDefault();
    if (psShoppingBusy || !name.value.trim()) return;
    remember();
    const submitted = psShoppingDraft;
    psShoppingBusy = true;
    add.disabled = true;
    try {
      if (await saveShoppingItem(c.id, submitted.title.trim(), submitted.qty.trim())) {
        if (psShoppingDraft === submitted) psShoppingDraft = {cat: null, title: '', qty: ''};
        if (page === 'list' && cat === c.id) renderList();
      }
    } finally {
      psShoppingBusy = false;
      add.disabled = false;
    }
  };
  $('listTools').append(form);
}
const psTemplateBuiltins=[{title:'Собраться в путешествие',checklist:['Документы','Билеты','Зарядные устройства','Одежда','Аптечка']},{title:'Совместные выходные',checklist:['Выбрать место','Забронировать столик','Купить продукты']},{title:'Домашние дела',checklist:['Уборка','Стирка','Сменить постельное бельё']}];
async function psSaveTemplate(r){if(state.personal_space!==true){await glassNotice('Сервер ещё не обновлён.');return}const old=state.prefs?.ps_templates||[];if(old.length>=20){await glassNotice('Не более 20 личных шаблонов.');return}if(!await glassConfirm('Сохранить запись как личный шаблон? Даты, комментарии, фотографии и статус не копируются.','Сохранить'))return;await coupleMutate('profile','PUT',{ps_templates:[...old,{id:crypto.randomUUID(),title:r.title,notes:r.notes||'',private:!!r.private,checklist:(r.checklist||[]).map(x=>x.text)}]});}
function psChooseTemplate(){const d=psDialog('Создать из шаблона'),rows=node('div',undefined,'ps-template-list'),previewBox=node('div',undefined,'entry'),apply=btn('Использовать шаблон',async()=>{if(!chosen)return;const t=chosen;if((ev.title.value||ev.notes.value||readChecklist().length)&&!await glassConfirm('Заменить название, описание и подзадачи текущего черновика?','Использовать'))return;if(t.private&&ev.private.disabled){await glassNotice('Личный шаблон нельзя применить к записи партнёра.');return}ev.title.value=t.title;ev.notes.value=t.notes||'';if(t.private)ev.private.checked=true;drawChecklist(t.checklist.map(text=>({text,done:false})));captureDraft();d.close()},'wide');let chosen=null;function choose(t){chosen=t;previewBox.replaceChildren(node('strong',t.title),...t.checklist.map(x=>node('p','○ '+x,'meta')));apply.disabled=false;}function draw(){rows.replaceChildren();for(const t of [...psTemplateBuiltins,...(state.prefs?.ps_templates||[])]){const row=node('div',undefined,'ps-template-row');row.append(btn(t.title,()=>choose(t),'secondary wide'));if(t.id)row.append(btn('Удалить',async()=>{if(await glassConfirm('Удалить шаблон?','Удалить',true)&&await coupleMutate('profile','PUT',{ps_templates:(state.prefs?.ps_templates||[]).filter(x=>x.id!==t.id)})){if(chosen?.id===t.id){chosen=null;apply.disabled=true;previewBox.replaceChildren(node('p','Выберите шаблон','meta'))}draw()}},'danger-soft'));rows.append(row)}}draw();choose(psTemplateBuiltins[0]);d.append(rows,previewBox,apply);d.showModal()}
const psTemplateButton=btn('Создать из шаблона',psChooseTemplate,'secondary wide');checklistGroup.prepend(psTemplateButton);

let psExtraPhotoData=[],psPhotoSeq=0,psPhotoCache=new Map();
const psExtraGroup=node('div',undefined,'ps-fields ps-gallery-editor'),psExtraRows=node('div',undefined,'ps-gallery-edit-rows'),psPhotoInput=node('input');psPhotoInput.type='file';psPhotoInput.accept='image/*';psPhotoInput.multiple=true;psPhotoInput.setAttribute('aria-label','Добавить фотографии');psExtraGroup.append(node('strong','Дополнительные фотографии'),node('small','До четырёх фото и одной обложки','meta'),psExtraRows,psPhotoInput);additional.append(psExtraGroup);
function psSafeImg(src){return typeof src==='string'&&/^data:image\/(jpeg|png|webp);base64,/i.test(src)}
function psDrawExtraPhotos(r){psExtraRows.replaceChildren();for(const [i,ref] of psExtraPhotoData.entries()){const row=node('div',undefined,'ps-gallery-edit-row'),img=node('img');img.alt='Фото '+(i+1);const src=psPhotoCache.get(ref)||ref;if(psSafeImg(src))img.src=src;else img.className='stable-loading-media';const up=btn('↑',()=>{if(!i)return;[psExtraPhotoData[i-1],psExtraPhotoData[i]]=[psExtraPhotoData[i],psExtraPhotoData[i-1]];psDrawExtraPhotos(r);captureDraft()},'secondary');up.disabled=i===0;up.setAttribute('aria-label','Переместить фото вверх');const cover=btn('Обложка',async()=>{let v=psPhotoCache.get(ref)||ref;if(!psSafeImg(v)){await psHydrateExtra(r);v=psPhotoCache.get(ref)||ref}if(!psSafeImg(v)){await glassNotice('Сначала загрузите фото.');return}if(psExtraPhotoData[i]!==ref)return;const previous=itemPhotoData;itemPhotoData=v;psExtraPhotoData.splice(i,1);if(previous)psExtraPhotoData.splice(i,0,previous);preview('itemPreview','removePhoto',itemPhotoData);psDrawExtraPhotos(r);captureDraft()},'secondary');const del=btn('×',()=>{psExtraPhotoData.splice(i,1);psDrawExtraPhotos(r);captureDraft()},'danger-soft');del.setAttribute('aria-label','Убрать фото '+(i+1));row.append(img,cover,up,del);psExtraRows.append(row)}psPhotoInput.hidden=psExtraPhotoData.length>=4;if(r&&psExtraPhotoData.some(x=>x.startsWith('storage:')&&!psPhotoCache.has(x)))void psHydrateExtra(r);}
let psGalleryInFlight=null;async function psHydrateExtra(r){if(!r)return;if(psGalleryInFlight?.seq===psPhotoSeq)return psGalleryInFlight.promise;const seq=psPhotoSeq,uid=state.uid,generation=state.generation;const promise=(async()=>{try{const g=await api('items/'+r.id+'/gallery');if(seq!==psPhotoSeq||uid!==state.uid||generation!==state.generation||!Array.isArray(g.photos)||g.version!==r.version)return;for(let i=0;i<(r.ps_photos||[]).length;i++)if(psSafeImg(g.photos[i]))psPhotoCache.set(r.ps_photos[i],g.photos[i]);if(psSafeImg(g.photo))psPhotoCache.set(r.photo,g.photo);for(const [i,ref] of psExtraPhotoData.entries()){const img=psExtraRows.children[i]?.querySelector('img'),src=psPhotoCache.get(ref);if(img&&psSafeImg(src)){img.src=src;img.classList.remove('stable-loading-media')}}}catch{}finally{if(psGalleryInFlight?.seq===seq)psGalleryInFlight=null}})();psGalleryInFlight={seq,promise};return promise;}
psPhotoInput.onchange=async()=>{const files=[...psPhotoInput.files],seq=psPhotoSeq;psPhotoInput.value='';if(submitEditor.disabled||!files.length)return;if(files.length+psExtraPhotoData.length>4){await glassNotice('Можно добавить не более четырёх дополнительных фото.');return}submitEditor.disabled=true;try{for(const file of files){const v=await compress(file);if(seq!==psPhotoSeq||!$('editor').open)return;psExtraPhotoData.push(v)}psDrawExtraPhotos(editing);captureDraft()}catch(e){psDrawExtraPhotos(editing);captureDraft();await glassNotice(e.message)}finally{submitEditor.disabled=false}};
function psDetailGallery(r,details){const group=node('div',undefined,'ps-detail-gallery'),trigger=btn('Фотографии · '+((r.photo?1:0)+r.ps_photos.length),async()=>{trigger.disabled=true;try{const g=await api('items/'+r.id+'/gallery');if(!details.isConnected||g.version!==r.version)return;const strip=node('div',undefined,'ps-photo-strip');for(const src of [g.photo,...(g.photos||[])].filter(psSafeImg)){const img=node('img');img.src=src;img.alt='Фото записи';const b=btn('',()=>{const d=psDialog('Фотография'),large=node('img');large.src=src;large.alt='Фото записи';large.className='ps-full-photo';d.append(large);d.showModal()},'secondary');b.append(img);strip.append(b)}group.replaceChildren(strip)}catch(e){await glassNotice(e.message)}finally{trigger.disabled=false}},'secondary wide');group.append(trigger);details.append(group)}
// RC3: local brand marks only. Never request metadata, logos or images from linked sites.
const slProviders={ozon:{name:'Ozon',hosts:['ozon.ru','www.ozon.ru','ozon.com','www.ozon.com']},wb:{name:'Wildberries',hosts:['wildberries.ru','www.wildberries.ru','global.wildberries.ru','wb.ru','www.wb.ru']},market:{name:'Яндекс Маркет',hosts:['market.yandex.ru','market.yandex.com','market.yandex.by']},apple:{name:'Золотое Яблоко',hosts:['goldapple.ru','www.goldapple.ru','goldapple.by','goldapple.kz']},kp:{name:'Кинопоиск',hosts:['kinopoisk.ru','www.kinopoisk.ru','hd.kinopoisk.ru']},yt:{name:'YouTube',hosts:['youtube.com','www.youtube.com','m.youtube.com','youtu.be','www.youtu.be']}};
// Fixed inline vectors are local, not retrieved from user-supplied URLs. Stylized brand marks.
const slMarks={ozon:'<rect width="32" height="32" rx="8" fill="#005bff"/><text x="16" y="19.5" text-anchor="middle" font-family="Arial,sans-serif" font-size="9.5" font-weight="800" fill="white">OZON</text>',wb:'<rect width="32" height="32" rx="8" fill="#a728bb"/><text x="16" y="21" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" font-weight="800" fill="white">WB</text>',market:'<rect width="32" height="32" rx="8" fill="#ffdb3b"/><path d="M8 10h16v14H8z" fill="#202020"/><path d="M12 11V8a4 4 0 018 0v3" fill="none" stroke="#202020" stroke-width="2"/><path d="M13 15h6l-3 6z" fill="#ffdb3b"/>',apple:'<rect width="32" height="32" rx="8" fill="#d5f95a"/><path d="M16 10c-4-5-11-1-10 6 1 6 5 11 10 8 5 3 9-2 10-8 1-7-6-11-10-6zM16 8c0-4 3-5 6-5-1 3-3 5-6 5z" fill="#192017"/>',kp:'<rect width="32" height="32" rx="8" fill="#202020"/><path d="M9 7h4v8l8-8h5l-9 10 10 8h-6l-8-7v7H9z" fill="#ff8b39"/>',yt:'<rect width="32" height="32" rx="8" fill="#ff0033"/><path d="M12 8.5 24 16 12 23.5z" fill="#fff"/>'};
function slInfo(raw){try{if(typeof raw!=='string'||!raw.trim()||/[\x00-\x20\\]/.test(raw.trim()))return null;const u=new URL(raw.trim());if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;const key=(!u.port&&Object.keys(slProviders).find(k=>slProviders[k].hosts.includes(u.hostname)))||'other';return {key,host:u.hostname+(u.port?':'+u.port:''),url:u.href,name:slProviders[key]?.name||u.hostname+(u.port?':'+u.port:'')}}catch{return null}}
function slProvider(raw){const info=slInfo(raw);return info&&info.key!=='other'?info.key:null}
function slIcon(key){if(!slMarks[key])return lineIcon('link');const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 32 32');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');svg.classList.add('sl-icon');svg.innerHTML=slMarks[key];return svg}
function slTag(raw){const info=slInfo(raw);if(!info)return null;const a=node('a',undefined,'sl-provider sl-'+info.key);a.href=info.url;a.target='_blank';a.rel='noopener noreferrer';a.setAttribute('aria-label','Открыть '+info.name);a.append(slIcon(info.key),node('span',info.name));a.addEventListener('click',e=>e.stopPropagation());return a}
function slCard(raw){const info=slInfo(raw);if(!info)return null;const a=node('a',undefined,'sl-card sl-'+info.key);a.href=info.url;a.target='_blank';a.rel='noopener noreferrer';a.setAttribute('aria-label','Открыть '+info.name+' ('+info.host+')');const text=node('span',undefined,'sl-card-text');text.append(node('strong',info.name),node('small',info.host));const ext=node('span','↗','sl-external');ext.setAttribute('aria-hidden','true');a.append(slIcon(info.key),text,ext);a.addEventListener('click',e=>e.stopPropagation());return a}
function slDetails(r,details){const card=slCard(r.link);if(!card)return false;details.append(card);return true;}
const slEditorCard=node('div',undefined,'sl-editor-card');slEditorCard.hidden=true;
function slRenderEditor(){const label=ev.link.closest('label');label.after(slEditorCard);const card=slCard(ev.link.value);slEditorCard.hidden=!card;slEditorCard.replaceChildren(...(card?[card]:[]))}
ev.link.addEventListener('input',slRenderEditor);ev.link.addEventListener('change',slRenderEditor);
async function psDiagnostics(){const d=psDialog('Диагностика'),rows=node('div',undefined,'ps-diagnostic'),check=btn('Проверить',async()=>{check.disabled=true;rows.replaceChildren(node('p','Проверка…','meta'));const data=[];data.push(['Интерфейс','1.2.18']);try{const j=await api('diagnostics');data.push(['Авторизация и сервер','Ответ получен'],['Версия сервера',j.version||'Неизвестно'],['Схема',j.schema?.version||'Не подтверждена'],['Storage',j.storage==='configured'?'Настроено; чтение не проверено':'Не подтверждено'])}catch{data.push(['Сервер','Нет ответа'])}try{const j=await api('sync');data.push(['Синхронизация',j.revision!=null?'Ответ получен':'Нет ревизии'])}catch{data.push(['Синхронизация','Ошибка запроса'])}data.push(['Локальная офлайн-копия',vaultKey?'Разблокирована':'Не разблокирована'],['Ожидают отправки',String(pendingWrites.size)],['Ключ доступа',tg?.initData?'Режим Telegram':standalone?.desc()?.passkey?'Зарегистрирован; вход не проверен':'Не зарегистрирован'],['Push',typeof Notification==='undefined'?'Не поддерживается':'Разрешение: '+Notification.permission],['Резервное копирование','Проверить вручную'],['Доставка напоминаний','Проверить вручную']);rows.replaceChildren(...data.map(([k,v])=>{const r=node('div',undefined,'ps-diag-row');r.append(node('strong',k),node('small',v,'meta'));return r}));check.disabled=false},'wide');d.append(rows,check,node('p','Проверки только читают состояние; не выполняют отправку, восстановление или удаление данных.','meta'));d.showModal();await check.onclick()}
function psClearTransient(){clearTimeout(inboxUndoTimer);stagedInbox.clear();inboxRows=[];inboxUndoBar.hidden=true;libraryRequest++;psShoppingDraft={cat:null,title:'',qty:''};psExtraPhotoData=[];psPhotoSeq++;psPhotoCache.clear();}


// Keep the existing form controls so drafts and queued writes use the same fields.
const composeDetails=node('div',undefined,'compose-details');
composeDetails.id='composeDetails';
const mediaStrip=node('div',undefined,'compose-media');
writingGroup.after(mediaStrip,composeDetails);
for(const child of [...editScroll.children]){
 if(child!==writingGroup&&child!==mediaStrip&&child!==composeDetails)composeDetails.append(child);
}
const categoryRow=ev.category.closest('label');
oldHeading.insertBefore(categoryRow,$('closeEditor'));
const photoAction=btn('Фото',chooseComposePhoto);
photoAction.prepend(lineIcon('picture'));
function chooseComposePhoto(){
 if(submitEditor.disabled)return;
 if(itemPhotoData&&state.personal_space){
  if(psExtraPhotoData.length>=4){void glassNotice('Можно добавить одну обложку и четыре дополнительных фото.');return}
  psPhotoInput.click();
 }else picker.click();
}
const addPhotoTile=btn('＋',chooseComposePhoto,'secondary compose-add-photo');
addPhotoTile.setAttribute('aria-label','Добавить фото');
mediaStrip.append($('itemPreview'),$('removePhoto'),psExtraRows,addPhotoTile);
const shortcut=btn('',()=>{
 const field=composeField()[1];
 showComposeDetails(true);
 if(additional.contains(field))additional.open=true;
 field.scrollIntoView({block:'center'});
 field.focus();
});
function composeField(){
 const type=categoryType(catById(Number(ev.category.value)));
 if(type==='shopping'&&state.personal_space)return ['Количество',psFields.ps_qty.v];
 if(['wish','movie','idea','place','travel'].includes(type))return ['Ссылка',ev.link];
 return ['Срок',ev.due.closest('label').hidden?psFields.ps_start_day.v:ev.due];
}
const moreFields=btn('···',()=>showComposeDetails(composeDetails.hidden));
moreFields.setAttribute('aria-label','Все параметры записи');
moreFields.setAttribute('aria-controls',composeDetails.id);
function showComposeDetails(open){
 composeDetails.hidden=!open;
 moreFields.setAttribute('aria-expanded',String(open));
}
footer.prepend(photoAction,shortcut,moreFields);
submitEditor.setAttribute('aria-label','Сохранить запись');
ef.classList.add('compose-form');
pickerLabel.hidden=true;
psExtraGroup.classList.add('compose-old-gallery');
function refreshComposeAction(){
 const [title]=composeField();
 shortcut.replaceChildren(lineIcon(title==='Срок'?'calendar':title==='Ссылка'?'link':'plus'),node('span',title));
}
ev.category.addEventListener('change',refreshComposeAction);
ef.addEventListener('invalid',event=>{
 if(composeDetails.contains(event.target)){
  showComposeDetails(true);
  if(additional.contains(event.target))additional.open=true;
 }
},true);
const openExistingEditor=edit;
edit=function(record){
 showComposeDetails(false);
 openExistingEditor(record);
 refreshComposeAction();
 if(!record)ev.title.focus({preventScroll:true});
};
glyphs.notebook='<path d="M5 3.5h11a2 2 0 0 1 2 2v2M18 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-14a2 2 0 0 1 2-2ZM7 4v16M12 13.5l6.8-6.8 2.1 2.1-6.8 6.8-3.1 1Z"/>';
const noteFab=btn('',openQuickNote,'icon-btn clean-icon quick-note-fab');
noteFab.append(lineIcon('notebook'));
noteFab.setAttribute('aria-label','Быстрая заметка');
$('home').append(noteFab);
function openQuickNote(){
 const d=psDialog('Быстрая заметка'),head=d.querySelector('.editor-heading');
 d.classList.add('quick-note-sheet');
 head.className='quick-note-header';
 d.setAttribute('aria-label','Быстрая заметка');
 head.querySelector('button').replaceChildren(lineIcon('close'));
 const name=head.querySelector('h2'),area=node('textarea'),compose=node('div'),list=node('div'),status=node('p','','meta');
 status.setAttribute('role','status');
 area.placeholder='Что запомнить?';area.setAttribute('aria-label','Текст заметки');area.maxLength=4000;
 let history=false,cursor=null,revision=0,requestId=crypto.randomUUID(),saving=false;
 const toggle=btn('',()=>switchView(!history),'quick-note-switch');
 head.insertBefore(toggle,head.querySelector('button'));
 const save=btn('Сохранить',async()=>{
  if(saving||!area.value.trim())return;
  saving=true;save.disabled=true;area.readOnly=true;toggle.disabled=true;status.textContent='Сохраняем…';
  try{await api('quick-notes','POST',{request_id:requestId,body:area.value.trim()});d.close()}
  catch(e){status.textContent=e.message}
  finally{saving=false;area.readOnly=false;save.disabled=!area.value.trim();toggle.disabled=false}
 },'wide');
 save.disabled=true;
 area.oninput=()=>{requestId=crypto.randomUUID();save.disabled=!area.value.trim()};
 const more=btn('Показать ещё',loadPage,'secondary wide');
 async function loadPage(){
  const version=revision;more.disabled=true;status.textContent='Загрузка…';
  try{
   const data=await api('quick-notes'+(cursor?'?before='+encodeURIComponent(cursor):''));
   if(!d.open||version!==revision)return;
   for(const n of data.rows){
    const row=node('article',undefined,'quick-note-row'),convert=btn('Создать запись',()=>{
     nextDraftId='note:'+n.id;
     if(!psQuickAdd()){nextDraftId=null;return}
     d.close();
     if(!editorDrafts.has(draftKey())){
      ev.title.value=n.body.split(/\r?\n/)[0].slice(0,200);
      ev.notes.value=n.body===ev.title.value?'':n.body;
      ev.private.checked=true;
      captureDraft();
     }
    });
    row.append(node('p',n.body),convert);list.append(row);cursor=n.id;
   }
   status.textContent=list.childElementCount?'':'Здесь появятся твои заметки.';
   more.hidden=!data.more;
  }catch(e){if(version===revision){status.textContent=e.message;more.hidden=false}}
  finally{if(version===revision)more.disabled=false}
 }
 function switchView(show){
  revision++;history=show;compose.hidden=show;list.hidden=!show;more.hidden=true;status.textContent='';
  name.textContent=show?'Мои заметки':'Быстрая заметка';
  d.setAttribute('aria-label',name.textContent);
  toggle.title=show?'Новая заметка':'Мои заметки';
  toggle.setAttribute('aria-label',toggle.title);
  toggle.replaceChildren(lineIcon(show?'plus':'history'));
  if(show){cursor=null;list.replaceChildren();void loadPage()}else area.focus();
 }
 compose.append(area,save);d.append(compose,list,more,status);
 d.showModal();switchView(false);
}
// Book shelves reuse the two existing wishlists. Their records remain ordinary
// synced items; the book tag selects them and done means purchased.
let booksSelectedOwner=null,booksView='wanted';
function bookShelves(){return sortedCategories().filter(c=>c.wishlist_owner&&!c.archived).sort((a,b)=>Number(Number(b.wishlist_owner)===Number(state.uid))-Number(Number(a.wishlist_owner)===Number(state.uid)))}
function booksInShelf(c){return state.items.filter(r=>r.category===c.id&&isBookItem(r))}
function booksShortcut(){
 const tile=node('article',undefined,'tile books-tile'),open=btn('',()=>{booksSelectedOwner=Number(state.uid);booksView='wanted';go('books')},'tile-open');
 tile.dataset.kind='books';const icon=node('span',undefined,'tile-icon');icon.append(lineIcon('book'));
 const content=node('span',undefined,'tile-content'),total=bookShelves().reduce((n,c)=>n+booksInShelf(c).length,0);
 content.append(node('strong','Книги'),node('small',total?total+' в двух списках':'Хотим купить · Куплено'));open.append(icon,content);tile.append(open);return tile;
}
function bookCard(r){
 const card=node('article',undefined,'book-card'),cover=node('div',undefined,'book-cover');
 if(r.photo){const img=node('img');img.alt='Обложка книги';img.loading='lazy';setItemImage(img,r.photo,r.id,true);cover.append(img)}else cover.append(lineIcon('book'));
 const body=node('div',undefined,'book-card-body');body.append(node('strong',r.title));
 if(r.subcategory)body.append(node('span',r.subcategory,'book-author'));
 if(r.price!=null&&r.price!=='')body.append(node('small',rub(r.price),'book-price'));
 const actions=node('div',undefined,'book-card-actions');
 const status=btn(r.done?'✓ Куплено':'○ Купили?',async()=>{status.disabled=true;const ok=await mutate('items/'+r.id,'PUT',{...r,done:!r.done,private:!!r.private});if(!ok){status.disabled=false;showMessage($('error').textContent)}},'secondary book-status');
 status.setAttribute('aria-label',r.done?'Вернуть книгу в список покупок':'Отметить книгу купленной');
 const more=btn('⋯',()=>recordActionMenu(r,'books',more),'secondary book-edit');more.setAttribute('aria-label','Действия с книгой');actions.append(status,more);body.append(actions);
 if(r.link&&/^https?:\/\//i.test(r.link)){const link=node('a','Открыть ссылку ↗','book-link');link.href=r.link;link.target='_blank';link.rel='noopener noreferrer';body.append(link)}
 card.append(cover,body);return card;
}
function renderBooks(){
 const shelves=bookShelves(),owner=$('booksOwner'),content=$('booksContent'),library=booksView==='library';owner.replaceChildren();content.replaceChildren();
 $('booksTitle').textContent=library?'Личная библиотека':'Книги';$('booksSubtitle').textContent=library?'Купленные книги':'Наши списки для чтения';
 $('booksBack').textContent=library?'‹ Книги':'‹ Все списки';$('addBook').hidden=library;
 if(!shelves.length){content.append(node('p','Списки книг появятся после загрузки вишлистов.','books-empty'));$('addBook').disabled=true;return}
 $('addBook').disabled=false;if(!shelves.some(c=>Number(c.wishlist_owner)===Number(booksSelectedOwner)))booksSelectedOwner=Number(shelves[0].wishlist_owner);
 const shelf=shelves.find(c=>Number(c.wishlist_owner)===Number(booksSelectedOwner)),own=Number(shelf.wishlist_owner)===Number(state.uid);
 const switchOwner=btn('',()=>{const index=shelves.indexOf(shelf);booksSelectedOwner=Number(shelves[(index+1)%shelves.length].wishlist_owner);renderBooks()},'secondary books-owner');
 switchOwner.type='button';switchOwner.setAttribute('aria-label','Чей список: '+(own?person(state.uid):person(shelf.wishlist_owner))+'. Переключить');
 const firstName=person(shelf.wishlist_owner).trim().split(/\s+/).at(-1);
 switchOwner.append(psAvatar(shelf.wishlist_owner),node('span',own?firstName||'Матвей':firstName||'Алёна','books-owner-name'),node('span','⇄','books-owner-swap'));owner.append(switchOwner);
 const filtered=booksInShelf(shelf).filter(r=>!!r.done===library).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||sortRecords(a,b));
 const section=node('section',undefined,'book-group'),head=node('div',undefined,'book-group-head');head.append(node('h3',library?'Купленные книги':'Хотим купить'),node('span',String(filtered.length)));section.append(head);
 if(filtered.length)section.append(...filtered.map(bookCard));else section.append(node('p',library?'Купленные книги появятся здесь.':'Пока нет книг в планах.','books-empty'));content.append(section);
 if(!library){const link=btn('',()=>{booksView='library';renderBooks()},'secondary books-library-link');link.append(node('span','Личная библиотека'),node('span','›','books-library-chevron'));content.append(link)}
}
$('booksBack').onclick=()=>{if(booksView==='library'){booksView='wanted';renderBooks()}else go('home')};
$('addBook').onclick=()=>{const shelf=bookShelves().find(c=>Number(c.wishlist_owner)===Number(booksSelectedOwner));if(!shelf){showMessage('Список книг пока недоступен.');return}$('bookForm').reset();$('bookDialog').showModal();$('bookForm').elements.title.focus()};
$('closeBookDialog').onclick=()=>$('bookDialog').close();
$('bookForm').onsubmit=async e=>{
 e.preventDefault();const form=e.currentTarget,fields=form.elements,shelf=bookShelves().find(c=>Number(c.wishlist_owner)===Number(booksSelectedOwner));if(!shelf){showMessage('Список книг пока недоступен.');return}
 const submit=form.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;
 const data={category:shelf.id,title:fields.title.value.trim(),notes:'',link:fields.link.value.trim(),due:null,reminder:null,private:false,done:fields.status.value==='bought',assignee:'both',priority:'normal',price:fields.price.value===''?null:Number(fields.price.value),photo:null,pinned:false,repeat_rule:'none',subcategory:fields.author.value.trim(),tags:[BOOK_TAG],checklist:[],version:0,request_id:crypto.randomUUID()};
 editing=null;try{if(await saveEditor(data)){$('bookDialog').close();form.reset();renderBooks()}else showMessage($('error').textContent)}finally{submit.disabled=false}
};
if ('serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
let pwaPollingStarted=false;
function launchPlanner(){if(!authorized())return;refresh();if(!pwaPollingStarted){pwaPollingStarted=true;setInterval(()=>{if(!authorized())return;refreshPlansDay();if(canPoll())void pollChanges()},SYNC_INTERVAL_MS)}}
if(standalone)standalone.start(launchPlanner,clearPwaLocal,{exists:async uid=>!!(await vaultAccess("readonly",uid)),open:offerVaultUnlock,save:persistVault,sync:retryPending});else if(tg?.initData)launchPlanner();else{error('Откройте Cat’s planner кнопкой в Telegram.');if(!navigator.onLine&&localUid())void offerVaultUnlock();}
