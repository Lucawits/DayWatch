// Post hoc diagnostic for round 9 (not part of the pre-registered test): can the rule be traded as tested?
// The tested rule reads the month-end close and trades at that same close. Two schedules a bot can actually run:
// trade one session later, or read the signal one session early and trade at the month-end close (MOC).
import fs from 'node:fs'
import zlib from 'node:zlib'
import {ASSETS,STRESS,seriesOf,simulate} from './trend.mjs'
import {summary} from '../overnight/overnight.mjs'
const STORE=new URL('../../.automation/trend/',import.meta.url)
const S=Object.fromEntries(ASSETS.map(a=>[a,seriesOf(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(a+'.json.gz',STORE)))))]))
const row=(name,o)=>{const b=summary(simulate(S,o).days,{boot:10000}),st=summary(simulate(S,{...o,stress:STRESS}).days)
  return {name,net:b.net,ci99:b.ci99,stress:st.net,positiveYears:Object.values(b.years).filter(x=>x>0).length,dd:b.dd,sharpe:b.sharpe,years:b.years}}
const out={note:'post hoc diagnostic, run after the round 9 test; selects nothing',rows:[
  row('as tested: signal and trade at the month-end close',{}),
  row('trade at the next session close',{delay:1}),
  row('signal one session early, trade at the month-end close',{delay:-1})]}
fs.writeFileSync(new URL('results-delay.json',import.meta.url),JSON.stringify(out,null,1)+'\n')
for(const r of out.rows)console.log(r.name.padEnd(56),'net',Math.round(r.net),'ci99',r.ci99.map(Math.round).join('..'),'stress',Math.round(r.stress),'yrs',r.positiveYears,'dd',(r.dd*100).toFixed(1)+'%','sharpe',r.sharpe.toFixed(3))
