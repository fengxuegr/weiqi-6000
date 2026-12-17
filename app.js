
// 正式站沿用原档案键，本地试用与正式站隔离。
const liveEdition = /^https?:$/.test(location.protocol) && location.pathname.startsWith("/weiqi-6000/");
const BASE = new URLSearchParams(location.search).has("dev") ? "gotest_loop_dev" :
  liveEdition ? "gotest_loop_v1" : "panda_go_trial";
// One-time, read-only migration when the production app is on this origin.
if(BASE==="panda_go_trial"&&!localStorage.getItem(BASE+"_profiles")){
  try{
    const old="gotest_loop_v1";
    const ids=JSON.parse(localStorage.getItem(old+"_profiles")||"[]");
    for(const suffix of ["",...ids.map(p=>"::"+p.id),"_current","_profiles"]){
      const x=localStorage.getItem(old+suffix);
      if(x&&!localStorage.getItem(BASE+suffix))localStorage.setItem(BASE+suffix,x);
    }
  }catch(e){console.warn("旧档暂未迁移",e)}
}
const DAILY = 20;           // 默认每日题数（设置里可填 5~2000）
const NB = 19, DIRS = [[-1,0],[1,0],[0,-1],[0,1]];
const PKEY = BASE + "_profiles";
const CKEY = BASE + "_current";

/* ---------- 多档：一台设备多个孩子，各自一份完全独立的存档 ---------- */
function profiles(){
  let arr = [];
  try{ arr = JSON.parse(localStorage.getItem(PKEY)) || []; }catch(e){}
  {
    let fixed = false;
    arr.forEach(x=>{ if(x.name === "1 号"){ x.name = "孩子 1"; fixed = true; } });
    if(fixed) localStorage.setItem(PKEY, JSON.stringify(arr));
  }
  if(!arr.length){
    arr = [{id:"p1", name:"孩子 1"}];
    localStorage.setItem(PKEY, JSON.stringify(arr));
    // 首次升级：把原来的单档进度整份搬到 p1，老键原样保留（不清空，留作兜底）
    const old = localStorage.getItem(BASE);
    if(old && !localStorage.getItem(BASE + "::p1")) localStorage.setItem(BASE + "::p1", old);
  }
  return arr;
}
function saveProfiles(arr){ localStorage.setItem(PKEY, JSON.stringify(arr)); }
function keyOf(id){ return BASE + "::" + id; }
function pname(id){
  const p = profiles().find(x => x.id === id);
  return p ? p.name : id;
}
function curPid(){
  const arr = profiles();
  let id = localStorage.getItem(CKEY);
  if(!id || !arr.some(p => p.id === id)){ id = arr[0].id; localStorage.setItem(CKEY, id); }
  return id;
}

let PID = curPid();
let KEY = keyOf(PID);
let diskSnapshot = null, stalePage = false;
let S = load();

function switchProfile(id){
  if(id === PID) return;
  if(!save()) return;
  PID = id; localStorage.setItem(CKEY, id); KEY = keyOf(id);
  S = load(); renderHome();
}
function addProfile(name){
  const arr = profiles();
  const n = arr.reduce((m,p)=>Math.max(m, +String(p.id).replace("p","") || 0), 0) + 1;
  const id = "p" + n;
  arr.push({id, name: name || ("孩子 " + arr.length)});
  saveProfiles(arr);
  switchProfile(id);
}
function renameProfile(id, name){
  const arr = profiles(); const p = arr.find(x => x.id === id);
  if(p){ p.name = name; saveProfiles(arr); }
}
function delProfile(id){
  const arr = profiles().filter(p => p.id !== id);
  if(!arr.length) return;
  localStorage.removeItem(keyOf(id));
  saveProfiles(arr);
  if(id === PID){
    PID = arr[0].id; localStorage.setItem(CKEY, PID); KEY = keyOf(PID); S = load();
  }
  renderHome();
}
function esc(s){
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

/* ---------- 音效：现场合成，不加载任何音频文件 ----------
   落子声不是"一段带通噪声"，而是一组阻尼共振：
     · 棋子砸到盘面那一瞬，同时激发木盘的弯曲模态（200~800Hz，衰减慢）→ 决定"厚"
     · 棋子自身的共振（1.9~5kHz，衰减快）→ 决定"脆"和音高
     · 3~4ms 的宽带接触噪声 → 决定"锐"
   旧版只做了带通噪声，等于只有第三项，缺音高、缺体感，所以听着像塑料片。
   每种音色预生成 3 个随机变体，播放时随机选一个再微调速率，
   连续落子不会出现"复制粘贴"的机械感。 */
const SFX = (function(){
  let ac = null;
  const bank = {};          // kind -> [AudioBuffer ×3]
  const bells = {};         // 频率 -> AudioBuffer
  let TONE = "A";

  /* 三档音色：只调 体感/亮度/接触噪声 三个系数，音高骨架共用 */
  const STYLES = {
    A: { body: 1.00, bright: 1.00, hit: 1.00 },   // 天然：云子落榧木盘，有"笃"的实体
    B: { body: 0.40, bright: 1.30, hit: 1.45 },   // 清脆：101 围棋网那种"啪"，颗粒感强
    C: { body: 1.75, bright: 0.76, hit: 0.78 }    // 厚重：实木大棋盘，低频更饱
  };

  /* 骨架：body = 盘体低频模态，bright = 棋子高频模态，hit = [高通Hz, 时长s, 幅度]
     模态格式 [频率Hz, 衰减时间常数s, 相对幅度] */
  const SPEC = {
    stone: {   // 黑子：主共振 1930Hz，配 298Hz 的盘体感
      dur: 0.32, level: 0.52,
      body:   [[298, 0.085, 0.34], [705, 0.048, 0.15]],
      bright: [[1930, 0.048, 1.00], [3120, 0.030, 0.36], [4520, 0.018, 0.13]],
      hit: [3400, 0.0038, 0.60]
    },
    white: {   // 白子：整体高半个档、轻一点，孩子能听出"对方下了一手"
      dur: 0.32, level: 0.44,
      body:   [[322, 0.078, 0.29], [762, 0.044, 0.13]],
      bright: [[2300, 0.044, 1.00], [3460, 0.026, 0.31], [5040, 0.016, 0.10]],
      hit: [4200, 0.0034, 0.54]
    },
    capture: { // 提子：低一档、更闷，像棋子被拿起来在盘面上磕了一下
      dur: 0.38, level: 0.36,
      body:   [[176, 0.110, 0.44], [420, 0.072, 0.30]],
      bright: [[1060, 0.055, 0.86], [2380, 0.022, 0.16]],
      hit: [2300, 0.0045, 0.34]
    },
    wrong: {   // 答错：一声很轻的闷木响。中低频为主、短、不带下行音阶，
               // 只用来确认"这一手没走对"，不做惩罚性的挫败音
      dur: 0.20, level: 0.26,
      body:   [[262, 0.050, 0.50], [393, 0.035, 0.28]],
      bright: [[620, 0.025, 0.14], [980, 0.014, 0.05]],
      hit: [1500, 0.0030, 0.26]
    }
  };

  function ctx(){
    if(!ac){
      const AC = window.AudioContext || window.webkitAudioContext;
      if(!AC) return null;
      try{ ac = new AC(); }catch(e){ return null; }
    }
    if(ac.state === "suspended"){ try{ ac.resume(); }catch(e){} }
    return ac;
  }
  function on(){ return !S.sfx || S.sfx.on !== false; }
  function vol(){ return S.sfx && typeof S.sfx.vol === "number" ? S.sfx.vol : 0.45; }
  function ready(){ return on() && vol() > 0.001; }
  function rnd(a, b){ return a + Math.random() * (b - a); }

  /* 延时音效（提子的第二声、答对的两声…）必须能被统一取消：
     孩子答对后立刻点返回，否则 240ms 后还会冒出一声"叮"，听着像没退出去 */
  const timers = [];
  function later(fn, ms){
    const id = setTimeout(function(){
      const i = timers.indexOf(id);
      if(i >= 0) timers.splice(i, 1);
      fn();
    }, ms);
    timers.push(id);
    return id;
  }
  function cancelAll(){
    for(let i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers.length = 0;
  }

  /** 叠加一个阻尼模态 A·e^(-t/τ)·sin(2πft+φ)。相位用递推算，比每次 sin 快一个量级 */
  function addMode(out, sr, f, tau, amp, phase){
    if(!(amp > 0) || !(f > 0) || !(f < sr * 0.45)) return;
    const w = 2 * Math.PI * f / sr;
    const cw = Math.cos(w), sw = Math.sin(w);
    const k = Math.exp(-1 / (tau * sr));
    let s = Math.sin(phase), c = Math.cos(phase);
    let env = amp;
    const lim = amp * 0.0008;
    for(let i = 0; i < out.length; i++){
      out[i] += env * s;
      const ns = s * cw + c * sw;
      c = c * cw - s * sw;
      s = ns;
      env *= k;
      if(env < lim) break;
    }
  }

  /** 接触噪声：白噪声过一阶高通后按指数衰减，负责"锐"的那一下 */
  function addNoise(out, sr, cutoff, tau, amp){
    if(!(amp > 0)) return;
    const a = 1 / (1 + 2 * Math.PI * cutoff / sr);
    const k = Math.exp(-1 / (tau * sr));
    let env = amp, xp = 0, yp = 0;
    for(let i = 0; i < out.length; i++){
      const x = Math.random() * 2 - 1;
      yp = a * (yp + x - xp);
      xp = x;
      out[i] += env * yp * 2.2;
      env *= k;
      if(env < amp * 1e-4) break;
    }
  }

  /** 几个早期反射，做出"棋盘在桌上、人在房间里"的空间感。纯直达声听着贴耳又发干 */
  function room(out, sr, wet){
    if(wet == null) wet = 1;
    const taps = [[1.7, 0.20], [3.4, 0.13], [6.1, 0.085], [9.8, 0.050], [14.5, 0.028]];
    const src = out.slice();
    for(let t = 0; t < taps.length; t++){
      const d = Math.round(taps[t][0] * sr / 1000);
      const a = taps[t][1] * wet;
      if(d <= 0) continue;
      for(let i = 0; i + d < out.length; i++) out[i + d] += src[i] * a;
    }
  }

  /** 收尾：起音渐变（否则首采样即峰，会"咔"）+ 尾巴淡出 + 峰值归一 */
  function finish(out, sr){
    const n = out.length;
    const atk = Math.max(1, Math.round(sr * 0.0008));
    for(let i = 0; i < atk && i < n; i++) out[i] *= i / atk;
    const fade = Math.round(sr * 0.03);
    for(let j = 0; j < fade && j < n; j++){
      out[n - 1 - j] *= 0.5 - 0.5 * Math.cos(Math.PI * j / fade);
    }
    let peak = 0;
    for(let q = 0; q < n; q++){
      const v = out[q];
      if(v > peak) peak = v; else if(-v > peak) peak = -v;
    }
    const g = peak > 1e-6 ? 0.88 / peak : 0;
    for(let m = 0; m < n; m++) out[m] *= g;
  }

  function toBuffer(out, sr){
    const c = ctx(); if(!c) return null;
    const b = c.createBuffer(1, out.length, sr);
    if(b.copyToChannel) b.copyToChannel(out, 0);
    else b.getChannelData(0).set(out);
    return b;
  }

  /** 合成一次敲击 */
  function buildHit(kind){
    const c = ctx(); if(!c) return null;
    const sr = c.sampleRate, spec = SPEC[kind], st = STYLES[TONE] || STYLES.A;
    const n = Math.round(sr * spec.dur);
    const out = new Float32Array(n);
    spec.body.forEach(function(m){
      addMode(out, sr, m[0] * rnd(0.985, 1.015), m[1], m[2] * st.body, rnd(0, 6.283));
    });
    spec.bright.forEach(function(m){
      addMode(out, sr, m[0] * rnd(0.985, 1.015), m[1], m[2] * st.bright, rnd(0, 6.283));
    });
    addNoise(out, sr, spec.hit[0], spec.hit[1], spec.hit[2] * st.hit);
    room(out, sr);
    finish(out, sr);
    return toBuffer(out, sr);
  }

  /** 提示音：钢片琴音色（基频 + 2 次 + 近 3 次泛音）。正弦太"电子表"，所以要有泛音和槌击瞬态 */
  function buildBell(f){
    const c = ctx(); if(!c) return null;
    const sr = c.sampleRate;
    const n = Math.round(sr * 0.62);
    const out = new Float32Array(n);
    addMode(out, sr, f,        0.150, 1.00, rnd(0, 6.283));
    addMode(out, sr, f * 2.00, 0.075, 0.22, rnd(0, 6.283));
    addMode(out, sr, f * 3.01, 0.042, 0.08, rnd(0, 6.283));
    addNoise(out, sr, 5200, 0.0022, 0.09);
    room(out, sr, 0.45);
    finish(out, sr);
    return toBuffer(out, sr);
  }

  const soft=()=>!S.sfx?.classic;
  // A felt mallet: quieter transient, warmer fundamentals and a gently detuned tail.
  function felt(f){
    const c=ctx(),sr=c.sampleRate,out=new Float32Array(Math.round(sr*.82));
    for(const [ratio,decay,amp] of [[1,.19,1],[1.003,.24,.27],[2,.11,.12],[3.97,.055,.038]])
      addMode(out,sr,f*ratio,decay,amp,0);
    for(let i=0;i<sr*.012;i++)out[i]*=.5-.5*Math.cos(Math.PI*i/(sr*.012));
    room(out,sr,.38);finish(out,sr);
    return toBuffer(out,sr);
  }
  function playBuf(buf, gain, pan, rate, when){
    const c = ctx(); if(!c || !buf) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    if(rate && src.playbackRate) src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = Math.max(0, gain) * vol();
    if(soft()&&c.createBiquadFilter){
      const filter=c.createBiquadFilter();
      filter.type="lowpass";filter.frequency.value=2100;filter.Q.value=.25;
      src.connect(filter);filter.connect(g);
    }else src.connect(g);
    if(pan && c.createStereoPanner){
      const p = c.createStereoPanner();
      if(p.pan) p.pan.value = pan;
      g.connect(p); p.connect(c.destination);
    } else {
      g.connect(c.destination);
    }
    src.start(when || 0);        // 传绝对时间就用音频时钟排期，比 setTimeout 准，也不怕后台节流
  }

  /** 播放一组敲击：随机变体 + 随机音量/速率，消掉机械感 */
  function hit(kind, pan, when){
    if(!ready()) return;
    let arr = bank[kind];
    if(!arr){
      arr = bank[kind] = [];
      for(let i = 0; i < 3; i++) arr.push(buildHit(kind));
      arr = arr.filter(Boolean);
    }
    if(!arr.length) return;
    const buf = arr[(Math.random() * arr.length) | 0];
    playBuf(buf, SPEC[kind].level * (soft() ? 0.64:1)*rnd(0.93, 1.07), pan || 0, (soft() ? 0.88:1)*rnd(0.985, 1.015), when);
  }

  function bell(f, gain, pan){
    if(!ready()) return;
    const key = (soft()?"felt":"bell")+f;
    if(!bells[key]) bells[key] = soft()?felt(f):buildBell(f);
    playBuf(bells[key], gain, pan || 0, rnd(0.997, 1.003));
  }

  /* ---- 真实录音（优先）。解码成功就用 Sabaki 的原始落子/提子声，
     解码失败或还没解完，退回上面的模态合成，保证任何情况下都有声。 ---- */
  let recBank = null;                 // {stone:[AudioBuffer], capture:[AudioBuffer]}
  let recState = 0;                   // 0 未开始 / 1 解码中 / 2 可用 / 3 全部失败
  let lastStone = -1, lastCap = -1, lastWrong = 0;

  function b64Buf(s){
    const bin = atob(s);
    const u8 = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8.buffer;
  }

  /** 裁掉 mp3 编码器延迟造成的静音头，峰值统一到 0.88（各段录音原始响度不一致） */
  function prep(src, c){
    const chs = src.numberOfChannels, n = src.length, sr = src.sampleRate;
    const d = new Float32Array(n);
    for(let ch = 0; ch < chs; ch++){
      const s = src.getChannelData(ch);
      for(let i = 0; i < n; i++) d[i] += s[i] / chs;
    }
    let peak = 0;
    for(let i = 0; i < n; i++){ const v = d[i] < 0 ? -d[i] : d[i]; if(v > peak) peak = v; }
    if(peak < 1e-4) return null;
    const lim = peak * 0.02;
    let start = 0;
    for(let i = 0; i < n; i++){ const v = d[i] < 0 ? -d[i] : d[i]; if(v > lim){ start = i; break; } }
    start = Math.max(0, start - Math.round(sr * 0.002));
    const len = n - start;
    const out = c.createBuffer(1, len, sr);
    const dst = out.getChannelData(0);
    const g = 0.88 / peak;
    for(let i = 0; i < len; i++) dst[i] = d[i + start] * g;
    return out;
  }

  function decodeAll(){
    if(recState) return;
    const c = ctx(); if(!c) return;
    // sounds.js 万一没加载（有人手工删了），整体退回合成声，不能连累做题
    if(typeof SFX_REC === "undefined" || !SFX_REC){ recState = 3; return; }
    recState = 1;
    recBank = { stone: [], capture: [] };
    const jobs = [];
    for(const kind in SFX_REC){
      SFX_REC[kind].forEach(function(s, i){
        jobs.push(new Promise(function(res){
          let done = false;
          const fin = function(b){
            if(done) return;
            done = true;
            recBank[kind][i] = b ? prep(b, c) : null;
            res();
          };
          try{
            // Chrome 返回 Promise 且同时调回调，老 Safari 只有回调，两种都兜住
            const p = c.decodeAudioData(b64Buf(s), fin, function(){ fin(null); });
            if(p && p.then) p.then(fin).catch(function(){ fin(null); });
          }catch(e){ fin(null); }
        }));
      });
    }
    return Promise.all(jobs).then(function(){
      let n = 0;
      for(const k in recBank) n += recBank[k].filter(Boolean).length;
      recState = n ? 2 : 3;
    });
  }

  /** 随机取一个变体，且不连续复用同一个（Sabaki 也是这么做的，否则能听出重复） */
  function playRec(kind, gain, pan, rate, when){
    if(recState !== 2 || !recBank) return false;
    const arr = recBank[kind];
    if(!arr || !arr.length) return false;
    let idx = 0;
    if(arr.length > 1){
      const last = kind === "stone" ? lastStone : lastCap;
      idx = (Math.random() * arr.length) | 0;
      let guard = 0;
      while(idx === last && guard++ < 8) idx = (Math.random() * arr.length) | 0;
      if(kind === "stone") lastStone = idx; else lastCap = idx;
    }
    if(!arr[idx]) return false;
    playBuf(arr[idx], gain*(soft() ? 0.68:1), pan, rate*(soft() ? 0.90:1), when);
    return true;
  }

  // Speech has a separate volume. Decode once per prompt, never queue a stale voice.
  const spoken=new Map();
  let voiceSerial=0,voiceSource=null,voiceGain=null;
  function stopVoice(){
    voiceSerial++;
    if(voiceSource){
      voiceSource.onended=null;
      const t=ac.currentTime;
      voiceGain.gain.cancelScheduledValues(t);
      voiceGain.gain.setTargetAtTime(0,t,.009);
      voiceSource.stop(t+.045);
      voiceSource=null;voiceGain=null;
    }
  }
  async function narrate(key,volume,end,fallback){
    stopVoice();
    const serial=voiceSerial;
    try{
      const c=ctx();
      if(!c)throw Error("音频不可用");
      if(!spoken.has(key))spoken.set(key,new Promise((ok,no)=>c.decodeAudioData(b64Buf(GO_VOICE[key]),ok,no)));
      const buf=await spoken.get(key);
      if(serial!==voiceSerial)return;
      const src=voiceSource=c.createBufferSource();
      src.buffer=buf;voiceGain=c.createGain();voiceGain.gain.value=volume;
      src.connect(voiceGain);voiceGain.connect(c.destination);
      src.onended=()=>{if(serial===voiceSerial){voiceSource=null;voiceGain=null;end()}};
      src.start();
    }catch(e){
      spoken.delete(key);
      if(serial===voiceSerial){voiceSource=null;voiceGain=null;fallback()}
    }
  }
  return {
    narrate,stopVoice,
    voiceVolume(v){if(voiceGain)voiceGain.gain.setTargetAtTime(v,ac.currentTime,.02)},
    unlock(){ ctx(); decodeAll(); },       // 用户手势里调一次：iOS 才允许发声，同时开始解码录音
    tone(t){ TONE = STYLES[t] ? t : "A"; for(const k in bank) delete bank[k]; },
    // 黑子落下：Sabaki 真实录音（131~261ms 五个变体随机），没解好就用合成
    stone(){
      if(!ready()) return;
      if(!playRec("stone", 0.52, 0, rnd(0.985, 1.015))) hit("stone", 0);
    },
    // 白棋应手：同一副棋，速率抬 3~6% 听着略高略轻，再偏右一点，区分"对方下的"
    white(){
      if(!ready()) return;
      if(!playRec("stone", 0.38, 0.12, rnd(1.03, 1.06))) hit("white", 0.12);
    },
    // 提子：用音频时钟排在落子后 70ms（不用 setTimeout：后台标签页的定时器会被节流，
    // 声音会拖着不出来；音频时钟是准的，而且这个延迟太短，不值得为它做取消）
    capture(){
      if(!ready()) return;
      const c = ctx(); if(!c) return;
      const when = c.currentTime + 0.07;
      if(!playRec("capture", 0.42, -0.06, rnd(0.985, 1.015), when)) hit("capture", -0.06, when);
    },
    // 答错：一声轻闷的木质提示，告诉孩子"这一手没走对"，但不刺耳、不掉音阶
    wrong(){
      if(!ready()) return;
      const t = Date.now();
      if(t - lastWrong < 240) return;   // 乱点了不要连成一片噪音
      lastWrong = t;
      hit("wrong", 0);
    },
    ok(){                                  // 答对：纯四度上行，很轻
      if(soft()){
        later(()=>bell(523.25,.115),140);
        later(()=>bell(659.25,.088),265);
        return;
      }
      later(function(){ bell(988, 0.13); }, 130);
      later(function(){ bell(1318, 0.10); }, 240);
    },
    done(){                                // 本次做完：G-B-D 大三和弦琶音
      if(soft()){
        [392,523.25,659.25,784].forEach((f,i)=>later(()=>bell(f,.122-i*.012),i*155));
        return;
      }
      [784, 988, 1174].forEach(function(f, i){
        later(function(){ bell(f, 0.15 - i * 0.02); }, i * 110);
      });
    },
    timeup(){                              // 时间到：纯五度下行
      if(soft()){bell(493.88,.11);later(()=>bell(587.33,.085),200);return}
      bell(700, 0.16);
      later(function(){ bell(466, 0.14); }, 190);
    },
    cancel(){ cancelAll(); }               // 离开做题页时掐掉还没响的延时音效
  };
})();

/* 每日时长：允许任意分钟数（以前只能选 <select> 里那 9 个值，孩子想练 12 分钟没法设）。
   只做范围夹取 1–120，旧存档 / 别台设备导入的进度码可能带 7、999 这类值，统一夹住，
   避免目标口径分裂（比如 0 分钟会让"今天够了"的判断直接成立）。
   注意：load() 在文件很靠前就会执行，这里只能用函数声明（会提升），不能用顶层 const/let。 */
function clampMin(v){
  if(String(v).trim() === "") return 10;      // 空输入＝没填，回默认，别当成 0
  const n = Math.round(+v);
  return Number.isFinite(n) ? Math.max(1, Math.min(120, n)) : 10;
}
function clampCount(v){
  const n = Math.round(+v);
  return Number.isFinite(n) ? Math.max(5, Math.min(2000, n)) : DAILY;
}
function fresh(){
  return {v:3, checkinVersion:1, created:today(), lv:0, mode:"strict", dailyMode:"time", dailyCount:DAILY, dailyMin:10,
          st:{}, wrong:{}, review:{}, study:{}, retry:{}, q:{}, sfx:{on:true, vol:0.45}, autoNext:true,
          today:{d:"", n:0, sec:0}, history:{}, practiceSeconds:{}};
}
function load(){
  try{
    diskSnapshot = localStorage.getItem(KEY);
    const o = JSON.parse(diskSnapshot);
    if(o){
      // v1/v2 -> v3：老师方案要求每天 15 分钟。只在题数还是默认值时才迁移，不覆盖手动设置
      if(!o.v || o.v < 3){
        if(o.dailyMode === "count" && (+o.dailyCount || DAILY) === DAILY) o.dailyMode = "time";
      }
      o.v = 3;
      if(o.makeups) o.makeups=Array.isArray(o.makeups) ? [...new Set(o.makeups.filter(validDay))] : [];
      if(o.makeupTasks) o.makeupTasks=readMakeupTasks(o.makeupTasks,o.makeups || []);
      if(o.extraWork) o.extraWork=readMakeupTasks(o.extraWork,Object.keys(o.extraWork).filter(d=>o.extraWork[d]?.finished));
      o.dailyMode = o.dailyMode || "time";
      o.dailyCount = clampCount(o.dailyCount);
      o.dailyMin = clampMin(o.dailyMin);
      // lv 必须夹住：题库改版后老存档可能指向已经不存在的档位，
      // 越界时 DATA[S.lv] 是 undefined，一进做题页就 TypeError。
      o.lv = Math.max(0, Math.min(DATA.length - 1, Math.round(+o.lv) || 0));
      o.history = (o.history && typeof o.history === "object" && !Array.isArray(o.history)) ? o.history : {};
      // 每题首答记录 [首答对错, 累计错点, 首手耗时ms, 最近做对日期]；旧格式/损坏值直接丢掉
      o.q = (o.q && typeof o.q === "object" && !Array.isArray(o.q)) ? o.q : {};
      o.st = (o.st && typeof o.st === "object" && !Array.isArray(o.st)) ? o.st : {};
      o.wrong = (o.wrong && typeof o.wrong === "object" && !Array.isArray(o.wrong)) ? o.wrong : {};
      o.review = readReviews(o.wrong, o.review);
      o.study = readStudy(o.study);
      o.retry = (o.retry && typeof o.retry === "object" && !Array.isArray(o.retry)) ? o.retry : {};  // 待重做（点了错因看答案的题）
      o.today = (o.today && typeof o.today === "object") ? o.today : {d:"", n:0, sec:0};
      o.practiceSeconds=readSeconds(o.practiceSeconds);
      recordSeconds(o);
      o.sfx = (o.sfx && typeof o.sfx === "object") ? o.sfx : {on:true, vol:0.45};
      if(o.autoNext === undefined) o.autoNext = true;
      o.roundBase = Math.max(0, +o.roundBase || 0);   // 本轮起点（当时的 today.sec），用于扣减加练时长
      if(!validDay(o.created) || o.created>today()){
        const known=[today(),o.today.d,...Object.keys(o.history),...(o.makeups || []),...Object.keys(o.makeupTasks || {})];
        o.created=known.filter(validDay).sort()[0];
      }
      trackGoals(o);
      return o;
    }
  }catch(e){}
  return fresh();
}
// 保留最近七个可补日和今天的目标。正数为分钟，负数为题数，自由练习按 15 分钟补。
function goalCode(state){
  return state.dailyMode==="count" ? -state.dailyCount : state.dailyMode==="free" ? 15 : state.dailyMin;
}
function validGoal(code){
  return Number.isInteger(code) && ((code>=1 && code<=120) || (code<=-5 && code>=-2000));
}
function trackGoals(state){
  const tk=today(), old=state.goals || {}, goals={};
  let last=goalCode(state);
  // 跳过几天没打开时，沿用最后一次保存的设置。
  for(let i=7;i>0;i--){
    const day=shiftDay(tk,-i);
    if(day<state.created) continue;
    if(validGoal(old[day])) last=old[day];
    goals[day]=last;
  }
  goals[tk]=goalCode(state);
  state.goals=goals;
}
// 对同一档案先核对上次读写的内容，旧页面不允许覆盖别处的新进度。
function currentCopy(){
  if(stalePage) return false;
  if(localStorage.getItem(KEY)===diskSnapshot) return true;
  stalePage=true;
  if(typeof location.reload==="function"){
    alert("另一页面已更新这个档案。本页将重新载入，避免覆盖新进度。");
    location.reload();
  }
  return false;
}
window.addEventListener("storage",e=>{
  if(e.key===KEY && document.visibilityState==="visible") currentCopy();
});
// 每天仅存已结算的常规练习和重练秒数。补练有独立的毫秒日志。
function readSeconds(source){
  const out={}, now=today();
  for(const [day,n] of Object.entries(source || {})){
    if(validDay(day) && day<=now && Number.isSafeInteger(n) && n>0 && n<=86400)out[day]=n;
  }
  return out;
}
function recordSeconds(state){
  const {d,sec,rs}=state.today || {}, n=(+sec||0)+(+rs||0);
  if(n>0 && Number.isSafeInteger(n) && n<=86400 && validDay(d) && d<=today()){
    const log=state.practiceSeconds ||= {};
    log[d]=Math.max(log[d]||0,n);
  }
}
function save(){
  if(!currentCopy()) return false;
  recordSeconds(S);
  if(!S.goals || S.goals[today()]!==goalCode(S)) trackGoals(S);
  const data=JSON.stringify(S);
  if(data!==diskSnapshot){
    localStorage.setItem(KEY,data);
    diskSnapshot=data;
  }
  return true;
}
function today(){ const d=new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
/** 今日状态：fo/fa = 今日首答答对数 / 首答总题数（只在这题第一次作答时计一次） */
function freshToday(){ return { d: today(), n: 0, sec: 0, rs: 0, rn: 0, fo: 0, fa: 0 }; }
function dateKey(d){ return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
/** 每答对一题记一次：同时更新今日计数和活跃地图的按日历史 */
function markDone(){
  if(importUndo) clearUndoImport();          // 一旦产生新题，导入撤销即失效（D-02）
  if(S.today.d !== today()) S.today = freshToday();
  /* 错题重练不占正题额度：题数与时长都单独记账（rn / rs），
     today.n / today.sec 只反映正题——环形进度、「还差几题」、倒计时额度都只认正题。
     活跃地图仍按「当天一共练了多少」合并两本账，只做了重练的一天不会显示成空白。 */
  if(makeupDay){
    makeupRow().n++;
    // 旧正题快照不能再把补练做完的题排到队首。
    if(validSess()) S.sess.rebuild = true;
    return;
  }
  if(customMode) S.today.rn = (S.today.rn || 0) + 1;
  else S.today.n++;
  if(!S.history) S.history = {};
  S.history[today()] = (+S.history[today()] || 0) + 1;
}
function lvSt(i){
  let st=S.st[i];
  if(!st || typeof st!=="object" || Array.isArray(st)) st=S.st[i]={pass:1, done:{}};
  if(!st.done || typeof st.done!=="object") st.done={};
  st.pass=Math.min(10,Math.max(1,Math.round(+st.pass) || 1));
  return st;
}
/** 每轮目标：前 9 轮按 100×轮次递增；最后一轮直接做满整档，
 *  把题库末尾那 19~23 道零头也刷完（否则 6124 题永远只能覆盖 6000 题）。
 *  手动设置进度、进入下一轮的文案都走这里，避免同一个上限写死在多处。 */
function goalOf(i, pass){ return pass >= 10 ? DATA[i].n : Math.min(100*pass, DATA[i].n); }
// wrong 保持旧版的题号 → 错因。复习记录独立保存，旧错题没有日期，今天即可复习。
function readReviews(wrong, source){
  const out = {};
  for(const [lv, rows] of Object.entries(source || {})){
    if(!DATA[lv]?.p || !wrong[lv]) continue;
    for(const [i, row] of Object.entries(rows || {})){
      const problem = DATA[lv].p[i];
      if(!problem || !wrong[lv][i] || !row) continue;
      const rec = {};
      for(const key of ["miss","first","second","done","seen"]){
        if(validDay(row[key])) rec[key] = row[key];
      }
      if(rec.first && rec.first <= rec.miss) delete rec.first;
      if(!rec.first || rec.second < shiftDay(rec.first,3)) delete rec.second;
      if(!rec.first || rec.done < shiftDay(rec.second || rec.first,rec.second ? 7 : 3)) delete rec.done;
      if(Number.isSafeInteger(row.errors) && row.errors>0) rec.errors=row.errors;
      if(Array.isArray(row.err) && validError(problem,row.err)) rec.err=row.err;
      (out[lv] ||= {})[i] = rec;
    }
  }
  return out;
}
function answerLines(problem){
  return problem.qa?.length ? problem.qa : [problem.q || []];
}
// 在原 19 路坐标上变换所有分支，复盘时把错点映射回原题。
function orientPoint([y,x,...tail],t){
  if(t&4) [y,x]=[x,y];
  return [t&1 ? 18-y : y,t&2 ? 18-x : x,...tail];
}
function inversePoint(y,x,t){
  if(t&1)y=18-y;
  if(t&2)x=18-x;
  return t&4 ? [x,y] : [y,x];
}
function orientProblem(p,t){
  if(!t) return p;
  const transform=line=>line.map(a=>orientPoint(a,t));
  return {...p,s:transform(p.s),q:transform(p.q),qa:p.qa?.map(transform)};
}
// END orientation
function reviewOrientation(p){
  const signature=s=>s.map(([y,x,c])=>c*400+y*19+x).sort((a,b)=>a-b).join();
  const original=signature(p.s), start=Math.floor(Math.random()*7);
  for(let offset=0;offset<7;offset++){
    const t=1+(start+offset)%7;
    if(signature(p.s.map(a=>orientPoint(a,t)))!==original)return t;
  }
  return 0;
}
function reviewOf(lv,i){ return S.review?.[lv]?.[i] || {}; }
function reviewDue(rec){
  const due = rec.second ? shiftDay(rec.second,7) : rec.first ? shiftDay(rec.first,3) : rec.miss ? shiftDay(rec.miss,1) : "";
  // 在复盘里看过正解，当天重练不算独立答对。
  return rec.seen && rec.seen >= due ? shiftDay(rec.seen,1) : due;
}
function wrongOf(lv, mastered=false){
  return Object.keys(S.wrong[lv] || {}).map(Number).filter(i=>
    Number.isInteger(i) && DATA[lv].p[i] && !!reviewOf(lv,i).done === mastered);
}
function resetReview(reason){
  const rows = S.wrong[S.lv] ||= {};
  if(!rows[curIdx] || (reason && reason!=="看答案")) rows[curIdx] = reason;
  const rec = {miss:today(),errors:(reviewOf(S.lv,curIdx).errors || 0)+1};
  if(firstError) rec.err = firstError;
  (S.review[S.lv] ||= {})[curIdx] = rec;
}
function recordSolution(){
  if(!S.wrong[S.lv]?.[curIdx]){
    if(wrongThisQ >= 3) resetReview("试错 " + wrongThisQ + " 次");
    return;
  }
  if(wrongThisQ) return; // 已在第一个有效错点重置，不能重复累计
  const rec = reviewOf(S.lv,curIdx), day = today();
  if(rec.done || day < reviewDue(rec)) return;
  if(rec.second) rec.done = day;
  else if(rec.first) rec.second = day;
  else rec.first = day;
  (S.review[S.lv] ||= {})[curIdx] = rec;
}
/** 每题的首答记录：[首答是否对(1/0/null未判), 累计错点, 首手耗时ms, 最近做对日期] */
function qRec(lv, idx){
  if(!S.q[lv]) S.q[lv] = {};
  let r = S.q[lv][idx];
  if(!Array.isArray(r)){ r = [null, 0, 0, 0]; S.q[lv][idx] = r; }
  return r;
}
/** 首答正确率——唯一能区分"会"和"记得上次点这里"的指标 */
function firstStat(lv){
  const o = S.q[lv] || {};
  let okN = 0, allN = 0;
  for(const k in o){
    const r = o[k];
    if(!Array.isArray(r)) continue;      // 旧格式 / 损坏记录跳过，别让首页渲染整段崩掉
    const f = r[0];
    if(f === 1 || f === 0){ allN++; if(f === 1) okN++; }
  }
  return allN ? {rate: Math.round(okN/allN*100), okN, allN} : null;
}
/** 本轮要做哪些题号（0-based）：第 1 题到目标题。
 *  到期复习有自己的队列，正题始终按题号走。 */
function planList(i){
  const st = lvSt(i), g = goalOf(i, st.pass);
  const idx = []; for(let k=0;k<g;k++) idx.push(k);
  return idx;
}
/** 本轮是否真的全部做完。
 *  判据只能用「本轮还有没有未做的题」，**不能拿队列空代替**：
 *  固定题数模式下队列只是今天这一批（start 里 all.slice(0, dailyCount)），
 *  错题重练的队列更是本档的错题号，两种都不代表一轮走完。
 *  所有「进入下一轮」的入口都走这里，避免各处口径再分叉。 */
function roundAllDone(i){
  const st = lvSt(i);
  return planList(i).every(k => st.done[k]);
}

/* ---------- 首页 ---------- */
/** 今日剩余行：分母（目标题数/目标时长）已由环形副标给出，这里只写还差多少，不重复报目标 */
function targetLine(){
  const doneSec = S.today.d === today() ? (S.today.sec || 0) : 0;
  if(S.dailyMode === "count"){
    const left = Math.max(0, S.dailyCount - S.today.n);
    return left ? "还差 " + left + " 题" : "已达标";
  }
  if(S.dailyMode === "time"){
    const targetSec = S.dailyMin * 60;
    if(doneSec >= targetSec) return "已达标，可再练 " + S.dailyMin + " 分";
    const left = targetSec - doneSec;
    return doneSec ? "还差 " + (left%60 ? duration(left*1000) : left/60 + " 分") : "5–15 均可";
  }
  return "不限量";
}
/** 顶部"当前练习"那一行 + 切换面板 */
function renderWho(){
  const cur = PID;
  document.getElementById("whoName").textContent = pname(cur);
  const arr = profiles();
  let html = '<div class="whoTip">每个孩子各存一份独立进度 · 点名字切换，或新增一个</div>';
  arr.forEach(p=>{
    let sub = "还没开始";
    try{
      const o = JSON.parse(localStorage.getItem(keyOf(p.id)) || "null");
      if(o && o.st){
        let done = 0;
        Object.keys(o.st).forEach(k=>{ done += Object.keys(o.st[k].done || {}).length; });
        const lv = Number.isInteger(o.lv) ? Math.max(0, Math.min(DATA.length-1, o.lv)) : 0;
        const pass = (o.st[lv] && o.st[lv].pass) || 1;
        sub = `当前档第 ${pass} 轮 · 累计 ${done} 题`;
      }
    }catch(e){}
    html += `<div class="prow${p.id === cur ? " on" : ""}" data-id="${p.id}">` +
            `<span class="pn">${esc(p.name)}</span><span class="pm">${sub}</span>` +
            `<button class="px" data-a="rename">改名</button>` +
            (arr.length > 1 ? `<button class="px" data-a="del">删除</button>` : "") +
            `</div>`;
  });
  html += `<button class="padd" id="padd">＋ 新增一个孩子</button>`;
  const panel = document.getElementById("whoPanel");
  panel.innerHTML = html;

  panel.querySelectorAll(".prow").forEach(row=>{
    const id = row.dataset.id;
    row.onclick = (ev)=>{
      const a = ev.target.dataset ? ev.target.dataset.a : "";
      if(a === "rename"){
        const n = prompt("把「" + pname(id) + "」改成什么名字？", pname(id));
        if(n && n.trim()){ renameProfile(id, n.trim()); renderHome(); }
        return;
      }
      if(a === "del"){
        if(confirm("删除「" + pname(id) + "」的全部进度？无法恢复。")) delProfile(id);
        return;
      }
      switchProfile(id);
      panel.classList.add("hide");
    };
  });
  const add = document.getElementById("padd");
  if(add) add.onclick = ()=>{
    const n = prompt("新孩子的名字（用来区分各自的进度）", "");
    if(n === null) return;
    addProfile((n || "").trim());
    panel.classList.add("hide");
  };
}
function renderHome(){
  if(!S.checkinVersion){
    // 旧档可能同时存在正常打卡和补卡，升级时按和导入相同的规则修正。
    if(S.makeups?.length || S.makeupTasks) mergeCheckins({});
    S.checkinVersion=1;
    save();
  }
  if(Medals.init(S))save();
  renderWho();
  const box = document.getElementById("lvbox"); box.innerHTML = "";
  DATA.forEach((L,i)=>{
    const st = lvSt(i), g = goalOf(i, st.pass), d = Object.keys(st.done).length;
    const b = document.createElement("button");
    b.className = (i===S.lv ? "on":"");
    // 进度条表示"这一轮做完多少"（不是第几轮——那个上面文字已经写了）
    const pct = g ? Math.min(100, Math.round(d / g * 100)) : 0;
    b.title = `${L.lb} · 第 ${st.pass} 轮 · 已完成 ${d}/${g} 题`;
    b.innerHTML = `<span class="n">${L.lb}</span><span class="m">${L.n} 题 · 第${st.pass}轮</span>` +
                  `<span class="lvb"><i style="width:${pct}%"></i></span>`;
    b.onclick = ()=>{ S.lv=i; save(); renderHome(); };
    box.appendChild(b);
  });

  if(S.today.d !== today()){ S.today = freshToday(); S.roundBase=0; save(); }
  else if(!S.goals || !S.goals[today()]) save();

  const st = lvSt(S.lv), L = DATA[S.lv], g = goalOf(S.lv, st.pass);
  const list = planList(S.lv).filter(k=>!st.done[k]);
  const doneN = Object.keys(st.done).length;

  // 环形 = 「今天」目标的完成度，跟着「按什么停」走：
  //   count 模式按题数、time 模式按分钟、free 模式只报已做量。
  //   （旧版固定用 300 秒，与 count 模式对不上；达标后环也不动，失去反馈作用）
  const todaySec = S.today.sec || 0;
  const todayN = S.today.n || 0;
  let ringPct = 0, ringBig = "", ringSub = "今天";
  if (S.dailyMode === "count") {
    const gN = Math.max(1, +S.dailyCount || DAILY);
    ringPct = Math.min(100, todayN / gN * 100);
    ringBig = todayN + "/" + gN;
    ringSub = "今日题数";
  } else if (S.dailyMode === "time") {
    const gM = Math.max(1, +S.dailyMin || 10);
    ringPct = Math.min(100, (todaySec / 60) / gM * 100);
    ringBig = todaySec < 60 ? todaySec + " 秒" : Math.floor(todaySec / 60) + " 分";
    ringSub = "今日 / " + gM + " 分";
  } else {
    // 自由模式没有目标：环不画完成度（只留底环），中心只报今日累计题数。
    // 旧版按写死的 DAILY=20 题算百分比，与「不限量」文案自相矛盾。
    ringPct = 0;
    ringBig = todayN + " 题";
    ringSub = "今日 · 不限量";
  }
  const C = 2 * Math.PI * 42;
  const fg = document.getElementById("ringfg");
  fg.setAttribute("stroke-dasharray", (C*ringPct/100).toFixed(1) + " " + C.toFixed(1));
  document.getElementById("ringpct").textContent = ringBig;
  document.getElementById("ringsub").textContent = ringSub;
  const todayRn = S.today.rn || 0;
  document.getElementById("ptoday").textContent =
      (todaySec < 60 ? todaySec + " 秒" : Math.round(todaySec/60) + " 分") +
      " · " + S.today.n + " 题" +
      (todayRn ? " · 重练 " + todayRn + " 题" : "");
  document.getElementById("ptarget").textContent = targetLine();

  document.getElementById("ppass").textContent = st.pass;
  document.getElementById("pinfo").textContent = L.lb;                 // 级别名单独占右侧，避免长句折行
  document.getElementById("pdone").textContent = doneN;
  document.getElementById("pgoal").textContent = g;
  document.getElementById("pundone").textContent = list.length;

  const fs = firstStat(S.lv);
  document.getElementById("pfirst").textContent =
      fs ? `${fs.rate}%（${fs.okN}/${fs.allN}）` : "还没有记录";
  // 今日首答：本级那个是历史累积，家长想看的是"今天这一轮做得怎么样"
  const tf = (S.today && S.today.d === today()) ? (S.today.fa || 0) : 0;
  const to = (S.today && S.today.d === today()) ? (S.today.fo || 0) : 0;
  const ptf = document.getElementById("ptodayfirst");
  if(ptf) ptf.textContent = tf
      ? Math.round(to / tf * 100) + "%（" + to + "/" + tf + "）"
      : "今天还没有首答";

  const rb = document.getElementById("rounds"); rb.innerHTML = "";
  for(let k=1;k<=10;k++){
    const d = document.createElement("div");
    d.className = "rnd" + (k < st.pass ? " done" : "") + (k === st.pass ? " cur" : "");
    d.textContent = k < st.pass ? "✓" : k;
    rb.appendChild(d);
  }

  renderWrong();
  syncDaily();
  syncAuto();
  syncSfx();
  const doneAll = list.length === 0;
  document.getElementById("start").classList.toggle("hide", doneAll);
  document.getElementById("nextpass").classList.toggle("hide", !doneAll);
  document.getElementById("roundDone").classList.toggle("hide", !doneAll);
  if(doneAll){
    const fs2 = firstStat(S.lv);
    document.getElementById("rdTitle").textContent = st.pass >= 10
      ? "✓ 第 10 轮完成 · 本级毕业 🎉"
      : "✓ 第 " + st.pass + " 轮完成";
    document.getElementById("rdInfo").textContent =
      g + " 题做完" +
      (fs2 ? " · 累计首答正确率 " + fs2.rate + "%" : "") +
      " · 待复习 " + wrongOf(S.lv).length + " 道";
    document.getElementById("nextpass").textContent = st.pass >= 10
      ? "本级 10 轮已走完"
      : "进入第 " + (st.pass + 1) + " 轮（要做 " + goalOf(S.lv, st.pass + 1) + " 题）";
    document.getElementById("nextpass").disabled = st.pass >= 10;
  }
  const sn = list.length ? validSess() : null;
  if(list.length && sn){
    if(S.dailyMode === "time"){
      const mm = Math.floor((sn.left || 0) / 60000), ss = Math.floor(((sn.left || 0) % 60000) / 1000);
      document.getElementById("start").textContent =
          "继续上次（还剩 " + mm + ":" + String(ss).padStart(2, "0") + "）";
    } else {
      document.getElementById("start").textContent = "接着上次";
    }
  } else {
    document.getElementById("start").textContent = "开始做题";
  }
  renderCalendar();
  window.Kids?.home();
}
// 正常打卡看 history。补练按漏打日期建任务，log 按实际练习日期记账。
const MAKEUP_LIMIT = 4;
let makeupDay = "", practiceDate = "";
function validDay(day){
  return typeof day==="string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && shiftDay(day,0)===day;
}
// 存档与活跃地图进度码共用校验，避免损坏的记录影响日历。
function readMakeupLog(day,source){
  const log={};
  for(const [d,row] of Object.entries(source || {})){
    if(validDay(d) && d>day && d<=shiftDay(day,7) && row &&
       Number.isSafeInteger(row.ms) && row.ms>=0 && row.ms<=86400000 &&
       Number.isSafeInteger(row.n) && row.n>=0 && row.n<=100000) log[d]={n:row.n,ms:row.ms};
  }
  return log;
}
function readMakeupTasks(tasks, days){
  const out={};
  for(const [day,t] of Object.entries(tasks || {})){
    if(!validDay(day) || !t || !t.log || !Number.isInteger(t.goal)) continue;
    if(t.mode==="time" ? (t.goal<60000 || t.goal>7200000 || t.goal%60000) :
        (t.mode!=="count" || t.goal<5 || t.goal>2000)) continue;
    const log=readMakeupLog(day,t.log);
    const task={mode:t.mode,goal:t.goal,log};
    if(t.reserved===true) task.reserved=true;
    if(t.previous) task.previous=readMakeupLog(day,t.previous);
    if(t.finished){
      if(!days.includes(day) || !log[t.finished] || !validDay(t.finished)) continue;
      task.finished=t.finished;
    } else if(days.includes(day)) continue;
    out[day]=task;
  }
  return out;
}
function makeupDays(){ return Array.isArray(S.makeups) ? S.makeups : []; }
function makeupLeft(day){
  // 已完成（含老版）和已扣次的任务按漏打日期去重。过期不返还。
  const charged=new Set(makeupDays());
  for(const [d,t] of Object.entries(S.makeupTasks || {})) if(t.reserved) charged.add(d);
  let left=MAKEUP_LIMIT;
  for(const d of charged) if(d.slice(0,7)===day.slice(0,7)) left--;
  return Math.max(0,left);
}
function makeupTask(day){ return (S.makeupTasks || {})[day]; }
function makeupUsed(tk){
  // 老版只能补昨天，只有漏打日期时可反推出操作日。
  return makeupDays().some(day=>(makeupTask(day)?.finished || shiftDay(day,1)) === tk);
}
function makeupBlock(day, tk){
  if(day >= tk) return "只能补今天之前的日期";
  if(S.history[day] > 0) return "当天已打卡";
  if(makeupDays().includes(day)) return "已补卡";
  if(day<S.created) return "这个日期早于建档日，不能补卡";
  if(day < shiftDay(tk,-7)) return makeupTask(day)?.reserved ? "补练已过期，次数不返还" : "已超过 7 天补卡期限";
  if(!makeupTask(day)?.reserved && !makeupLeft(day)) return monthName(day) + "补卡次数已用完";
  if(makeupUsed(tk)) return day===shiftDay(tk,-7) ?
    "今天已完成一次补卡，所选日期今天到期，无法再补" : "今天已完成一次补卡，明天可再补";
  return "";
}
function newMakeup(day){
  const code=S.goals?.[day] ?? goalCode(S);
  return {mode:code<0 ? "count" : "time", goal:code<0 ? -code : code*60000, log:{}};
}
function dueText(day,tk){
  const end=shiftDay(day,7);
  return end===tk ? "今天到期" : end===shiftDay(tk,1) ? "明天到期" : end+" 到期";
}
function makeupTotal(task){
  let n=0, ms=0;
  for(const row of Object.values(task.log)){ n+=row.n; ms+=row.ms; }
  return {n,ms};
}
function makeupWork(){
  const totals = {};
  for(const task of Object.values({...S.extraWork,...S.makeupTasks})){
    for(const log of [task.log,task.previous || {}]) for(const [day,row] of Object.entries(log)){
      const sum = totals[day] || (totals[day]={n:0,ms:0});
      sum.n+=row.n; sum.ms+=row.ms;
    }
  }
  return totals;
}
// 日历按补卡归属日显示。只挪已完成任务的本次记录，实际日志、未达标和冲突记录不变。
function calendarCounts(work){
  const hist={...S.history};
  for(const [day,row] of Object.entries(work)) hist[day]=(+hist[day] || 0)+row.n;
  for(const day of makeupDays()){
    const task=makeupTask(day);
    if(!task?.finished) continue;
    for(const [date,row] of Object.entries(task.log)){
      hist[date]-=row.n;
      hist[day]=(+hist[day] || 0)+row.n;
    }
  }
  return hist;
}
function duration(ms){
  const s=Math.floor(ms/1000);
  return Math.floor(s/60) + "分" + String(s%60).padStart(2,"0") + "秒";
}
function makeupTarget(task){
  return task.mode === "count" ? task.goal + " 题" : (task.goal/60000) + " 分钟";
}
function makeupProgress(task){
  const {n,ms}=makeupTotal(task);
  return (task.mode === "count" ? n + " 题" : duration(ms)) + " / " + makeupTarget(task);
}
function monthName(day){ return Number(day.slice(5,7)) + " 月"; }

const makeupDialog = document.getElementById("makeupDialog");
function makeupMessage(title, info, label, action, back="取消"){
  document.getElementById("makeupTitle").textContent = title;
  document.getElementById("makeupInfo").textContent = info;
  const go=document.getElementById("makeupGo"), cancel=document.getElementById("makeupCancel");
  cancel.textContent = action ? back : "知道了";
  cancel.onclick = ()=>makeupDialog.close();
  go.classList.toggle("hide", !action);
  go.textContent = label || "";
  go.onclick = ()=>{ makeupDialog.close(); if(action) action(); };
  makeupDialog.showModal();
}
function openMakeup(day){
  const tk=today(), task=makeupTask(day), reason=makeupBlock(day,tk);
  const work=makeupWork()[day];
  const actual="当天常规练习及重练 " + (S.history[day] || 0) + " 题" +
    (work ? "\n当天另做补练 " + work.n + " 题 · " + duration(work.ms) : "");
  if(reason){
    if(task?.finished && makeupDays().includes(day)){
      const {n,ms}=makeupTotal(task);
      const lines=Object.entries(task.log).sort().filter(([,row])=>row.n || row.ms)
        .map(([date,row])=>date+"　"+row.n+" 题 · "+duration(row.ms));
      return makeupMessage(day+" · 已补卡","补练合计 "+n+" 题 · "+duration(ms)+"\n\n实际练习日期\n"+lines.join("\n"));
    }
    let info=actual + "\n" + reason;
    if(task){
      const {n,ms}=makeupTotal(task);
      info+="\n" + (task.finished ? task.finished + " 补卡完成" : "已补练") + " · " + n + " 题 · " + duration(ms);
    }
    return makeupMessage(day,info);
  }
  const target=task || newMakeup(day);
  const reserved=!!task?.reserved, left=makeupLeft(day);
  const expiring=shiftDay(tk,-7);
  const warning=day!==expiring && !makeupBlock(expiring,tk) ?
    "\n注意，"+expiring.slice(5)+" 今天到期。先完成本次，今天就不能再补那天。" : "";
  const details="训练进度　" + makeupProgress(target) + "\n" +
    (reserved ? monthName(day)+"剩余 "+left+" 次，本次续练不再扣次。" :
      (task ? "旧任务尚未扣次。" : "")+"开始即扣 "+monthName(day)+" 1 次，扣后剩 "+(left-1)+" 次。") +
    "\n"+dueText(day,tk)+"，过期不退次。"+warning+
    "\n不抵扣今日任务。"+(target.mode==="time" ? "计时补练至少做对 1 题。" : "");
  makeupMessage("补卡训练 · " + day,details,task ? "继续补练" : "开始补练",()=>{
    if(!currentCopy()) return;
    if(tk!==today() || makeupBlock(day,today())) return renderHome();
    if(roundAllDone(S.lv)) return makeupMessage("本轮已完成","请先在首页进入下一轮或切换级别，再点日期补练。");
    if(importUndo) clearUndoImport();
    if(!S.makeupTasks) S.makeupTasks={};
    if(S.extraWork?.[day]){
      // 冲突记录的练习量保留，重新补这一天时从零开始。
      target.previous=S.extraWork[day].log;
      delete S.extraWork[day];
    }
    target.reserved=true;
    S.makeupTasks[day]=target;
    if(!save()) return;
    makeupDay=day; practiceDate=tk;
    startPractice();
  });
}
document.getElementById("cal").onclick=e=>{
  const cell=e.target.closest("button[data-day]");
  if(cell) openMakeup(cell.dataset.day);
};
function calcStreak(){
  const hist = S.history || {};
  const d = new Date(); d.setHours(0,0,0,0);
  if(!hist[dateKey(d)]) d.setDate(d.getDate()-1);
  let s = 0;
  while(hist[dateKey(d)] > 0 || makeupDays().includes(dateKey(d))){ s++; d.setDate(d.getDate()-1); }
  return s;
}
/* ---------- 活跃地图 ----------
 * 默认「本月」；「近 12 周」滚动窗口（84 格，跨月连续可见）作为下钻。
 * 未来日单独标记，不与「未做」混色；色阶按实际训练量分档，图例标区间。
 * 视图偏好只存运行时，不写进存档，旧存档天然兼容。 */
const MAP_WEEKS = 12;
let mapView = "month";
/** 做题数 → 色阶：1-50 / 51-100 / 101-150 / 151-200 / 200+ 题（每 50 一档）。
 *  200+ 跳过 lv5 直接用最深色（heat6），否则 200+ 和 151-200 只差一档，看不出"最深"。
 *  以前 31 题就封顶，一天做 31 题和做 200 题颜色一样；
 *  也试过 31-100/101-200 这种分法，前几档跨 5/10/15、后面突然跨 70/100，看着很别扭。 */
function heatLevel(n){
  n = +n || 0;
  if(n === 0) return 0;
  if(n <= 50) return 1;      // 每 50 题一档
  if(n <= 100) return 2;
  if(n <= 150) return 3;
  if(n <= 200) return 4;
  return 6;                  // 200+ 用最深色（跳过 5，让最深档明显更沉）
}
function calCell(key, label, hist, tk){
  const n = +(hist[key] || 0);
  if(key > tk) return '<div class="cell lv0 fut"><span>' + label + '</span></div>';
  const made=makeupDays().includes(key), pending=makeupTask(key);
  const available=!makeupBlock(key,tk);
  const onlyMakeup=n>0 && !(S.history[key]>0);
  const state=made ? "已补" : available ? (pending ? "续练" : "可补") : onlyMakeup ? "仅补练" : "";
  const cls=made ? "makeup" : available ? "available" : "lv" + heatLevel(onlyMakeup ? 0 : n) + (key===tk ? " cur" : "");
  const detail=made ? (n || "")+"<small>（补）</small>" : state || n;
  const title=key + " · " + n + " 题" + (state ? " · " + state : "");
  return '<button type="button" class="cell ' + cls + '" data-day="' + key + '" title="' + title +
         '" aria-label="' + title + '"><span>' + label + '</span>' +
         (detail ? '<em>' + detail + '</em>' : '') + '</button>';
}
/** 近 12 周：以「今天所在周的周一」往前 11 周为起点，共 84 格，行=周、列=星期 */
function renderRolling(hist, tk){
  const end = new Date(); end.setHours(0,0,0,0);
  const back = (end.getDay()+6)%7 + (MAP_WEEKS-1)*7;
  const start = new Date(end); start.setDate(end.getDate() - back);
  let html = "", q = 0, d = 0, hasMakeup = false;
  for(let i=0;i<MAP_WEEKS*7;i++){
    const day = new Date(start); day.setDate(start.getDate() + i);
    const key = dateKey(day);
    if(key <= tk){ const n = +(hist[key] || 0); q += n; if(n > 0) d++; }
    if(makeupDays().includes(key)) hasMakeup=true;
    html += calCell(key, day.getDate(), hist, tk);
  }
  return {html, q, d, hasMakeup};
}
/** 本月：保留自然月口径，仅补未来日标记 */
function renderMonth(hist, tk){
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const lead = (new Date(y,m,1).getDay()+6)%7;
  const days = new Date(y,m+1,0).getDate();
  let html = "", q = 0, d = 0, hasMakeup = false;
  for(let i=0;i<lead;i++) html += '<div class="cell empty"></div>';
  for(let i=1;i<=days;i++){
    const key = y + "-" + String(m+1).padStart(2,"0") + "-" + String(i).padStart(2,"0");
    if(key <= tk){ const n = +(hist[key] || 0); q += n; if(n > 0) d++; }
    if(makeupDays().includes(key)) hasMakeup=true;
    html += calCell(key, i, hist, tk);
  }
  return {html, q, d, hasMakeup};
}
/** 近 12 周每日明细：折叠表，完整 YYYY-MM-DD，触屏可读（A-08） */
function renderCalDetail(hist, tk){
  const end = new Date(); end.setHours(0,0,0,0);
  const back = (end.getDay()+6)%7 + (MAP_WEEKS-1)*7;
  const start = new Date(end); start.setDate(end.getDate() - back);
  let html = '<table class="calTable"><thead><tr><th scope="col">日期</th><th scope="col">题数</th><th scope="col">状态</th></tr></thead><tbody>';
  for(let i=0;i<MAP_WEEKS*7;i++){
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = dateKey(d), n = +(hist[key] || 0), fut = key > tk;
    html += '<tr><td>' + key + '</td><td>' + (fut ? "—" : n + " 题") + '</td><td>' +
            (fut ? "未到" : (makeupDays().includes(key) ? "已补卡" : S.history[key] > 0 ? "已打卡" : n ? "仅补练" : "未做")) + '</td></tr>';
  }
  html += '</tbody></table>';
  document.getElementById("calDetail").innerHTML = html;
}
function renderCalendar(){
  const tk=today(), first=shiftDay(tk,-7), work=makeupWork();
  const hist=calendarCounts(work);
  const extra=document.getElementById("makeupToday");
  extra.classList.toggle("hide", !work[tk] || !(work[tk].ms || work[tk].n));
  extra.textContent=work[tk] ? "今日另补练 " + duration(work[tk].ms) + " · " + work[tk].n + " 题" : "";
  document.getElementById("makeupStatus").textContent="本月剩余 " + makeupLeft(tk) + " / " + MAKEUP_LIMIT + " 次";
  const hints=[];
  if(makeupUsed(tk)) hints.push("今天已完成一次补卡");
  if(!makeupLeft(tk)) hints.push("本月次数已用完，已扣次的任务可在期限内续练");
  if(first.slice(0,7)!==tk.slice(0,7)) hints.push("上月余 " + makeupLeft(first) + " 次，点「近 12 周」查看");
  for(let i=7;i>0;i--){
    const day=shiftDay(tk,-i), task=makeupTask(day);
    if(makeupBlock(day,tk)) continue;
    if(task || i>=6) hints.push(day.slice(5)+" "+dueText(day,tk)+(task ? "，已练 "+makeupProgress(task) : ""));
  }
  document.getElementById("makeupHint").textContent=hints.join(" · ");
  document.getElementById("cal").dataset.today=tk;
  const rolling = mapView === "rolling";
  const r = rolling ? renderRolling(hist, tk) : renderMonth(hist, tk);
  const cal = document.getElementById("cal");
  cal.classList.toggle("rolling", rolling);
  cal.innerHTML = r.html;
  renderCalDetail(hist, tk);
  document.getElementById("statLabel").textContent = rolling ? "近 12 周累计" : "本月累计";
  document.getElementById("calHint").textContent = rolling
    ? "每行一周，共 12 周；虚线格是还没到的日子，不计入累计。补卡成功后，题数计入漏打日期"
    : "虚线格是还没到的日子，不计入累计；补卡成功后，题数计入漏打日期。切「近 12 周」可跨月补卡";
  document.getElementById("monthstat").textContent = r.q + " 题 · " + r.d +
      (r.hasMakeup ? " 天有记录" : " 天有做题");
  document.getElementById("streak").textContent = "连续 " + calcStreak() + " 天";
  document.getElementById("vRolling").classList.toggle("on", rolling);
  document.getElementById("vMonth").classList.toggle("on", !rolling);
}
document.getElementById("vRolling").onclick = ()=>{ mapView = "rolling"; renderCalendar(); };
document.getElementById("vMonth").onclick   = ()=>{ mapView = "month";   renderCalendar(); };
function syncAuto(){
  const on = S.autoNext !== false;
  const b = document.getElementById("autoBtn");
  b.textContent = on ? "开" : "关";
  b.classList.toggle("on", on);
}
function syncSfx(){
  const s = S.sfx || {on:true, vol:0.45};
  const vol = s.vol == null ? 0.45 : +s.vol;
  const on = s.on !== false && vol > 0.001;   // 音量为 0 时不算「开」
  const b = document.getElementById("sfxBtn");
  b.textContent = on ? "开" : "关";
  b.classList.toggle("on", on);
  document.getElementById("sfxVol").value = Math.round(vol * 100);
}
function syncDaily(){
  document.getElementById("rowCount").style.display = S.dailyMode==="count" ? "flex" : "none";
  document.getElementById("rowTime").style.display = S.dailyMode==="time" ? "flex" : "none";
  document.getElementById("mFree").classList.toggle("on", S.dailyMode==="free");
  document.getElementById("mCount").classList.toggle("on", S.dailyMode==="count");
  document.getElementById("mTime").classList.toggle("on", S.dailyMode==="time");
  const nc = document.getElementById("numCount"), nm = document.getElementById("numMin");
  // 先夹到合法值再回填；旧版把非法值塞给输入框后 value 变 ""，反向读回就成了 0
  S.dailyCount = clampCount(S.dailyCount);
  S.dailyMin = clampMin(S.dailyMin);
  nc.value = S.dailyCount;
  if(nm) nm.value = S.dailyMin;
  document.querySelectorAll("#rowCount .chip").forEach(c => c.classList.toggle("on", +c.dataset.n === S.dailyCount));
  document.querySelectorAll("#rowTime .chip").forEach(c => c.classList.toggle("on", +c.dataset.min === S.dailyMin));
}
document.getElementById("mFree").onclick = ()=>{ S.dailyMode="free"; save(); renderHome(); };
document.getElementById("mCount").onclick = ()=>{ S.dailyMode="count"; save(); renderHome(); };
document.getElementById("mTime").onclick = ()=>{ S.dailyMode="time"; save(); renderHome(); };
document.getElementById("numCount").onchange = (e)=>{
  S.dailyCount = clampCount(e.target.value); save(); renderHome();
};
document.querySelectorAll("#rowCount .chip").forEach(c=>{
  c.onclick = ()=>{ S.dailyCount = clampCount(c.dataset.n); save(); renderHome(); };
});
document.getElementById("numMin").onchange = (e)=>{
  const v = e.target.value;
  // 清空输入框时不改成 1 分钟（一删就跳值很难受），保留原值并回填
  S.dailyMin = String(v).trim() === "" ? S.dailyMin : clampMin(v);
  save(); renderHome();
};
document.querySelectorAll("#rowTime .chip").forEach(c=>{
  c.onclick = ()=>{ S.dailyMin = clampMin(c.dataset.min); save(); renderHome(); };
});
document.getElementById("autoBtn").onclick = ()=>{
  S.autoNext = (S.autoNext === false);   // 取反
  save(); renderHome();
};

document.getElementById("sfxBtn").onclick = ()=>{
  S.sfx = S.sfx || {on:true, vol:0.45};
  S.sfx.on = !S.sfx.on; save(); renderHome();
  if(S.sfx.on && (S.sfx.vol == null ? 0.45 : +S.sfx.vol) > 0.001) SFX.stone();
};
document.getElementById("sfxVol").oninput = (e)=>{
  S.sfx = S.sfx || {on:true, vol:0.45};
  S.sfx.vol = Math.max(0, Math.min(100, +e.target.value)) / 100;
  syncSfx();
};
document.getElementById("sfxVol").onchange = ()=>{ save(); SFX.stone(); };
/* 做完一轮时，在棋盘页直接进入下一轮（不必退回首页） */
document.getElementById("nextRound").onclick = ()=>{
  const st = lvSt(S.lv);
  if(st.pass >= 10) return;
  // 别只信按钮的显示状态：DOM 上可能留着上一次的按钮，点下去就是 pass++ + done 清空。
  // 自己再确认一遍本轮真的做完了（与首页那颗按钮同口径）。
  if(!roundAllDone(S.lv)) return;
  st.pass++; st.done = {}; clearSess(); save();
  document.getElementById("start").click();   // 复用 start：重建队列、重置计数、按今日剩余额度计时
};
document.getElementById("nextpass").onclick = ()=>{
  const st = lvSt(S.lv);
  if(st.pass >= 10){ alert("这一级 10 轮已走完，本级毕业 🎉"); return; }
  if(!roundAllDone(S.lv)) return;             // 同上：本轮没做完就不许推进
  // 本轮已经全部做完，进下一轮不会丢任何东西，直接推进，不再弹确认框
  st.pass++; st.done = {}; clearSess(); save(); renderHome();
};
/* ---------- 换设备：只搬「能接着做题」的核心进度 ----------
 * 默认传：档案名、今天已练时间、轮数、做过哪些题、待重做、模式与时长设置
 * 始终传补卡额度、任务及近 7 天打卡，错题记录和完整 180 天地图可选。
 * 不传：首答记录 q、会话快照 sess、音效设置 sfx
 * 今天压成 t:[日期,题数,秒数]，只在同一天生效、按 max 合并，重复扫码不会虚增。
 * 活跃地图压成 m:[末日, 每字符代表一天的 base36 串]，比 {"日期":题数} 小一个数量级。 */
/* 紧凑编码：done 通常是「0..N 连成一片」，存 1000 个键太浪费。
 * 改成 [轮数, 前沿, 缺口列表]；若缺口比题目还多（极端稀疏），用 [轮数, -1, 题号列表]。
 * 实测：单档 300 题 988 → 160 字符；六档各 1000 题 3404 → 180 字符。 */
function packSt(){
  const out = {};
  Object.keys(S.st || {}).forEach(k=>{
    const v = S.st[k] || {};
    const ids = Object.keys(v.done || {}).map(Number).sort((a,b)=>a-b);
    if(!ids.length){ out[k] = [v.pass || 1, 0]; return; }
    const front = ids[ids.length-1] + 1;
    const seen = new Set(ids);
    const holes = [];
    for(let i=0;i<front;i++) if(!seen.has(i)) holes.push(i);
    if(holes.length > ids.length) out[k] = [v.pass || 1, -1, ids];   // 稀疏时反而存题号更省
    else out[k] = holes.length ? [v.pass || 1, front, holes] : [v.pass || 1, front];
  });
  return out;
}
function unpackSt(o){
  const out = {};
  Object.keys(o || {}).forEach(k=>{
    const v = o[k];
    if(!Array.isArray(v)){ out[k] = {pass: (v && v.pass) || 1, done: Object.assign({}, (v && v.done) || {})}; return; }
    const pass = v[0] || 1, done = {};
    if(v[1] === -1){ (v[2] || []).forEach(i=>{ done[i] = 1; }); }
    else {
      const front = v[1] || 0, holes = new Set(v[2] || []);
      for(let i=0;i<front;i++) if(!holes.has(i)) done[i] = 1;
    }
    out[k] = {pass, done};
  });
  return out;
}
function packIdx(map){
  const out = {};
  Object.keys(map || {}).forEach(k=>{ out[k] = Object.keys(map[k] || {}).map(Number).sort((a,b)=>a-b); });
  return out;
}
function unpackIdx(o){
  const out = {};
  Object.keys(o || {}).forEach(k=>{
    const v = o[k], m = {};
    if(Array.isArray(v)) v.forEach(i=>{ m[i] = 1; });
    else Object.keys(v || {}).forEach(i=>{ m[i] = 1; });
    out[k] = m;
  });
  return out;
}
/* 活跃地图保留原来的 base36 串；超过 35 题的日期另存精确值，兼容旧码。 */
const MAP_MAX_DAYS = 180;
function shiftDay(dstr, delta){
  const p = String(dstr).split("-").map(Number);
  if(p.length !== 3 || p.some(x=>!Number.isFinite(x))) return dstr;
  const d = new Date(p[0], p[1]-1, p[2] + delta);
  return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0");
}
function packMap(length=MAP_MAX_DAYS){
  const h = S.history || {}, end = today(), days = [], high=[];
  for(let i=length-1;i>=0;i--){
    const v = +(h[shiftDay(end,-i)] || 0);
    if(Number.isSafeInteger(v) && v>35) high.push(i,v);
    days.push(Number.isFinite(v) ? Math.min(35, Math.max(0, v)) : 0);
  }
  let first = 0;
  while(first < days.length && !days[first]) first++;   // 前面连续没记录的天不用传
  if(first >= days.length) return null;
  const packed=[end, days.slice(first).map(v=>v.toString(36)).join("")];
  if(high.length) packed.push(high);
  return packed;
}
function unpackMap(m){
  const out = {};
  if(!Array.isArray(m) || typeof m[0] !== "string" || typeof m[1] !== "string") return out;
  const end = m[0], s = m[1];
  if(!validDay(end) || end>today() || s.length>MAP_MAX_DAYS) return out;
  for(let i=0;i<s.length && i<MAP_MAX_DAYS;i++){
    const v = parseInt(s[i], 36);
    if(!Number.isFinite(v) || v <= 0) continue;
    out[shiftDay(end, -(s.length-1-i))] = v;
  }
  if(Array.isArray(m[2])){
    for(let i=0;i<m[2].length && i<2*MAP_MAX_DAYS;i+=2){
      const offset=m[2][i], v=m[2][i+1];
      if(Number.isInteger(offset) && offset>=0 && offset<s.length && Number.isSafeInteger(v) && v>35)
        out[shiftDay(end,-offset)]=v;
    }
  }
  return out;
}

/** 名字来自另一台设备的二维码，按不可信输入处理：去控制字符、限长 16 字 */
function cleanName(s){
  return Array.from(String(s || "").replace(/[<>]/g, "").replace(/\s+/g, " "))
              .slice(0, 16).join("").trim();
}
/** 本机当前档是不是「刚装好、还没动过」？只有这种档才允许被导入时直接改名 */
function blankProfile(){
  if(!/^(孩子 \d+|1 号)$/.test(pname(PID))) return false;
  if(S.sess || makeupDays().length || Object.keys(S.makeupTasks || {}).length) return false;
  if(S.today && ((S.today.n || 0) || (S.today.sec || 0))) return false;
  const st = S.st || {};
  return !Object.keys(st).some(k => Object.keys((st[k] || {}).done || {}).length);
}
function makePortable(withWrong, withMap, withStudy=false){
  const t = (S.today && S.today.d === today()) ? S.today : {n:0, sec:0};
  const o = {v:3, kind:"portable", at:Date.now(), nm:cleanName(pname(PID)), created:S.created,
             lv:S.lv, mode:S.mode,
             dailyMode:S.dailyMode, dailyCount:S.dailyCount, dailyMin:S.dailyMin,
             t:[today(), t.n || 0, t.sec || 0, t.fo || 0, t.fa || 0, t.rn || 0, t.rs || 0],
             st:packSt(), retry:packIdx(S.retry)};
  if(t.reviewN||t.reviewMs||t.skipReview) o.priority=[t.reviewN||0,t.reviewMs||0,!!t.skipReview];
  o.medals=Medals.pack(S,withStudy);
  if(withStudy){
    o.study=readStudy(S.study);
    o.first=S.q;
    o.practiceSeconds=readSeconds(S.practiceSeconds);
  }
  // 精简码也带上补卡所需的近期打卡、月额度和训练目标。
  const recent=packMap(withMap ? MAP_MAX_DAYS : 8);
  if(recent) o[withMap ? "m" : "recent"]=recent;
  const first=withMap ? shiftDay(today(),1-MAP_MAX_DAYS) : shiftDay(today(),-7).slice(0,7)+"-01";
  const days=makeupDays().filter(d=>d>=first);
  if(days.length) o.makeups=days;
  const tasks=Object.entries(S.makeupTasks || {}).filter(([d])=>d>=first);
  if(tasks.length) o.makeupTasks=Object.fromEntries(tasks);
  if(withMap && S.extraWork) o.extraWork=Object.fromEntries(Object.entries(S.extraWork).filter(([d])=>d>=first));
  const goals=Array.from({length:8},(_,i)=>S.goals?.[shiftDay(today(),i-7)] || goalCode(S));
  if(goals.some(n=>n!==goalCode(S))) o.goals=goals;
  if(withWrong){
    const w = {};
    Object.keys(S.wrong || {}).forEach(k=>{
      w[k] = Object.keys(S.wrong[k] || {}).map(Number).map(i=>{
        const row = [i, S.wrong[k][i]];
        if(S.review?.[k]?.[i]) row.push(S.review[k][i]);
        return row;
      });
    });
    o.wrong = w;
  }
  return JSON.stringify(o);
}
// 导入冲突仍保留已做的题数和时长，但不重复计入打卡和额度。
function keepWork(day,task){
  if(!task) return;
  if(!S.extraWork) S.extraWork={};
  S.extraWork[day]=task;
}
function mergeCheckins(o){
  const tk=today(), first=shiftDay(tk,1-MAP_MAX_DAYS);
  const map=unpackMap(o.m || o.recent);
  if(Array.isArray(o.t) && validDay(o.t[0]) && o.t[0]<=tk){
    const n=(+o.t[1] || 0)+(+o.t[5] || 0);
    if(Number.isSafeInteger(n) && n>0) map[o.t[0]]=Math.max(map[o.t[0]] || 0,n);
  }
  for(const [day,n] of Object.entries(map)) S.history[day]=Math.max(+S.history[day] || 0,n);
  const incoming=Array.isArray(o.makeups) ? o.makeups.filter(d=>validDay(d) && d>=first && d<tk) : [];
  const tasks=readMakeupTasks(o.makeupTasks,incoming);
  const oldDays=makeupDays(), oldTasks=S.makeupTasks || {};
  const known=[S.created,o.created,...Object.keys(map),...incoming,...Object.keys(tasks)];
  S.created=known.filter(d=>validDay(d) && d<=tk).sort()[0] || tk;
  if(o.extraWork){
    const extra=readMakeupTasks(o.extraWork,Object.keys(o.extraWork).filter(d=>o.extraWork[d]?.finished));
    for(const [day,t] of Object.entries(extra)) if(day>=first && day<tk) keepWork(day,t);
  }
  // 先保留本机已扣名额，再接纳另一台设备的记录。正常打卡优先，每天最多完成一次。
  S.makeups=[]; S.makeupTasks={};
  const used=new Set();
  function accept(day,task,done){
    const prev=makeupTask(day);
    if(makeupDays().includes(day)) return;
    const finished=done && (task?.finished || shiftDay(day,1));
    if(S.history[day]>0 || (finished && used.has(finished)) ||
        ((done || task?.reserved) && !prev?.reserved && !makeupLeft(day))){
      if(!prev) keepWork(day,task);
      return;
    }
    if(done){
      S.makeups.push(day); used.add(finished);
      delete S.makeupTasks[day];
    } else if(prev){
      if(prev.mode!==task.mode || prev.goal!==task.goal) return;
      const metric=task.mode==="count" ? "n" : "ms";
      if(makeupTotal(prev)[metric]>=makeupTotal(task)[metric]) task=prev;
      if(prev.reserved || tasks[day]?.reserved) task.reserved=true;
    }
    if(task) S.makeupTasks[day]=task;
    if(S.extraWork) delete S.extraWork[day];
  }
  for(const d of oldDays) accept(d,oldTasks[d],true);
  for(const [d,t] of Object.entries(oldTasks)) if(!t.finished) accept(d,t,false);
  for(const d of incoming) accept(d,tasks[d],true);
  for(const [d,t] of Object.entries(tasks)) if(!t.finished && d>=first && d<tk) accept(d,t,false);
  // 旧设备没有逐日目标，使用进度码中的每日设置。已有任务继续使用锁定的目标。
  if(Array.isArray(o.t) && validDay(o.t[0])){
    const end=o.t[0];
    S.goals=S.goals || {};
    for(let i=0;i<8;i++){
      const day=shiftDay(end,i-7);
      if(day<S.created || day<shiftDay(tk,-7) || day>tk) continue;
      const code=o.goals?.[i];
      if(!S.goals[day] || validGoal(code)) S.goals[day]=validGoal(code) ? code : goalCode(S);
    }
  }
  trackGoals(S);
}
function applyPortable(o){
  if(!o || o.kind !== "portable") throw new Error("不是进度码");
  S.lv = Math.max(0, Math.min(DATA.length-1, +o.lv || 0));
  S.mode = o.mode === "compact" ? "compact" : "strict";
  S.dailyMode = o.dailyMode || "time";
  S.dailyCount = clampCount(o.dailyCount);
  S.dailyMin = clampMin(o.dailyMin);
  S.st = unpackSt(o.st || {});
  S.retry = unpackIdx(o.retry || {});
  if(o.study) S.study=readStudy(o.study);
  if(o.wrong){
    const w = {}, reviews = {};
    Object.keys(o.wrong).forEach(k=>{
      if(!DATA[k]?.p) return;
      const v = o.wrong[k], m = {};
      if(Array.isArray(v)) v.forEach(p=>{
        if(!Array.isArray(p)){ m[p] = "气数"; return; }
        m[p[0]] = p[1];
        if(p[2]) (reviews[k] ||= {})[p[0]] = p[2];
      });
      else Object.assign(m, v);      // 旧格式
      w[k] = m;
    });
    S.wrong = w;
    S.review = readReviews(w,reviews);
  }
  // 今天已练时间/题数：只认同一天的码，按 max 合并 —— 换设备能接着倒计时，重复扫码也不会虚增
  if(Array.isArray(o.t) && o.t[0] === today()){
    if(!S.today || S.today.d !== today()) S.today = freshToday();
    S.today.n   = Math.max((+S.today.n || 0), (+o.t[1] || 0));
    S.today.sec = Math.max((+S.today.sec || 0), (+o.t[2] || 0));
    if(Array.isArray(o.priority)){
      S.today.reviewN=Math.max(S.today.reviewN||0,Math.min(10,+o.priority[0]||0));
      S.today.reviewMs=Math.max(S.today.reviewMs||0,Math.min(7200000,+o.priority[1]||0));
      if(o.priority[2]===true)S.today.skipReview=true;
    }
    // 今日首答：老进度码只有 3 位，没有就保持本机值
    if(o.t.length>=7){
      S.today.rn=Math.max(+S.today.rn || 0,+o.t[5] || 0);
      S.today.rs=Math.max(+S.today.rs || 0,+o.t[6] || 0);
    }
    if(o.t.length >= 5){
      S.today.fo = Math.max((+S.today.fo || 0), (+o.t[3] || 0));
      S.today.fa = Math.max((+S.today.fa || 0), (+o.t[4] || 0));
    }
  }
  mergeCheckins(o);
  for(const [day,n] of Object.entries(readSeconds(o.practiceSeconds))){
    const log=S.practiceSeconds ||= {};
    log[day]=Math.max(log[day]||0,n);
  }
  // Full file: retain local first answers, fill only the gaps from the source.
  if(o.first)DATA.forEach((level,l)=>{
    for(const [i,rec] of Object.entries(o.first[l]||{})){
      if(!Number.isInteger(+i)||String(+i)!==i||!level.p[i]||!Array.isArray(rec)||
        ![0,1,null].includes(rec[0])||S.q[l]?.[i])continue;
      (S.q[l]||={})[i]=[rec[0],Number(rec[1])||0,Number(rec[2])||0,validDay(rec[3])?rec[3]:0];
    }
  });
  Medals.restore(S,o.medals);
  S.roundBase = (S.today && S.today.d === today()) ? (S.today.sec || 0) : 0;   // 导入视作新一轮起点
  S.sess = null;                 // 旧会话快照作废，避免和搬来的进度打架
  save();
}
async function encodeCode(str){
  const bytes = new TextEncoder().encode(str);
  let out = bytes, tag = "P";
  if(typeof CompressionStream !== "undefined"){
    try{
      const cs = new CompressionStream("gzip");
      const b = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).blob();
      out = new Uint8Array(await b.arrayBuffer());
      tag = "G";
    }catch(e){}
  }
  let s = "";
  for(let i=0;i<out.length;i++) s += String.fromCharCode(out[i]);
  return "GQ1" + tag + ":" + btoa(s);
}
async function decodeCode(code){
  code = String(code || "").trim().replace(/\s+/g, "");
  const m = /^GQ1([GP]):(.+)$/.exec(code);
  if(!m) throw new Error("格式不对，是不是没复制全？");
  const bin = atob(m[2]);
  let bytes = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
  if(m[1] === "G"){
    const ds = new DecompressionStream("gzip");
    const b = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).blob();
    return await b.text();
  }
  return new TextDecoder().decode(bytes);
}
/** 把进度码画成二维码。
 *  网页版塞「带 hash 的 URL」，另一台扫了直接打开本页自动导入；
 *  单文件版是 file://，拼出来的只会是本机磁盘路径，改成塞「纯进度码」，
 *  另一台用「扫码导入」对准即可（pickCode 两种格式都认）。 */
function showQr(code){
  const box = document.getElementById("qrBox");
  const tip = document.getElementById("qrHint");
  if(!box) return "no-box";
  const hideAll = ()=>{ box.classList.add("hide"); if(tip) tip.classList.add("hide"); };
  if(typeof qrcode !== "function"){ hideAll(); return "no-lib"; }
  const safe = code.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const web = !location.protocol || /^https?:$/.test(location.protocol);
  const content = web ? (location.origin + location.pathname + "#p=" + safe) : code;
  try{
    const qr = qrcode(0, "M");
    qr.addData(content);
    qr.make();
    box.innerHTML = qr.createSvgTag(4, 2);
    box.classList.remove("hide");
    if(tip){
      tip.textContent = web
        ? "用另一台设备打开本页 → 点「扫码导入」对准这个码"
        : "这是进度码本身 · 用另一台设备的网页版点「扫码导入」对准它";
      tip.classList.remove("hide");
    }
    return "ok";
  }catch(e){ hideAll(); return "fail:" + ((e && e.message) || e); }
}

/** 扫码打开本页时，hash 里带着另一台的进度码 → 问一句再导入 */
let hashBusy = false;
async function handleIncomingHash(){
  if(hashBusy) return;
  const hit = /#p=(GQ1[GP]:[A-Za-z0-9\-_]+)/.exec(location.hash || "");
  if(!hit) return;
  hashBusy = true;
  try{
    const mm = /^(GQ1[GP]:)([A-Za-z0-9\-_]+)$/.exec(hit[1]);
    let body = mm[2].replace(/-/g, "+").replace(/_/g, "/");
    while(body.length % 4) body += "=";
    const msg = await importFromCode(mm[1] + body);
    if(msg) alert("已导入：" + msg);
  }catch(e){
    alert("进度码无效：" + (e.message || e));
  }finally{
    try{ history.replaceState(null, "", location.pathname + location.search); }catch(err){}
    hashBusy = false;
  }
}

/** 调试与测试用：把编解码挂到 window */
window.GOTEST = { makePortable, applyPortable, encodeCode, decodeCode, importFromCode,
                  startCustom, startCountdown, addFiveMinutes };

/* 学习分析。每次作答只写一条，在首错或全对时落盘，避免多次试错放大错误率。
   [级别,题号,来源(0 正题/1 到期/2 其他),是否错,...原题坐标下的首次错点] */
function validError(problem,err){
  if(err.length!==4 || !err.every(Number.isInteger)) return false;
  const [line,n,y,x]=err;
  return !!answerLines(problem)[line]?.[n] && n%2===0 && inBoard(y,x);
}
function readStudy(data){
  const result={}, day=today(), first=shiftDay(day,-89);
  for(const [d,rows] of Object.entries(data || {})){
    if(!validDay(d) || d<first || d>day || !Array.isArray(rows))continue;
    result[d]=rows.filter(r=>{
      if(!Array.isArray(r) || !r.every(Number.isInteger))return false;
      const [lv,i,kind,bad,...err]=r, problem=DATA[lv]?.p[i];
      return problem && [0,1,2].includes(kind) && [0,1].includes(bad) &&
        (!err.length || (bad && validError(problem,err)));
    });
  }
  return result;
}
function rememberAttempt(failed){
  if(attemptLogged || !DATA[S.lv]?.p[curIdx])return;
  attemptLogged=true;
  const day=today();
  if(!S.study?.[day]){
    S.study=readStudy(S.study);
    S.study[day]=[];
  }
  S.study[day].push([S.lv,curIdx,attemptKind,Number(failed),...(firstError || [])]);
}
function typeName(p){
  if(p.t.includes("死活")) return p.t.endsWith("杀") ? "杀棋" : "做活";
  return p.t.split("：")[0];
}
function topicFor(lv,i){
  return DATA[lv].topics?.[i] || {tags:[],status:"仅有原始题型"};
}
// 错点保留原题分支和黑白交替的步号。标签按该分支的正解匹配，展示按孩子的落子次数计。
function errorTopics(lv,i,err){
  if(!err || !validError(DATA[lv].p[i],err))return [];
  const topic=topicFor(lv,i), steps=topic.at?.[err[0]];
  return topic.tags.filter((_,k)=>steps?.[k]===err[1]);
}
function errorLabel(err){return "错在第 "+(1+err[1]/2)+" 手";}
function errorChips(lv,i,err){
  const tags=errorTopics(lv,i,err);
  return tags.length?'<span class="moveTags">'+tags.map(t=>'<span>'+esc(t)+'</span>').join("")+'</span>':"";
}
function studyRows(lv,days){
  const day=today(), first=shiftDay(day,1-days);
  const rows=new Map();
  function item(i){
    if(!rows.has(i))rows.set(i,{i,bad:null,repeat:0,failed:0,dates:[],err:null});
    return rows.get(i);
  }
  for(const d of Object.keys(S.study||{}).sort()){
    if(d<first || d>day)continue;
    for(const [level,i,kind,bad,...err] of S.study[d]){
      if(level!==lv)continue;
      const r=item(i);
      if(kind===0 && r.bad===null){
        r.bad=bad;
        if(bad && err.length)r.firstErr=err;
      }
      if(kind===1){ r.repeat++; r.failed+=bad; }
      if(bad){
        if(!r.dates.includes(d))r.dates.push(d);
        r.err=err.length?err:null;
      }
    }
  }
  for(const i of [...wrongOf(lv),...wrongOf(lv,true)])item(i);
  return [...rows.values()];
}
function studySummary(lv,days,byType){
  const rows=studyRows(lv,days);
  const empty=label=>({label,total:0,bad:0,repeat:0,failed:0,done:0,book:0,items:[]});
  const all=empty("全部"), groups=new Map();
  function include(g,r){
    if(r.bad!==null){ g.total++;g.bad+=r.bad; }
    g.repeat+=r.repeat; g.failed+=r.failed;
    if(S.wrong[lv]?.[r.i]){
      g.book++; if(reviewOf(lv,r.i).done)g.done++;
    }
    g.items.push(r);
  }
  for(const r of rows){
    include(all,r);
    const tags=byType?[typeName(DATA[lv].p[r.i])]:topicFor(lv,r.i).tags;
    for(const tag of new Set(tags)){
      if(!groups.has(tag))groups.set(tag,empty(tag));
      include(groups.get(tag),r);
    }
  }
  const rate=g=>g.total>=10 ? g.bad/g.total : -1;
  const sorted=[...groups.values()].sort((a,b)=>rate(b)-rate(a)||b.bad-a.bad||b.total-a.total||b.book-a.book);
  return {all,sorted};
}
function fraction(bad,total){
  return total ? Math.round(bad/total*100)+"%" : "—";
}
// studyRows 已按级别、题号合并，dates 只包含时段内真实出错的日期。
function wrongDistribution(lv,all,byType){
  const rows=all.items.filter(r=>r.dates.length);
  const map=new Map();
  for(const r of rows){
    const labels=byType?[typeName(DATA[lv].p[r.i])]:errorTopics(lv,r.i,r.err);
    for(const label of new Set(labels.length?labels:["未标注"])){
      if(!map.has(label))map.set(label,[]);
      map.get(label).push(r);
    }
  }
  const groups=Array.from(map,([label,items])=>({label,items}))
    .sort((a,b)=>b.items.length-a.items.length);
  return {total:rows.length,groups};
}
const sharePercent=(n,d)=>d?Number((100*n/d).toFixed(1))+"%":"—";
function teacherReport(lv,days,all){
  const {total,groups}=wrongDistribution(lv,all,true);
  const lines=["围棋练习 · "+DATA[lv].lb+" · "+shiftDay(today(),1-days)+" 至 "+today()];
  const examples=rows=>"第 "+rows.slice(0,3).map(r=>r.i+1).join("、")+" 题";
  const types=groups.map(g=>({...g,attempts:0,misses:[]}));
  for(const r of all.items){
    if(r.bad===null)continue;
    const g=types.find(t=>t.label===typeName(DATA[lv].p[r.i]));
    if(g){g.attempts++;if(r.bad)g.misses.push(r);}
  }
  lines.push("错题共 "+total+" 道（含复习和重练，按题号去重）",
    types.map(g=>g.label+" "+g.items.length+" 道（"+sharePercent(g.items.length,total)+"）").join("、"));
  const rate=g=>g.misses.length/g.attempts;
  const focus=types.filter(g=>g.attempts>=10 && g.misses.length>=3 &&
    100*(g.misses.length*all.total-all.bad*g.attempts)>=5*g.attempts*all.total)
    .sort((a,b)=>rate(b)-rate(a)||b.misses.length-a.misses.length)[0];
  if(all.total)lines.push("正题首次作答共 "+all.total+" 道，错 "+all.bad+" 道，错误率 "+sharePercent(all.bad,all.total)+"。");
  let headline="先看错手，再定补练方向";
  if(focus){
    headline="建议复盘"+focus.label;
    lines.push(focus.label+"练了 "+focus.attempts+" 道，错 "+focus.misses.length+" 道，错误率 "+sharePercent(focus.misses.length,focus.attempts)+"。可先看"+examples(focus.misses)+"。");
  }else{
    lines.push("暂未发现错误率明显偏高且题量足够的题型。");
  }
  const pool=focus?focus.misses.map(r=>({...r,err:r.firstErr})):all.items.filter(r=>r.dates.length);
  const known=pool.filter(r=>errorTopics(lv,r.i,r.err).length);
  const skills=wrongDistribution(lv,{items:known},false).groups.filter(g=>g.items.length>=2).slice(0,3);
  const scope=focus?focus.label+"正题首次出错":"最近一次错手";
  if(skills.length){
    lines.push(scope+"涉及的共同知识点（可重叠）",...skills.map(g=>g.label+" · "+g.items.length+" 道，"+examples(g.items)));
    lines.push("请孩子说说落子前看到了什么，再判断是否需要专项练习。");
  }else lines.push("目前没有两道以上可确认涉及同一知识点的错题。");
  if(known.length<pool.length)lines.push("其中 "+(pool.length-known.length)+" 道缺少错手或知识点记录。");
  const repeated=all.items.filter(r=>r.dates.length>=2&&!reviewOf(lv,r.i).done).sort((a,b)=>b.dates.length-a.dates.length);
  if(repeated.length)lines.push("多天出错、尚未掌握的有 "+repeated.length+" 道，可看"+examples(repeated)+"。");
  return {headline,text:lines.join("\n")};
}
function addTeacherReport(el,lv,days,all){
  const report=teacherReport(lv,days,all);
  const wrap=document.createElement("details");
  wrap.className="teacherReport fold";
  wrap.innerHTML='<summary>老师参考 · '+esc(report.headline)+'</summary><div class="reportText"></div><button class="chip">复制摘要</button><small role="status"></small>';
  const content=wrap.querySelector(".reportText"), status=wrap.querySelector("small");
  content.textContent=report.text;
  wrap.querySelector("button").onclick=async()=>{
    try{
      await navigator.clipboard.writeText(report.text);
      status.textContent="已复制";
    }catch{
      const range=document.createRange(),selection=window.getSelection();
      range.selectNodeContents(content);
      selection.removeAllRanges();selection.addRange(range);
      status.textContent="已选中，请手动复制";
    }
  };
  el.append(wrap);
}
function showDistribution(el,lv,days,all,byType){
  const {total,groups}=wrongDistribution(lv,all,byType);
  const title=byType?"错题类型分布":"错手知识点分布";
  el.innerHTML='<div class="shareTitle"><h2>'+title+'</h2><span>近 '+days+' 天 · '+total+' 道错题</span></div>';
  if(!total){
    el.insertAdjacentHTML("beforeend",'<p class="hint">'+(all.items.some(r=>r.bad!==null||r.repeat)?"这段时间没有错题，继续保持！":"这段时间还没有记录到错题。")+'</p>');
    return;
  }
  const colors=["#008877","#f2a534","#538dd7","#db7362","#9670ca"];
  let sum=0;
  const slices=groups.map((g,k)=>{
    const start=sum;
    sum+=g.items.length;
    return colors[k%colors.length]+" "+100*start/total+"% "+100*sum/total+"%";
  });
  const ring=byType?'<div class="shareRing" aria-hidden="true" style="background:conic-gradient('+slices.join(",")+')"><div><strong>'+total+'</strong>道错题</div></div>':"";
  const buttons=groups.map(({label,items},k)=>{
    const percent=100*items.length/total;
    const marker=byType?'<i style="background:'+colors[k%colors.length]+'"></i>':"";
    const bar=byType?"":'<span class="shareTrack"><i style="width:'+percent+'%"></i></span>';
    return '<button class="shareRow" aria-expanded="false" aria-controls="shareExamples"><span>'+marker+esc(label)+'</span>'+bar+
      '<small>'+items.length+' 道</small><b>'+sharePercent(items.length,total)+'</b><em aria-hidden="true">›</em></button>';
  }).join("");
  el.insertAdjacentHTML("beforeend",'<div class="shareChart '+(byType?"types":"skills")+'">'+ring+'<div>'+buttons+'</div></div>'+
    '<p class="hint shareNote">'+(byType?"同一道题只算一次，点题型看错题。":"按最近一次错手统计。一题可涉及多个知识点，占比合计可能超过 100%。")+'</p><div id="shareExamples"></div>');
  addTeacherReport(el,lv,days,all);
  const output=el.querySelector("#shareExamples"), choices=el.querySelectorAll(".shareRow");
  choices.forEach((button,k)=>button.onclick=()=>{
    const open=button.getAttribute("aria-expanded")==="false";
    choices.forEach(b=>b.setAttribute("aria-expanded",String(b===button&&open)));
    output.replaceChildren();
    if(!open)return;
    const {label,items}=groups[k];
    output.innerHTML='<h3>'+esc(label)+' · '+items.length+' 道错题</h3><div class="studyPicks"></div>';
    const box=output.querySelector(".studyPicks");
    let offset=0;
    const more=document.createElement("button");
    more.className="chip morePicks";
    more.onclick=()=>{
      const batch=items.slice(offset,offset+6);
      addStudyPicks(box,lv,batch);
      offset+=batch.length;
      if(offset===items.length)more.remove();
      else more.textContent="再看 "+Math.min(6,items.length-offset)+" 道";
    };
    output.append(more);
    more.click();
    if(output.getBoundingClientRect().top>innerHeight-210)output.scrollIntoView({block:"start"});
  });
}
function addStudyPicks(box,lv,picks){
  for(const r of picks){
    const p=DATA[lv].p[r.i],item=document.createElement("button");
    const hint=[r.err?errorLabel(r.err):"",r.dates.length>1?r.dates.length+" 天出错":""].filter(Boolean).join(" · ")||typeName(p);
    item.dataset.pick=r.i;
    item.innerHTML='<svg id="pickBoard'+r.i+'" aria-hidden="true"></svg><span><strong>第 '+(r.i+1)+' 题</strong><small>'+esc(hint)+'</small></span><b>复盘 ›</b>'+errorChips(lv,r.i,r.err);
    renderBoard(item.querySelector("svg"),p,playBoard(p,[]).board);
    item.onclick=()=>openReview(r.i,false,false,r.dates.length?r.err:undefined);
    box.append(item);
  }
}
function renderStudy(){
  const lv=S.lv;
  let days=document.getElementById("weekView").classList.contains("on")?7:30;
  let byType=document.getElementById("byType").classList.contains("on");
  const summary=document.getElementById("topicSummary"),table=document.getElementById("topicTable");
  const switches={weekView:()=>days=7,monthView:()=>days=30,byType:()=>byType=true,bySkill:()=>byType=false};
  function render(){
    const {all,sorted}=studySummary(lv,days,byType);
    for(const [id,selected] of Object.entries({weekView:days===7,monthView:days===30,byType,bySkill:!byType})){
      const button=document.getElementById(id);
      button.classList.toggle("on",selected);
      button.setAttribute("aria-pressed",String(selected));
    }
    showDistribution(summary,lv,days,all,byType);
    const details=document.getElementById("studyDetails");
    details.hidden=!all.items.length;
    if(!all.items.length){table.innerHTML="";return;}
    const cell=(n,d)=>d ? '<b>'+fraction(n,d)+'</b><small>'+n+' / '+d+'</small>' : '—';
    const list=[all,...sorted];
    let html='<div class="topicRow topicHead"><span>'+(byType?'题型':'知识点')+'</span><span>错误率</span><span>到期再错</span><span>已掌握</span></div>';
    list.forEach((g,k)=>{
      html+='<button class="topicRow" data-group="'+k+'" aria-expanded="false"><strong>'+esc(g.label)+
        ' ›</strong><span>'+cell(g.bad,g.total)+'</span><span>'+cell(g.failed,g.repeat)+'</span><span>'+
        (g.book ? g.done+' / '+g.book : '—')+'</span></button><div class="topicExamples hide"></div>';
    });
    table.innerHTML=html;
    for(const b of table.querySelectorAll("[data-group]")){
      b.onclick=()=>{
        const box=b.nextElementSibling, g=list[+b.dataset.group];
        const open=box.classList.contains("hide");
        box.classList.toggle("hide",!open);
        b.setAttribute("aria-expanded",String(open));
        if(!open)return;
        const items=g.items.filter(r=>r.dates.length || S.wrong[lv]?.[r.i]).sort((a,b)=>
          b.dates.length-a.dates.length || b.failed-a.failed || a.i-b.i);
        const withPoint=items.filter(r=>r.err);
        const later=withPoint.filter(r=>r.err[1]>0);
        const hint=withPoint.length>=3 ? '<p class="hint">有错点的 '+withPoint.length+' 道题中，'+
          (withPoint.length-later.length)+' 道错在第一手，'+later.length+' 道错在后续。每题取最近一次错误。</p>' : "";
        box.innerHTML=items.length ? hint+items.map(r=>{
          const rec=reviewOf(lv,r.i);
          const note=r.dates.length ? r.dates.length+" 天出错" : "历史错题";
          return '<button data-example="'+r.i+'">第 '+(r.i+1)+' 题 · '+note+
            (rec.done?" · 已掌握":"")+'<b>复盘 ›</b></button>';
        }).join("") : '<p class="hint">本组暂无错题</p>';
        for(const item of box.querySelectorAll("[data-example]")){
          item.onclick=()=>{
            const r=items.find(r=>r.i===+item.dataset.example);
            openReview(r.i,false,false,r.dates.length?r.err:undefined);
          };
        }
      };
    }
    if(!sorted.length)table.insertAdjacentHTML("beforeend",'<p class="hint">暂无可分组的记录。可以切换到题型，或做几道正题后再来看看。</p>');
  }
  for(const [id,action] of Object.entries(switches))document.getElementById(id).onclick=()=>{action();render();};
  render();
}
/* ---------- 错题集 ---------- */
function renderWrong(archive=false, expanded=false){
  const lv = S.lv, day = today(), pending = wrongOf(lv), done = wrongOf(lv,true);
  const due = i=>reviewDue(reviewOf(lv,i));
  pending.sort((a,b)=>due(a).localeCompare(due(b)) || a-b);
  done.sort((a,b)=>reviewOf(lv,b).done.localeCompare(reviewOf(lv,a).done) || a-b);
  const ready = pending.filter(i=>due(i)<=day);
  const total = pending.length + done.length;
  const btn = document.getElementById("wrongBtn");
  btn.textContent = total + " 道";
  btn.classList.toggle("has", ready.length>0);
  document.getElementById("wrongTitle").textContent = "复习进度 · " + DATA[lv].lb;
  const summary = document.getElementById("wrongSummary");
  const late=ready.filter(i=>due(i) && due(i)<day).length;
  summary.textContent = total ? "今日待练 " + ready.length + (late?"（含逾期 "+late+"）":"") + " · 未到期 " +
    (pending.length-ready.length) + " · 已掌握 " + done.length : "";
  const box = document.getElementById("wrongList");
  if(!total){
    box.innerHTML = '<div class="emptyLine">看过答案或试错 3 次以上才做对的题会收在这里</div>';
    return;
  }
  archive = !pending.length || (archive && !!done.length);
  const list = archive ? done : pending;
  const batch = archive ? done : ready.length ? ready : pending;
  const label = archive ? "重练已掌握的 "+batch.length+" 道题" :
    ready.length ? "开始复习 · 到期 "+batch.length+" 道" : "提前练 "+batch.length+" 道";
  let html = '<button class="wbatch" id="practiceWrong"><span aria-hidden="true">▶</span> '+label+'</button>';
  function listToggle(id,text,count,active){
    return '<button id="'+id+'" class="'+(active?'on':'')+'" aria-controls="wrongRows" aria-expanded="'+active+'" '+
      (count?'':'disabled')+'>'+text+' '+count+'</button>';
  }
  html+='<div class="wact">'+listToggle("wPending","待复习",pending.length,!archive)+
    listToggle("wDone","已掌握",done.length,archive)+'</div><div id="wrongRows">';
  html += '<div class="wlist' + (expanded?' open':'') + '" id="wlist">';
  for(const i of list){
    const rec = reviewOf(lv,i);
    const when = archive ? rec.done.slice(5) + " 已掌握" :
      (rec.second ? "2/3" : rec.first ? "1/3" : "0/3") + " · " + (due(i)<=day ? "今天练" : due(i).slice(5)+" 再练");
    html += '<div class="wrow"><div class="wr"><strong>第 ' + (i+1) + ' 题</strong> ' +
      esc(S.wrong[lv][i]) + '<small>' + when + '</small></div>' +
      '<button class="chip" data-review="' + i + '">复盘</button>' +
      '<button class="chip" data-retry="' + i + '">重练</button></div>';
  }
  html += '</div>';
  const moreLabel = '展开全部 ' + list.length + ' 道';
  if(list.length>5) html += '<button class="wmore" id="wmore">' + (expanded?'收起':moreLabel) + '</button>';
  html += '<button class="wmore" id="clearWrong">清空本档错题记录</button></div>';
  box.innerHTML = html;
  function selectList(next,id){
    if(next!==archive){
      renderWrong(next);
      document.getElementById(id).focus({preventScroll:true});
      return;
    }
    const rows=document.getElementById("wrongRows");
    rows.hidden=!rows.hidden;
    document.getElementById(id).setAttribute("aria-expanded",String(!rows.hidden));
  }
  document.getElementById("wPending").onclick = ()=>selectList(false,"wPending");
  document.getElementById("wDone").onclick = ()=>selectList(true,"wDone");
  if(list.length>5){
    const more = document.getElementById("wmore");
    more.onclick = ()=>{
      expanded = !expanded;
      document.getElementById("wlist").classList.toggle("open",expanded);
      more.textContent = expanded ? "收起" : moreLabel;
    };
  }
  document.getElementById("practiceWrong").onclick = ()=>startCustom(batch);
  box.querySelectorAll("[data-retry]").forEach(b=>b.onclick = ()=>startCustom([+b.dataset.retry]));
  box.querySelectorAll("[data-review]").forEach(b=>b.onclick = ()=>openReview(+b.dataset.review,archive,expanded));
  document.getElementById("clearWrong").onclick = ()=>{
    if(!confirm("清空 " + DATA[lv].lb + " 的全部 " + total + " 道错题？\n包括已掌握的题和复习进度，清空后无法恢复。正题进度与最近 90 天的学习分析保留。")) return;
    S.wrong[lv] = {}; S.review[lv] = {}; S.retry[lv] = {};
    save(); renderHome();
  };
}

function openReview(i,archive,expanded,exampleError){
  const lv = S.lv, problem = DATA[lv].p[i], rec = reviewOf(lv,i);
  const lines=answerLines(problem), err=exampleError===undefined ? rec.err : exampleError;
  let branch=err?.[0] || 0, line=lines[branch];
  const topic=topicFor(lv,i);
  document.getElementById("reviewTopics").innerHTML=err?errorLabel(err)+errorChips(lv,i,err):"";
  const history=[];
  for(const d of Object.keys(S.study||{}).sort().reverse()){
    const attempts=S.study[d].filter(r=>r[0]===lv && r[1]===i);
    if(attempts.length)history.push(d+"  "+attempts.map(r=>(r[2]===1?"到期复习":r[2]===2?"加练":"正题")+
      (r[3]?(r.length===8?"第 "+(1+r[5]/2)+" 手错":"未独立完成"):"全对")).join("、"));
  }
  document.getElementById("reviewHistory").textContent=history.slice(0,10).join("\n");
  const dialog = document.getElementById("reviewDialog"), svg = document.getElementById("reviewBoard");
  const prev = document.getElementById("reviewPrev"), next = document.getElementById("reviewNext");
  document.getElementById("reviewTitle").textContent = "第 " + (i+1) + " 题 · 复盘";
  document.getElementById("reviewGoal").textContent = [problem.t, S.wrong[lv]?.[i], rec.miss && "最近出错 " + rec.miss].filter(Boolean).join(" · ");
  document.getElementById("reviewNote").textContent =
    (err ? "红叉标出上次首次走错的位置。" : "这题没有保存错点。") +
    (lines.length>1 ? "可以切换正解分支。" : "") +
    (rec.done ? "复盘不改变掌握状态。" : "看过正解后，今天重练不计过关。");
  let n = 0;
  function showStep(){
    const moves = line.slice(0,n).map(([r,c],k)=>[r,c,1+k%2]);
    const {board,capLog} = playBoard(problem,moves);
    const {cell,pad,c0,r0} = renderBoard(svg,problem,board);
    const atError = err && err[0]===branch && err[1]===n;
    let status = n ? "第 " + n + "/" + line.length + " 手 · " + (n%2?"黑":"白") +
      (capLog[n-1] ? "提 " + capLog[n-1] + " 子" : "落子") : "原题 · 黑先";
    if(n){
      const [r,c] = line[n-1];
      svg.innerHTML += '<circle cx="' + (pad+(c-c0)*cell) + '" cy="' + (pad+(r-r0)*cell) +
        '" r="' + cell*.17 + '" fill="none" stroke="' + (n%2?'white':'black') + '" stroke-width="2"/>';
    }
    if(atError){
      const x=pad+(err[3]-c0)*cell, y=pad+(err[2]-r0)*cell, d=cell*.27;
      svg.innerHTML += '<path d="M' + (x-d)+' '+(y-d)+'l'+2*d+' '+2*d+'m0 '+(-2*d)+'l'+(-2*d)+' '+2*d +
        '" stroke="#b21e12" stroke-width="4" stroke-linecap="round"/>';
      status += " · 红叉是错点";
    }
    document.getElementById("reviewStep").textContent = status;
    document.getElementById("reviewFacts").textContent=(!err || branch!==err[0] || n-1!==err[1])?"":topic.tags.flatMap((t,k)=>{
      if(topic.at?.[branch]?.[k]!==n-1)return [];
      return [branch===0 ? t+" · "+topic.proof[k].replace(/^第\d+手 /,"") : "本手涉及"+t];
    }).join("\n");
    prev.disabled = n===0; next.disabled = n===line.length;
    next.textContent = next.disabled ? "已走完" : atError || !n ? "看正解" : "下一手";
  }
  const selector=document.getElementById("reviewBranch");
  selector.classList.toggle("hide",lines.length<2);
  selector.innerHTML=lines.map((q,k)=>'<option value="'+k+'">解法 '+(k+1)+' · '+q.length+' 手'+
    (k===err?.[0]?'（上次错点）':'')+'</option>').join("");
  selector.value=String(branch);
  selector.onchange=()=>{branch=+selector.value;line=lines[branch];n=0;showStep();};
  prev.onclick = ()=>{ if(n){ n--; showStep(); } };
  next.onclick = ()=>{
    if(n>=line.length) return;
    if(S.wrong[lv]?.[i] && !rec.done && rec.seen!==today()){
      rec.seen = today();
      (S.review[lv] ||= {})[i] = rec;
      save();
      renderWrong(archive,expanded);
    }
    n++; showStep();
  };
  document.getElementById("reviewClose").onclick = ()=>dialog.close();
  showStep();
  dialog.showModal();
}
/** 不按每日额度、只把给定题号刷一遍（错题重练用）。做对仍算完成。 */
function startCustom(list){
  clearPriority();
  SFX.unlock();
  ok = 0; bad = 0; sessN = 0; timeUp = false; requeued = {}; stopTimer();
  customMode = true; clearSess();   // 重练不留旧快照，也别让下次正常练习恢复成重练队列
  running = false; remaining = 0;
  document.getElementById("clock").textContent = "重练";
  document.getElementById("pauseMask").classList.add("hide");
  document.getElementById("pause").classList.add("hide");
  queue = list.slice();
  startSecClock(0);
  document.getElementById("phead").textContent =
      DATA[S.lv].lb + " · 错题重练（" + list.length + " 道）";
  document.getElementById("home").classList.add("hide");
  document.getElementById("play").classList.remove("hide");
  window.Kids?.begin();
  nextQ();
}

/* ---------- 手动设置进度（换机、跳着做、重置某一档） ---------- */
function fillManualLevels(){
  const sel = document.getElementById("mLevel");
  if(sel.options.length) return;
  DATA.forEach((L, i)=>{
    const o = document.createElement("option");
    o.value = String(i); o.textContent = L.lb + "（" + L.n + " 题）";
    sel.appendChild(o);
  });
}
function syncManual(){
  const lv = +document.getElementById("mLevel").value || 0;
  const pass = Math.max(1, Math.min(10, +document.getElementById("mPass").value || 1));
  const cap = goalOf(lv, pass);
  const md = document.getElementById("mDone");
  md.max = String(cap);
  document.getElementById("mHint").textContent =
      "当前可填 0–" + cap + " 题（第 " + pass + " 轮要做满 " + cap + " 题）";
}
document.getElementById("mLevel").onchange = syncManual;
document.getElementById("mPass").onchange = syncManual;
document.getElementById("mApply").onclick = ()=>{
  const lv = Math.max(0, Math.min(DATA.length-1, +document.getElementById("mLevel").value || 0));
  const pass = Math.max(1, Math.min(10, +document.getElementById("mPass").value || 1));
  const cap = goalOf(lv, pass);
  let k = Math.round(+document.getElementById("mDone").value || 0);
  k = Math.max(0, Math.min(cap, k));
  /* 首答统计默认不动。它记的是「每道题历史上第一次见到时对不对」，是能力数据、
     不是进度数据：改进度（比如把被误推的轮次改回来）不该连它一起抹掉。
     真要「把这一档当全新的重刷」才勾——清掉后重做会重新记一遍首答。 */
  const clearFirst = !!document.getElementById("mClearFirst").checked;
  if(!confirm("把「" + pname(PID) + "」的 " + DATA[lv].lb + " 设为：第 " + pass + " 轮、第 1–" + k + " 题已完成。\n" +
              "该档现有的完成记录会被覆盖" +
              (clearFirst ? "，本级首答统计也会清零（不可撤销）。" : "；首答统计保留不动。") +
              "\n确定吗？")) return;
  S.lv = lv;
  const st = lvSt(lv);
  st.pass = pass;
  st.done = {};
  for(let i=0;i<k;i++) st.done[i] = 1;
  if(clearFirst) S.q[lv] = {};
  S.sess = null;                 // 旧会话快照作废
  save(); renderHome();
  document.getElementById("mHint").textContent = "已设为：" + DATA[lv].lb + " · 第 " + pass + " 轮 · 已完成 " + k + " 题" +
      (clearFirst ? " · 首答统计已清零" : "");
};

/** 统一的导入入口：进度码字符串 → 校验 → 确认 → 落地 */
async function importFromCode(code){
  const o = JSON.parse(await decodeCode(code));
  if(!o || o.kind !== "portable") throw new Error("这不是进度码");
  const lb = (DATA[o.lv] && DATA[o.lv].lb) || "该级别";
  const raw = (o.st || {})[o.lv];
  const pass = Array.isArray(raw) ? (raw[0] || 1) : ((raw && raw.pass) || 1);
  const src = cleanName(o.nm);              // 老进度码没带名字，就只导进度、不动名字
  const arr = profiles();
  const same = src ? arr.find(p => p.name === src) : null;
  let targetId = PID, renameTo = "", where;

  if(same && same.id !== PID){
    // 新机上已经给这个孩子建好档了：进度应该落到那一档，而不是覆盖当前别的孩子
    targetId = same.id;
    where = "本机已有「" + src + "」这一档，会存进去（替换它原来的进度）";
  } else if(src && !same && blankProfile()){
    where = "会把当前这一档改名为「" + src + "」";
    renameTo = src;
  } else {
    where = "会替换「" + pname(PID) + "」这一档的进度，档案名不变";
  }
  const bits = [];
  if(Array.isArray(o.t) && o.t[0] === today() && ((+o.t[1] || 0) > 0 || (+o.t[2] || 0) > 0))
    bits.push("今天已练 " + Math.round((+o.t[2] || 0)/60) + " 分钟");
  if(o.m) bits.push("活跃地图");
  if(o.medals) bits.push(typeof o.medals.bits==="string"?"奖章（不含一次做对顺序）":"奖章及一次做对记录（顺序以备份为准）");
  if(o.first) bits.push("缺失的首答记录");
  if(o.study) bits.push("近 90 天学习分析（覆盖本机记录）");
  if(o.makeups || o.makeupTasks) bits.push("补卡额度和进度");
  const tail = bits.length ? bits.join("、") + "会一起带过来；首答记录保留本机，确定吗？"
                           : "首答记录保留本机，确定吗？";
  const curSt = lvSt(S.lv), curDone = Object.keys(curSt.done || {}).length;
  const localLine = "本机现在是「" + pname(PID) + "」 · " + DATA[S.lv].lb + " · 第 " +
                    curSt.pass + " 轮 · 已完成 " + curDone + " 题";
  const msg = "来自「" + (src || "另一台设备") + "」：" + lb + " · 第 " + pass + " 轮。\n" +
              localLine + "。\n" + where + "。\n" + tail;
  if(!confirm(msg)) return false;
  /* 撤销快照必须在「切到目标档案之后」再取：
   * 要恢复的是被覆盖的那一档的进度，不是发起导入那一档的。
   * 顺手记下被改名那一档的原名，撤销时一并还原（名字存在 profiles 里，不在 S 里）。 */
  importUndo = null; importUndoPid = null; importUndoName = "";
  if(targetId !== PID) switchProfile(targetId);
  importUndo = JSON.stringify(S); importUndoPid = PID;   // 单次内存态快照，不落盘
  importUndoName = renameTo ? pname(PID) : "";
  if(renameTo) renameProfile(PID, renameTo);
  applyPortable(o); renderHome();
  showUndoImport();
  return "「" + pname(PID) + "」 · " + lb + " · 第 " + pass + " 轮";
}
/* 撤销导入：仅当前页面有效；开始做题或切换档案即失效（D-02） */
let importUndo = null, importUndoPid = null, importUndoName = "";
function clearUndoImport(){
  importUndo = null; importUndoPid = null; importUndoName = "";
  const bar = document.getElementById("undoBar");
  if(bar) bar.classList.add("hide");
}
function showUndoImport(){
  const bar = document.getElementById("undoBar");
  if(bar) bar.classList.remove("hide");
}
document.getElementById("undoImport").onclick = ()=>{
  if(!importUndo) return;
  if(importUndoPid !== PID){ clearUndoImport(); alert("档案已切换，无法撤销这次导入"); return; }
  const backName = importUndoName;
  S = JSON.parse(importUndo); clearUndoImport(); save();
  if(backName && pname(PID) !== backName) renameProfile(PID, backName);   // 导入时被改名的一并还原
  renderHome();
  alert("已撤销导入，进度恢复到导入前");
};

document.getElementById("saveStudy").onclick = async ()=>{
  const a=document.createElement("a");
  const code=await encodeCode(makePortable(true,true,true));
  a.href=URL.createObjectURL(new Blob([code],{type:"text/plain"}));
  a.download="围棋学习记录-"+today()+".txt";
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
document.getElementById("loadStudy").onchange=async e=>{
  const file=e.target.files[0];
  if(!file)return;
  e.target.value="";
  try{
    if(file.size>8000000)throw new Error("文件过大");
    const msg=await importFromCode(await file.text());
    if(msg)alert(msg);
  }catch(err){alert("无法导入学习记录，请选择刷题器导出的备份文件。");}
};
document.getElementById("mkCode").onclick = async ()=>{
  const hint = document.getElementById("codeResult");
  try{
    const code = await encodeCode(makePortable(
      document.getElementById("withWrong").checked,
      document.getElementById("withMap").checked));
    const r = showQr(code);
    if(r === "ok"){
      hint.textContent = "已生成「" + pname(PID) + "」的进度二维码（" + code.length +
                         " 个字符）——用另一台设备点「扫码导入」对准它";
    }else if(r === "no-lib"){
      hint.textContent = "进度码已经算好了，但画二维码的组件没加载出来（多半是断网时打开的）。" +
                         "办法：刷新页面再点一次。";
    }else if(r === "no-box"){
      hint.textContent = "找不到二维码显示区，页面可能没加载完整，刷新一下再试。";
    }else{
      const why = String(r).replace(/^fail:/, "");
      const full = /overflow|too (long|big)|length/i.test(why);
      hint.textContent = full
        ? "这张码太大了，请用「导出学习记录」换机，或取消勾选「错题记录」「活跃地图」后再试。"
        : "二维码生成失败：" + why + "。刷新页面再试一次。";
    }
  }catch(e){ hint.textContent = "生成失败：" + (e.message || e); }
};

/* ---------- 扫码导入（设备自带摄像头 + jsQR 解码） ---------- */
let scanStream = null, scanRAF = 0, scanSession = 0;
/** 彻底关闭取景框（成功导入或用户取消时用）。
 *  同时把 scanSession 加一，作废「还没返回」的 getUserMedia ——
 *  否则在等相机授权时点取消，相机仍会晚一步打开、灯一直亮着，
 *  藏起来的扫描循环还可能突然弹一句「已导入」。 */
function stopScan(){
  scanSession++;
  releaseCamera();
  const v = document.getElementById("scanVideo");
  if(v) v.style.display = "";
  const tip = document.getElementById("scanTip");
  if(tip){ tip.className = "scanTip"; tip.textContent = "把另一台设备上的二维码放进画面里"; }
  document.getElementById("scanWrap").classList.add("hide");
  document.getElementById("qrBox").classList.add("hide");
  document.getElementById("qrHint").classList.add("hide");
}
/** 只释放摄像头，取景框留着显示错误原因——避免"一闪就没了"看不出为什么 */
function releaseCamera(){
  if(scanRAF){ cancelAnimationFrame(scanRAF); scanRAF = 0; }
  if(scanStream){ scanStream.getTracks().forEach(t=>{ try{ t.stop(); }catch(e){} }); scanStream = null; }
  const v = document.getElementById("scanVideo");
  if(v) v.srcObject = null;
}
function scanFail(msg){
  releaseCamera();
  const v = document.getElementById("scanVideo");
  if(v) v.style.display = "none";
  const tip = document.getElementById("scanTip");
  if(tip){ tip.className = "scanTip scanTipErr"; tip.textContent = msg; }
  document.getElementById("codeHint").textContent = "扫码失败，原因见上方黑框";
}
/** 扫码结果可能是整段网址，也可能就是码本身 */
function pickCode(text){
  const m = /#p=(GQ1[GP]:[A-Za-z0-9\-_]+)/.exec(text || "");
  const raw = m ? m[1] : String(text || "").trim();
  const mm = /^(GQ1[GP]:)([A-Za-z0-9\-_]+)$/.exec(raw);
  if(!mm) return null;
  let body = mm[2].replace(/-/g, "+").replace(/_/g, "/");
  while(body.length % 4) body += "=";
  return mm[1] + body;
}
function scanLoop(){
  const sess = scanSession;
  const v = document.getElementById("scanVideo");
  const cv = document.getElementById("scanCanvas");
  if(!scanStream || !v || !cv) return;
  if(v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth){
    const w = v.videoWidth, h = v.videoHeight;
    const scale = Math.min(1, 640 / Math.max(w, h));
    cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
    const g = cv.getContext("2d");
    g.drawImage(v, 0, 0, cv.width, cv.height);
    const img = g.getImageData(0, 0, cv.width, cv.height);
    const res = jsQR(img.data, cv.width, cv.height, { inversionAttempts: "dontInvert" });
    if(res && res.data){
      const code = pickCode(res.data);
      stopScan();
      if(!code){ alert("扫到的不是进度码"); return; }
      importFromCode(code).then(msg=>{ if(msg) alert("已导入：" + msg); })
                          .catch(e=>alert("进度码无效：" + (e.message || e)));
      return;
    }
  }
  if(sess !== scanSession) return;   // 这一轮已被取消/被新一轮取代，不再续帧
  scanRAF = requestAnimationFrame(scanLoop);
}
/** 是否以"独立窗口/桌面图标"方式运行（此时没有地址栏，权限要按 App 去给） */
function isStandalone(){
  try{
    if(navigator.standalone === true) return true;
    if(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) return true;
    if(window.matchMedia && window.matchMedia("(display-mode: fullscreen)").matches) return true;
  }catch(e){}
  return false;
}
/** 相机权限被拒时，按运行方式给不同的操作路径 */
function permGuide(){
  if(isStandalone()){
    return "你现在是从桌面图标打开的（没有地址栏），要去系统里给这个应用授权：\n" +
           "① 回到桌面，长按「围棋6000题」图标\n" +
           "② 点「应用信息」/「应用详情」\n" +
           "③ 权限 → 相机 → 允许\n" +
           "④ 回来重开应用，再点扫码\n\n" +
           "（找不到的话：设置 → 应用 → 找到本应用 → 权限 → 相机）";
  }
  return "① 点地址栏左侧的 锁 / ⓘ 图标\n" +
         "② 找到「相机」→ 改成「允许」\n" +
         "③ 刷新页面后再点扫码\n\n" +
         "如果地址栏里没有相机选项，说明手机把浏览器的相机权限整体关了：\n" +
         "设置 → 应用 → Chrome → 权限 → 相机 → 允许";
}

/** 依次尝试几种约束：部分安卓机不接受 ideal / 对象形式的 facingMode */
async function openCamera(){
  const tries = [
    { video: { facingMode: { ideal: "environment" } }, audio: false },
    { video: { facingMode: "environment" }, audio: false },
    { video: true, audio: false }
  ];
  let last = null;
  for(let i=0;i<tries.length;i++){
    try{ return await navigator.mediaDevices.getUserMedia(tries[i]); }
    catch(e){
      last = e;
      // 权限被拒 / 非安全上下文，换约束也没用，直接停
      if(e && (e.name === "NotAllowedError" || e.name === "SecurityError" || e.name === "PermissionDeniedError")) break;
    }
  }
  throw last || new Error("未知错误");
}

/** 安卓上 videoWidth 常常要等 loadedmetadata，直接 play 会拿到 0×0 */
function waitVideoReady(v){
  return new Promise(res=>{
    if(v.videoWidth && v.readyState >= 1) return res(true);
    let done = false;
    const finish = ok=>{ if(!done){ done = true; res(ok); } };
    v.addEventListener("loadedmetadata", ()=>finish(true), { once:true });
    setTimeout(()=>finish(!!v.videoWidth), 3000);
  });
}

document.getElementById("scanCode").onclick = async ()=>{
  const hint = document.getElementById("codeHint");
  const diag = "（" + location.protocol + "｜" + (navigator.mediaDevices ? "有 camera API" : "无 camera API") + "）";
  if(typeof jsQR === "function"){} else {
    hint.textContent = "扫码功能只在网页版可用；本地文件版请用系统相机扫" + diag;
    return;
  }
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    hint.textContent = "这个浏览器不提供摄像头接口，换 Chrome 打开试试" + diag;
    return;
  }
  const mySess = ++scanSession;      // 本次扫码的会话号：取消或重开都会让它失效
  document.getElementById("qrBox").classList.add("hide");
  document.getElementById("qrHint").classList.add("hide");
  document.getElementById("scanWrap").classList.remove("hide");
  hint.textContent = "正在打开摄像头…";

  // 先查权限状态：被"阻止"过的话浏览器不会再弹框，只会直接拒绝
  let perm = "";
  try{
    if(navigator.permissions && navigator.permissions.query){
      const st = await navigator.permissions.query({ name: "camera" });
      perm = st.state || "";
    }
  }catch(e){}
  if(perm === "denied"){
    scanFail("相机权限被拒绝了。\n\n" + permGuide() +
             "\n\n不想折腾权限的话，直接用「从相册选二维码图片」，不需要相机。" + diag);
    return;
  }

  try{
    const st = await openCamera();
    // 等授权 / 等相机启动的这几秒里，用户可能已经点了取消（scanSession 变了）。
    // 这时必须立刻把这条流关掉，不能挂到界面上，否则相机灯一直亮。
    if(mySess !== scanSession){ try{ st.getTracks().forEach(t=>{ t.stop(); }); }catch(e){} return; }
    scanStream = st;
    const v = document.getElementById("scanVideo");
    v.srcObject = scanStream;
    await waitVideoReady(v);
    if(mySess !== scanSession){ releaseCamera(); return; }
    try{ await v.play(); }catch(e){ /* 有些安卓机 play() 会先报错，只要出画面就能解 */ }
    if(mySess !== scanSession){ releaseCamera(); return; }
    if(!v.videoWidth){
      scanFail("摄像头已打开，但拿不到画面（可能被其它 App 占用）" + diag);
      return;
    }
    hint.textContent = "对准另一台设备上的二维码";
    scanLoop();
  }catch(e){
    if(mySess !== scanSession) return;   // 已取消：别再弹一堆错误提示盖掉「已取消扫码」
    const name = (e && e.name) || "";
    let msg;
    if(name === "NotAllowedError" || name === "PermissionDeniedError")
      msg = "权限被拒绝：请点地址栏左侧的锁/信息图标 → 允许相机，然后重试";
    else if(name === "NotFoundError" || name === "DevicesNotFoundError")
      msg = "这台设备没有可用摄像头";
    else if(name === "NotReadableError" || name === "TrackStartError")
      msg = "摄像头被其它程序占用（比如相机、微信视频），关掉再试";
    else if(name === "SecurityError")
      msg = "当前打开方式不允许用摄像头：请用 https 网页或 Chrome，别在微信里打开";
    else msg = (e && e.message) || String(e);
    const extra = (name === "NotAllowedError" || name === "PermissionDeniedError")
      ? "\n\n" + permGuide() + "\n\n不想折腾权限的话，直接用「从相册选二维码图片」，不需要相机。"
      : "";
    scanFail("打不开摄像头：" + msg + extra + (name ? "\n\n" + name : "") + diag);
  }
};
/* ---------- 从相册选二维码图片（不需要相机权限） ---------- */
function decodeFromImage(file){
  return new Promise((resolve, reject)=>{
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = ()=>{
      try{
        const max = 1600;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const cv = document.getElementById("scanCanvas");
        cv.width = w; cv.height = h;
        const g = cv.getContext("2d");
        g.drawImage(img, 0, 0, w, h);
        const data = g.getImageData(0, 0, w, h);
        URL.revokeObjectURL(url);
        // 图片可能是反色的码，这里两种都试
        const res = jsQR(data.data, w, h, { inversionAttempts: "attemptBoth" });
        if(res && res.data) resolve(res.data);
        else reject(new Error("empty"));
      }catch(e){ URL.revokeObjectURL(url); reject(e); }
    };
    img.onerror = ()=>{ URL.revokeObjectURL(url); reject(new Error("image")); };
    img.src = url;
  });
}
document.getElementById("qrFile").onchange = async (e)=>{
  const hint = document.getElementById("codeHint");
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if(!f) return;
  if(typeof jsQR !== "function"){ hint.textContent = "解码库没加载成功，刷新页面再试"; return; }
  hint.textContent = "正在识别图片…";
  try{
    const txt = await decodeFromImage(f);
    const code = pickCode(txt);
    if(!code){ hint.textContent = "图片里是一段文字，但不是本应用的进度码"; return; }
    const msg = await importFromCode(code);
    hint.textContent = msg ? "已导入：" + msg : "已取消导入";
  }catch(err){
    hint.textContent = (err && err.message === "empty")
      ? "这张图里找不到二维码：尽量用原图、别裁剪，截图时让码占满画面"
      : "读取图片失败：" + ((err && err.message) || err);
  }
};

document.getElementById("scanCancel").onclick = ()=>{
  stopScan();
  document.getElementById("codeHint").textContent = "已取消扫码";
};

/* ---------- 做题 ---------- */
let queue = [], cur = null, curIdx = -1, alive = [], cell = 20, ox = 0, oy = 0, ok = 0, bad = 0, answered = false, step = 0, placed = [];
/* curIdx 单独存题号，不再往 DATA 的题目对象上挂 _i 字段。
   alive = 当前仍与「已走序列」一致的正解线路候选集，跨手保持（见 branchStep）。 */
let timeUp = false, tickId = null, remaining = 0, running = false, lastTick = 0;
let sessSec = 0, secTick = null, paused = false;   // 本次实际做题秒数（整数秒，暂停时不计）
let sessLast = 0, secCarry = 0, hiddenPause = false; // 时间戳基准 / 不足1秒零头 / 是否因切后台自动暂停
let autoTimer = null;                              // 答对后自动进下一题的定时器
let lockUntil = 0, coolTimer = null;               // 答错后的棋盘冷却：期间点击直接忽略，把「错了就立刻换点再试」的反射打断
let t0 = 0, firstJudged = false, sessN = 0, requeued = {};
let wrongThisQ = 0;   // 本题这一遍错了几次（进下一题归零）。错到 3 次才做对，基本是试出来的，要收进错题集
let firstError = null; // 这次首次走错时的正解分支、已走手数、错点行列
let orientation=0, isRecordedMiss=false, attemptLogged=false, attemptKind=0;
let priority=null; // 独立于正题的队列，不把到期题写入正题续练快照
function clearPriority(){
  if(priority) document.getElementById("phead").textContent=priority.heading;
  priority=null;
  document.getElementById("skipReview").classList.add("hide");
}
function reviewLimit(){
  return S.dailyMode==="count" ? Math.min(10,Math.floor(S.dailyCount/3)) : 10;
}
function priorityLeft(){
  if(S.today.skipReview || (S.dailyMode==="time" && (S.today.reviewMs||0)>=S.dailyMin*20000)) return 0;
  return Math.max(0,reviewLimit()-(S.today.reviewN||0));
}
function dueReviews(){
  const rec=i=>reviewOf(S.lv,i), due=i=>reviewDue(rec(i)),day=today();
  return wrongOf(S.lv).filter(i=>due(i)<=day).sort((a,b)=>
    due(a).localeCompare(due(b)) || (rec(b).errors||0)-(rec(a).errors||0) || a-b);
}
function beginPriority(snap){
  if(!queue.length || makeupDay || (snap && !snap.priority) || !priorityLeft()) return;
  const batch=dueReviews().slice(0,priorityLeft());
  if(!batch.length)return;
  priority={batch,heading:document.getElementById("phead").textContent};
  document.getElementById("skipReview").classList.remove("hide");
}
function finishPriorityItem(){
  if(!priority)return;
  S.today.reviewN=(S.today.reviewN||0)+1;
  queue=queue.filter(i=>i!==curIdx);
}
document.getElementById("skipReview").onclick=()=>{
  if(!priority || !practiceAction())return;
  S.today.skipReview=true;
  save();
  nextQ();
};
let customMode = false;                            // 当前是不是错题重练（快照要打标记，别被正常练习恢复）
let lastCapCount = 0;                              // 最后一手吃了几子（吃子那手多留时间看清棋形）

// 防挂机共用训练时钟。落子（含答错）、看答案和手动翻题才刷新思考时间。
const IDLE_MS = 2 * 60 * 1000;
let idleUntil = 0, pausedCountdown = false;
function checkIdle(){
  if(!idleUntil || paused || timeUp || Date.now() < idleUntil) return false;
  pauseSession(true);
  return true;
}
function practiceAction(){
  // 后台节流可能让点击比定时器先到，不能直接延长已过期的时限。
  if(paused || timeUp || checkIdle()) return false;
  if(sessLast) idleUntil = Date.now() + IDLE_MS;
  return true;
}
function practicePulse(){
  if(paused || timeUp || !sessLast) return;
  if(makeupDay) return makeupTick();
  if(!running && checkIdle()) return;
  settleSec();
}
function runSecClock(){
  paused = false; hiddenPause = false;
  sessLast = Date.now();
  idleUntil = sessLast + IDLE_MS;
  secTick = setInterval(practicePulse, 1000);
}

// 补练只用一只秒表，倒计时和存档都由同一份毫秒数计算。
function makeupRow(){
  const task=makeupTask(makeupDay);
  return task.log[practiceDate] || (task.log[practiceDate]={n:0,ms:0});
}
function updateMakeupClock(){
  const task=makeupTask(makeupDay), {n,ms}=makeupTotal(task);
  remaining=task.mode==="time" ? Math.max(0,task.goal-ms) : 0;
  const secs=Math.ceil(remaining/1000);
  if(task.mode==="time" && !remaining && !n){
    document.getElementById("clock").textContent="还需做对 1 题";
    return;
  }
  document.getElementById("clock").textContent=task.mode==="count" ?
    n + "/" + task.goal + " 题" : "剩余 " + Math.floor(secs/60) + ":" + String(secs%60).padStart(2,"0");
}
function makeupReady(task){
  const total=makeupTotal(task);
  return task.mode==="time" ? total.ms>=task.goal && total.n>0 : total.n>=task.goal;
}
function makeupTick(){
  if(!makeupDay || paused) return;
  if(practiceDate!==today()) return leavePractice();
  settleSec();
  updateMakeupClock();
  if(makeupReady(makeupTask(makeupDay))) return leavePractice();
  if(!checkIdle()) save();
}
function finishMakeup(){
  const day=makeupDay, tk=practiceDate, task=makeupTask(day), total=makeupTotal(task);
  const reached=makeupReady(task);
  const reason=makeupBlock(day,tk);
  makeupDay=""; practiceDate="";
  if(!reached || reason){
    save();
    return null;
  }
  S.makeups=makeupDays().concat(day);
  task.finished=tk;
  Medals.grant(S);
  save();
  return {day,...total};
}
function showMakeupResult(result){
  const {day,ms,n}=result;
  const text=day + " 已补卡\n补练 " + duration(ms) + " · " + n + " 题\n" +
    monthName(day) + "还可补 " + makeupLeft(day) + " 次";
  SFX.done();
  const start=roundAllDone(S.lv) ? null : ()=>startPractice();
  makeupMessage("补卡成功",text,"开始今日训练",start,"返回首页");
}

function stopTimer(){ if(tickId){ clearInterval(tickId); tickId = null; } }
/** 把「上次结算到现在」的可见时长结进 sessSec。
 *  用时间戳差值而不是数定时器次数：切后台会先结算再停，回来重置基准，
 *  后台节流 / 设备休眠都不会把十几分钟算进来。单次最多 5 秒，与倒计时 tick 同思路。
 *  不足 1 秒的零头留在 secCarry，sessSec 始终是整数秒，原有显示与存档逻辑不用改。 */
function settleSec(){
  if(paused || !sessLast) return;
  // 定时器即使迟到，也只结算到自动暂停的那一刻。
  const now = Math.min(Date.now(), idleUntil || Infinity);
  const d = Math.min(5000, Math.max(0, now - sessLast));
  if(makeupDay){
    sessLast=now;
    const midnight=new Date(practiceDate+"T00:00:00");
    midnight.setDate(midnight.getDate()+1);
    const active=Math.max(0,d-Math.max(0,now-midnight.getTime()));
    const task=makeupTask(makeupDay), total=makeupTotal(task);
    const room=task.mode==="time" && total.ms<task.goal ? task.goal-total.ms : active;
    makeupRow().ms+=Math.min(room,active);
    return;
  }
  if(priority) S.today.reviewMs=(S.today.reviewMs||0)+d;
  secCarry += d;
  const add = Math.floor(secCarry / 1000);
  if(add){ sessSec += add; secCarry -= add * 1000; }
  sessLast = now;               // 基准取同一个时刻，避免毫秒级漂移
}
function stopSecClock(){
  if(secTick) clearInterval(secTick);
  secTick = null;       // 无条件标记「已停」，不依赖 interval 返回值的真假
  settleSec();          // 停之前把最后一段零头结掉
  idleUntil = 0;
  sessLast = 0;         // 0 = 已停，后台期间不再累计
}
function startSecClock(init){
  stopSecClock();                        // 先结掉并停掉旧时钟
  sessSec = init || 0; secCarry = 0;
  runSecClock();
}
/** 只暂停 / 恢复秒表，与「有没有倒计时」(running) 解耦。
 *  auto=true 表示切后台自动暂停，回到前台会自动续上，不弹遮罩也不要求点「继续」。 */
function pauseSec(auto){
  window.Kids?.silence();
  if(paused || timeUp) return;
  stopSecClock(); paused = true;
  if(auto) hiddenPause = true;
}
function resumeSec(){
  if(!paused || timeUp) return;
  runSecClock();
}
/** 把「这次做到哪儿了」存下来。只在题与题之间存，恢复时当前题从头开始。 */
function saveSess(){
  if(makeupDay){
    settleSec();
    if(makeupReady(makeupTask(makeupDay))) return leavePractice();
    save(); return;
  }
  if(!cur) return;
  // 时间到＝这轮已经结束，别再存"还剩 0 秒"的快照。
  // 否则切后台/锁屏会把它写回来，下次打开就是「接着上次 · 1 分钟」——
  // 那 1 分钟是恢复路径的下限兜底，看着像"设置被改成了 1 分钟"。
  if(timeUp) return;
  // 正在做最后一题也要存剩余时间，但已经答完不能再恢复。
  if(!priority && !queue.length && ((!sessLast && !paused) || answered || lvSt(S.lv).done[curIdx])) return;
  S.sess = { day: today(), at: Date.now(), lv: S.lv, pass: lvSt(S.lv).pass, mode: S.dailyMode,
             left: remaining, queue: queue.slice(), cur: priority ? null : curIdx, priority:!!priority,
             // ok/bad 要分开存：只存 sessN 的话，恢复时会把"本次做题数"当成"本次对"，
             // 一题错两次再做对，也会显示成 对 1 错 0。
             done: sessN, ok: ok, bad: bad, sec: sessSec, custom: customMode };
  save();
}
function clearSess(){ if(S.sess){ S.sess = null; save(); } }
/** 快照有效条件：同一天、12 小时内、级别/轮次/模式都没变 */
function validSess(){
  const s = S.sess;
  if(!s || !s.day || s.day !== today()) return null;
  if(Date.now() - (s.at || 0) > 12*3600*1000) return null;
  if(s.lv !== S.lv) return null;
  if(s.pass !== lvSt(S.lv).pass) return null;
  if(s.mode !== S.dailyMode) return null;
  if(s.custom) return null;            // 错题重练的队列不能当成正常练习接着做
  return s;
}

function endSession(){
  if(S.today.d !== today()) S.today = freshToday();
  window.Kids?.elapsed(sessSec);
  if(sessSec > 0){
    /* 错题重练的时长不进 today.sec：那份额度只留给正题，
       否则重练 3 分钟就等于把当天的正题时间削掉 3 分钟。单记在 rs 里给首页展示。 */
    if(customMode) S.today.rs = (S.today.rs || 0) + sessSec;
    else S.today.sec = (S.today.sec || 0) + sessSec;
    sessSec = 0;
  }
  secCarry = 0;
  save();
}
/** 倒计时按"实际在做题的时间"累计，暂停/切后台都不走表 */
function tick(){
  if(paused) return;
  const now = Math.min(Date.now(), idleUntil || Infinity);
  // 单次最多扣 5 秒：万一系统把定时器节流（或设备睡眠后没触发 visibilitychange），
  // 不至于一口气把十几分钟全扣掉
  if(running) remaining = Math.max(0, remaining - Math.min(5000, Math.max(0, now - lastTick)));
  lastTick = now;
  const whole=Math.ceil(remaining/1000), m = Math.floor(whole/60), s = whole%60;
  document.getElementById("clock").textContent =
      remaining > 0 ? ("剩余 " + m + ":" + String(s).padStart(2,"0")) : "0:00";
  if(remaining <= 0 && !timeUp){
    window.Kids?.silence();
    timeUp = true; running = false; stopTimer(); stopSecClock(); clearPriority(); queue = []; endSession(); clearSess(); SFX.timeup();
    S.roundBase = S.today.sec || 0;   // 本轮到此为止，下次再开始是新一轮
    save();
    flashBoard("时间到", "点返回看进度 · 或再来 5 分钟");
    document.getElementById("pause").classList.add("hide");
    document.getElementById("addTime").classList.remove("hide");
    document.getElementById("fb").className = "fb";
    window.Kids?.finish("今日练习完成");
    document.getElementById("fb").textContent = "时间到，这轮就到这儿" +
        ((S.today.sec || 0) >= S.dailyMin*60 ? "（今天的 " + S.dailyMin + " 分钟够了）" : "");
  } else if(running) checkIdle();
}

/** 棋盘中央闪一次大字（时间到 / 本次做完共用）。
    不挡点击、也不遮棋盘——时间到之后孩子还得把手上这题做完。
    tone="ok" 用绿色，否则用红色。 */
function flashBoard(main, sub, tone){
  const m = document.getElementById("endMask");
  if(!m) return;
  const b = document.getElementById("endMaskMain");
  const s = document.getElementById("endMaskSub");
  if(b) b.textContent = main;
  if(s) s.textContent = sub || "";
  m.classList.remove("show");
  m.classList.remove("ok");
  void m.offsetWidth;                    // 强制重排，让动画能重放（加时后再次超时用得上）
  if(tone === "ok") m.classList.add("ok");
  m.classList.add("show");
}

/** 收掉棋盘中央的结束大字（重新开题 / 加时 / 返回首页时用） */
function hideEndMask(){
  const m = document.getElementById("endMask");
  if(m) m.classList.remove("show");
}

/** 时间到之后加时：再给 5 分钟，不占每日额度，队列按剩余未做题重建 */
function addFiveMinutes(){
  if(!timeUp) return;
  timeUp = false; paused = false;
  hideEndMask();                         // 加时了就别再挂着「时间到」
  document.getElementById("addTime").classList.add("hide");
  document.getElementById("pauseMask").classList.add("hide");
  document.getElementById("pause").classList.remove("hide");
  document.getElementById("pause").textContent = "暂停";
  const st = lvSt(S.lv);
  requeued = {};                    // 队列重建了，之前「本会话已重排」的标记要一并清掉
  // 和 start 里同一套规则：待重做的题即使"已完成"也要排进来，
  // 否则加时之后错题就再也不会出现在队首（上次修 start 时漏了这一处）。
  queue = planList(S.lv).filter(k => !st.done[k]);
  S.roundBase = S.today.sec || 0;   // 加时算独立一轮，不影响下次的扣减
  startSecClock(0);
  window.Kids?.begin(true);
  startCountdown(5 * 60 * 1000);
  document.getElementById("fb").className = "fb";
  // 队列空也交给 nextQ 统一收尾：那里会判定「本轮真做完 → 给进入下一轮」或
  // 「本轮还剩 N 题 → 只报这批做完」，不必在这里另写一套文案。
  nextQ();
}

function startCountdown(ms){
  remaining = ms; running = true; lastTick = Date.now();
  stopTimer(); tickId = setInterval(tick, 250); tick();
}
function setTypesDisabled(on){
  document.querySelectorAll("#types button").forEach(b=>{ b.disabled = on; });
}
function pauseSession(idle=false){
  if(paused || timeUp || (!running && !idle)) return;
  pausedCountdown = running;
  running = false; stopTimer();
  pauseSec(false);
  if(makeupDay){
    updateMakeupClock();
    if(makeupReady(makeupTask(makeupDay))) return leavePractice();
  }
  saveSess();
  setTypesDisabled(true);
  document.getElementById("nextAfterWrong").disabled = true;
  const button = document.getElementById("pause");
  button.classList.remove("hide");
  button.textContent = "继续";
  document.getElementById("pauseTitle").textContent = idle ? "2 分钟未操作，已自动暂停" : "已暂停";
  document.getElementById("pauseMask").classList.remove("hide");
}
function resumeSession(){
  if(timeUp || running || !paused || hiddenPause) return;
  if(makeupDay && practiceDate!==today()) return leavePractice();
  running = pausedCountdown;
  lastTick = Date.now();
  stopTimer();
  if(running && !makeupDay) tickId = setInterval(tick, 250);
  resumeSec();
  setTypesDisabled(false);
  document.getElementById("nextAfterWrong").disabled = false;
  const button = document.getElementById("pause");
  button.textContent = "暂停";
  button.classList.toggle("hide", !running);
  document.getElementById("pauseMask").classList.add("hide");
}
document.getElementById("start").onclick = ()=>startPractice();
function startPractice(){
  if(!currentCopy()) return;
  clearPriority();
  if(S.today.d!==today()){ S.today=freshToday(); S.roundBase=0; save(); }
  SFX.unlock();
  const st = lvSt(S.lv);
  // 待重做的题即使已经"做对过"也要排进来：
  // 「错 3 次才做对」的题同时有 done=1 和 retry=1，只按 done 过滤会把它一起剔掉，
  // 结果 planList 插好的队首白插了。
  const all = planList(S.lv).filter(k => !st.done[k]);
  const task = makeupDay ? makeupTask(makeupDay) : null;
  const snap = task ? null : validSess();
  const countLeft=S.dailyCount - (S.today.n % S.dailyCount);
  document.getElementById("play").classList.toggle("supplement",!!task);

  customMode = false;
  ok = 0; bad = 0; sessN = 0; timeUp = false; requeued = {}; stopTimer();
  running = false; remaining = 0;
  document.getElementById("clock").textContent = "";
  document.getElementById("pauseMask").classList.add("hide");
  document.getElementById("addTime").classList.add("hide");
  document.getElementById("pause").classList.remove("hide");
  document.getElementById("pause").textContent = "暂停";
  // 只有限时模式才显示暂停按钮
  document.getElementById("pause").classList.toggle("hide", S.dailyMode !== "time");

  let initSec = 0, roundMin = S.dailyMin;   // 本轮实际拿到多少分钟（今天已做过一部分时，会小于设置值）
  if(task){
    queue=all.slice();
    running=task.mode==="time";
    document.getElementById("pause").classList.toggle("hide", !running);
    updateMakeupClock();
  } else if(snap){
    // 接着上次被打断的那次：题目从当前题起，剩余时间也接上
    queue = snap.queue.slice();
    if(snap.cur !== null && snap.cur !== undefined) queue.unshift(snap.cur);
    if(snap.rebuild || st.done[snap.cur]) queue=all.slice();
    if(S.dailyMode==="count") queue=queue.slice(0,countLeft);
    sessN = snap.done || 0;
    ok = (snap.ok !== undefined) ? snap.ok : sessN;   // 旧快照没有 ok 字段，退回原口径
    bad = snap.bad || 0;
    initSec = snap.sec || 0;
    if(S.dailyMode === "time"){
      // 上限：今天还有额度就用额度，已经做够就按设定时长（别再写死成 1 分钟/5 分钟）
      const rest = S.dailyMin*60 - (S.today.sec || 0);
      const capSec = rest > 0 ? rest : S.dailyMin*60;
      const ms = Math.min(snap.left || capSec*1000, Math.max(1,capSec-initSec)*1000);
      roundMin = Math.ceil(ms/1000)/60;
      startCountdown(ms);
    }
  } else if(S.dailyMode === "count"){
    queue = all.slice(0, countLeft);
  } else if(S.dailyMode === "time"){
    queue = all.slice();
    // 倒计时接续"今天还剩多少分钟"，而不是每次都从满额重来
    const targetSec = S.dailyMin * 60;
    const doneSec = (S.today.d === today() ? (S.today.sec || 0) : 0);
    let leftSec = targetSec - doneSec;
    // 今天已经做够：再开一轮，但要按「这一轮已经用掉多少」扣，不能每次都给满。
    // roundBase = 本轮起点（当时的 today.sec）。否则做完 2 分钟、再开一轮用 30 秒、
    // 返回再进来又是满 2 分钟——靠退出重进就能无限刷时间。
    if(leftSec <= 0){
      const base = S.roundBase || 0;
      const usedThisRound = Math.max(0, doneSec - base);
      if(usedThisRound >= targetSec){
        leftSec = targetSec;      // 这一轮也用完了：重新起一轮
        S.roundBase = doneSec;
      } else {
        leftSec = targetSec - usedThisRound;
      }
    } else {
      S.roundBase = doneSec;      // 今日额度还没用完，本轮从当前位置起算
    }
    roundMin = leftSec / 60;
    startCountdown(leftSec * 1000);
  } else {
    queue = all.slice();          // 自由模式：不限量，做到点返回
  }
  startSecClock(initSec);

  const st2 = lvSt(S.lv);
  document.getElementById("phead").textContent = task ? "补练 " + makeupDay.slice(5) + " · " + DATA[S.lv].lb :
      DATA[S.lv].lb + " · 第 " + st2.pass + " 轮 · " +
      // 限时模式要报"本轮实际拿到的分钟数"，不是设置值：今天做过一部分时这轮可能只有 5 分钟，
      // 若照抄设置里的 15，用户会以为"明明 15 分钟怎么 5 分钟就结束"。
      (S.dailyMode==="free" ? "自由" : (S.dailyMode==="count" ? queue.length+" 题" : Number.isInteger(roundMin) ? roundMin+" 分钟" : duration(Math.round(roundMin*60000)))) +
      (snap ? " · 接着上次" : "");
  beginPriority(snap);
  document.getElementById("home").classList.add("hide");
  document.getElementById("play").classList.remove("hide");
  window.Kids?.begin();
  nextQ();
}
document.getElementById("quit").onclick = leavePractice;
function leavePractice(){
  window.Kids?.silence();
  const finishedTime=timeUp;
  document.getElementById("prize")?.close?.();
  clearTimeout(autoTimer); autoTimer = null;
  stopTimer(); stopSecClock();
  clearPriority();
  let result=null;
  if(makeupDay) result=finishMakeup();
  else { endSession(); clearSess(); }
  running=false; cur=null; queue=[];
  document.getElementById("play").classList.remove("supplement");
  SFX.cancel();                     // 掐掉还没响的延时音效，退出后不该再冒出"叮"
  // 返回首页＝这次做题结束，把所有"做题态"收干净。
  // 光藏起 #play 不够：暂停态、时间到态、冷却定时器、禁用的错因区都会留到下一局，
  // 尤其 setTypesDisabled(true) 之后只有「继续」会解禁，走返回就会让错因按钮一直点不动。
  paused = false; hiddenPause = false; timeUp = false;
  customMode = false;               // 重练中途退出，模式标记要收干净，下次进来就是正题
  wrongThisQ = 0;
  resetCool();
  setTypesDisabled(false);
  document.getElementById("nextAfterWrong").disabled = false;
  document.getElementById("types").classList.add("hide");
  document.getElementById("nextAfterWrong").classList.add("hide");
  document.getElementById("pauseMask").classList.add("hide");
  hideEndMask();
  document.getElementById("clock").textContent = "";
  document.getElementById("addTime").classList.add("hide");
  document.getElementById("pause").textContent = "暂停";
  document.getElementById("play").classList.add("hide");
  document.getElementById("home").classList.remove("hide");
  renderHome();
  if(result) showMakeupResult(result);
  else window.Kids?.exit(finishedTime);
}
/** 答对后自动进下一题；多步题多给一点时间看清整块棋形 */
function scheduleAutoNext(){
  clearTimeout(autoTimer); autoTimer = null;
  if(S.autoNext === false) return;
  const n = Math.max(1, step);       // 按实际走过的手数停留，短线路不再按第一条长线路多等
  let delay = Math.min(1800, 900 + 150 * (n - 1));     // 单步 900ms，9 手封顶 1800ms
  if(lastCapCount > 0) delay = Math.min(2600, delay + 700);  // 刚吃了子，多留一会儿看清空出来的点
  autoTimer = setTimeout(()=>{ if(answered && !paused && !timeUp) nextQ(); }, delay);
}

function nextQ(){
  window.Kids?.silence();
  clearTimeout(autoTimer); autoTimer = null;
  document.getElementById("nextAfterWrong").classList.add("hide");
  if(timeUp){ document.getElementById("fb").className="fb";
              document.getElementById("fb").textContent="时间到，点右上「返回」看今天的进度"; return; }
  // 旧存档 / 换设备导入的错题号可能超出当前题库，逐条跳过，别让 cur 变成 undefined 崩掉整页
  let idx = null;
  if(priority){
    settleSec();
    if(priorityLeft() && priority.batch.length){
      idx=priority.batch.shift();
      document.getElementById("phead").textContent="优先复习 · 剩 "+(priority.batch.length+1)+" 道";
    }else{
      clearPriority();
      if(S.dailyMode==="count"){
        const left=S.dailyCount-(S.today.n%S.dailyCount);
        queue=queue.slice(0,left);
        document.getElementById("phead").textContent=DATA[S.lv].lb+" · 正题 "+queue.length+" 道";
      }
    }
  }
  while(idx===null && queue.length){
    const k = queue.shift();
    if(Number.isInteger(k) && k >= 0 && k < DATA[S.lv].p.length){ idx = k; break; }
  }
  if(idx === null && makeupDay){
    // 达到轮次边界时保留补练余额，由孩子确认是否进入下一轮。
    const finishedRound=roundAllDone(S.lv);
    const day=makeupDay;
    leavePractice();
    if(!makeupTask(day).finished && finishedRound && !makeupBlock(day,today())){
      if(lvSt(S.lv).pass>=10) return makeupMessage("本级已完成","补练进度已保存。换个级别后，点原日期继续。");
      makeupMessage("本轮已完成","补练进度已保存。进入下一轮继续补练？","继续补练",()=>{
        if(!roundAllDone(S.lv) || makeupBlock(day,today())) return renderHome();
        document.getElementById("nextpass").click();
        makeupDay=day; practiceDate=today(); startPractice();
      },"返回首页");
    }
    return;
  }
  if(idx === null){
    // 队列做完：把本次实际做题秒数结进今日，别让秒表在「本次做完啦」页面上继续空转
    running=false; stopTimer(); stopSecClock(); endSession();
    document.getElementById("pause").classList.add("hide");
    SFX.done(); clearSess();
    window.Kids?.finish(customMode?"重练完成":roundAllDone(S.lv)?"本轮完成":S.dailyMode==="count"&&S.today.n>=S.dailyCount?"今日练习完成":"这批练习完成");
    // 务必收掉残留的错因按钮：题已经做完了，这时点「没数清气」会给已完成的题写错因、
    // 还会把它拉进待重做队列（curIdx 仍停在最后一题）。
    document.getElementById("types").classList.add("hide");
    document.getElementById("nextAfterWrong").classList.add("hide");
    /* 错题重练收尾：这不是「做完一轮正题」。
       重练是从首页「错题集」进的，队列只是本档的错题号，刷完只代表错题过了一遍；
       若照下面正题的逻辑给出「进入第 N+1 轮」，一点就 st.pass++ 且 st.done 清空，
       没做完的那一轮会被直接跳过（吴总 12-03 踩到：第 1 轮只做到 65 题，
       重练完错题就跳进了第 2 轮，65 题的记录也一起没了）。 */
    if(customMode){
      customMode = false;
      const nrB = document.getElementById("nextRound");
      if(nrB) nrB.classList.add("hide");
      const pending = wrongOf(S.lv);
      const due = pending.filter(i=>reviewDue(reviewOf(S.lv,i))<=today()).length;
      document.getElementById("fb").className = "fb ok";
      document.getElementById("fb").textContent = "错题重练做完啦 · 点右上「返回」接着做正题";
      flashBoard("重练完成", due ? "今天还有 " + due + " 道待复习" :
        pending.length ? "本档还有 " + pending.length + " 道等下次复习" : "可在「已掌握」里复盘", "ok");
      return;
    }
    const stDone = lvSt(S.lv);
    /* 队列空 ≠ 本轮做完。固定题数模式下队列只是「今天这一批」（start 里
       all.slice(0, dailyCount)），本轮可能还剩几十题；这时若无条件给「进入下一轮」，
       一点就 st.pass++ 且 st.done 清空，剩下的题被跳过、已完成的记录也没了。
       首页那颗「进入第 N 轮」用的是 done 判定（planList 全做完），这里必须与它同口径。 */
    const restRound = planList(S.lv).filter(k => !stDone.done[k]).length;
    if(!roundAllDone(S.lv)){
      const nrR = document.getElementById("nextRound");
      if(nrR) nrR.classList.add("hide");
      document.getElementById("fb").className = "fb ok";
      document.getElementById("fb").textContent = "今天这批做完了 · 本轮还剩 " + restRound + " 题";
      flashBoard("这批做完了", "本轮还剩 " + restRound + " 题，下次接着做", "ok");
      return;
    }
    document.getElementById("fb").textContent = "本轮做完啦 · 可以进入下一轮，也可以返回看进度";
    document.getElementById("fb").className="fb ok";
    // 这一轮真的做完了：直接给「进入下一轮」的入口，不用先退回首页再点开始
    const nrBtn = document.getElementById("nextRound");
    if(nrBtn){
      if(stDone.pass >= 10){
        nrBtn.classList.add("hide");
      }else{
        nrBtn.textContent = "进入第 " + (stDone.pass + 1) + " 轮（要做 " +
                            goalOf(S.lv, stDone.pass + 1) + " 题）";
        nrBtn.classList.remove("hide");
      }
    }
    flashBoard("做完啦", stDone.pass >= 10 ? "本级 10 轮已走完" : "点下面进入下一轮，或返回看进度", "ok");
    return;
  }
  resetCool();                                 // 冷却不能跨题残留
  hideEndMask();                               // 有新题了，把上一轮的「时间到 / 做完啦」收掉
  const nrHide = document.getElementById("nextRound");
  if(nrHide) nrHide.classList.add("hide");
  wrongThisQ = 0;
  firstError = null;
  const source=DATA[S.lv].p[idx], rec=reviewOf(S.lv,idx);
  const due=!!S.wrong[S.lv]?.[idx] && !rec.done && reviewDue(rec)<=today();
  attemptKind=due ? 1 : customMode || priority ? 2 : 0;
  orientation=due && rec.first ? reviewOrientation(source) : 0;
  isRecordedMiss=attemptLogged=false;
  cur = orientProblem(source,orientation); curIdx = idx; answered = false; step = 0; placed = [];
  // 候选线路跨手保持：原题库用 (20,20) 分隔的是同一棵解答树上的分支，
  // 分叉点几乎都在黑手，白棋应手在分叉前一致；不能每手重新去 qa 里取第一个命中项
  alive = answerLines(cur).slice();
  firstJudged = false; t0 = Date.now(); lastCapCount = 0;
  document.getElementById("iq").textContent = "第 " + (idx+1) + " 题";
  document.getElementById("ir").textContent = ok;
  document.getElementById("iw").textContent = bad;
  document.getElementById("fb").textContent = cur.t || "请落子";
  document.getElementById("fb").className = "fb";
  document.getElementById("types").classList.add("hide");
  setTypesDisabled(false);                     // 新题开放错因区（上一局若停在暂停态可能还锁着）
  draw();
  window.Kids?.question();
  saveSess();
}
/* ---------- 自动提子 ----------
 * 题库里约一半的答案会吃子：全库 7356 条答案分支中有 3444 条、共应提掉 11017 子。
 * 旧版只是把「初始棋子 + 已落子」照单全画，被吃的子一直留在盘上，孩子看到的是错棋形。
 * 这里按落子顺序重建盘面，每手之后按围棋规则提掉无气的对方棋块。
 * 初始盘面原样保留（那就是题面），只处理落子带来的变化；答案序列经全库校验无自杀手。 */
function inBoard(r,c){ return r>=0 && r<NB && c>=0 && c<NB; }
/** 找 (r,c) 所在同色棋块，返回棋子坐标列表和气的数目 */
function groupInfo(b, r, c, col){
  const stones = [], seen = new Set(), libs = new Set(), stack = [[r,c]];
  while(stack.length){
    const [y,x] = stack.pop(), k = y*NB+x;
    if(seen.has(k)) continue;
    seen.add(k); stones.push([y,x]);
    DIRS.forEach(d=>{
      const ny = y+d[0], nx = x+d[1];
      if(!inBoard(ny,nx)) return;
      const v = b[ny][nx];
      if(v === 0) libs.add(ny*NB+nx);
      else if(v === col && !seen.has(ny*NB+nx)) stack.push([ny,nx]);
    });
  }
  return { stones, libs: libs.size };
}
/** 落子后提掉四邻中已无气的对方棋块，返回提子数。
 *  自杀手不自行移除（题库不会出现，保留可见比莫名少子更友好）。 */
function captureAfter(b, r, c, col){
  const opp = col === 1 ? 2 : 1, checked = new Set();
  let n = 0;
  DIRS.forEach(d=>{
    const y = r+d[0], x = c+d[1], k = y*NB+x;
    if(!inBoard(y,x) || b[y][x] !== opp || checked.has(k)) return;
    const g = groupInfo(b, y, x, opp);
    g.stones.forEach(p=>checked.add(p[0]*NB+p[1]));
    if(g.libs === 0) g.stones.forEach(p=>{ b[p[0]][p[1]] = 0; n++; });
  });
  return n;
}
/** 由题面 + 已落子序列重建当前盘面；capLog[i] 记第 i 手提掉了几子 */
function playBoard(problem=cur, moves=placed){
  const b = Array.from({length:NB}, ()=>new Array(NB).fill(0));
  (problem.s || []).forEach(p=>{ if(inBoard(p[0],p[1])) b[p[0]][p[1]] = p[2]; });
  const capLog = [];
  (moves || []).forEach(p=>{
    if(!inBoard(p[0],p[1])){ capLog.push(0); return; }
    b[p[0]][p[1]] = p[2];
    capLog.push(captureAfter(b, p[0], p[1], p[2]));
  });
  return { board:b, capLog };
}

/** from = 本次点击开始落子前的 placed 长度；只统计这一次新落的手数造成的提子 */
function draw(from){
  const pb = playBoard(), board = pb.board;
  const caps = pb.capLog.slice(Math.max(0, from || 0)).reduce((a,b)=>a+b, 0);
  const svg = document.getElementById("svg");
  const area = renderBoard(svg,cur,board);
  cell = area.cell; ox = oy = area.pad;
  svg.onclick = onTap;
  svg._c0 = area.c0; svg._r0 = area.r0;
  return caps;
}
// 复盘与实战共用提子和绘图，复盘不改变做题时的棋盘、点击坐标和计时。
function renderBoard(svg,cur,board){
  const s = cur.s;
  let r0 = 18, r1 = 0, c0 = 18, c1 = 0;
  s.forEach(p=>{ r0=Math.min(r0,p[0]); r1=Math.max(r1,p[0]); c0=Math.min(c0,p[1]); c1=Math.max(c1,p[1]); });
  if(cur.q) cur.q.forEach(p=>{ r0=Math.min(r0,p[0]); r1=Math.max(r1,p[0]); c0=Math.min(c0,p[1]); c1=Math.max(c1,p[1]); });
  // 多分支题：所有分支都要进视野，否则第二条线路会落在框外
  if(cur.qa) cur.qa.forEach(b=>b.forEach(p=>{ r0=Math.min(r0,p[0]); r1=Math.max(r1,p[0]); c0=Math.min(c0,p[1]); c1=Math.max(c1,p[1]); }));
  r0=Math.max(0,r0-1); c0=Math.max(0,c0-1); r1=Math.min(18,r1+1); c1=Math.min(18,c1+1);
  // 至少 9×9 视野，保持棋形有上下文
  const needW = Math.max(9, c1-c0+1), needH = Math.max(9, r1-r0+1);
  const mc = Math.round((c0+c1)/2), mr = Math.round((r0+r1)/2);
  c0 = Math.min(Math.max(0, mc - Math.floor(needW/2)), 19-needW); c1 = c0 + needW - 1;
  r0 = Math.min(Math.max(0, mr - Math.floor(needH/2)), 19-needH); r1 = r0 + needH - 1;
  const w = c1-c0+1, h = r1-r0+1;
  const cell = Math.max(20, Math.min(32, Math.floor(Math.min(430/w, 430/h))));
  const PAD = Math.round(cell*0.78);
  const W = (w-1)*cell + PAD*2, H = (h-1)*cell + PAD*2;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const uid=svg.id||"svg";
  let g = `<defs>
    <radialGradient id="${uid}black" cx="32%" cy="23%" r="74%"><stop stop-color="#53565b"/><stop offset=".58" stop-color="#202228"/><stop offset="1" stop-color="#101216"/></radialGradient>
    <radialGradient id="${uid}white" cx="34%" cy="28%" r="76%"><stop stop-color="#ffffff"/><stop offset=".65" stop-color="#fffcf6"/><stop offset="1" stop-color="#e6ded3"/></radialGradient>
  </defs><rect width="${W}" height="${H}" fill="transparent" rx="6"/>`;
  for(let i=0;i<w;i++) g += `<line x1="${PAD+i*cell}" y1="${PAD}" x2="${PAD+i*cell}" y2="${PAD+(h-1)*cell}" stroke="#7a5a2a" stroke-width="1"/>`;
  for(let j=0;j<h;j++) g += `<line x1="${PAD}" y1="${PAD+j*cell}" x2="${PAD+(w-1)*cell}" y2="${PAD+j*cell}" stroke="#7a5a2a" stroke-width="1"/>`;
  for(let r=0;r<NB;r++) for(let c=0;c<NB;c++){
    const v = board[r][c];
    if(!v || r<r0 || r>r1 || c<c0 || c>c1) continue;
    const x = PAD+(c-c0)*cell, y = PAD+(r-r0)*cell, rad = cell*0.46;
    g += v===1
      ? `<circle cx="${x}" cy="${y}" r="${rad}" class="goStone" fill="url(#${uid}black)"/>`
      : `<circle cx="${x}" cy="${y}" r="${rad}" class="goStone" fill="url(#${uid}white)" stroke="#c6b499" stroke-width=".5"/>`;
  }
  // 错点/正解标记放在棋子之上，一定看得见
  if(svg.id==="svg") g += '<g id="marks"></g>';
  svg.innerHTML = g;
  return {cell,pad:PAD,c0,r0};
}
function solved(capText){
  answered = true; ok++; sessN++; SFX.ok();
  const st = lvSt(S.lv);
  // 错题重练可能带来超出本轮目标的题号，别写成「幽灵完成记录」让首页完成数虚高
  if(curIdx < goalOf(S.lv, st.pass) && !st.done[curIdx]) st.done[curIdx] = 1;
  const r = qRec(S.lv, curIdx);
  r[3] = today();
  if(S.retry[S.lv]) delete S.retry[S.lv][curIdx];
  rememberAttempt(wrongThisQ>0);
  recordSolution();
  finishPriorityItem();
  markDone();
  Medals.attempt(S,S.lv,curIdx,"success");
  window.Kids?.face("right");
  save();
  if(!makeupDay && !customMode && S.dailyMode==="count" && S.today.n%S.dailyCount===0){
    queue=[]; S.sess=null; clearPriority();
  }
  document.getElementById("ir").textContent = ok;
  if(makeupDay){
    const task=makeupTask(makeupDay);
    settleSec(); updateMakeupClock();
    if(makeupReady(task)) return leavePractice();
  }
  if(timeUp){
    // 时间到后做完手上这题：直接给收工引导，不再被「正确 ✔」覆盖（A-15）
    document.getElementById("fb").className = "fb";
    document.getElementById("fb").textContent = "正确 ✔ · 今天到这儿，点右上「返回」看今天的进度";
  } else {
    document.getElementById("fb").className = "fb ok";
    document.getElementById("fb").textContent = "正确 ✔" + (capText || "") +
        (S.autoNext === false ? " 点棋盘继续下一题" : "");
  }
  scheduleAutoNext();
  save();
}
/* 判题纯逻辑，不碰 DOM，供 _smoke.js 直接做全库回归。
 * lines = 当前仍匹配的正解线路候选集；step = 答案序列指针（恒为偶数，指向孩子要点的黑手）。
 * 收敛后返回：alive（空 = 判错）、white（自动补的白子，可能为 null）、
 *            step（推进后的指针）、done（是否已走完某条完整线路）。
 * 短线路「一步到位」也是题库里的合法正解，所以 done 用 some 而不是取某一条的长度。 */
function branchStep(lines, step, r, c){
  const alive = lines.filter(b => { const p = b[step]; return p && p[0] === r && p[1] === c; });
  if(!alive.length) return {alive, hit:false, white:null, step, done:false};
  let s = step + 1;                                   // 黑手落下
  if(alive.some(b=>b.length===s))return {alive,hit:true,white:null,step:s,done:true};
  const white=alive[0][s];
  // 同一黑手可能有两种白应，只接受与棋盘上实际白应相符的后续。
  const replies=alive.filter(b=>b[s][0]===white[0] && b[s][1]===white[1]);
  return {alive:replies,hit:true,white,step:s+1,done:false};
}
/* 答错后让棋盘安静一会儿。
   一题的可点范围通常只有十几二十个交叉点，"点错→立刻换一个点再点"几十秒就能穷举出正解，
   短暂冷却把这条反射打断，让孩子先想一下再动手。
   冷却期内的点击直接丢弃：不计错，也不会延长冷却（免得越点越久像惩罚）。 */
function coolDown(ms){
  lockUntil = Date.now() + ms;
  const svg = document.getElementById("svg");
  if(svg) svg.classList.add("cool");
  clearTimeout(coolTimer);
  coolTimer = setTimeout(function(){
    const s = document.getElementById("svg");
    if(s) s.classList.remove("cool");
    lockUntil = 0;
  }, ms);
}
/** 进下一题/重开一局时把冷却彻底清掉，别让上一题的错误把新题也锁住 */
function resetCool(){
  clearTimeout(coolTimer); coolTimer = null; lockUntil = 0;
  const svg = document.getElementById("svg");
  if(svg) svg.classList.remove("cool");
}
function onTap(e){
  if(makeupDay && practiceDate!==today()) return leavePractice();
  if(paused) return;                                                    // 已暂停，棋盘不响应
  if(timeUp) return;                                                    // 时间到就是结束了：只能「返回」或「再来 5 分钟」
  if(answered) { if(practiceAction()) nextQ(); return; }
  const el = e.currentTarget, rect = el.getBoundingClientRect(), vb = el.viewBox.baseVal;
  const px = (e.clientX - rect.left) / rect.width * vb.width;
  const py = (e.clientY - rect.top) / rect.height * vb.height;
  const c = Math.round((px - ox) / cell), r = Math.round((py - oy) / cell);
  let rr = r + el._r0, cc = c + el._c0;
  // 点在棋盘最外圈交叉点上时，取整常常会溢出一格（变成 -1 或 19）。
  // 以前这里直接 return，用户看到的就是"这个点点了没反应"——尤其在贴边那一行。
  // 现在吸附回最近的合法交叉点，宁可判一次错也要给出反馈。
  rr = Math.max(0, Math.min(18, rr));
  cc = Math.max(0, Math.min(18, cc));
  // 点在已有棋子上＝误触，不是"想错了"：不计数、不冷却、不进错题。
  // 正解永远是空点，所以这样挡掉不会漏掉任何有效作答。
  if(playBoard().board[rr][cc] !== 0) return;
  // 在「还活着的线路」里按本手收敛，而不是每手重新去 qa 里取第一个命中项
  const j = branchStep(alive, step, rr, cc);
  const hit = j.hit;
  // 冷却期只拦「错点」：答错后 1.2 秒内不重复判错（防连点试错），
  // 但点到正解要照常放行——孩子想通了立刻点，不该被这 1.2 秒卡住。
  // 注意这是唯一会"静默忽略"的地方，且只有 1.2 秒；别再往这里加静默拦截，
  // 点下去没反应是最难理解的反馈。
  if(!hit && Date.now() < lockUntil) return;
  if(!practiceAction()) return;
  window.Kids?.silence();

  // 首答判定：只认本会话的第一手。这是"重新算对"和"记得上次点这里"的唯一分界
  if(importUndo) clearUndoImport();
  Medals.attempt(S,S.lv,curIdx,hit?"start":"fail");
  if(!firstJudged && alive.length && alive[0].length){
    firstJudged = true;
    const rec = qRec(S.lv, curIdx);
    if(rec[0] === null){
      rec[0] = hit ? 1 : 0; rec[2] = Date.now() - t0;
    }
    // 今日首答：按「今天每一次上手的第一手」算，重做旧题也算。
    // 不能挂在 rec[0] === null 里面——那样今天做的要是以前做过的题（换轮重刷），
    // 一次都记不上，界面就会一直显示"今天还没有首答"。
    if(!S.today || S.today.d !== today()) S.today = freshToday();
    S.today.fa = (S.today.fa || 0) + 1;
    if(hit) S.today.fo = (S.today.fo || 0) + 1;
    save();
  }

  if(hit){
    alive = j.alive;
    const from = placed.length;
    placed.push([rr, cc, 1]); SFX.stone();
    if(j.white){ placed.push([j.white[0], j.white[1], 2]); setTimeout(()=>SFX.white(), 130); }
    step = j.step;
    // 重画时按规则提子；只把「这一次点击新落的手」吃到的子报出来
    const caps = draw(from);
    lastCapCount = caps;
    if(caps) SFX.capture();
    const capText = caps ? "，提掉 " + caps + " 子" : "";
    if(j.done) solved(capText);
    else {
      document.getElementById("fb").className = "fb ok";
      document.getElementById("fb").textContent = "对，白棋应了一手" + capText + "，继续把这一局走完";
    }
  } else {
    const rec = qRec(S.lv, curIdx);
    bad++;
    rec[1]++;
    wrongThisQ++;
    if(wrongThisQ===1){
      firstError = [answerLines(cur).indexOf(alive[0]), step, ...inversePoint(rr,cc,orientation)];
      // 已收录的题一走错就重新排期，避免退出重进后靠记忆过关。
      if(S.wrong[S.lv]?.[curIdx]){ resetReview(); isRecordedMiss=true; }
      rememberAttempt(true);
    }
    save();
    window.Kids?.face("encourage");
    SFX.wrong();                                 // 一声轻闷提示：确认"这一手没走对"
    document.getElementById("iw").textContent = bad;
    const marks = document.getElementById("marks");
    const x = ox + c*cell, y = oy + r*cell;
    marks.innerHTML = `<circle cx="${x}" cy="${y}" r="${cell*0.46}" fill="#1a1a1a" opacity=".5"/>`;
    document.getElementById("fb").className = "fb no";
    document.getElementById("fb").textContent = "不对，再想想（实在想不出，可以看答案，这题会留到下次再练）";
    document.getElementById("types").classList.remove("hide");
    coolDown(1200);                              // 先停一下：别让孩子点了错就换一个点接着试
  }
}
/** 看正解：错因按钮和「实在想不出」共用同一条路径。
 *  语义统一——这题没做出来：不计完成、不计今日、不进活跃地图，转待重做，稍后还会再出现。 */
function revealAnswer(reason){
  if(paused) return;                              // 暂停时不结算
  if(answered) return;                            // 已做完/已看过答案，再点只会污染数据
  if(timeUp) return;                              // 时间到＝本轮结束
  if(!practiceAction()) return;
  if(importUndo) clearUndoImport();
  Medals.attempt(S,S.lv,curIdx,"fail");
  window.Kids?.face("encourage");
  if(!isRecordedMiss) resetReview(reason || "看答案");
  else if(reason && reason!=="看答案") S.wrong[S.lv][curIdx]=reason;
  finishPriorityItem();
  rememberAttempt(true);
  // 注意：这里**不写** S.retry。retry 的语义是"下次开始练习时插到队首"，
  // 只留给真正做错的题（错 3 次才做对那种）。看答案的题如果也插队首，
  // 孩子看完答案、又做了几道别的、一返回再进来，第一道又是它，很烦。
  // 它在 S.wrong 里（错题集），需要时可以手动「重练」，本会话内也会在队尾再出现一次。
  answered = true;
  const a = (() => {
    const line = alive[0] || [];
    return line[step] || line[0];      // 当前手数的正解点；已走完则回退到首手
  })();
  if(a){
    const marks = document.getElementById("marks");
    const x = ox + (a[1]-document.getElementById("svg")._c0)*cell;
    const y = oy + (a[0]-document.getElementById("svg")._r0)*cell;
    marks.innerHTML += `<circle cx="${x}" cy="${y}" r="${cell*0.46}" fill="none" stroke="#c0392b" stroke-width="3"/>`;
  }
  // 本会话内再出现一次（只重排一次，避免死循环）
  if(!priority && !timeUp && !requeued[curIdx]){ requeued[curIdx] = 1; queue.push(curIdx); }
  // 题目要求是什么（题库只存题干，没有文字解释）+ 这一手的客观效果（能提几个子）。
  // 这两样都能从数据里算准；再深的「为什么是手筋」需要棋力分析，题库里没有。
  const goal = (cur && cur.t) ? String(cur.t) : "";
  let capNow = 0;
  if(a){
    const saved = placed;
    placed = placed.concat([[a[0], a[1], 1]]);
    try{
      const pb = playBoard();
      capNow = pb.capLog[pb.capLog.length - 1] || 0;
    }catch(e){}
    placed = saved;
  }
  const head = goal ? ("这题是「" + goal + "」。红圈就是正解" + (capNow ? "，这手能提掉 " + capNow + " 个子" : "")) : "红圈是正解";
  document.getElementById("fb").textContent = (reason && reason !== "看答案")
      ? (head + "（记下了：" + reason + "）。这题会留到下次再练。")
      : (head + "。这题会留到下次再练。");
  document.getElementById("types").classList.add("hide");
  document.getElementById("nextAfterWrong").classList.remove("hide");
  save();
}
document.getElementById("revealBtn").onclick = ()=>{ revealAnswer("看答案"); };
document.getElementById("nextAfterWrong").onclick = ()=>{
  if(practiceAction()) nextQ();
};
renderHome();

/* 切换面板的开关 */
document.getElementById("whoBtn").onclick = ()=>{
  const p = document.getElementById("whoPanel");
  p.classList.toggle("hide");
};

/* 暂停/继续 + 切到后台自动暂停（孩子被叫走时不烧时间）
 * 固定时间模式沿用原有「暂停」交互（弹遮罩、回来点继续）；
 * 自由 / 固定题数 / 错题重练没有倒计时，只停秒表，回前台自动续上，避免卡死。 */
document.getElementById("pause").onclick = ()=>{
  if(running) pauseSession(); else resumeSession();
};
window.addEventListener("pagehide",()=>{
  if(!makeupDay) return;
  settleSec();
  if(makeupReady(makeupTask(makeupDay))) leavePractice();
  else save();
});
function onVisibility(){
  if(document.visibilityState==="visible"){
    if(!currentCopy()) return;
    if(makeupDay && practiceDate!==today()) return leavePractice();
    if(!cur && document.getElementById("cal").dataset.today!==today()) renderHome();
  }
  if(document.visibilityState === "hidden"){
    if(!sessLast || paused || checkIdle()) return;
    if(running && !timeUp){ pauseSession(); return; }   // 内部已 saveSess
    pauseSec(true); saveSess();
  } else if(hiddenPause){
    resumeSec();
  }
}
document.addEventListener("visibilitychange", onVisibility);

/* 扫码打开本页时，hash 里带进度码 → 自动尝试导入 */
handleIncomingHash();
window.addEventListener("hashchange", handleIncomingHash);
fillManualLevels();
syncManual();
/* 点「错题集」展开/收起 */
document.getElementById("wrongBtn").onclick = ()=>{
  const list = document.getElementById("wrongList");
  if(list.classList.contains("hide")) renderWrong();
  list.classList.toggle("hide");
  document.getElementById("wrongBtn").setAttribute("aria-expanded",String(!list.classList.contains("hide")));
};

/* 时间到后加时 */
document.getElementById("addTime").onclick = addFiveMinutes;

/* 重置今天：清掉今日计时与题数，已完成到第几轮不受影响 */
document.getElementById("resetToday").onclick = ()=>{
  const sec = (S.today && S.today.sec) || 0, n = (S.today && S.today.n) || 0;
  const rs  = (S.today && S.today.rs)  || 0, rn = (S.today && S.today.rn) || 0;
  if(!sec && !n && !rs && !rn){ alert("今天还没有记录，不用重置"); return; }
  if(!confirm("把今天的 " + Math.round(sec/60) + " 分钟、 " + n + " 题清零？" +
              (rs >= 60 ? "\n（今天的错题重练 " + Math.round(rs/60) + " 分钟也一并清掉）" : "") +
              "\n（今天的常规练习和重练记录会清空，补练和轮次不受影响）")) return;
  S.today = freshToday();
  if(S.history) delete S.history[today()];
  if(S.practiceSeconds) delete S.practiceSeconds[today()];
  S.sess = null;
  running = false; remaining = 0;
  stopTimer(); stopSecClock();      // 先结算并停，再清零，避免残留零头串到下次会话
  sessSec = 0; secCarry = 0; sessLast = 0;
  save(); renderHome();
};
