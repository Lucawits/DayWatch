// Completed five-minute USD OHLCV bars. Times in UTC milliseconds.
import { CostModel } from '../quant/src/costs.mjs'

export const BAR_MS = 300_000
export const MAX_FEED_AGE = 20 * 60_000
const MINUTE = 60_000
const dollars = n => Math.round((n + Number.EPSILON) * 100) / 100
const priceUp = n => Math.ceil(n * 10000 - 1e-8) / 10000
const priceDown = n => Math.floor(n * 10000 + 1e-8) / 10000
const positive = n => Number.isFinite(n) && n > 0
const validBar = b => b && Number.isSafeInteger(b.ts) && b.ts % BAR_MS === 0 &&
  [b.open,b.high,b.low,b.close,b.volume].every(positive) &&
  b.high >= Math.max(b.open,b.close,b.low) && b.low <= Math.min(b.open,b.close)

export const DEFAULT_CONFIG = Object.freeze({
  capital: 10_000, maxPosition: 2_000, riskPerTrade: 25, dailyLoss: 100,
  maxPositions: 3, maxTrades: 10, minPrice: 1, maxPrice: 1000, maxDrawdownPct: 5,
  holdMinutes: 60, strategy: 'continuous', reinvestProceeds: true,
  symbols: []
})

export function validateConfig(input, allowedSymbols, mode) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Trading settings are required.')
  const c = { ...DEFAULT_CONFIG, ...input }
  const numeric = ['capital','maxPosition','riskPerTrade','dailyLoss','minPrice','maxPrice','holdMinutes','maxPositions','maxTrades','maxDrawdownPct']
  for (const field of numeric) if (!positive(c[field])) throw Error('Enter a positive number for ' + field + '.')
  for (const field of ['holdMinutes','maxPositions','maxTrades']) {
    if (!Number.isSafeInteger(c[field])) throw Error(field + ' must be a whole number.')
  }
  if (c.capital > 10_000_000 || c.maxPosition > c.capital || c.dailyLoss > c.capital ||
      c.riskPerTrade > c.dailyLoss || c.maxPrice <= c.minPrice ||
      c.maxPositions > 50 || c.maxTrades > 500 || c.holdMinutes > 390 || c.maxDrawdownPct>100) {
    throw Error('Check the capital, risk, price range and position limits.')
  }
  if (!Object.hasOwn(STRATEGIES, c.strategy)) throw Error('Unknown paper strategy.')
  if(typeof c.reinvestProceeds!=='boolean')throw Error('Choose a valid paper buying-power model.')
  if (!Array.isArray(c.symbols) || !c.symbols.length || c.symbols.length > allowedSymbols.size ||
      c.symbols.some(s => typeof s !== 'string' || !allowedSymbols.has(s)) ||
      new Set(c.symbols).size !== c.symbols.length) {
    throw Error('No valid market universe is available from the DayWatch directory.')
  }
  return Object.freeze(Object.fromEntries(Object.keys(DEFAULT_CONFIG).map(k => [k,k==='symbols' ? Object.freeze([...c.symbols]) : c[k]])))
}

export function normalizeBars(symbol, raw) {
  if (!Array.isArray(raw)) return []
  const unique = new Map()
  for (const row of raw) {
    if (!Array.isArray(row) || row.length !== 6) continue
    const [seconds, open, high, low, close, volume] = row
    const ts = seconds * 1000
    const bar={symbol,ts,open,high,low,close,volume}
    if (!validBar(bar)) continue
    unique.set(ts,bar)
  }
  return [...unique.values()].sort((a,b)=>a.ts-b.ts)
}

// Strategies consume observed bars alone. They do not access balances or order execution.
function breakout(bars, session, rolling=false) {
  if (bars.length < 7 || bars[0].ts !== session.open ||
      bars.some((b,i)=>b.ts !== session.open + i*BAR_MS)) return null
  const current = bars.at(-1)
  const previous = bars.at(-2)
  const reference=rolling?bars.slice(-7,-1):bars.slice(0,6)
  const ceiling = Math.max(...reference.map(b=>b.high))
  const volume = bars.reduce((n,b)=>n+b.volume,0)
  const turnover = bars.reduce((n,b)=>n+(b.high+b.low+b.close)*b.volume/3,0)
  const average = bars.slice(-7,-1).reduce((n,b)=>n+b.volume,0)/6
  const relativeVolume = current.volume/average
  if (turnover < 250_000 || relativeVolume < 1.25 || previous.close > ceiling ||
      current.close <= ceiling || current.close <= turnover/volume) return null
  const stop = priceDown(Math.min(current.close*.995,...bars.slice(-3).map(b=>b.low)))
  if (stop <= 0 || (current.close-stop)/current.close > .03) return null
  return { stop, reason: (rolling?'Rolling 30-minute high crossed':'Opening range crossed')+' · '+relativeVolume.toFixed(2)+'× recent volume' }
}

function recovery(bars, session) {
  if (bars.length < 7 || bars[0].ts !== session.open ||
      bars.some((b,i)=>b.ts !== session.open+i*BAR_MS)) return null
  const last=bars.at(-1), prev=bars.at(-2)
  if(last.close<3 || last.close<=prev.high || last.close<=last.open || last.volume*last.close<50000) return null
  const volume=bars.reduce((sum,b)=>sum+b.volume,0)
  const mean=bars.reduce((sum,b)=>sum+b.volume*(b.high+b.low+b.close)/3,0)/volume
  if(last.close>mean*.96)return null
  const stop=priceDown(Math.min(last.close*.993,prev.low,last.low))
  if(stop<=0 || last.close-stop>last.close*.025)return null
  return {stop,reason:'Recovery above previous high · '+((1-last.close/mean)*100).toFixed(2)+'% below volume-weighted price'}
}

export const STRATEGIES = Object.freeze({
  recovery: { name: 'Deep recovery · signal at $3 or higher · experimental', evaluate: recovery, status: 'Experimental / paper' },
  continuous: { name: 'Continuous breakout (opening + rolling range)', evaluate: (bars,session)=>breakout(bars,session)||breakout(bars,session,true), status: 'Experimental / paper' },
  orb: { name: 'Opening-range breakout', evaluate: (bars,session)=>breakout(bars,session), status: 'Experimental / paper' }
})

// Broker interface: submitOrder, cancelOrder, processBar, snapshot. A broker adapter can
// implement acknowledgement/fill reconciliation separately; the browser never sees credentials.
export class PaperBroker {
  constructor(capital, costs = new CostModel(), {reinvestProceeds=false}={}) {
    this.startingCash = capital
    this.cash = capital
    this.spendable = capital
    this.reinvestProceeds=reinvestProceeds
    this.costs = costs
    this.positions = new Map()
    this.pending = new Map()
    this.orders = []
    this.fills = []
    this.closedTrades = []
    this.marks = new Map()
    this.nextId = 1
  }

  get equity() {
    return dollars(this.cash + [...this.positions.values()].reduce((n,p)=>n+(this.marks.get(p.symbol)?.price ?? p.entry)*p.qty,0))
  }
  get realized() { return dollars(this.closedTrades.reduce((n,t)=>n+t.pnl,0)) }
  get reservedCash() {
    return [...this.pending.values()].filter(o=>o.side==='buy').reduce((n,o)=>n+o.qty*o.limitPrice+this.costs.fees('buy',o.qty,o.limitPrice,o.createdAt),0)
  }
  // The selected paper model either releases proceeds immediately or restricts
  // their reuse until the next regular session. Neither model permits borrowing.
  get availableCash() { return Math.max(0,dollars(this.spendable-this.reservedCash)) }

  beginSession() {
    if(this.positions.size||this.pending.size)throw Error('Resolve existing paper exposure before starting a new session.')
    this.spendable=this.cash
    this.marks.clear()
  }

  submitOrder(intent, now) {
    if (!Number.isSafeInteger(intent.qty) || intent.qty < 1 ||
        !['buy','sell'].includes(intent.side) || !Number.isSafeInteger(now) ||
        this.pending.has(intent.symbol)) throw Error('Invalid or duplicate paper order.')
    if (intent.side === 'buy' && (this.positions.has(intent.symbol) || !positive(intent.limitPrice) ||
        intent.qty*intent.limitPrice+this.costs.fees('buy',intent.qty,intent.limitPrice,now)>this.availableCash)) throw Error('Paper order exceeds available cash.')
    if (intent.side === 'sell' && this.positions.get(intent.symbol)?.qty !== intent.qty) throw Error('Sell quantity must match the held position.')
    const order = { ...intent, id: this.nextId++, createdAt: now, status: 'Pending', filledQty: 0 }
    this.orders.push(order)
    this.pending.set(order.symbol,order)
    return order
  }

  cancelOrder(order, reason, now) {
    if (this.pending.get(order.symbol) !== order) return
    order.status = 'Cancelled'
    order.completedAt = now
    order.result = reason
    this.pending.delete(order.symbol)
  }

  cancelEntries(reason, now) {
    for (const order of this.pending.values()) if (order.side === 'buy') this.cancelOrder(order,reason,now)
  }

  requestExit(symbol, reason, now) {
    const position = this.positions.get(symbol)
    if (!position || this.pending.has(symbol)) return
    this.submitOrder({symbol,side:'sell',qty:position.qty,reason},now)
  }

  flatten(reason, now) {
    this.cancelEntries(reason,now)
    for (const position of this.positions.values()) this.requestExit(position.symbol,reason,now)
  }

  #fill(order, rawPrice, bar, receivedAt, reason) {
    const side=order.side
    const adjusted=rawPrice+this.costs.slip(rawPrice,side)
    const price=side==='buy'?priceUp(adjusted):priceDown(adjusted)
    if (!positive(price)) { this.cancelOrder(order,'Invalid modeled price',receivedAt); return false }
    const qty=order.qty
    const fee=this.costs.fees(side,qty,price,bar.ts)
    if (side==='buy' && (price>order.limitPrice || price<order.minPrice || price<=order.stop || qty*price+fee>Math.min(this.cash,this.spendable))) {
      this.cancelOrder(order,'Price outside entry limits or insufficient cash',receivedAt)
      return false
    }
    const flow=dollars(qty*price)
    if (side==='buy') {
      const entryCost=dollars(flow+fee)
      this.cash=dollars(this.cash-entryCost)
      this.spendable=dollars(this.spendable-entryCost)
      this.positions.set(order.symbol,{symbol:order.symbol,qty,entry:price,entryCost,fee,
        stop:order.stop,target:priceUp(price+order.rewardRisk*(price-order.stop)),openedAt:bar.ts,
        holdUntil:bar.ts+order.holdMinutes*MINUTE, strategy:order.strategy})
    } else {
      const position=this.positions.get(order.symbol)
      if (!position || position.qty!==qty) return false
      const proceeds=dollars(flow-fee)
      this.cash=dollars(this.cash+proceeds)
      if(this.reinvestProceeds)this.spendable=dollars(this.spendable+proceeds)
      this.closedTrades.push({symbol:position.symbol,qty,entry:position.entry,exit:price,
        entryAt:position.openedAt,exitAt:bar.ts,observedAt:receivedAt,fees:dollars(position.fee+fee),
        pnl:dollars(proceeds-position.entryCost),reason})
      this.positions.delete(order.symbol)
    }
    order.status='Filled'
    order.filledQty=qty
    order.fillPrice=price
    order.completedAt=receivedAt
    order.marketBarAt=bar.ts
    order.result=reason
    this.pending.delete(order.symbol)
    this.fills.push({id:order.id,symbol:order.symbol,side,qty,price,fee,marketBarAt:bar.ts,observedAt:receivedAt,reason})
    return true
  }

  processBar(bar, receivedAt) {
    // Process one completed bar once. Submit/exit decisions are effective only in
    // an interval whose opening timestamp is at or after the decision time.
    const previousMark=this.marks.get(bar.symbol)
    if (previousMark && bar.ts<=previousMark.at) return
    const pending=this.pending.get(bar.symbol)
    if (pending && bar.ts>=pending.createdAt) {
      if (pending.side==='buy' && (bar.ts>=pending.expiresAt || bar.open>pending.limitPrice ||
          bar.open<=pending.stop || pending.qty>bar.volume)) {
        this.cancelOrder(pending,'Entry expired, price moved or volume unavailable',receivedAt)
      } else if (pending.side==='buy' || pending.qty<=bar.volume) {
        this.#fill(pending,bar.open,bar,receivedAt,pending.reason)
      }
    }
    // A protective exit becomes active with the simulated buy. If both triggers
    // occur inside the same observed OHLC bar, the adverse outcome takes priority.
    const position=this.positions.get(bar.symbol)
    const outstanding=this.pending.get(bar.symbol)
    if (position && bar.ts>=position.openedAt && !outstanding && position.qty<=bar.volume) {
      const stop=bar.low<=position.stop
      const target=bar.high>=position.target
      const time=bar.ts>=position.holdUntil
      if (stop||target||time) {
        // The time exit was scheduled when the position opened, so its
        // opening-bar execution cannot depend on the bar's later high or low.
        const reason=time?'Time exit':stop?'Stop loss':'Profit target'
        const rawPrice=time?bar.open:stop?Math.min(bar.open,position.stop):position.target
        const order=this.submitOrder({symbol:bar.symbol,side:'sell',qty:position.qty,reason},bar.ts)
        this.#fill(order,rawPrice,bar,receivedAt,reason)
      }
    }
    this.marks.set(bar.symbol,{price:bar.close,at:bar.ts})
  }

  snapshot() {
    return {
      startingCash:this.startingCash,cash:this.cash,spendable:this.spendable,availableCash:this.availableCash,equity:this.equity,
      realized:this.realized,unrealized:dollars(this.equity-this.startingCash-this.realized),
      positions:[...this.positions.values()].map(p=>{
        const mark=this.marks.get(p.symbol)
        const price=mark?.price??p.entry
        return {...p,mark:price,markAt:mark?.at??null,unrealized:dollars(price*p.qty-p.entryCost)}
      }),
      orders:this.orders.slice().reverse(),fills:this.fills.slice().reverse(),
      trades:this.closedTrades.slice().reverse(),pending:this.pending.size
    }
  }
}

export class AutomationEngine {
  constructor({config,session,mode,broker,evaluate=STRATEGIES[config.strategy].evaluate}) {
    this.evaluate=evaluate
    this.config=config
    this.session=session
    this.mode=mode
    this.broker=broker||new PaperBroker(config.capital,undefined,{reinvestProceeds:config.reinvestProceeds})
    this.bars=new Map()
    this.signals=[]
    this.events=[]
    this.paused=false
    this.halted=null
    this.lastObserved=0
    this.lastBar=0
    this.completedBars=0
    this.entries=0
    this.totalEntries=0
    this.peakEquity=config.capital
    this.lastSeen=new Map()
    this.symbolSet=new Set(config.symbols)
    this.eligibleSymbols=new Set()
    this.sessionStartingEquity=this.broker.equity
    this.sessionBars=0
    this.sessionTradeIndex=0
    this.sessions=[]
    this.sessionFinished=false
  }

  beginSession(session) {
    if(!this.sessionFinished)throw Error('Finish the previous session first.')
    this.broker.beginSession()
    this.session=session
    this.bars.clear()
    this.lastSeen.clear()
    this.eligibleSymbols.clear()
    this.lastBar=0
    this.entries=0
    this.sessionBars=0
    this.sessionTradeIndex=this.broker.closedTrades.length
    this.sessionStartingEquity=this.broker.equity
    this.halted=null
    this.sessionFinished=false
    this.note('New regular session · '+session.date,session.open)
  }

  note(message,at) {
    this.events.unshift({at,message})
    if(this.events.length>100)this.events.pop()
  }

  pause(now) {
    this.paused=true
    this.broker.cancelEntries('Paused by operator',now)
    this.note('New entries paused; protective exits remain active.',now)
  }
  resume(now) {
    if (this.halted) throw Error('A stopped session cannot be resumed.')
    this.paused=false
    this.note('New entries resumed.',now)
  }
  stop(reason,now) {
    if (!this.halted || (reason==='Maximum drawdown reached'&&this.halted!==reason)) {
      this.halted=reason
      this.note(reason,now)
    }
    this.broker.flatten(reason,now)
  }

  #risk(now) {
    this.peakEquity=Math.max(this.peakEquity,this.broker.equity)
    if (this.broker.equity<=this.peakEquity*(1-this.config.maxDrawdownPct/100)) this.stop('Maximum drawdown reached',now)
    else if (this.broker.equity<=this.sessionStartingEquity-this.config.dailyLoss) this.stop('Daily loss limit reached',now)
  }

  #evaluate(bar, receivedAt) {
    const c=this.config
    if (this.paused||this.halted||this.entries>=c.maxTrades ||
        receivedAt>=this.session.close-30*MINUTE ||
        bar.ts<this.session.open+30*MINUTE ||
        bar.close<c.minPrice||bar.close>=c.maxPrice ||
        this.broker.positions.has(bar.symbol)||this.broker.pending.has(bar.symbol)) return
    const signal=this.evaluate(this.bars.get(bar.symbol),this.session)
    if (!signal) return
    const record={symbol:bar.symbol,at:receivedAt,barAt:bar.ts,price:bar.close,reason:signal.reason,result:'Rejected'}
    this.signals.unshift(record)
    if(this.signals.length>100)this.signals.pop()
    const pendingBuys=[...this.broker.pending.values()].filter(o=>o.side==='buy').length
    if (this.broker.positions.size+pendingBuys>=c.maxPositions || this.entries+pendingBuys>=c.maxTrades) {
      record.result='Risk: position or trade limit'; return
    }
    const limitPrice=priceUp(Math.min(bar.close*1.001,c.maxPrice-0.0001))
    const risk=limitPrice-signal.stop
    if (risk<=0||risk/limitPrice>.03) {record.result='Risk: stop distance';return}
    const costs=this.broker.costs
    let qty=Math.floor(Math.min(c.maxPosition/limitPrice,this.broker.availableCash/limitPrice,
      c.riskPerTrade/risk,bar.volume*.01))
    const stopFill=priceDown(signal.stop+costs.slip(signal.stop,'sell'))
    while(qty>0 && (qty*(limitPrice-stopFill)+costs.fees('buy',qty,limitPrice,receivedAt)+
          costs.fees('sell',qty,stopFill,receivedAt)>c.riskPerTrade ||
          qty*limitPrice+costs.fees('buy',qty,limitPrice,receivedAt)>this.broker.availableCash)) qty--
    if(qty<1){record.result='Risk: budget, estimated costs or liquidity';return}
    this.broker.submitOrder({symbol:bar.symbol,side:'buy',qty,limitPrice,stop:signal.stop,
      rewardRisk:signal.rewardRisk??2,holdMinutes:c.holdMinutes,strategy:c.strategy,reason:signal.reason,
      minPrice:c.minPrice,expiresAt:Math.min(receivedAt+2*BAR_MS,this.session.close-30*MINUTE)},receivedAt)
    record.result='Paper order submitted'
  }

  receive(bar,receivedAt,{allowSignal=true}={}) {
    if(!validBar(bar))return false
    const end=bar.ts+BAR_MS
    if (this.sessionFinished||!Number.isSafeInteger(receivedAt)||receivedAt<this.lastObserved||end>receivedAt||bar.ts<this.session.open||
        end>this.session.close||!this.symbolSet.has(bar.symbol)||
        bar.ts<=(this.lastSeen.get(bar.symbol)??-Infinity)) return false
    this.lastSeen.set(bar.symbol,bar.ts)
    this.lastObserved=Math.max(this.lastObserved,receivedAt)
    this.lastBar=Math.max(this.lastBar,bar.ts)
    this.completedBars++
    this.sessionBars++
    if(bar.close>=this.config.minPrice&&bar.close<this.config.maxPrice)this.eligibleSymbols.add(bar.symbol)
    else this.eligibleSymbols.delete(bar.symbol)
    const history=this.bars.get(bar.symbol)||[]
    history.push(bar)
    this.bars.set(bar.symbol,history)
    // Warm-up/stale observations build context only. They cannot create orders or fills.
    if (this.mode==='forward' && receivedAt-end>MAX_FEED_AGE) return true
    const fills=this.broker.fills.length
    this.broker.processBar(bar,receivedAt)
    for (const fill of this.broker.fills.slice(fills)) if(fill.side==='buy'){this.entries++;this.totalEntries++}
    this.#risk(receivedAt)
    if (receivedAt>=this.session.close-30*MINUTE) this.stop('Session exit window',receivedAt)
    if (allowSignal) this.#evaluate(bar,receivedAt)
    return true
  }

  finish(now,reason='Session complete') {
    if(this.sessionFinished)return
    for(const order of this.broker.pending.values())this.broker.cancelOrder(order,'Session ended before another eligible fill',now)
    if (this.broker.positions.size) this.note('Session ended with unresolved paper exposure; no closing price was invented.',now)
    this.note(reason,now)
    if(this.sessionBars>0||now>=this.session.open){
      this.sessions.push({date:this.session.date,startingEquity:this.sessionStartingEquity,endingEquity:this.broker.equity,
        pnl:dollars(this.broker.equity-this.sessionStartingEquity),trades:this.broker.closedTrades.length-this.sessionTradeIndex,
        symbols:this.lastSeen.size,bars:this.sessionBars,unresolved:this.broker.positions.size,reason})
    }
    this.sessionFinished=true
  }

  snapshot() {
    return {...this.broker.snapshot(),session:this.session,config:this.config,mode:this.mode,
      paused:this.paused,halted:this.halted,lastObserved:this.lastObserved,lastBar:this.lastBar,
      completedBars:this.completedBars,entries:this.entries,totalEntries:this.totalEntries,
      sessionStartingEquity:this.sessionStartingEquity,sessionBars:this.sessionBars,
      observedSymbols:this.lastSeen.size,eligibleSymbols:this.eligibleSymbols.size,
      sessions:this.sessions,signals:this.signals,events:this.events}
  }
}
