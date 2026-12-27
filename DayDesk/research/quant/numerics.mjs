// Seven numerical methods used in quantitative finance, written from their textbook definitions and checked in
// numerics.test.mjs against closed forms and an independent binomial tree. Research only: nothing here trades.
//
//   root finding ........ bisection, newton, secant (implied volatility)
//   regression .......... ols (Householder QR, classic and Newey-West standard errors)
//   interpolation ....... naturalCubicSpline (volatility smiles and term structures)
//   simulation .......... monteCarlo (seeded GBM pricing, antithetic variates), blockBootstrap (strategy risk)
//   finite differences .. central differences for Greeks, Crank-Nicolson for the Black-Scholes PDE (American by PSOR)

// ---------- root finding ----------
// Each returns {x, iter, converged}. Bisection needs a sign change and always converges, linearly (one bit a step).
export function bisection(f,a,b,{tol=1e-10,maxIter=200}={}){
  let fa=f(a);const fb=f(b)
  if(!Number.isFinite(fa)||!Number.isFinite(fb))throw Error('bisection: f is not finite at an end point')
  if(fa===0)return {x:a,iter:0,converged:true}
  if(fb===0)return {x:b,iter:0,converged:true}
  if(Math.sign(fa)===Math.sign(fb))throw Error('bisection: f(a) and f(b) must have opposite signs')
  for(let i=1;i<=maxIter;i++){const m=(a+b)/2,fm=f(m)
    if(fm===0||(b-a)/2<tol)return {x:m,iter:i,converged:true}
    if(Math.sign(fm)===Math.sign(fa)){a=m;fa=fm}else b=m}
  return {x:(a+b)/2,iter:maxIter,converged:false}}
// Newton: x <- x - f(x)/f'(x). Quadratic near a simple root, but can diverge from a poor start.
export function newton(f,df,x0,{tol=1e-10,maxIter=50}={}){let x=x0
  for(let i=1;i<=maxIter;i++){const d=df(x);if(!Number.isFinite(d)||d===0)return {x,iter:i,converged:false}
    const step=f(x)/d;x-=step;if(!Number.isFinite(x))return {x,iter:i,converged:false}
    if(Math.abs(step)<tol*Math.max(1,Math.abs(x)))return {x,iter:i,converged:true}}
  return {x,iter:maxIter,converged:false}}
// Secant: Newton with the derivative replaced by the slope through the last two points. Order ~1.618, no f' needed.
export function secant(f,x0,x1,{tol=1e-10,maxIter=100}={}){let f0=f(x0),f1=f(x1)
  for(let i=1;i<=maxIter;i++){if(f1===f0)return {x:x1,iter:i,converged:f1===0}
    const x2=x1-f1*(x1-x0)/(f1-f0);if(!Number.isFinite(x2))return {x:x1,iter:i,converged:false}
    x0=x1;f0=f1;x1=x2;f1=f(x1)
    if(Math.abs(x1-x0)<tol*Math.max(1,Math.abs(x1)))return {x:x1,iter:i,converged:true}}
  return {x:x1,iter:maxIter,converged:false}}

// ---------- linear algebra helpers ----------
// Tridiagonal solve (Thomas). a: sub-diagonal (a[0] unused), b: diagonal, c: super-diagonal (c[n-1] unused).
export function thomas(a,b,c,d){const n=b.length,cp=new Float64Array(n),dp=new Float64Array(n),x=new Float64Array(n)
  cp[0]=c[0]/b[0];dp[0]=d[0]/b[0]
  for(let i=1;i<n;i++){const m=b[i]-a[i]*cp[i-1];cp[i]=i<n-1?c[i]/m:0;dp[i]=(d[i]-a[i]*dp[i-1])/m}
  x[n-1]=dp[n-1];for(let i=n-2;i>=0;i--)x[i]=dp[i]-cp[i]*x[i+1];return x}

// ---------- ordinary least squares ----------
// X: n rows of p regressors (include a column of 1s for an intercept), y: n values. Solved by Householder QR, which
// avoids forming X'X. Returns coefficients with classic standard errors and Newey-West (HAC) ones, which stay valid
// when daily P&L is autocorrelated or its variance changes over time. lags defaults to floor(4 (n/100)^(2/9)).
export function ols(X,y,{lags}={}){const n=X.length,p=X[0].length
  if(n<=p)throw Error('ols: need more rows than columns')
  const A=Array.from({length:p},(_,j)=>Float64Array.from(X,r=>r[j])),b=Float64Array.from(y)
  for(let k=0;k<p;k++){let nrm=0;for(let i=k;i<n;i++)nrm+=A[k][i]**2;nrm=Math.sqrt(nrm)
    if(nrm===0)throw Error('ols: column '+k+' is zero or collinear')
    const alpha=A[k][k]>0?-nrm:nrm,v=new Float64Array(n-k);for(let i=k;i<n;i++)v[i-k]=A[k][i];v[0]-=alpha
    let vn=0;for(const x of v)vn+=x*x;vn=Math.sqrt(vn);if(vn===0)continue;for(let i=0;i<v.length;i++)v[i]/=vn
    const reflect=col=>{let s=0;for(let i=k;i<n;i++)s+=v[i-k]*col[i];for(let i=k;i<n;i++)col[i]-=2*s*v[i-k]}
    for(let j=k;j<p;j++)reflect(A[j]);reflect(b)}
  const R=(i,j)=>A[j][i]
  for(let k=0;k<p;k++)if(Math.abs(R(k,k))<1e-12*Math.abs(R(0,0)))throw Error('ols: regressors are collinear')
  const beta=new Array(p).fill(0);for(let i=p-1;i>=0;i--){let s=b[i];for(let j=i+1;j<p;j++)s-=R(i,j)*beta[j];beta[i]=s/R(i,i)}
  // (X'X)^-1 = R^-1 R^-T
  const Ri=Array.from({length:p},()=>new Float64Array(p))
  for(let j=0;j<p;j++){Ri[j][j]=1/R(j,j);for(let i=j-1;i>=0;i--){let s=0;for(let k=i+1;k<=j;k++)s+=R(i,k)*Ri[k][j];Ri[i][j]=-s/R(i,i)}}
  const XtXi=Array.from({length:p},(_,i)=>Array.from({length:p},(_,j)=>{let s=0;for(let k=Math.max(i,j);k<p;k++)s+=Ri[i][k]*Ri[j][k];return s}))
  const fit=X.map(r=>r.reduce((s,x,j)=>s+x*beta[j],0)),resid=y.map((v,i)=>v-fit[i])
  const sse=resid.reduce((s,e)=>s+e*e,0),ym=y.reduce((s,v)=>s+v,0)/n,sst=y.reduce((s,v)=>s+(v-ym)**2,0),s2=sse/(n-p)
  const se=XtXi.map((r,i)=>Math.sqrt(s2*r[i]))
  const L=lags??Math.floor(4*(n/100)**(2/9)),S=Array.from({length:p},()=>new Float64Array(p))
  for(let l=0;l<=L;l++){const w=l===0?1:1-l/(L+1)
    for(let t=l;t<n;t++){const e=resid[t]*resid[t-l]*w,xa=X[t],xb=X[t-l]
      for(let i=0;i<p;i++)for(let j=0;j<p;j++)S[i][j]+=l===0?e*xa[i]*xa[j]:e*(xa[i]*xb[j]+xb[i]*xa[j])}}
  const mul=(P,Q)=>P.map((r,i)=>Q[0].map((_,j)=>r.reduce((s,x,k)=>s+x*Q[k][j],0)))
  const V=mul(mul(XtXi,S.map(r=>[...r])),XtXi),hse=V.map((r,i)=>Math.sqrt(r[i]))
  return {beta,se,t:beta.map((v,i)=>v/se[i]),hac:{lags:L,se:hse,t:beta.map((v,i)=>v/hse[i])},r2:sst>0?1-sse/sst:null,n,p,resid,sigma:Math.sqrt(s2)}}

// ---------- natural cubic spline ----------
// Piecewise cubics through every point with continuous first and second derivatives and zero curvature at both ends.
// The second derivatives M solve a tridiagonal system. Outside the knots it continues as a straight line.
export function naturalCubicSpline(xs,ys){const n=xs.length
  if(n<2||ys.length!==n)throw Error('spline: need at least 2 points and equal lengths')
  for(let i=1;i<n;i++)if(!(xs[i]>xs[i-1]))throw Error('spline: x must be strictly increasing')
  const h=Array.from({length:n-1},(_,i)=>xs[i+1]-xs[i]),M=new Float64Array(n)
  if(n>2){const m=n-2,a=new Float64Array(m),b=new Float64Array(m),c=new Float64Array(m),d=new Float64Array(m)
    for(let k=0;k<m;k++){const i=k+1;a[k]=h[i-1];b[k]=2*(h[i-1]+h[i]);c[k]=h[i];d[k]=6*((ys[i+1]-ys[i])/h[i]-(ys[i]-ys[i-1])/h[i-1])}
    M.set(thomas(a,b,c,d),1)}
  const seg=x=>{let lo=0,hi=n-2;while(lo<hi){const mid=(lo+hi+1)>>1;if(xs[mid]<=x)lo=mid;else hi=mid-1}return lo}
  const piece=(x,i)=>{const hi=h[i],u=xs[i+1]-x,v=x-xs[i]
    return {f:M[i]*u**3/(6*hi)+M[i+1]*v**3/(6*hi)+(ys[i]/hi-M[i]*hi/6)*u+(ys[i+1]/hi-M[i+1]*hi/6)*v,
      d1:-M[i]*u*u/(2*hi)+M[i+1]*v*v/(2*hi)-(ys[i]/hi-M[i]*hi/6)+(ys[i+1]/hi-M[i+1]*hi/6),d2:(M[i]*u+M[i+1]*v)/hi}}
  const f=x=>{if(x<xs[0])return ys[0]+piece(xs[0],0).d1*(x-xs[0])
    if(x>xs[n-1])return ys[n-1]+piece(xs[n-1],n-2).d1*(x-xs[n-1])
    return piece(x,seg(x)).f}
  f.deriv=x=>piece(Math.min(Math.max(x,xs[0]),xs[n-1]),seg(Math.min(Math.max(x,xs[0]),xs[n-1]))).d1
  f.second=x=>x<xs[0]||x>xs[n-1]?0:piece(x,seg(x)).d2
  f.M=[...M];return f}

// ---------- random numbers ----------
// mulberry32: small, fast, seeded, so every Monte Carlo result is reproducible.
export function rng(seed=1){let a=seed>>>0
  return ()=>{a=a+0x6D2B79F5>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296}}
// Standard normals by Box-Muller
export function normals(u){let spare=null
  return ()=>{if(spare!==null){const s=spare;spare=null;return s}
    let u1;do u1=u();while(u1<=0);const u2=u(),r=Math.sqrt(-2*Math.log(u1));spare=r*Math.sin(2*Math.PI*u2);return r*Math.cos(2*Math.PI*u2)}}
export const quantile=(sorted,q)=>{const i=(sorted.length-1)*q,lo=Math.floor(i),hi=Math.ceil(i);return sorted[lo]+(sorted[hi]-sorted[lo])*(i-lo)}

// ---------- Black-Scholes reference ----------
// Normal CDF by Hart's double-precision algorithm as given by G. West, "Better approximations to cumulative normal
// functions" (2005): a rational function below 7.07 and a continued fraction above, accurate to about 1e-15.
function normTail(z){if(z>37)return 0;const e=Math.exp(-z*z/2)
  if(z<7.07106781186547){let b=3.52624965998911e-02*z+0.700383064443688;b=b*z+6.37396220353165;b=b*z+33.912866078383
    b=b*z+112.079291497871;b=b*z+221.213596169931;b=b*z+220.206867912376;const n=e*b
    let d=8.83883476483184e-02*z+1.75566716318264;d=d*z+16.064177579207;d=d*z+86.7807322029461;d=d*z+296.564248779674
    d=d*z+637.333633378831;d=d*z+793.826512519948;d=d*z+440.413735824752;return n/d}
  let b=z+0.65;b=z+4/b;b=z+3/b;b=z+2/b;b=z+1/b;return e/b/2.506628274631}
export const normCdf=x=>x>0?1-normTail(x):normTail(-x),normPdf=x=>Math.exp(-x*x/2)/Math.sqrt(2*Math.PI)
// European option on a stock with continuous yield q
export function bsPrice({S,K,T,r,q=0,sigma,type='call'}){
  if(T<=0||sigma<=0){const fwd=S*Math.exp((r-q)*Math.max(T,0)),df=Math.exp(-r*Math.max(T,0));return df*Math.max(type==='call'?fwd-K:K-fwd,0)}
  const v=sigma*Math.sqrt(T),d1=(Math.log(S/K)+(r-q+sigma*sigma/2)*T)/v,d2=d1-v
  return type==='call'?S*Math.exp(-q*T)*normCdf(d1)-K*Math.exp(-r*T)*normCdf(d2):K*Math.exp(-r*T)*normCdf(-d2)-S*Math.exp(-q*T)*normCdf(-d1)}
export function bsVega({S,K,T,r,q=0,sigma}){const v=sigma*Math.sqrt(T),d1=(Math.log(S/K)+(r-q+sigma*sigma/2)*T)/v;return S*Math.exp(-q*T)*normPdf(d1)*Math.sqrt(T)}

// Implied volatility: the sigma at which pricer(sigma) equals the market price. method: bisection | newton | secant.
// Newton needs vega, so with a pricer that has no closed-form vega (the finite-difference American pricer) it uses a
// central-difference vega. If Newton or the secant leave [lo, hi] or fail, bisection finishes (reported as fallback).
export function impliedVol(price,opt,{method='newton',pricer=bsPrice,vega,lo=1e-3,hi=5,tol=1e-8}={}){
  const f=s=>pricer({...opt,sigma:s})-price
  const flo=f(lo),fhi=f(hi)
  if(!Number.isFinite(flo)||!Number.isFinite(fhi))throw Error('impliedVol: the pricer must return a number')
  if(flo>0||fhi<0)return {sigma:null,iter:0,converged:false,reason:'price outside the no-arbitrage range'}
  let res
  if(method==='bisection')res=bisection(f,lo,hi,{tol})
  else if(method==='newton'){const g=vega??(pricer===bsPrice?s=>bsVega({...opt,sigma:s}):s=>(f(s+1e-4)-f(s-1e-4))/2e-4)
    // Manaster-Koehler start: the inflection point of price in sigma, sqrt(2 |ln(F/K)| / T). Newton from there moves
    // monotonically to the root of a Black-Scholes price. Near the money that point is ~0, so the Brenner-Subrahmanyam
    // at-the-money estimate sqrt(2 pi / T) price / S is used instead.
    const mk=Math.sqrt(2*Math.abs(Math.log(opt.S/opt.K)+(opt.r-(opt.q??0))*opt.T)/opt.T)
    res=newton(f,g,mk>.05?mk:Math.min(Math.max(Math.sqrt(2*Math.PI/opt.T)*price/opt.S,.01),2),{tol})}
  else if(method==='secant')res=secant(f,.2,.3,{tol})
  else throw Error('impliedVol: unknown method '+method)
  if(!res.converged||!(res.x>=lo&&res.x<=hi)){const b=bisection(f,lo,hi,{tol});return {sigma:b.x,iter:res.iter+b.iter,converged:b.converged,fallback:true}}
  return {sigma:res.x,iter:res.iter,converged:true}}

// ---------- Monte Carlo ----------
// Risk-neutral GBM terminal prices, discounted payoff mean and its standard error. With antithetic variates each
// normal draw z is paired with -z, which cancels much of the noise for monotone payoffs. paths counts payoffs.
export function monteCarlo({S,K,T,r,q=0,sigma,type='call',paths=100000,antithetic=false,seed=1}){
  const z=normals(rng(seed)),drift=(r-q-sigma*sigma/2)*T,vol=sigma*Math.sqrt(T),df=Math.exp(-r*T)
  const pay=s=>type==='call'?Math.max(s-K,0):Math.max(K-s,0),n=antithetic?Math.floor(paths/2):paths
  let sum=0,sum2=0
  for(let i=0;i<n;i++){const e=z();let v=pay(S*Math.exp(drift+vol*e));if(antithetic)v=(v+pay(S*Math.exp(drift-vol*e)))/2;sum+=v;sum2+=v*v}
  const m=sum/n,sd=Math.sqrt(Math.max(sum2-n*m*m,0)/(n-1));return {price:df*m,se:df*sd/Math.sqrt(n),paths:antithetic?2*n:n}}
// Stationary bootstrap (Politis and Romano 1994) of a daily P&L series: each path strings together blocks that start
// at random days and have geometric lengths with mean `block`, which keeps volatility clustering and short-run
// autocorrelation. For each path: total, max drawdown (from the start), and the t-statistic of its mean.
export function blockBootstrap(v,{horizon,block=20,paths=10000,seed=1}={}){const u=rng(seed),N=v.length,p=1/block
  const sum=new Float64Array(paths),dd=new Float64Array(paths),t=new Float64Array(paths)
  for(let k=0;k<paths;k++){let i=Math.floor(u()*N),cum=0,peak=0,worst=0,s2=0
    for(let j=0;j<horizon;j++){if(j>0)i=u()<p?Math.floor(u()*N):(i+1)%N
      const x=v[i];cum+=x;s2+=x*x;if(cum>peak)peak=cum;if(peak-cum>worst)worst=peak-cum}
    const m=cum/horizon,sd=Math.sqrt(Math.max(s2-horizon*m*m,0)/(horizon-1));sum[k]=cum;dd[k]=worst;t[k]=sd>0?m/sd*Math.sqrt(horizon):0}
  return {sum,dd,t}}

// ---------- finite differences ----------
// Central differences: error O(h^2). Used for Greeks of any pricer by bumping one input.
export const diff=(f,x,h=1e-4)=>(f(x+h)-f(x-h))/(2*h)
export const diff2=(f,x,h=1e-3)=>(f(x+h)-2*f(x)+f(x-h))/(h*h)
export function greeks(pricer,opt,{hS=opt.S*1e-3,hV=1e-3,hT=1/365}={}){const at=o=>pricer({...opt,...o})
  return {price:at({}),delta:diff(S=>at({S}),opt.S,hS),gamma:diff2(S=>at({S}),opt.S,hS),vega:diff(sigma=>at({sigma}),opt.sigma,hV),
    theta:opt.T>hT?-(at({T:opt.T})-at({T:opt.T-hT}))/hT:null}}
// Black-Scholes PDE in x = ln S, solved backward from expiry on a uniform grid centered at today's price:
//   V_tau = (sigma^2/2) V_xx + (r - q - sigma^2/2) V_x - r V
// Crank-Nicolson (theta = 1/2) is second order in time and space. Its first `rannacher` steps are fully implicit, which
// damps the oscillations the kinked payoff would otherwise cause. American options solve the linear complementarity
// problem V >= payoff at every step by projected SOR. Returns price, delta and gamma read off the grid.
export function crankNicolson({S,K,T,r,q=0,sigma,type='call',american=false,M=400,N=400,width=6,rannacher=4,omega=1.2}){
  if(M%2)M++;const x0=Math.log(S),half=width*sigma*Math.sqrt(T),dx=2*half/M,dt=T/N
  const xs=Array.from({length:M+1},(_,j)=>x0-half+j*dx),Ss=xs.map(Math.exp)
  const payoff=Ss.map(s=>type==='call'?Math.max(s-K,0):Math.max(K-s,0))
  const a=sigma*sigma/2,b=r-q-a,al=a/dx/dx-b/(2*dx),be=-2*a/dx/dx-r,ga=a/dx/dx+b/(2*dx)
  const edge=tau=>{const lo=type==='call'?0:K*Math.exp(-r*tau)-Ss[0]*Math.exp(-q*tau),hi=type==='call'?Ss[M]*Math.exp(-q*tau)-K*Math.exp(-r*tau):0
    return american?[Math.max(lo,payoff[0]),Math.max(hi,payoff[M])]:[lo,hi]}
  let V=Float64Array.from(payoff);const n=M-1
  const sub=new Float64Array(n),dia=new Float64Array(n),sup=new Float64Array(n),rhs=new Float64Array(n)
  for(let s=1;s<=N;s++){const th=s<=rannacher?1:.5,tau=s*dt,[l0,h0]=edge(tau-dt),[l1,h1]=edge(tau)
    for(let k=0;k<n;k++){const j=k+1;sub[k]=-th*dt*al;dia[k]=1-th*dt*be;sup[k]=-th*dt*ga
      rhs[k]=V[j]+(1-th)*dt*(al*V[j-1]+be*V[j]+ga*V[j+1])}
    rhs[0]+=th*dt*al*l1;rhs[n-1]+=th*dt*ga*h1
    let W
    if(!american)W=thomas(sub,dia,sup,rhs)
    else{W=Float64Array.from({length:n},(_,k)=>Math.max(V[k+1],payoff[k+1]))
      for(let it=0;it<10000;it++){let err=0
        for(let k=0;k<n;k++){const y=(rhs[k]-(k>0?sub[k]*W[k-1]:0)-(k<n-1?sup[k]*W[k+1]:0))/dia[k]
          const w=Math.max(payoff[k+1],W[k]+omega*(y-W[k]));err=Math.max(err,Math.abs(w-W[k]));W[k]=w}
        if(err<1e-9)break}}
    V=new Float64Array(M+1);V[0]=l1;V[M]=h1;V.set(W,1)}
  const c=M/2,dV=(V[c+1]-V[c-1])/(2*dx),d2V=(V[c+1]-2*V[c]+V[c-1])/(dx*dx)
  return {price:V[c],delta:dV/S,gamma:(d2V-dV)/(S*S)}}
