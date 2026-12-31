#!/usr/bin/env node
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const homeDir = process.env.HOME || ''
const claudeConfigDir = process.env.CLAUDE_CONFIG_DIR || path.join(homeDir, '.claude')
const stateDir = process.env.CHECK_STATE_DIR || path.dirname(process.env.CHECK_CLAUDE_LOG || '/tmp/claude.jsonl')
const logPath = process.env.CHECK_CLAUDE_LOG || path.join(stateDir, 'claude-events.jsonl')
const procId = `claude-${process.pid}-${crypto.randomBytes(3).toString('hex')}`

function opt(names) {
  for (const n of names) {
    const eq = argv.find((a) => a.startsWith(`${n}=`))
    if (eq !== undefined) return eq.slice(n.length + 1)
    const i = argv.indexOf(n)
    if (i >= 0 && i + 1 < argv.length) return argv[i + 1]
  }
  return undefined
}

function readAccount() {
  try {
    const stateFile = path.join(claudeConfigDir, '.claude.json')
    const fallbackFile = path.join(homeDir, '.claude.json')
    const target = fs.existsSync(stateFile) ? stateFile : fallbackFile
    if (!fs.existsSync(target)) return { tag: 'none', email: null }
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8'))
    const email = parsed?.oauthAccount?.emailAddress || null
    let tag = 'unknown'
    if (email?.includes('alice.claude')) tag = 'A'
    else if (email?.includes('bob.claude')) tag = 'B'
    else if (email?.includes('carol.claude')) tag = 'C'
    return { tag, email }
  } catch (err) {
    return { tag: 'error', email: null, error: String(err) }
  }
}

const startupAccount = readAccount()

function logEvent(event, extra = {}) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(
      logPath,
      `${JSON.stringify({
        ts: new Date().toISOString(),
        ms: Date.now(),
        id: procId,
        pid: process.pid,
        wrapperPid: process.ppid,
        account: startupAccount.tag,
        email: startupAccount.email,
        claudeConfigDir,
        paneKey: process.env.ORCA_PANE_KEY || null,
        event,
        ...extra
      })}\n`
    )
  } catch {}
}

if (argv.includes('--version') || argv.includes('-v')) {
  logEvent('version', { argv })
  process.stdout.write('2.1.354 (Claude Code)\n')
  process.exit(0)
}

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write('Usage: claude [options] [prompt]\n  --resume\n  --model\n  --plugin-dir\n  --settings\n  --dangerously-skip-permissions\n')
  process.exit(0)
}

if (argv.includes('auth') && argv.includes('status')) {
  console.log(JSON.stringify({loggedIn:startupAccount.email!==null,authMethod:'claude.ai',email:startupAccount.email}))
  process.exit(startupAccount.email===null ? 1 : 0)
}

if(argv.includes('stream-json')){await import('./stub.cjs');await new Promise(()=>{})}
const resumedId = opt(['--resume', '-r'])
if(argv.includes('--resume')&&!resumedId)process.exit(45)
const sessionId = resumedId || opt(['--session-id']) || crypto.randomUUID()
const cwd = process.cwd()
const cwdSlug = cwd.replace(/[^a-zA-Z0-9]/g, '-')
const projDir = path.join(claudeConfigDir, 'projects', cwdSlug)
fs.mkdirSync(projDir, { recursive: true })
const transcriptPath = path.join(projDir, `${sessionId}.jsonl`)
if (!fs.existsSync(transcriptPath)) {
  fs.writeFileSync(transcriptPath, `${JSON.stringify({ type: 'session', sessionId, cwd, timestamp: new Date().toISOString() })}\n`)
}

// Find positional prompt arg (skipping known value flags)
let initialPrompt = null
const valueFlags = new Set(['--resume', '-r', '--model', '--plugin-dir', '--settings', '--permission-mode', '--add-dir', '--append-system-prompt', '--effort', '--prefill'])
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--') {
    if (i + 1 < argv.length) initialPrompt = argv.slice(i + 1).join(' ')
    break
  }
  if (valueFlags.has(a)) { i += 1; continue }
  if (a.startsWith('-')) continue
  initialPrompt = a
  break
}

let turnCount = 0

function invokeHook(payload) {
  const hookScript = path.join(homeDir, '.orca', 'agent-hooks', process.platform==='win32'?'claude-hook.cmd':'claude-hook.sh')
  if (!fs.existsSync(hookScript)) {
    logEvent('claude/hook_missing', { hookScript, eventName: payload.hook_event_name })
    return
  }
  try {
    execFileSync(process.platform==='win32'?'cmd.exe':'/bin/sh', process.platform==='win32'?['/d','/c',hookScript]:[hookScript], {
      input: JSON.stringify(payload),
      env: process.env,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 5000
    })
    logEvent('claude/hook', { eventName: payload.hook_event_name, sessionId })
  } catch (err) {
    logEvent('claude/hook_error', { eventName: payload.hook_event_name, error: String(err) })
  }
}

logEvent('claude/start', { argv, sessionId, resumed: Boolean(resumedId), transcriptPath, cwd })
invokeHook({
  hook_event_name: 'SessionStart',
  session_id: sessionId,
  transcript_path: transcriptPath,
  cwd,
  source: resumedId ? 'resume' : 'startup'
})

function drawPrompt() {
  process.stdout.write(
    `\nClaude Code 2.1.354 (Account ${startupAccount.tag}, session=${sessionId}, resumed=${Boolean(resumedId)})\n> \n`
  )
}

function cleanInput(raw) {
  return raw.replace(/\x1b\[200~/g, '').replace(/\x1b\[201~/g, '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '').trim()
}

function handleTurn(raw) {
  const text = cleanInput(raw)
  if (!text) return
  if (text === '/exit' || text === '/quit') {
    logEvent('claude/exit_cmd', { sessionId })
    process.exit(0)
  }
  turnCount += 1
  const holdBusy = text.includes('HOLD_BUSY')
  logEvent('claude/prompt', { sessionId, resumed: Boolean(resumedId), turn: turnCount, holdBusy, text: text.slice(0, 200) })
  fs.appendFileSync(transcriptPath, `${JSON.stringify({ type: 'user', sessionId, message: { role: 'user', content: text }, timestamp: new Date().toISOString() })}\n`)
  invokeHook({
    hook_event_name: 'UserPromptSubmit',
    session_id: sessionId,
    transcript_path: transcriptPath,
    cwd,
    prompt: text
  })
  if (text==='FULL_QA_TERMINAL_LIMIT') {
    const message="You've hit your limit"
    invokeHook({hook_event_name:'StopFailure',error:'rate_limit',last_assistant_message:message,
      session_id:sessionId,transcript_path:transcriptPath,cwd})
    logEvent('claude/limit')
    process.stdout.write('\n'+message+'\n')
    drawPrompt()
    return
  }
  if (holdBusy) {
    process.stdout.write(`\nClaude working on Account ${startupAccount.tag} (holding busy)...\n`)
    logEvent('claude/held_busy', { sessionId })
    return
  }
  setTimeout(() => {
    const reply = `Claude reply on Account ${startupAccount.tag} session=${sessionId} turn=${turnCount}`
    fs.appendFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', sessionId, message: { role: 'assistant', content: [{ type: 'text', text: reply }] }, timestamp: new Date().toISOString() })}\n`)
    process.stdout.write(`\n${reply}\n`)
    invokeHook({
      hook_event_name: 'Stop',
      session_id: sessionId,
      transcript_path: transcriptPath,
      cwd,
      last_assistant_message: reply
    })
    drawPrompt()
  }, 140)
}

drawPrompt()
if (initialPrompt?.startsWith('MARK')) {
  setTimeout(() => handleTurn(initialPrompt), 250)
}

let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let idx
  while ((idx = buf.search(/[\r\n]/)) >= 0) {
    const line = buf.slice(0, idx)
    buf = buf.slice(idx + 1)
    if (line.trim()) handleTurn(line)
  }
})
process.stdin.on('end', () => { logEvent('claude/stdin_close', { sessionId }); process.exit(0) })
process.stdin.resume()
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => { logEvent('claude/signal', { sig, sessionId }); process.exit(0) })
}
await new Promise(() => {})
