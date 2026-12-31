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
const direct=p.locator('button[aria-label*="Open Claude details and account switcher" i]')
if(await direct.first().isVisible())await click(direct)
else{await click(p.locator('button[aria-label="Usage"]'));await verify();await p.locator('[role=menuitem]').filter({hasText:/Claude/i}).first().hover()}
await wait(700)
await click(p.locator('[role=menu] [role=menuitem], [role=menu] [role=menuitemradio], [role=menu] button').filter({hasText:label}))
await wait(1800)
const dialog=p.locator('[data-account-move]')
log('question '+(await dialog.isVisible()?await dialog.innerText():'absent')+' focus '+await p.evaluate(()=>document.activeElement.innerText?.slice(0,30)))
}
try{
await wait(6500)
await key('Escape')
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
if(step==='keep'){
for(let i=1;i<=(win?4:2);i++){
await key(win?'Control+t':'Meta+t');await wait(1900)
const term=p.locator('.xterm:visible').last()
await click(term)
await verify();await p.keyboard.type('claude MARK'+i,{delay:65});await key('Enter')
await wait(3500)
if(!events().some(e=>e.event==='claude/prompt'&&e.text==='MARK'+i))throw Error('no turn '+i)
}
summary()
await verify();await p.keyboard.type('unsent draft')
await pick(/Bob/i)
await click(p.getByRole('button',{name:'Keep where they are'}))
await wait(3500)
summary()
}else{
await wait(5500);summary()
await pick(/Carol/i)
await click(p.getByRole('button',{name:/Move (all|session)/}))
await wait(25000);summary()
}
}catch(e){
summary()
log('state '+(await p.locator('body').innerText()).slice(0,650).replaceAll(WT,'<project>').replaceAll(RUN,'<fixture>'))
log('controls '+await p.evaluate(()=>[...document.querySelectorAll('button[aria-label]')].slice(-25).map(x=>x.ariaLabel).join('|')))
throw e
}finally{await b.close()}
}
