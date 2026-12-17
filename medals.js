// Each question has a stable, non-zero ID. Resolution order is persisted;
// signed IDs distinguish a clean solution from an error or a reveal.
const Medals = (() => {
  const id=(l,i)=>1024*l+Number(i)+1, lv=k=>(k-1)>>10, index=k=>(k-1)%1024;
  const valid=k=>Number.isInteger(k)&&k>0&&k<=6144&&!!DATA[lv(k)]?.p[index(k)];
  const tags=['提子','救子','连接','双打吃','形成眼形','死活'];
  const groups=['坚持','积累','实力','突破','专项'];
  const names=('初出茅庐 三日之约 坚持小将 毅力新星 持之以恒 百日棋童 '+
    '小试牛刀 百题小将 五百题达人 千题能手 棋海探索家 题库探险家 '+
    '好的开始 连胜小将 十连高手 火眼金睛 稳扎稳打 百里挑一 '+
    '勇敢再战 战胜困难 迎难而上 越挫越勇 错题克星 百炼成钢 '+
    '提子小高手 救子小能手 连接高手 双打吃达人 做眼专家 死活小将').split(' ');
  const targets=[1,3,7,14,30,100,10,100,500,1000,3000,6124,1,5,10,20,40,90,1,1,10,30,50,100,24,24,24,24,24,24];
  const descriptions=['第一次完成一道题',...[3,7,14,30].map(n=>'连续练习 '+n+' 天（含补卡）'),'累计练习 100 天（含补卡）',
    ...targets.slice(6,12).map(n=>'完成 '+n+' 道不同的题'),'首次一次做对新题',
    ...[5,10,20].map(n=>'同一级别连续 '+n+' 道新题一次做对'),
    '同一级别最近 50 道新题中一次做对至少 40 道','同一级别最近 100 道新题中一次做对至少 90 道',
    '首次到期复习独立做对',...targets.slice(19,24).map(n=>'累计掌握 '+n+' 道不同错题'),
    ...tags.map(t=>t+' · 跨级别最近 30 道新题中一次做对至少 24 道')];
  function blank(){return {v:1,seen:{},solved:{},master:{},results:[],wins:{},pending:[],review:false}}
  function known(m,k,complete=false){
    if(!valid(k))return;
    if(!m.seen[k])m.seen[k]=1;
    if(complete)m.solved[k]=1;
  }
  function backfill(m,s,legacy){
    DATA.forEach((l,a)=>{
      for(const [i,r] of Object.entries(s.q?.[a]||{})){
        if(Array.isArray(r)&&(r[0]===0||r[0]===1||r[1]||r[3]))known(m,id(a,i),validDay(r[3]));
      }
      for(const i of Object.keys(s.wrong?.[a]||{})){
        const k=id(a,i), r=s.review?.[a]?.[i]||{};
        known(m,k,!!(r.first||r.second||r.done));
        if(valid(k)&&r.done)m.master[k]=1;
        if(r.first||r.second||r.done)m.review=true;
      }
      // Manual progress can rule a question out as new but cannot prove it was solved.
      if(legacy){
        const st=s.st?.[a]||{};
        for(const i of Object.keys(st.done||{}))known(m,id(a,i));
        for(let i=0;i<Math.min(l.n,((st.pass||1)-1)*100);i++)known(m,id(a,i));
      }
    });
    for(const rows of Object.values(s.study||{}))for(const [l,i,,bad] of rows)known(m,id(l,i),bad===0);
  }
  function dates(s){
    const d=new Set([...Object.keys(s.history||{}).filter(k=>s.history[k]>0),...(s.makeups||[])].filter(k=>validDay(k)&&k<=today()));
    let best=0,run=0,prev;
    for(const t of [...d].sort()){run=prev&&shiftDay(prev,1)===t?run+1:1;prev=t;best=Math.max(run,best)}
    let current=0,key=d.has(today())?today():shiftDay(today(),-1);
    while(d.has(key)){current++;key=shiftDay(key,-1)}
    return {days:d.size,best,current};
  }
  function topics(k){
    const level=DATA[lv(k)], i=index(k);
    const list=level.topics?.[i]?.tags||[];
    return tags.map((t,j)=>j===5?level.p[i].t.includes('死活'):list.includes(t));
  }
  function progress(s){
    const m=s.medals, n=Object.keys(m.solved).length,h=Object.keys(m.master).length;
    const {days,best,current}=dates(s);
    const values=[Number(!!n||!!days),best,best,best,best,days,...Array(6).fill(n),0,0,0,0,0,0,+m.review,...Array(5).fill(h)];
    const byLevel=DATA.map(()=>[]),special=tags.map(()=>[]),details={};
    for(const x of m.results){
      const k=Math.abs(x), ok=x>0?1:0;
      byLevel[lv(k)].push(ok);
      topics(k).forEach((yes,j)=>{if(yes)special[j].push(ok)});
    }
    const sum=a=>a.reduce((a,b)=>a+b,0);
    const bestRun=Math.max(...byLevel.map(q=>q.length-1-q.lastIndexOf(0)));
    values[12]=+m.results.some(x=>x>0);
    values[13]=values[14]=values[15]=bestRun;
    function windowScore(j,arrays,w){
      const windows=arrays.map((q,l)=>({l,total:Math.min(w,q.length),ok:sum(q.slice(-w))}));
      const a=windows.sort((a,b)=>b.total-a.total||b.ok-a.ok)[0];
      values[j]=a.ok;
      details[j]={...a,w,level:arrays.length>1?DATA[a.l].lb:''};
    }
    windowScore(16,byLevel,50);windowScore(17,byLevel,100);
    special.forEach((q,i)=>windowScore(24+i,[q],30));
    return names.map((name,j)=>{
      const target=targets[j],d=details[j];
      const value=j>=1&&j<=4?current:values[j];
      const won=Object.hasOwn(m.wins,j),ready=values[j]>=target&&(!d||d.total===d.w);
      const unit=j>0&&j<=5?'天':'题';
      let status=Math.min(value,target)+' / '+target+' '+unit;
      let left='还差 '+Math.max(0,target-value)+' '+unit;
      let ratio=Math.min(value/target,1);
      if(d){
        status=(d.level?d.level+' · ':'')+'已练 '+d.total+'/'+d.w+' 题，一次做对 '+value+' 题';
        if(d.total<d.w)left='还需练 '+(d.w-d.total)+' 道新题，再看正确数';
        else left='最近 '+d.w+' 题还差 '+Math.max(0,target-value)+' 道正确';
        ratio*=d.total/d.w;
      }
      return {j,name,target,value,ready,won,status,left,ratio,rule:descriptions[j],date:m.wins[j]};
    });
  }
  function grant(s,legacy=false){
    const m=s.medals;
    for(const b of progress(s))if(!b.won&&b.ready){
      m.wins[b.j]=legacy?'':today();
      if(!legacy)m.pending.push(b.j);
    }
  }
  function init(s){
    if(s.medals?.v===1 && Array.isArray(s.medals.results) && Array.isArray(s.medals.pending)
       && ['wins','solved','seen','master'].every(k=>s.medals[k] && typeof s.medals[k]==='object'))return false;
    s.medals=blank(); backfill(s.medals,s,true);grant(s,true);return true;
  }
  // seen: 1=legacy or resolved, 2=first multi-step attempt in progress.
  function attempt(s,l,i,event){
    init(s);
    const m=s.medals,k=id(l,i);
    if(!valid(k))return;
    if(!m.seen[k])m.seen[k]=2;
    if(event==='start')return;
    if(m.seen[k]===2){
      m.seen[k]=1;m.results.push(event==='success'?k:-k);
    }
    if(event==='success'){
      m.solved[k]=1;
      const r=s.review?.[l]?.[i];
      if(r?.first||r?.second||r?.done)m.review=true;
      if(r?.done)m.master[k]=1;
    }
    grant(s);
  }
  // QR preserves earned medals and per-question exclusion/completion bits.
  // Full backups additionally carry the ordered outcomes and pending attempts.
  function pack(s,full){
    init(s);const m=s.medals;
    if(full)return m;
    const bits=new Uint8Array(2304);
    for(const key of Object.keys(m.seen)){
      const n=+key-1;
      for(const [j,map] of [m.seen,m.solved,m.master].entries())
        if(map[key])bits[j*768+(n>>3)]|=1<<(n%8);
    }
    // Trim trailing zero bytes for browsers without CompressionStream.
    let end=bits.length;
    while(end>0&&!bits[end-1])end--;
    return {v:1,wins:m.wins,review:m.review,bits:btoa(String.fromCharCode(...bits.subarray(0,end)))};
  }
  function restore(s,incoming){
    init(s);const old=s.medals, m=blank();
    if(incoming?.v!==1){backfill(old,s,true);grant(s,true);return}
    const r=incoming;
    for(const src of [old,r]){
      for(const [j,date] of Object.entries(src.wins||{})){
        if(!Number.isInteger(+j)||String(+j)!==j||!names[+j]||!(date===''||validDay(date)))continue;
        if(!Object.hasOwn(m.wins,j)||(date&&(!m.wins[j]||date<m.wins[j])))m.wins[j]=date;
      }
      m.review||=src.review===true;
      for(const key of ['seen','solved','master'])for(const x of Object.keys(src[key]||{})){
        if(valid(+x)&&String(+x)===x)m[key][x]=key==='seen'&&src[key][x]===2&&m.seen[x]!==1?2:1;
      }
    }
    if(typeof r.bits==='string'&&r.bits.length<=3072&&r.bits.length%4===0&&/^[A-Za-z0-9+/]*={0,2}$/.test(r.bits)){
      const bits=atob(r.bits);
      for(let n=0;n<6144;n++)if(valid(n+1))for(const [j,k] of ['seen','solved','master'].entries())
        if(bits.charCodeAt(j*768+(n>>3))&(1<<(n%8)))m[k][n+1]=1;
    }
    // Do not splice unrelated streams together to create an artificial streak.
    const stream=Array.isArray(r.results)?r.results:old.results;
    const used=new Set();
    for(const x of stream){
      const k=Math.abs(x);
      if(!Number.isInteger(x)||!valid(k)||used.has(k))continue;
      used.add(k);m.seen[k]=1;m.results.push(x);
    }
    s.medals=m;backfill(m,s,false);grant(s,true);
  }
  return {names,groups,targets,tags,init,attempt,grant,pack,restore,progress,topics,id};
})();
