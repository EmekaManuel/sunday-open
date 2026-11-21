// Shared brand art: a deterministic beeswarm of loans on the health-factor axis with the red rule at 1.0,
// and the 48-hour weekend rail. Illustrative graphics: the dots are generated, not real borrowers.
function rng(seed){return function(){seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function gauss(r){return Math.sqrt(-2*Math.log(1-r()))*Math.cos(2*Math.PI*r())}
function swarm(svg,{W,H,n,seed,cy,maxOff,rMin,rMax,below}){
  const NS='http://www.w3.org/2000/svg',r=rng(seed),XMIN=0.9,XMAX=2.0,padL=0,padR=0;
  const X=hf=>padL+(Math.min(XMAX,Math.max(XMIN,hf))-XMIN)/(XMAX-XMIN)*(W-padL-padR);
  const mk=(t,a)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);svg.append(e);return e};
  mk('rect',{x:X(XMIN),y:0,width:X(1)-X(XMIN),height:H,fill:'#f85149','fill-opacity':.10});
  const dots=[];
  for(let i=0;i<n;i++){const hf=1.0+Math.exp(-1.55+0.85*gauss(r));dots.push({hf:Math.min(1.96,hf),debt:Math.exp(5.2+1.6*gauss(r))})}
  for(let i=0;i<below;i++)dots.push({hf:0.925+0.07*r(),debt:Math.exp(5.6+1.2*gauss(r))});
  dots.sort((a,b)=>a.hf-b.hf);
  const placed=[];
  for(const d of dots){
    d.r=Math.min(rMax,Math.max(rMin,rMin+Math.sqrt(d.debt)/22*(rMax/11)));if(d.hf<1)d.r=Math.max(d.r,rMin*2.2);
    d.x=X(d.hf);let y=0;
    for(let k=0;k<200;k++){const off=k===0?0:(k%2?1:-1)*Math.ceil(k/2)*2.2;
      if(placed.every(q=>(q.x-d.x)**2+(q.y-off)**2>=(q.r+d.r+0.8)**2)){y=off;break}y=off}
    d.y=Math.max(-maxOff,Math.min(maxOff,y));placed.push(d);
  }
  for(const d of dots){const red=d.hf<1;mk('circle',{cx:d.x,cy:cy+d.y,r:d.r,fill:red?'#f85149':'#e6edf3','fill-opacity':red?.95:.72,stroke:'#0b0d10','stroke-width':1.2})}
  mk('line',{x1:X(1),x2:X(1),y1:0,y2:H,stroke:'#f85149','stroke-width':3});
  return X;
}
function axis(el,X){
  const t=[[0.9,'0.9',''],[1.0,'1.0','r'],[1.25,'1.25',''],[1.5,'1.5',''],[1.96,'2.0+','']];
  el.innerHTML=t.map(([v,l,c])=>`<span class="${c}" style="left:${X(v)}px">${l}</span>`).join('');
}
function rail(el,{now=0.17,locks=[0.5,0.96]}={}){
  el.innerHTML=`<div class="track"></div><div class="fill" style="width:${now*100}%"></div><div class="now" style="left:${now*100}%"></div>`+
    locks.map(l=>`<div class="lock" style="left:${l*100}%"></div>`).join('');
}
