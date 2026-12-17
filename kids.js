// Presentation only: move existing controls, retaining their listeners and state.
window.Kids=(()=>{
  const $=id=>document.getElementById(id);
  const pages=['training','errors','awards','growth','settings'];
  const card=id=>$(id).closest('.card');
  $('bookPanel').append(card('wrongBtn'));
  $('bookPanel').insertAdjacentHTML('beforeend','<div id="emptyBook"><i class="panda encourage"></i><strong>这里还没有错题</strong><p>遇到难题，我们再一起练。</p><button class="chip" data-tab="0">去练习</button></div>');
  $('errors').querySelector('h1').insertAdjacentHTML('beforeend','<button id="switchLevel" class="chip">换级别</button>');
  $('switchLevel').onclick=()=>$('levels').showModal();
  const map=card('cal');map.id='mapCard';
  $('growth').append(card('ringpct'),map);
  $('growthLevel').onclick=$('switchLevel').onclick;
  $('mainAction').append($('start'),$('nextpass'));
  $('alerts').append($('iosTip')||'', $('roundDone'), $('makeupToday'));
  $('home').prepend($('undoBar'));
  $('settings').append($('levels'),document.querySelector('.foot'));
  document.body.append($('levels'));
  $('play').querySelector('.top').prepend($('quit'));
  $('play').querySelector('.top').insertBefore($('iq'),$('phead'));
  $('play').querySelector('.info div').remove();
  const paths=[
   '<rect x="3" y="3" width="42" height="42" rx="10" fill="#ffcf77" stroke="#eca040"/><path stroke="#b87837" d="M10 12H38M10 24H38M10 36H38M12 10V38M24 10V38M36 10V38"/><circle cx="24" cy="24" r="8" fill="#243648"/><circle cx="12" cy="35" r="7" fill="white"/>',
   '<path fill="#217aa5" d="M2 10Q10 5 24 10Q38 5 46 10V42Q36 39 24 44Q12 39 2 42Z"/><path fill="#fffdfa" stroke="#185272" stroke-width="2" d="M5 7Q14 4 24 9Q34 4 43 7V37Q34 34 24 39Q14 34 5 37ZM24 9V39"/><path fill="#ffbd26" d="M32 5h6v16l-3-3-3 3Z"/>',
   '<path stroke="#217755" stroke-width="4" fill="none" d="M24 40Q24 18 37 11M24 31L11 21"/><path fill="#40b76f" d="M24 26Q21 4 45 4Q47 25 24 26"/><path fill="#83cd54" d="M23 30Q4 37 2 14Q24 13 23 30"/><path fill="#ca8955" d="M7 44Q24 27 41 44Z"/>',
   '<g fill="#273947"><circle cx="10" cy="11" r="8"/><circle cx="38" cy="11" r="8"/><ellipse cx="24" cy="25" rx="21" ry="18" fill="#fffdf7" stroke="#273947" stroke-width="2"/><ellipse cx="14" cy="25" rx="6" ry="7"/><ellipse cx="34" cy="25" rx="6" ry="7"/><path d="M20 30h8q-4 8-8 0"/><circle fill="white" cx="16" cy="23" r="2"/><circle fill="white" cx="32" cy="23" r="2"/></g>',
   '<path fill="#008675" d="M12 21L7 46l15-6 16 6-3-25Z"/><circle fill="#f6ad14" cx="23" cy="19" r="18"/><circle fill="#ffcd43" cx="23" cy="18" r="14"/><path fill="#fff5bc" d="M23 6l4 7 8 2-6 6 1 8-7-4-7 4 1-8-6-6 8-2Z"/>'
  ];
  const icon=j=>'<svg viewBox="0 0 48 48" aria-hidden="true">'+paths[j]+'</svg>';
  $('rail').innerHTML=['练习','错题','奖章','成长','我的'].map((n,j)=>'<button data-tab="'+j+'">'+icon([0,1,4,2,3][j])+n+'</button>').join('');
  document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(+el.dataset.icon));
  let page=0;
  function errorView(study){
    $('bookTab').setAttribute('aria-pressed',String(!study));
    $('topicsOpen').setAttribute('aria-pressed',String(study));
    $('bookPanel').classList.toggle('hide',study);
    $('studyPanel').classList.toggle('hide',!study);
    if(study){$('studyDetails').open=false;renderStudy();}
    else{
      renderWrong();
      $('wrongList').classList.remove('hide');
      $('wrongBtn').setAttribute('aria-expanded','true');
    }
  }
  $('bookTab').onclick=()=>errorView(false);
  $('topicsOpen').onclick=()=>errorView(true);
  function tab(n,to){
    if(page!==n){silence();SFX.cancel()}
    page=n;
    pages.forEach((id,j)=>{
      $(id).classList.toggle('hide',j!==n);
      $('rail').children[j].setAttribute('aria-current',j===n?'page':'false');
    });
    if(n===1)errorView(false);
    if(n===2)wall();
    if(n===3)stats();
    if(to)$(to).scrollIntoView();
    else{
      $('pages').scrollTop=0;
      window.scrollTo(0,0);
    }
  }
  document.querySelectorAll('[data-tab]').forEach(el=>el.onclick=()=>tab(+el.dataset.tab,el.dataset.to));
  document.querySelectorAll('.dismiss').forEach(el=>el.onclick=()=>el.closest('dialog').close());
  $('lvPick').onclick=()=>$('levels').showModal();
  $('lvbox').addEventListener('click',e=>{if(e.target.closest('button'))$('levels').close()});
  function home(){
    const s=S.today, mode=S.dailyMode, snap=validSess();
    const empty=!wrongOf(S.lv).length&&!wrongOf(S.lv,true).length;
    $('emptyBook').hidden=!empty;
    $('errors').classList.toggle('blankBook',empty);
    $('switchLevel').textContent=DATA[S.lv].lb+' ﹀';
    const count=mode==='count', free=mode==='free';
    const t=(s.sec||0)+(snap?.sec||0), n=count||free?s.n:Math.floor(t/60);
    const goal=count?S.dailyCount:S.dailyMin;
    const ratio=free?0:Math.min(1,(count?n:t/60)/goal);
    $('habit').textContent=calcStreak()?'连续练习 '+calcStreak()+' 天':'今天一起下棋吧';
    $('lvPick').textContent=DATA[S.lv].lb+' ﹀';
    const st=lvSt(S.lv);
    $('passLabel').textContent='第 '+st.pass+' 轮';
    $('passLabel').title=Object.keys(st.done).length+' / '+goalOf(S.lv,st.pass)+' 题';
    const value=!count&&!free&&t%60?Math.floor(t/60)+':'+String(t%60).padStart(2,'0'):n;
    $('goalNum').innerHTML='<b>'+value+'</b>'+(free?' 题 · 自由练习':' / '+goal+(count?' 题':' 分钟'));
    $('fill').style.width=ratio*100+'%';
    $('fill').closest('.meter').classList.toggle('free',free);
    $('start').title=$('start').textContent;
    $('start').textContent=snap||ratio>0&&ratio<1||free&&n?'继续练习':ratio===1?'再练一组':'开始练习';
    const offset=(new Date().getDay()+6)%7;
    $('days').innerHTML=Array.from('一二三四五六日',(d,j)=>{
      const day=shiftDay(today(),j-offset),yes=S.history[day]>0||makeupDays().includes(day);
      return '<span class="'+(offset===j?'now':'')+'">'+d+'<i class="'+(yes?'star':'empty')+'" aria-label="'+(yes?'已练':'未练')+'"></i></span>';
    }).join('');
    $('autoVoice').textContent=S.readAloud?'开':'关';
    $('autoVoice').classList.toggle('on',!!S.readAloud);
    if(page===2)wall();
    if(page===3)stats();
    syncAudio();
    if(page===1 && !$('studyPanel').classList.contains('hide'))renderStudy();
  }
  const tier=[0,0,1,1,2,3,0,1,1,2,2,3,0,1,1,2,2,3,0,0,1,1,2,3,2,2,2,2,2,3];
  // The centre of each badge is a small illustration, readable without its label.
  function stamp(j,ink){
    const dot=(x,y,light=false,r=6)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+(light?'#fffaf2':'#183648')+'" stroke="#183648" stroke-width="1"/>';
    const shape=d=>'<path d="'+d+'" stroke="'+ink+'" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" fill="none"/>';
    const number=(n,y=50,size=21)=>'<text x="50" y="'+y+'" text-anchor="middle" font-size="'+size+'" font-weight="900" fill="'+ink+'">'+n+'</text>';
    if(j===0)return shape('M50 61V45Q33 47 32 32Q49 29 50 45Q49 27 68 27Q68 45 50 45M38 61Q50 54 62 61');
    if(j<5)return shape('M30 30H70V59H30ZM40 26V34M60 26V34M30 37H70')+number([0,3,7,14,30][j],54,18);
    if(j===5)return shape('M32 54L27 32L42 42L50 28L58 42L73 32L68 54ZM34 59H66')+number(100,52,13);
    if(j<12)return shape('M30 42Q31 65 50 62Q69 65 70 42ZM29 42Q50 33 71 42')+dot(40,34,false,5)+dot(50,31,true,5)+dot(60,34,false,5)+number(Medals.targets[j],56,14);
    if(j===12)return shape('M30 46L43 58L69 31')+dot(60,54,true,5);
    if(j<16)return shape('M31 53L25 46L31 39M69 39L75 46L69 53')+number(Medals.targets[j],53,24);
    if(j===16)return shape('M26 45Q50 15 74 45Q50 74 26 45Z')+dot(50,45,false,9)+dot(54,41,true,3);
    if(j===17)return shape('M37 28H63Q64 51 50 51Q36 51 37 28M36 32H28Q28 43 39 44M63 32H72Q72 43 61 44M50 51V61M39 61H61')+number('★',44,14);
    if(j===18)return shape('M30 39A20 20 0 1 1 36 59M30 28V40H42M41 44L48 51L59 37');
    if(j<24)return shape('M26 58L44 29L53 45L61 34L75 58ZM44 30V22H59L55 26L59 30Z')+number(Medals.targets[j],55,14);
    const layouts=[
      [[0,0,1],[0,1],[1,0],[-1,0],[0,-1]],
      [[0,0],[1,0],[0,-1,1],[0,1,1],[-1,0,1]],
      [[-1,-1],[0,0],[1,1],[0,-1,1],[1,0,1]],
      [[0,0],[-1,0,1],[1,0,1],[-1,-1],[1,1]],
      [[-1,0],[1,0],[0,-1],[0,1]],
      [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[0,1,1]]
    ];
    return shape('M28 45H72M50 25V65')+layouts[j-24].map(([x,y,c])=>dot(50+x*14,45+y*14,c)).join('');
  }
  function medal(j){
    const c=[['#bb6435','#ffe2af','#994926'],['#7194ad','#f3fcff','#365f83'],['#d9930b','#fff2ac','#a1530c'],['#008676','#c7fff1','#005649']][tier[j]];
    const ribbon=['#07877b','#327ca8','#dd6745','#9369b2','#3e9a6e'][Math.floor(j/6)];

    return '<svg class="medal" viewBox="0 0 100 108" aria-hidden="true"><path fill="'+ribbon+'" d="M26 57L12 104L31 96L43 107L51 76L60 107L73 96L89 104L74 57Z"/>'+
      '<circle cx="50" cy="45" r="43" fill="'+c[0]+'"/><circle cx="50" cy="44" r="38" fill="'+c[1]+'"/><circle cx="50" cy="44" r="33" fill="none" stroke="'+c[0]+'" stroke-width="2" stroke-dasharray="'+(j%2?'3 3':'0 0')+'"/>'+
      '<g text-anchor="middle" fill="'+c[2]+'" font-weight="900">'+stamp(j,c[2])+'<text x="50" y="73" font-size="8">'+('✦'.repeat(j%6+1))+'</text></g></svg>';
  }
  function wall(){
    const rows=Medals.progress(S), wins=rows.filter(b=>b.won).length;
    const next=rows.filter(b=>!b.won).sort((a,b)=>b.ratio-a.ratio)[0];
    const tile=b=>'<button data-badge="'+b.j+'" class="tile '+(b.won?'earned':'locked')+'">'+medal(b.j)+'<span>'+b.name+'</span></button>';
    let html='<div class="shelf"><i class="panda right"></i><div><h1>我的奖章</h1> <b>'+wins+' / 30</b><div class="bar"><i style="width:'+100*wins/30+'%"></i></div></div></div>';
    if(next) html+='<button class="near" data-badge="'+next.j+'">'+medal(next.j)+'<span>即将获得 · '+next.name+'<small>'+next.rule+'<br>'+next.left+'</small></span>›</button>';
    Medals.groups.forEach((g,i)=>{
      const section=rows.slice(i*6,i*6+6);
      html+='<section class="card"><h2 class="between">'+g+'奖章 <small>'+section.filter(b=>b.won).length+' / 6</small></h2><div class="tiles">'+section.map(tile).join('')+'</div></section>';
    });
    $('wall').innerHTML=html;
    $('wall').querySelectorAll('[data-badge]').forEach(btn=>btn.onclick=()=>{
      const b=rows[+btn.dataset.badge];
      $('badgeText').innerHTML='<div class="'+(b.won?'earned':'locked')+'">'+medal(b.j)+'</div><h2>'+b.name+'</h2><p>'+b.rule+'</p><strong>'+
        (b.won?(b.date?b.date+' 获得':'历史成绩补发'):'尚未获得')+'</strong><p>'+b.status+'</p>'+
        (b.won?'':'<div class="bar"><i style="width:'+100*b.ratio+'%"></i></div><p>'+b.left+'</p>')+
        (b.j>=12&&b.j<=17||b.j>=24?'<p class="hint">一次做对指首次独立走完整题，途中没有走错或看答案。只统计新版记录的新题。</p>':'');
      $('badgeDetail').showModal();
    });
  }
  function stats(){
    const a=S.medals.results.filter(x=>((Math.abs(x)-1)>>10)===S.lv);
    $('growthLevel').textContent=DATA[S.lv].lb+' ﹀';
    const rate=(ok,total)=>'<b>'+fraction(ok,total)+'</b><small>'+(total?ok+' / '+total+' 题':'暂无记录')+'</small>';
    const first=firstStat(S.lv);
    $('cleanRate').innerHTML=rate(a.filter(x=>x>0).length,a.length);
    $('pfirst').innerHTML=rate(first?.okN,first?.allN);
    const work=Object.values(makeupWork());
    const count=Object.values(S.history||{}).reduce((s,n)=>s+(+n||0),0)+work.reduce((s,r)=>s+r.n,0);
    const seconds=Object.values(S.practiceSeconds||{}).reduce((s,n)=>s+n,0)+Math.floor(work.reduce((s,r)=>s+r.ms,0)/1000);
    $('totalCount').textContent=count+' 题';
    $('totalTime').textContent=seconds>=3600?Math.floor(seconds/3600)+' 小时 '+Math.floor(seconds%3600/60)+' 分':seconds>=60?Math.floor(seconds/60)+' 分钟':seconds+' 秒';
  }
  const synth=window.speechSynthesis;
  let voice,utterance,reading=0,playing=false;
  function voices(){
    const list=(synth?.getVoices?.()||[]).filter(v=>/^(zh([_-](CN|Hans|SG))?|cmn)([-_]|$)/i.test(v.lang)&&!/hk|tw|yue|hant/i.test(v.lang));
    voice=list.find(v=>v.localService)||list[0];
    syncAudio();
  }
  const system=()=>S.reader==='system'&&voice;
  const loudness=()=>Number.isFinite(S.voiceVol)?S.voiceVol:.75;
  function syncAudio(){
    $('voiceSystem').disabled=!voice;
    $('listen').disabled=!voice&&typeof GO_VOICE==='undefined';
    $('listen').title='听题目';
    $('voiceVol').value=Math.round(loudness()*100);
    $('hearFx').disabled=S.sfx?.on===false||S.sfx?.vol===0;
    for(const [id,on] of Object.entries({voicePanda:!system(),voiceSystem:!!system(),softFx:!S.sfx?.classic,oldFx:!!S.sfx?.classic})){
      $(id).classList.toggle('on',on);$(id).setAttribute('aria-pressed',String(on));
    }
    $('voiceHint').textContent=system()?'使用设备普通话语音，部分声音需要联网。':'熊猫老师使用离线女声。';
    $('voiceHint').textContent+='自动读题只在首题说「黑先」，点喇叭可听完整题目。';
  }
  function setSpeaking(on){
    playing=on;
    $('hearVoice').textContent=on?'停止试听':'▷ 试听读题';
    $('listen').classList.toggle('speaking',on);
  }
  function silence(){
    reading++;
    SFX.stopVoice();
    if(utterance){utterance=null;synth?.cancel()}
    setSpeaking(false);
  }
  let firstQuestion=true;
  function read(preview=false,brief=false){
    silence();
    if(!preview&&(!cur||paused||timeUp||answered))return;
    const type=preview?'黑先最佳著手':cur.t.split('：').pop().replace('，死活问题，','');
    const key=brief?type+'短':type;
    const text=phrases[type]?(brief?'':'黑先，')+phrases[type]:cur?.t;
    const token=reading;
    const end=()=>{if(reading===token){utterance=null;setSpeaking(false)}};
    const fallback=()=>{
      if(reading!==token)return;
      if(!voice||!window.SpeechSynthesisUtterance){end();return}
      const u=utterance=new SpeechSynthesisUtterance(text||'黑先');
      u.lang=voice.lang;u.voice=voice;u.rate=.95;u.volume=loudness();
      u.onend=end;u.onerror=end;
      try{synth.speak(u)}catch{end()}
    };
    setSpeaking(true);
    if(!system()&&typeof GO_VOICE!=='undefined'&&GO_VOICE[key]){
      SFX.narrate(key,loudness(),end,fallback);
    }else fallback();
  }
  synth?.addEventListener?.('voiceschanged',voices);voices();
  $('listen').onclick=()=>read(false);
  $('hearVoice').onclick=()=>playing?silence():read(true);
  $('voiceVol').oninput=e=>{S.voiceVol=+e.target.value/100;SFX.voiceVolume(loudness())};
  $('voiceVol').onchange=()=>save();
  for(const id of ['voiceSystem','voicePanda'])$(id).onclick=()=>{
    silence();S.reader=id==='voiceSystem'?'system':'panda';save();syncAudio();
  };
  for(const id of ['softFx','oldFx'])$(id).onclick=()=>{
    S.sfx.classic=id==='oldFx';save();syncAudio();
  };
  $('hearFx').onclick=()=>{silence();SFX.cancel();SFX.unlock();SFX.stone();SFX.ok()};
  $('sfxVol').addEventListener('input',syncAudio);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)silence()});
  window.addEventListener('pagehide',silence);
  $('autoVoice').onclick=()=>{S.readAloud=!S.readAloud;save();home()};
  function face(name){
    $('coach').className='panda '+name;
    if(name!=='think')silence();
  }
  const phrases={
    '黑先最佳著手':'哪步最好？',
    '黑先净杀':'净杀白棋。',
    '黑先净活':'做活，不打劫。',
    '黑先胜':'对杀取胜。',
    '黑先劫':'对杀打劫。',
    '黑先劫活':'劫活。',
    '黑先劫杀':'劫杀。'
  };
  function question(){
    face('think');
    const box=$('svg').viewBox.baseVal;
    $('play').style.setProperty('--aspect',Math.min(1,box.width/box.height));
    $('question').textContent=cur.t.replace(/^.*黑先[，：]?/,'黑先，').replace('死活问题，','').replace('最佳著手','哪步最好？');
    $('question').title=cur.t;
    $('listen').disabled=!voice&&typeof GO_VOICE==='undefined';
    playMeter();
    if(S.readAloud)read(false,!firstQuestion);
    firstQuestion=false;
  }
  function feedback(){
    $('fb').classList.toggle('repeat',!!cur&&$('fb').textContent===cur.t);
  }
  new MutationObserver(feedback).observe($('fb'),{childList:true,characterData:true,subtree:true});
  let seconds=0,shown=false,timerGoal=0;
  function playMeter(){
    const timed=running||pausedCountdown&&paused||timeUp;
    const goal=makeupDay?makeupTask(makeupDay)?.goal: S.dailyMode==='time'?timerGoal:S.dailyCount;
    const p=timed?1-remaining/(goal||1):S.dailyMode==='count'?S.today.n/(goal||1):0;
    $('timeLine').hidden=customMode||(!timed&&(S.dailyMode!=='count'||!!makeupDay));
    $('timeFill').style.width=Math.max(0,Math.min(100,100*p))+'%';
  }
  $('play').querySelector('.top').insertAdjacentHTML('beforeend','<div class="bar" id="timeLine"><i id="timeFill"></i></div>');
  new MutationObserver(playMeter).observe($('clock'),{childList:true});
  function begin(extra=false){
    firstQuestion=extra || sessN===0;
    if(!extra)seconds=0;
    timerGoal=extra?300000:Math.max(remaining,S.dailyMin*60000);shown=false;
    if($('prize').open)$('prize').close();
    window.scrollTo(0,0);
  }
  function finish(title){
    silence();
    if(shown||$('prize').open)return;
    const m=S.medals,pending=m.pending.slice();
    if(!title&&!pending.length)return;
    shown=true;
    const t=S.today, rate=t.fa?Math.round(100*t.fo/t.fa)+'%':'—';
    let html='<h2>'+(title||'获得新奖章')+'！</h2><div class="party"><i class="panda partyBear"></i></div>';
    if(title)html+='<div class="summary"><span>本次练习 <b>'+duration(seconds*1000)+'</b></span><span>本次完成 <b>'+sessN+' 题</b></span><span>今日首答正确率 <b>'+rate+'</b></span></div>';
    if(pending.length){
      html+='<div class="awards">'+pending.map(j=>'<div>'+medal(j)+Medals.names[j]+'</div>').join('')+'</div>';
      m.pending=[];save();
      if(!title||!cur)SFX.done();
    }
    $('prizeText').innerHTML=html;
    const actions=document.createElement('div');
    actions.className='prizeExtra';
    if(timeUp){
      const extra=document.createElement('button');
      extra.className='chip';extra.textContent='再来 5 分钟';
      extra.onclick=()=>{$('prize').close();$('addTime').click()};
      actions.append(extra);
    }
    if(!timeUp&&cur&&roundAllDone(S.lv)&&!customMode&&lvSt(S.lv).pass<10){
      const go=document.createElement('button');
      go.className='chip';go.textContent='进入下一轮';
      go.onclick=()=>{$('prize').close();$('nextRound').click()};
      actions.append(go);
    }
    if(wrongOf(S.lv).length){
      const review=document.createElement('button');
      review.className='chip';review.textContent='看看错题';
      review.onclick=()=>{$('prize').close();if(cur)leavePractice();tab(1)};
      actions.append(review);
    }
    $('prizeText').append(actions);
    $('prize').showModal();
  }
  $('prizeOK').onclick=()=>{
    $('prize').close();
    if(!$('play').classList.contains('hide'))leavePractice();
  };
  function exit(timed){
    tab(page);
    finish(timed?'今日练习完成':'');
  }
  $('makeupDialog').addEventListener('close',()=>setTimeout(()=>{
    if(!cur&&!$('makeupDialog').open&&S.medals.pending.length)finish('');
  },0));
  home();tab(0);
  return {home,tab,begin,question,face,finish,exit,silence,elapsed:n=>seconds+=n};
})();
