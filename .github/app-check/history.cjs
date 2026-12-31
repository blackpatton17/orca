const fs=require('fs'),path=require('path')
function add(auth,cwd,id,text,uuid){
 const dir=path.join(auth,'projects',cwd.replace(/[^a-zA-Z0-9]/g,'-'))
 if(!fs.realpathSync(auth).startsWith(fs.realpathSync(process.env.QA_RUN)+path.sep))throw Error('wrong fixture')
 fs.mkdirSync(dir,{recursive:true})
 fs.appendFileSync(path.join(dir,id+'.jsonl'),JSON.stringify({sessionId:id,cwd,uuid,parentUuid:null,timestamp:new Date().toISOString(),type:'user',message:{role:'user',content:text}})+'\n')
}
module.exports=add
