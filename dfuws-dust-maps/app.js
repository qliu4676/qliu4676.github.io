// An offline, linked sky viewer. The only required assets live in this directory.
'use strict';
(() => {
const id = k => document.getElementById(k);
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
const node = () => document.createElement('canvas');
const root = document.documentElement;
const labels = {
  PLANCK_E:'Planck', SFD_E:'SFD98', WANG_E:'LAMOST + Gaia XP',
  PLANCK_XP:'Planck · XP calibrated', SFD31:'SFD98 · Rᵥ = 3.1',
  ZG_INT:'Gaia XP · integrated', DF_E:'Dragonfly', DF_A:'Dragonfly'
};
const isDF=k=>k==='DF_E'||k==='DF_A';
const defaults={E:[0,.5], A:[.1,1.1]};
const choices={E:['PLANCK_E','DF_E'], A:['PLANCK_XP','DF_A']};
let field = 'MBM53', unit='E', meta=MBM.fields[field], lo=0, hi=.5;
let quality, stars, focus, pin, nearest=-1, ticket=0, painting=false, colorPending=false;
let zoom=1, cx=meta.w/2, cy=meta.h/2, square=false;
const cache=new Map(), pending=new Map(), onLoad=new Map(), panels=[];
const palettes = {};
for(const [k,v] of Object.entries(MBM.palettes)) palettes[k]=v.match(/.{6}/g).map(code=>'#'+code);
const paletteGradient = k => 'linear-gradient(90deg,'+palettes[k].join(',')+')';
id('starBar').style.background=paletteGradient('xp');

// Lazy local classic scripts work over file:// as well as over HTTP.
window.registerMBM = (key,str) => {const fn=onLoad.get(key); if(fn)fn(str)};
async function decode(key,n,k) {
  if(!('DecompressionStream' in window))throw Error('Use a current browser with built-in deflate support.');
  const encoded = await new Promise((resolve,reject) => {
    const s=document.createElement('script');
    onLoad.set(key,resolve);
    s.src='data/'+key+'.js';
    s.async=true;
    s.onerror=()=>{s.remove();reject(Error('Missing data file for '+key+'. Keep the data folder beside index.html.'))};
    s.onload=()=>{s.remove();reject(Error('Could not read '+key))};
    document.head.appendChild(s);
  });
  const str=atob(encoded), buf=new Uint8Array(str.length);
  for (let i=0;i<buf.length;i++)buf[i]=str.charCodeAt(i);
  const bytes=await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  const data=new Uint16Array(bytes), m=MBM.fields[n];
  if(data.length!==(k==='xp'?5*m.stars:m.w*m.h))throw Error('Unexpected image size in '+key);
  if(k!=='xp'&&k!=='quality'){
    for(let i=0;i<data.length;i+=m.w){
      for(let j=i+1;j<i+m.w;j++)data[j]+=data[j-1];
    }
  }
  return data;
}
async function load(n,k){
  const key=n+'-'+k;
  if(cache.has(key)){
    const map=cache.get(key); cache.delete(key);cache.set(key,map);return map;
  }
  if(!pending.has(key)){
    pending.set(key,decode(key,n,k).then(map=>{
      cache.set(key,map);
      if(cache.size>7)cache.delete(cache.keys().next().value);
      return map;
    }).finally(()=>{onLoad.delete(key);pending.delete(key)}));
  }
  return pending.get(key);
}
function report(err) {
  id('loading').replaceChildren(document.createTextNode(err.message || 'The viewer could not read the selected map.'));
  const button=document.createElement('button');button.textContent='Try again';button.onclick=refresh;
  id('loading').appendChild(button);id('loading').hidden=false;
}
async function refresh(){
  const job=++ticket;
  const keys=choices[unit].slice();
  id('loading').textContent='Loading '+field.replace('MBM','MBM ')+'…';
  id('loading').hidden=false;
  try {
    const [a,b,q,s]=await Promise.all([...keys.map(k=>load(field,k)),load(field,'quality'),
                                        id('stars').checked?load(field,'xp'):null]);
    if(job!==ticket)return;
    panels.forEach((p,i)=>{p.data=[a,b][i];p.key=keys[i]});
    quality=q;stars=s;
    id('loading').hidden=true;
    requestDraw(true);
  }catch(e){if(job===ticket)report(e)}
}
function chooseUnit(next) {
  unit=next;
  id('ebv').setAttribute('aria-pressed',String(unit==='E'));
  id('a550').setAttribute('aria-pressed',String(unit==='A'));
  const opts=MBM.units[unit].filter(k=>!isDF(k)).map(k=>new Option(labels[k],k));
  const select=panels[0].sel;
  select.replaceChildren(...opts);
  select.value=choices[unit][0];
  select.title='Reference map · '+labels[select.value];
  panels[1].title.textContent='Dragonfly';
  panels[1].title.title=unit==='E'?'Planck-anchored Dragonfly reddening':'Dragonfly extinction calibrated to Gaia XP';
  id('starQuantity').innerHTML=unit==='E'?'XP E(B−V)':'XP A<sub>550</sub>';
  id('sEnd').textContent=unit==='E'?'0.5+ mag':'1.2+ mag';
  setLimits(...defaults[unit]);
  refresh();
}
function chooseField(n) {
  field=n;meta=MBM.fields[n];document.title=n.replace('MBM','MBM ')+' · Dragonfly dust maps';
  id('field').value=n;
  id('ridge').hidden=field!=='MBM53';
  quality=null;stars=null;pin=null;focus=null;
  for(const p of panels){p.data=null;p.val.textContent='';p.base.width=1;p.base.height=1}
  fit(false);
  refresh();
}

// The scale is shared among panels. The numeric tick labels invert the stretch.
function transform(x,stretch) {
  switch(stretch) {
    case 'log': return Math.log1p(x*100)/Math.log(101);
    case 'asinh': return Math.asinh(x*8)/Math.asinh(8);
    case 'sqrt': return Math.sqrt(x);
    default: return x;
  }
}
function inverse(x) {
  switch(id('stretch').value) {
    case 'log': return Math.expm1(x*Math.log(101))/100;
    case 'asinh':return Math.sinh(x*Math.asinh(8))/8;
    case 'sqrt':return x*x;
    default:return x;
  }
}
function updateBar(){
  id('colorBar').style.background=paletteGradient(id('palette').value);
  [...id('ticks').children].forEach((el,i)=>{
    el.textContent=(lo+(hi-lo)*inverse((i+1)/4)).toFixed(3);
  });
  const f=x=>x.toFixed(3).replace(/0$/,'');
  id('vmin').value=f(lo);id('vmax').value=f(hi);
}
function setLimits(a,b){
  if(Number.isFinite(a)&&Number.isFinite(b)&&b-a>=.00999){
    lo=Math.round(clamp(a,-1,2.99)*1000)/1000;
    hi=Math.round(clamp(b,lo+.01,3)*1000)/1000;
    requestDraw(true);
  }
  updateBar();
}
function auto(){
  const b=choices[unit].map(k=>meta.bounds[k]);
  setLimits(Math.floor(Math.min(...b.map(x=>x[0]))*100)/100,Math.ceil(Math.max(...b.map(x=>x[1]))*100)/100);
}
function reset(){
  id('stretch').value='linear';id('palette').value='inferno';setLimits(...defaults[unit]);
}
function paint(){
  const colors=palettes[id('palette').value].map(c=>parseInt(c.slice(1),16));
  const stretch=id('stretch').value;
  const table=new Uint8ClampedArray(65536*4), lookup=new Uint32Array(table.buffer);
  for(let i=0;i<table.length/4;i++){
    const c=colors[Math.round(255*transform(clamp((i/MBM.factor-lo)/(hi-lo),0,1),stretch))];
    table[4*i]=c>>16;table[4*i+1]=(c>>8)&255;table[4*i+2]=c&255;table[4*i+3]=255;
  }
  for(const p of panels){
    if(!p.data)continue;
    const c=p.base;
    if(c.width!==meta.w||c.height!==meta.h){c.width=meta.w;c.height=meta.h}
    const ctx=c.getContext('2d',{alpha:false});
    if(!p.image||p.image.width!==meta.w||p.image.height!==meta.h){
      p.image=ctx.createImageData(meta.w,meta.h);
    }
    const pixels=new Uint32Array(p.image.data.buffer);
    for(let i=0;i<p.data.length;i++)pixels[i]=lookup[p.data[i]];
    ctx.putImageData(p.image,0,0);
  }
}
function requestDraw(recolor=false){
  colorPending=colorPending||recolor;
  if(painting)return;
  painting=true;
  requestAnimationFrame(()=>{
    painting=false;
    if(!id('loading').hidden)return;
    if(colorPending){paint();colorPending=false}
    render();
  });
}

function frame(){
  const w=meta.w/zoom, h=(square?meta.w:meta.h)/zoom;
  cx=clamp(cx,w/2,meta.w-w/2);cy=clamp(cy,h/2,meta.h-h/2);
  return {x:cx-w/2,y:cy-h/2,w,h};
}
function degrees(px){
  if(px>=240)return (px/240).toFixed(2)+'°';
  if(px>=4)return (px/4).toFixed(1)+'′';
  return Math.round(px*15)+'″';
}
function fit(center=false){
  square=center&&field==='MBM53';
  zoom=square?meta.w/720:1;
  cx=meta.w/2;cy=meta.h/2;pin=null;focus=null;
  resize();
}
function zoomAt(newZoom,u=.5,v=.5){
  const old=frame();
  if(newZoom<=1.00001){fit();return}
  zoom=clamp(newZoom,1,64);
  const w=meta.w/zoom,h=(square?meta.w:meta.h)/zoom;
  cx=old.x+old.w*u-w*(u-.5);cy=old.y+old.h*v-h*(v-.5);
  frame();requestDraw();
}
function resize(){
  const r=square?1:meta.w/meta.h;
  root.style.setProperty('--ratio',String(r));
  const ww=window.innerWidth, wh=window.innerHeight;
  const remain=ww<900?382:(wh<=820 && ww>=950?282:345);
  const ceiling=ww>670?Math.min(1480,Math.max(560,(wh-remain-(id('stars').checked?30:0))*r*2+16)):740;
  root.style.setProperty('--mapWidth',ceiling+'px');
  root.style.setProperty('--maxWidth',Math.max(965,ceiling)+'px');
  requestDraw();
}
function skyPosition(x,y){
  // Inverse gnomonic projection, top-origin pixel corners and unrotated TAN WCS.
  const d=Math.PI/180, dec0=meta.center[1]*d;
  const xi=-(x-meta.w/2)*d/240, eta=(meta.h/2-y)*d/240;
  const b=Math.cos(dec0)-eta*Math.sin(dec0);
  const ra=(meta.center[0]+Math.atan2(xi,b)/d+360)%360;
  const dec=Math.atan2(Math.sin(dec0)+eta*Math.cos(dec0),Math.hypot(xi,b))/d;
  return [ra,dec];
}
const supportBit=()=>unit==='E'?1:4;
const extrapBit=()=>unit==='E'?2:8;
function inspect() {
  const pointer=pin||focus;
  const b=frame(), x=pointer?pointer.x:cx, y=pointer?pointer.y:cy;
  const u=(x-b.x)/b.w,v=(y-b.y)/b.h;
  const index=clamp(Math.floor(y),0,meta.h-1)*meta.w+clamp(Math.floor(x),0,meta.w-1);
  const [ra,dec]=skyPosition(x,y);
  id('position').textContent=(pin?'Pinned':pointer?'ICRS':'Center')+'  '+ra.toFixed(5)+'°   '+(dec>=0?'+':'')+dec.toFixed(5)+'°';
  id('unpin').hidden=!pin;
  id('plates').classList.toggle('pinned',Boolean(pin));
  id('plates').classList.toggle('active',Boolean(pointer));
  for(const p of panels){
    if(!p.data)continue;
    p.marker.hidden=!(pointer&&u>=0&&u<=1&&v>=0&&v<=1);
    p.marker.style.left=(100*u)+'%';p.marker.style.top=(100*v)+'%';
    p.val.textContent=(p.data[index]/MBM.factor).toFixed(3)+' mag';
  }
  if(quality){
    const q=quality[index];
    const warnings=[];
    if(q&supportBit())warnings.push('Limited support');
    if(q&extrapBit())warnings.push('Outside calibration');
    id('quality').hidden=!id('flag').checked||warnings.length===0;
    id('quality').textContent=warnings.join(' · ');
  }
  nearest=-1;
  if(stars){
    const factor=b.w/panels[0].sky.clientWidth;
    let dist=(8*factor)**2;
    if(pointer)for(let i=0;i<stars.length;i+=5){
      const dd=(stars[i]/32-x)**2+(stars[i+1]/32-y)**2;
      if(dd<dist){dist=dd;nearest=i}
    }
    if(nearest<0){
      id('starRead').textContent=meta.stars.toLocaleString('en-US')+' stars · Hover near a star for its value';
    }else{
      const starLabel=unit==='E'?'E(B−V) = '+(stars[nearest+4]/MBM.factor).toFixed(3):
        'A₅₅₀ = '+(stars[nearest+2]/MBM.factor).toFixed(3)+' ± '+(stars[nearest+3]/MBM.factor).toFixed(3);
      id('starRead').textContent='Nearest star   '+starLabel+' mag  ·  '+(15*Math.sqrt(dist)).toFixed(1)+'″ away';
    }
  }
}

const overlay=node(), flagged=node(), hatch=node();
let hatchSource=null,hatchBits=0,starSource=null,starFrame='';
function prepareOverlay(b,w,h,dpr){
  if(!stars&&!id('flag').checked)return;
  const view=[unit,field,b.x,b.y,b.w,b.h,w,h,dpr].join('/');
  if(stars&&(stars!==starSource||starFrame!==view)){
    // Draw once per view, at the same locations on every panel. The separate
    // stellar color scale follows the active unit.
    overlay.width=w;overlay.height=h;
    const c=overlay.getContext('2d');
    c.globalAlpha=clamp(.74+.10*zoom,.84,1);
    const scale=w/b.w, radius=.84*Math.min(5.5,Math.max(1.02,1.21*(w/dpr/425)**.45)*Math.pow(zoom,.55))*dpr;
    const index=unit==='E'?4:2, upper=unit==='E' ? .5 : 1.2;
    const swatches=Array.from({length:64},()=>new Path2D());
    for(let i=0;i<stars.length;i+=5) {
      const px=stars[i]/32,py=stars[i+1]/32;
      if(px<b.x-1||py<b.y-1||px>b.x+b.w+1||py>b.y+b.h+1)continue;
      const x=(px-b.x)*scale,y=(py-b.y)*h/b.h;
      const path=swatches[clamp(Math.round(stars[i+index]/MBM.factor/upper*63),0,63)];
      path.moveTo(x+radius,y);path.arc(x,y,radius,0,Math.PI*2);
    }
    for(let j=0;j<swatches.length;j++){
      c.fillStyle=palettes.xp[Math.round(j/63*255)];
      c.lineWidth=Math.min(dpr*1.6,radius*.65);c.strokeStyle='#071c32c9';c.stroke(swatches[j]);
      if(zoom>1.8){
        c.lineWidth=Math.min(.85*dpr,radius*.4);c.strokeStyle='#fffef6dc';c.stroke(swatches[j]);
      }
      c.fill(swatches[j]);
    }
    starSource=stars;starFrame=view;
  }
  if(id('flag').checked&&quality){
    const bits=supportBit()|extrapBit();
    if(quality!==hatchSource||bits!==hatchBits){
      flagged.width=meta.w;flagged.height=meta.h;
      const ctx=flagged.getContext('2d');
      const img=ctx.createImageData(meta.w,meta.h);
      for(let i=0;i<quality.length;i++)img.data[4*i+3]=quality[i]&bits?255:0;
      ctx.putImageData(img,0,0);hatchSource=quality;hatchBits=bits;
    }
    hatch.width=w;hatch.height=h;
    const c=hatch.getContext('2d');
    c.imageSmoothingEnabled=false;
    c.drawImage(flagged,b.x,b.y,b.w,b.h,0,0,w,h);
    c.globalCompositeOperation='source-in';c.beginPath();
    for(let x=-h;x<w;x+=5*dpr){c.moveTo(x,0);c.lineTo(x+h,h)}
    c.lineWidth=1.5*dpr;c.strokeStyle='#aefffdd9';c.stroke();
  }
}
function render(){
  const b=frame();
  const dpr=clamp(window.devicePixelRatio || 1,1,2.5);
  const rect=panels[0].sky.getBoundingClientRect();
  const w=Math.round(rect.width*dpr), h=Math.round(rect.height*dpr);
  if(!w||!h)return;
  prepareOverlay(b,w,h,dpr);
  const arcmins=b.w/4;
  const length=[.25,.5,1,2,3,5,10,15,20,30,45,60].filter(v=>v<=arcmins*.21).pop() || .25;
  for(const p of panels){
    if(!p.data)continue;
    const canvas=p.canvas;
    p.sky.classList.toggle('full-view',zoom<=1);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    const c=canvas.getContext('2d',{alpha:false});
    c.imageSmoothingEnabled=w<b.w;
    c.imageSmoothingQuality='high';
    c.drawImage(p.base,b.x,b.y,b.w,b.h,0,0,w,h);
    if(id('flag').checked&&quality&&isDF(p.key))c.drawImage(hatch,0,0);
    if(stars)c.drawImage(overlay,0,0);
    p.bar.style.width=(100*length/arcmins)+'%';
    p.bar.textContent=length<1 ? (length*60)+'″' : length+'′';
  }
  id('span').textContent=degrees(b.w)+' × '+degrees(b.h);
  id('zoom').textContent=String(Math.round(100*zoom)/100)+'×';
  id('less').disabled=zoom<=1;id('more').disabled=zoom>=64;
  id('ridge').setAttribute('aria-pressed',String(square&&Math.abs(b.w-720)<.01&&Math.abs(cx-meta.w/2)<.01&&Math.abs(cy-meta.h/2)<.01));
  inspect();
}

function bindMap(p){
  const box=p.sky, held=new Map();
  let dragged=false, lastPinch=0;
  function local(e){
    const rect=box.getBoundingClientRect();
    return {u:clamp((e.clientX-rect.x)/rect.width,0,1),v:clamp((e.clientY-rect.y)/rect.height,0,1)};
  }
  function position(e){
    const b=frame(),{u,v}=local(e);
    return {x:b.x+u*b.w,y:b.y+v*b.h};
  }
  function distance(){
    const [a,b]=Array.from(held.values());
    return Math.hypot(a.x-b.x,a.y-b.y);
  }
  function hover(e){
    if(!pin){focus=position(e);inspect()}
  }
  box.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    if(!held.size)dragged=false;
    box.setPointerCapture(e.pointerId);
    held.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(held.size===2){lastPinch=distance();dragged=true}
  });
  box.addEventListener('pointermove',e=>{
    const a=held.get(e.pointerId);
    if(!a){hover(e);return}
    const dx=e.clientX-a.x,dy=e.clientY-a.y;
    if(!dragged&&Math.hypot(dx,dy)<3)return;
    dragged=true;box.classList.add('dragging');
    held.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(held.size===2){
      const [m,n]=Array.from(held.values());
      const rect=box.getBoundingClientRect();
      const f=distance();
      if(lastPinch>0)zoomAt(zoom*f/lastPinch,((m.x+n.x)*.5-rect.x)/rect.width,((m.y+n.y)*.5-rect.y)/rect.height);
      lastPinch=f;return;
    }
    const b=frame();
    cx-=dx*b.w/box.clientWidth;cy-=dy*b.h/box.clientHeight;
    frame();focus=null;requestDraw();
  });
  box.addEventListener('pointerup',e=>{
    if(held.has(e.pointerId)&&!dragged){
      if(pin){pin=null;focus=position(e)}
      else {pin=position(e);focus=null}
      inspect();
    }
    held.delete(e.pointerId);if(!held.size)box.classList.remove('dragging');
  });
  box.addEventListener('pointercancel',e=>{held.delete(e.pointerId);box.classList.remove('dragging')});
  box.addEventListener('pointerleave',()=>{focus=null;inspect()});
  box.addEventListener('wheel',e=>{
    e.preventDefault();
    const {u,v}=local(e);
    const delta=clamp(e.deltaY*(e.deltaMode===1?22:1),-360,360);
    zoomAt(zoom*Math.exp(-delta*.0027),u,v);
    if(!pin)focus=position(e);
  },{passive:false});
  box.addEventListener('dblclick',e=>{
    const {u,v}=local(e);pin=null;zoomAt(zoom*2,u,v);hover(e);
  });
  box.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    const b=frame();
    switch(e.key){
      case '+':case '=':zoomAt(zoom*1.5);break;
      case '-':zoomAt(zoom/1.5);break;
      case 'Home':fit();break;
      case 'ArrowLeft':cx-=b.w*.12;break; case 'ArrowRight':cx+=b.w*.12;break;
      case 'ArrowUp':cy-=b.h*.12;break; case 'ArrowDown':cy+=b.h*.12;break;
      case 'Enter':pin=pin?null:{x:cx,y:cy};break;
      default:return;
    }
    e.preventDefault();focus=null;requestDraw();
  });
}
for(let i=0;i<2;i++){
  const el=id('plate').content.firstElementChild.cloneNode(true);
  id('plates').append(el);
  const get=key=>el.querySelector(key);
  const p={sel:get('select'),val:get('.value'),base:node(),canvas:get('canvas'),
           marker:get('.cursor'),bar:get('.ruler'),sky:get('.sky')};
  if(i===1){
    p.title=document.createElement('span');p.title.className='product';
    p.sel.replaceWith(p.title);p.sel=null;
  }
  p.sky.setAttribute('aria-label','Map '+(i+1)+'. Use arrow keys to pan and + or − to zoom.');
  if(p.sel)p.sel.onchange=()=>{
    choices[unit][i]=p.sel.value;p.sel.title='Reference map · '+labels[p.sel.value];
    refresh();
  };
  panels.push(p);bindMap(p);
}
id('field').onchange=e=>chooseField(e.target.value);
id('ebv').onclick=()=>{if(unit!=='E')chooseUnit('E')};
id('a550').onclick=()=>{if(unit!=='A')chooseUnit('A')};
id('stars').onchange=()=>{
  id('starLegend').hidden=!id('stars').checked;
  resize();refresh();
};
id('flag').onchange=()=>requestDraw();
id('unpin').onclick=()=>{focus=null;pin=null;inspect()};
id('fit').onclick=()=>fit();
id('ridge').onclick=()=>fit(id('ridge').getAttribute('aria-pressed')!=='true');
id('less').onclick=()=>zoomAt(zoom/1.5);
id('more').onclick=()=>zoomAt(zoom*1.5);
id('notes').onclick=()=>id('guide').showModal();
id('guide').onclick=e=>{
  if(e.target!==id('guide'))return;
  const r=id('guide').getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)id('guide').close();
};
id('full').hidden=!document.fullscreenEnabled;
id('full').onclick=async()=>{
  if(document.fullscreenElement)await document.exitFullscreen();
  else await root.requestFullscreen();
};
document.addEventListener('fullscreenchange',()=>{
  const text=document.fullscreenElement?'Exit full screen':'Full screen';
  id('full').title=text;id('full').setAttribute('aria-label',text);resize();
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!id('guide').open){pin=null;focus=null;inspect()}});
id('auto').onclick=auto;
id('reset').onclick=reset;
for (const name of ['palette','stretch']) id(name).onchange=()=>{updateBar();requestDraw(true)};
const readLimit=key=>{
  const s=id(key).value.trim().replace(',','.');
  return s?Number(s):NaN;
};
for(const name of ['vmin','vmax']){
  const input=id(name);
  input.onchange=()=>setLimits(readLimit('vmin'),readLimit('vmax'));
  input.onkeydown=e=>{
    if(e.key==='Enter')input.blur();
    if(e.key==='Escape'){updateBar();input.blur()}
    if(e.key==='ArrowUp'||e.key==='ArrowDown'){
      e.preventDefault();
      const step=e.key==='ArrowUp' ? .01 : -.01;
      if(name==='vmin')setLimits(lo+step,hi);
      else setLimits(lo,hi+step);
    }
  };
}
const scale=id('graph');
let adjusting=null;
scale.onpointerdown=e=>{
  if(e.button!==0)return;
  scale.setPointerCapture(e.pointerId);
  adjusting={x:e.clientX,y:e.clientY,mid:(lo+hi)/2,width:hi-lo};
};
scale.onpointermove=e=>{
  if(!adjusting)return;
  const dx=(e.clientX-adjusting.x)/scale.clientWidth;
  const width=clamp(adjusting.width*Math.exp((e.clientY-adjusting.y)/115),.012,2.9);
  const mid=clamp(adjusting.mid+dx*adjusting.width,-1+width/2,3-width/2);
  setLimits(mid-width*.5,mid+width*.5);
};
scale.onpointercancel=scale.onpointerup=()=>{adjusting=null};
scale.ondblclick=reset;
window.addEventListener('resize',resize);
new ResizeObserver(()=>requestDraw()).observe(panels[0].sky);
if(!window.DecompressionStream){report(Error('Please use a modern browser with deflate support.'));return}
id('stars').checked=false;id('flag').checked=false;
id('field').value=field;id('palette').value='inferno';id('stretch').value='linear';
resize();chooseUnit('E');
})();
