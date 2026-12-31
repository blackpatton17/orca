/* oxlint-disable curly -- throwaway check scripts, never merged */
// One closed copy of the app on a throwaway Mac or Windows runner: node cross.mjs <suite>
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
const S = import.meta.dirname
const suite = process.env.FLOW
const mac = process.platform === 'darwin'
const win = process.platform === 'win32'
const TEMP = process.env.RUNNER_TEMP ?? ''
const WT = process.env.WT ?? process.cwd()
const OUT = process.env.OUT ?? path.join(TEMP, 'out')
const AGENTS = process.env.AGENTS ?? path.join(TEMP, 'agents', 'node_modules', '.bin')
process.env.WT = WT
const { APP_COMMIT } = process.env
const RUN = path.join(OUT, suite,process.env.CASE)
// Each start gets its own debug port: Windows frees the old one late.
let PORT = {chat:9550,limits:9580,keep:9610}[suite]
const [MOCK, SINK] = [PORT + 1, PORT + 2]
fs.mkdirSync(RUN, { recursive: true })
const HOME = mac ? os.homedir() : path.join(RUN, 'home')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (l) => {
  console.log(l)
  fs.appendFileSync(path.join(RUN, 'result.txt'), `${new Date().toISOString()} ${l}\n`)
}
const node = (f, args, env = {}) =>
  execFileSync(process.execPath, [path.join(S, f), ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8'
  })
const bin = path.join(RUN, 'bin')
const kids = []
const start = (cmd, args, opt = {}) => {
  const c = spawn(cmd, args, { stdio: 'ignore', ...opt })
  kids.push(c)
  return c
}

const preset = 'b-default'
node('prepare-run.mjs', [RUN, String(MOCK), '-', '-', '/nonexistent', '--preset', preset], {
  APP_HOME: HOME
})

const launcher=path.join(RUN,'fixture-runtime',win?'claude.exe':'claude')
fs.mkdirSync(path.dirname(launcher),{recursive:true})
fs.copyFileSync(process.execPath,launcher)
fs.chmodSync(launcher,0o755)
if(spawnSync(launcher,['--version'],{encoding:'utf8'}).status!==0)throw Error('fixture runtime')
for(const n of 'claude agy codex cursor-agent gemini opencode grok pi droid copilot goose aider amp kimi qwen hermes antigravity cline'.split(' ')){
 const f=path.join(bin,n+(win?'.cmd':''))
 fs.writeFileSync(f,n==='claude'?(win?'@echo off\r\n"'+launcher+'" "'+path.join(S,'fixture.mjs')+'" %*\r\n':'#!/bin/sh\nexec "'+launcher+'" "'+path.join(S,'fixture.mjs')+'" "$@"\n'):(win?'@exit /b 44\r\n':'#!/bin/sh\nexit 44\n'),{mode:0o755})
}
// A disposable keychain holds the invented Claude logins; prompts are counted by window owner.
const KEY = path.join(RUN, 'temporary.keychain-db')
const security = (...a) =>
  execFileSync('/usr/bin/security', a, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
if (mac) {
  security('create-keychain', '-p', 'fixture', KEY)
  security('set-keychain-settings', '-lut', '7200', KEY)
  security('list-keychains', '-d', 'user', '-s', KEY)
  security('default-keychain', '-d', 'user', '-s', KEY)
  security('unlock-keychain', '-p', 'fixture', KEY)
  const put = (service, file) => {
    security(
      'add-generic-password',
      '-U',
      '-a',
      os.userInfo().username,
      '-s',
      service,
      '-w',
      JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))),
      '-T',
      '/usr/bin/security',
      KEY
    )
  }
  const suffix = (dir) =>
    `Claude Code-credentials-${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`
  const profiles = path.join(RUN, 'userData', 'claude-profiles')
  for (const id of fs.readdirSync(profiles)) {
    const dir = path.join(profiles, id, 'home')
    put(suffix(dir), path.join(dir, '.credentials.json'))
  }
  const own = path.join(HOME, '.claude', '.credentials.json')
  if (preset !== 'b-default') {
    put('Claude Code-credentials', own)
    put(suffix(path.join(HOME, '.claude')), own)
  }
  log(
    `default keychain is the disposable one: ${security('default-keychain').includes('temporary.keychain-db')}`
  )
  if(!security('default-keychain').includes('temporary.keychain-db'))throw Error('keychain')
}
const keep = win
  ? [
      'SystemRoot',
      'windir',
      'ComSpec',
      'PATHEXT',
      'SystemDrive',
      'ProgramFiles',
      'ProgramFiles(x86)',
      'ProgramData',
      'CommonProgramFiles',
      'NUMBER_OF_PROCESSORS',
      'PROCESSOR_ARCHITECTURE',
      'OS',
      'USERNAME',
      'COMPUTERNAME',
      'PUBLIC',
      'PSModulePath'
    ]
  : []
const crt = path.join(RUN, 'tmp', 'usage-proxy.crt')
const env = {
  ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
  LANG: 'en_US.UTF-8',
  DO_NOT_TRACK: '1',
  QA_RUN: RUN,
  FLOW:suite,
  ORCA_BACKGROUND_LAUNCH: '1',
  ORCA_DISABLE_MACOS_LOGIN_SHELL: '1',
  ORCA_E2E_USER_DATA_DIR: path.join(RUN, 'userData'),
  ORCA_E2E_HOME_DIR: HOME,
  HOME,
  USERPROFILE: HOME,
  CLAUDE_CONFIG_DIR: path.join(HOME, '.claude'),
  CODEX_HOME: path.join(HOME, '.codex'),
  MOCK_OPENAI_KEY: 'fake',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1',
  AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
  HTTP_PROXY: `http://127.0.0.1:${SINK}`,
  HTTPS_PROXY: `http://127.0.0.1:${SINK}`,
  NO_PROXY: '127.0.0.1,localhost',
  CHECK_CLAUDE_LOG:path.join(RUN,'events'),
  XDG_RUNTIME_DIR:path.join(RUN,'tmp'),XDG_DATA_HOME:path.join(RUN,'share'),XDG_CONFIG_HOME:path.join(RUN,'config'),XDG_STATE_HOME:path.join(RUN,'state'),XDG_CACHE_HOME:path.join(RUN,'cache'),
  ...(win
    ? {
        APPDATA: path.join(HOME, 'AppData', 'Roaming'),
        LOCALAPPDATA: path.join(HOME, 'AppData', 'Local'),
        TEMP: path.join(RUN, 'tmp'),
        TMP: path.join(RUN, 'tmp'),
        QA_CREDENTIAL_LOG: path.join(RUN, 'credential-calls.log'),
        Path: [
          bin,

          path.dirname(process.execPath),
          `${process.env.ProgramFiles}\\Git\\cmd`,
          `${process.env.SystemRoot}\\System32`,
          process.env.SystemRoot,
          `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`
        ].join(';')
      }
    : {
        USER: os.userInfo().username,
        LOGNAME: os.userInfo().username,
        SHELL: '/bin/zsh',
        TERM: 'xterm-256color',
        TMPDIR: path.join(RUN, 'tmp'),
        PATH: [
          bin,

          path.dirname(process.execPath),
          '/usr/bin',
          '/bin',
          '/usr/sbin',
          '/sbin'
        ].join(':')
      })
}
if (win) {
  env.PSModuleAnalysisCachePath = process.env.CASE==='fresh' ? path.join(RUN,'tmp','ModuleAnalysisCache') : process.env.PSModuleAnalysisCachePath
  if (!env.PSModuleAnalysisCachePath) throw new Error('Missing cache location')
  fs.mkdirSync(env.APPDATA, { recursive: true })
  fs.mkdirSync(env.LOCALAPPDATA, { recursive: true })
  fs.writeFileSync(env.QA_CREDENTIAL_LOG, '')
}
// Mac: every process of the app lives in a sandbox that may only reach this machine.
const PROFILE =
  '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))(allow network-outbound (remote unix-socket))'
const closed = (cmd, args) =>
  mac ? ['/usr/bin/sandbox-exec', ['-p', PROFILE, cmd, ...args]] : [cmd, args]
{
  const probe =
    "fetch('https://github.com',{signal:AbortSignal.timeout(6000)}).then(()=>process.exit(0),()=>process.exit(7))"
  const [c, a] = closed(process.execPath, ['-e', probe])
  const r = spawnSync(c, a, { env: { ...env, HTTPS_PROXY: '', HTTP_PROXY: '' } })
  log(`network closed for the app's programs: ${r.status === 7}`)
  if (r.status !== 7) process.exit(9)
}
log('revision '+APP_COMMIT+' client '+JSON.parse(fs.readFileSync('package.json')).version)
const electron = createRequire(path.join(WT, 'package.json'))('electron')
let app
let n = 0
const up = async () => {
  n += 1
  if (n > 1) PORT += 10
  const [c, a] = closed(electron, [
    WT,
    '--no-sandbox',
    '--disable-gpu',
    `--user-data-dir=${path.join(RUN, 'userData')}`,
    `--remote-debugging-port=${PORT}`,
    '--remote-debugging-address=127.0.0.1',
    '--password-store=basic',
    '--use-mock-keychain',
    '--ignore-certificate-errors',
    `--proxy-server=http://127.0.0.1:${SINK}`,
    '--proxy-bypass-list=localhost,127.0.0.1'
  ])
  const out = fs.openSync(path.join(RUN, `app${n}.log`), 'w')
  app = spawn(c, a, { cwd: WT, env, stdio: ['ignore', out, out] })
  for (let i = 0; i < 90; i++) {
    if (app.exitCode !== null) throw new Error(`app ended with ${app.exitCode}`)
    if (
      await fetch(`http://127.0.0.1:${PORT}/json/version`, {
        signal: AbortSignal.timeout(2000)
      }).then(
        (r) => r.ok,
        () => false
      )
    )
      return
    await sleep(1000)
  }
  throw new Error('app did not come up')
}
const down = async () => {
  if (!app || app.exitCode !== null) return
  const { chromium } = createRequire(path.join(WT, 'package.json'))('playwright-core')
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const s = await b.newBrowserCDPSession()
  await s.send('Browser.close').catch(() => {})
  for (let i = 0; i < 80 && app.exitCode === null && app.signalCode === null; i++) await sleep(250)
  const graceful = app.exitCode !== null || app.signalCode !== null
  log(`== app closed, graceful ${graceful}`)
  if (!graceful) {app.kill();throw Error('stop')}
  await sleep(1500)
}
let rc = 0
const {drive}=await import('./page.mjs')
try{
 for(const step of (suite==='chat'?['chat','afterChat']:['keep','restart'])){
 await up()
 await drive({RUN,PORT,app,electron,WT,step,log})
 await down()
 }
}catch(e){rc=1;log('OPEN '+e.message.slice(0,950))}
await down().catch(()=>{if(app?.exitCode===null)app.kill()})
if(mac){
  security('delete-keychain', KEY)
}
if (win) {
  const calls = fs.readFileSync(env.QA_CREDENTIAL_LOG, 'utf8').split('\n').filter(Boolean)
  log(
    `Windows credential calls blocked and counted: ${calls.length} ${[...new Set(calls)].join(' ')}`
  )
}
for (const k of kids) k.kill()
const all = fs.readFileSync(path.join(RUN, 'result.txt'), 'utf8')
log(
  `TOTAL ${(all.match(/ PASS /g) ?? []).length} passed, ${(all.match(/ FAIL /g) ?? []).length} failed`
)
process.exit(rc)
