// Coordinates belong to the image itself. The preview's letterbox is never selectable.
export function openFeedback(project,version,title) {
  const dialog=document.createElement('dialog');
  dialog.className='confirm-dialog feedback-dialog';
  dialog.setAttribute('aria-labelledby','fb-title');
  dialog.innerHTML=`<form>
    <header class="confirm-dialog-header"><h2 id="fb-title">圈选反馈</h2><button type="button" class="confirm-dialog-close" aria-label="关闭弹窗">×</button></header>
    <div class="confirm-dialog-body">
      <div class="fb-preview"><div class="fb-surface" hidden><img draggable="false" alt="当前工程画面"><div class="fb-box" hidden></div></div><span class="fb-loading">正在读取画面…</span></div>
      <div class="fb-time"><input type="range" min="0" step=".01" aria-label="时间轴"><label><input type="number" step=".001" min="0" aria-label="定位秒数"> 秒</label><button type="button" class="open-project fb-seek">定位</button></div>
      <p class="fb-tip" role="status"></p>
      <textarea maxlength="500" rows="2" placeholder="例如，把这里的字幕上移一点" aria-label="修改意见"></textarea>
      <details hidden><summary></summary><div class="fb-items"></div></details>
    </div>
    <footer class="confirm-dialog-footer"><button type="button" class="open-project fb-reset">重新圈选</button><button class="open-project confirm-dialog-primary" disabled>保存反馈</button></footer>
  </form>`;
  const $=selector=>dialog.querySelector(selector);
  const surface=$('.fb-surface'), image=$('img'), mark=$('.fb-box'), tip=$('.fb-tip');
  const slider=$('[type=range]'), seconds=$('[type=number]'), note=$('textarea'), save=$('.confirm-dialog-primary');
  const query=new URLSearchParams({project:project.id,version:version.id});
  let frame,box,start,busy=false,viewing=false;
  const controller=new AbortController();
  $('h2').textContent='圈选反馈 · '+title;
  document.body.append(dialog);
  dialog.addEventListener('close',()=>{controller.abort();dialog.remove()},{once:true});
  $('.confirm-dialog-close').onclick=()=>dialog.close();
  dialog.showModal();
  async function request(action,extra={}) {
    const response=await fetch('/api/frame-feedback?'+query,{method:'POST',headers:{'Content-Type':'application/json'},
      signal:controller.signal,body:JSON.stringify({action,...extra})});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'读取反馈失败');
    return data;
  }
  function controls() {
    save.disabled=busy||viewing||!frame||!box||!note.value.trim()||seconds.valueAsNumber!==frame.time;
    note.disabled=busy||viewing;
    for(const el of dialog.querySelectorAll('.fb-time input,.fb-time button,.fb-reset,.fb-items button'))el.disabled=busy;
    $('.fb-loading').hidden=!busy||!surface.hidden;
  }
  function draw(value) {
    box=value;
    mark.hidden=!box;
    if(box)Object.assign(mark.style,{left:box.x*100+'%',top:box.y*100+'%',width:box.w*100+'%',height:box.h*100+'%'});
    controls();
  }
  function changed() {
    if(start||busy)return;
    draw(null);
    tip.textContent='点击定位，读取当前时间的画面';
  }
  function point(event) {
    const r=image.getBoundingClientRect();
    const unit=v=>Math.max(0,Math.min(1,v));
    return {x:unit((event.clientX-r.left)/r.width),y:unit((event.clientY-r.top)/r.height)};
  }
  surface.onpointerdown=e=>{
    if(!frame||busy||viewing||seconds.valueAsNumber!==frame.time||!e.isPrimary||e.button!==0)return;
    e.preventDefault();
    surface.setPointerCapture(e.pointerId);
    start=point(e);
    draw(null);
  };
  surface.onpointermove=e=>{
    if(!start||!e.isPrimary)return;
    const p=point(e);
    draw({x:Math.min(start.x,p.x),y:Math.min(start.y,p.y),w:Math.abs(p.x-start.x),h:Math.abs(p.y-start.y)});
  };
  surface.onpointerup=e=>{
    if(!start||!e.isPrimary)return;
    surface.onpointermove(e);
    start=null;
    if(box.w<.005||box.h<.005) {
      const {x,y}=point(e);
      draw({x:Math.max(0,Math.min(.84,x-.08)),y:Math.max(0,Math.min(.9,y-.05)),w:.16,h:.1});
    }
    tip.textContent='已圈选 · 可重新拖动画框或填写修改意见';
  };
  surface.onpointercancel=()=>{start=null;draw(null)};
  note.oninput=controls;
  async function show(item=null) {
    if(busy||!dialog.open)return;
    const time=seconds.valueAsNumber;
    if(!item&&(!Number.isFinite(time)||time<0||time>+seconds.max)){tip.textContent='请填写有效的片内时间';return;}
    busy=true;
    frame=null;
    start=null;
    surface.hidden=true;
    draw(null);
    tip.textContent='';
    if(viewing||item)note.value='';
    viewing=!!item;
    try {
      const data=item?await request('view',{id:item.id}):await request('frame',{time});
      image.src='data:image/jpeg;base64,'+data.image;
      await image.decode();
      frame=item?data.item:data;
      if(!item) {
        slider.max=String(Math.max(0,frame.duration-.01));
        seconds.max=String(Math.max(0,frame.duration-.001));
      }
      slider.value=seconds.value=String(frame.time);
      surface.hidden=false;
      if(item) {
        note.value=item.note;
        draw(item.box);
        tip.textContent=(item.stale?'旧版截图':'已保存的截图')+' · 点击定位可返回当前工程';
      } else tip.textContent='拖动框选或点一下画面，填写修改意见';
    } catch(e) {tip.textContent=e.message;}
    finally {busy=false;controls();}
  }
  async function list() {
    const {items}=await request('list');
    $('details').hidden=!items.length;
    $('summary').textContent='已保存的反馈（'+items.length+'）';
    $('.fb-items').replaceChildren();
    for(const item of items) {
      const button=document.createElement('button');
      button.type='button';
      button.className='open-project';
      button.textContent=(item.round?'客户第 '+item.round+' 版 · ':'')+item.time.toFixed(2)+' 秒 · '+(item.stale?'旧版 · ':'')+(item.status==='resolved'?'已处理':'待处理')+' · '+item.note;
      button.onclick=()=>show(item);
      $('.fb-items').append(button);
    }
    controls();
  }
  slider.max=seconds.max=String(Math.max(.001,(version.expectedDuration||1)-.01));
  slider.value=seconds.value='0';
  slider.oninput=()=>{seconds.value=slider.value;changed()};
  slider.onchange=()=>show();
  seconds.oninput=()=>{slider.value=seconds.value;changed()};
  seconds.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void show()}};
  $('.fb-seek').onclick=()=>show();
  $('.fb-reset').onclick=()=>{if(viewing)return show();draw(null);tip.textContent='请在画面上重新框选'};
  $('form').onsubmit=async e=>{
    e.preventDefault();
    if(save.disabled)return;
    busy=true;controls();
    try {
      const {item}=await request('save',{box,token:frame.token,note:note.value});
      viewing=true;
      tip.textContent='反馈已保存 · '+item.time.toFixed(2)+' 秒';
      await list();
    }catch(err){tip.textContent=err.message;}
    finally{busy=false;controls();}
  };
  void list().catch(e=>{tip.textContent=e.message});
  void show();
}
