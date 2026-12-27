// Star Melee Pilot - Round 5 (Final)
let M,S,ES,AW=4800,AH=2700,HW=2400,HH=1350,DT=0.1,SOFT2=400,MAX_SPD=900;
let SLING={radiusMultiplier:1,maxSpeedMultiplier:1,thrustMultiplier:1,fallMultiplier:1};
let FLARES=null,JETS=null,AB=[null,null],EAB=[null,null];
let lastEnemy=null,lastEnemyTime=-999,prevEnemy=null,eEMA={ax:0,ay:0};
let myHist=[],burstSlot=-1,burstId=-1,burstT=-999,prevIds=new Set();
let logN=0,lastLogT=-20,orbitDir=1,lastFlip=0,prevCrew=999,prevECrew=999;
let st={pUse:0,sUse:0,thShots:0,bdng:0,rdng:0,dmgTaken:0,dmgDealt:0,sumD:0,ticks:0};

function dlog(m){if(logN<55&&typeof log==='function'){logN++;log(m);}}
function clamp(v,a,b){return v<a?a:(v>b?b:v);}
function nAng(a){return Math.atan2(Math.sin(a),Math.cos(a));}
function wdx(x){return x>HW?x-AW:(x<-HW?x+AW:x);}
function wdy(y){return y>HH?y-AH:(y<-HH?y+AH:y);}
function dst(ax,ay,bx,by){return Math.hypot(wdx(bx-ax),wdy(by-ay));}
function deg(d){return d*Math.PI/180;}

function analyzeAb(a){
  if(!a||!a.type)return{type:'none',cost:9999,range:0,raw:{}};
  const t=a.type,o={
    type:t,raw:a,cost:a.energyCost!==undefined?a.energyCost:(t==='channel'?0:1),
    drain:a.drainPerSecond||0,off:false,def:false,mob:false,needsAim:false,autoAim:false,
    range:0,ideal:280,speed:0,hitR:3,spreadPad:0,grav:!!a.gravity,homing:!!(a.homing||a.drift),
    inh:a.inheritVelocity!==false,inhF:a.inheritFraction!==undefined?a.inheritFraction:1,
    burstRel:!!a.burstOnRelease,holdCh:!!a.holdCharge,fireRel:!!a.firesOnRelease,
    pierce:!!a.pierces,pRock:!!a.piercesRocks,dmg:a.damage||0,sides:null,
    sweep:deg(a.sweepArc||0),track:deg(a.trackArc||0),
    isBeam:t==='beam',isChBeam:t==='channel'&&(a.damagePerSecond||0)>0,
    isChTrac:t==='channel'&&((a.pullForce||0)>0||(a.drag||0)>0),
    isChTrail:t==='channel'&&!!a.trail,
    maxAct:a.maxActive||0,isBurst:!!a.burst,isFlak:!!a.flak,isExp:!!a.explode,
    isWell:!!a.well,isZone:!!a.zone,isTether:!!a.tether,isOrbit:!!a.orbit,
    isMine:(a.triggerRadius||0)>0,spawnE:a.spawnAt==='enemy',blastR:0,life:a.lifetime!==undefined?a.lifetime:1,
    dodgeR:0,eDrain:a.energyDrain||0,scalesE:!!a.scalesWithEnergy,
  };
  if(a.sides&&a.sides.length>0)o.sides=a.sides.map(deg);
  if(t==='projectile'){
    o.off=true;o.speed=a.speed!==undefined?a.speed:500;o.hitR=a.radius!==undefined?a.radius:3;
    if((a.count||1)>1&&(a.spacing||0)>0)o.spreadPad=(a.count-1)*a.spacing*0.5;
    const isRing=(a.spread||0)>=300;
    o.needsAim=!(a.aimsItself||o.spawnE||isRing);o.autoAim=!!(a.aimsItself||o.spawnE||isRing);
    if(a.damage===undefined)o.dmg=1;
    if(a.corrode)o.dmg+=(a.corrode.damage||0)*(a.corrode.ticks||0);
    if(a.explode){o.dmg=Math.max(o.dmg,a.explode.damage||0);o.blastR=Math.max(o.blastR,a.explode.radius||0,a.explode.proximity||0);o.dodgeR=Math.max(o.dodgeR,a.explode.radius||0);}
    if(a.flak){o.dmg=Math.max(o.dmg,a.flak.damage||0);o.blastR=Math.max(o.blastR,a.flak.radius||0);o.dodgeR=Math.max(o.dodgeR,(a.flak.radius||0)*0.7);}
    if(a.burst){const br=(a.burst.speed||0)*(a.burst.lifetime||0);o.blastR=Math.max(o.blastR,br);o.dodgeR=Math.max(o.dodgeR,br*0.35);if(a.damage===undefined)o.dmg=Math.max(o.dmg,a.burst.damage||1);}
    if(a.well){o.blastR=Math.max(o.blastR,(a.well.radius||0)*0.7);o.dodgeR=Math.max(o.dodgeR,(a.well.coreRadius||0)+25);}
    if(a.zone){o.blastR=Math.max(o.blastR,(a.zone.radius||0)*0.85);o.dodgeR=Math.max(o.dodgeR,(a.zone.radius||0)*0.5);}
    if(a.triggerRadius){o.blastR=Math.max(o.blastR,a.triggerRadius);o.dodgeR=Math.max(o.dodgeR,a.triggerRadius*0.8);}
    if(o.spawnE){o.range=a.range||500;o.ideal=o.range*0.65;}
    else if(o.isOrbit){o.range=a.orbit.strikeRange||400;o.ideal=o.range*0.72;}
    else if(o.isMine&&o.speed<80){o.range=Math.max(150,a.triggerRadius*2);o.ideal=210;o.needsAim=false;o.autoAim=true;}
    else if(o.life===0){o.range=900;o.ideal=420;}
    else{
      let sp=o.speed;
      if(a.homing&&a.homing.maxSpeed)sp=Math.max(sp,(sp+a.homing.maxSpeed)*0.55);
      if(a.drift&&a.drift.maxSpeed)sp=Math.max(sp,(sp+a.drift.maxSpeed)*0.55);
      o.range=sp*o.life+o.blastR*0.5;
      o.ideal=clamp(o.range*0.62,115,490);
    }
    if(o.isTether){o.needsAim=true;o.autoAim=false;o.range=o.speed*(a.lifetime||0.7)*0.95;o.ideal=o.range*0.68;}
  }else if(t==='beam'){
    o.off=true;o.range=a.range||250;o.dmg=a.damage!==undefined?a.damage:1;
    o.needsAim=!a.autoAim;o.autoAim=!!a.autoAim;o.ideal=clamp(o.range*0.7,120,390);
    o.hitR=(a.look==='tendril'?(a.width||6)*1.4:(a.width||3)*0.5)+2;
    if((a.glowRadius||0)>0)o.def=true;
    if(a.energyDrain>0)o.dmg+=a.energyDrain*0.35;
    if(a.crewStolen>0)o.dmg+=a.crewStolen*0.8;
  }else if(t==='channel'){
    o.range=a.range||350;
    if(o.isChBeam){o.off=true;o.needsAim=true;o.dmg=(a.damagePerSecond||0)*0.5;o.ideal=clamp(o.range*0.66,140,340);o.hitR=(a.width||4)*0.5+2;}
    if(o.isChTrac){o.off=true;o.def=(a.drag||0)>0;o.ideal=clamp(o.range*0.6,150,350);}
    if(a.trail){o.off=true;o.def=true;o.ideal=210;}
  }else if(t==='shield'){o.def=true;}
  else if(t==='blink'){o.def=true;o.mob=true;o.range=a.distance||300;if((a.pathDamage||0)>0){o.off=true;o.dmg=a.pathDamage;}}
  else if(t==='teleport'){o.def=true;o.mob=true;if(a.destination==='behindEnemy')o.off=true;}
  else if(t==='rewind'){o.def=true;o.mob=true;}
  else if(t==='summon'){o.drType=a.drone||'fighter';o.off=o.drType!=='decoy';o.def=o.drType==='decoy'||!!a.recall;o.range=750;o.dmg=a.damage||1;}
  else if(t==='buff'){o.def=(a.evadeChance||0)>0||!!a.ignoreGravity||!!a.zeroVelocity||(a.thrustMultiplier||1)>1.2;o.mob=(a.thrustMultiplier||1)>1.2||(a.maxSpeedMultiplier||1)>1.1;o.off=(a.ramDamage||0)>0||(a.damageMultiplier||1)>1.05;}
  else if(t==='area'){o.range=a.radius||160;o.def=!!(a.destroysEnergyProjectiles||a.subvert||(a.push||0)>0);o.off=!!(a.subvert||a.throwsKnives||a.status||(a.push||0)>200);}
  else if(t==='cloak'){o.def=true;if((a.firstShotMultiplier||1)>1.2)o.off=true;}
  else if(t==='maneuver'){o.mob=true;o.def=!!a.tear||a.velocity==='reverse'||a.velocity==='stop';}
  else if(t==='transform'){o.mob=true;o.off=(a.damageMultiplier||1)!==1||(a.lifetimeMultiplier||1)!==1;o.def=!!a.sideShield;}
  else if(t==='improbability'){o.def=true;o.off=true;}
  return o;
}

function effPri(me){
  const p=AB[0];
  if(me.mode===1&&AB[1]&&AB[1].type==='transform'){
    const lm=AB[1].raw.lifetimeMultiplier||1;
    if(lm!==1&&p.type==='projectile'){
      const q={};
      for(const k in p)q[k]=p[k];
      q.range=p.range*lm;q.life=p.life*lm;q.ideal=clamp(q.range*0.62,115,490);
      return q;
    }
  }
  return p;
}

function gravAt(x,y,body,wells,incW,fallM,vx,vy){
  let ax=0,ay=0;
  if(body){
    const dx=wdx(x-body.x),dy=wdy(y-body.y),d2=dx*dx+dy*dy;
    if(d2>1e-4){
      let g=body.gm/Math.pow(d2+SOFT2,1.5);
      if(fallM>1){
        const d=Math.sqrt(d2),out=body.r*SLING.radiusMultiplier;
        if(d<out&&d>body.r&&dx*vx+dy*vy<0)g*=1+clamp((out-d)/(out-body.r),0,1)*(fallM-1);
      }
      ax-=dx*g;ay-=dy*g;
    }
  }
  if(incW&&wells&&wells.length>0){
    for(let i=0;i<wells.length;i++){
      const w=wells[i],dx=wdx(x-w.x),dy=wdy(y-w.y),d2=dx*dx+dy*dy;
      if(w.reach>0&&d2>w.reach*w.reach)continue;
      if(d2>1e-4){const g=(w.gm||0)/Math.pow(d2+SOFT2,1.5);ax-=dx*g;ay-=dy*g;}
    }
  }
  return{ax,ay};
}

function stepShip(s,tAng,thr,dt,body,wells){
  const df=nAng(tAng-s.angle),mt=s.turnRate*dt;
  s.angle=Math.abs(df)<=mt?tAng:nAng(s.angle+(df>0?mt:-mt));
  let tM=1,mM=1;
  if(body){
    const d=Math.hypot(wdx(s.x-body.x),wdy(s.y-body.y)),out=body.r*SLING.radiusMultiplier;
    if(d<out&&out>body.r){const k=clamp((out-d)/(out-body.r),0,1);tM=1+k*(SLING.thrustMultiplier-1);mM=1+k*(SLING.maxSpeedMultiplier-1);}
  }
  const g=gravAt(s.x,s.y,body,wells,true,SLING.fallMultiplier,s.vx,s.vy);
  let vx=s.vx+g.ax*dt,vy=s.vy+g.ay*dt;
  if(thr){
    const sb=Math.hypot(vx,vy),ms=s.maxSpeed*mM,th=s.thrust*tM*dt;
    const nx=vx+Math.cos(s.angle)*th,ny=vy+Math.sin(s.angle)*th,sa=Math.hypot(nx,ny);
    if(sa<=ms||sa<=sb){vx=nx;vy=ny;}
    else{const k=(sb<ms?ms:sb)/sa;vx=nx*k;vy=ny*k;}
  }
  const sp=Math.hypot(vx,vy);
  if(sp>MAX_SPD){const k=MAX_SPD/sp;vx*=k;vy*=k;}
  s.vx=vx;s.vy=vy;s.x+=vx*dt;s.y+=vy*dt;
}

function segCirc(ax,ay,bx,by,cx,cy){
  const abx=wdx(bx-ax),aby=wdy(by-ay),acx=wdx(cx-ax),acy=wdy(cy-ay);
  const l2=abx*abx+aby*aby;
  if(l2<1e-6)return Math.hypot(acx,acy);
  const t=clamp((acx*abx+acy*aby)/l2,0,1);
  return Math.hypot(acx-abx*t,acy-aby*t);
}

function clearLOS(ax,ay,bx,by,view,igRock,pad){
  const p=pad||0,b=view.body;
  if(b&&segCirc(ax,ay,bx,by,b.x,b.y)<b.r+p)return false;
  const ws=view.wells;
  if(ws)for(let i=0;i<ws.length;i++)if(ws[i].r>0&&segCirc(ax,ay,bx,by,ws[i].x,ws[i].y)<ws[i].r+p)return false;
  if(!igRock&&view.rocks){
    const rs=view.rocks;
    for(let i=0;i<rs.length;i++)if(segCirc(ax,ay,bx,by,rs[i].x,rs[i].y)<rs[i].r+p)return false;
  }
  return true;
}

function start(match){
  M=match;S=match.ship||{};ES=match.enemyShip||S;
  AW=match.arena?match.arena.width:4800;AH=match.arena?match.arena.height:2700;
  HW=AW*0.5;HH=AH*0.5;
  DT=(match.step||0.008333)*(match.stepsPerDecision||12);
  const sf=match.gravitySoftening!==undefined?match.gravitySoftening:20;SOFT2=sf*sf;
  MAX_SPD=match.absoluteMaxSpeed||900;
  SLING=match.slingshot||SLING;FLARES=match.flares||null;JETS=match.jets||null;
  AB=[analyzeAb(S.primary),analyzeAb(S.secondary)];
  EAB=[analyzeAb(ES.primary),analyzeAb(ES.secondary)];
  lastEnemy=null;lastEnemyTime=-999;prevEnemy=null;eEMA={ax:0,ay:0};
  myHist=[];burstSlot=-1;burstId=-1;burstT=-999;prevIds=new Set();
  logN=0;lastLogT=-20;orbitDir=1;lastFlip=0;prevCrew=S.crew||20;prevECrew=ES.crew||20;
  st={pUse:0,sUse:0,thShots:0,bdng:0,rdng:0,dmgTaken:0,dmgDealt:0,sumD:0,ticks:0};
  dlog('START '+(S.id||S.name)+' P='+AB[0].type+'('+Math.round(AB[0].range)+') S='+AB[1].type+'('+Math.round(AB[1].range)+')');
}

function predEnemy(e,steps,dt,body,wells){
  const p=new Array(steps+1);
  let x=e.x,y=e.y,vx=e.vx,vy=e.vy;p[0]={x,y,vx,vy};
  const g0=gravAt(x,y,body,wells,true,1,vx,vy);
  const emaScale=Math.hypot(g0.ax,g0.ay)>180?0.15:0.32;
  const axb=clamp(eEMA.ax,-160,160)*emaScale,ayb=clamp(eEMA.ay,-160,160)*emaScale;
  for(let i=1;i<=steps;i++){
    const dec=Math.max(0,1-i*0.14);
    const g=gravAt(x,y,body,wells,true,SLING.fallMultiplier,vx,vy);
    vx+=(g.ax+axb*dec)*dt;vy+=(g.ay+ayb*dec)*dt;
    const sp=Math.hypot(vx,vy);if(sp>MAX_SPD){const k=MAX_SPD/sp;vx*=k;vy*=k;}
    x+=vx*dt;y+=vy*dt;p[i]={x,y,vx,vy};
  }
  return p;
}

function solveLin(sx,sy,svx,svy,shotSpd,tx,ty,tvx,tvy,maxT){
  const dx=wdx(tx-sx),dy=wdy(ty-sy);
  const quad=function(sp,ovx,ovy){
    const a=ovx*ovx+ovy*ovy-sp*sp,b=2*(dx*ovx+dy*ovy),c=dx*dx+dy*dy;
    let t=-1;
    if(Math.abs(a)<1e-4){if(Math.abs(b)>1e-4&&-c/b>0)t=-c/b;}
    else{
      const d=b*b-4*a*c;
      if(d>=0){const sq=Math.sqrt(d),t1=(-b-sq)/(2*a),t2=(-b+sq)/(2*a);if(t1>0&&t2>0)t=Math.min(t1,t2);else if(t1>0)t=t1;else if(t2>0)t=t2;}
    }
    if(t<0||(maxT>0&&t>maxT))return null;
    return{t,ang:Math.atan2(dy+ovy*t,dx+ovx*t)};
  };
  const q=quad(shotSpd,tvx-svx,tvy-svy);
  if(!q)return null;
  const vx=svx+Math.cos(q.ang)*shotSpd,vy=svy+Math.sin(q.ang)*shotSpd;
  if(Math.hypot(vx,vy)>MAX_SPD){
    const qm=quad(MAX_SPD,tvx,tvy);
    if(!qm)return null;
    const ux=Math.cos(qm.ang),uy=Math.sin(qm.ang);
    return{angle:Math.atan2(uy*MAX_SPD-svy,ux*MAX_SPD-svx),time:qm.t};
  }
  return{angle:q.ang,time:q.t};
}

function solveGrav(me,e,ep,info,view){
  const inh=info.inh?info.inhF:0,svx=me.vx*inh,svy=me.vy*inh,ssp=info.speed,life=info.life||2.5;
  const sdt=0.05,maxS=Math.min(48,Math.ceil(life/sdt));
  let aim=Math.atan2(wdy(e.y-me.y),wdx(e.x-me.x));
  const lin=solveLin(me.x,me.y,svx,svy,ssp,e.x,e.y,e.vx,e.vy,life);
  if(lin)aim=lin.angle;
  let bestErr=1e9,bestAim=aim,bestT=life,bestBlk=true;
  const b=view.body,ws=view.wells,rs=view.rocks,pR=info.hitR;
  for(let it=0;it<5;it++){
    let px=me.x,py=me.y,pvx=svx+Math.cos(aim)*ssp,pvy=svy+Math.sin(aim)*ssp;
    const psp=Math.hypot(pvx,pvy);if(psp>MAX_SPD){pvx*=MAX_SPD/psp;pvy*=MAX_SPD/psp;}
    let minD=1e9,minT=0,mx=0,my=0,blk=false,bBody=false;
    for(let s=1;s<=maxS;s++){
      const g=gravAt(px,py,b,ws,true,1,pvx,pvy);pvx+=g.ax*sdt;pvy+=g.ay*sdt;
      const sp=Math.hypot(pvx,pvy);if(sp>MAX_SPD){pvx*=MAX_SPD/sp;pvy*=MAX_SPD/sp;}
      px+=pvx*sdt;py+=pvy*sdt;
      if(b){const bdx=wdx(px-b.x),bdy=wdy(py-b.y);if(bdx*bdx+bdy*bdy<(b.r+pR)*(b.r+pR)){blk=true;bBody=true;break;}}
      const pf=s*sdt/DT,i0=Math.min(ep.length-1,Math.floor(pf)),i1=Math.min(ep.length-1,i0+1),f=clamp(pf-i0,0,1);
      const ex=ep[i0].x+wdx(ep[i1].x-ep[i0].x)*f,ey=ep[i0].y+wdy(ep[i1].y-ep[i0].y)*f;
      const mdx=wdx(px-ex),mdy=wdy(py-ey),d=Math.hypot(mdx,mdy);
      if(d<minD){minD=d;minT=s*sdt;mx=mdx;my=mdy;}
      if(d<e.r+pR+(info.burstRel?20:0))break;
      if(!info.pierce&&!info.pRock&&rs&&s<=24){
        for(let ri=0;ri<rs.length;ri++){
          const r=rs[ri],rdx=wdx(px-(r.x+r.vx*s*sdt)),rdy=wdy(py-(r.y+r.vy*s*sdt));
          if(rdx*rdx+rdy*rdy<(r.r+pR)*(r.r+pR)){blk=true;break;}
        }
        if(blk)break;
      }
    }
    if(!blk&&minD<bestErr){bestErr=minD;bestAim=aim;bestT=minT;bestBlk=false;}
    if(!blk&&minD<e.r+pR+10)break;
    if(minT>0.04){
      const pf=minT/DT,i0=Math.min(ep.length-1,Math.floor(pf));
      const ex=ep[i0].x,ey=ep[i0].y;
      const errA=nAng(Math.atan2(wdy(ey-me.y),wdx(ex-me.x))-Math.atan2(wdy(ey+my-me.y),wdx(ex+mx-me.x)));
      aim=nAng(aim+clamp(errA,-0.45,0.45));
    }else if(bBody&&b){
      const bA=Math.atan2(wdy(b.y-me.y),wdx(b.x-me.x));
      aim=nAng(bA+(nAng(aim-bA)>=0?0.9:-0.9));
    }
  }
  return{angle:bestAim,time:bestT,err:bestErr,blocked:bestBlk};
}

function getAim(me,e,ep,info,view){
  if(!e)return null;
  const dx=wdx(e.x-me.x),dy=wdy(e.y-me.y),d=Math.hypot(dx,dy);
  const cheap=info.cost<=2;
  if(info.isBeam||info.isChBeam){
    const tx=e.x+e.vx*DT*0.38,ty=e.y+e.vy*DT*0.38;
    const cl=clearLOS(me.x,me.y,tx,ty,view,info.pierce,0);
    let tol=Math.max(Math.atan2(e.r+info.hitR,Math.max(d,20)),info.sweep*0.36,info.track*0.46);
    if(info.isChBeam&&info.track>0)tol=info.track*0.48+0.02;
    return{angle:Math.atan2(wdy(ty-me.y),wdx(tx-me.x)),clear:cl,inRange:d<=info.range+e.r-10,tol:clamp(tol,0.045,0.58),dist:d};
  }
  if(info.type==='projectile'){
    if(info.spawnE)return{angle:Math.atan2(dy,dx),clear:true,inRange:d<=info.range,tol:Math.PI,dist:d};
    if(info.isOrbit)return{angle:me.angle,clear:true,inRange:true,tol:Math.PI,dist:d};
    if(info.isMine&&info.speed<80)return{angle:me.angle,clear:true,inRange:d<=info.range,tol:Math.PI,dist:d};
    if(info.autoAim)return{angle:Math.atan2(dy,dx),clear:true,inRange:d<=info.range,tol:Math.PI,dist:d};
    if(info.homing){
      let a=Math.atan2(dy,dx);
      if(view.body&&!clearLOS(me.x,me.y,e.x,e.y,{body:view.body,wells:view.wells,rocks:[]},true,20)){
        const bA=Math.atan2(wdy(view.body.y-me.y),wdx(view.body.x-me.x));
        a=nAng(bA+(nAng(a-bA)>=0?1.1:-1.1));
      }
      return{angle:a,clear:true,inRange:d<=info.range*1.12,tol:0.45,dist:d};
    }
    const life=info.life||2.5;
    const radPad=e.r+info.hitR+info.spreadPad+info.blastR*0.32;
    if(info.grav||(view.wells&&view.wells.length>0)){
      const s=solveGrav(me,e,ep,info,view);
      const tol=clamp(Math.atan2(radPad,Math.max(d,30))*(cheap?1.35:1),0.06,0.42);
      const ok=!s.blocked&&s.err<e.r+info.hitR+info.blastR*0.7+22;
      return{angle:s.angle,clear:!s.blocked,inRange:d<=info.range*1.04&&ok,tol,dist:d};
    }
    const inh=info.inh?info.inhF:0;
    const lin=solveLin(me.x,me.y,me.vx*inh,me.vy*inh,info.speed,e.x,e.y,e.vx,e.vy,life*1.03);
    if(!lin)return{angle:Math.atan2(dy,dx),clear:false,inRange:false,tol:0.1,dist:d};
    const tx=e.x+e.vx*lin.time,ty=e.y+e.vy*lin.time;
    const cl=clearLOS(me.x,me.y,tx,ty,view,info.pierce||info.pRock,info.hitR*0.5);
    const tol=clamp(Math.atan2(radPad,Math.max(d,30))*(cheap?1.35:1),0.065,0.4);
    return{angle:lin.angle,clear:cl,inRange:lin.time<=life*0.99&&d<=info.range+e.r+14,tol,dist:d};
  }
  return null;
}

function bestSideNose(meA,shotA,info){
  if(!info.sides)return shotA;
  let bn=shotA,bt=1e9;
  for(let i=0;i<info.sides.length;i++){
    const n=nAng(shotA-info.sides[i]),t=Math.abs(nAng(n-meA));
    if(t<bt){bt=t;bn=n;}
  }
  return bn;
}

function flareDanger(x,y,view,la){
  if(!FLARES||!view.hazards||!view.body)return null;
  for(let i=0;i<view.hazards.length;i++){
    const h=view.hazards[i];if(h.type!=='flare')continue;
    const dx=wdx(x-view.body.x),dy=wdy(y-view.body.y),d=Math.hypot(dx,dy);
    if(d>FLARES.reach+60)continue;
    const hs=deg(FLARES.spreadDegrees*0.5)+0.18,df=nAng(Math.atan2(dy,dx)-h.angle);
    if(Math.abs(df)>hs)continue;
    const esc=nAng(h.angle+(df>=0?1:-1)*(hs+0.55));
    if(h.phase==='warning'){
      const tH=h.left+Math.max(0,d-view.body.r)/Math.max(FLARES.speed,1);
      if(tH<=la)return{urg:h.left<1.3,imm:h.left<0.35,tHit:tH,esc};
    }else if(h.phase==='firing'){
      const fr=h.front||0,tl=fr-(FLARES.thickness||180);
      if(d>=tl-40&&d<=fr+FLARES.speed*la+50){
        const tH=d<=fr?0:(d-fr)/Math.max(FLARES.speed,1);
        return{urg:true,imm:tH<0.25,tHit:tH,esc};
      }
    }
  }
  return null;
}

function jetDanger(x,y,view){
  if(!JETS||!view.hazards||!view.body)return null;
  for(let i=0;i<view.hazards.length;i++){
    const h=view.hazards[i];if(h.type!=='jets')continue;
    const dx=wdx(x-view.body.x),dy=wdy(y-view.body.y),hw=(JETS.width||140)*0.5+40;
    for(let j=0;j<2;j++){
      const ja=h.angle+j*Math.PI,jx=Math.cos(ja),jy=Math.sin(ja),al=dx*jx+dy*jy;
      if(al<0||al>JETS.reach+40)continue;
      const pp=dx*(-jy)+dy*jx;
      if(Math.abs(pp)<hw)return{urg:h.phase==='firing',esc:Math.atan2(pp>=0?jx:-jx,pp>=0?-jy:jy)};
    }
  }
  return null;
}

function getThreats(me,view){
  const out=[],b=view.body,ws=view.wells,myR=me.r;
  const eBlastR=Math.max(EAB[0].dodgeR||0,EAB[1].dodgeR||0);
  const shots=view.shots||[];
  for(let i=0;i<shots.length;i++){
    const s=shots[i];if(s.mine)continue;
    const dx=wdx(s.x-me.x),dy=wdy(s.y-me.y),d0=Math.hypot(dx,dy);
    if(d0>1000)continue;
    const life=s.left!==null&&s.left!==undefined?Math.min(s.left,2.4):2.4;
    const bPad=(s.damage||0)>=3?eBlastR:0;
    const hitPad=myR+s.r+14+bPad;
    let minD=d0,tHit=99;
    if(!s.gravity&&!s.homing&&(!ws||ws.length===0)){
      const rvx=s.vx-me.vx,rvy=s.vy-me.vy,rv2=rvx*rvx+rvy*rvy;
      if(rv2>1e-4){
        const tca=clamp(-(dx*rvx+dy*rvy)/rv2,0,life);
        minD=Math.hypot(dx+rvx*tca,dy+rvy*tca);tHit=tca;
      }
    }else{
      let sx=s.x,sy=s.y,svx=s.vx,svy=s.vy,mx=me.x,my=me.y,mvx=me.vx,mvy=me.vy;
      const sdt=0.08,steps=Math.min(20,Math.ceil(life/sdt));
      for(let k=1;k<=steps;k++){
        if(s.gravity){const gs=gravAt(sx,sy,b,ws,true,1,svx,svy);svx+=gs.ax*sdt;svy+=gs.ay*sdt;}
        if(s.homing){
          const hx=wdx(mx-sx),hy=wdy(my-sy),hd=Math.hypot(hx,hy)+1e-4;
          svx+=(hx/hd)*160*sdt;svy+=(hy/hd)*160*sdt;
          const sp=Math.hypot(svx,svy);if(sp>510){svx*=510/sp;svy*=510/sp;}
        }
        sx+=svx*sdt;sy+=svy*sdt;
        const gm=gravAt(mx,my,b,ws,true,1,mvx,mvy);mvx+=gm.ax*sdt;mvy+=gm.ay*sdt;mx+=mvx*sdt;my+=mvy*sdt;
        const dd=dst(mx,my,sx,sy);
        if(dd<minD){minD=dd;tHit=k*sdt;}
        if(dd<hitPad)break;
      }
    }
    const effPad=s.homing?hitPad+32:hitPad;
    if(minD<effPad+28&&tHit<2.2){
      const dmg=Math.max(1,s.damage||1),isCl=minD<effPad;
      out.push({kind:'shot',obj:s,d0,tHit,dmg,urg:(dmg*(isCl?2.6:0.9)+(s.homing?2.4:0))/Math.max(tHit,0.12),shoot:!!s.shootable,homing:!!s.homing,isCl,pad:s.r+bPad+13});
    }
  }
  const drs=view.drones||[];
  for(let i=0;i<drs.length;i++){
    const dr=drs[i];if(dr.mine||dr.on==='me'||dr.on==='enemy'||dr.returning)continue;
    const d0=dst(me.x,me.y,dr.x,dr.y);if(d0>750)continue;
    const danger=dr.type==='swarmer'||dr.type==='boarder'||dr.type==='leech'||dr.type==='limpet';
    out.push({kind:'drone',obj:dr,d0,tHit:d0/Math.max(Math.hypot(dr.vx,dr.vy),180),dmg:dr.type==='swarmer'?4:2,urg:(danger?5.0:2.2)*190/Math.max(d0,35),shoot:true,homing:true,isCl:d0<170,pad:dr.r+12});
  }
  out.sort((a,b)=>b.urg-a.urg);
  return out;
}

function evalRisk(me,tAng,thr,view,threats,invuln,enemy,iAmRam){
  const b=view.body,ws=view.wells,rs=view.rocks,zs=view.zones,wl=view.walls;
  const s={x:me.x,y:me.y,vx:me.vx,vy:me.vy,angle:me.angle,thrust:me.thrust,maxSpeed:me.maxSpeed,turnRate:me.turnRate};
  let risk=0,hBody=false,hRock=false;const sdt=0.1;
  const nT=invuln?0:Math.min(threats.length,5);
  const tS=new Array(nT);
  for(let i=0;i<nT;i++){
    const th=threats[i];
    if(th.kind==='shot'){
      const o=th.obj;
      tS[i]={x:o.x,y:o.y,vx:o.vx,vy:o.vy,g:!!o.gravity,h:!!o.homing,l:o.left!==null&&o.left!==undefined?o.left:99,pad:me.r+th.pad,dmg:th.dmg};
    }else tS[i]=null;
  }
  for(let k=1;k<=15;k++){
    stepShip(s,tAng,thr,sdt,b,ws);
    const t=k*sdt,w=1/(0.34+t);
    if(b){
      const d=Math.hypot(wdx(s.x-b.x),wdy(s.y-b.y)),sd=b.r+me.r+42;
      if(d<b.r+me.r+8){risk+=12000*w;hBody=true;}
      else if(d<sd)risk+=(sd-d)*34*w;
      else if(d<b.r*1.55+me.r)risk+=(b.r*1.55+me.r-d)*3.5*w;
    }
    if(ws)for(let i=0;i<ws.length;i++){
      const o=ws[i],d=Math.hypot(wdx(s.x-o.x),wdy(s.y-o.y));
      if(o.r>0&&d<o.r+me.r+14){risk+=9000*w;hBody=true;}
      else if(!o.mine&&o.reach&&d<o.reach*0.48)risk+=(o.reach*0.48-d)*1.5*w;
    }
    if(rs&&k<=11)for(let i=0;i<rs.length;i++){
      const r=rs[i],d=Math.hypot(wdx(s.x-(r.x+r.vx*t)),wdy(s.y-(r.y+r.vy*t)));
      if(d<r.r+me.r+2){risk+=1200*w;hRock=true;}
      else if(d<r.r+me.r+12)risk+=(r.r+me.r+12-d)*18*w;
    }
    if(enemy&&!iAmRam&&k<=5){
      const ed=Math.hypot(wdx(s.x-(enemy.x+enemy.vx*t)),wdy(s.y-(enemy.y+enemy.vy*t)));
      const ramPad=me.r+enemy.r+24;
      if(ed<ramPad)risk+=(ramPad-ed)*14*w;
    }
    if(zs&&k<=9&&!invuln)for(let i=0;i<zs.length;i++){
      const z=zs[i];if(z.mine||(z.left!==undefined&&z.left<t))continue;
      if(dst(s.x,s.y,z.x+(z.vx||0)*t,z.y+(z.vy||0)*t)<z.r+me.r+10)risk+=160*w;
    }
    if(wl&&k<=7&&!invuln)for(let i=0;i<wl.length;i++){
      const o=wl[i];if(o.mine)continue;
      if(segCirc(o.x,o.y,o.x+o.dx,o.y+o.dy,s.x,s.y)<me.r+18)risk+=220*w;
    }
    if(nT>0&&k<=12)for(let i=0;i<nT;i++){
      const q=tS[i];if(!q||q.l<t)continue;
      if(q.g){const gq=gravAt(q.x,q.y,b,ws,true,1,q.vx,q.vy);q.vx+=gq.ax*sdt;q.vy+=gq.ay*sdt;}
      if(q.h){
        const hx=wdx(s.x-q.x),hy=wdy(s.y-q.y),hd=Math.hypot(hx,hy)+1e-4;
        q.vx+=(hx/hd)*150*sdt;q.vy+=(hy/hd)*150*sdt;
        const sp=Math.hypot(q.vx,q.vy);if(sp>510){q.vx*=510/sp;q.vy*=510/sp;}
      }
      q.x+=q.vx*sdt;q.y+=q.vy*sdt;
      const d=Math.hypot(wdx(s.x-q.x),wdy(s.y-q.y));
      if(d<q.pad)risk+=190*q.dmg*w;
      else if(d<q.pad+24)risk+=(q.pad+24-d)*2.5*q.dmg*w;
    }
  }
  if(!invuln&&view.hazards&&view.hazards.length>0){
    const fl=flareDanger(s.x,s.y,view,1.5);if(fl)risk+=fl.urg?680:250;
    const jt=jetDanger(s.x,s.y,view);if(jt&&jt.urg)risk+=85;
  }
  return{risk,hBody,hRock};
}

function blinkSafe(me,view,d,enemy){
  const tx=me.x+Math.cos(me.angle)*d,ty=me.y+Math.sin(me.angle)*d,b=view.body;
  if(b&&dst(tx,ty,b.x,b.y)<b.r+me.r+52)return false;
  if(view.wells)for(let i=0;i<view.wells.length;i++)if(view.wells[i].r>0&&dst(tx,ty,view.wells[i].x,view.wells[i].y)<view.wells[i].r+me.r+38)return false;
  if(view.rocks)for(let i=0;i<view.rocks.length;i++)if(dst(tx,ty,view.rocks[i].x,view.rocks[i].y)<view.rocks[i].r+me.r+18)return false;
  if(view.zones)for(let i=0;i<view.zones.length;i++)if(!view.zones[i].mine&&dst(tx,ty,view.zones[i].x,view.zones[i].y)<view.zones[i].r+me.r+10)return false;
  const fl=flareDanger(tx,ty,view,0.8);if(fl&&fl.imm)return false;
  if(enemy&&dst(tx,ty,enemy.x,enemy.y)<me.r+enemy.r+22)return false;
  return true;
}

function findBurst(view){
  const sh=view.shots||[];
  if(burstId!==-1)for(let i=0;i<sh.length;i++)if(sh[i].id===burstId&&sh[i].mine)return sh[i];
  for(let i=0;i<sh.length;i++)if(sh[i].mine&&!prevIds.has(sh[i].id)){burstId=sh[i].id;return sh[i];}
  return null;
}

function relBurst(s,info,e){
  if(!s)return true;
  if(s.left!==null&&s.left!==undefined&&s.left<=DT*1.15)return true;
  if(!e)return false;
  const dx=wdx(e.x-s.x),dy=wdy(e.y-s.y),d=Math.hypot(dx,dy);
  const rvx=e.vx-s.vx,rvy=e.vy-s.vy,away=(dx*rvx+dy*rvy)>0;
  const rv2=rvx*rvx+rvy*rvy;
  if(!away&&rv2>100){
    const tca=clamp(-(dx*rvx+dy*rvy)/rv2,0,0.6);
    if(Math.hypot(dx+rvx*tca,dy+rvy*tca)<e.r+s.r+8)return false;
  }
  let opt=52;
  if(info.isBurst){
    const br=(info.raw.burst.speed||300)*(info.raw.burst.lifetime||0.5);
    opt=Math.min(br*0.78,Math.max(45,e.r+62));
    if(d<=br*0.86&&away)return true;
  }
  else if(info.isWell)opt=(info.raw.well.radius||150)*0.35;
  else if(info.isZone)opt=(info.raw.zone.radius||120)*0.4;
  return d<=e.r+18||(d<=opt&&away);
}

function countMine(arr){let n=0;if(arr)for(let i=0;i<arr.length;i++)if(arr[i].mine)n++;return n;}

function think(view){
  const{me,enemy}=view,now=view.time||0;
  myHist.push({t:now,x:me.x,y:me.y,vx:me.vx,vy:me.vy,a:me.angle,c:me.crew});
  if(myHist.length>80)myHist.shift();
  if(me.crew<prevCrew)st.dmgTaken+=prevCrew-me.crew;prevCrew=me.crew;
  if(enemy){
    if(enemy.crew<prevECrew)st.dmgDealt+=prevECrew-enemy.crew;prevECrew=enemy.crew;
    if(prevEnemy&&now>lastEnemyTime&&now-lastEnemyTime<0.35){
      const edt=now-lastEnemyTime,g=gravAt(prevEnemy.x,prevEnemy.y,view.body,view.wells,true,1,prevEnemy.vx,prevEnemy.vy);
      eEMA.ax=eEMA.ax*0.72+clamp((enemy.vx-prevEnemy.vx)/edt-g.ax,-350,350)*0.28;
      eEMA.ay=eEMA.ay*0.72+clamp((enemy.vy-prevEnemy.vy)/edt-g.ay,-350,350)*0.28;
    }
    prevEnemy={x:enemy.x,y:enemy.y,vx:enemy.vx,vy:enemy.vy,a:enemy.angle};lastEnemy=prevEnemy;lastEnemyTime=now;
  }

  if(me.shutdown>0){prevIds=new Set((view.shots||[]).map(s=>s.id));return{};}

  const b=view.body,pri=effPri(me),sec=AB[1];
  const invuln=(me.shield>0.2||me.invulnerable>0.2);
  const iAmRam=me.buff>0&&(sec.raw.ramDamage>0||pri.raw.ramDamage>0);
  const threats=getThreats(me,view);
  const flD=invuln?null:flareDanger(me.x,me.y,view,2.0);
  const jtD=jetDanger(me.x,me.y,view);
  const eDist=enemy?dst(me.x,me.y,enemy.x,enemy.y):9999;
  const eShield=enemy?(enemy.shield>0.1||enemy.invulnerable>0.1):false;
  const eDisabled=enemy?(enemy.shutdown>0.2||enemy.frozen>0.2):false;
  if(enemy){st.sumD+=eDist;st.ticks++;}

  const eBeamCone=Math.max(0.32,EAB[0].sweep*0.62);
  const eBeamThreat=enemy&&!eShield&&!invuln&&(EAB[0].isBeam||EAB[0].isChBeam)&&eDist<EAB[0].range+35&&
    enemy.energy>=EAB[0].cost&&
    Math.abs(nAng(Math.atan2(wdy(me.y-enemy.y),wdx(me.x-enemy.x))-enemy.angle))<eBeamCone&&
    clearLOS(enemy.x,enemy.y,me.x,me.y,view,EAB[0].pierce,0);

  const hasShotThreat=threats.length>0;
  const urgShot=!invuln&&hasShotThreat&&threats[0].isCl&&threats[0].tHit<0.8;
  const bigThreat=!invuln&&hasShotThreat&&threats[0].isCl&&threats[0].tHit<0.6&&(threats[0].dmg>=3||threats[0].dmg>=me.crew*0.28);
  const lethal=bigThreat||(flD&&flD.imm)||(eBeamThreat&&EAB[0].dmg>=3);

  let eRes=0;
  if(!invuln&&sec.def&&sec.type!=='blink'&&sec.type!=='teleport'&&sec.type!=='buff'){
    if(sec.type==='area'&&sec.raw.destroysEnergyProjectiles){
      if(hasShotThreat&&threats[0].tHit<1.1)eRes=sec.cost;
    }else if(sec.type==='shield'){
      if(bigThreat||(flD&&flD.urg))eRes=sec.cost;
      else if(EAB[0].eDrain<=0&&urgShot&&me.crew<(S.crew||20)*0.55)eRes=sec.cost;
    }else if(urgShot||(flD&&flD.urg)){
      eRes=sec.cost;
    }
  }

  let useP=false,useS=false,wantThr=false,desA=me.angle;

  if(burstSlot!==-1){
    const bi=burstSlot===0?pri:sec,bs=findBurst(view);
    if((!bs&&now-burstT>DT*2.5)||(now-burstT>(bi.life||2)+0.3)){burstSlot=-1;burstId=-1;}
    else if(relBurst(bs,bi,enemy)){burstSlot=-1;burstId=-1;}
    else{if(burstSlot===0)useP=true;else useS=true;}
  }

  const ep=enemy?predEnemy(enemy,26,DT,b,view.wells):null;

  // Target selection: enemy vs urgent shootable homing missile/incoming drone
  let tgt=enemy,shootThr=false;
  if(hasShotThreat&&(pri.type==='projectile'||pri.isBeam)){
    const tp=threats[0];
    if((tp.shoot||pri.isBeam)&&tp.d0<pri.range*0.95&&tp.tHit<1.9&&((tp.homing&&tp.dmg>=2)||tp.kind==='drone'||(tp.isCl&&tp.dmg>=3))){
      tgt={x:tp.obj.x,y:tp.obj.y,vx:tp.obj.vx||0,vy:tp.obj.vy||0,r:tp.obj.r||6};
      shootThr=true;
    }
  }
  const tpPath=tgt===enemy?ep:(tgt?predEnemy(tgt,20,DT,b,view.wells):null);
  const pAim=tgt?getAim(me,tgt,tpPath,pri,view):null;

  const coast=evalRisk(me,me.angle,false,view,threats,invuln,enemy,iAmRam);
  const emerg=coast.hBody||coast.risk>520||(flD&&flD.urg)||bigThreat;
  if(coast.hBody)st.bdng++;if(coast.hRock)st.rdng++;

  // Dynamic ideal range
  let ideal=pri.ideal||280;
  if(enemy){
    const mr=pri.range||350,er=EAB[0].range||350;
    const late=(M&&M.seconds)?now>M.seconds*0.62:false;
    if(mr>er*1.25)ideal=clamp(Math.min(mr*0.76,er*1.12),180,mr*0.86);
    else if(er>mr*1.25)ideal=clamp(mr*0.58,100,195);
    else ideal=clamp(mr*(late?0.52:0.65),115,430);
    if(pri.spawnE||pri.type==='summon')ideal=350;
    if(eDisabled)ideal=clamp(mr*0.48,110,260);
    if(iAmRam)ideal=10;
  }

  if(enemy&&eDist<(EAB[0].range||350)*1.15&&now-lastFlip>(hasShotThreat?2.6:4.5)){
    orbitDir=-orbitDir;lastFlip=now;
  }

  let pUp=null;
  if(view.powerUps&&view.powerUps.length>0){
    let bsc=0;
    for(let i=0;i<view.powerUps.length;i++){
      const p=view.powerUps[i];if((p.arriving||0)>2.2||(p.left||99)<1.4)continue;
      const d=dst(me.x,me.y,p.x,p.y);if(d>650)continue;
      if(b&&dst(p.x,p.y,b.x,b.y)<b.r+me.r+40)continue;
      const eD=enemy?dst(enemy.x,enemy.y,p.x,p.y):9999;
      if(d<eD+60){const sc=500/(d+80);if(sc>bsc){bsc=sc;pUp=p;}}
    }
  }

  let mx=0,my=0,wantMove=false,closingFar=false,interceptAng=me.angle,closingSpd=0;
  if(flD){mx+=Math.cos(flD.esc)*5;my+=Math.sin(flD.esc)*5;wantMove=true;}
  else if(jtD&&jtD.urg){mx+=Math.cos(jtD.esc)*1.2;my+=Math.sin(jtD.esc)*1.2;}

  if(b){
    const bdx=wdx(me.x-b.x),bdy=wdy(me.y-b.y),bd=Math.hypot(bdx,bdy)+1e-4,ms=b.r+me.r+125;
    if(bd<ms*1.4){
      const ps=clamp((ms*1.4-bd)/(ms*0.7),0,3);
      mx+=(bdx/bd)*ps*1.2+(-bdy/bd)*orbitDir*ps*0.55;
      my+=(bdy/bd)*ps*1.2+(bdx/bd)*orbitDir*ps*0.55;
      if(bd<ms)wantMove=true;
    }
  }

  if(enemy){
    const edx=wdx(enemy.x-me.x),edy=wdy(enemy.y-me.y),ed=Math.hypot(edx,edy)+1e-4;
    closingSpd=((me.vx-enemy.vx)*edx+(me.vy-enemy.vy)*edy)/ed;
    if(ed>ideal*1.28){
      closingFar=true;
      const mySpd=Math.max(me.maxSpeed,250);
      const lT=clamp((ed-ideal)/mySpd,0.2,2.0);
      const ix=wdx((enemy.x+enemy.vx*lT)-me.x),iy=wdy((enemy.y+enemy.vy*lT)-me.y);
      const id=Math.hypot(ix,iy)+1e-4,iux=ix/id,iuy=iy/id;
      const vxDes=iux*mySpd-me.vx*0.5,vyDes=iuy*mySpd-me.vy*0.5;
      const vd=Math.hypot(vxDes,vyDes)+1e-4;
      mx+=(vxDes/vd)*1.8+(-iuy)*orbitDir*0.2;
      my+=(vyDes/vd)*1.8+(iux)*orbitDir*0.2;
      interceptAng=Math.atan2(iy,ix);
      wantMove=true;
    }else{
      const ux=edx/ed,uy=edy/ed,px=-uy*orbitDir,py=ux*orbitDir;
      const re=ed-ideal,rg=clamp(re/120,-1.3,1.25);
      mx+=ux*rg+px*0.95;my+=uy*rg+py*0.95;
      if(ed<130&&!iAmRam){mx-=ux*1.25;my-=uy*1.25;}
      interceptAng=Math.atan2(edy,edx);
      wantMove=true;
    }
  }else if(pUp){
    const pdx=wdx(pUp.x-me.x),pdy=wdy(pUp.y-me.y),pd=Math.hypot(pdx,pdy)+1e-4;
    mx+=(pdx/pd)*1.8;my+=(pdy/pd)*1.8;wantMove=true;
  }else if(b){
    const bdx=wdx(me.x-b.x),bdy=wdy(me.y-b.y),bd=Math.hypot(bdx,bdy)+1e-4;
    mx+=(-bdy/bd)+(bd<420?bdx/bd:(bd>900?-bdx/bd*0.5:0));
    my+=(bdx/bd)+(bd<420?bdy/bd:(bd>900?-bdy/bd*0.5:0));
    wantMove=bd<380||Math.hypot(me.vx,me.vy)<120;
  }

  if(!invuln&&hasShotThreat&&threats[0].isCl){
    const sh=threats[0].obj,dx=wdx(me.x-sh.x),dy=wdy(me.y-sh.y);
    const svx=sh.vx||dx,svy=sh.vy||dy,sp=Math.hypot(svx,svy)+1e-4;
    const p1x=-svy/sp,p1y=svx/sp,sgn=(dx*p1x+dy*p1y)>=0?1:-1;
    const wt=threats[0].dmg>=3?2.5:1.1;
    mx+=p1x*sgn*wt;my+=p1y*sgn*wt;wantMove=true;
  }

  if(pUp&&enemy&&!hasShotThreat&&!emerg){
    const pdx=wdx(pUp.x-me.x),pdy=wdy(pUp.y-me.y),pd=Math.hypot(pdx,pdy)+1e-4;
    if(pd<300||me.crew<(S.crew||20)*0.7){mx+=(pdx/pd)*1.3;my+=(pdy/pd)*1.3;wantMove=true;}
  }

  const tacAng=Math.hypot(mx,my)>0.05?Math.atan2(my,mx):me.angle;
  let safeAng=tacAng,safeScore=-1e9,safeRisk=1e9,safeThr=wantMove;
  const nD=(emerg||hasShotThreat)?12:6;
  for(let i=0;i<=nD;i++){
    const ca=i===0?tacAng:nAng(tacAng+(i-1)*(2*Math.PI/nD));
    const ev=evalRisk(me,ca,true,view,threats,invuln,enemy,iAmRam);
    const al=Math.cos(nAng(ca-tacAng)),tp=Math.abs(nAng(ca-me.angle))*10;
    const sc=-ev.risk+al*(emerg?45:130)-tp;
    if(sc>safeScore){safeScore=sc;safeAng=ca;safeRisk=ev.risk;safeThr=true;}
  }
  if(coast.risk+15<safeRisk){safeAng=me.angle;safeRisk=coast.risk;safeThr=false;}
  else if(!wantMove&&coast.risk<75&&!hasShotThreat)safeThr=false;

  // ---------- Primary Ability ----------
  const canP=me.ready.primary&&me.energy>=pri.cost&&burstSlot!==0;
  const isChBeam=(me.charging!==null&&me.charging!==undefined);
  const isChShot=(me.charged!==null&&me.charged!==undefined);

  if(pri.type==='channel'&&pri.isChBeam&&enemy){
    const minStart=Math.max(eRes+2.0,pri.drain*0.32);
    const finishKill=enemy.crew<=3;
    const keep=me.channelling?me.energy>(finishKill?0.3:Math.max(eRes,1.1)):me.energy>=minStart;
    const al=pAim&&pAim.inRange&&pAim.clear&&Math.abs(nAng(pAim.angle-me.angle))<=pAim.tol;
    if(al&&keep&&(!eShield||pri.eDrain>0)){useP=true;st.pUse++;}
    if(pAim&&pAim.inRange&&pAim.clear&&me.energy>2&&!emerg){
      desA=pAim.angle;wantThr=safeThr&&Math.cos(nAng(desA-safeAng))>0.15;
      if(wantThr&&evalRisk(me,desA,true,view,threats,invuln,enemy,iAmRam).hBody)wantThr=false;
    }else{desA=safeAng;wantThr=safeThr;}
  }else if(pri.type==='channel'&&pri.isChTrac&&enemy){
    useP=eDist<pri.range-15&&me.energy>Math.max(eRes,3)&&(!iAmRam||me.crew>enemy.crew);
    desA=safeAng;wantThr=safeThr;
  }else if(pri.type==='channel'&&pri.isChTrail&&enemy){
    useP=eDist<320&&me.energy>Math.max(eRes,4);
    desA=safeAng;wantThr=safeThr;
  }else if(pri.fireRel){
    if(isChBeam){
      if(me.charging<=0)useP=!(pAim&&pAim.inRange&&pAim.clear&&Math.abs(nAng(pAim.angle-me.angle))<=pAim.tol);
      else useP=true;
    }else if(enemy&&canP&&(eDist<pri.range*1.25||((pri.raw.glowRadius||0)>0&&(pri.raw.glowCost||0)===0&&hasShotThreat)))useP=true;
    desA=(pAim&&pAim.inRange&&!emerg)?pAim.angle:safeAng;
    wantThr=safeThr&&Math.cos(nAng(desA-safeAng))>0.1;
  }else if(pri.holdCh){
    const mxT=pri.raw.holdCharge.maxTime||1.5;
    if(isChShot){
      const al=pAim&&pAim.inRange&&pAim.clear&&Math.abs(nAng(pAim.angle-me.angle))<=pAim.tol;
      useP=!((al&&(me.charged>=mxT*0.8||me.energy<2||urgShot))||(!enemy&&me.charged>=mxT));
    }else if(enemy&&pAim&&pAim.inRange&&me.energy>=pri.cost+1)useP=true;
    desA=(pAim&&!emerg)?pAim.angle:safeAng;
    wantThr=safeThr&&Math.cos(nAng(desA-safeAng))>0.1;
  }else if(pri.type==='projectile'||pri.isBeam){
    const actOk=pri.maxAct===0||countMine(view.shots)<pri.maxAct;
    const enOk=me.energy>=pri.cost+(shootThr?0:eRes)&&(!pri.scalesE||me.energy>=(S.energy?S.energy.max*0.5:10)||(enemy&&enemy.crew<=4));
    const trySh=tgt&&pAim&&pAim.inRange&&(pAim.clear||pri.autoAim||pri.homing)&&actOk&&(!eShield||shootThr||pri.isOrbit||pri.isMine);
    if(pri.autoAim&&trySh&&canP&&enOk){useP=true;st.pUse++;if(shootThr)st.thShots++;desA=safeAng;wantThr=safeThr;}
    else if(trySh&&canP&&enOk){
      const nt=bestSideNose(me.angle,pAim.angle,pri);
      if(Math.abs(nAng(nt-me.angle))<=pAim.tol&&burstSlot===-1){
        useP=true;st.pUse++;if(shootThr)st.thShots++;
        if(pri.burstRel){burstSlot=0;burstId=-1;burstT=now;}
      }
      if(!emerg){
        desA=nt;wantThr=safeThr&&Math.cos(nAng(desA-safeAng))>0.12;
        if(wantThr){const ev=evalRisk(me,desA,true,view,threats,invuln,enemy,iAmRam);if(ev.hBody||ev.hRock||ev.risk>safeRisk+240)wantThr=false;}
      }else{desA=safeAng;wantThr=safeThr;}
    }else if(!emerg&&tgt&&pAim&&pAim.dist<pri.range*1.12&&pAim.clear&&me.energy>=pri.cost*0.5&&!shootThr&&(!closingFar||eDist<pri.range*1.05)){
      desA=bestSideNose(me.angle,pAim.angle,pri);
      wantThr=safeThr&&Math.cos(nAng(desA-safeAng))>0.18;
      if(wantThr&&evalRisk(me,desA,true,view,threats,invuln,enemy,iAmRam).hBody)wantThr=false;
    }else{
      desA=safeAng;wantThr=safeThr;
      if(pri.spawnE&&pri.raw.flakAtHome&&hasShotThreat&&threats[0].d0<=pri.raw.flakAtHome&&canP){useP=true;st.pUse++;}
    }
  }else{desA=safeAng;wantThr=safeThr;}

  if(emerg&&!shootThr){desA=safeAng;wantThr=safeThr;}
  else if(emerg&&shootThr&&coast.hBody){desA=safeAng;wantThr=safeThr;}

  // ---------- Secondary Ability ----------
  if(me.ready.secondary&&me.energy>=sec.cost&&burstSlot!==1&&!useS){
    const r=sec.raw,t=sec.type;
    if(t==='shield'){
      if(me.shield<=0&&(lethal||bigThreat||(flD&&flD.tHit<0.7)||(eBeamThreat&&me.energy>=sec.cost+3)||(urgShot&&me.energy>=sec.cost+2)||(enemy&&eDist<120&&(EAB[0].dmg>=3||hasShotThreat))))useS=true;
    }else if(t==='area'){
      const aR=r.radius||160;
      if(r.destroysEnergyProjectiles||r.subvert){
        let ds=0,hc=0;
        const sh=view.shots||[];for(let i=0;i<sh.length;i++)if(!sh[i].mine&&dst(me.x,me.y,sh[i].x,sh[i].y)<=aR+sh[i].r){hc++;ds+=(sh[i].damage||1)+(sh[i].homing?2:0);}
        const dr=view.drones||[];for(let i=0;i<dr.length;i++)if(!dr[i].mine&&dr[i].on!=='me'&&dst(me.x,me.y,dr[i].x,dr[i].y)<=aR+dr[i].r){hc++;ds+=2.5;}
        if(ds>=1.8||(r.subvert&&hc>=1))useS=true;
      }
      if(!useS&&r.throwsKnives&&enemy&&!eShield&&countMine(view.shots)>=2&&clearLOS(me.x,me.y,enemy.x,enemy.y,view,false,0))useS=true;
      if(!useS&&r.status&&enemy&&eDist<=aR-12&&!eShield)useS=true;
      if(!useS&&(r.push||0)>=150&&enemy&&eDist<=aR-15&&(!r.destroysEnergyProjectiles||me.crew<enemy.crew-2))useS=true;
      if(!useS&&(r.push||0)>=150&&view.drones)for(let i=0;i<view.drones.length;i++)if(!view.drones[i].mine&&view.drones[i].on!=='me'&&dst(me.x,me.y,view.drones[i].x,view.drones[i].y)<=aR-10){useS=true;break;}
    }else if(t==='blink'){
      const bd=r.distance||300;
      if(blinkSafe(me,view,bd,enemy)){
        const eA=enemy?Math.atan2(wdy(enemy.y-me.y),wdx(enemy.x-me.x)):me.angle;
        const noseToE=Math.abs(nAng(eA-me.angle));
        if(lethal||(flD&&flD.imm)||coast.hBody)useS=true;
        else if(eBeamThreat&&EAB[0].dmg>=2.5&&me.energy>=sec.cost+(enemy&&eDist<bd+80?0:3))useS=true;
        else if(enemy&&(r.pathDamage||0)>0&&!eShield&&eDist<bd+25&&eDist>60&&noseToE<0.14)useS=true;
        else if(enemy&&eDist>pri.range*1.25&&eDist<pri.range+bd+240&&noseToE<0.3&&me.energy>=sec.cost+pri.cost)useS=true;
      }
    }else if(t==='teleport'){
      if(coast.hBody||lethal||(flD&&flD.imm))useS=true;
      else if(r.destination==='behindEnemy'&&enemy&&!eShield&&eDist>320&&me.energy>=sec.cost+pri.cost)useS=true;
    }else if(t==='rewind'){
      const tgtT=now-(r.seconds||3);let past=null;
      for(let i=myHist.length-1;i>=0;i--)if(myHist[i].t<=tgtT){past=myHist[i];break;}
      if(past&&(coast.hBody||lethal||(flD&&flD.imm))&&(!b||dst(past.x,past.y,b.x,b.y)>b.r+me.r+52))useS=true;
    }else if(t==='cloak'){
      if(me.cloak<=0&&(lethal||bigThreat||(flD&&flD.imm)))useS=true;
      else if(me.cloak<=0&&(r.firstShotMultiplier||1)>=1.5&&enemy&&!eShield&&eDist<pri.range*1.15&&me.energy>=sec.cost+pri.cost)useS=true;
    }else if(t==='buff'&&me.buff<=0){
      if(r.ignoreGravity&&coast.hBody)useS=true;
      else if(r.zeroVelocity&&(coast.hBody||coast.hRock))useS=true;
      else if((r.evadeChance||0)>0&&(urgShot||eBeamThreat))useS=true;
      else if((r.ramDamage||0)>0&&enemy&&eDist<320&&!eShield)useS=true;
      else if((r.damageMultiplier||1)>1.1&&enemy&&eDist<pri.range&&!eShield&&me.energy>=sec.cost+pri.cost*2)useS=true;
      else if((r.thrustMultiplier||1)>1.3){
        const alignedInt=Math.abs(nAng(interceptAng-me.angle))<0.65;
        const slowClose=closingSpd<me.maxSpeed*0.65;
        if(coast.hBody||bigThreat||(eDist>pri.range*1.9&&alignedInt&&slowClose&&me.energy>=sec.cost+pri.cost*2))useS=true;
      }
    }else if(t==='summon'){
      const dt=r.drone||'fighter',mxA=r.maxActive||4,mD=countMine(view.drones);
      const cOk=!r.crewFromShip||me.crew>(r.droneCrew||2)*(r.count||1)+4;
      const maxReach=(r.speed||220)*(r.droneLifetime||15)*0.68;
      if(mD<mxA&&cOk&&enemy){
        if(dt==='decoy'){if(urgShot||eBeamThreat||threats.length>=2)useS=true;}
        else if(eDist<=maxReach){
          const keepP=(mD>=1||(eDist<950&&sec.cost>=(S.energy?S.energy.max*0.45:12)))?pri.cost:0;
          if(me.energy>=sec.cost+keepP&&(dt==='leech'||dt==='fighter'||dt==='limpet'||eDist<650))useS=true;
        }
      }else if(r.recall&&mD>0&&urgShot&&threats[0].shoot)useS=true;
    }else if(t==='projectile'){
      const actOk=sec.maxAct===0||countMine(view.shots)<sec.maxAct;
      if((sec.spawnE||sec.isMine||sec.isOrbit)&&enemy&&eDist<=sec.range&&actOk&&(!eShield||sec.isOrbit))useS=true;
      else if(sec.homing&&enemy&&!eShield&&actOk&&!shootThr){
        const sa=getAim(me,enemy,ep,sec,view);
        const keepEn=(eDist<650||urgShot)?pri.cost*2:0;
        if(sa&&sa.inRange&&eDist>180&&eDist<1300&&me.energy>=sec.cost+keepEn){
          if(Math.abs(nAng(sa.angle-me.angle))<0.42&&clearLOS(me.x,me.y,enemy.x,enemy.y,{body:b,wells:view.wells,rocks:[]},true,24))useS=true;
          if(!useS&&!pri.off&&!emerg)desA=sa.angle;
        }
      }else if(enemy&&!eShield&&actOk&&burstSlot!==1){
        const sa=getAim(me,enemy,ep,sec,view);
        if(sa&&sa.inRange&&sa.clear){
          const nt=bestSideNose(me.angle,sa.angle,sec);
          if(Math.abs(nAng(nt-me.angle))<=sa.tol){
            useS=true;if(sec.burstRel){burstSlot=1;burstId=-1;burstT=now;}
          }else if(!pri.off&&!emerg)desA=nt;
        }
      }
    }else if(t==='beam'){
      if(sec.autoAim&&(urgShot&&threats[0].d0<=sec.range||enemy&&!eShield&&eDist<=sec.range))useS=true;
      else if(enemy&&!eShield){
        const sa=getAim(me,enemy,ep,sec,view);
        if(sa&&sa.inRange&&sa.clear){
          if(Math.abs(nAng(sa.angle-me.angle))<=sa.tol)useS=true;
          else if(!pri.off&&!emerg)desA=sa.angle;
        }
      }
    }else if(t==='maneuver'){
      if(r.velocity==='reverse'||(r.rotate||0)>=150){
        if(enemy&&!emerg&&Math.abs(nAng(Math.atan2(wdy(enemy.y-me.y),wdx(enemy.x-me.x))-me.angle))>2.1&&eDist<650)useS=true;
        else if(coast.hBody&&(r.velocity==='reverse'||r.velocity==='stop'))useS=true;
      }
      if(!useS&&r.tear&&hasShotThreat&&threats[0].d0<(r.tear.radius||180))useS=true;
    }else if(t==='transform'){
      const dM=r.damageMultiplier||1,lM=r.lifetimeMultiplier||1,tM=r.thrustMultiplier||1;
      const w1=(!!r.sideShield&&(urgShot||threats.length>=2))||((dM>=1.2||lM>=1.2)&&enemy&&eDist<pri.range*lM*0.9&&!emerg)||(tM>=1.25&&(emerg||(enemy&&eDist>pri.range*1.1)));
      if((w1&&me.mode===0)||(!w1&&me.mode===1))useS=true;
    }else if(t==='improbability'){
      if(lethal||(me.energy>=(S.energy?S.energy.max*0.85:15)&&enemy))useS=true;
    }
    if(useS)st.sUse++;
  }

  let turn=nAng(desA-me.angle);
  if(me.inverted>0)turn=-turn;
  let oP=useP,oS=useS;
  if(me.scrambled>0){oP=useS;oS=useP;}
  prevIds=new Set((view.shots||[]).map(s=>s.id));

  if(now-lastLogT>=15){
    lastLogT=now;
    const avgD=st.ticks>0?Math.round(st.sumD/st.ticks):0;
    dlog('t='+now.toFixed(0)+' c='+me.crew.toFixed(1)+'/'+(enemy?enemy.crew.toFixed(1):'X')+' en='+me.energy.toFixed(0)+' d='+Math.round(eDist)+'(a'+avgD+') P='+st.pUse+' S='+st.sUse+' thS='+st.thShots+' dt='+st.dmgTaken.toFixed(0)+' dd='+st.dmgDealt.toFixed(0)+' bd='+st.bdng);
  }
  return{turn,thrust:wantThr,primary:oP,secondary:oS};
}