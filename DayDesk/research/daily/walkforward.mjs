// Walk-forward per WALKFORWARD.md: each year traded by the rule chosen from earlier years only.
import fs from 'node:fs'
import {PERIODS,RULES,BENCH,run,stats} from './daily.mjs'

export function eligible(trades,stressTrades,bench){
  const s=stats(trades),st=stats(stressTrades),ys=Object.values(s.years)
  return s.n>=150&&s.net>0&&st.net>0&&ys.length>0&&ys.filter(v=>v>0).length>=.6*ys.length&&s.perTrade>stats(bench).perTrade
    ?{perTradeStress:st.perTrade}:null
}

export function walk(base,stress,years){
  const before=(t,y)=>t.filter(x=>x.d<`${y}-01-01`),inYear=(t,y)=>t.filter(x=>x.d.startsWith(String(y)))
  const out=[]
  for(const y of years){
    const ok=RULES.map(r=>({r,e:eligible(before(base.get(r.id),y),before(stress.get(r.id),y),before(base.get('random-'+r.side),y))}))
      .filter(x=>x.e).sort((a,b)=>b.e.perTradeStress-a.e.perTradeStress)
    const pick=ok[0]?.r.id??null
    out.push({year:y,rule:pick,eligible:ok.map(x=>x.r.id),base:pick?inYear(base.get(pick),y):[],stress:pick?inYear(stress.get(pick),y):[]})
  }
  return out
}

if(process.argv[1]?.endsWith('walkforward.mjs')){
  PERIODS.all=['2016-01-04','2026-12-18']
  const rules=[...RULES,...BENCH],base=run(rules,'all'),stress=run(rules,'all',{stress:2})
  const w=walk(base,stress,[2017,2018,2019,2020,2021,2022,2023,2024,2025,2026])
  const all=w.flatMap(x=>x.base),allS=w.flatMap(x=>x.stress)
  const res={years:w.map(x=>({year:x.year,rule:x.rule,eligible:x.eligible.length,net:stats(x.base).net,stress:stats(x.stress).net,n:x.base.length})),
    total:stats(all,{boot:10000}),totalStress:stats(allS)}
  fs.writeFileSync(new URL('results/walkforward.json',import.meta.url),JSON.stringify(res,null,1)+'\n')
  console.log(JSON.stringify(res,null,1))
}
