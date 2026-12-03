(() => {
  function paint(host,c) {
    host.replaceChildren(); if(!c?.enabled||!c.messages.length)return ()=>{};
    const bar=document.createElement('div'); host.append(bar); bar.setAttribute('aria-label','Annonces');
    Object.assign(bar.style,{overflow:'hidden',display:'flex',alignItems:'center',minHeight:`${c.height}px`,background:c.bg,color:c.fg,border:`${c.borderWidth}px solid ${c.border}`,borderRadius:`${c.radius}px`,fontSize:`${c.size}px`,fontWeight:c.weight,fontFamily:({system:'system-ui',serif:'serif',mono:'monospace'})[c.font]});
    let i=0,timer,animation,paused=false;
    function step(){const m=c.messages[i++%c.messages.length];const line=document.createElement(m.link?'a':'span');
      if(m.link)line.href=m.link; Object.assign(line.style,{display:'inline-flex',flex:'none',alignItems:'center',whiteSpace:'nowrap',paddingInline:`${c.gap}px`,color:m.color||c.fg});
      if(m.image){const img=document.createElement('img');img.src=m.image;img.alt='';img.style.height='1em';line.append(img);}
      line.append(document.createTextNode(` ${m.icon||''} ${m.message}`));bar.replaceChildren(line);
      const reduced=c.reduced&&matchMedia('(prefers-reduced-motion: reduce)').matches;
      let ms=(m.duration||c.interval)*1000;
      if(!reduced&&c.mode==='scroll'){const a=bar.clientWidth,b=line.offsetWidth;ms=Math.max(500,(a+b)/c.speed*1000);const frames=[{transform:`translateX(${a}px)`},{transform:`translateX(${-b}px)`}];animation=line.animate(c.direction==='right'?frames.reverse():frames,ms);}
      else {line.style.whiteSpace='normal';if(!reduced)animation=line.animate([{opacity:0},{opacity:1,offset:.15},{opacity:1,offset:.85},{opacity:0}],ms);}
      timer=setTimeout(step,ms);
    }
    if(c.pause){const pause=()=>{if(paused)return;paused=true;clearTimeout(timer);animation?.pause();};const resume=()=>{if(!paused)return;paused=false;animation?.play();timer=setTimeout(step,c.interval*1000);};bar.onpointerenter=pause;bar.onpointerleave=resume;bar.onpointerdown=e=>{if(e.pointerType==='touch'){if(paused)resume();else pause();}};bar.onfocusin=pause;bar.onfocusout=resume;}
    step();return ()=>{clearTimeout(timer);animation?.cancel();};
  }
  window.renderTicker=paint;
  const host=document.getElementById('public-ticker');if(!host)return;
  let stop,last;
  async function refresh(){try{const res=await fetch('/api/public/ticker',{cache:'no-store'});if(!res.ok)return;const {data}=await res.json();const key=JSON.stringify(data);if(key===last)return;last=key;stop?.();if(data?.position==='top')document.body.prepend(host);else document.body.append(host);stop=paint(host,data);}catch{}}
  refresh();setInterval(refresh,15000);
})();
