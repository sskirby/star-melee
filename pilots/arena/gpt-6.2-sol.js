const PI=Math.PI, TAU=2*PI, DEG=PI/180, PH=.10, PN=27, EN=57;
const keys=["primary","secondary"];
let M,S,ES,W,H,dt,step,cap,soft,ss,regen,battery,HP,base,enemyBase;
let V,m,e,B,T,gx,gy,g0x,g0y,sling,ignoreG,ep,tracks,dangers,wells,cores,walls,powers,hazards,rocks;
let nav,plans,focus,guards,defense,passive,threats,hunters,leeched,traceFuel;
let hist,mem,held,flight,lastUse,sensors,prev,vanish,side,sideUntil,lastA;

function val(x,d){return x==null?d:x;}
function clamp(x,a,b){return x<a?a:x>b?b:x;}
function sq(x){return x*x;}
function norm(a){if(a>PI||a< -PI)a-=TAU*Math.round(a/TAU);return a;}
function wrap(x,s){if(x>s*.5||x< -s*.5)x-=s*Math.round(x/s);return x;}
function len(x,y){return Math.sqrt(x*x+y*y);}
function dist(x,y){return len(wrap(x,W),wrap(y,H));}
function bearing(x,y){return Math.atan2(y,x);}
function clip(a,b,r){return a+clamp(norm(b-a),-r,r);}
function xof(o){return wrap(o.x-m.x,W);}
function yof(o){return wrap(o.y-m.y,H);}
function point(o){return {o,x:xof(o),y:yof(o),r:val(o.r,0)};}

function makeWeapon(a,i){
  a=a||{};
  const t=a.type||"none";
  const c=val(a.energyCost,t==="projectile"?1:t==="beam"?2:t==="channel"?0:
    t==="shield"||t==="blink"||t==="cloak"?6:t==="area"?8:t==="buff"?5:t==="transform"?4:t==="maneuver"?2:10);
  const w={a,i,t,c,r:val(a.radius,t==="area"?160:3),s:val(a.speed,500),life:val(a.lifetime,1),
    inh:a.inheritVelocity===false?0:val(a.inheritFraction,1),range:val(a.range,t==="beam"?250:t==="channel"?350:500),
    arc:val(a.sweepArc,0)*DEG,track:val(a.trackArc,0)*DEG*.5,dmg:val(a.damage,1),nom:0,use:0,
    reach:0,lanes:[],muzzles:[],mx:0,my:0,cluster:false};
  if(t==="projectile"){
    const dirs=a.sides&&a.sides.length?a.sides:[0],count=clamp(val(a.count,1),1,32),spread=val(a.spread,0)*DEG;
    for(let j=0;j<dirs.length&&j<16;j++){
      for(let k=0;k<count&&w.lanes.length<64;k++){
        const f=count===1?0:spread*(k/(spread>=TAU-.001?count:count-1)-.5);
        const y=spread===0?val(a.spacing,0)*(k-(count-1)*.5):0;
        w.lanes.push({a:norm(dirs[j]*DEG+f),y});
      }
    }
    w.cluster=count>1&&count<=6&&spread===0&&val(a.spacing,0)>0&&val(a.spacing,0)<25;
    if(a.muzzles&&a.muzzles.length){
      for(let k=0;k<a.muzzles.length&&k<12;k++){
        const p=a.muzzles[k];w.muzzles.push([p.x,p.y]);w.mx+=p.x;w.my+=p.y;
      }
      w.mx/=w.muzzles.length;w.my/=w.muzzles.length;
    }
    const life=w.life>0?w.life:3;
    w.reach=clamp(w.s*Math.min(life,2.48),70,1530);
    const seek=a.homing||a.drift;
    if(seek)w.reach=clamp(val(seek.maxSpeed,w.s)*Math.min(3.25,life)*.85,115,1510);
    if(a.orbit)w.reach=val(a.orbit.strikeRange,400)+val(a.orbit.radius,0);
    if(a.triggerRadius)w.reach=Math.max(112,a.triggerRadius*1.42);
    if(a.spawnAt==="enemy")w.reach=w.range;
    if(a.corrode)w.dmg+=val(a.corrode.damage,0)*val(a.corrode.ticks,1)*.84;
    if(a.explode)w.dmg=Math.max(w.dmg,val(a.explode.damage,w.dmg));
    if(a.flak)w.dmg+=val(a.flak.damage,0);
    if(a.tether)w.dmg=Math.max(w.dmg,1.5);
    w.nom=Math.max(.82,w.dmg)*Math.min(3,count)*(a.salvo?Math.min(5,val(a.salvo.count,1)):1);
    w.use=w.nom/(1+w.c*.43);
    if(a.triggerRadius||a.orbit)w.use*=.73;
  }
  if(t==="beam"){
    w.reach=w.range;w.nom=w.dmg+val(a.crewStolen,0)*.94+val(a.energyDrain,0)*.42;
    w.use=w.nom/(1+w.c*.38);
  }
  if(t==="channel"&&a.damagePerSecond>0){
    w.reach=w.range;w.nom=a.damagePerSecond*.68;
    w.use=a.damagePerSecond/(1.15+.24*val(a.drainPerSecond,5));
  }
  if(w.reach&&a.status){w.nom+=2;w.use+=.60;}
  if(t==="summon"&&a.drone!=="decoy"){
    w.reach=Math.min(1350,val(a.speed,260)*Math.min(5.15,val(a.droneLifetime,15)));
    w.use=a.drone==="leech"?.13:a.drone==="limpet"?.91:1.09;
  }
  if(t==="blink"&&a.pathDamage>0){w.reach=val(a.distance,300);w.use=.88;}
  return w;
}

function start(match){
  M=match;S=M.ship;ES=M.enemyShip||S;W=M.arena.width;H=M.arena.height;
  step=val(M.step,.008333);dt=step*M.stepsPerDecision;if(!(dt>.04&&dt<.23))dt=.1;
  cap=val(M.absoluteMaxSpeed,900);soft=sq(val(M.gravitySoftening,20));ss=M.slingshot||{};
  regen=S.energy?val(S.energy.regenPerSecond,3):3;battery=S.energy?val(S.energy.max,20):20;
  HP=val(S.crewMax,val(S.crew,20));base=[makeWeapon(S.primary,0),makeWeapon(S.secondary,1)];
  enemyBase=[makeWeapon(ES.primary,0),makeWeapon(ES.secondary,1)];
  hist=[];mem=null;held=[false,false];flight=[null,null];lastUse=[-30,-30];
  sensors=[
    {id:null,time:-30,idx:0,known:false,rest:0,x:0,n:0},
    {id:null,time:-30,idx:0,known:false,rest:0,x:0,n:0}
  ];
  prev=null;vanish=-9;side=0;sideUntil=0;lastA=null;
}

function accel(x,y,vx,vy,mode,t){
  let dx=wrap(B.x-x,W),dy=wrap(B.y-y,H),d2=dx*dx+dy*dy,q=d2+soft;
  let f=val(B.o.gm,0)/(q*Math.sqrt(q)+.001);
  sling=0;
  if(mode){
    const edge=B.r*val(ss.radiusMultiplier,1);
    if(edge>B.r&&d2<edge*edge){
      sling=clamp((edge-Math.sqrt(d2))/(edge-B.r),0,1);
      if(dx*vx+dy*vy>0)f*=1+sling*(val(ss.fallMultiplier,1)-1);
    }
    if(mode===1&&ignoreG&&m.buff>t)f=0;
  }
  gx=dx*f;gy=dy*f;
  for(let j=0;j<wells.length;j++){
    const z=wells[j];if(z.o.left<t)continue;
    dx=wrap(z.x+z.vx*t-x,W);dy=wrap(z.y+z.vy*t-y,H);d2=dx*dx+dy*dy;
    if(d2<z.reach2){q=d2+soft;f=z.o.gm/(q*Math.sqrt(q)+.001);gx+=dx*f;gy+=dy*f;}
  }
  if(mode&&M.jets&&hazards.length){
    const f=M.jets;
    for(let j=0;j<hazards.length;j++){
      const z=hazards[j];if(z.type!=="jets")continue;
      const age=z.phase==="warning"?t-z.left:t;
      if(age<0||age>(z.phase==="warning"?f.duration:z.left))continue;
      const a=z.angle+val(f.precessionDegreesPerSecond,0)*DEG*t,ca=Math.cos(a),sa=Math.sin(a);
      const x0=wrap(x-B.x,W),y0=wrap(y-B.y,H),d=x0*ca+y0*sa;
      if(Math.abs(d)<f.reach&&Math.abs(x0*sa-y0*ca)<f.width*.55){
        const z=(d>=0?1:-1)*f.push*(1-Math.abs(d)/f.reach);gx+=ca*z;gy+=sa*z;
      }
      break;
    }
  }
}

function at(p,t){
  const u=clamp(t/PH,0,p.length/4-1),i=Math.floor(u),f=u-i,k=i*4,n=f>0?k+4:k;
  return {x:p[k]+(p[n]-p[k])*f,y:p[k+1]+(p[n+1]-p[k+1])*f,
    vx:p[k+2]+(p[n+2]-p[k+2])*f,vy:p[k+3]+(p[n+3]-p[k+3])*f};
}

function enemyPath(){
  if(!e)return null;
  let x=e.x,y=e.y,vx=e.vx,vy=e.vy,a=e.angle,turn=0,thrust=0;
  accel(x,y,vx,vy,2,0);
  if(mem&&T-mem.t>.029&&T-mem.t<.24){
    const h=T-mem.t;
    if(dist(e.o.x-mem.x-mem.vx*h,e.o.y-mem.y-mem.vy*h)<55){
      turn=.77*clamp(norm(a-mem.a)/h,-e.o.turnRate,e.o.turnRate)+.23*mem.turn;
      const ax=(vx-mem.vx)/h-gx,ay=(vy-mem.vy)/h-gy,mid=a-turn*h*.51;
      const ca=Math.cos(mid),sa=Math.sin(mid),v=len(vx,vy);
      let est=ax*ca+ay*sa;
      if(v>e.o.maxSpeed*.945&&v>1){
        const pr=(ca*vx+sa*vy)/v,det=1-pr*pr;
        if(det>.19)est=((ca-pr*vx/v)*ax+(sa-pr*vy/v)*ay)/det;
        else if(pr>.39)est=Math.max(est,mem.thrust*.85);
      }
      thrust=.75*clamp(est,0,e.o.thrust*(1+sling*val(ss.thrustMultiplier,1)))+.25*mem.thrust;
    }
  }
  thrust=clamp(thrust,0,e.o.thrust*2.6);
  if(e.o.shutdown>0)thrust=0;
  if(e.o.shutdown>0||e.o.frozen>0)turn=0;
  mem={x:e.o.x,y:e.o.y,vx,vy,a,turn,thrust,t:T,crew:e.o.crew};
  const p=[x,y,vx,vy];
  for(let k=1;k<=EN;k++){
    const t=(k-1)*PH,g=1/(1+1.58*t+.72*t*t);
    accel(x,y,vx,vy,2,t);
    a+=turn*PH*g;
    if(thrust*g>2){
      vx+=Math.cos(a)*thrust*g*PH;vy+=Math.sin(a)*thrust*g*PH;
      const v=len(vx,vy),max=e.o.maxSpeed*(1+sling*(val(ss.maxSpeedMultiplier,1)-1));
      if(v>max&&max>0){vx*=max/v;vy*=max/v;}
    }
    vx+=gx*PH;vy+=gy*PH;
    const v=len(vx,vy);
    if(v>cap){vx*=cap/v;vy*=cap/v;}
    x+=vx*PH;y+=vy*PH;p.push(x,y,vx,vy);
  }
  return p;
}

function closest(x,y,vx,vy,h){
  const t=clamp(-(x*vx+y*vy)/(vx*vx+vy*vy+.001),0,Math.max(0,h));
  return [len(x+vx*t,y+vy*t),t];
}
function segment(ax,ay,bx,by,cx,cy){
  const dx=bx-ax,dy=by-ay,px=wrap(cx-ax,W),py=wrap(cy-ay,H);
  const f=clamp((px*dx+py*dy)/(dx*dx+dy*dy+.001),0,1);
  return sq(px-dx*f)+sq(py-dy*f);
}

function objPath(z){
  const o=z.o,hm=z.kind===2&&!o.mine&&o.homing?z.hm:null;
  let x=z.x,y=z.y,vx=val(o.vx,0),vy=val(o.vy,0);
  const p=[x,y,vx,vy];
  for(let k=1;k<=PN;k++){
    const t=(k-1)*PH;
    if(hm||z.kind===3&&z.hostile&&!o.on&&!o.returning){
      const a=bearing(wrap(m.vx*t*.87-x,W),wrap(m.vy*t*.87-y,H));
      const u=clip(bearing(vx,vy),a,(hm?val(hm.turnRate,95):z.turn)*DEG*PH);
      let v=len(vx,vy);
      if(hm)v=Math.min(val(hm.maxSpeed,cap),v+val(hm.acceleration,0)*PH);
      vx=Math.cos(u)*v;vy=Math.sin(u)*v;
    }
    if(z.kind===1||o.gravity){accel(x,y,vx,vy,0,t);vx+=gx*PH;vy+=gy*PH;}
    const v=len(vx,vy);if(v>cap){vx*=cap/v;vy*=cap/v;}
    x+=vx*PH;y+=vy*PH;p.push(x,y,vx,vy);
  }
  return p;
}

function collect(){
  const list=[],rs=V.rocks||[],sh=V.shots||[],dr=V.drones||[],zn=V.zones||[];
  tracks=[];dangers=[];rocks=[];leeched=false;
  for(let kind=1;kind<=4;kind++){
    const aa=kind===1?rs:kind===2?sh:kind===3?dr:zn;
    for(let j=0;j<aa.length&&j<220;j++){
      const o=aa[j],q=point(o),d=len(q.x,q.y);
      if(d>(kind===2?2490:1750))continue;
      q.kind=kind;q.end=o.left==null||kind===3&&o.left===0?99:o.left;
      q.damage=kind===1?2.35:kind===2?Math.max(.50,val(o.damage,1)):kind===4?2.1:
        o.type==="limpet"?3.4:o.type==="leech"?2.65:o.type==="swarmer"||o.type==="boarder"?3.1:1.08;
      q.riskR=q.r;q.burst=0;q.hostile=!o.mine||kind===1;q.hm=null;q.turn=105;q.hunter=0;q.follow=-1;
      if(kind===2){
        const wb=o.mine?base:enemyBase;
        let z=null,best=1e9;
        for(let k=0;k<2;k++){
          const w=wb[k];if(w.t!=="projectile")continue;
          const f=Math.abs(w.r-q.r)*2+Math.abs(w.dmg-val(o.damage,w.dmg))*.26+(!!w.a.homing!==!!o.homing?8:0);
          if(f<best){best=f;z=w;}
        }
        if(z&&best<13){
          q.hm=z.a.homing;
          if(z.a.explode){
            const b=z.a.explode;
            q.riskR=Math.max(q.r,val(b.proximity,0),val(b.radius,0)*.73);
            q.damage=Math.max(q.damage,val(b.damage,1));
            if(o.mine&&b.hurtsOwner)q.hostile=true;
          }
          if(!o.mine&&z.a.flak)q.riskR=Math.max(q.r,val(z.a.flak.radius,0)*.55);
          if(!o.mine&&z.a.status)q.damage+=1.7;
          if(!o.mine&&z.a.burst)q.burst=Math.min(57,val(z.a.burst.speed,260)*val(z.a.burst.lifetime,.5)*.35);
        }
      }
      if(kind===3){
        if(!o.mine&&o.type==="leech"&&o.on==="me")leeched=true;
        if(o.on||o.type==="decoy"||o.returning)q.hostile=false;
        if(q.hostile){
          if(o.type==="leech")q.hunter=6.9;
          else if(o.type==="limpet")q.hunter=8.3;
          else if(o.type==="boarder")q.hunter=5.4;
          else if(o.type==="swarmer")q.hunter=4;
        }
        for(let k=0;k<2;k++){
          const w=enemyBase[k];
          if(w.t!=="summon"||val(w.a.drone,"fighter")!==o.type)continue;
          q.turn=val(w.a.turnRate,180);
          if(q.hunter&&o.type==="leech")q.hunter=clamp(val(w.a.drainPerSecond,4)*val(w.a.drainTime,6)*.28,3.5,10);
          if(q.hunter&&o.type==="boarder")q.hunter=clamp(val(w.a.boardTime,4)*val(w.a.crewPerSecond,1)*1.35*(w.a.captives?1.25:1),3.5,13);
          if(q.hunter&&o.type==="swarmer")q.hunter=Math.max(3,val(w.a.damage,1)*1.28);
        }
      }
      if(kind===4&&!q.hostile)continue;
      const a=closest(q.x,q.y,val(o.vx,0)-m.vx,val(o.vy,0)-m.vy,Math.min(2.16,q.end));
      q.rank=Math.min(d*.79,a[0]+a[1]*53)-q.riskR-q.burst*.52-q.damage*4;
      if(kind===2&&!q.hostile)q.rank+=200;
      if(kind===3&&q.hostile)q.rank-=59+q.hunter*3;
      list.push(q);
    }
  }
  list.sort(function(a,b){return a.rank-b.rank;});
  const max=[0,11,15,8,4],counts=[0,0,0,0,0];
  for(let j=0;j<list.length&&tracks.length<31;j++){
    const q=list[j];if(counts[q.kind]>=max[q.kind])continue;
    counts[q.kind]++;q.p=objPath(q);tracks.push(q);
    if(q.kind===1)rocks.push(q);
    if(q.hostile&&q.rank<655&&dangers.length<19)dangers.push(q);
  }
}

function ray(x,y,tx,ty,t,pierce,projectiles,endR){
  const dx=wrap(tx-x,W),dy=wrap(ty-y,H),d=len(dx,dy);
  if(d<1)return true;
  const f=Math.max(0,1-(endR||0)*.82/d),xx=x+dx*f,yy=y+dy*f;
  if(segment(x,y,xx,yy,B.x,B.y)<sq(B.r+.55))return false;
  for(let j=0;j<cores.length;j++){
    const q=cores[j];
    if(q.o.left>t&&segment(x,y,xx,yy,q.x+q.vx*t,q.y+q.vy*t)<q.r*q.r)return false;
  }
  if(pierce)return true;
  const k=clamp(Math.round(t/PH),0,PN)*4,ar=projectiles?tracks:rocks;
  for(let j=0;j<ar.length;j++){
    const q=ar[j];
    if(projectiles&&(q.end<t||q.kind!==1&&(!q.hostile||q.kind>3)))continue;
    if(segment(x,y,xx,yy,q.p[k],q.p[k+1])<sq(q.r*.98))return false;
  }
  return true;
}

function clearance(x,y,t){
  let d=dist(x-B.x,y-B.y)-B.r-m.r;
  for(let j=0;j<cores.length;j++){
    const q=cores[j];
    if(q.o.left>t)d=Math.min(d,dist(x-q.x-q.vx*t,y-q.y-q.vy*t)-q.r-m.r);
  }
  return d;
}
function flare(x,y,t){
  if(!M.flares||!hazards.length)return false;
  const f=M.flares,bx=wrap(x-B.x,W),by=wrap(y-B.y,H),d=len(bx,by);
  if(d>f.reach+m.r||d<B.r-m.r)return false;
  const a=bearing(bx,by);
  for(let j=0;j<hazards.length;j++){
    const z=hazards[j];if(z.type!=="flare")continue;
    const age=z.phase==="warning"?t-z.left:t;
    if(age<-.059||z.phase==="firing"&&t>z.left+.13)continue;
    const front=(z.phase==="warning"?0:z.front)+age*f.speed;
    if(Math.abs(norm(a-z.angle))<=f.spreadDegrees*DEG*.5+m.r/Math.max(70,d)&&
       d<front+m.r+28&&d>front-f.thickness-m.r-30)return true;
  }
  return false;
}

function assess(){
  const ret={shot:0,drone:0,first:9,q:null,rock:0,flare:9,body:9,beam:0,beamPower:0};
  let x=0,y=0,vx=m.vx,vy=m.vy;passive=[x,y,vx,vy];
  for(let k=1;k<=PN;k++){
    const t=k*PH;
    accel(x,y,vx,vy,1,t-PH);vx+=gx*PH;vy+=gy*PH;
    const v=len(vx,vy);if(v>cap){vx*=cap/v;vy*=cap/v;}
    x+=vx*PH;y+=vy*PH;passive.push(x,y,vx,vy);
    if(ret.body===9&&clearance(x,y,t)<5)ret.body=t;
    if(ret.flare===9&&flare(x,y,t))ret.flare=t;
  }
  hunters=[];
  for(let j=0;j<dangers.length;j++){
    const q=dangers[j],p=q.p,r=q.riskR+m.r+(q.kind===2?9:q.kind===3?16:8);
    q.hit=9;q.miss=1e5;
    const n=q.hunter?PN:17;
    for(let k=0;k<=n;k++){
      const t=k*PH;if(q.end+.035<t)break;
      const i=k*4,x=wrap(p[i]-passive[i],W),y=wrap(p[i+1]-passive[i+1],H);
      let d=len(x,y);
      if(k&&d<r+94){
        const dx=wrap(p[i-4]-passive[i-4],W)-x,dy=wrap(p[i-3]-passive[i-3],H)-y;
        const f=clamp(-(x*dx+y*dy)/(dx*dx+dy*dy+.001),0,1);d=Math.min(d,len(x+f*dx,y+f*dy));
      }
      q.miss=Math.min(q.miss,d);
      if(d>r)continue;
      q.hit=t;
      if(q.kind===1&&t<.44)ret.rock=1;
      if(q.kind===2&&t<1.10)ret.shot+=q.damage*(1-.38*t);
      if(q.kind===3&&t<1.22)ret.drone+=q.damage;
      if(t<ret.first){ret.first=t;ret.q=q;}
      break;
    }
    if(q.hunter){
      q.sep=len(q.x,q.y);q.speed=len(q.o.vx,q.o.vy);
      const dd=(q.x*(m.vx-q.o.vx)+q.y*(m.vy-q.o.vy))/Math.max(1,q.sep);
      if(q.sep<Math.min(580,195+q.speed*1.64+m.r)&&
         (q.hit<2.64||q.sep<279||dd>40||q.miss<130)){
        q.urgency=q.hunter/(1+q.sep/285+Math.min(q.hit,3)*.26);
        q.droneA=bearing(q.o.vx,q.o.vy);q.droneTurn=q.turn*DEG*PH;
        hunters.push(q);
      }
    }
  }
  hunters.sort(function(a,b){return b.urgency-a.urgency;});
  if(hunters.length>2)hunters.length=2;
  for(let j=0;j<hunters.length;j++)hunters[j].follow=j;
  threats=[];
  if(e){
    const d=len(e.x,e.y),bear=bearing(-e.x,-e.y),xd=e.x/Math.max(d,1),yd=e.y/Math.max(d,1);
    const close=Math.max(0,(m.vx-e.vx)*xd+(m.vy-e.vy)*yd);
    for(let j=0;j<2;j++){
      const w=enemyBase[j],a=w.a;
      if(e.o.energy+.21<w.c&&w.t!=="channel")continue;
      const beam=w.t==="beam"||w.t==="channel"&&a.damagePerSecond>0;
      if(!beam&&w.t!=="projectile")continue;
      if(!beam&&(a.triggerRadius||a.orbit||a.spawnAt==="enemy"))continue;
      if(!beam&&a.sides&&a.sides.length&&a.sides[0]!==0)continue;
      const r=beam?w.range:Math.min(1110,w.reach+Math.min(1,Math.max(0,w.life))*close*.53);
      if(d>r+Math.max(420,close*.91))continue;
      const arc=a.autoAim?PI:Math.max(w.arc*.46,w.track);
      const sev=(w.nom+.48)/(1+.15*w.c)*(beam?1.34:1)*(a.homing?.59:1);
      threats.push({w,reach:r,arc,beam,sev});
      if(beam&&d<r+m.r*.77&&e.o.shutdown<=0&&
        (w.t!=="channel"||e.o.energy>.35||e.o.channelling)&&
        Math.abs(norm(e.angle-bear))<arc+Math.asin(clamp(m.r/Math.max(1,d),0,1))+.029&&
        ray(e.x,e.y,0,0,0,false,false,m.r)){
        ret.beam=Math.max(ret.beam,w.nom);
        const bursts=w.t==="channel"?Math.min(1.95,e.o.energy/Math.max(1,val(a.drainPerSecond,5)))*a.damagePerSecond:
          w.nom*Math.min(3.6,e.o.energy/Math.max(.5,w.c));
        ret.beamPower=Math.max(ret.beamPower,bursts);
      }
    }
  }
  return ret;
}

function lifeOf(w){
  const tr=base[1-w.i];
  return m.mode===1&&tr.t==="transform"?w.life*val(tr.a.lifetimeMultiplier,1):w.life;
}

function sense(){
  const sh=V.shots||[];
  for(let j=0;j<2;j++){
    const w=base[j],s=sensors[j],a=w.a;
    if(w.t==="channel"&&held[j]&&m.energy<.39)s.rest=T+.69;
    if(w.t!=="projectile"||w.life<=0||a.holdCharge||a.orbit||a.salvo||a.spawnAt==="enemy")continue;
    let best=null,age=1e9;
    const life=lifeOf(w);
    for(let k=0;k<sh.length&&k<230;k++){
      const o=sh[k];
      if(!o.mine||o.id===s.id||o.left==null||Math.abs(o.r-w.r)>Math.max(.30,w.r*.085))continue;
      const z=base[1-j];
      if(z.t==="projectile"&&Math.abs(z.r-w.r)<.34&&
        Math.abs(val(o.damage,w.dmg)-w.dmg)>Math.abs(val(o.damage,w.dmg)-z.dmg))continue;
      const u=life-o.left;
      if(u<-.025||u>dt+step*2||u>=age||T-u<=s.time+step*.69)continue;
      age=u;best=o;
    }
    if(best){
      s.id=best.id;s.time=T-clamp(age,0,dt+step);
      if(prev){
        const since=clamp(dt-age,0,dt);
        const hd=prev.a+clamp(prev.turn,-prev.rate*since,prev.rate*since),ca=Math.cos(hd),sa=Math.sin(hd);
        const px=xof(best)-best.vx*age+wrap(m.x-prev.x,W)*age/dt;
        const py=yof(best)-best.vy*age+wrap(m.y-prev.y,H)*age/dt;
        if(a.alternateMuzzles&&w.muzzles.length>1&&w.lanes.length===1){
          const y=py*ca-px*sa;
          let err=1e9,idx=-1;
          for(let k=0;k<w.muzzles.length;k++){
            const z=Math.abs(y-w.muzzles[k][1]-w.lanes[0].y);
            if(z<err){err=z;idx=k;}
          }
          if(idx>=0&&err<Math.max(5.7,w.r*1.6)){s.idx=(idx+1)%w.muzzles.length;s.known=true;}
          else if(s.known)s.idx=(s.idx+1)%w.muzzles.length;
        }
        if(!w.muzzles.length&&!a.homing&&!a.drift&&!a.gravity&&!a.aimsItself&&!a.spread&&
          age>=0&&age<=dt+step*.45&&Math.abs(norm(m.angle-prev.a))<.38){
          const lan=laneFor(w,bearing(px,py),hd);
          const cc=Math.cos(hd+lan.a),ss=Math.sin(hd+lan.a);
          const y=py*cc-px*ss,x=px*cc+py*ss;
          if(Math.abs(y-lan.y)<7.5&&x>m.r*.48&&x<m.r+w.r+25){
            const error=x-(m.r+w.r+2);
            s.x=s.x*.77+clamp(error,-9,14)*.23;s.n++;
          }
        }
      }
    }else if(prev&&held[j]&&!held[1-j]&&w.c>0&&!a.burstOnRelease&&
      prev.energy+regen*dt-m.energy>w.c*.69&&T-s.time>(j===0?.118:.234)){
      s.time=T-dt+prev.delays[j];
      if(s.known&&w.muzzles.length>1)s.idx=(s.idx+1)%w.muzzles.length;
    }
  }
}

function equip(){
  const out=[];
  for(let j=0;j<2;j++){
    const w=base[j],a=w.a,tr=base[1-j],ready=!m.ready||m.ready[keys[j]];
    const life=lifeOf(w),reach=m.mode===1&&tr.t==="transform"&&w.t==="projectile"?
      w.reach*val(tr.a.lifetimeMultiplier,1):w.reach;
    const idx=a.alternateMuzzles&&sensors[j].known&&T-sensors[j].time<5.0?sensors[j].idx:-1;
    let delay=Math.max(.006,step*.92);
    if(!ready){
      const due=sensors[j].time+(j===0?.125:.25)+step*.42-T;
      delay=w.t==="projectile"&&sensors[j].time>T-.51&&due>0?Math.max(delay,due):dt*.65;
    }
    if(w.t==="channel")delay=step;
    const launch=m.r+w.r+2+(sensors[j].n>=3?sensors[j].x*.75:0);
    out.push({w,a,j,life,reach,idx,ready,delay,mx:!w.muzzles.length?launch:idx<0?w.mx:w.muzzles[idx][0],
      my:idx<0?w.my:w.muzzles[idx][1],aim:0,now:0,tol:.04,hint:false,ok:false,value:0,eta:0,
      lane:null,off:0,look:reach,blocked:false});
  }
  return out;
}

function origin(t){return {x:m.vx*t+g0x*t*t*.5,y:m.vy*t+g0y*t*t*.5,vx:m.vx+g0x*t,vy:m.vy+g0y*t};}
function protectedAt(t){return e&&Math.max(e.o.shield,e.o.invulnerable)>t+.016;}
function blast(a){
  if(a.burst)return Math.min(a.burstOnRelease?86:107,val(a.burst.speed,280)*val(a.burst.lifetime,.5)*.59);
  if(a.zone)return val(a.zone.radius,50)*.85;
  if(a.well)return Math.max(val(a.well.coreRadius,0)+19,val(a.well.radius,110)*.59);
  if(a.flak)return val(a.flak.radius,45)*.79;
  if(a.explode)return a.fuse?val(a.explode.radius,45)*.92:val(a.explode.proximity,0);
  return 0;
}

function laneFor(w,a,h){
  let best=w.lanes[0],cost=1e9;
  for(let j=0;j<w.lanes.length;j++){
    const p=w.lanes[j],r=Math.abs(norm(a-h-p.a))+Math.abs(p.y)*.00175;
    if(r<cost){cost=r;best=p;}
  }
  return best;
}

function solveBolt(p,delay,target,py0){
  const w=p.w,a=p.a,s=origin(delay),path=target?target.p:ep,life=p.life>0?p.life:3.6;
  const mx=p.mx,my=p.my+val(py0,0);
  const seek=a.homing||a.drift,speed=seek?Math.max(w.s*.84,(w.s+val(seek.maxSpeed,w.s))*.5):w.s;
  const limit=Math.max(.017,Math.min(life,a.fuse?4.85:seek?4.26:2.53,target?Math.min(1.26,target.end-delay):5));
  let ax=0,ay=0;
  if(a.gravity){
    const v=at(path,delay+Math.min(limit,len(path[0],path[1])/Math.max(125,speed)));
    accel(s.x+wrap(v.x-s.x,W)*.43,s.y+wrap(v.y-s.y,H)*.43,0,0,0,delay+.25);ax=gx;ay=gy;
  }
  const ivx=s.vx*w.inh,ivy=s.vy*w.inh;
  function sample(t){
    const q=at(path,delay+t);
    const px=wrap(q.x-s.x,W)-ax*t*t*.5,py=wrap(q.y-s.y,H)-ay*t*t*.5;
    let f=1,x=px,y=py,a=0;
    for(let j=0;j<3;j++){
      x=px-ivx*t*f;y=py-ivy*t*f;
      a=bearing(x,y)-Math.atan2(my,mx+speed*t*f);
      const v=len(Math.cos(a)*speed+ivx,Math.sin(a)*speed+ivy);
      if(v<=cap+.025&&f>.999)break;
      f=Math.min(1,cap/Math.max(1,v));
    }
    x=px-ivx*t*f;y=py-ivy*t*f;
    a=bearing(x,y)-Math.atan2(my,mx+speed*t*f);
    return {a,res:len(x,y)-len(mx+speed*t*f,my),t};
  }
  let prev=sample(.004),best=prev;
  for(let k=1;k<=11;k++){
    const z=sample(limit*k/11);
    if(Math.abs(z.res)<Math.abs(best.res))best=z;
    if(z.res<=0&&prev.res>=0){
      let l=prev.t,h=z.t;
      for(let j=0;j<6;j++){
        const q=sample((l+h)*.5);if(q.res>0)l=q.t;else h=q.t;
      }
      best=sample((l+h)*.5);break;
    }
    prev=z;
  }
  if(a.fuse&&a.explode)best=sample(limit);
  if(!target&&a.burst&&!a.burstOnRelease&&Math.abs(best.res)>(e.r+w.r)*.91){
    const endpoint=sample(limit);
    if(Math.abs(endpoint.res)<e.r+blast(a)*.86)best=endpoint;
  }
  best.ok=Math.abs(best.res)<(target?target.r:e.r)+w.r+(target?0:blast(a))+(seek?133:7);
  return best;
}

function trace(p,h,delay,lane,mx,my,target){
  const w=p.w,a=p.a,s=origin(delay),h0=h+lane.a,ca=Math.cos(h0),sa=Math.sin(h0);
  let x=s.x+ca*mx-sa*(my+lane.y),y=s.y+sa*mx+ca*(my+lane.y);
  let vx=s.vx*w.inh+ca*w.s,vy=s.vy*w.inh+sa*w.s,v=len(vx,vy);
  if(v>cap){vx*=cap/v;vy*=cap/v;}
  const seek=a.homing||a.drift;
  const lim=Math.min(p.life>0?p.life:3.6,a.fuse?4.87:seek?4.23:2.56,target?target.end-delay:8);
  const path=target?target.p:ep,bonus=target?0:blast(a),r=target?target.r:e.r,dr=r+w.r;
  const hasEnd=a.fuse||a.burst&&!a.burstOnRelease;
  let best=-1e4,time=0,pp=at(path,delay);
  const inc=seek?.082:a.gravity?.061:.088;
  const cost=39+rocks.length*8+cores.length*10+(seek?16:0)+(a.gravity?18+wells.length*7:0);
  for(let t=0;t<lim-.001;){
    if(traceFuel<cost)break;
    traceFuel-=cost;
    const step=Math.min(inc,lim-t),nt=t+step,tt=delay+nt,q=at(path,tt);
    if(seek){
      const a1=bearing(wrap(q.x-x,W),wrap(q.y-y,H));
      if(a.homing){
        const u=clip(bearing(vx,vy),a1,val(seek.turnRate,90)*DEG*step);
        v=Math.min(val(seek.maxSpeed,cap),len(vx,vy)+val(seek.acceleration,0)*step);
        vx=Math.cos(u)*v;vy=Math.sin(u)*v;
      }else{
        vx+=Math.cos(a1)*val(seek.acceleration,0)*step;vy+=Math.sin(a1)*val(seek.acceleration,0)*step;
        v=len(vx,vy);const top=val(seek.maxSpeed,cap);
        if(v>top){vx*=top/v;vy*=top/v;}
      }
    }
    if(a.gravity){
      accel(x,y,vx,vy,0,t+delay);vx+=gx*step;vy+=gy*step;
      v=len(vx,vy);if(v>cap){vx*=cap/v;vy*=cap/v;}
    }
    const xx=x+vx*step,yy=y+vy*step,px=wrap(pp.x-x,W),py=wrap(pp.y-y,H);
    const dx=wrap(q.x-pp.x,W)-vx*step,dy=wrap(q.y-pp.y,H)-vy*step;
    const f=clamp(-(px*dx+py*dy)/(dx*dx+dy*dy+.001),0,1);
    const d=len(px+dx*f,py+dy*f),when=t+step*f;
    let margin=a.fuse?-10000:dr+(seek?4:1.1)-d;
    if(bonus>0&&(!hasEnd||nt>=lim-.002))margin=Math.max(margin,r+bonus-(hasEnd?dist(q.x-xx,q.y-yy):d));
    if(margin>0&&a.explode&&a.explode.hurtsOwner&&
      dist(xx-s.x-s.vx*nt,yy-s.y-s.vy*nt)<val(a.explode.radius,55)+m.r)margin=-45;
    if(!ray(x,y,xx,yy,tt,a.pierces||a.piercesRocks,false,0)){
      if(margin>0&&!a.fuse&&d<dr-1&&ray(x,y,x+vx*step*f,y+vy*step*f,tt,a.pierces||a.piercesRocks,false,0)){
        best=margin;time=when;
      }else if(!target&&(a.flak||a.well||a.explode&&!a.fuse||a.zone)){
        const b=a.flak||a.well||a.explode||a.zone,mm=r+val(b.radius,50)*.72-d;
        if(mm>best&&when>.038){best=mm;time=when;}
      }
      break;
    }
    if(margin>best){best=margin;time=when;}
    if(d<dr*.73&&margin>0&&!a.fuse)break;
    if(!seek&&!hasEnd&&t>time+.235&&f<.035&&margin<best-30)break;
    x=xx;y=yy;pp=q;t=nt;
  }
  return {ok:best>0,margin:best,time};
}

function testBolt(p,h,delay,target,lane0){
  const w=p.w,head=w.a.aimsItself?(e?bearing(e.x,e.y):target?bearing(target.x,target.y):h):h;
  const a=target?bearing(target.x,target.y):p.now+p.off;
  const lane=lane0||p.lane||laneFor(w,a,head),mx=p.mx;
  let best=null;
  if(w.cluster&&w.muzzles.length<=1){
    let ok=0;
    for(let k=0;k<w.lanes.length&&k<22;k++){
      const z=w.lanes[k];if(Math.abs(norm(z.a-lane.a))>.005)continue;
      const q=trace(p,head,delay,z,mx,p.my,target);
      if(q.ok)ok++;
      if(!best||q.margin>best.margin)best=q;
      if(target&&q.ok)return q;
    }
    if(best){best.count=ok;return best;}
  }
  if(w.muzzles.length>1&&p.idx<0&&w.a.alternateMuzzles){
    let worst=1e9;
    for(let k=0;k<w.muzzles.length&&k<4;k++){
      const q=trace(p,head,delay,lane,w.muzzles[k][0],w.muzzles[k][1],target);
      worst=Math.min(worst,q.margin);
      if(!best||q.margin>best.margin)best=q;
    }
    if(best.ok&&worst< -Math.max(5,(target?target.r:e.r)*.41))best.margin*=.57;
    return best;
  }
  best=trace(p,head,delay,lane,mx,p.my,target);
  if(!best.ok&&w.muzzles.length>1){
    for(let k=0;k<w.muzzles.length&&k<4;k++){
      if(k===p.idx)continue;
      const q=trace(p,head,delay,lane,w.muzzles[k][0],w.muzzles[k][1],target);
      if(p.idx>=0&&q.ok)q.margin-=Math.min(13,w.r+6.7);
      if(q.margin>best.margin){q.ok=q.margin>0;best=q;}
      if(best.ok&&!w.a.alternateMuzzles)break;
    }
  }
  if(!best.ok&&w.lanes.length>1){
    let other=null,cost=1e9;
    for(let k=0;k<w.lanes.length;k++){
      const z=w.lanes[k];if(z===lane)continue;
      const f=Math.abs(norm(a-head-z.a))+Math.abs(z.y)*.0018;
      if(f<cost){cost=f;other=z;}
    }
    if(other&&cost<.74){
      const q=trace(p,head,delay,other,mx,p.my,target);if(q.margin>best.margin)best=q;
    }
  }
  return best;
}

function planWeapon(p){
  const w=p.w,a=p.a,d=len(e.x,e.y),ux=e.x/Math.max(1,d),uy=e.y/Math.max(1,d);
  const closing=(m.vx-e.vx)*ux+(m.vy-e.vy)*uy;
  if(w.t==="projectile"){
    if(a.triggerRadius||a.orbit||a.spawnAt==="enemy"){
      p.aim=bearing(e.x,e.y);p.now=p.aim;p.ok=d<w.reach+e.r;p.value=w.use*(p.ok?1:.24);return;
    }
    const seek=a.homing||a.drift;
    if(!seek){
      const v=Math.min(cap,w.s+(m.vx*ux+m.vy*uy)*w.inh)-(e.vx*ux+e.vy*uy);
      const life=p.life>0?Math.min(2.05,p.life):2.05;
      p.look=clamp(v*life+e.r+m.r*.65+blast(a)*.55,p.reach*.31,p.reach+Math.max(260,life*315));
    }
    if(d>Math.max(p.reach,p.look)+Math.min(790,375+Math.max(0,closing)*.57))return;
    const future=dt+clamp(p.delay-dt,step,dt*.86)+dt*.11;
    let n=solveBolt(p,Math.min(.30,p.delay),null,0),f=solveBolt(p,future,null,0);
    p.lane=laneFor(w,f.a,m.angle);
    if(!w.cluster&&Math.abs(p.lane.y)>3.5&&w.lanes.length<10){
      n=solveBolt(p,Math.min(.30,p.delay),null,p.lane.y);f=solveBolt(p,future,null,p.lane.y);
    }
    p.off=p.lane.a;p.now=norm(n.a-p.off);p.aim=norm(f.a-p.off);p.eta=n.t;
    p.tol=clamp((e.r+w.r+Math.min(28,blast(a)*.49))/Math.max(31,d+w.inh*len(m.vx,m.vy)*n.t*.28),.014,.68);
    if(seek)p.tol=Math.max(p.tol,.25);
    p.hint=!a.aimsItself;p.ok=n.ok||f.ok;
    if(p.ok&&d<p.look+188&&(a.gravity||seek)&&Math.abs(norm(p.now-m.angle))<.56&&traceFuel>1200){
      let q=testBolt(p,p.now,p.delay,null,null);
      if(!q.ok&&!a.aimsItself&&traceFuel>4300){
        const eps=clamp(p.tol*.72,.025,.15),u=testBolt(p,p.now+eps,p.delay,null,null),v=testBolt(p,p.now-eps,p.delay,null,null);
        if(u.margin>q.margin&&u.margin>v.margin){p.now+=eps;p.aim+=eps;q=u;}
        else if(v.margin>q.margin){p.now-=eps;p.aim-=eps;q=v;}
      }
      if(q.margin> -9999){p.eta=q.time;p.ok=q.ok||n.ok&&q.margin>-Math.max(15,e.r*.65);}
    }
    p.blocked=segment(0,0,e.x,e.y,B.x,B.y)<sq(B.r+1.5);
    p.value=w.use*(p.ok?1.25:.42)*(seek?(d<580?.70:.88):1);
    if(a.burstOnRelease&&held[p.j]&&flight[p.j])p.value*=.78;
  }else if(w.t==="beam"||w.t==="channel"&&a.damagePerSecond>0){
    const charge=w.t==="beam"&&!a.firesOnRelease&&a.chargeTime>0?
      (m.charging==null?a.chargeTime:Math.max(0,m.charging)):0;
    const t=p.delay+charge+(w.arc>0?val(a.sweepTime,.5)*.42:0);
    const u=at(ep,t),v=at(ep,t+dt*1.17),s=origin(t),s1=origin(t+dt*1.17);
    p.now=bearing(wrap(u.x-s.x,W),wrap(u.y-s.y,H));p.aim=bearing(wrap(v.x-s1.x,W),wrap(v.y-s1.y,H));
    p.eta=t;p.hint=!a.autoAim;p.look=w.range+e.r*.62;
    p.tol=Math.asin(clamp((e.r+(a.look==="tendril"?val(a.width,3)*.75:0))/Math.max(e.r,d),0,.996))+w.track+w.arc*.45;
    p.blocked=segment(0,0,e.x,e.y,B.x,B.y)<sq(B.r+1.4);
    p.ok=dist(u.x-s.x,u.y-s.y)<w.range+e.r+m.r*.51&&ray(s.x,s.y,u.x,u.y,t,a.pierces,false,e.r);
    p.value=w.use*(p.ok?1.42:.56);
  }else if(w.t==="blink"&&a.pathDamage>0){
    p.now=bearing(e.x,e.y);p.aim=p.now;p.tol=(e.r+m.r)/Math.max(30,d);
    p.hint=d<w.reach+120;p.ok=d<w.reach+e.r;p.value=p.ok?.90:.25;
  }
  const need=w.c-m.energy;
  if(need>.024)p.value*=need<regen*.78?.64:.27;
  if(protectedAt(p.eta+.14))p.value*=.63;
  if(p.blocked&&!(a.homing||a.drift||a.bounces))p.value*=.54;
}

function around(r){
  let shots=0,drones=0,total=0,nearest=null,d0=1e9;
  for(let j=0;j<tracks.length;j++){
    const q=tracks[j],d=len(q.x,q.y);
    if(!q.hostile||d>r+q.r||q.kind!==2&&q.kind!==3)continue;
    if(q.kind===2)shots++;else drones++;
    total+=q.damage*(q.kind===3||q.o.homing||q.hit<1?.99:.24);
    if(d<d0){d0=d;nearest=q;}
  }
  return {shots,drones,total,nearest,d0};
}

function beamHit(p,h,delay,target,allowBlock){
  const w=p.w,a=p.a,path=target?target.p:ep;
  if(!path)return false;
  const r=target?target.r:e.r,extra=a.look==="tendril"?val(a.width,4)*.68:0;
  const charge=w.t==="beam"&&!a.firesOnRelease&&a.chargeTime>0?
    (m.charging==null?a.chargeTime:Math.max(0,m.charging)):0;
  const n=w.arc>0&&!target?7:1;
  for(let k=0;k<n;k++){
    const f=n===1?0:k/(n-1),t=delay+charge+f*val(a.sweepTime,.5);
    if(!target&&protectedAt(t))continue;
    const q=at(path,t),s=origin(t),dx=wrap(q.x-s.x,W),dy=wrap(q.y-s.y,H),d=len(dx,dy);
    if(d>w.range+r*.85+m.r*.51)continue;
    const a0=n>1?h+w.arc*(f-.5):h;
    const tol=Math.asin(clamp((r*.994+extra)/Math.max(1,d),0,.996));
    if(!a.autoAim&&Math.abs(norm(bearing(dx,dy)-a0))>tol+w.track+.010)continue;
    if(ray(s.x,s.y,q.x,q.y,t,a.pierces,!target&&!allowBlock&&w.arc===0&&w.t!=="channel",r))return true;
  }
  if(n>1&&!protectedAt(.39)){
    const t=delay+val(a.sweepTime,.5)*.44+charge,s=origin(t),q=at(path,t);
    const dx=wrap(q.x-s.x,W),dy=wrap(q.y-s.y,H),d=len(dx,dy);
    return d<=w.range+r*.67+m.r*.35&&
      Math.abs(norm(bearing(dx,dy)-h))<w.arc*.44+Math.asin(clamp(r/Math.max(1,d),0,1))*.70&&
      ray(s.x,s.y,q.x,q.y,t,a.pierces,false,r);
  }
  return false;
}

function guardPlan(p){
  const w=p.w,a=p.a,bolt=w.t==="projectile";
  if(w.c>m.energy+.01||p.delay>dt+step||a.firesOnRelease||a.holdCharge||
    a.burstOnRelease&&held[p.j]||bolt&&(a.spawnAt==="enemy"||a.triggerRadius||a.orbit)||
    !bolt&&w.t!=="beam"&&!(w.t==="channel"&&a.damagePerSecond>0))return null;
  let best=null,bv=0,checks=0;
  for(let j=0;j<dangers.length;j++){
    const q=dangers[j],o=q.o;
    if(q.kind!==2&&q.kind!==3||o.on||q.end<.061)continue;
    if(bolt&&q.kind===2&&!o.shootable&&!a.flak&&!a.tether&&!a.destroysProjectiles)continue;
    const d=len(q.x,q.y),max=bolt?Math.min(p.reach*1.03,q.hunter?480:615):w.range;
    if(d>max+q.r||d<1.9)continue;
    const urgent=(q.hit<1.22&&q.hit>Math.max(.024,p.delay))||(q.follow>=0&&d<229+m.r&&q.hit>p.delay);
    let u=q.damage*(urgent?1.35-.28*Math.min(1.3,q.hit):o.homing?.69:q.kind===3?.64:.16);
    if(q.follow>=0)u+=q.hunter*(urgent?.70:.28)/(1+d/390);
    u-=w.c*(bolt?.13:.083);
    if(bolt&&q.kind===3&&o.crew>w.dmg*1.35)u*=.67;
    if(Math.max(m.shield,m.invulnerable)>q.hit+.1&&q.kind===2)u*=.19;
    if(u<.55||u<bv*.76)continue;
    const s=origin(p.delay),v=at(q.p,p.delay),v1=at(q.p,p.delay+dt),s1=origin(p.delay+dt);
    const a0=bearing(wrap(v.x-s.x,W),wrap(v.y-s.y,H)),a1=bearing(wrap(v1.x-s1.x,W),wrap(v1.y-s1.y,H));
    let now=a0,aim=a1,lane=null,time=0;
    if(bolt){
      if(d>410&&q.hit>1.2||checks>=5)continue;
      checks++;
      const z=solveBolt(p,p.delay,q,0);
      if(!z.ok||z.t>q.hit+.067)continue;
      lane=laneFor(w,z.a,m.angle);now=z.a-lane.a;aim=now+norm(a1-a0)*.71;time=z.t;
    }
    const tol=clamp((q.r+(bolt?w.r:0))/d,.011,.62)+(bolt?0:w.track+w.arc*.36);
    const turn=a.autoAim?0:Math.max(0,Math.abs(norm(now-m.angle))-tol)/Math.max(.15,m.turnRate);
    if(turn+time>q.hit+.137||turn>(q.follow>=0?.99:.83)||turn+time>q.end+.023)continue;
    u/=1+turn*1.41+time*.57;
    if(u>bv){bv=u;best={q,now,aim,tol,u,lane,urgent};}
  }
  return best;
}

function pickupValue(p){
  const n=(p.o.name||"").toLowerCase(),h=clamp((HP-m.crew)/Math.max(1,HP),0,1);
  const en=clamp(1-m.energy/Math.max(1,battery),0,1);
  if(n.includes("heal")||n.includes("crew")||n.includes("repair")||n.includes("med"))return .16+3.35*h;
  if(n.includes("energy")||n.includes("battery")||n.includes("charge"))return .24+1.93*en;
  if(n.includes("shield")||n.includes("invul")||n.includes("damage"))return 1.23;
  return .65;
}

function navigate(){
  focus=null;
  let total=0,weight=0,ram=0;
  for(let j=0;j<2;j++){
    const p=plans[j],w=p.w;
    if(e)planWeapon(p);
    if(p.hint&&(!focus||p.value>focus.value))focus=p;
    const q=w.use*(w.t==="summon"?.41:p.a.homing?.68:1);
    if(q>0&&p.reach>0){
      let r=p.reach;
      if(w.t==="projectile"&&!p.a.homing&&!p.a.drift&&!p.a.orbit&&!p.a.triggerRadius)
        r=Math.min(r+w.inh*m.maxSpeed*Math.min(.73,Math.max(0,p.life)*.46),1020);
      total+=q*r;weight+=q;
    }
    if(w.t==="buff")ram=val(w.a.ramDamage,0);
  }
  const reach=weight>0?total/weight:290,top=Math.max(1,m.maxSpeed);
  let pref=clamp(reach*.56,95,449),armed=1;
  const rear=focus&&focus.w.t==="projectile"&&Math.abs(norm(focus.off))>2.19;
  if(focus&&focus.w.t==="channel")pref=clamp(focus.reach*.80,120,552);
  if(focus&&focus.w.t==="beam")pref=clamp(focus.reach*(focus.w.arc>.2?.67:.75),105,520);
  if(focus&&focus.w.t==="projectile"&&focus.reach<355)pref=clamp(focus.reach*.61,106,218);
  if(rear)pref=Math.max(pref,Math.min(focus.reach*.73,540));
  if(focus&&focus.w.c>0){
    const deficit=focus.w.c-m.energy;
    if(deficit>regen*.38)armed=clamp(1-(deficit-regen*.38)/Math.max(2.8,regen*1.51),.30,1);
    if(leeched&&deficit>0)armed=Math.min(armed,.43);
    if(e&&armed<.72&&reach>350)pref+=Math.min(120,reach*.19)*(1-armed);
  }
  if(ram>0&&(weight<.61||m.buff>0))pref=Math.min(pref,m.r+(e?e.r:25)+17);
  let d=0,px=0,py=0,vx=0,vy=0,kind=0,close=0,nearLine=true,orient=false;
  if(e){
    d=len(e.x,e.y);
    close=((m.vx-e.vx)*e.x+(m.vy-e.vy)*e.y)/Math.max(1,d);
    const lag=clamp((d-pref*.91)/(top+170),.062,1.98),q=at(ep,lag);
    px=wrap(q.x,W);py=wrap(q.y,H);vx=q.vx;vy=q.vy;
    if(focus){
      const soon=clamp(.33+Math.abs(norm(focus.aim-m.angle))/Math.max(1.32,m.turnRate)*.73,.32,1.43);
      const r=Math.max(focus.reach*.64,Math.min(reach+225,focus.look));
      orient=d<r+Math.max(155,Math.max(0,close)*soon+72);
      nearLine=!focus.blocked;
    }
  }else if(mem&&T-mem.t<5.0&&vanish>mem.t){
    const t=clamp(T-mem.t,0,2.05);
    px=wrap(mem.x-m.x+mem.vx*t,W);py=wrap(mem.y-m.y+mem.vy*t,H);vx=mem.vx;vy=mem.vy;
    d=len(px,py);pref=157;kind=1;
  }else{
    const a=bearing(-B.x,-B.y),h=a+(m.vx*Math.sin(a)-m.vy*Math.cos(a)>0?-1:1)*1.30;
    px=Math.cos(h)*top*1.65;py=Math.sin(h)*top*1.65;vx=m.vx*.40;vy=m.vy*.40;
    d=len(px,py);pref=124;kind=2;
  }
  let pickup=null,best=.43;
  for(let j=0;j<powers.length;j++){
    const q=powers[j],o=q.o,di=len(q.x,q.y);
    if(o.arriving>1.27||di>1150||o.left<di/Math.max(74,top)*.72)continue;
    const u=pickupValue(q)/(1+di/308)*(e&&d<pref*1.37?(armed<.7?.90:.64):1.23);
    if(u>best&&(di<d*.73+148||u>.91||!e)&&segment(0,0,q.x,q.y,B.x,B.y)>sq(B.r+m.r+37)){
      best=u;pickup=q;
    }
  }
  if(pickup){
    const l=clamp(len(pickup.x,pickup.y)/(top+98),0,1.4);
    vx=val(pickup.o.vx,0);vy=val(pickup.o.vy,0);px=pickup.x+vx*l;py=pickup.y+vy*l;kind=3;pref=0;
  }
  const bd=len(B.x,B.y),safeR=B.r+m.r+clamp(Math.sqrt(Math.max(0,B.o.gm)/(B.r+150))*.27,33,145)+36;
  let routed=false;
  const dl=len(px,py);
  if(dl>32&&bd<dl+safeR&&segment(0,0,px,py,B.x,B.y)<sq(safeR*.94)){
    const h=bearing(-B.x,-B.y),z=bd>safeR?Math.acos(clamp(safeR/bd,0,1)):.57;
    const aa=h+z+.25,ab=h-z-.25,r=safeR*1.26;
    const ax=B.x+Math.cos(aa)*r,ay=B.y+Math.sin(aa)*r,bx=B.x+Math.cos(ab)*r,by=B.y+Math.sin(ab)*r;
    const a=bearing(ax,ay),b=bearing(bx,by),h0=bearing(m.vx,m.vy),v=len(m.vx,m.vy);
    const aa0=len(ax,ay)+len(px-ax,py-ay)+Math.abs(norm(a-h0))*v*.55+Math.abs(norm(a-m.angle))*top*.12;
    const bb0=len(bx,by)+len(px-bx,py-by)+Math.abs(norm(b-h0))*v*.55+Math.abs(norm(b-m.angle))*top*.12;
    if(aa0<bb0){px=ax;py=ay;}else{px=bx;py=by;}
    vx=0;vy=0;routed=true;
  }
  const l=Math.max(1,len(px,py)),ux=px/l,uy=py/l;
  let push=routed?top*.98:clamp((l-pref)*1.76,-top*.65,top*.98);
  if(kind===2)push=top*.52;
  if(rear&&kind===0&&!routed&&focus.ok&&d<pref*1.06)push=Math.min(push,-top*.30);
  if(e&&kind===0&&!routed&&protectedAt(.54)&&focus&&focus.w.t==="beam"&&focus.w.c>0&&
    !m.shield&&e.o.shield>.70&&m.energy<battery*.62&&d<pref*1.2)push-=top*.19;
  const follow=routed?0:clamp(1.08-(l-pref)/(top*2.9+106),.27,1);
  vx=vx*follow+ux*push;vy=vy*follow+uy*push;
  if(e&&focus&&d<reach+Math.max(545,top*1.85)&&kind===0&&!(ram>0&&m.buff>0)&&d>45&&
    (!routed||nearLine&&orient)){
    const ex=e.x/d,ey=e.y/d,tx=-ey,ty=ex;
    const exit=e.vx*ex+e.vy*ey,lat=m.vx*tx+m.vy*ty,rel=lat-e.vx*tx-e.vy*ty;
    if(side===0||T>sideUntil){
      let s=lat*.83+rel*.41;
      if(Math.abs(s)<top*.29)s+=Math.sin(norm(bearing(-e.x,-e.y)-e.angle))*top*.88;
      if(Math.abs(s)<11)s+=Math.sin(norm(m.angle-bearing(e.x,e.y)))*top*.77;
      if(bd<safeR*1.92)s-=clamp((tx*(B.x-m.vx*.52)+ty*(B.y-m.vy*.52))/(safeR+1),-1,1)*top*1.1;
      side=s>=0?1:-1;sideUntil=T+1.72;
    }
    const escape=clamp((exit/top-.57)*2.35,0,1),z=1-clamp((d-reach-180)/(top*1.41+90),0,1);
    const chan=focus.w.t==="channel",short=focus.w.t==="projectile"&&focus.reach<355;
    let sw=(chan?.56:short?.58:.50)*z*(1-escape*.94);
    const cp=closest(e.x,e.y,e.vx-m.vx,e.vy-m.vy,.98);
    if(close>top*.91&&cp[0]<pref*.78&&d>pref)sw=Math.min(.94,sw+.28);
    if(e.o.shutdown>.32||e.o.frozen>.42||e.o.crew<m.crew*.36&&m.energy>battery*.27)sw*=.58;
    if(d<pref*.63)sw*=.84;
    if(routed)sw*=.52;
    if(rear)sw*=.72;
    const side0=Math.abs(focus.off)>.90&&Math.abs(focus.off)<1.98?(focus.off>0?-1:1):side;
    const k=Math.max(0,top*sw-(vx*tx+vy*ty)*side0*.69);
    vx+=tx*side0*k;vy+=ty*side0*k;
  }
  let escapeAngle=null;
  if(hunters.length){
    const q=hunters[0],d0=Math.max(1,q.sep),a=bearing(-q.x,-q.y);
    const pressure=clamp(1.15-d0/(315+q.speed*.96),.07,.90);
    let cost=1e9;
    for(let j=-2;j<=2;j++){
      const t=a+j*.51,c=Math.cos(t),s=Math.sin(t),x=c*top*1.15,y=s*top*1.15;
      const b=segment(0,0,x,y,B.x,B.y),turn=Math.abs(norm(t-m.angle));
      const away=e&&(armed<.72||m.crew<HP*.29)?clamp((c*e.x+s*e.y)/Math.max(d,1),-1,1):0;
      const err=Math.abs(norm(t-a))*.63+turn*.23+(top-m.vx*c-m.vy*s)/Math.max(130,top)*.40+away*.45+
        (b<sq(safeR*.89)?2.75:0);
      if(err<cost){cost=err;escapeAngle=t;}
    }
    const f=clamp(pressure*(q.o.type==="leech"&&leeched?.41:.70)*(armed<.7?1.18:1),.07,.75);
    vx=vx*(1-f)+Math.cos(escapeAngle)*top*f;vy=vy*(1-f)+Math.sin(escapeAngle)*top*f;
  }
  const v=len(vx,vy),limit=top*(routed?.985:1);
  if(v>limit){vx*=limit/v;vy*=limit/v;}
  let ax=vx-m.vx-g0x*.43,ay=vy-m.vy-g0y*.43;
  if(bd<safeR*1.4){
    const rad=(-m.vx*B.x-m.vy*B.y)/Math.max(1,bd),kick=clamp((safeR*1.31-bd)*1.82+Math.max(0,-rad)*.50,0,515);
    ax-=B.x/Math.max(1,bd)*kick;ay-=B.y/Math.max(1,bd)*kick;
  }
  return {a:bearing(ax,ay),ux,uy,vx,vy,ax,ay,reach,pref,d,close,routed,pickup,kind,safeR,armed,escapeAngle,
    engage:!!(e&&(orient||!routed&&d<reach+top*.75+65)),
    softAim:routed&&!nearLine&&!(focus&&focus.ok),ram:ram>0&&(m.buff>0||m.energy>=base[0].c+base[1].c)};
}

function fastLead(x,y,vx,vy,speed,max){
  const aa=vx*vx+vy*vy-speed*speed,bb=x*vx+y*vy,cc=x*x+y*y,disc=bb*bb-aa*cc;
  if(disc>0){
    const v=Math.sqrt(disc)-bb;if(v>1)return clamp(cc/v,.009,max);
  }
  return clamp(Math.sqrt(cc)/Math.max(100,speed),.009,max);
}

function pathAim(k,x,y,vx,vy){
  const p=focus,w=p.w,i=k*4,dx=wrap(ep[i]-x,W),dy=wrap(ep[i+1]-y,H);
  if(w.t!=="projectile")return bearing(dx,dy);
  let rvx=ep[i+2]-vx*w.inh,rvy=ep[i+3]-vy*w.inh;
  const max=p.life>0?Math.min(1.45,p.life):1.45;
  let t=fastLead(dx,dy,rvx,rvy,Math.max(115,w.s),max),speed=w.s;
  if(w.s+len(vx,vy)*w.inh>cap+20){
    const ux=dx+rvx*t,uy=dy+rvy*t,d=Math.max(1,len(ux,uy));
    const v=len(w.s*ux/d+vx*w.inh,w.s*uy/d+vy*w.inh);
    if(v>cap){
      rvx=ep[i+2]-vx*w.inh*cap/v;rvy=ep[i+3]-vy*w.inh*cap/v;speed=w.s*cap/v;
      t=fastLead(dx,dy,rvx,rvy,Math.max(115,speed),max);
    }
  }
  return bearing(dx+rvx*t,dy+rvy*t)-p.off-Math.atan2(p.my,Math.max(22,speed*t+p.mx));
}

function motion(){
  const list=[],a0=m.angle,rate=m.frozen>0?0:m.turnRate;
  function add(a,on,style){
    a=norm(a);
    for(let j=0;j<list.length;j++){
      const p=list[j];if(p.on===on&&p.style===style&&Math.abs(norm(p.a-a))<.033)return;
    }
    list.push({a,on,style});
  }
  const plane=!!(e&&focus&&nav.engage),bd=len(B.x,B.y);
  add(nav.a,true,0);add(nav.a,false,0);add(a0,true,0);add(a0,false,0);
  if(plane){
    add(focus.now,true,1);add(focus.now,false,1);add(focus.aim,true,1);add(focus.aim,false,1);add(nav.a,true,3);
  }
  if(bd<nav.safeR*3.12||defense.body<2.23){
    const h=bearing(-B.x,-B.y);add(h,true,0);add(h+.54,true,0);add(h-.54,true,0);
  }
  if(defense.flare<1.30){
    const h=bearing(-B.x,-B.y);
    add(h+1.49,true,3);add(h-1.49,true,3);
  }
  for(let j=0;j<2;j++){
    const g=guards[j];if(g&&g.u>.71&&!plans[j].a.autoAim){add(g.now,false,2);add(g.aim,true,2);}
  }
  if(nav.escapeAngle!=null){
    add(nav.escapeAngle,true,0);add(nav.escapeAngle+.60,true,0);add(nav.escapeAngle-.60,true,0);
  }
  if(defense.q&&defense.q.kind===2&&defense.first<.96){
    const o=defense.q.o,a=bearing(o.vx-m.vx,o.vy-m.vy);add(a+PI*.5,true,3);add(a-PI*.5,true,3);
  }
  add(nav.a+.37,true,0);add(nav.a-.37,true,0);add(nav.a+.78,true,0);add(nav.a-.78,true,0);
  add(nav.a+1.38,true,0);add(nav.a-1.38,true,0);
  add(a0+rate*dt,true,0);add(a0-rate*dt,true,0);add(bearing(-m.vx,-m.vy),true,0);
  if(plane){
    const b=bearing(e.x,e.y);
    add(b+PI*.55,true,3);add(b-PI*.55,true,3);
    if(Math.abs(norm(focus.now-focus.aim))>.057)add(focus.now+norm(focus.aim-focus.now)*.50,false,1);
    for(let j=0;j<2;j++){
      const p=plans[j];if(p!==focus&&p.hint&&p.ok&&p.value>.33){add(p.now,false,2);add(p.now,true,2);}
    }
  }else if(e&&nav.engage)add(bearing(e.x,e.y),true,0);
  const n=bd<nav.safeR*2.34||defense.body<2.4?23:17;
  const stride=65+dangers.length*6+hunters.length*21+wells.length*12+walls.length*4;
  const count=Math.min(list.length,Math.max(14,Math.floor(112000/(stride*n))));
  const prot=Math.max(m.shield,m.invulnerable),r=m.r,sd=Math.max(130,m.maxSpeed),tv=len(nav.vx,nav.vy);
  const enemyEnabled=e&&e.o.shutdown<1.29,hcount=hunters.length;
  const protectRisk=m.crew<=3?1.50:1;
  const flareWeight=2.95+(e&&nav.d<620?1.45:0)+(bd<nav.safeR*1.9?1.4:0);
  let winner=null,best=-1e12,bTime=9;
  for(let j=0;j<count;j++){
    const u=list[j],hits=[],seek=[];
    for(let k=0;k<dangers.length;k++)hits.push(0);
    for(let k=0;k<hcount;k++){
      const q=hunters[k];seek.push({x:q.x,y:q.y,a:q.droneA,cost:0});
    }
    let x=0,y=0,vx=m.vx,vy=m.vy,a=a0,first=a0;
    let body=0,wall=0,rock=0,contact=0,exposure=0,align=0,access=0,flares=0,vr=0,prog=0,impact=9;
    let prevT=0;
    for(let k=1;k<=n;k++){
      const t=k*PH,i=k*4;
      accel(x,y,vx,vy,1,prevT);
      let goal=u.a,on=u.on;
      const dynamic=plane&&(u.style===1&&k>2||u.style===3&&k>5);
      if(dynamic)goal=pathAim(k-1,x,y,vx,vy);
      if(k>6||dynamic&&k>3){
        const ax=nav.vx-vx-gx*.39,ay=nav.vy-vy-gy*.39;
        if(!dynamic&&k>7){
          goal=bearing(ax,ay);
          if(plane&&nav.armed>.46&&k>8&&len(ax,ay)<m.maxSpeed*.70){
            const f=pathAim(k-1,x,y,vx,vy);if(Math.abs(norm(f-a))<.80)goal=f;
          }
        }
        on=ax*Math.cos(a)+ay*Math.sin(a)>(k<6?-8:12);
      }
      const old=a;a=clip(a,goal,m.shutdown>prevT?0:rate*PH);if(k===1)first=a;
      if(m.shutdown>prevT)on=false;
      if(on){
        const f=m.thrust*(1+sling*(val(ss.thrustMultiplier,1)-1))*PH,mid=(old+a)*.5;
        vx+=Math.cos(mid)*f;vy+=Math.sin(mid)*f;
        const v=len(vx,vy),top=m.maxSpeed*(1+sling*(val(ss.maxSpeedMultiplier,1)-1));
        if(v>top&&top>0){vx*=top/v;vy*=top/v;}
      }
      vx+=gx*PH;vy+=gy*PH;
      const v=len(vx,vy);
      if(v>cap){vx*=cap/v;vy*=cap/v;}
      const ox=x,oy=y;x+=vx*PH;y+=vy*PH;
      const clear=clearance(x,y,t);
      if(clear<89+v*.05){
        const d=Math.min(clear,clearance((ox+x)*.5,(oy+y)*.5,t-PH*.5));
        if(d<3){impact=Math.min(impact,t);body=Math.max(body,(160-d*.44)/(1+t*.52));}
        else{const f=clamp(1-d/(55+v*.065),0,1);body=Math.max(body,f*f*30.5/(1+t*.45));}
      }
      if(k>=13&&clear<248&&clear>0){
        const bx=wrap(x-B.x,W),by=wrap(y-B.y,H),r0=Math.max(1,len(bx,by)),inward=-(bx*vx+by*vy)/r0;
        if(inward>97){
          const req=inward*(.46+Math.min(1.06,Math.abs(norm(a-bearing(bx,by)))/Math.max(1.14,rate)*.45));
          if(req>clear)body=Math.max(body,clamp((req-clear)*.063,0,19));
        }
      }
      if(t>prot&&!flares&&hazards.length&&flare(x,y,t))flares=flareWeight/(1+t*.72);
      for(let l=0;l<dangers.length;l++){
        const q=dangers[l];if(t>q.end+.035||q.follow>=0)continue;
        const p=q.p,dx=wrap(x-p[i],W),dy=wrap(y-p[i+1],H),rr=q.riskR+r;
        const pad=q.kind===1?13:q.kind===2?(q.o.homing?25:12+q.burst*.47):q.kind===3?23:18;
        if(dx*dx+dy*dy>sq(rr+pad+35))continue;
        let d=len(dx,dy);
        if(q.kind!==4){
          const ax=wrap(ox-p[i-4],W)-dx,ay=wrap(oy-p[i-3],H)-dy;
          const f=clamp(-(dx*ax+dy*ay)/(ax*ax+ay*ay+.001),0,1);d=Math.min(d,len(dx+ax*f,dy+ay*f));
        }
        let f=clamp((rr+pad-d)/pad,0,1);
        if(t<prot&&q.kind!==1)f*=.12;
        if(q.kind===1)rock=Math.max(rock,f*f*(2.65+len(vx-p[i+2],vy-p[i+3])*.012)/(1+t*.47));
        else{
          const z=q.kind===2?(q.o.homing?1.76:1.92):q.kind===3?1.09:1.22;
          hits[l]=Math.max(hits[l],f*f*q.damage*z/(1+t*(q.kind===2?1.01:.64)));
        }
      }
      for(let l=0;l<hcount;l++){
        const q=hunters[l],s=seek[l];if(q.end+.04<t)continue;
        const a=bearing(wrap(x-s.x,W),wrap(y-s.y,H));
        s.a=clip(s.a,a,q.droneTurn);
        const xx=s.x+Math.cos(s.a)*q.speed*PH,yy=s.y+Math.sin(s.a)*q.speed*PH;
        const d=dist(x-xx,y-yy),limit=r+q.r,margin=53+q.speed*.086;
        if(d<limit+margin&&!(t<prot&&q.o.type!=="leech")){
          const f=clamp((limit+margin-d)/margin,0,1.13);
          s.cost=Math.max(s.cost,q.hunter*f*f/(1+t*.61));
        }
        s.x=xx;s.y=yy;
      }
      if(walls.length&&k%2===1){
        for(let l=0;l<walls.length;l++){
          const q=walls[l],o=q.o;
          if(o.left>t&&segment(q.x,q.y,q.x+o.dx,q.y+o.dy,x,y)<sq(r+8))wall=Math.max(wall,4.4/(1+t));
        }
      }
      if(e){
        const dx=wrap(ep[i]-x,W),dy=wrap(ep[i+1]-y,H),d=len(dx,dy),rr=r+e.r+10;
        if(d<rr+46&&t>prot&&!nav.ram)contact=Math.max(contact,clamp((rr+46-d)/45,0,1.53)*2.95/(1+.48*t));
        if(d<rr+12&&nav.ram)contact=Math.min(contact,-3.15/(1+t*.42));
        if(k%2===0&&plane&&d<Math.max(nav.reach,focus.look)+295){
          const h=pathAim(k,x,y,vx,vy),err=Math.abs(norm(h-a));
          const clearLine=segment(x,y,x+dx,y+dy,B.x,B.y)>sq(B.r+2);
          const r0=focus.w.t==="projectile"?Math.max(focus.reach*.65,Math.min(focus.look,nav.reach+266)):focus.look+e.r*.31;
          const f=clamp(1.09-Math.max(0,d-r0)/(140+sd*.48),.16,1.09)*(clearLine?1:focus.a.homing?.54:.23);
          const tol=focus.w.track+focus.w.arc*.33+clamp((e.r+focus.w.r)/Math.max(32,d),.013,.56);
          align+=f*(1-Math.min(2.25,Math.max(0,err-tol*.45))*.58)/(1+t*.73);
          if(d<r0+36&&clearLine&&!protectedAt(t+.1)){
            const z=clamp(1-err/(tol+.25+t*.092),0,1);access+=z*f/(1+1.58*t);
          }
        }
        if(enemyEnabled&&t>prot&&k<=12&&k%2===0&&e.o.shutdown<t&&threats.length){
          let top=0;
          for(let l=0;l<threats.length;l++){
            const q=threats[l];if(d>q.reach+r+65)continue;
            const ex=e.angle+mem.turn*Math.min(.32,t*.70);
            let a=bearing(-dx,-dy);
            if(!q.beam){
              const rx=vx-ep[i+2]*q.w.inh,ry=vy-ep[i+3]*q.w.inh;
              const f=fastLead(-dx,-dy,rx,ry,Math.max(120,q.w.s),Math.min(1.1,q.w.life||.9));
              a=bearing(-dx+rx*f,-dy+ry*f);
            }
            const band=q.beam?.29:.29+t*.17;
            const cone=q.arc+Math.asin(clamp(r/(d+1),0,1))+.076,err=Math.abs(norm(a-ex));
            if(err<cone+band){
              const r0=clamp((q.reach+r+65-d)/94,0,1),f=clamp((cone+band-err)/band,0,1);
              top=Math.max(top,f*r0*Math.min(2.12,.50*q.sev)/(1+t*1.90));
            }
          }
          exposure+=top;
        }
      }
      if(k%3===0){
        vr+=len(vx-nav.vx,vy-nav.vy)/sd/(1+t*.39);
        prog+=(vx*nav.ux+vy*nav.uy)/sd/(1+t*.56);
      }
      prevT=t;
    }
    let damage=0,fire=0,track=0,block=0,huntRisk=0;
    for(let k=0;k<hits.length;k++)damage+=hits[k];
    for(let k=0;k<seek.length;k++)huntRisk+=seek[k].cost;
    if(!m.shutdown){
      for(let k=0;k<2;k++){
        const p=plans[k],w=p.w,g=guards[k],hh=clip(a0,u.a,rate*clamp(p.delay,step,dt));
        if(plane&&p.hint&&p.value>0){
          const err=Math.abs(norm(first-p.aim)),early=Math.abs(norm(hh-p.now)),wt=clamp(p.value,.12,3.08);
          track=Math.max(track,wt*(1-clamp(err/(.75+p.tol),0,1)));
          const paid=w.t==="channel"?m.energy>.36:m.energy>=w.c-.001&&p.delay<dt+step*.52;
          if(paid&&p.ok&&!protectedAt(p.eta+.085)){
            const f=clamp(1-early/Math.max(.023,p.tol*.94+.014),0,1);
            if(f>0)fire=Math.max(fire,(1.12+Math.min(w.nom,4)*.46)*(.73+.27*f)*clamp(wt,.55,1.68));
          }
        }
        if(g){
          const r=Math.abs(norm(g.now-hh)),er=Math.abs(norm(g.aim-first));
          if(r<g.tol+.014){
            block=Math.max(block,g.u*1.04);
            if(g.q.follow>=0)huntRisk-=seek[g.q.follow].cost*.52;
          }else if(er<.66)block=Math.max(block,g.u*.38*(1-er/.66));
        }
      }
    }
    const high=clamp((damage*.65-m.crew*.55)/Math.max(2,m.crew),0,1.4);
    const s=-body-protectRisk*(damage*(1+high)+exposure*(plane?1.02:.75)+wall+flares)-rock-contact-
      Math.max(0,huntRisk)+nav.armed*(align*(plane?(nav.softAim?.41:.69):.18)+access*(nav.softAim?.47:.93))+
      fire+track*.98+block-vr*(nav.kind===3?1.12:plane?.86:1.06)+prog*(plane?(nav.routed?.40:.22):.63)-
      (u.on&&tv<12?.12:0)-Math.abs(norm(first-a0))*.026+
      (lastA!=null&&Math.abs(norm(u.a-lastA))<.101?.072:0);
    if(s>best){best=s;winner=u;bTime=impact;}
  }
  if(!winner)winner={a:nav.a,on:false,style:0};
  winner.first=clip(a0,winner.a,rate*dt);winner.body=bTime;
  return winner;
}

function ownShot(p,o){
  return o.mine&&Math.abs(o.r-p.w.r)<=Math.max(.46,p.w.r*.16)&&
    !(p.life>0&&o.left!=null&&o.left>p.life+.19);
}
function burstState(p){
  const sh=V.shots||[],j=p.j,a=p.a;
  let q=null;
  for(let k=0;k<sh.length&&k<230;k++){
    const o=sh[k];if(ownShot(p,o)&&(!q||o.left>q.left)&&
      (!flight[j]||flight[j].id==null||flight[j].id===o.id))q=o;
  }
  if(q&&flight[j])flight[j].id=q.id;
  if(!q){if(flight[j]&&T-flight[j].t<dt*.82)return 1;flight[j]=null;return 0;}
  if(!flight[j]&&!held[j])return 0;
  if(q.left!=null&&q.left<dt*.65)return -1;
  let target=e;
  if(flight[j]&&flight[j].target!=null){
    target=null;
    for(let k=0;k<tracks.length;k++){
      const b=tracks[k];
      if(!b.o.mine&&b.kind===flight[j].kind&&b.o.id===flight[j].target){
        target={x:b.x,y:b.y,r:b.r,vx:b.o.vx,vy:b.o.vy};break;
      }
    }
  }
  if(!target)return -1;
  const x=wrap(target.x-xof(q),W),y=wrap(target.y-yof(q),H);
  const vx=target.vx-q.vx,vy=target.vy-q.vy,d=len(x,y),r=blast(a),c=closest(x,y,vx,vy,.48);
  if(a.well||a.zone){
    if(d<r+target.r&&(c[1]<dt*.98||d<r*.65||q.left<.23))return -1;
  }else if(a.burst){
    const hit=target.r+q.r,f=clamp(c[1],0,dt*.78),short=len(x+vx*f,y+vy*f);
    if(c[0]>hit*.91&&c[1]<dt*1.35&&d<r+target.r*.70&&short<r+target.r*.56)return -1;
    if(target===e&&d<r*.81&&c[1]<dt*.65&&protectedAt(c[1])&&!protectedAt(.42))return -1;
  }
  return 1;
}

function defendBeam(p,h,t){
  const q=around(p.w.range),g=guards[p.j],a=p.a;
  if(a.autoAim&&a.everyShot&&q.shots&&(q.total>=.85||p.w.c<=1))return true;
  if(g&&beamHit(p,h,t,g.q,false))return true;
  return !!(q.nearest&&(q.nearest.kind===3||q.nearest.hit<.85)&&q.nearest.damage>.65&&beamHit(p,h,t,q.nearest,false));
}

function fireWeapon(p,u){
  const w=p.w,a=p.a,j=p.j,g=guards[j],en=m.energy,d=e?nav.d:9999,rate=m.frozen>0?0:m.turnRate;
  const t=clamp(p.delay,step,dt),h=clip(m.angle,u.a,rate*t);
  if(w.t==="beam"){
    const aim=beamHit(p,h,t,null,false),guard=defendBeam(p,h,t);
    if(a.firesOnRelease){
      if(m.charging!=null){
        if(m.charging<=dt*.14)return aim||guard?0:1;
        if(e&&d>w.range+775&&m.charging>dt)return 0;
        return 1;
      }
      return p.ready&&en>=w.c*.89&&(guard||d<w.range+Math.max(118,m.maxSpeed*val(a.chargeTime,.4))&&
        Math.abs(norm(h-p.aim))<1.49)?1:0;
    }
    if(en+.001<w.c||!p.ready&&a.chargeTime>0)return 0;
    if(a.scalesWithEnergy&&en<Math.max(w.c,battery*.55)&&
      !(e&&e.o.crew<=w.dmg*en/Math.max(1,w.c))&&!guard)return 0;
    if(a.autoAim&&aim&&!guard&&w.c>1){
      const q=around(w.range);if(q.nearest&&q.d0<d-4)return 0;
    }
    if(!aim&&!guard&&w.c<=2.1&&en>w.c*2.4&&p.ok&&!a.scalesWithEnergy&&!a.autoAim&&
      beamHit(p,h,t,null,true))return 1;
    return aim||guard?1:0;
  }
  if(w.t==="channel"){
    const drain=val(a.drainPerSecond,5);
    if(en<Math.max(w.c,drain*dt*(m.channelling?.22:.81)))return 0;
    if(a.trail){
      if(!e)return 0;
      return e.x*m.vx+e.y*m.vy< -24*len(m.vx,m.vy)&&d<Math.min(485,m.maxSpeed*1.3+120)&&
        len(m.vx,m.vy)>70&&en>Math.min(4,battery*.22)?1:0;
    }
    if(a.damagePerSecond>0){
      if(T<sensors[j].rest&&!m.channelling&&en<Math.min(3.35,battery*.17))return 0;
      if(beamHit(p,h,t,null,false)||beamHit(p,u.first,dt*.92,null,false))return 1;
      if(held[j]&&beamHit(p,clip(m.angle,u.a,rate*dt*.52),dt*.52,null,false))return 1;
      return defendBeam(p,h,t)?1:0;
    }
    if(e&&d<w.range+e.r*.45&&!protectedAt(0)&&ray(0,0,e.x,e.y,0,true,false,e.r)){
      const q=plans[1-j];
      if(q.w.t==="projectile"&&(q.a.triggerRadius||q.a.orbit))return 1;
      return d>Math.max(85,q.reach*.53)&&(d>q.reach*.88||en>battery*.42)?1:0;
    }
    return 0;
  }
  if(w.t!=="projectile")return 0;
  const remote=a.burstOnRelease&&!a.holdCharge&&(a.burst||a.zone||a.well);
  if(remote){
    const q=burstState(p);if(q)return q>0?1:0;
    if(held[j])return 0;
  }
  if(a.holdCharge&&m.charged!=null){
    const max=val(a.holdCharge.maxTime,1.25);
    if(e&&p.ok&&Math.abs(norm(h-p.now))<p.tol*.96&&
      (m.charged>max*.70||m.charged>.22&&d<145||en<w.c+val(a.holdCharge.drainPerSecond,0)*dt*1.56)&&
      !protectedAt(p.eta))return 0;
    if(en<w.c+val(a.holdCharge.drainPerSecond,0)*dt*.54)return 0;
    return e&&d<p.reach+184?1:0;
  }
  if(en+.001<w.c||p.delay>dt+step*.62)return 0;
  if(a.maxActive>0||a.orbit){
    let count=0;const sh=V.shots||[];
    for(let k=0;k<sh.length&&k<230;k++)if(ownShot(p,sh[k]))count++;
    if(count>=val(a.maxActive,6)&&!a.tether)return 0;
    if(a.orbit)return p.ready&&(d<w.reach+347||en>battery*.80&&count<3)&&
      (count<1||en>w.c+battery*.105)?1:0;
  }
  if(a.spawnAt==="enemy"){
    if(e&&d<w.range+e.r*.43&&!protectedAt(.18))return 1;
    return a.flakAtHome&&defense.first<.40&&around(a.flakAtHome+m.r).total>.87&&!held[j]?1:0;
  }
  if(a.triggerRadius){
    if(!e||protectedAt(.35)||d>Math.max(a.triggerRadius*2.56,w.s+128))return 0;
    if(a.explode&&a.explode.hurtsOwner&&d<val(a.explode.radius,50)+m.r+12)return 0;
    const a1=h+(w.lanes.length?w.lanes[0].a:0);
    const trailing=e.x*m.vx+e.y*m.vy< -d*len(m.vx,m.vy)*.37;
    return Math.abs(norm(bearing(e.x,e.y)-a1))<.82||w.s<75&&(d<a.triggerRadius*1.56+112||trailing)||
      en>battery*.78&&d<a.triggerRadius*2+113?1:0;
  }
  if(a.holdCharge){
    return e&&p.ready&&en>=w.c+val(a.holdCharge.drainPerSecond,0)*.16&&
      d<p.reach+116&&Math.abs(norm(h-p.now))<Math.max(.55,p.tol)?1:0;
  }
  const finish=e&&p.ok&&!protectedAt(p.eta+.08)&&e.o.crew<=w.dmg&&
    Math.abs(norm(h-p.now))<p.tol*.76&&defense.first>.26;
  if(g&&!finish&&(g.urgent||!e||!p.ok||g.u>p.value*.94)&&Math.abs(norm(h-g.now))<g.tol+.087){
    if(testBolt(p,h,t,g.q,g.lane).ok){
      if(remote)flight[j]={t:T,id:null,target:g.q.o.id,kind:g.q.kind};
      return 1;
    }
  }
  if(a.tether&&p.ready&&nav.pickup&&(!e||!p.ok||d>p.reach*.9)){
    const q=nav.pickup,di=len(q.x,q.y);
    if(di>100&&di<p.reach*.84&&Math.abs(norm(bearing(q.x,q.y)-h))<(q.r+w.r)/di&&
       ray(0,0,q.x,q.y,.16,false,false,q.r))return 1;
  }
  if(!e||d>Math.max(p.reach,p.look)+249||protectedAt(p.eta+.08))return 0;
  const seek=a.homing||a.drift;
  if(!(a.aimsItself||p.ok||seek)||!a.aimsItself&&Math.abs(norm(h-p.now))>p.tol+(seek?.78:.22))return 0;
  let z=testBolt(p,h,t,null,null);
  if(!z.ok&&!p.ready&&w.c<=2&&w.s>440&&d<Math.max(p.look,p.reach)*1.10){
    const future=dt*.94,hd=clip(m.angle,u.a,rate*future);
    if(Math.abs(norm(hd-p.aim))<p.tol*.95&&Math.abs(norm(h-hd))<p.tol*.83)z=testBolt(p,hd,future,null,null);
  }
  if(!z.ok||protectedAt(z.time+t))return 0;
  if(seek&&w.c>=4){
    const q=plans[1-j],spare=en-w.c;
    if(z.time/Math.max(.25,p.life||4)>.85&&en<battery*.84)return 0;
    if(d<q.reach*.77&&q.value>=p.value*.68&&z.time>.58&&spare<Math.max(q.w.c*2.0,battery*.19))return 0;
    if(en<battery*.59&&z.time>2.13&&e.o.maxSpeed>val(seek.maxSpeed,cap)*.91)return 0;
    if(w.c>battery*.30&&q.w.use>.30&&q.reach>0&&spare<Math.max(2.5*q.w.c,battery*.17)&&
      e.o.crew>w.dmg+1&&d<q.look+Math.max(210,nav.close*.75)&&z.time>.56){
      let n=0;const sh=V.shots||[];
      for(let k=0;k<sh.length&&k<230;k++)if(ownShot(p,sh[k]))n++;
      if(n>0)return 0;
    }
    for(let k=0;k<enemyBase.length;k++){
      const ew=enemyBase[k];
      if(ew.t==="area"&&ew.a.subvert&&e.o.energy>=ew.c&&z.time>1.1&&en<battery*.77)return 0;
    }
  }
  if(remote)flight[j]={t:T,id:null};
  return 1;
}

function activate(p,u,h,gun){
  const w=p.w,a=p.a,j=p.j,k=w.t,b=m.energy,sp=b-w.c,d=e?nav.d:9999;
  if(!p.ready||sp<-.001)return 0;
  const pr=Math.max(m.shield,m.invulnerable);
  const lethal=defense.body<.42||defense.first<.29&&defense.q&&defense.q.damage>=m.crew-.24;
  const danger=defense.first<.34&&(defense.shot>.68||defense.drone>.96||defense.rock);
  const beam=defense.beam>0&&e&&e.o.shutdown<=0;
  if(k==="shield"){
    if(pr>dt*.49)return 0;
    const blockable=!defense.q||defense.q.o.type!=="leech";
    if(lethal&&blockable||defense.flare<.29||
      danger&&blockable&&(defense.shot+defense.drone>=1.45||m.crew<=5))return 2;
    if(defense.shot>=3.45&&defense.first<.47)return 2;
    if(beam){
      const other=plans[1-j].w;
      if(defense.beam>=m.crew-.14||m.crew<=3&&e.o.energy>1.7)return 2;
      if(w.c<=2.0||b>battery*.82&&gun&&defense.beamPower>=2.15)return 2;
      if(e.o.shield>.06&&e.o.energy>Math.max(2.0,other.c*.80)&&sp>=other.c*.74&&
        (defense.beamPower>=3.1||m.crew<HP*.48||e.o.shield<.46))return 2;
      if(defense.beamPower>=Math.max(3.9,w.c*.49)&&
        (sp>=Math.max(3.1,other.c*1.6)&&gun||sp>=other.c*.95&&m.crew<HP*.41))return 2;
      if(defense.beam>=3.6&&sp>=other.c*.82)return 2;
    }
    return 0;
  }
  if(k==="summon"){
    const dr=V.drones||[],type=val(a.drone,"fighter");
    let n=0;
    for(let l=0;l<dr.length&&l<180;l++)if(dr[l].mine&&dr[l].type===type)n++;
    if(a.maxActive!==0&&n>=val(a.maxActive,4))return 0;
    const cost=val(a.droneCrew,2)*val(a.count,1);
    if(a.crewFromShip&&m.crew<=Math.max(cost+2,HP*.25))return 0;
    if(type==="decoy"){
      const q=around(460);
      return n===0&&(q.drones>0||q.total>=2.93&&defense.first<.65||beam&&sp>battery*.35)?1:0;
    }
    if(!e)return type==="fighter"&&n===0&&b>battery*.86?1:0;
    const speed=val(a.speed,260),life=val(a.droneLifetime,15);
    if(d>Math.min(1550,speed*life*.55)||defense.body<.55)return 0;
    const other=plans[1-j],v=at(ep,clamp(d/(speed+55),.15,1.94));
    if(d>199&&!ray(0,0,v.x,v.y,.28,false,false,e.r))return 0;
    const lan=a.sides&&a.sides.length?a.sides[n%a.sides.length]*DEG:0,hd=norm(h+lan);
    if(len(B.x,B.y)<B.r+m.r+167&&Math.abs(norm(hd-bearing(B.x,B.y)))<.75)return 0;
    if(type==="leech"){
      const away=(e.x*e.vx+e.y*e.vy)/Math.max(d,1),expensive=w.c>=battery*.43;
      if(n>0||T-lastUse[j]<9.0||sp<Math.max(other.w.c*(expensive?2.02:1.45),battery*(expensive?.33:.22))||
        d>Math.min(expensive?502:635,speed*(expensive?2.30:2.69))||away>speed*.51&&d>163||
        val(a.turnRate,180)<111&&Math.abs(norm(hd-bearing(v.x,v.y)))>.46&&d>108)return 0;
      if(leeched||hunters.length&&hunters[0].hit<1.34||defense.drone>1.16&&defense.first<.64&&sp<other.w.c*2.65)return 0;
      if(expensive&&(m.crew<HP*.35||gun&&sp<other.w.c*2.37||
        e.o.energy<3.7&&d>240||other.ok&&e.o.crew<=other.w.dmg*2.24))return 0;
    }else if(type==="limpet"||type==="boarder"||type==="swarmer"){
      if(protectedAt(.65)&&d<250&&sp<battery*.21)return 0;
      if(type!=="limpet"&&d>620&&e.o.maxSpeed>speed*1.27&&(e.x*e.vx+e.y*e.vy)/d>speed*.72)return 0;
    }
    return 1;
  }
  if(k==="area"){
    const q=around(w.r);
    if(a.subvert&&(q.total>=1.16||q.drones>0)&&(q.d0<w.r*.88||defense.first<.72))return 2;
    if(a.destroysEnergyProjectiles&&q.shots>0&&(defense.first<.31&&defense.shot>=1.35||q.total>=4.0&&q.d0<w.r*.73))return 2;
    if(hunters.length&&val(a.push,300)>125&&hunters[0].sep<w.r*.80&&hunters[0].hit<.39&&!gun)return 2;
    if(a.throwsKnives&&e&&d<1270){
      let n=0;const sh=V.shots||[],other=plans[1-j];
      for(let l=0;l<sh.length&&l<230;l++)if(ownShot(other,sh[l]))n++;
      if(n>=2||n>0&&d>other.reach*.92&&d<730)return 1;
    }
    if(e&&d<w.r+e.r*.42&&!protectedAt(0)){
      if(a.status&&(e.o.shutdown<.16&&e.o.frozen<.16&&e.o.inverted<.16||sp>battery*.40))return 2;
      const x=wrap(e.x-B.x,W),y=wrap(e.y-B.y,H),r=len(x,y);
      if(r<B.r+250&&r>1&&(x*e.x+y*e.y)/(Math.max(1,d)*r)<-.64&&val(a.push,300)>40)return 2;
      if(val(a.push,300)>95&&!gun&&(beam&&e.o.energy>m.energy+3&&d<101&&m.crew<HP*.41||
        m.crew<4&&defense.first<.36&&d<m.r+e.r+38))return 2;
    }
    return 0;
  }
  if(k==="blink"){
    const l=val(a.distance,300),x=l*Math.cos(h),y=l*Math.sin(h),end=clearance(x,y,.05),old=clearance(0,0,0);
    if(end<Math.max(20,old<70?34:16)||clearance(x+m.vx*.37,y+m.vy*.37,.38)<12)return 0;
    for(let l=0;l<dangers.length;l++){
      const q=dangers[l],d=dist(x-q.x,y-q.y);
      if(q.kind===1&&d<m.r+q.r+31||q.kind>=2&&d<m.r+q.riskR+13&&val(a.invulnerableTime,0)<.106)return 0;
    }
    if(defense.body<.64&&(u.body<1.19||defense.body<.30)&&end>old+6)return 3;
    if((lethal||defense.first<.29&&defense.shot+defense.drone>=3.10||beam&&defense.beam>=m.crew&&
      val(a.invulnerableTime,0)>0)&&(val(a.invulnerableTime,0)>.107||d>95))return 3;
    if(hunters.length&&hunters[0].hit<.35&&dist(x-hunters[0].x,y-hunters[0].y)>hunters[0].sep+115)return 3;
    if(e){
      const after=dist(e.x-x,e.y-y);
      if(a.pathDamage>0&&!protectedAt(0)&&segment(0,0,x,y,e.x+e.vx*.019,e.y+e.vy*.019)<sq((e.r+m.r)*.96))return 3;
      const q=plans[1-j];
      if(d>q.reach+126&&after<q.reach*.86&&after>e.r+m.r+39&&sp>=q.w.c*1.78&&b>battery*.81&&
        Math.abs(norm(bearing(wrap(e.x-x,W),wrap(e.y-y,H))-h))<.57)return 1;
    }
    return 0;
  }
  if(k==="buff"){
    if(m.buff>0)return 0;
    if(a.zeroVelocity&&defense.body<.65&&clearance(0,0,0)>43)return 2;
    if(a.ignoreGravity&&defense.body<.71&&clearance(0,0,0)>25&&Math.cos(h)*B.x+Math.sin(h)*B.y<12)return 2;
    if(a.evadeChance>.25&&(danger||beam&&b>battery*.56))return 2;
    if(a.ramDamage>0&&e&&!protectedAt(.21)){
      const c=closest(e.x,e.y,e.vx-m.vx,e.vy-m.vy,Math.min(val(a.duration,1.5),.76));
      if(c[0]<e.r+m.r+17&&d<480||d<252&&u.on&&Math.abs(norm(bearing(e.x,e.y)-h))<.405)return 2;
    }
    const q=plans[1-j];
    if(val(a.damageMultiplier,1)>1.12&&gun&&sp>=q.w.c)return 1;
    if(a.zeroVelocity&&val(a.thrustMultiplier,1)<1.18&&val(a.maxSpeedMultiplier,1)<1.13)return 0;
    if((val(a.thrustMultiplier,1)>1.18||val(a.maxSpeedMultiplier,1)>1.13)&&u.on&&(e||nav.pickup||hunters.length)&&
      Math.abs(norm(u.a-h))<.59){
      if(hunters.length&&hunters[0].hit<.7&&Math.abs(norm(nav.escapeAngle-h))<1)return 2;
      if(d>nav.pref+96&&b>battery*.61&&sp>q.w.c*1.75)return 1;
      if(d<nav.reach+147&&b>battery*.75&&len(nav.ax,nav.ay)>m.thrust*.57&&
        (!gun||defense.first<.56||len(m.vx,m.vy)<m.maxSpeed*.38))return 1;
    }
    if(val(a.turnMultiplier,1)>1.22&&e&&d<nav.reach+100&&b>battery*.64&&focus&&
      Math.abs(norm(focus.aim-m.angle))>.63)return 1;
    return 0;
  }
  if(k==="teleport"){
    if(held[j]||T-lastUse[j]<Math.max(.85,val(a.spoolTime,.5)+.23))return 0;
    if(defense.body>val(a.spoolTime,.5)+.12&&defense.body<1.42&&u.body<1.45)return 3;
    if(a.destination==="behindEnemy"&&e&&d>nav.reach+430&&b>battery*.83){
      const t=val(a.spoolTime,.5),q=at(ep,t),a1=e.angle+mem.turn*Math.min(.4,t);
      const l=val(a.behindDistance,220),x=q.x-Math.cos(a1)*l,y=q.y-Math.sin(a1)*l;
      if(clearance(x,y,t)>100&&Math.abs(norm(h-a1))<1.25)return 1;
    }
    return e&&(beam||defense.shot>=3.1)&&m.crew<HP*.24&&d<260?3:0;
  }
  if(k==="rewind"){
    if(held[j]||T-lastUse[j]<1)return 0;
    const q=hist[Math.max(0,hist.length-1-Math.round(val(a.seconds,3)/dt))];
    if(!q||T-q.t<.41||clearance(wrap(q.x-m.x,W),wrap(q.y-m.y,H),0)<78)return 0;
    if(hunters.length&&hunters[0].hit<.30&&dist(xof(q)-hunters[0].x,yof(q)-hunters[0].y)>260)return 3;
    return defense.body<.63||lethal||val(a.invulnerableTime,0)>.22&&defense.shot>=3&&defense.first<.35?3:0;
  }
  if(k==="maneuver"){
    if(held[j]||T-lastUse[j]<.35)return 0;
    const a0=val(a.rotate,180)*DEG,z=norm(h+a0);
    if(defense.body<.74&&(a.velocity==="stop"||a.velocity==="reverse"||
      a.velocity==="rotate"&&Math.abs(norm(a0))>1.5)&&clearance(0,0,0)>31)return 3;
    if(e&&focus&&d<nav.reach+110&&Math.abs(norm(focus.aim-h))>.95&&
      Math.abs(norm(focus.aim-z))+.46<Math.abs(norm(focus.aim-h))&&sp>=focus.w.c)return 2;
    if(a.tear&&e&&d<val(a.tear.radius,70)*1.28&&b>battery*.70&&Math.abs(norm(a0))<.22)return 1;
    return 0;
  }
  if(k==="transform"){
    if(held[j]||T-lastUse[j]<2.26)return 0;
    const mob=val(a.maxSpeedMultiplier,1)*.46+val(a.thrustMultiplier,1)*.36+val(a.turnMultiplier,1)*.18;
    const atk=val(a.damageMultiplier,1)*.70+Math.sqrt(val(a.lifetimeMultiplier,1))*.30;
    if(m.mode===0&&(mob>1.08&&(atk>=.97||d>nav.reach+184)||e&&d<nav.reach*1.14&&
      (atk>1.105||a.sideShield&&(danger||beam))&&(mob>.71||clearance(0,0,0)>nav.safeR*.47))&&
      sp>=Math.min(plans[1-j].w.c,battery*.25))return 1;
    if(m.mode===1&&(e&&d>nav.reach+408&&mob<.90||defense.body<1.14&&mob<.90||
      atk<.84&&d<nav.reach&&Math.abs(norm(focus?focus.aim:h)-h)<.40))return defense.body<1.14?2:1;
    return 0;
  }
  if(k==="cloak"){
    if(m.cloak>0||clearance(0,0,0)<34)return 0;
    if(a.beamsPass&&beam&&!gun)return 2;
    if(!e&&mem&&T-mem.t<1.72&&b>battery*.90)return 1;
    if(e&&!gun&&(d>nav.reach*.93&&d<nav.reach+745||defense.first<.73)&&
      sp>Math.max(plans[1-j].w.c,battery*.25)&&(b>battery*.64||val(a.firstShotMultiplier,1)>1.33))return 1;
    return 0;
  }
  if(k==="improbability"){
    if(T-lastUse[j]<.57)return 0;
    if(defense.shot>3.27&&defense.first<.39)return 2;
    if((!e||d>nav.reach+205||m.crew<HP*.33||b>battery*.89&&d>nav.pref)&&
      b>=w.c+Math.min(plans[1-j].w.c,battery*.19))return 1;
  }
  return 0;
}

function think(view){
  V=view;m=V.me;T=V.time;
  if(!m||m.crew<=0)return {};
  B=point(V.body);e=V.enemy?point(V.enemy):null;
  if(e){e.vx=e.o.vx;e.vy=e.o.vy;e.angle=e.o.angle;}
  else if(vanish<0||mem&&vanish<mem.t)vanish=T;
  wells=[];cores=[];walls=[];powers=[];
  const wl=V.wells||[],wa=V.walls||[],pu=V.powerUps||[];
  for(let j=0;j<wl.length&&j<72;j++){
    const o=wl[j];if(o.left<=0)continue;
    const p=point(o),d=len(p.x,p.y);if(d>val(o.reach,0)+1350)continue;
    p.vx=val(o.vx,0);p.vy=val(o.vy,0);p.reach2=sq(val(o.reach,0));p.rank=d-val(o.reach,0)*.43-p.r;
    wells.push(p);
  }
  if(wells.length>6){wells.sort(function(a,b){return a.rank-b.rank;});wells.length=6;}
  for(let j=0;j<wells.length;j++)if(wells[j].r>0)cores.push(wells[j]);
  for(let j=0;j<wa.length&&j<100&&walls.length<8;j++)if(!wa[j].mine&&wa[j].left>0&&
    dist(wa[j].x-m.x,wa[j].y-m.y)<880)walls.push(point(wa[j]));
  for(let j=0;j<pu.length&&j<23;j++)powers.push(point(pu[j]));
  hazards=V.hazards||[];
  ignoreG=m.buff>0&&(base[0].t==="buff"&&base[0].a.ignoreGravity||base[1].t==="buff"&&base[1].a.ignoreGravity);
  accel(0,0,m.vx,m.vy,1,0);g0x=gx;g0y=gy;
  ep=enemyPath();collect();defense=assess();sense();
  traceFuel=19000;
  plans=equip();nav=navigate();guards=[guardPlan(plans[0]),guardPlan(plans[1])];
  const u=motion(),rate=m.frozen>0?0:m.turnRate,turn=m.frozen>0?0:norm(u.a-m.angle);
  const h=clip(m.angle,u.a,rate*step),cmd=[0,0],priority=[0,0],cont=[false,false];
  if(!m.shutdown){
    for(let j=0;j<2;j++){
      const p=plans[j],a=p.a;
      traceFuel=14100;
      cmd[j]=fireWeapon(p,u);
      cont[j]=held[j]&&(a.burstOnRelease&&(a.burst||a.zone||a.well)&&!a.holdCharge||
        a.firesOnRelease&&m.charging!=null||a.holdCharge&&m.charged!=null);
    }
    for(let j=0;j<2;j++){
      const p=plans[j],k=p.w.t;
      if(k==="projectile"||k==="beam"||k==="channel")continue;
      priority[j]=activate(p,u,h,cmd[1-j]);cmd[j]=priority[j]>0?1:0;
    }
    if(cmd[0]&&cmd[1]){
      const p=plans[0],q=plans[1],a=p.w.t,b=q.w.t;
      if(priority[0]>=3||priority[1]>=3){
        const j=priority[1]>priority[0]?1:0;if(!cont[1-j])cmd[1-j]=0;
      }else{
        const c0=cont[0]?0:p.w.c+(a==="channel"?val(p.a.drainPerSecond,5)*dt*.69:0);
        const c1=cont[1]?0:q.w.c+(b==="channel"?val(q.a.drainPerSecond,5)*dt*.69:0);
        if(c0+c1>m.energy+.01||a==="channel"&&b==="channel"||a==="cloak"||b==="cloak"){
          let j=0;
          if(cont[1]&&!cont[0]||priority[1]>priority[0]&&priority[1]>=2||
            priority[0]===priority[1]&&q.value>p.value*1.22&&!cont[0]||
            priority[1]===1&&b==="summon"&&p.value<.15&&!cont[0])j=1;
          if(e&&!protectedAt(.03)&&(a==="shield"||b==="shield")){
            const g=a==="shield"?q:p;
            const finishing=e.o.crew<=g.w.dmg&&g.ok&&m.crew>defense.beam+defense.shot;
            if(finishing)j=g.j;
          }
          cmd[1-j]=0;
        }
      }
    }
    for(let j=0;j<2;j++){
      if(cmd[j]&&plans[j].ready&&!cont[j]&&(!held[j]||T-lastUse[j]>(j===0?.15:.28)))lastUse[j]=T;
      if(!cmd[j]&&flight[j])flight[j]=null;
    }
  }
  held[0]=!!cmd[0];held[1]=!!cmd[1];lastA=u.a;
  prev={a:m.angle,x:m.x,y:m.y,energy:m.energy,rate,turn,delays:[plans[0].delay,plans[1].delay]};
  hist.push({x:m.x,y:m.y,t:T});if(hist.length>165)hist.shift();
  return {turn:m.inverted>0?-turn:turn,thrust:u.on&&!(m.shutdown>0),
    primary:m.scrambled>0?!!cmd[1]:!!cmd[0],secondary:m.scrambled>0?!!cmd[0]:!!cmd[1]};
}