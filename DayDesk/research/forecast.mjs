import {read,save,sample} from './prediction-data.mjs'
import {fit,rank,evaluate} from './predictors.mjs'

if(process.argv[2]==='fit'){
  const train=sample(['A','B'],0,20),tune=sample(['C'],20,30)
  const models=fit(train.windows)
  const scores=Object.entries(models).map(([name,model])=>({name,...evaluate(rank(tune.windows,name,model))})).sort((a,b)=>b.lift-a.lift)
  console.log(train.info,tune.info)
  console.table(scores)
  const name=scores[0].name
  save('model',{train:train.info,tune:tune.info,scores,name,model:models[name]})
}else if(process.argv[2]==='validate'){
  const {name,model}=read('forecast/model.json')
  const validation=sample(['D'],30,40)
  const ranking=rank(validation.windows,name,model)
  const result=evaluate(ranking)
  console.log(name,validation.info,result)
  save('validation',{name,info:validation.info,result,ranking})
}else throw Error('Specify fit or validate')
