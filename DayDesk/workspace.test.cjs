const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

// Exercise the existing scanner/replay logic and the animation integration
// without pretending a DOM double is a real browser or market-data feed.
const source = fs.readFileSync(require('node:path').join(__dirname, 'workspace.js'), 'utf8')
function harness({reduced = false, motion = true} = {}) {
  let nativeCalls = 0, motionCalls = 0
  const canvas = {scale(){}, fillRect(){}, fillText(){}, beginPath(){}, lineTo(){}, moveTo(){}, stroke(){}, save(){}, restore(){}, setLineDash(){}}
  class Element {
    constructor(id) {
      this.id = id; this.children = []; this.dataset = {}; this.attributes = {}
      this.textContent = ''; this.value = ''; this.disabled = false; this.hidden = false
      this.clientWidth = 820; this.clientHeight = 320; this.tagName = 'BUTTON'
      this.classList = {toggle(){}}
    }
    set innerHTML(value) {
      this.markup = value; this.children = []
      if (this.id === 'session') this.value = /<option>(.*?)<\/option>/.exec(value)?.[1] || ''
      if (['rail','ranges','rows'].includes(this.id)) {
        for (const [, attrs, inner] of value.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
          const child = new Element('button'); child.textContent = inner
          child.dataset.key = /data-key="([^"]+)"/.exec(attrs)?.[1]
          child.dataset.idx = /data-idx="([^"]+)"/.exec(attrs)?.[1]
          child.attributes['aria-pressed'] = /aria-pressed="([^"]+)"/.exec(attrs)?.[1]
          this.children.push(child)
        }
      }
      if (this.id === 'metrics') for (const [, valueText] of value.matchAll(/<b>([^<]+)<\/b>/g)) {
        const metric = new Element('metric'); const b = new Element('b')
        b.textContent = valueText; metric.children.push(b); this.children.push(metric)
      }
      if (this.id === 'log' && value) this.children.push(new Element('log-entry'))
    }
    get innerHTML() {return this.markup || ''}
    get firstElementChild() {return this.children[0]}
    querySelector() {return this.children[0] || null}
    querySelectorAll() {return this.children}
    setAttribute(name,value) {this.attributes[name] = value}
    closest() {return this}
    focus() {}
    add() {}
    getContext() {return canvas}
    animate() {nativeCalls++; return {cancel(){}}}
  }
  const nodes = new Map()
  const get = id => {if (!nodes.has(id)) nodes.set(id,new Element(id)); return nodes.get(id)}
  get('qty').value = '2'
  const start = Date.parse('2026-12-18T14:30:00Z') / 1000
  const makeBars = (price) => Array.from({length:78},(_,i)=>[start+i*300, price+i*.05, price+i*.05+.2, price+i*.05-.1, price+i*.05+.1, 10000])
  const list = [{key:'AAPL',name:'Apple Inc.',ex:'NASDAQ',sector:'US equities'},{key:'MSFT',name:'Microsoft Corp.',ex:'NASDAQ',sector:'US equities'},{key:'EMPTY',name:'No recorded prices',ex:'Other US',sector:'US equities'}]
  const cache = {AAPL:{key:'AAPL',bars:makeBars(100)},MSFT:{key:'MSFT',bars:makeBars(200)}}
  const fixture = {list,cache}
  const localStorage = {}
  const context = vm.createContext({
    console, fixture, localStorage, devicePixelRatio:1, matchMedia:()=>({matches:reduced}),
    document:{getElementById:get,querySelector:get,activeElement:null},
    window:motion?{Motion:{animate(){motionCalls++;return {cancel(){}}}}}:{},
    ResizeObserver:class{observe(){}}, setInterval(){}, setTimeout,
    Option:class{}, alert(){},
    fetch:async path=>({ok:true,json:async()=>path==='/data'?fixture:path.startsWith('/history/')?{key:path.slice(9),bars:cache[path.slice(9)]?.bars||[]}:cache[path.slice(1)]||null})
  })
  vm.runInContext(source, context)
  const run = script=>vm.runInContext(script,context)
  const ready = async()=>{await new Promise(resolve=>setImmediate(resolve))}
  return {get,run,ready,localStorage,counts:()=>({nativeCalls,motionCalls})}
}
test('saved data loads, filters, watchlist and symbol selection work',async()=>{
  const h=harness(); await h.ready()
  assert.equal(h.get('ticker').textContent,'AAPL')
  assert.match(h.get('count').textContent,/3 matches/)
  assert.match(h.get('metrics').innerHTML,/Last close/)
  assert.equal(h.get('chartEmpty').hidden,true)
  h.get('query').value='Microsoft'; h.get('query').oninput()
  assert.match(h.get('count').textContent,/1 match/)
  assert.equal(h.get('rows').children[0].dataset.key,'MSFT')
  await h.run("load('MSFT')")
  assert.equal(h.get('ticker').textContent,'MSFT')
  h.get('star').onclick()
  assert.equal(h.get('star').attributes['aria-pressed'],'true')
  assert.deepEqual(JSON.parse(h.localStorage.dayWatchUSStars),['MSFT'])
})
test('all six chart ranges and pointer interactions render without an exception',async()=>{
  const h=harness(); await h.ready()
  for(let i=0;i<6;i++){
    h.get('ranges').onclick({target:h.get('ranges').children[i]}); await h.ready()
    assert.equal(h.get('ranges').children[i].attributes['aria-pressed'],'true')
    h.get('chart').onpointermove({offsetX:100});h.get('chart').onpointerleave()
  }
  await h.run("load('EMPTY')")
  assert.equal(h.get('chartEmpty').hidden,false)
})
test('paper replay buys and sells on the next recorded open and reports activity',async()=>{
  const h=harness();await h.ready()
  h.get('start').onclick()
  assert.match(h.get('status').textContent,/REPLAY/)
  assert.equal(h.run('i'),6)
  assert.equal(h.get('ranges').children[2].disabled,true)
  h.get('buy').onclick(); assert.equal(h.run('held'),2)
  assert.match(h.get('log').innerHTML,/Bought 2/)
  assert.equal(h.run('i'),7)
  h.get('sell').onclick(); assert.equal(h.run('held'),0)
  assert.match(h.get('log').innerHTML,/Sold 2/)
  h.get('start').onclick()
  assert.equal(h.run('playing'),false)
})
test('motion API is called for changes; reduced motion suppresses all animation',async()=>{
  const h=harness();await h.ready();assert.ok(h.counts().motionCalls>0);assert.equal(h.counts().nativeCalls,0)
  const still=harness({reduced:true});await still.ready();assert.deepEqual(still.counts(),{nativeCalls:0,motionCalls:0})
  const fallback=harness({motion:false});await fallback.ready();assert.ok(fallback.counts().nativeCalls>0)
})
