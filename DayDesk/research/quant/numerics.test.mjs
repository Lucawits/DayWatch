import test from 'node:test'
import assert from 'node:assert/strict'
import {bisection,newton,secant,ols,naturalCubicSpline,monteCarlo,blockBootstrap,diff,diff2,greeks,crankNicolson,bsPrice,bsVega,normCdf,impliedVol,rng,normals,quantile} from './numerics.mjs'

const near=(a,b,tol,msg)=>assert.ok(Math.abs(a-b)<=tol,`${msg??''} ${a} vs ${b} (tol ${tol})`)
// Independent reference: Cox-Ross-Rubinstein binomial tree
function crr({S,K,T,r,q=0,sigma,type,american,steps}){const dt=T/steps,u=Math.exp(sigma*Math.sqrt(dt)),d=1/u,p=(Math.exp((r-q)*dt)-d)/(u-d),df=Math.exp(-r*dt)
  const pay=s=>type==='call'?s-K:K-s,V=Array.from({length:steps+1},(_,j)=>Math.max(pay(S*u**(2*j-steps)),0))
  for(let i=steps-1;i>=0;i--)for(let j=0;j<=i;j++){const v=df*(p*V[j+1]+(1-p)*V[j]);V[j]=american?Math.max(v,pay(S*u**(2*j-i))):v}
  return V[0]}

test('root finders reach sqrt(2) and the Dottie number; Newton fastest, bisection slowest',()=>{
  const f=x=>x*x-2,b=bisection(f,0,2),n=newton(f,x=>2*x,1),s=secant(f,1,2)
  for(const r of [b,n,s]){assert.ok(r.converged);near(r.x,Math.SQRT2,1e-9)}
  assert.ok(n.iter<s.iter&&s.iter<b.iter,`iterations newton ${n.iter}, secant ${s.iter}, bisection ${b.iter}`)
  const g=x=>Math.cos(x)-x;for(const r of [bisection(g,0,1),newton(g,x=>-Math.sin(x)-1,1),secant(g,0,1)])near(r.x,0.7390851332151607,1e-9)
  assert.throws(()=>bisection(f,2,3),/opposite signs/);assert.throws(()=>bisection(()=>NaN,0,1),/not finite/)
  assert.equal(newton(Math.atan,x=>1/(1+x*x),3).converged,false,'Newton diverges on atan from x0 = 3')
  assert.equal(bisection(Math.atan,-1,3).converged,true,'bisection still brackets it')
})
test('implied volatility: all three methods recover sigma; prices outside the arbitrage bounds return null',()=>{
  for(const sigma of [.1,.25,.6])for(const K of [80,100,125])for(const type of ['call','put']){const opt={S:100,K,T:.5,r:.04,q:.01,type},px=bsPrice({...opt,sigma})
    for(const method of ['bisection','newton','secant']){const iv=impliedVol(px,opt,{method});assert.ok(iv.converged,method);near(iv.sigma,sigma,1e-6,`${method} ${type} K${K} s${sigma}`)}}
  for(const [K,type] of [[60,'put'],[75,'put'],[130,'call'],[160,'call']])for(const sigma of [.1,.2,.5]){const opt={S:100,K,T:.1,r:.04,type},px=bsPrice({...opt,sigma})
    if(px<1e-6)continue;const iv=impliedVol(px,opt);assert.ok(!iv.fallback,`Newton from the Manaster-Koehler start, ${type} K${K} s${sigma}`);near(iv.sigma,sigma,1e-6)}
  assert.equal(impliedVol(.001,{S:100,K:50,T:.5,r:.04,type:'call'}).sigma,null,'below intrinsic')
  assert.equal(impliedVol(150,{S:100,K:100,T:.5,r:.04,type:'call'}).sigma,null,'above the stock price')
})
test('Black-Scholes reference: textbook value, put-call parity, vega against a finite difference',()=>{
  const o={S:100,K:100,T:1,r:.05,sigma:.2};near(bsPrice(o),10.450583572185565,1e-6,'Hull call');near(normCdf(1.96),.9750021048517795,1e-14);near(normCdf(-1),.15865525393145707,1e-14);near(normCdf(-3),.0013498980316301035,1e-15);near(normCdf(.5),.6914624612740131,1e-14);near(normCdf(-8),6.22096057427178e-16,1e-20)
  const c=bsPrice({...o,q:.02,type:'call'}),p=bsPrice({...o,q:.02,type:'put'});near(c-p,100*Math.exp(-.02)-100*Math.exp(-.05),1e-6,'parity')
  near(bsVega(o),diff(s=>bsPrice({...o,sigma:s}),.2,1e-5),1e-5)
})
test('OLS: exact on noiseless data; matches the closed-form simple regression; HAC widens errors under autocorrelation',()=>{
  const X=[],y=[];for(let i=0;i<50;i++){const a=i/10,b=Math.sin(i);X.push([1,a,b]);y.push(1+2*a-3*b)}
  const e=ols(X,y);e.beta.forEach((v,i)=>near(v,[1,2,-3][i],1e-10));near(e.r2,1,1e-12)
  const z=normals(rng(7)),xs=[],ys=[];for(let i=0;i<500;i++){const x=z();xs.push(x);ys.push(.5+1.5*x+z())}
  const m=ys.reduce((a,b)=>a+b)/500,mx=xs.reduce((a,b)=>a+b)/500,sxx=xs.reduce((s,x)=>s+(x-mx)**2,0),sxy=xs.reduce((s,x,i)=>s+(x-mx)*(ys[i]-m),0)
  const fit=ols(xs.map(x=>[1,x]),ys),slope=sxy/sxx,res=ys.map((v,i)=>v-(m-slope*mx)-slope*xs[i]),s=Math.sqrt(res.reduce((a,b)=>a+b*b,0)/498)
  near(fit.beta[1],slope,1e-10);near(fit.se[1],s/Math.sqrt(sxx),1e-10);near(fit.hac.se[1]/fit.se[1],1,.25,'iid: HAC close to classic')
  // persistent regressor and persistent errors: classic standard errors are too small
  const u=normals(rng(9)),X2=[],y2=[];let xa=0,ea=0;for(let i=0;i<2000;i++){xa=.9*xa+u();ea=.9*ea+u();X2.push([1,xa]);y2.push(xa*0+ea)}
  const ar=ols(X2,y2,{lags:30});assert.ok(ar.hac.se[1]>2*ar.se[1],`HAC ${ar.hac.se[1]} vs classic ${ar.se[1]}`)
  assert.throws(()=>ols([[1,2],[1,2],[1,2]],[1,2,3]),/collinear/)
})
test('natural cubic spline: hand-computed value, exact on lines, zero end curvature, O(h^4) on sin',()=>{
  const s=naturalCubicSpline([0,1,2],[0,1,0]);near(s(.5),11/16,1e-12,'(0,0),(1,1),(2,0) at 0.5');near(s.M[1],-3,1e-12)
  const l=naturalCubicSpline([0,1,3,4],[1,3,7,9]);for(const x of [-1,.3,2.2,5])near(l(x),1+2*x,1e-12,'line incl. extrapolation')
  const xs=Array.from({length:11},(_,i)=>i*Math.PI/10),sn=naturalCubicSpline(xs,xs.map(Math.sin))
  near(sn.second(0),0,1e-12);near(sn.second(Math.PI),0,1e-12);for(const x of xs)near(sn(x),Math.sin(x),1e-12,'knots')
  let err=0;for(let x=0;x<=Math.PI;x+=.001)err=Math.max(err,Math.abs(sn(x)-Math.sin(x)));assert.ok(err<1e-4,'max error '+err)
  near(sn.deriv(1),Math.cos(1),2e-3);assert.throws(()=>naturalCubicSpline([0,0,1],[1,2,3]),/increasing/)
})
test('Monte Carlo: within 3 standard errors of Black-Scholes; antithetic variates cut the error; seeded',()=>{
  const o={S:100,K:100,T:1,r:.05,sigma:.2},bs=bsPrice(o)
  const plain=monteCarlo({...o,paths:200000,seed:3}),anti=monteCarlo({...o,paths:200000,antithetic:true,seed:3})
  near(plain.price,bs,3*plain.se,'plain');near(anti.price,bs,3*anti.se,'antithetic');assert.ok(anti.se<.75*plain.se,`se ${anti.se} vs ${plain.se}`)
  assert.equal(monteCarlo({...o,paths:1000,seed:5}).price,monteCarlo({...o,paths:1000,seed:5}).price)
  const put=monteCarlo({...o,type:'put',paths:200000,antithetic:true,seed:4});near(put.price,bsPrice({...o,type:'put'}),3*put.se,'put')
})
test('block bootstrap: constant series gives exact sums and no drawdown; quantiles of a zero-mean series straddle 0',()=>{
  const c=blockBootstrap(new Array(100).fill(2),{horizon:30,paths:50});assert.ok(c.sum.every(x=>x===60)&&c.dd.every(x=>x===0))
  const z=normals(rng(11)),v=Array.from({length:3000},()=>z()-(0)),b=blockBootstrap(v,{horizon:250,paths:4000,seed:2}),s=[...b.sum].sort((a,b)=>a-b)
  assert.ok(quantile(s,.05)<0&&quantile(s,.95)>0);near(quantile(s,.5),0,2.5,'median near 0');assert.ok(b.dd.every(x=>x>=0))
})
test('finite differences: central differences on exp; Crank-Nicolson matches Black-Scholes and the binomial tree',()=>{
  near(diff(Math.exp,0),1,1e-8);near(diff2(Math.exp,0),1,1e-5)
  for(const type of ['call','put']){const o={S:100,K:105,T:1,r:.05,q:.02,sigma:.25,type},fd=crankNicolson(o),g=greeks(bsPrice,o)
    near(fd.price,bsPrice(o),.01,type+' price');near(fd.delta,g.delta,1e-3,type+' delta');near(fd.gamma,g.gamma,2e-4,type+' gamma')}
  const d1=(Math.log(100/105)+(.05-.02+.25**2/2))/.25;near(greeks(bsPrice,{S:100,K:105,T:1,r:.05,q:.02,sigma:.25}).delta,Math.exp(-.02)*normCdf(d1),1e-6,'bump delta')
  // Hull's American put: S = K = 50, r = 10%, sigma = 40%, 5 months
  const am={S:50,K:50,T:5/12,r:.1,sigma:.4,type:'put'},ref=crr({...am,american:true,steps:3000})
  near(crankNicolson({...am,american:true}).price,ref,.01,'American put vs tree');assert.ok(ref>bsPrice(am)+.1,'early exercise premium')
  near(crankNicolson({S:100,K:100,T:1,r:.05,sigma:.3,type:'call',american:true}).price,bsPrice({S:100,K:100,T:1,r:.05,sigma:.3}),.01,'no dividends: American call = European')
  const iv=impliedVol(ref,am,{method:'secant',pricer:o=>crankNicolson({...o,american:true,M:200,N:200}).price});near(iv.sigma,.4,2e-3,'American implied vol by secant on the PDE')
})
