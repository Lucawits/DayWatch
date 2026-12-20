// Market intraday momentum (PLAN.md): published rule, run once on 2016–2026.
import fs from 'node:fs'
import zlib from 'node:zlib'
import {CostModel} from '../../quant/src/costs.mjs'
import {get,etDate} from '../daily/fetch.mjs'
import {stats} from '../daily/daily.mjs'

const STORE=new URL('../../.automation/im/',import.meta.url),money=x=>Math.round(x*100)/100
const cost=new CostModel({borrowFeeAnnual:.005})
const cached=async(name,fn)=>{const f=new URL(name,STORE);if(fs.existsSync(f))return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)))
  const v=await fn();fs.mkdirSync(STORE,{recursive:true});fs.writeFileSync(f,zlib.gzipSync(JSON.stringify(v)));return v}
async function bars(sym,tf){
  const out=[];let token=''
  do{const j=await get(`https://data.alpaca.markets/v2/stocks/bars?symbols=${sym}&timeframe=${tf}&start=2015-12-01&end=2026-12-18T22:00:00Z&adjustment=split&feed=sip&limit=10000${token?'&page_token='+token:''}`)
    out.push(...(j.bars?.[sym]??[]).map(b=>[Date.parse(b.t),b.c]));token=j.next_page_token}while(token)
  return out
}
const etUtc=(date,hhmm)=>{for(const h of [4,5]){const t=Date.parse(`${date}T${hhmm}:00Z`)+h*3600e3;if(new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(t)===hhmm)return t}}

// days: [{date, close: ms}], five: Map(startMs -> close), daily: Map(date -> close)
export function trades(days,five,daily,{stress=1,combined=false}={}){
  const out=[];let prev=null
  for(const {date,close} of days){
    const c=daily.get(date)
    if(c==null){prev=null;continue}
    const p10=five.get(etUtc(date,'09:55')),pIn=five.get(close-35*60e3),p1500=five.get(close-65*60e3)
    if(prev!=null&&p10!=null&&pIn!=null&&(!combined||p1500!=null)){
      const r1=p10/prev-1,r12=combined?pIn/p1500-1:0,sgn=Math.sign(r1)
      if(sgn&&(!combined||Math.sign(r12)===sgn)){
        const qty=Math.floor(10000/pIn),entry=pIn*(1+sgn*.0001*stress),exit=c*(1-sgn*(stress>1?.0001:0))
        const fees=cost.fees(sgn>0?'buy':'sell',qty,entry,close-30*60e3)+cost.fees(sgn>0?'sell':'buy',qty,exit,close)+(sgn<0?cost.borrow(qty*entry,30*60e3):0)
        out.push({d:date,side:sgn>0?'long':'short',r1:+r1.toFixed(5),net:money(sgn*qty*(exit-entry)-fees)})
      }
    }
    prev=c
  }
  return out
}

if(process.argv[1]?.endsWith('im.mjs')){
  const cal=await cached('calendar.json.gz',()=>get('https://paper-api.alpaca.markets/v2/calendar?start=2016-01-01&end=2026-12-18'))
  const days=cal.map(x=>({date:x.date,close:etUtc(x.date,x.close)}))
  const res={}
  for(const sym of ['SPY','QQQ','IWM']){
    const five=new Map((await cached(sym+'-5m.json.gz',()=>bars(sym,'5Min'))))
    const daily=new Map((await cached(sym+'-1d.json.gz',()=>bars(sym,'1Day'))).map(([t,c])=>[etDate(t),c]))
    for(const combined of [false,true]){
      const b=trades(days,five,daily,{combined}),s=trades(days,five,daily,{combined,stress:3})
      const st=stats(b,{boot:10000}),ss=stats(s),pos=Object.values(st.years).filter(v=>v>0).length
      const key=sym+(combined?'-combined':'')
      res[key]={base:st,stress:{net:ss.net,perTrade:ss.perTrade},yearsPositive:pos,
        pass:st.net>0&&ss.net>0&&st.ci95[0]>0&&pos>=7}
      console.log(`${key.padEnd(13)} n ${st.n} base ${st.net} (${st.perTrade}/trade) stress ${ss.net} CI [${st.ci95}] dd ${st.dd} years+ ${pos}/11 ${JSON.stringify(st.years)}`)
    }
  }
  fs.writeFileSync(new URL('results.json',import.meta.url),JSON.stringify(res,null,1)+'\n')
  console.log('PRIMARY (SPY):',res.SPY.pass?'PASS':'FAIL')
}
