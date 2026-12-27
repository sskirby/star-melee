// Peregrine V
// Predictive flight, interception, and configuration-driven fire control.
const PI=Math.PI,TAU=PI*2,DEG=PI/180;
const sin=Math.sin,cos=Math.cos,sqrt=Math.sqrt,atan=Math.atan2;
const abs=Math.abs,min=Math.min,max=Math.max,round=Math.round;
function clamp(x,a,b){return x<a?a:x>b?b:x;}
function sat(x){return x<0?0:x>1?1:x;}
function sq(x){return x*x;}
function len(x,y){return sqrt(x*x+y*y);}
function norm(x){return x-TAU*Math.floor((x+PI)/TAU);}
function def(x,v){return x==null?v:x;}
function mix(a,b,t){return a+(b-a)*t;}

let M,S,W,H,cap,step,period,soft,sl,slots,regen;
let V,m,e,b,now,ex,ey,dist,bearing,closing,sideVel,bodyDist;
let lastEnemy,lastMe,lastTime,lastSeen,lastCommand,enemyGhost,aftermath;
let enemyBurn=0,enemyTurn=0,enemyPath;
let activeGun,sols,focus,aimNow,wantRange,powerTarget,canAttack;
let hazards,dangerCount,urgent,immediate,interceptTarget,nearShot;
let best,bestScore,riskNow,nearestRock,hazardWarning;
let history,enemyShield,myShield,energyAdv,ownShots,enemyShots;
let previousCrew,previousECrew,previousEnergy,enemyPrevEnergy,seenShotIds;
let planCount,maxPlans,hazardWork,wallList,defending;
let ignoreGravity=false,enemyIgnoreGravity=false;
let pilotLife,pilotRange,pilotAuto,pilotIsBolt,instantGun;
let lastDamage=-10,lastHit=-10,lastBlink=-10;
let enemyLastFire=-10,enemyLastShield=-10,enemyShieldUses=0;
let shieldGun=null,pointGun=null,shieldExpire=0,prevEnemyShield=0;
let cloakGun=null,transformGun=null,hasCloak=false;
let avoidTrade=false,seekTrade=false,combatMargin=0;
let firstContact=-1,firstOpen=-10,openLast=-10;
let pointReserve=0,shieldDuel=false,shieldDisadvantage=false;
let lastShieldCommand=-10,enemyDefense=false;
let T=[0,.1,.2,.3,.4,.55,.72,.94,1.2,1.48,1.8,2.15,2.55,3,3.55,4.1];
let N=T.length,weights=[];

function wx(x){return x-W*round(x/W);}
function wy(y){return y-H*round(y/H);}
function distance(a,c){return len(wx(a.x-c.x),wy(a.y-c.y));}
function segmentDistance(x,y,dx,dy){
  let z=dx*dx+dy*dy,q=z>0?clamp(-(x*dx+y*dy)/z,0,1):0;
  return len(x+q*dx,y+q*dy);
}
function configuration(a,key){
  a=a||{type:"none"};
  let p=a.type==="projectile",beam=a.type==="beam",ch=a.type==="channel";
  let offensive=p||beam||(ch&&a.damagePerSecond>0)||(a.type==="blink"&&a.pathDamage>0);
  let costs={projectile:1,beam:2,shield:6,blink:6,teleport:10,rewind:10,
    summon:10,buff:5,area:8,cloak:6,maneuver:2,transform:4,improbability:10,channel:0};
  let speed=def(a.speed,500),life=def(a.lifetime,1);
  let reach=p?(life===0?1800:speed*life):def(a.range,ch?350:250);
  if(a.homing)reach=max(reach,(a.homing.maxSpeed||speed)*(life||5)*.84);
  if(a.drift)reach=max(reach,(a.drift.maxSpeed||speed)*(life||5)*.68);
  if(a.triggerRadius&&!a.drift&&!a.homing&&speed<100)reach=max(230,a.triggerRadius*2);
  if(a.spawnAt==="enemy")reach=def(a.range,1000);
  if(a.orbit)reach=a.orbit.strikeRange||500;
  if(a.type==="blink")reach=a.distance||300;
  if(a.explode)reach+=a.explode.proximity||0;
  if(a.flak)reach+=a.flak.radius*.65;
  if(a.zone)reach+=a.zone.radius*.5;
  let sides=(a.sides||[0]).map(x=>x*DEG);
  if(!sides.length)sides=[0];
  let damage=def(a.damage,1);
  if(a.explode)damage=a.explode.damage||damage;
  if(a.flak)damage=max(damage,a.flak.damage||0);
  if(a.corrode)damage+=a.corrode.damage*a.corrode.ticks*.75;
  if(a.damagePerSecond)damage=a.damagePerSecond;
  if(a.pathDamage)damage=a.pathDamage;
  let tracking=ch?(a.trackArc||0)*DEG/2:0;
  let auto=!!(a.aimsItself||a.autoAim||a.spawnAt==="enemy"||a.orbit);
  let spreadStep=a.spread&&a.count>1?a.spread*DEG/(a.spread>=359.9?a.count:a.count-1):0;
  let centerOffset=spreadStep&&a.spread<359.9&&a.count%2===0?spreadStep*.5:0;
  return {a,key,p,beam,ch,offensive,speed,life,reach,sides,damage,tracking,auto,
    bolt:p&&!a.spawnAt&&!a.orbit&&speed>20,spreadStep,centerOffset,
    cost:def(a.energyCost,costs[a.type]||0),r:def(a.radius,3),
    inherit:a.inheritVelocity===false?0:def(a.inheritFraction,1),
    cooldown:key==="primary"?.125:.25,next:0,presses:0,fired:-100,
    held:false,burstId:null,burstSince:-10,burstTarget:null,lastActivation:-100,
    muzzleIndex:0,muzzleConfidence:0,actualLife:life||5,actualReach:reach,
    salvoStart:-100};
}
function start(match){
  M=match;S=M.ship;W=M.arena.width;H=M.arena.height;
  cap=M.absoluteMaxSpeed;step=M.step;period=step*M.stepsPerDecision;
  soft=sq(M.gravitySoftening);sl=M.slingshot;regen=S.energy.regenPerSecond;
  slots=[configuration(S.primary,"primary"),configuration(S.secondary,"secondary")];
  history=[];lastTime=-1;lastSeen=-100;lastEnemy=null;lastMe=null;lastCommand={};
  previousCrew=S.crew;previousECrew=S.crew;previousEnergy=S.energy.max;enemyPrevEnergy=S.energy.max;
  seenShotIds={};shieldGun=null;pointGun=null;cloakGun=null;transformGun=null;
  for(let w of slots){
    if(w.a.type==="shield")shieldGun=w;
    if(w.a.type==="cloak")cloakGun=w;
    if(w.a.type==="transform")transformGun=w;
    if(w.beam&&w.a.autoAim||w.a.type==="area"&&(w.a.subvert||w.a.destroysEnergyProjectiles))pointGun=w;
  }
  hasCloak=!!cloakGun;
  shieldDuel=!!(shieldGun&&slots.some(w=>w.beam&&!w.a.chargeTime));
  for(let i=1;i<N;i++)weights[i]=(T[i]-T[i-1])/Math.pow(.48+T[i],1.16);
}
function updateGuns(){
  let mult=1;
  ignoreGravity=false;enemyIgnoreGravity=false;
  for(let j=0;j<2;j++){
    let a=slots[j].a;
    if(m.mode===1&&a.type==="transform")mult=def(a.lifetimeMultiplier,1);
    if(a.ignoreGravity){ignoreGravity=m.buff>0;enemyIgnoreGravity=e.buff>0;}
  }
  for(let j=0;j<2;j++){
    let w=slots[j];
    w.actualLife=(w.life||5)*mult;
    w.actualReach=w.reach*(w.bolt?mult:1);
    if(m.ready[w.key])w.next=now;
  }
  if(V.enemy&&lastEnemy&&now-lastSeen<.18){
    let spent=enemyPrevEnergy+regen*(now-lastSeen)-e.energy;
    if(e.shield>prevEnemyShield+.15){
      enemyLastShield=now;enemyShieldUses++;
      if(shieldGun)spent-=shieldGun.cost;
    }
    if(spent>max(.6,slots[0].cost*.65)||e.channelling)enemyLastFire=now;
  }
  if(m.shield>.01)shieldExpire=now+m.shield;
  shieldDisadvantage=false;
  if(shieldDuel){
    let duration=def(shieldGun.a.duration,1.5);
    let net=max(1,shieldGun.cost-regen*duration);
    let meNext=m.energy+regen*myShield,themNext=e.energy+regen*enemyShield;
    let meExtra=meNext>=shieldGun.cost?1+Math.floor((meNext-shieldGun.cost)/net):0;
    let themExtra=themNext>=shieldGun.cost?1+Math.floor((themNext-shieldGun.cost)/net):0;
    shieldDisadvantage=(myShield+meExtra*duration+.08<enemyShield+themExtra*duration)&&
      (myShield>0||enemyShield>0);
  }
}

// Physics and target prediction.
function grav(x,y,ship,time){
  let dx=wx(b.x-x),dy=wy(b.y-y),d2=dx*dx+dy*dy;
  let v=d2+soft,g=b.gm/(v*sqrt(v));
  if(ship&&d2<sq(b.r*sl.radiusMultiplier)){
    let z=sat((sl.radiusMultiplier-sqrt(d2)/b.r)/(sl.radiusMultiplier-1));
    g*=1+z*(sl.fallMultiplier-1);
  }
  let ax=dx*g,ay=dy*g;
  for(let i=0;i<V.wells.length&&i<5;i++){
    let q=V.wells[i];if(time>q.left)continue;
    dx=wx(q.x+q.vx*time-x);dy=wy(q.y+q.vy*time-y);d2=dx*dx+dy*dy;
    if(d2<q.reach*q.reach){
      v=d2+soft;g=q.gm/(v*sqrt(v));ax+=g*dx;ay+=g*dy;
    }
  }
  return {x:ax,y:ay};
}
function sling(d){return sat((sl.radiusMultiplier-d/b.r)/(sl.radiusMultiplier-1));}
function advance(s,dt,angle,burn,t,ship){
  let x=s.x,y=s.y,vx=s.vx,vy=s.vy;
  let bx=wx(b.x-x-vx*dt*.5),by=wy(b.y-y-vy*dt*.5);
  let d2=bx*bx+by*by,d=sqrt(d2),z=0;
  if(d<b.r*sl.radiusMultiplier)z=sling(d);
  if(burn>0){
    let v0=vx*vx+vy*vy;
    let push=ship.thrust*burn*dt*(1+z*(sl.thrustMultiplier-1));
    vx+=push*cos(angle);vy+=push*sin(angle);
    let limit=ship.maxSpeed*(1+z*(sl.maxSpeedMultiplier-1));
    let v2=vx*vx+vy*vy,top=max(v0,limit*limit);
    if(v2>top){let f=sqrt(top/v2);vx*=f;vy*=f;}
  }
  if(!(ship===m?ignoreGravity&&m.buff>t:enemyIgnoreGravity&&e.buff>t)){
    let v=d2+soft,g=b.gm*dt*(1+z*(sl.fallMultiplier-1))/(v*sqrt(v));
    vx+=bx*g;vy+=by*g;
    if(V.wells.length){
      for(let j=0;j<V.wells.length&&j<4;j++){
        let q=V.wells[j];if(q.left<t)continue;
        let dx=wx(q.x+q.vx*t-x),dy=wy(q.y+q.vy*t-y),r2=dx*dx+dy*dy;
        if(r2<q.reach*q.reach){
          let v=r2+soft,g=q.gm*dt/(v*sqrt(v));vx+=dx*g;vy+=dy*g;
        }
      }
    }
  }
  let v2=vx*vx+vy*vy;
  if(v2>cap*cap){let f=cap/sqrt(v2);vx*=f;vy*=f;}
  return {x:x+(s.vx+vx)*dt*.5,y:y+(s.vy+vy)*dt*.5,vx,vy};
}
function enemyPrediction(){
  if(lastEnemy&&now-lastSeen<.21&&!enemyGhost){
    let dt=max(.03,now-lastSeen),g=grav(lastEnemy.x,lastEnemy.y,true,0);
    let ax=(e.vx-lastEnemy.vx)/dt-g.x,ay=(e.vy-lastEnemy.vy)/dt-g.y;
    let a=lastEnemy.angle+norm(e.angle-lastEnemy.angle)*.55;
    let acc=max(1,e.thrust*(1+sling(distance(e,b))*(sl.thrustMultiplier-1)));
    let along=(ax*cos(a)+ay*sin(a))/acc,lat=abs(ay*cos(a)-ax*sin(a))/acc;
    let detect=clamp(along+.35*lat,0,1);
    if(len(ax,ay)>acc*2.2)detect=0;
    if(len(e.vx,e.vy)>e.maxSpeed*.98&&along>.05)detect=max(.60,detect);
    enemyBurn=enemyBurn*.18+detect*.82;
    enemyTurn=clamp(norm(e.angle-lastEnemy.angle)/dt,-e.turnRate,e.turnRate);
  }else{enemyBurn=0;enemyTurn=0;}
  enemyPath=[{x:m.x+ex,y:m.y+ey,vx:e.vx,vy:e.vy,angle:e.angle}];
  for(let i=1;i<N;i++){
    let t=T[i-1],dt=T[i]-t;
    let a=e.angle+enemyTurn*min(.24,t+dt*.5);
    let burn=enemyBurn*sat((.83-t)/.55);
    if(e.shutdown>t||enemyGhost)burn=0;
    let s=advance(enemyPath[i-1],dt,a,burn,t,e);
    s.angle=a;enemyPath.push(s);
  }
}
function targetAt(t){
  if(t<=0)return enemyPath[0];
  let i=1;while(i<N-1&&T[i]<t)i++;
  let a=enemyPath[i-1],c=enemyPath[i],q=(t-T[i-1])/(T[i]-T[i-1]);
  return {x:mix(a.x,c.x,q),y:mix(a.y,c.y,q),vx:mix(a.vx,c.vx,q),vy:mix(a.vy,c.vy,q)};
}
function chooseSide(w,ang,heading){
  if(w.sides.length===1)return w.sides[0];
  let found=w.sides[0],best=abs(norm(ang-found-heading));
  for(let i=1;i<w.sides.length&&i<12;i++){
    let d=abs(norm(ang-w.sides[i]-heading));
    if(d<best){best=d;found=w.sides[i];}
  }
  return found;
}
function muzzle(w){
  let a=w.a;
  if(a.muzzles&&a.muzzles.length){
    if(a.alternateMuzzles){
      let q=a.muzzles[w.muzzleIndex%a.muzzles.length];
      return {x:q.x,y:q.y*(w.muzzleConfidence>0?.91:.35)};
    }
    let x=0,y=0;
    for(let q of a.muzzles){x+=q.x;y+=q.y;}
    x/=a.muzzles.length;y/=a.muzzles.length;
    if(a.muzzles.length===2&&abs(a.muzzles[0].y-y)>e.r+w.r)y=a.muzzles[0].y;
    return {x,y};
  }
  let y=a.spacing&&a.count%2===0&&a.spacing*.5>e.r+w.r?a.spacing*.5:0;
  return {x:m.r+w.r+1,y};
}
function observeShots(){
  let ids={};
  for(let i=0;i<ownShots.length&&i<85;i++){
    let q=ownShots[i];ids[q.id]=true;
    if(seenShotIds[q.id])continue;
    let w=threatGun(q);
    if(!w||!w.a.muzzles||!w.a.alternateMuzzles||!lastMe)continue;
    let dx=wx(q.x-m.x),dy=wy(q.y-m.y);
    let vx=q.vx-lastMe.vx*w.inherit,vy=q.vy-lastMe.vy*w.inherit,v=len(vx,vy);
    if(v<100||len(dx,dy)>w.speed*.19+80)continue;
    let lateral=(dy*vx-dx*vy)/v,best=1e9,k=0;
    for(let j=0;j<w.a.muzzles.length;j++){
      let d=abs(w.a.muzzles[j].y-lateral);
      if(d<best){best=d;k=j;}
    }
    if(best<10){
      w.muzzleIndex=(k+1)%w.a.muzzles.length;
      w.muzzleConfidence=2;
    }
  }
  seenShotIds=ids;
}
function shotDelay(w){
  let d=step;
  if(!m.ready[w.key]&&!w.ch){
    let wait=w.next-now;
    d=wait>=-.006&&wait<w.cooldown+.035?max(step,wait):min(.07,w.cooldown*.55);
  }
  if(!w.ch&&m.energy<w.cost&&regen>0){
    let wait=(w.cost-m.energy)/regen;
    if(wait<.125)d=max(d,Math.ceil((wait-.0001)/step)*step);
  }
  return d;
}
function objectAt(target,t){
  if(!target)return targetAt(t);
  if(target.path){
    let i=1,pp=target.path;
    while(i<pp.length-1&&T[i]<t)i++;
    if(pp.length>1){
      let q=(t-T[i-1])/(T[i]-T[i-1]);
      return {x:mix(pp[i-1].x,pp[i].x,q),y:mix(pp[i-1].y,pp[i].y,q)};
    }
  }
  let z=target.obj||target;
  return {x:z.x+z.vx*t,y:z.y+z.vy*t};
}

// Solve the muzzle intercept, including inherited velocity and the world speed limit.
function solution(w,target,delay,burn){
  let a=w.a,custom=target!=null,fire=def(delay,shotDelay(w));
  let s=advance(m,fire,m.angle,burn?1:0,0,m);
  let tr=objectAt(target,fire);
  let dx=wx(tr.x-s.x),dy=wy(tr.y-s.y);
  let d=len(dx,dy),los=atan(dy,dx);
  let rr=custom?(target.obj||target).r:e.r;
  let side=chooseSide(w,los,m.angle),reach=w.actualReach;
  if(!w.bolt){
    let mid=a.sweepArc?def(a.sweepTime,.5)*.45:0;
    if(w.ch)mid=.04;
    if(a.chargeTime&&!a.firesOnRelease&&m.charging!=null)mid=m.charging;
    let startD=d;
    if(mid>0){
      let p=objectAt(target,fire+mid);
      dx=wx(p.x-s.x-s.vx*mid);dy=wy(p.y-s.y-s.vy*mid);
      los=atan(dy,dx);d=len(dx,dy);
    }
    let tol=Math.asin(min(.995,(rr+(a.look==="tendril"?(a.width||3)*.6:0))/max(1,d)));
    if(a.sweepArc)tol+=abs(a.sweepArc)*DEG*.41;
    tol=max(tol,w.tracking*.985);
    if(w.auto)tol=PI;
    let effective=reach+rr+(w.beam?m.r*.78:m.r*.45);
    if(a.spawnAt==="enemy")effective=reach;
    let ok=d<effective;
    if(a.sweepArc&&startD<effective-5&&d<effective+20)ok=true;
    return {angle:los-side,fly:mid,fire,d,dist:d,tol,ok,margin:effective-d,
      side,impact:fire+mid,x:s.x+dx,y:s.y+dy,miss:0};
  }
  let mu=muzzle(w),speed=w.speed,ix=s.vx*w.inherit,iy=s.vy*w.inherit;
  let life=w.actualLife,tmax=min(4.1,max(.45,life+.4));
  let prev=0,lo=0,hi=0,sol=null,bestMiss=1e10;
  function residual(t){
    let q=objectAt(target,fire+t);
    let x=wx(q.x-s.x),y=wy(q.y-s.y);
    if(a.gravity){
      let g=grav(s.x+x*.34,s.y+y*.34,false,t*.34);
      x-=g.x*t*t*.5;y-=g.y*t*t*.5;
    }
    let path=max(1,len(x,y)),along=(ix*x+iy*y)/path,across=(iy*x-ix*y)/path;
    let launch=along+sqrt(max(0,speed*speed-across*across));
    let k=launch>cap?cap/launch:1;
    let rx=x-ix*t*k,ry=y-iy*t*k,f=mu.x+speed*t*k;
    let angle=atan(ry,rx)-atan(mu.y,f);
    let actual=len(ix+speed*cos(angle),iy+speed*sin(angle));
    if(actual>cap||k<1){
      k=min(1,cap/max(1,actual));
      rx=x-ix*t*k;ry=y-iy*t*k;f=mu.x+speed*t*k;
      angle=atan(ry,rx)-atan(mu.y,f);
    }
    return {res:len(rx,ry)-len(f,mu.y),angle,t,path,x:q.x,y:q.y};
  }
  let interval=max(.045,tmax/20);
  for(let i=0;i<=20;i++){
    let t=min(tmax,i*interval),q=residual(t);
    if(abs(q.res)<bestMiss){sol=q;bestMiss=abs(q.res);}
    if(q.res<=0){lo=prev;hi=t;break;}
    prev=t;if(t>=tmax)break;
  }
  if(hi>0){
    for(let i=0;i<8;i++){
      let t=(lo+hi)*.5,q=residual(t);
      if(q.res>0)lo=t;else hi=t;
      sol=q;
    }
  }
  let t=sol.t,ang=sol.angle,miss=max(0,sol.res);
  if(a.homing){
    let lead=norm(ang-los);
    let perp=(s.vy*cos(los)-s.vx*sin(los))*w.inherit;
    let compensation=-Math.asin(clamp(perp/max(1,speed),-.85,.85));
    ang=los+clamp(lead*.5+compensation*.5,-1.13,1.13);
    if(miss>rr+w.r)ang=los+compensation*.86;
  }
  if(a.drift)ang=los+clamp(norm(ang-los),-.7,.7)*.65;
  side=chooseSide(w,ang,m.angle);
  let radius=rr+w.r;
  if(a.holdCharge&&m.charged!=null)
    radius+=w.r*(def(a.holdCharge.maxMultiplier,2)-1)*sat(m.charged/a.holdCharge.maxTime);
  if(a.explode&&a.explode.proximity)radius=max(radius,a.explode.proximity+rr*.5);
  if(a.flak)radius=max(radius,a.flak.radius*.74+rr);
  if(a.zone&&a.burstOnRelease)radius=max(radius,a.zone.radius*.72+rr);
  let lever=max(10,speed*t+mu.x);
  let tol=Math.asin(min(.995,radius/lever))*.96;
  if(a.jitter)tol+=a.jitter*DEG*.38;
  if(a.homing)tol=max(tol,min(.62,(a.homing.turnRate||90)*DEG*t*.33+.075));
  if(a.drift)tol=max(tol,.35);
  if(w.auto)tol=PI;
  let valid=miss<radius&&t<=life+(radius/max(speed,100))*.90;
  if(a.homing||a.drift)valid=d<reach*.94+rr&&d>m.r*.65;
  if(a.fuse&&a.explode){
    let q=residual(life);ang=q.angle;
    valid=abs(q.res)<a.explode.radius+rr;
    tol=(a.explode.radius+rr)/max(50,speed*life);t=life;
  }
  let offset=0;
  if(w.centerOffset>tol*.84)offset=w.centerOffset;
  if(a.spread>=359.9&&w.spreadStep>0)
    offset=round(norm(ang-side-m.angle)/w.spreadStep)*w.spreadStep;
  return {angle:ang-side-offset,fly:t,fire,impact:t+fire,d,dist:sol.path,side,tol,ok:valid,
    offset,margin:(life-t)*speed+radius-miss,miss,x:sol.x,y:sol.y};
}
function blocked(w,sol){
  let a=w.a,tx=wx(sol.x-m.x),ty=wy(sol.y-m.y);
  if(tx*tx+ty*ty<1)return false;
  let x=wx(b.x-m.x),y=wy(b.y-m.y);
  if(segmentDistance(x,y,-tx,-ty)<b.r+(w.p?w.r:0)-2)return true;
  if(a.pierces||a.piercesRocks||a.bounces||a.chain)return false;
  for(let i=0;i<V.rocks.length&&i<30;i++){
    let r=V.rocks[i];
    x=wx(r.x-m.x);y=wy(r.y-m.y);
    let dx=r.vx*sol.impact-tx,dy=r.vy*sol.impact-ty;
    let q=-(x*dx+y*dy)/max(.1,dx*dx+dy*dy);
    if(q>.01&&q<.98&&sq(x+dx*q)+sq(y+dy*q)<sq(r.r+(w.p?w.r:0)-1)){
      if(w.cost<=1.5&&m.energy>S.energy.max*.7&&!sol.defense)continue;
      return true;
    }
  }
  return false;
}
function threatGun(q){
  let out=null,best=1e10;
  for(let j=0;j<2;j++){
    let w=slots[j];if(!w.p)continue;
    let v=abs(q.r-w.r)+abs(q.damage-w.damage)*.4;
    if(q.homing&&(w.a.homing||w.a.drift))v-=20;
    if(v<best){best=v;out=w;}
  }
  return out;
}

// Build a time-indexed danger map. Contacts are swept, not just sampled at endpoints.
function addDanger(o,kind,weight,rad,ttl,weapon){
  let dx=wx(o.x-m.x),dy=wy(o.y-m.y);
  let x=m.x+dx,y=m.y+dy,vx=o.vx||0,vy=o.vy||0;
  let mine=o.mine,shot=kind===1,rock=kind===0,drone=kind===2;
  let a=weapon?weapon.a:{};
  let home=shot&&o.homing&&(a.homing||typeof o.homing==="object"&&o.homing);
  let prevX=x,prevY=y,stop=min(ttl,4.1),dangerId=dangerCount++;
  let gap=1e9,when=1e9,earliest=1e9,incomingAt=1e9;
  let gravOn=rock||o.gravity;
  let path=shot&&o.shootable&&!mine||drone?[{x,y}]:null;
  let mx=m.x,my=m.y,mvx=m.vx,mvy=m.vy;
  let droneRate=2;
  if(drone)for(let w of slots)if(w.a.type==="summon"&&def(w.a.drone,"fighter")===o.type)
    droneRate=def(w.a.turnRate,180)*DEG;
  for(let i=1;i<N;i++){
    let t=T[i-1],dt=T[i]-t;
    if(t>stop+.001)break;
    prevX=x;prevY=y;
    if(a.drift&&!mine){
      let ux=wx(mx+mvx*t-x),uy=wy(my+mvy*t-y);
      let f=(a.drift.acceleration||0)*dt/max(1,len(ux,uy));
      vx+=ux*f;vy+=uy*f;
      let v=len(vx,vy),limit=a.drift.maxSpeed||cap;
      if(v>limit){vx*=limit/v;vy*=limit/v;}
    }else if(home&&!mine){
      let goal=atan(wy(my+mvy*t-y),wx(mx+mvx*t-x)),old=atan(vy,vx);
      let rate=(home.turnRate||90)*DEG*dt;
      let dir=old+clamp(norm(goal-old),-rate,rate);
      let speed=min(home.maxSpeed||cap,len(vx,vy)+(home.acceleration||0)*dt);
      vx=speed*cos(dir);vy=speed*sin(dir);
    }else if(drone&&!o.returning){
      let goal=atan(my+mvy*t-y,mx+mvx*t-x),old=atan(vy,vx);
      let dir=old+clamp(norm(goal-old),-dt*droneRate,dt*droneRate);
      let speed=max(100,len(vx,vy));vx=speed*cos(dir);vy=speed*sin(dir);
    }
    if(gravOn){
      let g=grav(x,y,false,t);
      x+=(vx+g.x*dt*.5)*dt;y+=(vy+g.y*dt*.5)*dt;
      vx+=g.x*dt;vy+=g.y*dt;
    }else{x+=vx*dt;y+=vy*dt;}
    if(path)path.push({x,y});
    if(mine&&shot&&t<.16)continue;
    let rx=wx(prevX-mx-mvx*t),ry=wy(prevY-my-mvy*t);
    let ux=x-prevX-mvx*dt,uy=y-prevY-mvy*dt;
    let f=clamp(-(rx*ux+ry*uy)/max(.01,ux*ux+uy*uy),0,1);
    let d=len(rx+f*ux,ry+f*uy),r=rad;
    if(shot&&a.explode&&t+dt>=ttl-.01)r=max(r,m.r+a.explode.radius);
    let margin=d-r;
    if(margin<gap){gap=margin;when=t+f*dt;}
    if(margin<3&&incomingAt>t+f*dt)incomingAt=t+f*dt;
    if(margin<max(5,dt*dt*m.thrust*.65+3)&&earliest>t)earliest=t;
    let envelope=min(2100,(m.thrust*.58+38)*T[i]*T[i]+50+T[i]*30);
    if(margin>envelope)continue;
    let h={x:prevX,y:prevY,dx:x-prevX,dy:y-prevY,r,w:weight,kind,id:dangerId,
      mine,near:margin,uncertain:home||drone||a.drift,ttl,
      pad:r+max(22,35*T[i])+dt*(cap+len(vx,vy))};
    hazards[i].push(h);
  }
  if(rock)nearestRock=min(nearestRock,gap);
  if(gap<5&&when<2)riskNow=max(riskNow,weight/(1+when*2));
  if(earliest<urgent.time&&gap<10)urgent={time:earliest,at:incomingAt,kind,obj:o,weight,gap};
  if(incomingAt<.155&&gap<2)immediate=max(immediate,weight);
  if(shot&&!mine){
    let dd=len(dx,dy);
    if(!nearShot||dd<nearShot.d)nearShot={d:dd,obj:o,when,gap};
    if(o.shootable&&gap<max(36,when*80)&&when<2.6&&when>.065&&dd<1400){
      let score=weight/(.22+when)/(1+max(0,gap)*.015);
      if(!interceptTarget||score>interceptTarget.score)
        interceptTarget={obj:o,score,when,gap,path,id:dangerId};
    }
  }
  if(drone&&o.type!=="decoy"&&o.type!=="fighter"&&gap<45&&when<2.15&&when>.10){
    let score=weight/(.4+when)*.72;
    if(!interceptTarget||score>interceptTarget.score)
      interceptTarget={obj:o,score,when,gap,path,id:dangerId,drone:true};
  }
  if(drone&&o.type==="fighter"&&!interceptTarget&&len(dx,dy)<400&&dist>650){
    interceptTarget={obj:o,score:12,when:1.25,gap,path,id:dangerId,drone:true};
  }
}
function threats(){
  hazards=[];for(let i=0;i<N;i++)hazards.push([]);
  dangerCount=0;urgent={time:99,at:99,weight:0};immediate=0;
  interceptTarget=null;nearShot=null;nearestRock=9999;riskNow=0;
  ownShots=[];enemyShots=[];hazardWarning=99;
  let objects=[];
  for(let i=0;i<V.rocks.length&&i<45;i++){
    let r=V.rocks[i],x=wx(r.x-m.x),y=wy(r.y-m.y);
    let dvx=r.vx-m.vx,dvy=r.vy-m.vy;
    let t=clamp(-(x*dvx+y*dvy)/max(1,dvx*dvx+dvy*dvy),0,3.8);
    let d=len(x+t*dvx,y+t*dvy);
    if(d<1050||len(x,y)<1250)objects.push({o:r,k:0,w:155,r:r.r+m.r+2,ttl:4.1,score:d+t*70});
  }
  for(let i=0;i<V.shots.length&&i<150;i++){
    let q=V.shots[i];
    if(q.mine)ownShots.push(q);else enemyShots.push(q);
    let w=threatGun(q),a=w?w.a:{},radius=q.r+m.r;
    if(a.triggerRadius)radius=max(radius,a.triggerRadius+m.r*.5);
    if(a.explode&&a.explode.proximity)radius=max(radius,a.explode.proximity+m.r*.5);
    if(q.mine&&!(a.explode&&a.explode.hurtsOwner)){
      if(a.returns||a.orbit||a.triggerRadius||a.tether)continue;
      if(len(q.vx,q.vy)>100)continue;
    }
    let x=wx(q.x-m.x),y=wy(q.y-m.y),vx=q.vx-m.vx,vy=q.vy-m.vy;
    let ttl=q.left==null?4.1:q.left;
    let t=clamp(-(x*vx+y*vy)/max(1,vx*vx+vy*vy),0,min(ttl,3.5));
    let d=len(x+t*vx,y+t*vy);
    if(d>950&&!q.homing&&!a.drift&&len(x,y)>1000)continue;
    if(!q.homing&&!a.drift&&d>150+230*t*t&&t<.6&&len(x,y)>260)continue;
    let damage=max(1,q.damage||0,a.explode?a.explode.damage||0:0);
    let wt=(36+damage*53)*(damage>=m.crew?3.3:1);
    if(a.status)wt+=100;
    if(q.mine)wt*=.55;
    objects.push({o:q,k:1,w:wt,r:radius,ttl,weapon:w,score:d+t*55-(q.homing?190:0)-damage*8});
  }
  for(let i=0;i<V.drones.length&&i<45;i++){
    let q=V.drones[i];if(q.mine||q.on||q.returning||q.type==="decoy")continue;
    let d=distance(q,m);
    if(d<1050)objects.push({o:q,k:2,w:q.type==="fighter"?22:q.type==="leech"?245:165,
      r:q.r+m.r+2,ttl:q.left||3,score:d*.65-40});
  }
  for(let i=0;i<V.zones.length&&i<22;i++){
    let q=V.zones[i];if(q.mine)continue;
    objects.push({o:q,k:3,w:135,r:m.r+q.r,ttl:q.left,score:distance(q,m)-q.r-100});
  }
  for(let i=0;i<V.wells.length&&i<10;i++){
    let q=V.wells[i];
    if(q.r>0)objects.push({o:q,k:4,w:4200,r:m.r+q.r+12,ttl:q.left,score:distance(q,m)-350});
  }
  objects.sort((a,c)=>a.score-c.score);
  for(let i=0;i<objects.length&&i<16;i++){
    let q=objects[i];addDanger(q.o,q.k,q.w,q.r,q.ttl,q.weapon);
  }
  hazardWork=0;
  for(let i=1;i<N;i++){
    if(hazards[i].length>9){
      hazards[i].sort((a,c)=>(a.near-a.w*.1)-(c.near-c.w*.1));hazards[i].length=9;
    }
    hazardWork+=hazards[i].length;
  }
  wallList=[];
  for(let i=0;i<V.walls.length&&i<130;i++){
    let q=V.walls[i];if(q.mine)continue;
    let dx=wx(q.x-m.x),dy=wy(q.y-m.y);
    let d=segmentDistance(dx,dy,-m.vx*1.4,-m.vy*1.4);
    if(d<650)wallList.push({q,d});
  }
  wallList.sort((a,c)=>a.d-c.d);
  if(wallList.length>9)wallList.length=9;
  for(let h of V.hazards){
    if(h.type!=="flare")continue;
    let f=M.flares;
    let t=(h.phase==="warning"?h.left:0)+(bodyDist-(h.front||0))/f.speed;
    let a=atan(wy(m.y+m.vy*t-b.y),wx(m.x+m.vx*t-b.x));
    if(t>-.1&&abs(norm(a-h.angle))<f.spreadDegrees*DEG*.5+.04&&bodyDist<f.reach+120)
      hazardWarning=min(hazardWarning,max(0,t));
  }
  pointReserve=0;
  if(pointGun&&nearShot&&(nearShot.obj.homing||urgent.time<.7||nearShot.obj.damage>=3))
    pointReserve=pointGun.cost;
  enemyDefense=!!(pointGun&&pointGun.cost<=e.energy+regen*.4);
}
function selectPower(){
  let best=null,val=0;
  for(let i=0;i<V.powerUps.length&&i<12;i++){
    let p=V.powerUps[i],d=distance(m,p),ed=distance(e,p),eta=d/max(140,m.maxSpeed*.8);
    if(p.left<eta*.6||p.arriving>eta+2.6)continue;
    let v=1,name=(p.name||"").toLowerCase();
    if(name.indexOf("crew")>=0||name.indexOf("repair")>=0||name.indexOf("health")>=0)
      v=m.crew<S.crew?.7+2.5*(1-m.crew/S.crew):.03;
    if(name.indexOf("energy")>=0||name.indexOf("battery")>=0)
      v=m.energy<S.energy.max*.8?1.45:.13;
    if(ed+330<d&&ed>50)v*=.38;
    v*=sat((2000-d)/1300);if(d<200)v+=.4;
    if(v>val){val=v;best={p,v,d};}
  }
  return best;
}
function fastAim(w,x,y,vx,vy,p,heading){
  let dx=wx(p.x-x),dy=wy(p.y-y),d=max(.5,sqrt(dx*dx+dy*dy));
  let u=dx/d,v=dy/d,a=atan(dy,dx),direct=a,flight=0;
  if(w.bolt){
    let ix=vx*w.inherit,iy=vy*w.inherit;
    let ip=ix*u+iy*v,ic=iy*u-ix*v,tc=p.vy*u-p.vx*v,tp=p.vx*u+p.vy*v;
    let speed=w.speed,k=min(1,cap/max(1,ip+sqrt(max(0,speed*speed-ic*ic))));
    let s=clamp((tc/k-ic)/speed,-.985,.985),lead=Math.asin(s);
    let rate=k*(ip+speed*sqrt(max(0,1-s*s)))-tp;
    flight=max(0,d-m.r-w.r)/max(65,rate);
    if(w.a.homing||w.a.drift){
      lead*=.65;
      flight=d/max(100,w.a.homing?w.a.homing.maxSpeed||speed:speed);
    }
    a+=lead;
    if(w.centerOffset>(e.r+w.r)/max(50,d))a-=w.centerOffset;
  }
  let side=w.sides.length===1?w.sides[0]:chooseSide(w,a,heading);
  return {angle:a-side,d,dx,dy,u,v,direct,flight};
}
function chainSolution(w,sol){
  let a=w.a;
  if(!a.chain||!w.beam||sol.ok||enemyGhost)return sol;
  let maxLeap=a.chain.range||0;
  if(dist>w.actualReach+maxLeap+160)return sol;
  let best=null,val=-1e9;
  function tryObject(q){
    let d=distance(m,q),de=distance(e,q);
    if(d>w.actualReach+q.r+m.r*.65||de>maxLeap+q.r+e.r-5)return;
    let angle=atan(wy(q.y-m.y),wx(q.x-m.x)),err=abs(norm(angle-m.angle));
    let score=-de*.005-err;
    if(score>val){best=q;val=score;}
  }
  for(let i=0;i<V.rocks.length&&i<25;i++)tryObject(V.rocks[i]);
  for(let i=0;i<enemyShots.length&&i<18;i++)tryObject(enemyShots[i]);
  for(let i=0;i<V.drones.length&&i<15;i++)if(!V.drones[i].mine)tryObject(V.drones[i]);
  if(best){
    let q=solution(w,best);q.target=best;q.chain=true;
    return q;
  }
  return sol;
}
function chooseGun(){
  let top=-1e9;activeGun=null;focus=null;sols=[];defending=false;
  for(let j=0;j<2;j++){
    let w=slots[j],a=w.a;
    if(!w.offensive){sols.push(null);continue;}
    let sol=chainSolution(w,solution(w,null));sols.push(sol);
    let err=abs(norm(sol.angle-m.angle)),range=w.actualReach;
    let v=10+min(3,w.damage*.45);
    if(j===0)v+=5;
    if(sol.ok)v+=9;
    if(w.auto)v-=9;
    if(a.homing||a.drift)v-=4;
    if(w.ch)v+=2;
    if(a.type==="blink")v-=4;
    if(a.spawnAt==="enemy")v-=6;
    if(a.triggerRadius||w.speed<25)v-=8;
    if(a.status&&a.status.kind==="shutdown"&&e.shutdown<.18)v+=5;
    if(a.crewStolen)v+=2;
    if(m.energy+regen*.6<w.cost)v-=8;
    if(!w.auto)v-=err*2;
    if(dist>range)v-=min(8,(dist-range)/180);
    if(m.charged!=null&&a.holdCharge)v+=22;
    if(m.charging!=null&&a.chargeTime)v+=22;
    if(a.burstOnRelease&&w.held)v-=4;
    if(v>top){top=v;activeGun=w;focus=sol;}
  }
  if(!activeGun){
    activeGun=slots[0];focus={angle:bearing,tol:.1,ok:false,fire:step,fly:0,impact:step};
  }
  let danger=interceptTarget;
  if(danger&&myShield<danger.when-.02){
    for(let j=0;j<2;j++){
      let w=slots[j],a=w.a;
      if(!w.offensive||w.auto||a.homing||a.drift||a.holdCharge||
        a.chargeTime||m.energy+regen*.16<w.cost||!(w.beam||w.ch||w.bolt&&w.speed>250))continue;
      if(a.burstOnRelease&&(!danger.drone||w.held))continue;
      if(danger.drone&&dist<350&&focus.ok&&e.crew<=activeGun.damage*2)continue;
      if(danger.obj.damage<2&&focus.ok&&e.crew<=activeGun.damage)continue;
      if(danger.drone&&danger.obj.type==="fighter"&&w.cost>S.energy.max*.30)continue;
      let q=solution(w,danger);
      let turn=abs(norm(q.angle-m.angle))/max(.1,m.turnRate);
      let valuable=danger.drone?danger.obj.type==="leech"||danger.obj.type==="boarder"||!focus.ok:
        danger.obj.damage>=2||danger.obj.damage>=m.crew||!focus.ok;
      if((q.ok||q.margin>-120)&&turn+q.fly<danger.when+.19&&valuable){
        q.defense=true;q.target=danger;
        activeGun=w;focus=q;sols[j]=q;defending=true;break;
      }
    }
  }
  let w=activeGun,a=w.a,baseRange=w.actualReach;
  instantGun=w.beam||w.ch&&a.damagePerSecond>0;
  if(!w.offensive){
    baseRange=600;
    for(let q of slots){
      if(q.a.type==="summon")baseRange=850;
      if(q.a.ramDamage)baseRange=50;
      if(q.a.trail)baseRange=175;
    }
  }
  wantRange=clamp(baseRange*(w.p?(a.homing?.46:.53):.73),m.r+e.r+25,680);
  if(w.bolt&&!a.homing)wantRange=min(wantRange,w.speed*.52+55);
  if(a.burstOnRelease&&a.burst)wantRange=min(wantRange,330);
  if(a.orbit)wantRange=a.orbit.strikeRange*.75;
  if(a.spawnAt==="enemy")wantRange=baseRange*.72;
  if(w.auto)wantRange=max(100,wantRange);
  if(a.triggerRadius&&!a.drift)wantRange=max(m.r+e.r+10,min(175,a.triggerRadius*.9));
  if(pointGun&&pointGun.beam&&w.p&&(a.homing||a.shootable||a.drift))
    wantRange=min(wantRange,max(95,pointGun.actualReach*.7));
  canAttack=focus.ok&&!enemyGhost&&enemyShield<focus.impact+.008;
  aimNow=focus.angle;
  if(w.offensive&&!w.auto&&dist<max(1150,baseRange*1.45)||defending){
    let nextTime=.106;
    if(w.ch)nextTime=.065;
    if(w.next>now+.102&&w.next<now+.205)nextTime=w.next-now;
    let future=solution(w,focus.target||null,nextTime,lastCommand.thrust);
    let change=norm(future.angle-focus.angle);
    if(abs(change)<1.03&&focus.fire<.095)aimNow=focus.angle+change;
  }
  if(a.salvo&&a.salvo.turn&&now-w.salvoStart>=0){
    let n=Math.ceil((now-w.salvoStart)/max(.01,a.salvo.interval));
    if(n>0&&n<a.salvo.count)aimNow-=a.salvo.turn*DEG*n;
  }
  pilotRange=w.actualReach;pilotLife=w.actualLife;pilotAuto=w.auto;
  pilotIsBolt=w.bolt&&!a.homing&&!a.drift;
  combatMargin=(m.crew-e.crew)/max(1,S.crew)+energyAdv*.5;
  if(myShield>.2)combatMargin+=.16;
  if(enemyShield>.2)combatMargin-=.16;
  avoidTrade=combatMargin<-.13||m.crew<=w.damage&&e.crew>w.damage;
  seekTrade=combatMargin>.13||e.crew<=w.damage&&m.crew>w.damage;
  if(dist<pilotRange+e.r+100&&firstContact<0)firstContact=now;
  if(shieldDuel&&dist<pilotRange+e.r+m.r+10&&enemyShield<.03){
    if(now-openLast>.15)firstOpen=now;
    openLast=now;
  }
}

// Safety cost for a simulated trajectory segment.
function environmentCost(s,prev,t,dt,i,seen,interception){
  let x=s.x,y=s.y,bx=wx(x-b.x),by=wy(y-b.y);
  let d=sqrt(bx*bx+by*by),bodyR=b.r+m.r,clearance=d-bodyR;
  let cost=0,discount=1/(1+t*.60),r0=bodyR+max(115,b.r*1.94);
  if(d<r0+340){
    let speedIn=-(bx*s.vx+by*s.vy)/max(1,d);
    let buffer=r0+min(230,max(0,speedIn)*.48),deep=max(0,buffer-d);
    cost+=weights[i]*(deep*deep*.00122+max(0,buffer+160-d)*.024);
    if(clearance<85)cost+=discount*sq((85-clearance)/24)*16;
    if(clearance<7)cost+=discount*(myShield>t?1500:9000);
    if(d<r0&&speedIn>0)cost+=weights[i]*speedIn*.069;
    if(i===N-1&&speedIn>0)cost+=sq(max(0,r0+speedIn*.8-d)/60)*2;
  }
  let hs=hazards[i],sx=x-prev.x,sy=y-prev.y;
  for(let j=0;j<hs.length;j++){
    let h=hs[j],rx=h.x-prev.x,ry=h.y-prev.y;
    if(rx>W*.5)rx-=W;else if(rx< -W*.5)rx+=W;
    if(ry>H*.5)ry-=H;else if(ry< -H*.5)ry+=H;
    if(rx>h.pad||rx< -h.pad||ry>h.pad||ry< -h.pad)continue;
    let dx=h.dx-sx,dy=h.dy-sy,z=dx*dx+dy*dy;
    let f=z>.001?-(rx*dx+ry*dy)/z:0;
    if(f<0)f=0;else if(f>1)f=1;
    rx+=f*dx;ry+=f*dy;
    let d2=rx*rx+ry*ry;
    let extra=h.kind===0?12+t*10:h.uncertain?5+t*14:3+t*3;
    let pad=extra+max(11,14*t);
    if(d2>(h.r+pad)*(h.r+pad))continue;
    let gap=sqrt(d2)-h.r,contact=t-dt+dt*f;
    if(contact>h.ttl+.025)continue;
    let val=0;
    if(gap<0)val=1+min(.15,-gap/max(10,h.r)*.17);
    else if(gap<extra)val=.05+.35*sq(1-gap/extra);
    else val=.05*sq(1-(gap-extra)/(pad-extra));
    val*=h.w/(1+contact*.75);
    if(myShield>contact+.012&&h.kind!==4)val*=.02;
    if(h.kind===2&&t>.8)val*=.55;
    if(interception&&interceptTarget&&h.id===interceptTarget.id&&contact>focus.fly+.025)val*=.21;
    if(val>(seen[h.id]||0)){cost+=val-(seen[h.id]||0);seen[h.id]=val;}
  }
  if(V.hazards.length){
    for(let h of V.hazards){
      if(h.type==="flare"){
        let f=M.flares,front=h.phase==="warning"?(t-h.left)*f.speed:h.front+t*f.speed;
        if(front<0||d>f.reach+m.r||myShield>t)continue;
        if(abs(norm(atan(by,bx)-h.angle))<f.spreadDegrees*DEG*.5+m.r/max(d,1)&&
          d<front+m.r&&d>front-f.thickness-m.r-f.speed*dt)cost+=115*discount;
      }else{
        let j=M.jets,elapsed=h.phase==="warning"?t-h.left:t;
        if(elapsed<0||d>j.reach||h.phase==="firing"&&t>h.left)continue;
        let ang=h.angle+elapsed*j.precessionDegreesPerSecond*DEG;
        if(abs(bx*sin(ang)-by*cos(ang))<j.width*.5+m.r)cost+=weights[i]*26;
      }
    }
  }
  for(let j=0;j<wallList.length;j++){
    let q=wallList[j].q;if(q.left<t)continue;
    let rx=wx(q.x-x),ry=wy(q.y-y);
    if(abs(rx)>m.r+abs(q.dx)+50||abs(ry)>m.r+abs(q.dy)+50)continue;
    let gap=segmentDistance(rx,ry,q.dx,q.dy)-m.r;
    if(gap<8)cost+=(gap<0?145:16)*discount;
  }
  return cost;
}

// Receding horizon control: compare burn, turn, coast, pursuit and firing policies.
function evaluate(heading,duration,policy,firstBurn,forcedTurn,tag){
  if(planCount>=maxPlans)return;
  planCount++;
  let w=activeGun,a=w.a,s={x:m.x,y:m.y,vx:m.vx,vy:m.vy};
  let angle=m.angle,score=0,loss=0,turn0=0,burn0=false,seen=[];
  let desired=aimNow,reached=false,speed=max(1,m.maxSpeed);
  let sumThreat=0,range=pilotRange,burstDamage=w.damage*(a.count||1);
  let aggress=clamp(1+energyAdv*.36+(m.crew-e.crew)/S.crew*.14,.55,1.35);
  let antiRam=false,ram=false;
  for(let q of slots)if(q.a.ramDamage){antiRam=e.buff>0;ram=m.buff>0;}
  let apertureBase=e.r+(w.p?w.r:0),sweep=abs(a.sweepArc||0)*DEG*.37;
  let protection=defending&&duration===0;
  let initialOffset=abs(norm(aimNow-angle));
  let beamRange=range+e.r+(w.beam?m.r*.7:m.r*.35);
  let ownOpportunity=0,enemyOpportunity=0;
  let nearBeam=instantGun&&!pilotAuto&&!enemyGhost;
  let myPayTime=max(0,(w.cost-m.energy)/max(.1,regen));
  let theirPayTime=max(0,(w.cost-e.energy)/max(.1,regen));
  let reorganize=nearBeam&&now<M.seconds-12&&
    (shieldDisadvantage&&myShield>.26||avoidTrade&&m.energy<S.energy.max*.23&&
      m.crew+1<e.crew&&e.energy<S.energy.max*.34);
  for(let i=1;i<N;i++){
    let t=T[i],old=T[i-1],dt=t-old,before=s,planned=old<duration-.001;
    let target=planned?heading:desired,turn=norm(target-angle);
    if(i===1&&forcedTurn!=null)turn=forcedTurn;
    let maxTurn=m.turnRate*dt;
    if(m.frozen>old||m.shutdown>old)maxTurn=0;
    let rot=clamp(turn,-maxTurn,maxTurn);
    let mid=angle+rot*(abs(rot)<maxTurn*.8?.83:.54);
    let burn;
    if(planned)burn=policy!==3||abs(turn)<1.12;
    else if(policy===0)burn=false;
    else if(policy===1)burn=true;
    else{
      let ep=enemyPath[i-1];
      let dx=wx(ep.x-s.x),dy=wy(ep.y-s.y),d=max(1,sqrt(dx*dx+dy*dy));
      let lead=clamp(d/(speed+90),.48,2);
      let c=clamp((d-wantRange)/lead,-speed,speed)/d;
      burn=(dx*c+ep.vx-s.vx)*cos(mid)+(dy*c+ep.vy-s.vy)*sin(mid)>18;
    }
    if(i===1&&firstBurn!=null)burn=firstBurn;
    if(m.shutdown>old)burn=false;
    if(i===1){turn0=turn;burn0=burn;}
    angle+=rot;
    s=advance(before,dt,mid,burn?1:0,old,m);
    let environmental=environmentCost(s,before,t,dt,i,seen,protection);
    loss+=environmental;score-=environmental;
    if(loss>2200&&bestScore>-1000)break;
    if(aftermath&&!defending){
      desired=atan(-s.vy,-s.vx);
      score-=weights[i]*len(s.vx,s.vy)*.008;
      continue;
    }
    let p=enemyPath[i],aim=fastAim(w,s.x,s.y,s.vx,s.vy,p,angle);
    let d=aim.d,error=abs(norm(aim.angle-angle));
    desired=aim.angle;
    let ux=aim.u,uy=aim.v,rx=p.vx-s.vx,ry=p.vy-s.vy;
    let radial=rx*ux+ry*uy,lateral=ry*ux-rx*uy;
    if(nearBeam&&i<N-1){
      let ahead=T[i+1]-t;
      desired+=clamp(atan(lateral*ahead,d+radial*ahead),-.87,.87);
    }
    if(defending&&t<min(.42,interceptTarget.when*.55))desired=aimNow;
    let myInv=myShield>t+.015,hisInv=enemyShield>t+aim.flight+.012;
    let canPay=m.energy+regen*t>=w.cost-.01,hisPay=e.energy+regen*t>=w.cost-.01;
    let ideal=wantRange;
    if(hisInv&&!myInv)ideal*=1.30;
    if(!canPay&&hisPay)ideal*=1.28;
    if(reorganize)ideal=max(ideal,beamRange+100);
    let attraction=-max(0,d-ideal)*.039-max(0,ideal-d)*.013;
    if(d<ideal*.36)attraction-=(ideal*.36-d)*.056;
    if(d>range+50&&range>0)attraction-=min(32,(d-range)*.007);
    let rangeQuality=pilotIsBolt?sat((pilotLife+.115-aim.flight)/.25):sat((beamRange+43-d)/85);
    let aperture=max(.028,apertureBase/max(48,d))+sweep;
    if(w.tracking)aperture=max(aperture,w.tracking);
    if(a.homing)aperture=max(aperture,.32);
    let off=max(0,error-aperture*.65);
    let facing=pilotAuto?1:1/(1+off*off*16);
    let exact=pilotAuto?1:1/(1+off*off*175);
    let fireQuality=rangeQuality*(.42*facing+.58*exact);
    if(pilotIsBolt&&aim.flight>.26)fireQuality/=1+.49*sq(aim.flight-.26);
    if(hisInv)fireQuality*=.025;
    if(!canPay)fireQuality*=.15;
    if(!w.offensive||enemyGhost)fireQuality=0;
    if(pilotAuto&&pilotIsBolt)fireQuality/=1+sq(lateral*aim.flight/max(10,apertureBase))*.4;
    let attack=(34*aggress+min(13,burstDamage*1.3))*fireQuality;
    if(w.offensive)attack+=(.65+rangeQuality*3.4)*facing;
    if(!pilotAuto&&d<range+340)attack-=min(2.6,error)*sat((range+340-d)/440)*1.9;
    if(defending&&t<.48)attack+=48/(1+sq(norm(aimNow-angle)/.17));
    let theirAngle=aim.direct+PI;
    if(w.bolt&&!pilotAuto){
      let transverse=(s.vy-p.vy*w.inherit)*(-ux)-(s.vx-p.vx*w.inherit)*(-uy);
      theirAngle+=Math.asin(clamp(transverse/w.speed,-.94,.94));
    }
    let side=w.sides.length===1?w.sides[0]:chooseSide(w,theirAngle,e.angle);
    let theirErr=abs(norm(theirAngle-e.angle-side));
    let reachTurn=e.turnRate*max(0,t-.055)*.74;
    let theirOff=max(0,theirErr-reachTurn-aperture);
    let theirFacing=pilotAuto?1:1/(1+theirOff*theirOff*10);
    let theirRange=pilotIsBolt?sat((range+45-radial*min(pilotLife,1.1)-d)/max(90,range*.3)):
      sat((beamRange+45-d)/90);
    let theirThreat=theirFacing*theirRange;
    if(e.shutdown>t||myInv)theirThreat*=.02;
    if(!hisPay)theirThreat*=.2;
    if(enemyGhost)theirThreat*=.15;
    let threatened=(15+max(0,-energyAdv)*17)*theirThreat;
    if(hisInv&&!myInv)threatened*=1.75;
    if(!canPay&&hisPay)threatened*=1.4;
    if(pilotIsBolt)threatened*=1-.23*sat(abs(lateral)/max(150,speed));
    if(myInv&&!hisInv)attack*=1.25;
    if(w.ch&&m.channelling&&t<.45)attack*=1.19;
    if(nearBeam){
      let rangeGap=d-beamRange;
      let arrival=rangeGap>0?rangeGap/max(60,-radial):0;
      let prep=sat((1.8-arrival)*.77)*sat((beamRange+520-d)/440);
      let turnDebt=max(0,error-m.turnRate*.67*arrival-aperture);
      if(enemyShield<t+.38&&canPay){
        attack+=prep*(6*facing-min(2.4,turnDebt)*8);
        if(t<.6&&arrival<.7)attack-=prep*turnDebt*6;
      }
      if(d<beamRange+140){
        let exposure=theirThreat*(1-fireQuality);
        threatened+=exposure*(avoidTrade?26:17);
        if(avoidTrade)threatened+=theirThreat*6;
        if(seekTrade)attack+=fireQuality*5;
        if(d<beamRange&&t<1.05){
          if(fireQuality>.6&&ownOpportunity===0){score+=5.5/(.35+t);ownOpportunity=t;}
          if(theirThreat>.62&&enemyOpportunity===0){score-=5.0/(.35+t);enemyOpportunity=t;}
        }
        if(w.ch&&m.energy<def(a.drainPerSecond,5)*.35&&e.energy>m.energy+5)
          threatened+=theirThreat*12;
        if(abs(lateral)>80&&d>m.r+e.r+55){
          let rate=abs(lateral)/max(d,60);
          if(rate<m.turnRate*.94)attraction+=min(4,rate*2.7);
          else if(d<ideal*.8)attraction-=min(15,(rate-m.turnRate*.94)*6);
        }
        if(d<beamRange*.66&&radial< -180)attraction-=min(16,(-radial-180)*.048);
        if(myInv&&hisInv&&t<min(myShield,enemyShield)-.22){
          attack+=5*facing;
          if(myShield+.15<enemyShield)attraction+=max(0,radial)*.016;
        }
        if(w.beam&&myPayTime<1.6&&abs(t-myPayTime)<.18)attack+=fireQuality*9;
        if(w.beam&&theirPayTime<1.6&&abs(t-theirPayTime)<.18)threatened+=theirThreat*8;
        if(reorganize){
          attraction-=max(0,beamRange+70-d)*.031;
          if(t>.35)attraction+=clamp(radial,-180,200)*.021;
          if(t>myShield&&!myInv)threatened+=theirThreat*11;
        }
      }
    }
    if(d<m.r+e.r+29){
      let gap=d-m.r-e.r;
      if(ram&&m.buff>t&&e.buff<t)attack+=75;
      else threatened+=(gap<0?86:20)*(antiRam?4:1);
    }
    if(i===1&&!pilotAuto&&(canAttack||defending)){
      let err=abs(norm(angle-aimNow));
      attack+=15/(1+sq(err/.05));
      if(err>initialOffset+.08)attack-=11;
    }
    if(d>ideal+105&&t>1){
      let desiredClosing=min(speed*.85,(d-ideal)*.52);
      attraction-=min(380,max(0,radial+desiredClosing))*.012;
      attraction-=max(0,abs(lateral)-speed*.86)*.005;
    }
    if(powerTarget){
      let pp=powerTarget.p,dp=len(wx(pp.x+pp.vx*t-s.x),wy(pp.y+pp.vy*t-s.y)),val=powerTarget.v;
      if(!reached&&dp<pp.r+m.r+4&&pp.arriving<=t){score+=val*32/(1+t*.25);reached=true;}
      if(!reached)attraction+=val*(max(0,550-dp)*.027+clamp((powerTarget.d-dp)*.019,-10,12));
    }
    score+=weights[i]*(attraction+attack-threatened);
    sumThreat+=weights[i]*threatened;
    if(i===N-1){
      score+=attraction*.40;
      if(d>ideal+180)score-=max(-300,radial)*.013;
    }
  }
  if(tag==="aim"&&!pilotAuto)score+=.24;
  if(score>bestScore){
    bestScore=score;best={turn:turn0,thrust:burn0,score,loss,heading,duration,policy,tag,threat:sumThreat};
  }
}
function fly(){
  bestScore=-1e20;best=null;planCount=0;
  let extra=V.hazards.length*380+V.wells.length*280+wallList.length*210;
  if(powerTarget)extra+=320;
  if(instantGun)extra+=560;
  let prep=min(42000,V.shots.length*110+dangerCount*630+V.drones.length*60);
  maxPlans=clamp(Math.floor((136000-prep)/(3880+hazardWork*22+extra)),10,30);
  let h=aimNow,v=len(m.vx,m.vy),r=m.turnRate;
  evaluate(h,0,2,null,null,"aim");
  evaluate(h,0,0,null,null,"aim");
  evaluate(h,0,1,null,null,"aim");
  let t=clamp(dist/(m.maxSpeed*.9+80),.4,2.9);
  let course=atan(ey+(e.vy-m.vy)*t,ex+(e.vx-m.vx)*t);
  let away=atan(wy(m.y-b.y),wx(m.x-b.x)),brake=atan(-m.vy,-m.vx);
  let dur=clamp((dist-wantRange)/max(100,m.maxSpeed)+.25,.45,2.2);
  evaluate(course,dur,2,null,null,"seek");
  evaluate(brake,clamp(v/max(80,m.thrust),.5,1.75),2,null,null,"brake");
  evaluate(away,1.8,2,null,null,"out");
  if(bodyDist<b.r*5.8||best.loss>6){
    evaluate(away+1.12,1.8,2,null,null,"tangent");
    evaluate(away-1.12,1.8,2,null,null,"tangent");
  }
  if(riskNow>12||bodyDist<b.r*4.8||best.loss>12){
    evaluate(m.angle+1.55,1.08,1,true,null,"evade");
    evaluate(m.angle-1.55,1.08,1,true,null,"evade");
    evaluate(m.angle,.8,2,true,null,"escape");
  }
  if(instantGun&&dist<pilotRange+680&&planCount<maxPlans-5){
    let sign=sideVel>=0?-1:1;
    evaluate(bearing+sign*1.45,.65,2,null,null,"flank");
    evaluate(bearing-sign*1.45,.65,2,null,null,"flank");
    if(closing< -130||shieldDisadvantage)evaluate(bearing+PI,.78,3,null,null,"check");
  }
  if(powerTarget){
    let p=powerTarget.p,tp=clamp(powerTarget.d/max(m.maxSpeed,100),.3,2.1);
    let pa=atan(wy(p.y-m.y)+(p.vy-m.vy)*tp,wx(p.x-m.x)+(p.vx-m.vx)*tp);
    evaluate(pa,clamp(tp,.5,2.4),2,null,null,"pickup");
  }
  let remaining=maxPlans-planCount-3;
  let count=min(10,max(3,Math.floor(remaining*.65)));
  for(let j=0;j<count&&planCount<maxPlans-3;j++){
    let a=bearing+TAU*j/count,d=abs(norm(a-m.angle))/max(.3,r);
    evaluate(a,clamp(.6+d*.65,.6,1.7),2,null,null,"burn");
  }
  let longCount=maxPlans-planCount-3;
  for(let j=0;j<longCount;j++){
    let a=bearing+TAU*(j+.3)/longCount,d=abs(norm(a-m.angle))/max(.3,r);
    evaluate(a,clamp(1.65+d*.55,1.7,3),3,null,null,"long");
  }
  let q=best;
  evaluate(q.heading,q.duration,q.policy,!q.thrust,null,"fine");
  evaluate(q.heading,q.duration,q.policy,q.thrust,norm(aimNow-m.angle),"fineaim");
  evaluate(q.heading,q.duration,q.policy,q.thrust,0,"straight");
  let cmd={turn:best.turn,thrust:best.thrust};
  if(!activeGun.auto&&activeGun.offensive&&(canAttack||defending||!aftermath&&dist<pilotRange+180)){
    let tr=clamp(cmd.turn,-m.turnRate*.1,m.turnRate*.1);
    let target=norm(aimNow-m.angle);
    if(abs(norm(tr-target))<.075||best.tag==="aim"||best.tag==="fineaim"){
      if(best.loss<36||abs(norm(tr-target))<.05)cmd.turn=target;
    }
    if(instantGun&&canAttack&&!defending&&best.loss<15&&
       abs(target)<m.turnRate*.17+focus.tol&&m.energy+regen*.12>=activeGun.cost){
      cmd.turn=target;
    }
    if(canAttack&&focus.fire<.101&&!activeGun.ch&&!activeGun.a.sweepArc){
      let a=norm(focus.angle-m.angle);
      let canTurn=m.turnRate*focus.fire;
      if(abs(a)<=canTurn+focus.tol*.95&&abs(target)<m.turnRate*.18+focus.tol){
        let actual=clamp(cmd.turn,-canTurn,canTurn);
        if(abs(norm(actual-a))>focus.tol*.96&&best.loss<25)cmd.turn=a;
      }
    }
  }
  return cmd;
}

// Defensive timing and weapon operation.
function enemyCanHit(t){
  if(enemyGhost||e.shutdown>t||e.frozen>t&&abs(norm(bearing+PI-e.angle))>.5)return false;
  for(let w of slots){
    if(!w.offensive||e.energy+regen*t<w.cost)continue;
    let a=w.a,q=fastAim(w,e.x,e.y,e.vx,e.vy,m,e.angle);
    let d=q.d+closing*t;
    if(d>w.actualReach+m.r+e.r*.85+4)continue;
    if(w.bolt&&q.flight>t+.075)continue;
    if(a.chargeTime&&e.charging==null&&a.chargeTime>t+.03)continue;
    if(e.charging!=null&&e.charging>t+.02)continue;
    let arc=(m.r+w.r)/max(20,d)+.022+e.turnRate*t;
    if(a.sweepArc)arc+=abs(a.sweepArc)*DEG*.5;
    if(w.tracking)arc+=w.tracking;
    if(w.auto||abs(norm(q.angle-e.angle))<arc)return true;
  }
  return false;
}
function bodyEmergency(t){
  let x=wx(m.x-b.x),y=wy(m.y-b.y);
  return segmentDistance(x,y,m.vx*t,m.vy*t)<b.r+m.r+12;
}
function safeLanding(x,y,vx,vy){
  let dx=wx(x-b.x),dy=wy(y-b.y);
  if(len(dx,dy)<b.r+m.r+145)return false;
  if(segmentDistance(dx,dy,vx*.72,vy*.72)<b.r+m.r+100)return false;
  for(let i=0;i<V.rocks.length&&i<40;i++){
    let q=V.rocks[i],rx=wx(q.x-x),ry=wy(q.y-y);
    if(segmentDistance(rx,ry,(q.vx-vx)*.4,(q.vy-vy)*.4)<m.r+q.r+7)return false;
  }
  for(let q of V.wells)if(len(wx(x-q.x),wy(y-q.y))<m.r+q.r+65)return false;
  return true;
}
function recoilSafe(w,sol){
  let a=w.a;
  if(!a.mass||!a.recoil||bodyDist>b.r+1100)return true;
  let kick=a.mass*a.recoil*w.speed*(a.count||1)/max(1,S.mass);
  let ang=sol.angle+sol.side;
  let vx=m.vx-kick*cos(ang),vy=m.vy-kick*sin(ang);
  let x=wx(m.x-b.x),y=wy(m.y-b.y);
  let d=segmentDistance(x,y,vx*.95,vy*.95);
  if(d>b.r+m.r+80)return true;
  return d>segmentDistance(x,y,m.vx*.95,m.vy*.95)+12;
}
function burstControl(w){
  let a=w.a;
  if(!w.held)return null;
  let q=null,score=1e10;
  for(let z of ownShots){
    if(z.id===w.burstId){q=z;break;}
    let v=abs(z.r-w.r)*12+abs(z.damage-w.damage)*3;
    if(z.left!=null)v+=abs(z.left-(w.actualLife-(now-w.burstSince)))*6;
    if(v<score){score=v;q=z;}
  }
  if(q&&(score<25||q.id===w.burstId)){
    w.burstId=q.id;
    let target=e;
    if(w.burstTarget!=null){
      for(let i=0;i<V.drones.length&&i<40;i++){
        let drone=V.drones[i];
        if(!drone.mine&&drone.id===w.burstTarget){target=drone;break;}
      }
    }
    let x=wx(target.x-q.x),y=wy(target.y-q.y),vx=target.vx-q.vx,vy=target.vy-q.vy;
    let d=len(x,y),tt=-(x*vx+y*vy)/max(.1,vx*vx+vy*vy);
    let md=len(x+vx*max(0,tt),y+vy*max(0,tt));
    if(a.well||a.zone){
      let rr=a.zone?a.zone.radius:a.well.radius*.45;
      if(tt<.065&&d<rr+target.r+50||d<rr*.53+target.r)return false;
    }
    if(a.burst){
      if(md<target.r+q.r+3&&tt>-.02)return true;
      if(tt<.055&&d<target.r+a.burst.speed*a.burst.lifetime*.85)return false;
    }
    if(tt<-.12||q.left!=null&&q.left<.075)return false;
    return true;
  }
  if(now-w.burstSince<.13)return true;
  w.burstId=null;return false;
}
function firingError(w,sol,cmd){
  if(w.auto)return 0;
  let dt=clamp(sol.fire,step,.1);
  let turn=m.frozen>0?0:clamp(cmd.turn,-m.turnRate*dt,m.turnRate*dt);
  let err=norm(m.angle+turn-sol.angle-(sol.offset||0)),a=w.a,bestErr=abs(err);
  if(a.spread&&a.count>1){
    let arc=a.spread*DEG,denom=a.spread>=359.9?a.count:a.count-1;
    let first=a.spread>=359.9?0:-arc*.5,inc=arc/denom;
    if(inc>0){
      let idx=round((-err-first)/inc);
      if(a.spread>=359.9)idx=(idx%a.count+a.count)%a.count;
      else idx=clamp(idx,0,a.count-1);
      bestErr=abs(norm(err+first+idx*inc));
      if(a.spread<359.9)bestErr=min(bestErr,abs(norm(err+first)),abs(norm(err-first)));
    }
  }
  return bestErr;
}
function weaponDecision(w,sol,cmd){
  let a=w.a;
  if(!w.offensive)return false;
  if(a.burstOnRelease&&!a.holdCharge){
    let hold=burstControl(w);if(hold!==null)return hold;
  }
  let energy=m.energy+regen*.0998;
  let ready=sol.fire<=.101;
  if(sol.fire>.026&&cmd.thrust&&w.bolt&&!a.homing&&w===activeGun){
    let q=solution(w,sol.target||null,sol.fire,true);
    q.defense=sol.defense;q.target=sol.target;sol=q;
  }
  let err=firingError(w,sol,cmd),tol=sol.tol;
  let hit=err<=tol,enough=energy>=w.cost-.015;
  let inv=enemyShield>max(0,sol.impact-.004);
  let direct=sol.ok&&hit&&!inv&&!enemyGhost;
  if(sol.defense)direct=sol.ok&&hit;
  if(w.ch){
    if(a.trail||!a.damagePerSecond)return false;
    let future=abs(norm(sol.angle-m.angle-clamp(cmd.turn,-m.turnRate*.083,m.turnRate*.083)));
    return sol.ok&&(!inv&&!enemyGhost||sol.defense)&&(hit||future<tol*.98)&&
      m.energy>max(.05,def(a.drainPerSecond,5)*.01)&&!blocked(w,sol);
  }
  if(w.beam&&a.firesOnRelease&&a.chargeTime){
    if(m.charging!=null){
      if(m.charging>.004)return true;
      return !(direct&&!blocked(w,sol));
    }
    return enough&&ready&&!enemyGhost&&dist<w.actualReach+m.maxSpeed*a.chargeTime+620;
  }
  if(a.holdCharge){
    let h=a.holdCharge;
    if(m.charged!=null){
      let level=m.charged/max(.01,h.maxTime),running=m.energy<def(h.drainPerSecond,0)*.125;
      let mult=1+sat(level)*(def(h.maxMultiplier,2)-1);
      if(direct&&!blocked(w,sol)&&(level>.78||running||dist<230||e.crew<=w.damage*mult))return false;
      return !running;
    }
    return ready&&enough&&!enemyGhost&&dist<w.actualReach+m.maxSpeed*h.maxTime+550;
  }
  if(a.autoAim){
    if(!enough||!ready)return false;
    if(nearShot&&nearShot.d<w.actualReach+m.r&&
      (urgent.time<.55||nearShot.d<150||nearShot.obj.damage>=3||nearShot.obj.homing))return true;
    for(let i=0;i<V.drones.length&&i<45;i++){
      let q=V.drones[i];if(!q.mine&&distance(m,q)<w.actualReach)return true;
    }
  }
  if(!ready||!enough)return false;
  if(a.flakAtHome&&dist>w.actualReach&&urgent.time<.18&&!w.held)return true;
  if(a.orbit){
    let cnt=0;
    for(let q of ownShots)if(abs(w.r-q.r)<1.5)cnt++;
    return !aftermath&&(!a.maxActive||cnt<a.maxActive)&&(dist<w.actualReach*2.2||
      m.energy>S.energy.max*.82||w.actualLife>5&&m.energy>w.cost*1.4);
  }
  if((a.triggerRadius||w.speed<18&&w.p)&&!a.drift&&!a.homing){
    let x=ex,y=ey,vx=e.vx-m.vx*w.inherit,vy=e.vy-m.vy*w.inherit;
    let t=clamp(-(x*vx+y*vy)/max(.01,vx*vx+vy*vy),0,2.4);
    return !enemyGhost&&(len(x+t*vx,y+t*vy)<(a.triggerRadius||90)+95||dist<300||
      m.energy>S.energy.max*.89&&dist<800);
  }
  if((a.drift||a.homing)&&w.speed<20){
    return !enemyGhost&&dist<min(w.actualReach,1500)&&
      (m.energy>w.cost*1.3||dist<450);
  }
  if(a.chargeTime&&!a.firesOnRelease){
    if(m.charging!=null)return false;
    let t=a.chargeTime,p=targetAt(t);
    let x=wx(p.x-m.x-m.vx*t),y=wy(p.y-m.y-m.vy*t);
    return !enemyGhost&&len(x,y)<w.actualReach+e.r+22&&
      abs(norm(atan(y,x)-m.angle))<m.turnRate*t*.88+tol&&enemyShield<t+.05;
  }
  if(!direct)return false;
  if(w.beam&&shieldGun&&!sol.defense){
    if(enemyShield>0&&e.energy+regen*.1>=shieldGun.cost&&enemyShieldUses>0&&sol.impact<.12)return false;
    if(e.energy>=shieldGun.cost&&now-firstOpen<.115&&
       (m.shield>.15||m.energy>=shieldGun.cost)&&e.crew>w.damage&&
       abs(norm(bearing+PI-e.angle))<.60&&now-enemyLastShield>1)return false;
  }
  if(a.status&&a.status.kind==="shutdown"&&e.shutdown>sol.impact+.22&&
     w.damage<=1&&w.cost>S.energy.max*.10&&!sol.defense)return false;
  if(w.p&&w!==pointGun&&pointReserve>0&&!sol.defense&&
     m.energy<w.cost+pointReserve&&e.crew>w.damage)return false;
  if(a.explode&&a.explode.hurtsOwner&&dist<a.explode.radius+m.r+20&&myShield<sol.impact)return false;
  if(w.p&&!recoilSafe(w,sol))return false;
  if(w.bolt&&!a.homing&&!a.drift&&!sol.defense){
    let effectiveError=e.thrust*sq(sol.fly)*.18;
    let radius=e.r+w.r+(a.flak?a.flak.radius*.5:0)+(a.explode?a.explode.radius*.22:0);
    let quality=radius/(radius+effectiveError);
    if(quality<.41&&m.energy<S.energy.max*.65&&dist>460&&!a.burstOnRelease)return false;
    if(quality<.25&&m.energy<S.energy.max*.87&&!a.burstOnRelease)return false;
    if(a.burstOnRelease&&a.burst&&sol.fly>.89&&m.energy<S.energy.max*.67&&
       dist>520&&enemyBurn>.25)return false;
    if(a.aimsItself&&abs(sideVel)*sol.fly>radius*2.2&&m.energy<S.energy.max*.8)return false;
  }
  if(a.homing&&!sol.defense){
    if(defending&&w!==activeGun&&m.energy<w.cost+3)return false;
    let cheap=slots[0]!==w&&slots[0].offensive&&slots[0].cost<w.cost*.5;
    if(cheap&&dist<340&&e.crew>w.damage&&m.energy<w.cost+6)return false;
    if(dist>w.actualReach*.82||dist>(cheap?1350:1650))return false;
    if(cheap&&m.energy<w.cost+4&&dist>490)return false;
    if(cheap&&dist>980&&m.energy<S.energy.max*.89)return false;
    let launch=m.angle+sol.side+clamp(cmd.turn,-m.turnRate*step,m.turnRate*step);
    let vx=w.speed*cos(launch)+m.vx*w.inherit,vy=w.speed*sin(launch)+m.vy*w.inherit;
    let forward=(vx*ex+vy*ey)/dist;
    if(forward<min(90,w.speed*.42)&&dist>260&&!w.auto&&w.speed>85)return false;
    if(abs(norm(atan(vy,vx)-bearing))>.72&&dist>300&&!w.auto&&w.speed>85)return false;
    if(cheap&&dist>420&&m.energy<w.cost+2)return false;
    if(enemyDefense&&pointGun&&pointGun.cost<w.cost*.6&&
       dist>pointGun.actualReach*.85&&m.energy<S.energy.max*.85&&e.energy>=pointGun.cost*1.5)return false;
  }
  if(!a.spawnAt&&!a.drift&&blocked(w,sol))return false;
  return true;
}
function shieldDecision(w,other){
  if(m.shield>.095||m.invulnerable>.115)return false;
  let danger=urgent.time<.13&&urgent.at<.17;
  if(hazardWarning<.118||bodyEmergency(.15))return true;
  if(danger&&(urgent.kind!==0||best.loss>10))return true;
  if(urgent.time<.19&&urgent.weight>250&&best.loss>30)return true;
  for(let i=0;i<V.drones.length&&i<45;i++){
    let q=V.drones[i];
    if(!q.mine&&!q.returning&&distance(m,q)<m.r+q.r+27)return true;
  }
  if(enemyGhost)return false;
  let incoming=enemyCanHit(.105);
  if(e.charging!=null&&e.charging<.115&&dist<pilotRange+80)incoming=true;
  if(e.channelling&&dist<pilotRange+20)incoming=true;
  if(!incoming)return false;
  if(!other.offensive)return true;
  let reserve=other.cost,damage=other.damage;
  let facing=abs(norm(bearing+PI-e.angle));
  let reach=other.actualReach+m.r+e.r*.70;
  if(other.beam&&!other.a.sweepArc&&!other.auto){
    let time=m.shield>0?.098:.054;
    if(dist+closing*time>reach+2)return false;
    if(facing>e.turnRate*.11+m.r/max(dist,20)+.04)return false;
  }
  if(m.crew<=damage*1.3)return true;
  if(other.beam&&other.a.energyDrain>0){
    let myCanFire=canAttack&&abs(norm(focus.angle-m.angle))<focus.tol+.03;
    let theirShots=Math.floor((e.energy+regen*.1)/max(1,reserve));
    if(theirShots<=1&&myCanFire&&enemyShield<.03&&m.energy>=reserve)return false;
    if(e.energy<w.cost*.58&&m.energy<w.cost+reserve*1.8&&enemyShield<.09&&
       e.crew>damage&&m.crew>damage*2)return false;
    if(myShield>.02&&enemyShield<.04&&e.energy<w.cost&&
       m.energy<w.cost+reserve*1.5&&myCanFire)return false;
    // The last expensive renewal can surrender the entire battery to an
    // opponent who saves theirs. Keep enough for a denial volley instead.
    if(w.cost>reserve*2.1&&m.energy<w.cost+reserve*1.18&&
       m.crew>damage*3.2&&enemyShield<.32&&e.energy<w.cost+reserve*1.75&&
       abs(norm(focus.angle-m.angle))<focus.tol+m.turnRate*.19&&
       w.cost>regen*def(w.a.duration,1.5)+reserve*.7)return false;
  }
  if(e.energy<max(reserve*1.2,2.5)&&m.crew>damage*2&&
     m.energy<w.cost+reserve*1.9&&!e.channelling&&enemyShield<.08)return false;
  return true;
}
function special(w,cmd,other){
  let a=w.a,key=w.key,ready=m.ready[key],en=m.energy;
  let have=en>=w.cost-.005,reserve=other&&other.offensive?other.cost:0;
  let danger=urgent.time<.15||hazardWarning<.125||bodyEmergency(.15);
  let inFight=dist<max(400,pilotRange+120);
  let firing=canAttack&&abs(norm(aimNow-m.angle))<max(.3,focus.tol);
  if(a.type==="channel"){
    if(a.trail){
      let x=ex,y=ey,vx=e.vx-m.vx,vy=e.vy-m.vy;
      let t=clamp(-(x*vx+y*vy)/max(1,vx*vx+vy*vy),0,1.1);
      return !aftermath&&en>reserve+.3&&len(m.vx,m.vy)>55&&
        (len(x+t*vx,y+t*vy)<220||dist<320||en>S.energy.max*.9&&dist<620);
    }
    if(a.damagePerSecond)return false;
    return !enemyGhost&&en>reserve+1&&dist<def(a.range,350)+e.r&&
      (a.drag>0||dist>wantRange*.85||closing>0);
  }
  if(a.type==="shield"&&ready&&en+regen*.098>=w.cost-.005)return shieldDecision(w,other);
  if(!ready||!have)return false;
  switch(a.type){
    case "shield":return false;
    case "buff":{
      if(m.buff>.085)return false;
      let move=(a.thrustMultiplier||1)>1.15||(a.maxSpeedMultiplier||1)>1.15;
      if(a.ramDamage&&!enemyGhost&&dist<max(250,m.maxSpeed*def(a.duration,1.5))&&closing<0)return true;
      if(a.zeroVelocity&&(bodyEmergency(.65)||urgent.time<.26&&best.loss>30))return true;
      if(a.ignoreGravity&&bodyDist<b.r*3.3&&best.loss>10)return true;
      if(a.evadeChance&&(danger||enemyCanHit(.23)||urgent.time<.34))return true;
      if(a.damageMultiplier>1&&firing&&en>=w.cost+reserve)return true;
      if(a.turnMultiplier>1.15&&inFight&&abs(cmd.turn)>.42&&en>w.cost+reserve)return true;
      if(move&&cmd.thrust){
        if(best.loss>18||bodyEmergency(.8)||urgent.time<.32&&urgent.weight>120)return true;
        let speed=len(m.vx,m.vy),chasing=dist>wantRange*1.5&&closing>-90;
        if(!aftermath&&en>=w.cost+max(reserve*3,S.energy.max*.35)&&
          (chasing&&abs(cmd.turn)<.65&&speed<m.maxSpeed*1.12||
            dist>1100&&speed<m.maxSpeed*.76))return true;
      }
      return false;
    }
    case "blink":{
      let d=def(a.distance,300),ang=m.angle+clamp(cmd.turn,-m.turnRate*step,m.turnRate*step);
      let ux=cos(ang),uy=sin(ang),x=m.x+d*ux,y=m.y+d*uy;
      if(!safeLanding(x,y,m.vx,m.vy))return false;
      let along=ex*ux+ey*uy,cross=abs(ex*uy-ey*ux),newD=len(wx(x-e.x),wy(y-e.y));
      if(a.pathDamage&&!enemyGhost&&along>0&&along<d+e.r&&cross<e.r+m.r*.8&&enemyShield<.03)return true;
      if(bodyEmergency(.45)||best.loss>95&&urgent.time<.33)return true;
      if(immediate>55&&myShield<.06&&best.loss>20)return true;
      if(now-lastBlink<1.45||enemyGhost)return false;
      let newAim=atan(wy(e.y-y),wx(e.x-x));
      let theirErr=abs(norm(newAim+PI-e.angle)),myErr=abs(norm(newAim-ang));
      if(a.invulnerableTime&&enemyCanHit(.085)&&!firing&&
         newD>m.r+e.r+15&&myErr<1.25&&theirErr>1.55&&en>=w.cost+reserve)return true;
      if(m.crew<=other.damage&&enemyCanHit(.09)&&!firing&&newD>pilotRange+110&&
        (closing> -120||newD>pilotRange+310))return true;
      if(en>=w.cost+reserve*2.1&&newD<pilotRange*.80&&newD>m.r+e.r+60&&
         dist>pilotRange+45&&along>d&&cross<75&&myErr<.3&&theirErr>.78)return true;
      return false;
    }
    case "teleport":
      if(bodyEmergency(def(a.spoolTime,.5)+.5)&&best.loss>100)return true;
      if(a.wayBack&&now-w.lastActivation<def(a.spoolTime,.5)+a.wayBack+.1)return false;
      if(a.destination==="behindEnemy"&&!enemyGhost&&dist>650&&en>w.cost+reserve*1.5)return true;
      return !aftermath&&m.crew<S.crew*.35&&inFight&&energyAdv<-.1&&best.loss>15;
    case "rewind":{
      let t=now-def(a.seconds,3),p=null;
      for(let q of history)if(q.time<=t+.05)p=q;
      if(!p||!safeLanding(p.x,p.y,p.vx,p.vy))return false;
      return bodyEmergency(.48)||danger&&best.loss>20||
        enemyCanHit(.1)&&!firing&&m.crew<=S.crew*.35;
    }
    case "summon":{
      let count=0;
      for(let i=0;i<V.drones.length&&i<80;i++){
        let q=V.drones[i];if(q.mine&&q.type===def(a.drone,"fighter"))count++;
      }
      let limit=def(a.maxActive,4);
      if(limit&&count>=limit)return false;
      if(a.crewFromShip&&m.crew<=max(3,S.crew*.48)+(a.droneCrew||1)*(a.count||1))return false;
      if(a.drone==="decoy")return !!((urgent.time<1.4||nearShot&&nearShot.obj.homing)&&count===0);
      if(enemyGhost)return false;
      let travel=dist/max(100,def(a.speed,260));
      if(travel>def(a.droneLifetime,15)*.6||dist>1850)return false;
      if(a.drone==="leech"||a.drone==="limpet"){
        if(closing>60&&dist>480)return false;
        if(w.cost>S.energy.max*.42&&other&&other.offensive){
          let intercept=dist/max(40,def(a.speed,260)-closing),lateral=abs(sideVel);
          return count===0&&en>=w.cost+reserve*1.7&&dist<790&&
            intercept<2.7&&lateral<def(a.speed,260)*.90&&
            abs(norm(bearing-m.angle))<.80&&e.energy>other.cost*1.3&&
            (!firing||dist<390&&e.energy>en*.60);
        }
      }
      if(a.crewFromShip&&dist>900)return false;
      if((!firing||en>=w.cost+reserve)&&(en>=w.cost+reserve*.6||!other.offensive||dist<500)){
        let bx=wx(b.x-m.x),by=wy(b.y-m.y);
        return segmentDistance(bx,by,-ex,-ey)>b.r+30;
      }
      return false;
    }
    case "area":{
      let radius=def(a.radius,160);
      if(a.subvert){
        for(let q of enemyShots)if(distance(m,q)<radius-2&&
          (q.damage>=2||urgent.time<.32||en>w.cost+reserve))return true;
        for(let i=0;i<V.drones.length&&i<50;i++){
          let q=V.drones[i];if(!q.mine&&distance(m,q)<radius)return true;
        }
      }
      if(a.status&&dist<radius+e.r*.5&&!enemyGhost&&enemyShield<.04&&e.shutdown<.10&&e.frozen<.1)return true;
      if(a.throwsKnives&&ownShots.length&&dist<1000&&dist>180&&!enemyGhost&&
        (ownShots.length>=2||en>w.cost+reserve*2))return true;
      if(urgent.time<.16&&urgent.obj&&distance(m,urgent.obj)<radius+15&&
        (urgent.kind===1||urgent.kind===2||urgent.kind===0&&best.loss>8))return true;
      if(a.push&&dist<radius&&dist<m.r+e.r+30&&closing< -70&&en>w.cost+reserve*1.4&&!firing)return true;
      return false;
    }
    case "cloak":
      if(m.cloak>.06)return false;
      return !enemyGhost&&dist<max(800,pilotRange*1.6)&&
        (enemyCanHit(.25)||urgent.time<.38||en>=w.cost+reserve*1.3&&(!firing||a.firstShotMultiplier>1));
    case "maneuver":{
      let rot=def(a.rotate,180)*DEG;
      let before=abs(norm(aimNow-m.angle)),after=abs(norm(aimNow-m.angle-rot));
      let vx=m.vx,vy=m.vy;
      if(a.velocity==="rotate"){
        vx=m.vx*cos(rot)-m.vy*sin(rot);vy=m.vx*sin(rot)+m.vy*cos(rot);
      }
      if(a.velocity==="reverse"){vx=-vx;vy=-vy;}
      if(a.velocity==="stop"){vx=0;vy=0;}
      if(!safeLanding(m.x,m.y,vx,vy)&&!bodyEmergency(.5))return false;
      if(a.velocity&&a.velocity!=="keep"&&(bodyEmergency(.56)||danger&&best.loss>40))return true;
      if(a.tear&&urgent.time<.22&&en>w.cost+reserve)return true;
      return !aftermath&&before-after>1.25&&after<.85&&dist<pilotRange+300&&en>=w.cost+reserve;
    }
    case "transform":{
      if(w.held||now-w.lastActivation<.42)return false;
      let offensive=def(a.damageMultiplier,1)*Math.pow(def(a.lifetimeMultiplier,1),.5);
      let mobile=def(a.thrustMultiplier,1)*def(a.turnMultiplier,1);
      let extended=other.p?other.reach*def(a.lifetimeMultiplier,1):other.reach;
      let engagement=dist<max(400,extended+120)||inFight;
      let desire=(engagement&&offensive>1.05||!engagement&&mobile>1.12||
        !!a.sideShield&&(danger||engagement))?1:0;
      if(offensive>=1&&mobile>=1&&def(a.maxSpeedMultiplier,1)>=1)desire=1;
      if(offensive<.9&&inFight&&!a.sideShield)desire=0;
      return m.mode!==desire&&(en>=w.cost+reserve||danger);
    }
    case "improbability":
      return !aftermath&&(danger&&best.loss>25||m.crew<e.crew*.55&&inFight||
        en>S.energy.max*.9&&dist>1300)&&now-w.lastActivation>1;
  }
  return false;
}
function abilities(cmd){
  let use=[false,false],defense=[false,false];
  for(let j=0;j<2;j++){
    let w=slots[j],a=w.a;
    if(w.offensive&&a.type!=="blink")use[j]=weaponDecision(w,sols[j],cmd);
    else{
      use[j]=special(w,cmd,slots[1-j]);
      defense[j]=use[j]&&["shield","area","blink","rewind","buff","teleport"].indexOf(a.type)>=0;
    }
  }
  if(use[0]&&use[1]&&m.energy+.015<slots[0].cost+slots[1].cost){
    let a=slots[0].a,c=slots[1].a;
    if(a.burstOnRelease&&slots[0].held||m.charged!=null&&a.holdCharge||
       a.firesOnRelease&&m.charging!=null){
      if(!defense[1])use[1]=false;
    }else if(c.burstOnRelease&&slots[1].held||m.charged!=null&&c.holdCharge||
       c.firesOnRelease&&m.charging!=null){
      if(!defense[0])use[0]=false;
    }else if(pointGun===slots[1]&&urgent.time<.3)use[0]=false;
    else if(defense[1]&&(c.type==="shield"||urgent.time<.18||bodyEmergency(.35)))use[0]=false;
    else if(c.status&&c.status.kind==="shutdown"&&e.shutdown<.1&&enemyShield<.01)use[0]=false;
    else if(defense[0]||slots[0].offensive)use[1]=false;
    else use[0]=false;
  }
  if(use[0]&&use[1]&&cloakGun&&cloakGun.a.firstShotMultiplier>1.5&&m.cloak<=0){
    let j=slots[0]===cloakGun?1:0,w=slots[j];
    if(w.offensive&&!w.held&&!w.ch&&!w.a.holdCharge&&!w.a.firesOnRelease&&
       e.crew>w.damage&&dist>m.r+e.r+40&&m.energy>=cloakGun.cost+w.cost)
      use[j]=false;
  }
  for(let j=0;j<2;j++){
    let w=slots[j],a=w.a,fired=false;
    if(use[j]){
      if(a.burstOnRelease&&!w.held){
        w.burstSince=now;w.burstId=null;
        let q=sols[j];
        w.burstTarget=q&&q.defense&&q.target&&q.target.drone?q.target.obj.id:null;
      }
      if(m.ready[w.key]||w.next<now+.1){
        if(!a.burstOnRelease||!w.held){
          if(!a.holdCharge&&!a.firesOnRelease)fired=true;
        }
      }
    }else if(w.held&&(a.holdCharge&&m.charged!=null||a.firesOnRelease&&m.charging===0))fired=true;
    if(fired&&m.shutdown<=0){
      let when=now+shotDelay(w);
      w.fired=when;w.next=when+w.cooldown;w.presses++;w.lastActivation=now;
      if(a.salvo){
        w.salvoStart=when;
        w.next=max(w.next,when+(a.salvo.count-1)*a.salvo.interval);
      }
      if(a.type==="blink")lastBlink=now;
      if(a.type==="shield")lastShieldCommand=now;
      if(a.alternateMuzzles&&a.muzzles){
        w.muzzleIndex=(w.muzzleIndex+1)%a.muzzles.length;
        if(w.muzzleConfidence>0)w.muzzleConfidence--;
      }
    }
    w.held=!!use[j];
  }
  cmd.primary=!!use[0];cmd.secondary=!!use[1];
  if(m.scrambled>.045){let q=cmd.primary;cmd.primary=cmd.secondary;cmd.secondary=q;}
  if(m.inverted>.045)cmd.turn=-cmd.turn;
  cmd.turn=norm(cmd.turn);
  return cmd;
}
function think(view){
  V=view;m=V.me;b=V.body;now=V.time;enemyGhost=!V.enemy;
  aftermath=enemyGhost&&!hasCloak;
  if(V.enemy)e=V.enemy;
  else{
    if(lastEnemy){
      let dt=now-lastSeen;
      e={...lastEnemy,x:m.x+wx(lastEnemy.x+lastEnemy.vx*dt-m.x),
        y:m.y+wy(lastEnemy.y+lastEnemy.vy*dt-m.y)};
    }else{
      e={...m,x:m.x-wx(b.x-m.x)*1.2,y:m.y-wy(b.y-m.y)*1.2,
        vx:0,vy:0,crew:S.crew};
    }
  }
  ex=wx(e.x-m.x);ey=wy(e.y-m.y);dist=max(.01,len(ex,ey));bearing=atan(ey,ex);
  closing=((e.vx-m.vx)*ex+(e.vy-m.vy)*ey)/dist;
  sideVel=((e.vy-m.vy)*ex-(e.vx-m.vx)*ey)/dist;
  bodyDist=distance(m,b);
  myShield=max(m.shield||0,m.invulnerable||0);
  enemyShield=max(e.shield||0,e.invulnerable||0);
  energyAdv=(m.energy-e.energy)/max(1,S.energy.max);
  if(m.crew<previousCrew)lastDamage=now;
  if(V.enemy&&e.crew<previousECrew)lastHit=now;
  history.push({time:now,x:m.x,y:m.y,vx:m.vx,vy:m.vy,angle:m.angle});
  if(history.length>110)history.shift();
  updateGuns();
  enemyPrediction();
  threats();
  observeShots();
  powerTarget=aftermath?null:selectPower();
  chooseGun();
  let cmd=fly();
  cmd=abilities(cmd);
  previousCrew=m.crew;previousEnergy=m.energy;
  lastCommand=cmd;lastTime=now;lastMe=m;
  if(V.enemy){
    previousECrew=e.crew;prevEnemyShield=e.shield;enemyPrevEnergy=e.energy;
    lastEnemy=e;lastSeen=now;
  }
  return cmd;
}