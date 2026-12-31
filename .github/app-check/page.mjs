import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
const wait=ms=>new Promise(r=>setTimeout(r,ms))
export async function drive({RUN,PORT,app,electron,WT,step,log}){
const win=process.platform==='win32',pid=app.pid
const {chromium}=createRequire(path.join(WT,'package.json'))('playwright-core')
const b=await chromium.connectOverCDP('http://127.0.0.1:'+PORT)
const c=await b.newBrowserCDPSession()
const ident=()=>win?execFileSync('powershell.exe',['-NoProfile','-Command',`$p=Get-Process -Id ${pid}; $p.Path; $p.StartTime.Ticks`],{encoding:'utf8'}):execFileSync('ps',['-ww','-p',String(pid),'-o','lstart=','-o','comm='],{encoding:'utf8'})
const birth=ident()
const image=win?birth.split('\n')[0].trim():execFileSync('/usr/sbin/lsof',['-a','-p',String(pid),'-d','txt','-Fn'],{encoding:'utf8'}).split('\n').filter(x=>x.startsWith('n')).map(x=>x.slice(1)).find(x=>fs.existsSync(x)&&fs.realpathSync(x)===fs.realpathSync(electron))||''
if(!fs.existsSync(image)||fs.realpathSync(image).toLowerCase()!==fs.realpathSync(electron).toLowerCase())throw Error('image '+path.basename(image)+' vs '+path.basename(electron))
const verify=async()=>{if(app.exitCode!==null||ident()!==birth||!(await c.send('SystemInfo.getProcessInfo')).processInfo.some(x=>x.type==='browser'&&x.id===pid))throw Error('identity')}
await verify()
log('identity verified '+step)
let p
for(let i=0;i<60&&!p;i++){p=b.contexts()[0].pages().find(x=>x.url().includes('index.html'));await wait(500)}
if(!p)throw Error('no renderer')
p.setDefaultTimeout(8000)
const click=async loc=>{await verify();await loc.first().click({force:true})}
const key=async k=>{await verify();await p.keyboard.press(k)}
const events=()=>fs.existsSync(RUN+'/events')?fs.readFileSync(RUN+'/events','utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]
const summary=()=>log('trace '+JSON.stringify(events().filter(e=>e.event!=='version').map(e=>[e.event,e.account,e.sessionId,e.resumed,e.eventName,e.text?.match(/MARK\d+/)?.[0]]).slice(-65)))
const pick=async label=>{
await click(p.locator('button[aria-label="Usage"]'))
await wait(600)
const manage=p.getByText(/Manage Accounts/i).last()
await verify();await manage.click({force:true})
await wait(1100)
const sw=p.locator('button[aria-label^="Switch"][aria-label*="Claude"][aria-label*="'+label.source+'" i]').last()
for(const label of ['Not now','Maybe later','Got it','Cancel']){
 const pop=p.locator('[role=dialog] button,[role=alertdialog] button').filter({hasText:label}).first()
 if(await pop.isVisible()){await click(pop);await wait(550)}
}
await verify();await sw.press('Enter')
await wait(3500)
log('account status '+JSON.stringify(await p.locator('button[aria-label^="Details"]').evaluateAll(es=>es.map(e=>e.ariaLabel).filter(x=>x.includes('Claude')))))
const dialog=p.locator('[data-account-move]')
log('dialogs '+JSON.stringify(await p.locator('[role=dialog]:visible,[role=alertdialog]:visible').evaluateAll(es=>es.map(e=>e.innerText.slice(0,140)))))
log('question '+(await dialog.isVisible()?await dialog.innerText():'absent')+' focus '+await p.evaluate(()=>document.activeElement.innerText?.slice(0,30)))
}
try{
await wait(6500)
await key('Escape')
const settingsClose=p.locator('button[aria-label="Close settings"]')
if(await settingsClose.isVisible()){await click(settingsClose);await wait(1300)}
const row=p.locator('[role=option][data-worktree-id]')
for(let n=0;n<3;n++){
 const close=p.getByRole('button',{name:/^(Skip|Got it|Dismiss|Not now|Maybe later)$/i}).first()
 if(!await close.isVisible())break
 await click(close);await wait(600)
}
await click(row.getByText('main',{exact:true}))
await wait(1300)
if(!await row.locator('[aria-selected=true]').count()&&await row.first().getAttribute('aria-selected')!=='true'){
 await key(win?'Control+ArrowDown':'Meta+ArrowDown')
 await click(row)
}
await wait(2200)

const launch=async kind=>{
 await click(p.locator('button[aria-label="New tab"]:visible'))
 await wait(1250)
 const item=p.locator('[data-agent-launch-row]').filter({hasText:/Claude/i}).first()
 log('launch '+kind+' '+(await item.innerText()).slice(0,80))
 if(kind==='chat'){
 await click(p.locator('button[aria-label="Configure Claude"]'))
 await wait(1200)
 const card=p.locator('[data-agent-launch-card]')
 await click(card.locator('[contenteditable=true]'))
 await verify();await p.keyboard.insertText('HistoryMarker')
 await click(card.locator('button[aria-label="Launch chat"]'))
}else await click(item.getByText('Claude',{exact:true}))
 await wait(3800)
}
if(process.env.FLOW==='chat'){
const late=p.getByText('Set up later',{exact:true})
if(await late.first().isVisible())await click(late)
await wait(1000)
const composer=p.locator('[contenteditable=true]:visible').last()
const send=async marker=>{
 await click(composer);await verify();await p.keyboard.insertText(marker);await key('Enter');await wait(4800)
}
const button=name=>p.getByRole('button',{name,exact:true})
if(step==='chat'){
 await launch('chat');await wait(2500)
 if(!fs.existsSync(RUN+'/trace'))throw Error('no chat trace')
 await send('LimitMarker')
 await verify();await button('Switch account').last().press('Enter')
 await wait(900)
 const choice=p.locator('[role^=menuitem], [role=option],button').filter({hasText:/bob/i}).last()
 await verify();await choice.press('Enter')
 await wait(6000)
 if(await button('Keep where they are').isVisible())await click(button('Keep where they are'))
}else{
 const thread=p.getByText('HistoryMarker',{exact:true}).first()
 if(await thread.isVisible())await click(thread)
 await wait(1500)
 await send('AfterRestart')
}
log('chat state '+(await p.locator('body').innerText()).split('\n').filter(t=>/Receipt|LimitMarker|HistoryMarker|AfterRestart|Switch account|Keep where|Move all/.test(t)).join('|'))
return
}
if(step==='keep'){
for(let i=1;i<=(win?4:2);i++){
await launch('terminal')
const term=p.locator('.xterm:visible').last()
await click(term)
await verify();await p.keyboard.type('MARK'+i,{delay:65});await key('Enter')
await wait(3500)
if(!events().some(e=>e.event==='claude/prompt'&&e.text==='MARK'+i))throw Error('no turn '+i)
}
summary()
await verify();await p.keyboard.type('unsent draft')
await pick(/Bob/i)
if(await p.locator('[data-account-move]').isVisible())await key('Enter')
else log('OPEN no question')
await wait(700)
if(await p.locator('button[aria-label="Close settings"]').isVisible())await click(p.locator('button[aria-label="Close settings"]'));else await key('Escape');await wait(1400)
log('draft visible '+(await p.locator('body').innerText()).includes('unsent draft'))
await wait(3500)
summary()
if(process.env.FLOW==='limits'){
 await pick(/Carol/i)
 const move=p.getByRole('button',{name:/Move (all|session)/}).last()
 if(await move.isVisible()){await verify();await move.press('Enter');await wait(25000)}
 else log('OPEN no move choice')
 if(await settingsClose.isVisible()){await click(settingsClose);await wait(1000)}
 summary()
}
}else{
await wait(5500);summary()
log('restarted '+(await p.locator('body').innerText()).split('\n').filter(t=>t.startsWith('MARK')).join('|'))
}
}catch(e){
summary()
log('state '+(await p.locator('body').innerText()).split('\n').filter(x=>/^(Switch account|Claude|Move |Keep |Skip|Got it|Manage Accounts|Open Claude|No project|HistoryMarker|LimitMarker|Sign in|Latest model|Usage|Set up later|AfterRestart)/.test(x)).join('|'))
log('controls '+await p.evaluate(()=>[...document.querySelectorAll('button[aria-label]')].slice(-25).map(x=>x.ariaLabel).join('|')))
throw e
}finally{
if(fs.existsSync(RUN+'/trace'))for(const x of fs.readFileSync(RUN+'/trace','utf8').trim().split('\n').map(JSON.parse))log('chat '+JSON.stringify([x.sessionId,x.account,x.resume,x.reject,x.turn?.match(/HistoryMarker|LimitMarker|AfterRestart|Continue/i)?.[0],x.uuid,x.start]))
await b.close()}
}
