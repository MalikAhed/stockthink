import { Reel, DemoPlayer } from './scrub.js';
import { pieceClass } from './demo-pieces.js';

(function(){
  document.body.classList.add('demos-ready');
  const sections=[...document.querySelectorAll('.s1sec')];
  const badges=import.meta.env.BASE_URL + 'badges/';
  const rail=document.getElementById('s1rail');
  const railDots=rail?[...rail.querySelectorAll('.dot')]:[];
  const $=id=>document.getElementById(id);
  const PGN='1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nf6 5.Qd3 e5 6.dxe5';
  /* =================== STEP 1: "Get your game ready" combined demo ===================
     paste a PGN -> the disabled Analyze button lights up -> cursor clicks ->
     progress bar + live quips -> "Game analysed". */
  // Step-1 "get your game ready" demo runs on a Reel for frame-seeking.
  const reel1 = new Reel({ name: 'step 1 · get ready', loop: true, endHold: 2200 });
  const at1 = (ms, fn, label) => reel1.at(ms, fn, label);
  const ev1 = (ms, fn) => reel1.every(ms, fn);
  function resetGetReady(){
    const typed=$('pgnTyped'); if(typed){ typed.textContent=''; typed.classList.remove('flash'); }
    const menu=$('ctxMenu'); if(menu) menu.classList.remove('show');
    const paste=$('ctxPaste'); if(paste) paste.classList.remove('hot');
    const pc=$('pasteCursor'); if(pc){ pc.style.transition='none'; pc.style.opacity='0'; pc.classList.remove('clicking'); }
    const fc=$('fakeCursor'); if(fc){ fc.style.transition='none'; fc.style.opacity='0'; fc.classList.remove('clicking'); }
    const btn=$('anBtn'); if(btn){ btn.classList.remove('lit','press','done'); btn.disabled=true; }
    const lbl=$('anLabel'); if(lbl) lbl.textContent='Analyze game';
    $('progWrap')?.classList.remove('show');
    const pf=$('progFill'); if(pf) pf.style.width='0%';
    const pp=$('progPct'); if(pp) pp.textContent='0%';
    const pt=$('progText'); if(pt) pt.textContent='Starting engines\u2026';
    const pq=$('progQuip'); if(pq) pq.textContent='';
    $('progBadge')?.classList.remove('show');
    document.getElementById('titleReady')?.classList.remove('lit');
  }
  function playGetReadyBuild(){
    reel1.cue(880,'paste menu'); reel1.cue(2060,'PGN pasted'); reel1.cue(2680,'Analyze lit'); reel1.cue(3920,'analysing'); reel1.cue(4180,'progress bar');
    const box=$('pgnBox'), cur=$('pasteCursor'), menu=$('ctxMenu'), paste=$('ctxPaste'), typed=$('pgnTyped');
    if(!box||!cur||!menu||!paste||!typed) return;
    const bw=box.clientWidth, bh=box.clientHeight;
    const menuX=Math.max(6,Math.min(bw*.42,bw-menu.offsetWidth-8));
    cur.style.left=(bw*0.7)+'px'; cur.style.top=(bh+50)+'px';
    at1(200,()=>{ cur.style.transition='left .55s cubic-bezier(.3,.7,.3,1),top .55s cubic-bezier(.3,.7,.3,1),opacity .25s';
      cur.style.opacity='1'; cur.style.left=(bw*0.42)+'px'; cur.style.top=(bh*0.5)+'px'; });
    at1(880,()=>{ cur.classList.add('clicking'); menu.style.left=menuX+'px'; menu.style.top=(bh*0.5)+'px'; menu.classList.add('show'); });
    at1(1030,()=>cur.classList.remove('clicking'));
    at1(1300,()=>{ const br=box.getBoundingClientRect(), pr=paste.getBoundingClientRect();
      cur.style.left=((pr.left-br.left)+pr.width*0.5)+'px'; cur.style.top=((pr.top-br.top)+pr.height*0.5)+'px'; });
    at1(1720,()=>paste.classList.add('hot'));
    at1(1920,()=>cur.classList.add('clicking'));
    at1(2060,()=>{ cur.classList.remove('clicking'); menu.classList.remove('show');
      typed.textContent=PGN; void typed.offsetWidth; typed.classList.add('flash'); });
    at1(2380,()=>{ cur.style.opacity='0'; });
    // the analyse button lights up now that a game is in
    at1(2680,()=>{ const btn=$('anBtn'); if(btn){ btn.disabled=false; btn.classList.add('lit'); } });
    // fake cursor flies to the button and clicks it
    at1(3120,()=>{ const btn=$('anBtn'), fc=$('fakeCursor'); if(!btn||!fc) return;
      const br=btn.getBoundingClientRect();
      fc.style.transition='none'; fc.style.left=(br.width*0.5+46)+'px'; fc.style.top=(br.height+58)+'px'; fc.style.opacity='0'; void fc.offsetWidth;
      fc.style.transition='left .55s cubic-bezier(.3,.7,.3,1),top .55s cubic-bezier(.3,.7,.3,1),opacity .3s';
      fc.style.opacity='1'; fc.style.left=(br.width*0.5-6)+'px'; fc.style.top=(br.height*0.5)+'px'; });
    at1(3760,()=>{ $('anBtn')?.classList.add('press'); $('fakeCursor')?.classList.add('clicking'); });
    at1(3920,()=>{ $('anBtn')?.classList.remove('press'); $('fakeCursor')?.classList.remove('clicking');
      const lbl=$('anLabel'); if(lbl) lbl.textContent='Analyzing\u2026';
      $('progWrap')?.classList.add('show'); at1(240,runProgress); });
    at1(4260,()=>{ const cursor=$('fakeCursor'); if(cursor) cursor.style.opacity='0'; });
  }
  reel1.load(playGetReadyBuild, resetGetReady);
  const QUIPS=['Stockfish 18 is crunching every position\u2026','Checking captures, checks and threats first\u2026',
    'Grading each move, from book to blunder\u2026','Measuring how the win chances swing\u2026',
    'No servers \u2014 your machine does all the work\u2026','Hunting for brilliancies and missed wins\u2026'];
  function runProgress(){
    const fill=$('progFill'), pct=$('progPct'), txt=$('progText'), quip=$('progQuip');
    if(!fill) return;
    const TOTAL=12; let qi=0;
    const showQuip=()=>{ if(!quip) return; quip.classList.add('q-out');
      at1(150,()=>{ quip.textContent=QUIPS[qi%QUIPS.length]; qi++; quip.classList.remove('q-out'); }); };
    showQuip();
    const quipH=ev1(950,showQuip);
    const DUR=2400, t0=reel1.time();   // drive the bar off the reel clock so it seeks frame-by-frame
    const barH=ev1(16,()=>{
      const p=Math.min(1,(reel1.time()-t0)/DUR);
      const e=p<0.5?4*p*p*p:1-Math.pow(-2*p+2,3)/2;   // easeInOutCubic
      const v=Math.round(e*100);
      fill.style.width=v+'%'; if(pct) pct.textContent=v+'%';
      if(txt && v<100) txt.textContent='Evaluating position '+Math.min(TOTAL,Math.round(e*TOTAL)+1)+' / '+TOTAL;
      if(p>=1){ barH.cancel(); quipH.cancel(); finishProgress(); }
    });
  }
  function finishProgress(){
    const txt=$('progText'); if(txt) txt.textContent='All 12 positions evaluated.';
    const quip=$('progQuip'); if(quip) quip.textContent='';
    $('progBadge')?.classList.add('show');
    const lbl=$('anLabel'); if(lbl) lbl.textContent='Review ready';
    $('anBtn')?.classList.add('done');
    document.getElementById('titleReady')?.classList.add('lit');
  }

  /* =================== STEP 2: "Connect chess.com" demo ===================
     type a username -> Find games -> player card -> game history -> pick a game. */
  const CC_USER='MalikAhed';
  // Step-2 "connect chess.com" demo runs on a Reel for frame-seeking.
  const reel2 = new Reel({ name: 'step 2 · chess.com', loop: true, endHold: 2200 });
  const at2 = (ms, fn, label) => reel2.at(ms, fn, label);
  const ev2 = (ms, fn) => reel2.every(ms, fn);
  function resetChesscom(){
    const inp=$('ccUser'); if(inp) inp.value='';
    $('ccBox')?.classList.remove('focus');
    const find=$('ccFind'); if(find) find.classList.remove('finding','press');
    const fl=$('ccFindLabel'); if(fl) fl.textContent='Find games';
    const cur=$('ccCursor'); if(cur){ cur.style.transition='none'; cur.style.opacity='0'; cur.classList.remove('clicking'); }
    $('ccPlayerWrap')?.classList.remove('show');
    $('ccListWrap')?.classList.remove('show');
    document.querySelectorAll('#ccList .cc-row').forEach(r=>{ r.classList.remove('hot','sel','loading','ready'); const s=r.querySelector('[data-status]'); if(s) s.innerHTML=''; });
    const ab=$('ccAnalyse'); if(ab){ ab.disabled=true; ab.classList.remove('lit','finding','done','press'); }
    const al=$('ccAnalyseLabel'); if(al) al.textContent='Analyze games';
    const sc=$('ccSelCount'); if(sc) sc.textContent='Select games to analyze';
    document.getElementById('titleConnect')?.classList.remove('lit');
  }
  function playChesscomBuild(){
    const inp=$('ccUser'), box=$('ccBox'), find=$('ccFind'), fl=$('ccFindLabel'), cur=$('ccCursor'), app=$('ccApp');
    if(!inp||!find||!app) return;
    const rel=(el)=>{ const r=el.getBoundingClientRect(), a=app.getBoundingClientRect(); return {l:r.left-a.left,t:r.top-a.top,w:r.width,h:r.height}; };
    at2(300,()=>box?.classList.add('focus'));
    at2(340,()=>{ let k=0; const typeH=ev2(70,()=>{ inp.value=CC_USER.slice(0,++k); if(k===CC_USER.length) typeH.cancel(); }); });
    const tEnd=300+CC_USER.length*70+260;
    reel2.cue(300,'type user'); reel2.cue(tEnd+820,'Finding'); reel2.cue(tEnd+1550,'player card'); reel2.cue(tEnd+2500,'pick games');
    // cursor to Find, click
    at2(tEnd,()=>{ if(!cur) return; const b=rel(find);
      cur.style.transition='none'; cur.style.left=(b.l+b.w*0.5)+'px'; cur.style.top=(b.t+b.h+50)+'px'; cur.style.opacity='0'; void cur.offsetWidth;
      cur.style.transition='left .55s cubic-bezier(.3,.7,.3,1),top .55s cubic-bezier(.3,.7,.3,1),opacity .3s';
      cur.style.opacity='1'; cur.style.left=(b.l+b.w*0.5)+'px'; cur.style.top=(b.t+b.h*0.5)+'px'; });
    at2(tEnd+650,()=>{ find.classList.add('press'); cur?.classList.add('clicking'); });
    at2(tEnd+820,()=>{ find.classList.remove('press'); cur?.classList.remove('clicking');
      box?.classList.remove('focus'); find.classList.add('finding'); if(fl) fl.textContent='Finding\u2026';
      document.getElementById('titleConnect')?.classList.add('lit'); });
    // player card, then game list
    at2(tEnd+1550,()=>{ find.classList.remove('finding'); if(fl) fl.textContent='Find games'; $('ccPlayerWrap')?.classList.add('show'); });
    at2(tEnd+1980,()=>$('ccListWrap')?.classList.add('show'));
    at2(tEnd+2150,()=>{ if(cur) cur.style.opacity='0'; });
    // --- multi-select: tick 3 games, then click "Analyze games" ---
    const rowsEls=()=>document.querySelectorAll('#ccList .cc-row');
    const moveCur=(el,fx,fy)=>{ if(!cur||!el) return; const b=rel(el);
      cur.style.transition='left .42s cubic-bezier(.3,.7,.3,1),top .42s cubic-bezier(.3,.7,.3,1),opacity .25s';
      cur.style.opacity='1'; cur.style.left=(b.l+b.w*fx)+'px'; cur.style.top=(b.t+b.h*fy)+'px'; };
    const PICK=[0,1,2];
    let tt=tEnd+2500;
    PICK.forEach((idx)=>{
      at2(tt,()=>moveCur(rowsEls()[idx],0.045,0.5));        // cursor to the row's checkbox (far left)
      at2(tt+380,()=>cur?.classList.add('clicking'));
      at2(tt+500,()=>{ cur?.classList.remove('clicking');
        rowsEls()[idx]?.classList.add('sel');
        const n=document.querySelectorAll('#ccList .cc-row.sel').length;
        const sc=$('ccSelCount'); if(sc) sc.textContent=n+' game'+(n>1?'s':'')+' selected';
        const ab=$('ccAnalyse'), al=$('ccAnalyseLabel');
        if(ab){ ab.disabled=false; ab.classList.add('lit'); } if(al) al.textContent='Analyze '+n+' game'+(n>1?'s':''); });
      tt+=760;
    });
    // cursor to the Analyze button, click it
    at2(tt,()=>moveCur($('ccAnalyse'),0.5,0.5));
    at2(tt+440,()=>{ $('ccAnalyse')?.classList.add('press'); cur?.classList.add('clicking'); });
    at2(tt+580,()=>{ $('ccAnalyse')?.classList.remove('press'); cur?.classList.remove('clicking');
      $('ccAnalyse')?.classList.add('finding'); const al=$('ccAnalyseLabel'); if(al) al.textContent='Analyzing\u2026';
      if(cur) cur.style.opacity='0'; });
    // Each selected game progresses from waiting to ready.
    PICK.forEach((idx,k)=>{
      at2(tt+800+k*620,()=>rowsEls()[idx]?.classList.add('loading'));
      at2(tt+1560+k*620,()=>{ const r=rowsEls()[idx]; if(r){ r.classList.remove('loading'); r.classList.add('ready'); } });
    });
    at2(tt+1560+PICK.length*620+200,()=>{ $('ccAnalyse')?.classList.remove('finding'); $('ccAnalyse')?.classList.add('done');
      const al=$('ccAnalyseLabel'); if(al) al.textContent='\u2713 3 ready to view'; });
  }
  reel2.load(playChesscomBuild, resetChesscom);
  function sqXY(sq){ const f='abcdefgh'.indexOf(sq[0]), r=parseInt(sq[1],10); return {x:f*12.5, y:(8-r)*12.5}; }
  function placeAt(el,sq){ if(!el) return; const xy=sqXY(sq); el.style.left=xy.x+'%'; el.style.top=xy.y+'%'; }
  // r1qr2k1/pb3ppp/1p6/2pN4/4P3/8/PP1R1PPP/3Q1RK1 w - - 0 18
  // Stockfish 18 Lite, depth 16, MultiPV 2 with searchmoves d1f3 d5e7.
  // 18.Qf3 Bxd5 (+0.21) vs 18.Ne7+ Kh8 19.Nxc8 Rdxc8 (+5.25).
  const POS4={
    a8:'br', c8:'bq', d8:'br', g8:'bk',
    a7:'bp', b7:'bb', f7:'bp', g7:'bp', h7:'bp',
    b6:'bp', c5:'bp',
    d5:'wn', e4:'wp',
    a2:'wp', b2:'wp', f2:'wp', g2:'wp', h2:'wp',
    d2:'wr', d1:'wq', f1:'wr', g1:'wk' };
  function buildBoard4(){
    const b=$('board4'); if(!b) return;
    let h='';
    for(let row=0;row<8;row++) for(let col=0;col<8;col++){
      const c=((row+col)%2)?'#739552':'#ebecd0';
      h+='<div class="rev-sq" style="left:'+(col*12.5)+'%;top:'+(row*12.5)+'%;background:'+c+'"></div>';
    }
    h+='<div class="rev-hi" id="s4HiFrom"></div><div class="rev-hi" id="s4HiTo"></div>'
      +'<div class="s4-greenhi" id="s4Green"></div>'
      +'<div class="s4-forkhi" id="s4ForkK"></div><div class="s4-forkhi" id="s4ForkQ"></div>';
    // File and rank coordinates.
    const FILES='abcdefgh';
    for(let i=0;i<8;i++){
      h+='<span class="rev-coord rev-rank" style="top:'+(i*12.5)+'%;color:'+((i%2)?'#ebecd0':'#739552')+'">'+(8-i)+'</span>';
      h+='<span class="rev-coord rev-file" style="left:'+((i+1)*12.5)+'%;color:'+(((7+i)%2)?'#ebecd0':'#739552')+'">'+FILES[i]+'</span>';
    }
    for(const sq in POS4){ const code=POS4[sq]; const xy=sqXY(sq);
      const idAttr = sq==='d5' ? ' id="s4Knight"' : (sq==='d1' ? ' id="s4Queen"' : (sq==='c8' ? ' id="s4BlackQ"' : (sq==='g8' ? ' id="s4King"' : (sq==='d8' ? ' id="s4BlackR"' : ''))));
      h+='<piece class="rp '+pieceClass(code)+'"'+idAttr+' data-sq="'+sq+'" style="left:'+xy.x+'%;top:'+xy.y+'%"></piece>';
    }
    // best-move badge (pops on the knight's square) + good badge (pops on f3) + the check tag near the king
    const e7=sqXY('e7'), f3=sqXY('f3');
    h+='<div class="rev-sqbadge" id="s4Badge" style="left:'+e7.x+'%;top:'+e7.y+'%"><img src="'+badges+'best.svg" alt=""></div>';
    h+='<div class="rev-sqbadge" id="s4GoodBadge" style="left:'+f3.x+'%;top:'+f3.y+'%"><img src="'+badges+'miss.svg" alt=""></div>';
    h+='<div class="s4-checktag" id="s4Check" style="left:76.5%;top:1.5%">+</div>';
    b.innerHTML=h;
  }
  function s4hi(id,sq,on){ const el=$(id); if(!el) return; if(sq){ const xy=sqXY(sq); el.style.left=xy.x+'%'; el.style.top=xy.y+'%'; } el.classList.toggle('on',on); }
  // move the best-move badge onto a square (left/top are instant — no slide while hidden)
  function s4badgeAt(sq){ const el=$('s4Badge'); if(!el) return; const xy=sqXY(sq); el.style.left=xy.x+'%'; el.style.top=xy.y+'%'; }
  function s4head(icoFile,title,code,moveText){
    const ico=$('s4CardIco'); if(ico) ico.src=badges+icoFile;
    const t=$('s4CardTitle'); if(t) t.textContent=title;
    const mv=$('s4CardMove'); if(mv) mv.innerHTML='<piece class="rev-mv-ico '+pieceClass(code)+'"></piece>'+moveText;
  }
  // One interval per run of ordinary text keeps the seek path independent
  // of the character count. Only new move pills need a CSS transition.
  function s4type(el, tokens, done) {
    if (!el) return;
    el.replaceChildren();
    let index = 0;
    function next() {
      if (index === tokens.length) { done?.(); return; }
      const token = tokens[index++];
      if (typeof token === 'string') {
        const text = document.createTextNode(token.slice(0, 1));
        el.appendChild(text);
        const typing = revReel.every(20, i => {
          if (i + 1 === token.length) {
            typing.cancel();
            next();
          } else text.data = token.slice(0, i + 2);
        });
        return;
      }
      const move = document.createElement('span');
      move.className = 'rev-mv rev-mv-in';
      const icon = document.createElement('piece');
      icon.className = 'rev-mv-ico ' + pieceClass(token.code);
      move.append(icon, token.mv.slice(1));
      el.appendChild(move);
      revReel.at(120, next);
    }
    next();
  }
  const GOOD_TOKENS=[ {mv:'Qf3',code:'wq'}, ' lets the bishop take your knight on d5.' ];
  const BEST_CHECK_TOKENS=[ {mv:'Ne7+',code:'wn'}, ' checks the king and attacks the queen.' ];
  const BEST_CAP_TOKENS=[ 'Now ', {mv:'Nxc8',code:'wn'}, ' wins the queen for a knight.' ];
  // ---- move log (chess-analysis-tab style) ----
  const S4_PC={K:'k',Q:'q',R:'r',B:'b',N:'n'};
  function mlPiece(mv,color){ const m=S4_PC[mv[0]]; return m?('<piece class="ml-pico '+pieceClass(color+m)+'"></piece>'+mv.slice(1)):mv; }
  function s4mlAdd(html,id){ const el=$('s4Movelog'); if(!el) return null;
    const d=document.createElement('div'); d.className='ml-row'; if(id) d.id=id; d.innerHTML=html; el.appendChild(d); el.scrollTop=el.scrollHeight; return d; }
  // Move the cursor relative to the review panel.
  function s4moveCur(targetEl,fx,fy){
    const cur=$('s4Cursor'), panel=document.getElementById('r2Win');
    if(!cur||!panel||!targetEl) return;
    const r=targetEl.getBoundingClientRect(), a=panel.getBoundingClientRect();
    cur.style.transition='left .55s cubic-bezier(.3,.7,.3,1),top .55s cubic-bezier(.3,.7,.3,1),opacity .3s';
    cur.style.opacity='1';
    cur.style.left=(r.left-a.left+r.width*fx)+'px';
    cur.style.top=(r.top-a.top+r.height*fy)+'px';
  }
  // The review follows the played move and then demonstrates the fork.
  const revReel = new Reel({ name: 'review · missed fork', loop: true, endHold: 2600 });
  const at4 = (ms, fn, label) => revReel.at(ms, fn, label);
  function resetBest(){
    if (!$('s4Knight')) buildBoard4();
    for (const id of ['s4Knight','s4Queen','s4BlackQ','s4King','s4BlackR']) {
      const piece = $(id);
      piece.style.opacity = '';
      placeAt(piece, piece.dataset.sq);
    }
    $('board4').querySelectorAll('.on, .show').forEach(el=>el.classList.remove('on','show'));
    s4badgeAt('e7');
    $('s4Movelog').replaceChildren();
    $('s4Score').textContent='White to move';
    s4head('miss.svg','Miss','wq','f3');
    $('s4Comment')?.classList.remove('s4-struck','s4-greyed','s4-fade');
    $('s4Strike')?.classList.remove('sweep');
    $('s4Idle')?.classList.remove('hide');
    $('s4Analysing')?.classList.add('hide');
    const tx=$('s4Text'); if(tx) tx.innerHTML='';
    $('s4Caret')?.classList.remove('on');
    $('s4ShowBtn')?.classList.remove('show','press','gone');
    $('s4CardHead')?.classList.remove('show');
    const cur=$('s4Cursor'); if(cur){ cur.style.transition='none'; cur.style.opacity='0'; cur.classList.remove('clicking'); }
  }
  function playBestBuild(){
    // The played move leaves the knight vulnerable and misses a fork.
    at4(700,()=>{ s4hi('s4HiFrom','d1',true); s4hi('s4HiTo','f3',true); placeAt($('s4Queen'),'f3');
      $('s4Score').textContent='Qf3  +0.21';
      $('s4GoodBadge')?.classList.add('show');               // "good" badge pops top-right of f3
      $('s4CardHead')?.classList.add('show');
      s4mlAdd('<span class="ml-num">18</span><span class="ml-w ml-good">'+mlPiece('Qf3','w')+'<img class="ml-badge" src="'+badges+'miss.svg"></span><span class="ml-b"></span>','s4mlGood');
      $('s4Idle')?.classList.add('hide'); $('s4Analysing')?.classList.remove('hide'); }, 'Qf3 · Miss');
    at4(1800,()=>{ $('s4Analysing')?.classList.add('hide'); $('s4Caret')?.classList.add('on');
      s4type($('s4Text'),GOOD_TOKENS,()=>{ at4(700,()=>{ $('s4Caret')?.classList.remove('on'); $('s4ShowBtn')?.classList.add('show'); }); }); }, 'type · good');
    // ================= 2) cursor → "Show best move" → click → good badge goes, gray strike =======
    at4(4600,()=>{ s4moveCur($('s4ShowBtn'),0.5,0.5); }, '→ Show best');
    at4(5550,()=>{ $('s4ShowBtn')?.classList.add('press'); $('s4Cursor')?.classList.add('clicking'); }, 'click');
    at4(5780,()=>{ $('s4ShowBtn')?.classList.remove('press'); $('s4Cursor')?.classList.remove('clicking');
      const cur=$('s4Cursor'); if(cur) cur.style.opacity='0';
      $('s4ShowBtn')?.classList.add('gone');
      $('s4GoodBadge')?.classList.remove('show');            // good badge disappears on the click
      $('s4Strike')?.classList.add('sweep');                 // gray line sweeps L→R crossing the text
      $('s4Comment')?.classList.add('s4-struck');            // text greys + line-through as the line passes
      $('s4mlGood')?.classList.add('ml-struck');
      s4hi('s4HiFrom',null,false); s4hi('s4HiTo',null,false); }, 'strike + grey');
    at4(6700,()=>{ $('s4Comment')?.classList.add('s4-greyed'); });   // pause to read, then grey out
    at4(7400,()=>{ $('s4Comment')?.classList.add('s4-fade'); });     // …then fade away
    // ================= 3) re-cast the card while still faded, then FADE the best card in ========
    at4(8100,()=>{
      placeAt($('s4Queen'),'d1');
      $('s4Comment')?.classList.remove('s4-struck','s4-greyed');   // keep s4-fade → card stays invisible
      $('s4Strike')?.classList.remove('sweep');
      s4head('best.svg','Best move','wn','e7+');
      const tx=$('s4Text'); if(tx) tx.innerHTML='';
      $('s4Analysing')?.classList.remove('hide');
      at4(80,()=>$('s4Comment')?.classList.remove('s4-fade')); }, 'recast · Best');  // now fade the fresh best card in
    // ================= 4) BEST move: Ne7+ — knight lands e7, best badge pops the moment it lands ====
    at4(9000,()=>{ s4hi('s4HiFrom','d5',true); s4hi('s4HiTo','e7',true); placeAt($('s4Knight'),'e7');
      s4badgeAt('e7'); $('s4Badge')?.classList.add('show');   // best svg appears as the knight lands
      $('s4Check')?.classList.add('on'); s4hi('s4ForkK','g8',true); s4hi('s4ForkQ','c8',true);
      $('s4Score').textContent='Qf3  +0.21  ·  Ne7+  +5.25';
      s4mlAdd('<span class="ml-num">18</span><span class="ml-w ml-best">'+mlPiece('Ne7+','w')+'<img class="ml-badge" src="'+badges+'best.svg"></span><span class="ml-b" id="s4mlBlack"></span>','s4mlBestRow'); }, 'Ne7+ · fork');
    at4(9550,()=>{ $('s4Analysing')?.classList.add('hide'); $('s4Caret')?.classList.add('on');
      s4type($('s4Text'),BEST_CHECK_TOKENS,()=>{
        // ===== whole continuation chained off "typing done" so ordering is guaranteed =====
        // a) the king escapes → the e7 badge goes away the moment the king moves
        at4(1000,()=>{ $('s4Caret')?.classList.remove('on');
          $('s4Badge')?.classList.remove('show');            // svg goes away as the king moves
          placeAt($('s4King'),'h8'); $('s4Check')?.classList.remove('on'); s4hi('s4ForkK',null,false);
          const mb=$('s4mlBlack'); if(mb) mb.innerHTML=mlPiece('Kh8','b'); }, 'Kh8 escape');
        // b) the knight takes the queen → best badge re-pops on c8
        at4(1900,()=>{ s4hi('s4HiFrom','e7',true); s4hi('s4HiTo','c8',true); placeAt($('s4Knight'),'c8');
          const bq=$('s4BlackQ'); if(bq) bq.style.opacity='0';
          $('s4ForkQ')?.classList.remove('on'); s4hi('s4Green','c8',true);
          s4badgeAt('c8'); $('s4Badge')?.classList.add('show');
          s4head('best.svg','Best move','wn','xc8');
          s4mlAdd('<span class="ml-num">19</span><span class="ml-w ml-best">'+mlPiece('Nxc8','w')+'</span><span class="ml-b" id="s4mlBlack2"></span>','s4mlCapRow'); }, 'Nxc8 wins Q');
        // c) the explanation types out
        at4(2500,()=>{ const tx=$('s4Text'); if(tx) tx.innerHTML=''; $('s4Caret')?.classList.add('on');
          s4type($('s4Text'),BEST_CAP_TOKENS,()=>{ at4(300,()=>$('s4Caret')?.classList.remove('on')); }); }, 'type · cap');
        // d) Black replies: Rdxc8 recaptures the knight (best by Black) — badge re-pops for the move
        at4(4400,()=>{ s4hi('s4HiFrom','d8',true); s4hi('s4HiTo','c8',true);
          const kn=$('s4Knight'); if(kn) kn.style.opacity='0';   // knight is captured
          placeAt($('s4BlackR'),'c8'); $('s4Badge')?.classList.remove('show');
          const mb=$('s4mlBlack2'); if(mb){ mb.innerHTML=mlPiece('Rdxc8','b')+'<img class="ml-badge" src="'+badges+'best.svg">'; mb.classList.add('ml-best'); } }, 'Rdxc8 reply');
        at4(4800,()=>{ s4badgeAt('c8'); $('s4Badge')?.classList.add('show'); s4hi('s4HiFrom',null,false); s4hi('s4HiTo',null,false); });
      }); }, 'type · check');
  }
  revReel.load(playBestBuild, resetBest);

  /* =================== HOW IT WORKS — shared abs-board builder =================== */
  function buildAbsBoard(id,pos,opt){
    const b=$(id); if(!b) return; opt=opt||{};
    let h='';
    for(let row=0;row<8;row++) for(let col=0;col<8;col++){ const c=((row+col)%2)?'#739552':'#ebecd0';
      h+='<div class="rev-sq" style="left:'+(col*12.5)+'%;top:'+(row*12.5)+'%;background:'+c+'"></div>'; }
    h+='<div class="rev-hi" id="'+id+'HiA"></div><div class="rev-hi" id="'+id+'HiB"></div><div class="s4-greenhi" id="'+id+'Green"></div>';
    for(const sq in pos){ const code=pos[sq]; const xy=sqXY(sq);
      const idAttr = (opt.markId && sq===opt.markSq) ? ' id="'+opt.markId+'"' : '';
      h+='<piece class="rp '+pieceClass(code)+'"'+idAttr+' data-sq="'+sq+'" style="left:'+xy.x+'%;top:'+xy.y+'%"></piece>'; }
    b.innerHTML=h;
  }

  /* =================== BEAT 1: the engine, in your browser (Stockfish finds Nxf7) ===================
     Fried Liver — engine-verified: Stockfish #1 = Nxf7 (g5f7). We show the search narrowing
     candidate arrows down to that move. No eval, no words — that's pure engine. */
  const POS_ENG={ a8:'br',c8:'bb',d8:'bq',e8:'bk',f8:'bb',h8:'br',
    a7:'bp',b7:'bp',c7:'bp',f7:'bp',g7:'bp',h7:'bp',
    c6:'bn', d5:'bn',e5:'bp',g5:'wn', c4:'wb',
    a2:'wp',b2:'wp',c2:'wp',d2:'wp',f2:'wp',g2:'wp',h2:'wp',
    a1:'wr',b1:'wn',c1:'wb',d1:'wq',e1:'wk',h1:'wr' };
  // Engine demo timeline.
  const engReel = new Reel({ name: 'engine · your browser', loop: true, endHold: 2600 });
  const at7 = (ms, fn, label) => engReel.at(ms, fn, label);
  const ev7 = (ms, fn) => engReel.every(ms, fn);
  function buildEngBoard(){ if (!$('engBoard').firstChild) buildAbsBoard('engBoard',POS_ENG,{}); }
  // The best move is the L-shaped knight hop g5->f7: go UP then point LEFT into f7 (engine-verified Nxf7).
  function engDrawBest(){ const g=$('engArrowG'); if(!g) return;
    const a=sqXY('g5'), b=sqXY('f7'); const x1=a.x+6.25,y1=a.y+6.25,x2=b.x+6.25,y2=b.y+6.25;
    g.innerHTML='<polyline class="eng-arr eng-arr-best" points="'+x1+','+y1+' '+x1+','+y2+' '+x2+','+y2+'" marker-end="url(#engAh)"></polyline>'; }
  // the neural-net "compute" visual — square nodes in the reference topology (teal→green).
  // f = filled green node, else black-outlined node; edges cross like the reference icon.
  function engBuildNet(){ const svg=$('engNetSvg'); if(!svg) return;
    const N=[ {x:15,y:50,s:18,f:false},  // 0 input (big)
              {x:50,y:18,s:13,f:false},  // 1 top
              {x:48,y:40,s:13,f:true},   // 2 mid-upper
              {x:48,y:61,s:13,f:true},   // 3 mid-lower
              {x:50,y:83,s:13,f:false},  // 4 bottom
              {x:85,y:30,s:13,f:true},   // 5 right-upper
              {x:85,y:71,s:13,f:true} ]; // 6 right-lower
    // Stage 1: input → the 4 middle nodes. Stage 2 (after a short pause): the 4 → the 2 right nodes.
    const G1=[[0,1],[0,2],[0,3],[0,4]];
    const G2=[[1,5],[3,5],[2,6],[4,6],[5,6]];
    const STEP=0.13, PAUSE=0.30, g2base=G1.length*STEP+0.70+PAUSE;   // stage-1 finishes, brief pause, then stage 2
    function line(p,delay){ const a=N[p[0]],b=N[p[1]], len=Math.hypot(b.x-a.x,b.y-a.y).toFixed(1);
      return '<line class="enge" x1="'+a.x+'" y1="'+a.y+'" x2="'+b.x+'" y2="'+b.y+'" '
        +'style="stroke-dasharray:'+len+';stroke-dashoffset:'+len+';animation-delay:'+delay.toFixed(2)+'s"></line>'; }
    let e='';
    G1.forEach((p,i)=>e+=line(p, i*STEP));
    G2.forEach((p,i)=>e+=line(p, g2base + i*STEP));
    let r=''; N.forEach((n)=>{ const x=(n.x-n.s/2).toFixed(1),y=(n.y-n.s/2).toFixed(1);
      r+='<rect class="engn '+(n.f?'engn-f':'engn-o')+'" x="'+x+'" y="'+y+'" width="'+n.s+'" height="'+n.s+'" rx="2.6"></rect>'; });
    svg.innerHTML=e+r; }
  // short, engine-true line about the move (Nxf7 hits both the queen on d8 and rook on h8)
  const ENG_EXPL='Nxf7 forks queen and rook. After Kxf7, Qf3+ also attacks the d5 knight.';
  function engTypeExpl(){ const sk=$('engSkel'), tx=$('engExpText'); if(!tx) return;
    if(sk) sk.style.display='none'; tx.style.display='block'; tx.classList.remove('done'); let c=0;
    const h=ev7(28,()=>{ if(c<=ENG_EXPL.length){ tx.textContent=ENG_EXPL.slice(0,c); c++; }
      else { h.cancel(); tx.classList.add('done'); } }); }
  // Recorded consecutive depths from the bundled Stockfish 18 Lite engine.
  // position startpos moves e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5
  // go depth 16. Replay at a readable pace without loading Wasm on the landing page.
  const searchNodes=[59,115,154,435,1261,1939,3572,3815,4150,4688,8480,17823,87221,137744,279698,534230];
  const searchCp=[-31,-31,-31,-23,-22,-20,-18,-18,16,54,81,114,103,108,102,94];
  function engRunDepth(){
    const h=ev7(160,i=>{
      $('engDepth').textContent=i+1;
      $('engNodes').textContent=searchNodes[i].toLocaleString('en-US');
      const points=searchCp.slice(0,i+1).map((cp,j)=> [j*200/15,41-cp*.3].join(',')).join(' ');
      $('engGraphLine').setAttribute('points', points);
      $('engGraphArea').setAttribute('points', points+' '+i*200/15+',56 0,56');
      if(i===searchNodes.length-1) h.cancel();
    });
  }
  function resetEngine(){ buildEngBoard();
    $('engGraphLine').setAttribute('points','');
    $('engGraphArea').setAttribute('points','');
    $('engScan')?.classList.remove('run'); $('engBoard')?.classList.remove('out');
    $('engNet')?.classList.remove('show','result'); const ns=$('engNetSvg'); if(ns) ns.innerHTML='';
    const ec=$('engCalc'); if(ec){ ec.textContent='Calculating…'; ec.classList.remove('swap'); }
    const sk=$('engSkel'); if(sk) sk.style.display=''; const tx=$('engExpText'); if(tx){ tx.style.display='none'; tx.textContent=''; tx.classList.remove('done'); }
    $('engHud')?.classList.remove('show'); $('engArrows')?.classList.remove('show'); $('engBest')?.classList.remove('show'); $('engCardHead')?.classList.remove('show');
    const g=$('engArrowG'); if(g) g.innerHTML=''; const de=$('engDepth'); if(de) de.textContent='0'; const ne=$('engNodes'); if(ne) ne.textContent='0'; }
  // The cinematic body — registered on engReel (build); resetEngine is its reset hook.
  function engBuild(){
    at7(500,()=>$('engScan')?.classList.add('run'), 'scan');            // scan sweeps the board
    at7(2500,()=>{ $('engScan')?.classList.remove('run'); $('engBoard')?.classList.add('out'); }, 'board → compute');  // board shrinks + fades
    at7(2950,()=>{ engBuildNet(); $('engNet')?.classList.add('show');   // edges draw in two ramped stages
      $('engHud')?.classList.add('show'); engRunDepth(); }, 'neural net');
    at7(4250,()=>{ const ec=$('engCalc'); if(!ec) return;               // stage 2 begins → swap the loader word
      ec.classList.add('swap'); at7(260,()=>{ ec.textContent='Processing…'; ec.classList.remove('swap'); }); }, 'processing');
    at7(5800,()=>{ $('engNet')?.classList.add('result'); $('engHud')?.classList.remove('show'); }, 'result · Nxf7'); // net + word fade → Nxf7 pops
    at7(7100,()=>$('engNet')?.classList.remove('show'));               // the white panel (with result) fades out
    at7(7450,()=>$('engBoard')?.classList.remove('out'), 'board returns');  // board returns
    at7(8000,()=>{ engDrawBest(); $('engArrows')?.classList.add('show'); $('engBest')?.classList.add('show'); $('engCardHead')?.classList.add('show'); }, 'best move'); // best on the board + card header
    at7(8250,()=>{ const sk=$('engSkel'); if(sk) sk.style.display='none'; });   // skeleton clears just before the text types
    at7(8400,()=>engTypeExpl(), 'explanation');                         // short explanation types out
  }
  engReel.load(engBuild, resetEngine);
  // ----- REVEAL / OUTRO: trigger earlier so content animates while still on screen -----
  const revealIO=new IntersectionObserver((entries)=>{
    entries.forEach(e=>{
      if(e.isIntersecting){
        e.target.classList.add('in-view'); e.target.classList.remove('exit-up');
        const si=sections.indexOf(e.target);   // light the dot by section ORDER (robust to merged/removed steps)
        railDots.forEach((d,i)=>d.classList.toggle('on', i===si));
      } else {
        const goingUp=e.boundingClientRect.top<0;
        e.target.classList.remove('in-view');
        if(goingUp) e.target.classList.add('exit-up'); else e.target.classList.remove('exit-up');
      }
    });
  },{ threshold:0, rootMargin:'-8% 0px -20% 0px' });
  sections.forEach(s=>revealIO.observe(s));

  // show rail only while within the §1 sections
  const visible = new Set();
  const railIO=new IntersectionObserver((entries)=>{
    for (const e of entries) {
      if (e.isIntersecting) visible.add(e.target); else visible.delete(e.target);
    }
    if(rail) rail.classList.toggle('show', visible.size > 0);
  },{threshold:0.1});
  sections.forEach(s=>railIO.observe(s));

  // A demo is visible independently of its heading on small screens.
  // Pausing keeps the user's place when they scroll back to a move.
  const demos = [
    ['getReady', reel1, 'Paste a game', 'Paste PGN notation and select Analyze game to review each position.'],
    ['ccApp', reel2, 'Import games from Chess.com', 'Search for a username, select public games, then analyze the selection.'],
    ['r2Win', revReel, 'Review a missed knight fork', 'Qf3 allows Bxd5. Ne7+ checks the king and attacks the queen. After Kh8, Nxc8 wins the queen for a knight.'],
    ['engWin', engReel, 'Follow the Stockfish search', ENG_EXPL],
  ];
  for (const [id, reel, label, description] of demos) {
    const stage = $(id);
    if (!stage) continue;
    new DemoPlayer(reel, stage, { label, description, autoplay: true });
  }
})();
