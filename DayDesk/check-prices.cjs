const fs=require('fs'),assert=require('node:assert/strict')
const nodes={}
global.document={getElementById:k=>nodes[k]??={value:'',getContext:()=>({}),querySelector:()=>null}}
global.devicePixelRatio=1;global.localStorage={};global.window={}
const source=fs.readFileSync(__dirname+'/index.html','utf8').split('<script>')[1].split("fetch('/data')")[0]
new Function('assert','fs','dir',source+`
list=JSON.parse(fs.readFileSync(dir+'/list.json'))
cache=JSON.parse(fs.readFileSync(dir+'/bars.json'))
mode='Buy ideas';ideaUnderTen=true
assert(belowTen(9.99)&&!belowTen(10)&&!belowTen(0)&&!belowTen(NaN))
for(const strict of [false,true]){
 strictOnly=strict;page=0;scan()
 console.log($('count').textContent)
 const keys=new Set()
 const pages=Number($('page').textContent.split('/')[1])
 for(page=0;page<pages;page++){
 scan()
 for(const m of $('rows').innerHTML.matchAll(/data-key="([^"]+)/g)){
 const b=readBars(m[1]),p=b.at(-1)[4]
 assert(p>0&&p<10)
 if(!idea(b)){
 assert(!strict&&b.length>=30&&b.reduce((a,x)=>a+x[4]*x[5],0)>=500000)
 assert(Math.max(...b.map(x=>x[2]))-Math.min(...b.map(x=>x[3]))>=p*.01)
 }
 keys.add(m[1])
 }
 }
 assert.equal(keys.size,$('count').textContent.match(/[0-9]+/g).slice(0,2).reduce((n,x)=>n+Number(x),0))
}
`)(assert,fs,__dirname)
