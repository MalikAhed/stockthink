// Scrub the hero and hook with the same animation frame, independent of WebGL.
(function(){
  const heroSec=document.getElementById('heroSec');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let previous;
  function updateHero(){
    document.body.classList.toggle('scrolled', scrollY > 40);
    if(!heroSec) return;
    const p=reduced.matches ? 0 : Math.max(0, Math.min(1, scrollY / (innerHeight * 0.85)));
    if (p === previous) return;
    previous = p;
    heroSec.style.setProperty('--exit', p);
    const wm=document.querySelector('.wordmark'), tg=document.getElementById('tagline');
    const ease=p*p*(3-2*p);
    if(wm){ wm.style.opacity=(1-ease); wm.style.transform=`translateY(${-ease*55}px)`; }
    // The tagline is centered via translateX(-50%) in CSS. Keep that in the inline transform too,
    // otherwise scrolling replaces the transform and the tagline jumps to the right.
    if(tg){ const t=Math.min(1,p/0.6); tg.style.opacity=(1-t*t*(3-2*t)); tg.style.transform=`translateX(-50%) translateY(${-ease*40}px)`; }
  }
  // ---- the "Stockfish that talks." -> "talks?" scroll morph (data-step 6) ----
  let hookQPopped=false;
  function updateHook(){
    const sec=document.getElementById('hookSec'), title=document.getElementById('hookTitle');
    if(!sec||!title) return;
    if(matchMedia('(prefers-reduced-motion:reduce)').matches){ return; }
    const r=sec.getBoundingClientRect();
    const track=Math.max(1, r.height-window.innerHeight);
    const p=Math.max(0, Math.min(1, (-r.top)/track));     // 0 at section top, 1 at section bottom
    const m=Math.min(1, p/0.6), ease=m*m*(3-2*m);          // morph completes by 60% of the track
    title.style.transform=`translateY(${(1-ease)*16}vh) scale(${0.62+ease*0.38})`;
    title.style.opacity=String(0.85+ease*0.15);
    const dot=document.getElementById('hookDot'), q=document.getElementById('hookQ'),
          sub=document.getElementById('hookSub'), kick=document.getElementById('hookKick');
    if(!hookQPopped && p>=0.62){ hookQPopped=true; dot&&dot.classList.add('gone'); q&&q.classList.add('pop');
      sub&&sub.classList.add('in'); kick&&kick.classList.add('in'); }
    else if(hookQPopped && p<0.55){ hookQPopped=false; dot&&dot.classList.remove('gone'); q&&q.classList.remove('pop');
      sub&&sub.classList.remove('in'); kick&&kick.classList.remove('in'); }
  }
  // one rAF-throttled scroll handler for both the hero exit and the hook morph
  let scrollTick=false;
  function onScroll(){ if(scrollTick) return; scrollTick=true;
    requestAnimationFrame(()=>{ updateHero(); updateHook(); scrollTick=false; }); }
  addEventListener('scroll', onScroll, {passive:true});
  addEventListener('resize', ()=>{ updateHero(); updateHook(); });
  reduced.addEventListener('change', onScroll);
  updateHero(); updateHook();
})();
