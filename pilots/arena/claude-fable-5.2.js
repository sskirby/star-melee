// ===== Star Melee generic pilot, v5 (final) =====
let M=null,SH=null,P=null,Q=null,DT=0.1;
let view=null,me=null,en=null,body=null;
let dist=1e9,losA=0,threats=[];
const PI=Math.PI,TAU=Math.PI*2;
const PERIOD={primary:0.125,secondary:0.25};
const st={tick:0,logN:0,eax:0,eay:0,pe:null,pet:-9,max:0,may:0,pm:null,pmt:-9,crew:-1,lost:0,ecrew:-1,
  hold:{primary:null,secondary:null},seen:{},errN:0,dmgLog:0,lowLog:0,nextStat:0,T:3,safeR:300,dead:40,
  mainRange:400,prefR:300,engDist:500,emT:-9,cE:0,cP:0,cS:0,goneLogged:false,side:1,sideT:-9,obs:[],flares:[],
  nf:{primary:0,secondary:0},muzNext:{primary:0,secondary:0},muzScale:1,muzLog:0,
  shInh:1,relV:null,shLog:0,prevEE:null,wasSh:false,shW:0,shAl:0,dumb:0,smart:0,fireDrop:1e9,hitN:0,pEcrew:-1,
  mode:'-',aerr:9,dAcc:0,dLogT:-9,shEndLog:0,
  enShT:-9,enShCost:0,ramT:99,ramEst:0,ramBuff:false,ramTmax:1.0};

function num(v,d){return (typeof v==='number'&&v===v)?v:d;}
function nrm(a){a=a%TAU;if(a>PI)a-=TAU;else if(a<-PI)a+=TAU;return a;}
function clamp(x,a,b){return x<a?a:(x>b?b:x);}
function hyp(x,y){return Math.sqrt(x*x+y*y);}
function lg(s){if(st.logN<56){st.logN++;try{log(s);}catch(e){}}}

function analyze(ab,slot){
  const w={slot:slot,ab:ab||{},type:(ab&&ab.type)||'none',kind:'none',cost:0,range:0,speed:0,life:0,dmg:0,aim:false,
    sides:[0],drain:0,inh:1,shotR:3,pad:0,grav:false,offensive:false,blast:0,selfHurt:false,spread:0,maxActive:0,
    charge:0,release:false,sweep:0,scales:false,track:0,pull:0,drag:0,tGood:9,homTol:0.5,massy:false,trig:0,thr:1.5,
    muz:null,alt:false,muzMax:0,hs:0,rep:false};
  if(!ab) return w;
  const t=w.type;
  if(t==='projectile'){
    w.cost=num(ab.energyCost,1);
    w.speed=num(ab.speed,500);
    let life=num(ab.lifetime,1); if(life<=0) life=8; w.life=life;
    w.inh=ab.inheritVelocity===false?0:num(ab.inheritFraction,1);
    w.shotR=num(ab.radius,3);
    w.grav=!!ab.gravity;
    w.massy=num(ab.mass,0)>0&&!!ab.gravity;
    let d=num(ab.damage,1);
    if(ab.explode){ d=num(ab.explode.damage,d); w.blast=num(ab.explode.radius,0); w.pad+=w.blast*0.5; w.selfHurt=!!ab.explode.hurtsOwner; }
    if(ab.flak){ d=Math.max(d,num(ab.flak.damage,1)); w.pad+=num(ab.flak.radius,0)*0.5; }
    if(ab.triggerRadius){ w.trig=num(ab.triggerRadius,0); w.pad+=w.trig*0.6; }
    if(ab.corrode) d+=num(ab.corrode.damage,1)*num(ab.corrode.ticks,1);
    if(ab.zone){ d+=num(ab.zone.damagePerSecond,1)*Math.min(2,num(ab.zone.duration,1)); w.pad+=num(ab.zone.radius,0)*0.4; }
    if(ab.burst) w.pad+=num(ab.burst.speed,300)*num(ab.burst.lifetime,0.5)*0.08;
    const cnt=num(ab.count,1);
    w.spread=num(ab.spread,0)*PI/180;
    if(cnt>1&&!(w.spread>0)){ d*=cnt; w.hs=num(ab.spacing,0)*(cnt-1)*0.5; }
    w.dmg=d;
    if(Array.isArray(ab.sides)&&ab.sides.length){ w.sides=[]; for(let i=0;i<ab.sides.length;i++) w.sides.push(num(ab.sides[i],0)*PI/180); }
    if(Array.isArray(ab.muzzles)&&ab.muzzles.length){
      w.muz=[];
      for(let i=0;i<ab.muzzles.length;i++){ const y=num(ab.muzzles[i]&&ab.muzzles[i].y,0); w.muz.push(y); if(Math.abs(y)>w.muzMax) w.muzMax=Math.abs(y); }
      w.alt=!!ab.alternateMuzzles&&w.muz.length>1;
      if(w.muzMax<0.5){ w.muz=null; w.alt=false; }
    }
    w.maxActive=num(ab.maxActive,0);
    w.offensive=true;
    const hm=ab.homing||ab.drift;
    if(ab.spawnAt==='enemy'){ w.kind='spawn'; w.range=num(ab.range,400); }
    else if(ab.orbit){ w.kind='orbit'; w.range=num(ab.orbit.strikeRange,200); }
    else if(w.speed<130&&!hm){ w.kind='mine'; w.range=w.speed*life+w.pad; }
    else if(ab.aimsItself||w.spread>=5.2){ w.kind='auto'; w.range=w.speed*life; }
    else if(hm){
      w.kind='homing'; w.aim=true;
      const ms=num(hm.maxSpeed,w.speed);
      w.range=Math.max(w.speed,(w.speed+ms)*0.5)*life*0.7;
      const tr=ab.homing?num(ab.homing.turnRate,90):60;
      w.homTol=clamp(tr/180,0.2,0.7);
    } else { w.kind='gun'; w.aim=true; w.range=w.speed*life; }
    w.rep=w.aim&&!ab.holdCharge;
  } else if(t==='beam'){
    w.cost=num(ab.energyCost,2); w.range=num(ab.range,250); w.dmg=num(ab.damage,1);
    w.charge=num(ab.chargeTime,0); w.release=!!ab.firesOnRelease; w.sweep=num(ab.sweepArc,0)*PI/180;
    w.scales=!!ab.scalesWithEnergy; w.offensive=true;
    if(ab.autoAim){ w.kind='autobeam'; } else { w.kind='beam'; w.aim=true; w.rep=!w.release; }
  } else if(t==='channel'){
    w.cost=num(ab.energyCost,0); w.drain=num(ab.drainPerSecond,5); w.range=num(ab.range,350);
    if(num(ab.damagePerSecond,0)>0){ w.kind='lance'; w.aim=true; w.track=num(ab.trackArc,0)*PI/180; w.dmg=num(ab.damagePerSecond,0); w.offensive=true; }
    else if(ab.trail){ w.kind='trail'; }
    else { w.kind='tractor'; w.pull=num(ab.pullForce,8000); w.drag=num(ab.drag,0); }
  } else {
    const dc={shield:6,blink:6,teleport:10,rewind:10,summon:10,buff:5,area:8,cloak:6,maneuver:2,transform:4,improbability:10};
    w.cost=num(ab.energyCost,num(dc[t],5));
    w.kind=t;
  }
  return w;
}

function effOf(w){ if(!w.offensive) return 0; if(w.kind==='lance') return w.dmg/Math.max(w.drain,1); return w.dmg/Math.max(w.cost,0.5); }

function start(match){
  M=match||{}; SH=M.ship||{};
  DT=num(M.step,1/120)*num(M.stepsPerDecision,12);
  P=analyze(SH.primary,'primary'); Q=analyze(SH.secondary,'secondary');
  const eff=Math.max(effOf(P),effOf(Q)*0.7,0.1);
  const ws=[P,Q];
  for(let i=0;i<2;i++){
    const w=ws[i];
    w.thr=clamp(w.cost*eff*0.5,1,3);
    w.tGood=1.5*Math.sqrt(2*(num(SH.radius,20)*0.7+w.shotR*0.5+w.pad)/Math.max(num(SH.thrust,100),30));
    if(w.kind==='buff'&&num(w.ab.ramDamage,0)>0) st.ramBuff=true;
    if(w.kind==='shield') st.enShCost=w.cost;
  }
  const w=P.offensive?P:(Q.offensive?Q:null);
  let rng=400,pref=300;
  if(w){
    const k=w.kind;
    if(k==='gun'){ rng=w.range; pref=Math.min(rng*0.6,Math.max(w.tGood*w.speed*0.8,rng*0.3)); }
    else if(k==='homing'){ rng=Math.min(w.range,900); pref=rng*0.5; }
    else if(k==='beam'){ rng=w.range; pref=rng*0.72; }
    else if(k==='lance'){ rng=w.range; pref=rng*0.7; }
    else if(k==='auto'){ rng=w.range; pref=rng*0.55; }
    else if(k==='spawn'){ rng=w.range; pref=rng*0.7; }
    else if(k==='orbit'){ rng=Math.max(w.range,200); pref=rng*0.6; }
    else if(k==='mine'){ rng=500; pref=300; }
    else if(k==='autobeam'){ rng=w.range; pref=rng*0.7; }
  } else if(P.kind==='summon'||Q.kind==='summon'){ rng=700; pref=500; }
  st.mainRange=rng; st.prefR=Math.max(pref,2*num(SH.radius,20)+60);
  const reg=num(SH.energy&&SH.energy.regenPerSecond,0);
  const hw=(P.kind==='beam'||P.kind==='lance')?P:((Q.kind==='beam'||Q.kind==='lance')?Q:null);
  if(hw) st.fireDrop=hw.kind==='lance'?Math.max(0.2,(hw.drain-reg)*DT*0.7):Math.max(0.5,hw.cost*0.8-reg*DT);
  lg('ship '+SH.id+' P='+P.kind+' Q='+Q.kind+' rng='+Math.round(rng)+' pref='+Math.round(st.prefR));
}

function firstTick(){
  const a=Math.max(num(me.thrust,100),20),vm=Math.max(num(me.maxSpeed,200),50),tr=Math.max(num(me.turnRate,1),0.3);
  st.T=clamp(1.2+(PI/2)/tr+vm/a*0.8,2.5,5);
  const geo=body.r*2.2+me.r+40+0.3*vm*vm/(2*a);
  const gr=Math.sqrt(num(body.gm,0)/(0.8*a))+me.r;
  st.safeR=clamp(Math.max(geo,gr),body.r+me.r+60,750);
  st.dead=25+0.04*vm;
  st.ramTmax=clamp(0.5+(PI/2)/tr,0.7,1.3);
  lg('body '+body.kind+' r='+Math.round(body.r)+' safeR='+Math.round(st.safeR)+' T='+st.T.toFixed(1));
}

function gravAt(x,y){
  const dx=body.x-x,dy=body.y-y,s=num(M&&M.gravitySoftening,0);
  const k=num(body.gm,0)/Math.pow(dx*dx+dy*dy+s*s+1e-9,1.5);
  return {x:dx*k,y:dy*k};
}

function solveQ(px,py,vx,vy,s){
  const a=vx*vx+vy*vy-s*s,b=2*(px*vx+py*vy),c=px*px+py*py;
  if(Math.abs(a)<1e-6){ if(b>=0) return -1; return -c/b; }
  const D=b*b-4*a*c; if(D<0) return -1;
  const sq=Math.sqrt(D); const t1=(-b-sq)/(2*a),t2=(-b+sq)/(2*a);
  let t=-1; if(t1>0) t=t1; if(t2>0&&(t<0||t2<t)) t=t2;
  return t;
}

// dl: seconds until the shot leaves; states are extrapolated with the observed accelerations
function solveAim(w,tg,dl){
  const sax=num(tg.sax,0),say=num(tg.say,0);
  const tvx=tg.vx+sax*dl,tvy=tg.vy+say*dl;
  const mvx=me.vx+st.max*dl,mvy=me.vy+st.may*dl;
  const px=tg.x-me.x+(tg.vx-me.vx)*dl+0.5*(sax-st.max)*dl*dl;
  const py=tg.y-me.y+(tg.vy-me.vy)*dl+0.5*(say-st.may)*dl*dl;
  const vx=tvx-w.inh*mvx,vy=tvy-w.inh*mvy;
  let ax=tg.ax,ay=tg.ay;
  if(w.grav){ const g=gravAt((me.x+tg.x)*0.5,(me.y+tg.y)*0.5); ax-=g.x; ay-=g.y; }
  let t=solveQ(px,py,vx,vy,w.speed);
  if(t<0) return null;
  for(let i=0;i<2;i++){
    const tt=t<1.2?t:1.2;
    const t2=solveQ(px+0.5*ax*tt*tt,py+0.5*ay*tt*tt,vx,vy,w.speed);
    if(t2<0) break; t=t2;
  }
  const tt=t<1.2?t:1.2;
  const ix=px+vx*t+0.5*ax*tt*tt,iy=py+vy*t+0.5*ay*tt*tt;
  return {ang:Math.atan2(iy,ix),t:t,d:Math.sqrt(ix*ix+iy*iy)};
}

function segDist(px,py,x1,y1,x2,y2){
  const dx=x2-x1,dy=y2-y1,l2=dx*dx+dy*dy;
  let f=l2>0?((px-x1)*dx+(py-y1)*dy)/l2:0; if(f<0)f=0; else if(f>1)f=1;
  const cx=x1+dx*f-px,cy=y1+dy*f-py;
  return {d:Math.sqrt(cx*cx+cy*cy),f:f};
}

function lineBlocked(x2,y2,pad,t,inh){
  const x1=me.x,y1=me.y;
  let q=segDist(body.x,body.y,x1,y1,x2,y2);
  if(q.d<body.r+pad+150){
    const tau=t*q.f;
    q=segDist(body.x-me.vx*inh*tau,body.y-me.vy*inh*tau,x1,y1,x2,y2);
    if(q.d<body.r+pad+3) return true;
  }
  const rocks=view.rocks||[];
  for(let i=0;i<rocks.length;i++){
    const k=rocks[i];
    q=segDist(k.x,k.y,x1,y1,x2,y2);
    if(q.d>k.r+pad+130) continue;
    const tau=t*q.f;
    q=segDist(k.x+(k.vx-me.vx*inh)*tau,k.y+(k.vy-me.vy*inh)*tau,x1,y1,x2,y2);
    if(q.d<k.r+pad+2&&q.f<0.97) return true;
  }
  return false;
}

function bodyBlocks(){
  if(!en) return false;
  return segDist(body.x,body.y,me.x,me.y,en.x,en.y).d<body.r+8;
}

function trackSelf(){
  if(st.pm&&view.time-st.pmt<DT*1.6){
    let ax=(me.vx-st.pm.vx)/DT,ay=(me.vy-st.pm.vy)/DT;
    const m=hyp(ax,ay),cap=num(me.thrust,300)*2+400;
    if(m>cap){ ax*=cap/m; ay*=cap/m; }
    st.max=ax; st.may=ay;
  } else { st.max=0; st.may=0; }
  st.pm={vx:me.vx,vy:me.vy}; st.pmt=view.time;
}

function trackEnemy(){
  if(en){
    if(st.pe&&view.time-st.pet<DT*1.6){
      let ax=(en.vx-st.pe.vx)/DT,ay=(en.vy-st.pe.vy)/DT;
      const m=hyp(ax,ay),cap=num(en.thrust,300)*2+400;
      if(m>cap){ ax*=cap/m; ay*=cap/m; }
      st.eax=st.eax*0.35+ax*0.65; st.eay=st.eay*0.35+ay*0.65;
    } else { st.eax=0; st.eay=0; }
    st.pe={vx:en.vx,vy:en.vy}; st.pet=view.time;
    const dx=en.x-me.x,dy=en.y-me.y; dist=hyp(dx,dy); losA=Math.atan2(dy,dx);
    if(st.pEcrew>=0&&en.crew<st.pEcrew) st.hitN+=st.pEcrew-en.crew;
    st.pEcrew=en.crew;
    st.ecrew=en.crew;
    if(num(en.shield,0)>0.01) st.enShT=view.time;
  } else { dist=1e9; }
}

function noteDamage(){
  st.dAcc+=st.lost;
  const low=me.crew<=2;
  if(view.time-st.dLogT<0.8&&!low) return;
  if(st.dmgLog>=22&&!(low&&st.lowLog<5)) return;
  if(st.dmgLog>=22) st.lowLog++; else st.dmgLog++;
  const db=hyp(me.x-body.x,me.y-body.y);
  let nr=1e9; const rocks=view.rocks||[];
  for(let i=0;i<rocks.length;i++){ const d=hyp(rocks[i].x-me.x,rocks[i].y-me.y)-rocks[i].r-me.r; if(d<nr) nr=d; }
  let cause='S';
  if(db<body.r+me.r+30) cause='B'; else if(nr<25) cause='R'; else if(en&&dist<me.r+en.r+15) cause='C';
  lg('dmg t='+view.time.toFixed(1)+' -'+st.dAcc+' crew='+me.crew+' '+cause+' db='+Math.round(db)+' ed='+(en?Math.round(dist):-1)+' E='+Math.round(me.energy)+' eE='+(en?Math.round(en.energy):-1)+' ec='+(en?en.crew:-1)+' sh='+(num(me.shield,0)>0?1:0)+(en&&num(en.shield,0)>0?'/1':'/0')+' m='+st.mode+' ae='+Math.round(st.aerr*57.3));
  st.dAcc=0; st.dLogT=view.time;
}

function statusLog(){
  if(view.time>=st.nextStat){
    st.nextStat+=20;
    lg('t='+Math.round(view.time)+' crew='+me.crew+' E='+Math.round(me.energy)+' en='+(en?(en.crew+'@'+Math.round(dist)):'none')+' em='+st.cE+' p='+st.cP+' s='+st.cS+' hit='+st.hitN+' d/s='+st.dumb+'/'+st.smart);
  }
  if(!en&&!st.goneLogged&&st.tick>1){ st.goneLogged=true; lg('enemy gone t='+view.time.toFixed(1)+' crew='+me.crew+' lastE='+st.ecrew+' hit='+st.hitN+' p='+st.cP+' s='+st.cS+' em='+st.cE); }
}

function syncReady(){
  const sl=['primary','secondary'];
  for(let i=0;i<2;i++){
    const s=sl[i];
    const r=!(me.ready&&me.ready[s]===false);
    if(r) st.nf[s]=view.time;
    else if(st.nf[s]<=view.time+0.004) st.nf[s]=view.time+0.04;
  }
}
function fireDelay(slot){ return Math.max(st.nf[slot]-view.time,1/120); }

function trackMuzzle(w){
  if(!w.muz||w.type!=='projectile') return;
  const shots=view.shots||[]; let best=null,bd=1e9;
  for(let i=0;i<shots.length;i++){
    const s=shots[i];
    if(!s.mine||st.seen[s.id]||Math.abs(num(s.r,3)-w.shotR)>0.3) continue;
    const d=hyp(s.x-me.x,s.y-me.y); if(d<bd){ bd=d; best=s; }
  }
  if(!best||bd>w.speed*0.2+60) return;
  const ux=best.vx-me.vx*w.inh,uy=best.vy-me.vy*w.inh,ul=hyp(ux,uy); if(ul<1) return;
  const lat=(ux*(best.y-me.y)-uy*(best.x-me.x))/ul;
  let bi=0,be=1e9;
  for(let i=0;i<w.muz.length;i++){ const e=Math.abs(lat-w.muz[i]*st.muzScale); if(e<be){ be=e; bi=i; } }
  if(w.alt) st.muzNext[w.slot]=(bi+1)%w.muz.length;
  if(Math.abs(w.muz[bi])>2){ const sc=Math.abs(lat/w.muz[bi]); if(sc>0.5&&sc<2) st.muzScale=st.muzScale*0.7+sc*0.3; }
  if(st.muzLog<1){ st.muzLog++; lg('muz lat='+lat.toFixed(1)+' idx='+bi+' sc='+st.muzScale.toFixed(2)); }
}

function learnShards(){
  const rv=st.relV; if(!rv) return;
  if(view.time-rv.t>DT*2.5){ st.relV=null; return; }
  const shots=view.shots||[]; let n=0,sx=0,sy=0;
  for(let i=0;i<shots.length;i++){ const s=shots[i]; if(s.mine&&!st.seen[s.id]){ n++; sx+=s.vx; sy+=s.vy; } }
  if(n<rv.need) return;
  sx/=n; sy/=n;
  const v2=rv.vx*rv.vx+rv.vy*rv.vy; if(v2<100){ st.relV=null; return; }
  const f=clamp((sx*rv.vx+sy*rv.vy)/v2,0,1);
  st.shInh=st.shInh*0.5+f*0.5;
  if(st.shLog<1){ st.shLog++; lg('shards n='+n+' inh='+f.toFixed(2)); }
  st.relV=null;
}

function matchW(s){
  let b=null,bd=0.3;
  if(P&&P.type==='projectile'){ const d=Math.abs(num(s.r,3)-P.shotR); if(d<bd){bd=d;b=P;} }
  if(Q&&Q.type==='projectile'){ const d=Math.abs(num(s.r,3)-Q.shotR); if(d<bd){bd=d;b=Q;} }
  return b;
}

function computeThreats(){
  threats=[];
  const shots=view.shots||[];
  for(let i=0;i<shots.length;i++){
    const s=shots[i]; if(s.mine) continue;
    const qx=s.x-me.x,qy=s.y-me.y,wx=s.vx-me.vx,wy=s.vy-me.vy;
    const d=Math.sqrt(qx*qx+qy*qy); if(d>1500) continue;
    const w=matchW(s); const pad=w?Math.max(w.blast*0.8,w.trig):0;
    const hitR=me.r+num(s.r,3)+4+pad;
    const w2=wx*wx+wy*wy; let tti=99,tca=0,mx=qx,my=qy;
    if(w2>1){
      tca=-(qx*wx+qy*wy)/w2;
      if(tca>0){
        mx=qx+wx*tca; my=qy+wy*tca;
        const m2=mx*mx+my*my;
        if(m2<hitR*hitR){ tti=tca-Math.sqrt(hitR*hitR-m2)/Math.sqrt(w2); if(tti<0) tti=0; }
      }
    }
    if(d<hitR) tti=0;
    const hom=!!s.homing;
    if(hom&&tti>90){
      const cl=d>0?-(qx*wx+qy*wy)/d:0;
      if(cl>30) tti=Math.max(0,(d-hitR)/cl); else if(d<250) tti=1.0;
    }
    if(s.left!=null&&tti>s.left+0.1) continue;
    if(tti>4) continue;
    threats.push({s:s,tti:tti,tca:tca,mx:mx,my:my,d:d,hitR:hitR,dmg:Math.max(1,num(s.damage,1)),homing:hom,massy:w?w.massy:false});
  }
}

function hitscanThreat(){
  if(!en) return 0;
  let tot=0; const ws=[P,Q];
  for(let i=0;i<2;i++){
    const w=ws[i];
    if(w.kind!=='beam'&&w.kind!=='lance') continue;
    if(dist-me.r-10>w.range) continue;
    const a=Math.atan2(me.y-en.y,me.x-en.x); const off=Math.abs(nrm(a-en.angle));
    let tol=me.r/Math.max(dist,1);
    if(w.kind==='lance') tol=Math.max(w.track*0.5,tol); else if(w.sweep>0) tol=w.sweep*0.5;
    tol+=0.12;
    if(off>tol) continue;
    if(w.kind==='lance'){ if(en.energy<w.drain*0.2) continue; tot+=w.dmg; }
    else { const n=Math.min(Math.floor(en.energy/Math.max(w.cost,0.5)),8); tot+=n*w.dmg; }
  }
  return tot;
}

// seconds until the two hulls touch on the present courses (99 if they won't)
function ramTime(){
  if(!en) return 99;
  const qx=en.x-me.x,qy=en.y-me.y,wx=en.vx-me.vx,wy=en.vy-me.vy;
  const w2=wx*wx+wy*wy; if(w2<900) return 99;
  const tca=-(qx*wx+qy*wy)/w2; if(tca<=0) return 99;
  const mx=qx+wx*tca,my=qy+wy*tca,R=me.r+en.r+2,m2=mx*mx+my*my;
  if(m2>=R*R) return 99;
  return Math.max(0,tca-Math.sqrt(R*R-m2)/Math.sqrt(w2));
}

function trackShield(){
  const ee=en?en.energy:null;
  const sh=num(me.shield,0)>0;
  if(sh&&en&&st.prevEE!=null){
    if(hitscanThreat()>0||st.prevEE-ee>=st.fireDrop){
      st.shAl++;
      if(st.prevEE-ee>=st.fireDrop&&dist<st.mainRange*1.3) st.shW++;
    }
  }
  if(!sh&&st.wasSh){
    if(st.shW>=2) st.dumb++; else if(st.shAl>=5) st.smart++;
    if(st.shEndLog<3){ st.shEndLog++; lg('shield end t='+view.time.toFixed(1)+' wasted='+st.shW+' al='+st.shAl+' crew='+me.crew+' E='+Math.round(me.energy)); }
    st.shW=0; st.shAl=0;
  }
  st.wasSh=sh; st.prevEE=ee;
}

function hazardCheck(){
  const res={dir:null,flareT:99,jet:false};
  st.flares=[];
  const hz=view.hazards; if(!hz||!hz.length) return res;
  const dx=me.x-body.x,dy=me.y-body.y,d=Math.sqrt(dx*dx+dy*dy)||1,a=Math.atan2(dy,dx);
  for(let i=0;i<hz.length;i++){
    const h=hz[i];
    if(h.type==='flare'){
      const fl=M.flares||{};
      const half=num(fl.spreadDegrees,40)*PI/360,reach=num(fl.reach,1000),spd=Math.max(num(fl.speed,1500),1),thick=num(fl.thickness,180);
      const firing=h.phase==='firing';
      const fr=num(h.front,0);
      if(firing&&fr-thick>reach+100) continue;
      if(d<reach+500) st.flares.push({ang:num(h.angle,0),half:half,t0:firing?-fr/spd:num(h.left,0),spd:spd,reach:reach,thick:thick});
      const off=nrm(a-num(h.angle,0)); const mar=(me.r+30)/d+0.06;
      if(d-me.r>reach+40) continue;
      if(Math.abs(off)>half+mar) continue;
      let tF;
      if(firing){ if(fr-thick-40>d+me.r) continue; tF=(d-me.r-fr)/spd; }
      else tF=num(h.left,0)+(d-me.r)/spd;
      if(tF<res.flareT) res.flareT=tF;
    } else if(h.type==='jets'){
      const jt=M.jets||{};
      const hw=num(jt.width,140)*0.5+me.r+35,reach=num(jt.reach,1050);
      for(let k=0;k<2;k++){
        const ja=num(h.angle,0)+k*PI; const c=Math.cos(ja),s=Math.sin(ja);
        const al=dx*c+dy*s,pe=-dx*s+dy*c;
        if(al>0&&al<reach+60&&Math.abs(pe)<hw+al*0.12){ res.dir=ja+(pe>=0?1:-1)*(PI/2-0.2); res.jet=true; }
      }
    }
  }
  return res;
}

function buildObs(){
  const obs=[];
  const rocks=view.rocks||[];
  const gm=num(body.gm,0),soft=num(M.gravitySoftening,0),s2=soft*soft,bx=body.x,by=body.y;
  for(let i=0;i<rocks.length;i++){
    const k=rocks[i];
    const d=hyp(k.x-me.x,k.y-me.y),rs=hyp(k.vx-me.vx,k.vy-me.vy);
    if(d>280+rs*2.1+k.r) continue;
    const n=40,dt=0.05; const px=[k.x],py=[k.y];
    let x=k.x,y=k.y,vx=k.vx,vy=k.vy;
    for(let j=1;j<=n;j++){
      const ddx=x-bx,ddy=y-by; const g=gm/Math.pow(ddx*ddx+ddy*ddy+s2+1e-9,1.5);
      vx-=g*ddx*dt; vy-=g*ddy*dt; x+=vx*dt; y+=vy*dt;
      px.push(x); py.push(y);
    }
    obs.push({px:px,py:py,n:n,x:k.x,y:k.y,vx:k.vx,vy:k.vy,rr:k.r+me.r+10,pen:500,tmax:2.0,ship:false});
  }
  // the enemy hull: a fast crash costs both ships a lot of crew
  if(en){
    const wx=en.vx-me.vx,wy=en.vy-me.vy,rs=hyp(wx,wy);
    const cl=dist>0?-((en.x-me.x)*wx+(en.y-me.y)*wy)/dist:0;
    const est=rs/35;
    const ramming=st.ramBuff&&num(me.buff,0)>0;
    if(cl>80&&est*3>=me.crew&&!ramming&&num(me.shield,0)<=0.3&&!(en.crew<=est*0.5&&me.crew>est*2.2)){
      obs.push({px:null,x:en.x,y:en.y,vx:en.vx,vy:en.vy,rr:me.r+en.r+8,pen:Math.min(200*est,6000),tmax:st.ramTmax,ship:true});
    }
  }
  const shots=view.shots||[];
  for(let i=0;i<shots.length;i++){
    const s=shots[i]; if(s.mine) continue;
    if(hyp(s.vx,s.vy)>90) continue;
    const w=matchW(s); const pad=w?Math.max(w.trig,w.blast*0.7):0;
    const rr=num(s.r,3)+me.r+8+pad;
    const d=hyp(s.x-me.x,s.y-me.y); if(d<rr||d>700) continue;
    obs.push({px:null,x:s.x,y:s.y,vx:s.vx,vy:s.vy,rr:rr,pen:300*Math.max(1,num(s.damage,1)),tmax:1.5,ship:false});
  }
  const zs=view.zones||[];
  for(let i=0;i<zs.length;i++){
    const z=zs[i]; if(z.mine) continue;
    const rr=num(z.r,50)+me.r*0.5; const d=hyp(z.x-me.x,z.y-me.y);
    if(d<rr||d>800) continue;
    obs.push({px:null,x:z.x,y:z.y,vx:num(z.vx,0),vy:num(z.vy,0),rr:rr,pen:400,tmax:1.5,ship:false});
  }
  const wl=view.wells||[];
  for(let i=0;i<wl.length;i++){
    const z=wl[i]; const d=hyp(z.x-me.x,z.y-me.y); if(d>900) continue;
    obs.push({px:null,x:z.x,y:z.y,vx:num(z.vx,0),vy:num(z.vy,0),rr:num(z.r,10)+me.r+35,pen:30000,tmax:99,ship:false});
  }
  return obs;
}

function sim(x,y,vx,vy,h,thr,delay,T,obs){
  const dt=0.05,n=Math.ceil(T/dt);
  const bx=body.x,by=body.y,gm=num(body.gm,0),soft=num(M.gravitySoftening,0),s2=soft*soft;
  const sl=M.slingshot||{};
  const sR=num(sl.radiusMultiplier,0)*body.r,tm=num(sl.thrustMultiplier,1),mm=num(sl.maxSpeedMultiplier,1),fm=num(sl.fallMultiplier,1);
  const rme=me.r,hitB=body.r+rme+10;
  const ch=Math.cos(h),sh=Math.sin(h),a0=num(me.thrust,0),ms0=num(me.maxSpeed,300);
  const fls=st.flares,nfl=fls.length;
  let minC=1e9,pen=0,rockHit=false,ram=false,tO=99,flareHit=false,fpen=0;
  for(let i=1;i<=n;i++){
    const t=i*dt;
    let dx=x-bx,dy=y-by; const d2=dx*dx+dy*dy; let d=Math.sqrt(d2);
    let f=0; if(d<sR&&sR>body.r){ f=(sR-d)/(sR-body.r); if(f>1)f=1; }
    let g=gm/Math.pow(d2+s2+1e-9,1.5);
    if(f>0&&vx*dx+vy*dy<0) g*=1+(fm-1)*f;
    vx-=g*dx*dt; vy-=g*dy*dt;
    if(thr&&t>delay){
      const sp0=Math.sqrt(vx*vx+vy*vy);
      const a=a0*(1+(tm-1)*f)*dt;
      vx+=ch*a; vy+=sh*a;
      const sp=Math.sqrt(vx*vx+vy*vy),cap=ms0*(1+(mm-1)*f);
      if(sp>cap&&sp>sp0){ const k=Math.max(sp0,cap)/sp; vx*=k; vy*=k; }
    }
    x+=vx*dt; y+=vy*dt;
    dx=x-bx; dy=y-by; d=Math.sqrt(dx*dx+dy*dy);
    const c=d-hitB; if(c<minC) minC=c;
    if(c<0) return {score:-1e6*(1+(T-t)/T),tHit:t,body:true,rock:rockHit,ram:ram,flare:flareHit,minC:c};
    if(!rockHit){
      for(let j=0;j<obs.length;j++){
        const o=obs[j]; let ox,oy;
        if(o.px){ if(i>o.n) continue; ox=o.px[i]-x; oy=o.py[i]-y; }
        else { if(t>o.tmax) continue; ox=o.x+o.vx*t-x; oy=o.y+o.vy*t-y; }
        if(ox*ox+oy*oy<o.rr*o.rr){ rockHit=true; ram=!!o.ship; pen=o.pen*(1+(T-t)/T); tO=t; break; }
      }
    }
    if(nfl>0&&!flareHit){
      for(let j=0;j<nfl;j++){
        const fl=fls[j]; const fr=(t-fl.t0)*fl.spd;
        if(fr>0&&d-rme<fr&&d+rme>fr-fl.thick&&d-rme<fl.reach){
          const off=Math.abs(nrm(Math.atan2(dy,dx)-fl.ang));
          if(off<fl.half+(rme+12)/Math.max(d,1)){ flareHit=true; fpen=2500; break; }
        }
      }
    }
  }
  return {score:-pen-fpen+Math.min(minC,400)*0.5,tHit:tO,body:false,rock:rockHit,ram:ram,flare:flareHit,minC:minC};
}

// aimAng: nose direction we want to keep when in combat (or null when free to manoeuvre)
function safety(aimAng){
  const T=st.T,obs=st.obs;
  const c=sim(me.x,me.y,me.vx,me.vy,me.angle,false,0,T,obs);
  const hyst=(view.time-st.emT<0.35)&&c.minC<35;
  if(!c.body&&!c.rock&&!c.flare&&!hyst) return null;
  const bodyD=c.body||hyst;
  if(aimAng!=null){
    const da=Math.abs(nrm(aimAng-me.angle));
    const t=sim(me.x,me.y,me.vx,me.vy,aimAng,true,da/Math.max(num(me.turnRate,1),0.2),T,obs);
    const TO={thrustOnly:true,h:aimAng,body:false,rock:false,ram:false,flare:false,tHit:99,res:t};
    if(bodyD){
      if(!t.body&&!t.ram&&t.minC>40) return TO;
    } else if(c.ram){
      if(!t.body&&!t.rock&&t.minC>20) return TO;
    } else {
      if(!t.body&&!t.rock&&!t.flare) return TO;
      return null;
    }
  }
  let bs=-1e18,bh=me.angle,br=null;
  for(let k=0;k<13;k++){
    const h=k<12?k*PI/6+0.013:me.angle;
    const da=Math.abs(nrm(h-me.angle));
    const dl=k<12?da/Math.max(num(me.turnRate,1),0.2)+0.05:0;
    const r=sim(me.x,me.y,me.vx,me.vy,h,true,dl,T,obs);
    const sc=r.score-da*3;
    if(sc>bs){ bs=sc; bh=h; br=r; }
  }
  if(!c.body&&c.score>=bs) return null;
  if(!bodyD&&c.ram&&br&&br.ram) return null;
  st.emT=view.time; st.cE++;
  return {thrustOnly:false,h:bh,body:c.body,rock:c.rock,ram:c.ram,flare:c.flare,tHit:c.tHit,res:br};
}

function landingSafe(x,y){
  const db=hyp(x-body.x,y-body.y);
  if(db<body.r*1.7+me.r+40) return false;
  const rocks=view.rocks||[];
  for(let i=0;i<rocks.length;i++){ const k=rocks[i]; if(hyp(k.x-x,k.y-y)<k.r+me.r+15) return false; }
  const r=sim(x,y,me.vx,me.vy,me.angle,false,0,1.5,[]);
  if(r.body) return false;
  return true;
}

function shipTarget(){
  const g=gravAt(en.x,en.y);
  return {x:en.x,y:en.y,vx:en.vx,vy:en.vy,ax:(st.eax-g.x)*0.6+g.x,ay:(st.eay-g.y)*0.6+g.y,sax:st.eax,say:st.eay,r:en.r,ship:true,id:'ship'};
}

function pdCapable(w){
  if(w.kind==='beam'||w.kind==='lance') return true;
  if(w.kind==='gun') return !w.ab.holdCharge;
  return false;
}

function pickPD(w){
  const beamy=w.kind!=='gun';
  const reach=beamy?w.range:Math.min(w.range*0.9,600);
  let best=null,bs=1e9;
  const shots=view.shots||[];
  for(let i=0;i<shots.length;i++){
    const s=shots[i]; if(s.mine) continue;
    if(!beamy&&!s.shootable) continue;
    const dmg=num(s.damage,1); if(!s.homing&&dmg<2) continue;
    const qx=s.x-me.x,qy=s.y-me.y,d=hyp(qx,qy); if(d>reach) continue;
    const wx=s.vx-me.vx,wy=s.vy-me.vy; const cl=d>0?-(qx*wx+qy*wy)/d:0;
    if(cl<20) continue;
    if(!s.homing){
      let isT=false;
      for(let j=0;j<threats.length;j++) if(threats[j].s===s&&threats[j].tti<3){ isT=true; break; }
      if(!isT) continue;
    }
    const sc=d/Math.max(cl,50);
    if(sc<bs){
      bs=sc; const g=s.gravity?gravAt(s.x,s.y):null;
      const gx=g?g.x:0,gy=g?g.y:0;
      best={x:s.x,y:s.y,vx:s.vx,vy:s.vy,ax:gx,ay:gy,sax:gx,say:gy,r:Math.max(num(s.r,3),2),ship:false,id:'s'+s.id};
    }
  }
  const dr=view.drones||[];
  const dreach=beamy?reach*0.9:Math.min(reach,450);
  for(let i=0;i<dr.length;i++){
    const o=dr[i]; if(o.mine||o.on||o.type==='decoy') continue;
    const d=hyp(o.x-me.x,o.y-me.y); if(d>dreach) continue;
    const sc=d/150+0.5;
    if(sc<bs){ bs=sc; best={x:o.x,y:o.y,vx:num(o.vx,0),vy:num(o.vy,0),ax:0,ay:0,sax:0,say:0,r:Math.max(num(o.r,7),3),ship:false,id:'d'+o.id}; }
  }
  return best;
}

function planAim(w,tg,dl,ms){
  const pl={w:w,tg:tg,aim:me.angle,tol:0.05,tolL:0.05,inRange:false,t:0,good:true,blocked:false,dl:dl};
  const dx=tg.x-me.x,dy=tg.y-me.y,d=Math.sqrt(dx*dx+dy*dy)||1;
  if(w.kind==='gun'||w.kind==='homing'){
    const s=solveAim(w,tg,dl);
    let ang,tt,dd;
    if(s){ ang=s.ang; tt=s.t; dd=s.d; } else { ang=Math.atan2(dy,dx); tt=99; dd=d; }
    let nose=ang,be=99;
    for(let i=0;i<w.sides.length;i++){ const n=ang-w.sides[i]; const e=Math.abs(nrm(n-me.angle)); if(e<be){ be=e; nose=n; } }
    pl.t=tt;
    if(w.kind==='gun'){
      let yoff=0,hsp=w.hs;
      if(w.muz){
        if(w.alt){ const n=w.muz.length; yoff=w.muz[(st.muzNext[w.slot]+ms)%n]*st.muzScale; }
        else hsp=Math.max(hsp,w.muzMax*st.muzScale);
      }
      nose-=Math.asin(clamp(yoff/Math.max(dd,1),-0.6,0.6));
      const tolLen=Math.max(tg.r*0.75+w.shotR*0.5+w.pad-hsp*0.7,2.5);
      const looseLen=Math.max((tg.r+w.shotR*0.5+w.pad+hsp*0.5)*0.85,tolLen);
      pl.tol=clamp(tolLen/Math.max(dd,1)+w.spread*0.3,0.008,0.7);
      pl.tolL=clamp(looseLen/Math.max(dd,1)+w.spread*0.3,0.008,0.7);
      const reachT=tt*(1-Math.min(0.5,(tg.r*0.8+w.pad)/Math.max(dd,1)));
      pl.inRange=!!s&&reachT<=w.life*0.97;
      if(w.ab.fuse&&w.blast>0) pl.inRange=!!s&&Math.abs(tt-w.life)*w.speed<w.blast*0.6+tg.r*0.5;
      if(w.selfHurt&&d<w.blast+me.r+25) pl.inRange=false;
      pl.good=!tg.ship||tt<=w.tGood;
    } else {
      pl.tol=w.homTol; pl.tolL=w.homTol;
      pl.inRange=d<w.range&&d>me.r+tg.r+70;
      pl.t=d/Math.max(w.speed,100);
    }
    pl.aim=nose;
    if(pl.inRange) pl.blocked=lineBlocked(me.x+Math.cos(ang)*dd,me.y+Math.sin(ang)*dd,w.shotR,Math.min(tt,5),w.inh);
  } else {
    const lead=dl+w.charge;
    const sax=num(tg.sax,0),say=num(tg.say,0);
    const l2=Math.min(lead,0.3); const hq=0.5*l2*l2;
    const px=dx+(tg.vx-me.vx)*lead+(sax-st.max)*hq,py=dy+(tg.vy-me.vy)*lead+(say-st.may)*hq,pd=Math.sqrt(px*px+py*py)||1;
    pl.aim=Math.atan2(py,px);
    const over=Math.max(0,pd-w.range);
    const reff=Math.sqrt(Math.max(0,tg.r*tg.r-over*over));
    const ang0=Math.asin(Math.min(1,reff*0.8/pd));
    const ang1=Math.asin(Math.min(1,reff*0.93/pd));
    if(w.kind==='lance'){ pl.tol=Math.max(w.track*0.5*0.85,ang0); pl.tolL=pl.tol; }
    else if(w.sweep>0){ pl.tol=Math.max(w.sweep*0.5*0.75,ang0); pl.tolL=pl.tol; }
    else { pl.tol=ang0; pl.tolL=ang1; }
    pl.inRange=pd-tg.r*0.9<w.range;
    if(pl.inRange) pl.blocked=lineBlocked(me.x+px,me.y+py,1,0,0);
  }
  return pl;
}

function useTol(pl,energy){
  const emax=num(SH.energy&&SH.energy.max,0);
  return (emax>0&&energy>=emax*0.5)?pl.tolL:pl.tol;
}

function mkPlans(w,tg){
  const slot=w.slot;
  if(!w.rep){ const F0=planAim(w,tg,0.05,0); return {F:F0,T:F0,dl:0.05}; }
  const rdy=!(me.ready&&me.ready[slot]===false);
  const dlF=fireDelay(slot);
  const F=planAim(w,tg,dlF,0);
  let T=F;
  if(rdy){
    const errNow=Math.abs(nrm(F.aim-me.angle));
    const can=F.inRange&&!F.blocked&&errNow<=useTol(F,me.energy)+num(me.turnRate,1)/120&&me.energy>=w.cost;
    T=can?planAim(w,tg,PERIOD[slot]+1/120,1):planAim(w,tg,DT+1/120,0);
  }
  return {F:F,T:T,dl:dlF};
}

function countMine(w){
  let n=0; const shots=view.shots||[];
  for(let i=0;i<shots.length;i++){ const s=shots[i]; if(s.mine&&Math.abs(num(s.r,3)-w.shotR)<0.6) n++; }
  return n;
}
function findShot(id){
  const shots=view.shots||[];
  for(let i=0;i<shots.length;i++) if(shots[i].id===id) return shots[i];
  return null;
}
function findHostile(tid){
  if(typeof tid!=='string'||tid==='ship') return null;
  const c=tid.charAt(0),rest=tid.slice(1);
  const arr=c==='s'?(view.shots||[]):(view.drones||[]);
  for(let i=0;i<arr.length;i++) if(String(arr[i].id)===rest&&!arr[i].mine) return arr[i];
  return null;
}
function updSeen(){
  const o={}; const shots=view.shots||[];
  for(let i=0;i<shots.length;i++) if(shots[i].mine) o[shots[i].id]=1;
  st.seen=o;
}

function burstValue(ab,qx,qy,cvx,cvy,tvx,tvy,tr){
  const b=ab.burst; const n=num(b.count,8),bs=num(b.speed,300),bl=num(b.lifetime,0.5);
  const base=Math.atan2(cvy,cvx); const N=16; let hits=0;
  for(let k=0;k<N;k++){
    const a=base+(k+0.5)*TAU/N;
    const ux=cvx+Math.cos(a)*bs-tvx,uy=cvy+Math.sin(a)*bs-tvy;
    const u2=ux*ux+uy*uy; let tc=u2>1?-(qx*ux+qy*uy)/u2:0;
    if(tc<0) tc=0; else if(tc>bl) tc=bl;
    const mx=qx+ux*tc,my=qy+uy*tc;
    if(mx*mx+my*my<tr*tr) hits++;
  }
  return hits*n/N*num(b.damage,1);
}

function burstLogic(w,fireNow,tid){
  const ab=w.ab; const h=st.hold[w.slot];
  if(h){
    if(h.id==null){
      let best=null,bd=1e9; const shots=view.shots||[];
      for(let i=0;i<shots.length;i++){
        const s=shots[i];
        if(s.mine&&!st.seen[s.id]&&Math.abs(num(s.r,3)-w.shotR)<0.6){ const d=hyp(s.x-me.x,s.y-me.y); if(d<bd){ bd=d; best=s; } }
      }
      if(best) h.id=best.id;
      else if(view.time-h.t0>0.25){ st.hold[w.slot]=null; return false; }
      else return true;
    }
    const s=findShot(h.id);
    if(!s){ st.hold[w.slot]=null; return false; }
    let tg=findHostile(h.tid); if(!tg) tg=en;
    if(!tg){ st.hold[w.slot]=null; return false; }
    const tvx=num(tg.vx,0),tvy=num(tg.vy,0);
    const qx=s.x-tg.x,qy=s.y-tg.y,ux=s.vx-tvx,uy=s.vy-tvy;
    const d=hyp(qx,qy),u2=ux*ux+uy*uy;
    const tca=u2>1?-(qx*ux+qy*uy)/u2:-1;
    const tr=num(tg.r,10);
    let rel=false;
    if(ab.burst){
      const f=st.shInh;
      const cvx=s.vx*f,cvy=s.vy*f;
      const vNow=burstValue(ab,qx,qy,cvx,cvy,tvx,tvy,tr+2);
      const contact=tr+num(s.r,3);
      let tDirect=99;
      if(tca>0){
        const mx=qx+ux*tca,my=qy+uy*tca,m2=mx*mx+my*my;
        if(m2<contact*contact) tDirect=tca-Math.sqrt(contact*contact-m2)/Math.sqrt(u2);
      }
      let bestV=vNow,bestK=0;
      for(let k=1;k<=14;k++){
        const t=k*DT;
        if(s.left!=null&&t>s.left+0.02) break;
        if(t>=tDirect){ const v=num(ab.damage,1); if(v>=bestV){ bestV=v; bestK=k; } break; }
        const v=burstValue(ab,qx+ux*t,qy+uy*t,cvx,cvy,tvx,tvy,tr+2);
        if(v>=bestV){ bestV=v; bestK=k; }
      }
      if(bestK===0&&vNow>=1) rel=true;
      else if(tca<=0&&bestV<1) rel=true;
    } else {
      let reach=120;
      if(ab.zone) reach=num(ab.zone.radius,100);
      else if(ab.well) reach=num(ab.well.radius,150)*0.5;
      if(tca<=DT*0.5||d<reach*0.6) rel=true;
    }
    if(rel){
      const need=ab.burst?Math.max(4,Math.ceil(num(ab.burst.count,8)*0.75)):999;
      st.relV={vx:s.vx,vy:s.vy,t:view.time,need:need};
      st.hold[w.slot]=null; return false;
    }
    return true;
  }
  if(fireNow&&!(me.ready&&me.ready[w.slot]===false)){
    st.hold[w.slot]={t0:view.time,id:null,tid:tid};
    return true;
  }
  return false;
}

function pressAim(w,pl,errFire,energy,minE,longMin){
  const ab=w.ab,tg=pl.tg;
  const aligned=Math.abs(errFire)<=useTol(pl,energy);
  let shOK=true;
  if(tg.ship&&en){
    const sh=Math.max(num(en.shield,0),num(en.invulnerable,0));
    if(sh>pl.t+0.06) shOK=false;
    // its shield has only just dropped and it can afford another: wait a moment
    else if(st.enShCost>0&&view.time-st.enShT<0.15&&num(en.energy,0)>=st.enShCost) shOK=false;
  }
  const ok=pl.inRange&&!pl.blocked&&shOK;
  if(w.kind==='lance'){
    if(!(ok&&aligned)) return false;
    return me.channelling?energy>w.drain*DT*1.2:energy>=w.cost+Math.max(w.drain*0.3,1);
  }
  if(w.type==='beam'&&w.release){
    const near=tg.ship?dist<w.range*1.7:true;
    if(me.charging==null) return near&&energy>=w.cost;
    if(me.charging>0.02) return near;
    if(ok&&aligned) return false;
    return near;
  }
  if(w.type==='projectile'&&ab.holdCharge){
    const hc=ab.holdCharge,mt=num(hc.maxTime,1),dr=num(hc.drainPerSecond,0);
    if(me.charged==null){
      if(tg.ship) return dist<w.range*1.4&&energy>=w.cost+dr*mt*0.5;
      return pl.inRange&&energy>=w.cost;
    }
    if(energy<=dr*DT*1.5+0.2) return false;
    if(ok&&aligned&&(me.charged>=mt*0.6||!tg.ship)) return false;
    return true;
  }
  const fireNow=ok&&aligned&&pl.dl<=DT+0.01&&energy>=minE&&(pl.good||!tg.ship||energy>=longMin);
  if(w.type==='projectile'&&ab.burstOnRelease&&(ab.burst||ab.well||ab.zone)) return burstLogic(w,fireNow,tg.id);
  if(!fireNow) return false;
  if(w.scales&&energy<num(SH.energy&&SH.energy.max,0)*0.85) return false;
  if(w.maxActive>0&&countMine(w)>=w.maxActive) return false;
  return true;
}

function useOther(w,c){
  const ab=w.ab,k=w.kind,e=c.energy;
  if(k==='none') return false;
  const rdy=!(me.ready&&me.ready[w.slot]===false);
  const emax=num(SH.energy&&SH.energy.max,e);
  if(k==='shield'){
    if(num(me.shield,0)>0.05||e<w.cost) return false;
    if(c.flareT<0.2) return true;
    let inc=0; for(let i=0;i<threats.length;i++) if(threats[i].tti<0.28) inc+=threats[i].dmg;
    if(inc>=w.thr) return true;
    if(inc>=1&&me.crew<=inc+2) return true;
    if(st.ramT<0.25&&st.ramEst>=2) return true;
    const hs=hitscanThreat();
    if(hs>=me.crew) return true;
    const ow=(w!==P&&P.offensive)?P:((w!==Q&&Q.offensive)?Q:null);
    const pc=ow?(ow.kind==='lance'?ow.drain*0.5:ow.cost):0;
    const enSh=!!en&&num(en.shield,0)>0.05;
    if(hs>=3&&!enSh&&st.smart<=st.dumb+1&&e>=w.cost+2*pc&&c.aimPl&&c.aimPl.tg.ship&&c.aimPl.inRange) return true;
    if(c.emerg&&c.emerg.rock&&!c.emerg.ram&&c.emerg.tHit<0.25&&e>=w.cost+2*pc) return true;
    return false;
  }
  if(k==='blink'){
    if(e<w.cost||!rdy) return false;
    const D=num(ab.distance,300),inv=num(ab.invulnerableTime,0);
    const lx=me.x+Math.cos(me.angle)*D,ly=me.y+Math.sin(me.angle)*D;
    let want=false;
    if(c.emerg&&c.emerg.body&&c.emerg.tHit<1.0) want=true;
    if(!want){
      let inc=0; for(let i=0;i<threats.length;i++) if(threats[i].tti<0.22) inc+=threats[i].dmg;
      if(inc>=Math.min(w.thr,2)) want=true;
    }
    if(!want&&inv>=0.15&&c.flareT<0.1) want=true;
    if(!want&&inv>=0.15&&st.ramT<0.15&&st.ramEst>=3) want=true;
    if(!want&&en){
      const ex=en.x-me.x,ey=en.y-me.y,cx=Math.cos(me.angle),sy=Math.sin(me.angle);
      const al=ex*cx+ey*sy,pe=Math.abs(-ex*sy+ey*cx);
      if(num(ab.pathDamage,0)>0&&al>0&&al<D+en.r&&pe<en.r+me.r*0.8&&!(num(en.shield,0)>0)) want=true;
      else if(P.offensive&&al>0&&pe<en.r+30){
        const nd=dist-D;
        const ea=Math.abs(nrm(Math.atan2(-ey,-ex)-en.angle));
        if(nd>me.r+en.r+70&&nd<st.mainRange*0.8&&dist>st.mainRange*1.15&&e>=w.cost+2*P.cost&&(ea>0.9||en.energy<P.cost)) want=true;
      }
    }
    if(!want) return false;
    return landingSafe(lx,ly);
  }
  if(k==='summon'){
    if(e<w.cost||!en||!rdy) return false;
    const typ=ab.drone||'fighter',mx=num(ab.maxActive,4),cnt=num(ab.count,1);
    let n=0; const dr=view.drones||[];
    for(let i=0;i<dr.length;i++) if(dr[i].mine) n++;
    if(mx>0&&n>=mx) return false;
    if(ab.crewFromShip){ const need=num(ab.droneCrew,2)*cnt; if(me.crew-need<Math.max(4,num(SH.crew,10)*0.4)) return false; }
    if(typ==='decoy'){
      let hasHom=false; const shots=view.shots||[];
      for(let i=0;i<shots.length;i++) if(!shots[i].mine&&shots[i].homing){ hasHom=true; break; }
      for(let i=0;i<dr.length;i++) if(!dr[i].mine){ hasHom=true; break; }
      if(hasHom) return true;
      return e>=emax*0.95&&dist<800;
    }
    const reach=num(ab.speed,260)*num(ab.droneLifetime,15)*0.5;
    if(dist>Math.max(reach,500)) return false;
    if(dist<st.mainRange*1.2&&w!==P&&P.offensive&&(e<w.cost+P.cost||e<emax*0.9)) return false;
    return true;
  }
  if(k==='buff'){
    if(num(me.buff,0)>0.05||e<w.cost) return false;
    const tm=num(ab.thrustMultiplier,1),sm=num(ab.maxSpeedMultiplier,1),dm=num(ab.damageMultiplier,1),ev=num(ab.evadeChance,0),ram=num(ab.ramDamage,0),trn=num(ab.turnMultiplier,1);
    const speedy=tm>1.05||sm>1.05;
    const pl=c.aimPl;
    const solid=!!pl&&pl.inRange&&!pl.blocked&&Math.abs(nrm(pl.aim-me.angle))<pl.tol*2;
    const db=hyp(me.x-body.x,me.y-body.y);
    if(ab.zeroVelocity&&db<st.safeR*1.6) return false;
    if(c.emerg&&!c.emerg.thrustOnly&&(speedy||ab.ignoreGravity)&&c.thrust&&!ab.zeroVelocity) return true;
    let inc=0; for(let i=0;i<threats.length;i++) if(threats[i].tti<0.4) inc+=threats[i].dmg;
    if(ev>0&&(inc>=1||(st.lost>0&&hitscanThreat()>0))) return true;
    const pc=(w!==P&&P.offensive)?P.cost:0;
    if(ram>0&&en&&dist<me.r+en.r+220&&Math.abs(nrm(losA-me.angle))<0.5){
      const cl=((me.vx-en.vx)*(en.x-me.x)+(me.vy-en.vy)*(en.y-me.y))/Math.max(dist,1);
      if(cl>60) return true;
    }
    if(dm>1&&solid&&e>=w.cost+pc*2) return true;
    if(speedy&&en&&!ab.zeroVelocity){
      if(c.thrust&&dist>Math.max(st.mainRange*2.5,1000)&&e>=Math.max(w.cost,emax*0.8)&&Math.abs(nrm(losA-me.angle))<1.2) return true;
    }
    if(trn>1.05&&c.engaged&&pl&&Math.abs(nrm(pl.aim-me.angle))>0.5&&e>=w.cost+pc*2) return true;
    if(!speedy&&dm<=1&&ev<=0&&ram<=0&&trn<=1.05&&!ab.ignoreGravity){
      if(ab.zeroVelocity) return hyp(me.vx,me.vy)>num(me.maxSpeed,300)*1.3;
      return c.engaged&&dist<st.mainRange*1.2&&e>=w.cost+pc*2;
    }
    return false;
  }
  if(k==='area'){
    if(e<w.cost||!rdy) return false;
    const R=num(ab.radius,160);
    let val=0;
    for(let i=0;i<threats.length;i++){
      const th=threats[i];
      if(th.d<R&&th.tti<0.4){
        if(ab.subvert) val+=th.dmg;
        else if(ab.destroysEnergyProjectiles&&!th.massy) val+=th.dmg;
        else if(num(ab.push,300)>100) val+=th.dmg*0.6;
      }
    }
    const dr=view.drones||[];
    for(let i=0;i<dr.length;i++){ const o=dr[i]; if(o.mine||o.on) continue; if(hyp(o.x-me.x,o.y-me.y)<R*0.9) val+=ab.subvert?2:1; }
    if(en&&dist-en.r*0.5<R){
      if(ab.status&&!(num(en.shield,0)>0)){
        const sk=ab.status.kind; const f=sk==='invert'?'inverted':(sk==='scramble'?'scrambled':(sk==='freeze'?'frozen':'shutdown'));
        if(!(num(en[f],0)>0.3)) val+=3;
      }
      const ebx=body.x-en.x,eby=body.y-en.y,edb=hyp(ebx,eby);
      const ux=en.x-me.x,uy=en.y-me.y;
      const cosA=(ux*ebx+uy*eby)/(dist*edb+1e-6);
      if(edb<body.r*3.2&&cosA>0.75) val+=3;
      if(st.ramT<0.4&&st.ramEst>=3&&num(ab.push,300)>100) val+=st.ramEst;
    }
    if(ab.throwsKnives&&en&&dist<700){
      const ow=P.kind==='orbit'?P:(Q.kind==='orbit'?Q:null);
      if(ow) val+=countMine(ow)*1.5;
    }
    if(c.emerg&&c.emerg.rock&&!c.emerg.ram&&!c.emerg.body&&c.emerg.tHit<0.3) val+=2;
    return val>=w.thr;
  }
  if(k==='tractor'){
    if(!en||dist-en.r>w.range) return false;
    const pull=w.pull>0&&dist>st.prefR*0.8,drag=w.drag>0;
    if(!(pull||drag)) return false;
    if(me.channelling) return e>w.drain*DT*2;
    return e>=Math.max(w.cost+w.drain*0.5,emax*0.3);
  }
  if(k==='trail'){
    if(!en||dist>450||hyp(me.vx,me.vy)<60) return false;
    return me.channelling?e>w.drain*DT*2:e>=emax*0.5;
  }
  if(k==='auto'){
    if(!en||e<w.cost) return false;
    if(Math.max(num(en.shield,0),num(en.invulnerable,0))>0.3) return false;
    if(w.maxActive>0&&countMine(w)>=w.maxActive) return false;
    return dist-en.r<w.range*0.9&&!bodyBlocks();
  }
  if(k==='spawn'){
    if(e<w.cost) return false;
    if(en&&dist<w.range&&!(num(en.shield,0)>0.3)) return true;
    const fh=num(ab.flakAtHome,0);
    if(fh>0&&rdy){ for(let i=0;i<threats.length;i++) if(threats[i].d<fh+me.r&&threats[i].tti<0.4) return true; }
    return false;
  }
  if(k==='orbit'){
    if(!en||e<w.cost||!rdy) return false;
    const mx=w.maxActive>0?w.maxActive:4;
    if(countMine(w)>=mx) return false;
    return dist<1600;
  }
  if(k==='mine'){
    if(!en||e<w.cost||!rdy) return false;
    const mx=w.maxActive>0?w.maxActive:5;
    if(countMine(w)>=mx) return false;
    if(w!==P&&P.offensive&&e<w.cost+P.cost*2) return false;
    return dist<Math.max(450,w.range+200);
  }
  if(k==='autobeam'){
    if(e<w.cost) return false;
    if(en&&dist-en.r<w.range&&!(Math.max(num(en.shield,0),num(en.invulnerable,0))>0.05)) return true;
    for(let i=0;i<threats.length;i++){ const th=threats[i]; if(th.d<w.range&&(th.tti<1.2||th.homing)) return true; }
    const dr=view.drones||[];
    for(let i=0;i<dr.length;i++){ const o=dr[i]; if(o.mine||o.on) continue; if(hyp(o.x-me.x,o.y-me.y)<w.range) return true; }
    return false;
  }
  if(k==='teleport'){
    if(e<w.cost||!rdy) return false;
    let inc=0; for(let i=0;i<threats.length;i++) if(threats[i].tti<0.9) inc+=threats[i].dmg;
    return inc>=3;
  }
  if(k==='rewind'){
    if(e<w.cost||!rdy) return false;
    return st.lost>=2;
  }
  if(k==='cloak'){
    if(e<w.cost*1.5||num(me.cloak,0)>0||!en) return false;
    return dist>st.mainRange*1.2;
  }
  return false;
}

function avoidBody(ang,look){
  const bx=body.x-me.x,by=body.y-me.y,db=Math.sqrt(bx*bx+by*by)||1,safe=st.safeR;
  if(db<=safe){
    const outA=Math.atan2(-by,-bx); const d=nrm(ang-outA);
    const lim=1.0+0.5*clamp((db-body.r-me.r)/Math.max(safe-body.r-me.r,1),0,1);
    if(Math.abs(d)<=lim) return ang;
    return outA+(d>0?lim:-lim);
  }
  const beta=Math.atan2(by,bx),alpha=Math.asin(Math.min(1,safe/db));
  const d=nrm(ang-beta);
  if(Math.abs(d)>=alpha) return ang;
  if(look*Math.cos(d)<db-safe) return ang;
  let sg=d>=0?1:-1;
  if(Math.abs(d)<alpha*0.35){
    const cr=bx*me.vy-by*me.vx;
    if(Math.abs(cr)>db*40) sg=cr>0?1:-1;
    else if(view.time-st.sideT<1.5) sg=st.side;
  }
  st.side=sg; st.sideT=view.time;
  return beta+sg*(alpha+0.06);
}

function pickPowerUp(){
  const ps=view.powerUps; if(!ps||!ps.length) return null;
  let best=null,bd=1e9;
  for(let i=0;i<ps.length;i++){
    const p=ps[i];
    const d=hyp(p.x-me.x,p.y-me.y);
    const eta=d/Math.max(num(me.maxSpeed,200)*0.8,50)+0.3;
    if(p.left!=null&&p.left<eta) continue;
    if(hyp(p.x-body.x,p.y-body.y)<st.safeR*0.9) continue;
    if(d<bd){ bd=d; best=p; }
  }
  if(!best||bd>900) return null;
  if(en&&dist<Math.max(st.engDist,st.mainRange*1.3)&&bd>me.r+90) return null;
  return best;
}

function navigate(haz){
  const res={thr:false,dir:me.angle,urgent:false,mag:0,pu:false};
  const vmax=Math.max(num(me.maxSpeed,200),50);
  if(haz.dir!=null){ res.thr=true; res.dir=avoidBody(haz.dir,300); res.urgent=true; res.mag=999; return res; }
  let vdx=0,vdy=0,look=200;
  const pu=pickPowerUp();
  if(pu){
    const d0=hyp(pu.x-me.x,pu.y-me.y); const eta=d0/vmax;
    const tx=pu.x+num(pu.vx,0)*eta-me.x,ty=pu.y+num(pu.vy,0)*eta-me.y; const td=hyp(tx,ty)||1;
    vdx=tx/td*vmax+num(pu.vx,0); vdy=ty/td*vmax+num(pu.vy,0); look=td; res.pu=true;
  } else if(en){
    const R=st.prefR;
    const lx=Math.cos(losA),ly=Math.sin(losA);
    const gap=dist-R; let vc;
    if(gap>0) vc=Math.min(vmax,Math.sqrt(2*num(me.thrust,100)*gap)*0.9+20);
    else vc=-Math.min(vmax*0.6,-gap*1.5);
    vdx=en.vx+lx*vc; vdy=en.vy+ly*vc; look=dist;
  } else {
    const bx=me.x-body.x,by=me.y-body.y,db=hyp(bx,by)||1;
    const want=Math.max(body.r*5,600);
    const cr=bx*me.vy-by*me.vx; const sgn=cr>=0?1:-1;
    const tx=-by/db*sgn,ty=bx/db*sgn;
    const vo=Math.min(vmax*0.7,Math.sqrt(num(body.gm,0)/db));
    const rad=clamp((want-db)*0.3,-80,80);
    vdx=tx*vo+bx/db*rad; vdy=ty*vo+by/db*rad; look=200;
  }
  let sp=hyp(vdx,vdy);
  if(sp>vmax){ vdx*=vmax/sp; vdy*=vmax/sp; sp=vmax; }
  if(sp>1){
    const a0=Math.atan2(vdy,vdx); const a1=avoidBody(a0,look);
    if(a1!==a0){ const s2=Math.max(sp,vmax*0.6); vdx=Math.cos(a1)*s2; vdy=Math.sin(a1)*s2; }
  }
  const ex=vdx-me.vx,ey=vdy-me.vy,em=hyp(ex,ey);
  res.mag=em;
  if(em>st.dead){ res.thr=true; res.dir=Math.atan2(ey,ex); }
  return res;
}

function dodge(thrust){
  let th=null;
  for(let i=0;i<threats.length;i++){
    const t=threats[i];
    if(t.homing||t.tti<0.08||t.tti>1.3||t.tca<=0) continue;
    if(!th||t.tti<th.tti) th=t;
  }
  if(!th) return thrust;
  const tc=th.tca,ds=0.5*num(me.thrust,0)*tc*tc;
  const nx=Math.cos(me.angle),ny=Math.sin(me.angle);
  const m0=hyp(th.mx,th.my),m1=hyp(th.mx-nx*ds,th.my-ny*ds);
  if(m1>m0+1.5) return true;
  if(m1<m0-1.5) return false;
  return thrust;
}

function think2(v){
  view=v; me=v.me; en=v.enemy||null; body=v.body||{x:0,y:0,r:1,gm:0,kind:'none'};
  const out={turn:0,thrust:false,primary:false,secondary:false};
  if(!me) return out;
  if(!M) M={};
  if(!SH) SH={};
  if(!P){ P=analyze(null,'primary'); Q=analyze(null,'secondary'); }
  st.tick++;
  if(st.tick===1) firstTick();
  if(st.crew<0) st.crew=me.crew;
  st.lost=st.crew>me.crew?st.crew-me.crew:0;
  trackSelf();
  trackEnemy();
  if(st.lost>0) noteDamage();
  st.crew=me.crew;
  statusLog();
  syncReady();
  trackMuzzle(P); trackMuzzle(Q);
  learnShards();
  trackShield();
  computeThreats();
  st.ramT=ramTime();
  st.ramEst=en?hyp(en.vx-me.vx,en.vy-me.vy)/35:0;
  if(num(me.shutdown,0)>0){ updSeen(); st.hold.primary=null; st.hold.secondary=null; st.mode='X'; return out; }
  const haz=hazardCheck();
  if(st.flares.length){
    const sw=P.kind==='shield'?P:(Q.kind==='shield'?Q:null);
    if(sw&&me.energy+num(SH.energy&&SH.energy.regenPerSecond,0)*Math.max(0,Math.min(haz.flareT,3))>=sw.cost+1) st.flares=[];
  }
  st.obs=buildObs();
  const trate=num(me.turnRate,1);
  let closing=0;
  if(en) closing=((me.vx-en.vx)*(en.x-me.x)+(me.vy-en.vy)*(en.y-me.y))/Math.max(dist,1);
  const engDist=st.mainRange*1.2+Math.max(0,closing)*(PI/Math.max(trate,0.3)*0.8+0.4);
  st.engDist=engDist;
  const tgS=en?shipTarget():null;
  let ppP=null,ppQ=null,pdPP=null;
  if(en){ if(P.aim) ppP=mkPlans(P,tgS); if(Q.aim) ppQ=mkPlans(Q,tgS); }
  const pdw=(P.aim&&pdCapable(P))?P:((Q.aim&&pdCapable(Q))?Q:null);
  if(pdw){
    const t=pickPD(pdw);
    if(t){ pdPP=mkPlans(pdw,t); if(pdw===P) ppP=pdPP; else ppQ=pdPP; }
  }
  let aimPl=null;
  if(pdPP) aimPl=pdPP.T;
  else if(ppP&&ppQ) aimPl=(!ppP.T.inRange&&ppQ.T.inRange)?ppQ.T:ppP.T;
  else if(ppP) aimPl=ppP.T;
  else if(ppQ) aimPl=ppQ.T;
  const nv=navigate(haz);
  let engaged=false;
  if(aimPl&&!nv.pu){
    if(!aimPl.tg.ship) engaged=true;
    else if(en) engaged=(aimPl.inRange||dist<engDist)&&!bodyBlocks();
  }
  const combat=engaged&&(!aimPl.tg.ship||dist<st.mainRange*1.6+Math.max(0,closing));
  const closeC=combat&&!!en&&dist<st.mainRange*1.15;
  const emerg=safety(combat?aimPl.aim:null);
  let nose=me.angle,thrust=false,mode='-';
  if(emerg&&!emerg.thrustOnly){ nose=emerg.h; thrust=Math.abs(nrm(nose-me.angle))<0.7; mode='E'; }
  else if(nv.urgent&&!closeC){ nose=nv.dir; thrust=Math.abs(nrm(nose-me.angle))<0.6; mode='U'; }
  else if(engaged){
    nose=aimPl.aim; mode='G';
    if(emerg){ thrust=Math.abs(nrm(nose-me.angle))<0.5; mode='T'; }
    else {
      thrust=nv.thr&&Math.cos(nv.dir-me.angle)>0.45;
      if(thrust){
        const ts=sim(me.x,me.y,me.vx,me.vy,me.angle,true,0,Math.min(st.T,2.5),st.obs);
        if(ts.body||ts.rock) thrust=false;
      }
    }
  }
  else if(nv.thr){ nose=nv.dir; thrust=Math.abs(nrm(nose-me.angle))<(nv.mag>120?0.6:0.3); mode=nv.pu?'P':'N'; }
  else if(aimPl){ nose=aimPl.aim; mode='A'; }
  else if(en) nose=losA;
  if(mode!=='E'&&mode!=='U'&&mode!=='T') thrust=dodge(thrust);
  st.mode=mode; st.aerr=aimPl?nrm(aimPl.aim-me.angle):9;
  const tt=trate*DT;
  let turn=clamp(nrm(nose-me.angle),-tt,tt);
  if(num(me.frozen,0)>0) turn=0;

  const c={energy:me.energy,emerg:emerg,engaged:engaged,aimPl:aimPl,flareT:haz.flareT,thrust:thrust,nv:nv};
  if(!Q.aim&&Q.type!=='none'){ if(useOther(Q,c)){ out.secondary=true; c.energy-=Q.cost; } }
  if(!P.aim&&P.type!=='none'){ if(useOther(P,c)){ out.primary=true; c.energy-=P.cost; } }
  const emax=num(SH.energy&&SH.energy.max,me.energy);
  let pSolid=false,eP=0;
  if(ppP){
    const lim=trate*ppP.dl;
    eP=nrm(ppP.F.aim-(me.angle+clamp(turn,-lim,lim)));
    pSolid=ppP.F.inRange&&!ppP.F.blocked&&ppP.F.good&&Math.abs(eP)<=useTol(ppP.F,c.energy)&&c.energy>=P.cost;
  }
  if(ppQ){
    const lim=trate*ppQ.dl;
    const eQ=nrm(ppQ.F.aim-(me.angle+clamp(turn,-lim,lim)));
    const minE=pSolid?Q.cost+3*P.cost:Q.cost;
    if(pressAim(Q,ppQ.F,eQ,c.energy,minE,emax*0.7)){ out.secondary=true; c.energy-=Q.cost; }
  }
  if(ppP){
    let lm=emax*0.7;
    if(Q.offensive&&Q.aim) lm=Math.max(lm,Math.min(emax,Q.cost+P.cost));
    if(pressAim(P,ppP.F,eP,c.energy,P.cost,lm)) out.primary=true;
  }
  if(out.primary&&P.rep&&st.nf.primary<view.time+DT-0.002) st.nf.primary=Math.max(st.nf.primary,view.time+1/120)+PERIOD.primary;
  if(out.secondary&&Q.rep&&st.nf.secondary<view.time+DT-0.002) st.nf.secondary=Math.max(st.nf.secondary,view.time+1/120)+PERIOD.secondary;
  if(num(me.inverted,0)>0) turn=-turn;
  out.turn=turn; out.thrust=thrust;
  if(!out.primary) st.hold.primary=null;
  if(!out.secondary) st.hold.secondary=null;
  if(out.primary) st.cP++;
  if(out.secondary) st.cS++;
  if(num(me.scrambled,0)>0){ const t=out.primary; out.primary=out.secondary; out.secondary=t; }
  updSeen();
  return out;
}

function think(v){
  try{ return think2(v); }
  catch(e){
    st.errN++;
    if(st.errN<=3) lg('ERR '+(e&&e.message)+' '+(e&&e.stack?String(e.stack).slice(0,240):''));
    return {turn:0,thrust:false,primary:false,secondary:false};
  }
}