#!/usr/bin/env node
// agent-hub MCP server — 通过 stdio JSON-RPC 暴露跨 Agent 指挥原语，供 Codex 等支持 MCP 的主 agent 调用。
// 用法（在 Codex 里）：codex mcp add agent-hub "node /Users/jinxin/工作文件/dsh/test/agent-hub-mcp.mjs"
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const HOME = homedir()
const CODEX = '/Applications/ChatGPT.app/Contents/Resources/codex'
const REASONIX = '/Applications/Reasonix.app/Contents/MacOS/reasonix'

function resolvePi() {
  const candidates = [
    join(HOME, '.local/share/fnm/node-versions/v24.18.0/installation/bin/pi'),
  ]
  for (const p of candidates) if (existsSync(p)) return p
  try {
    const r = spawnSync('which', ['pi'], { encoding: 'utf8', timeout: 5000 })
    const p = (r.stdout || '').trim()
    if (p) return p
  } catch {}
  return null
}

function agentSend(agent, sessionId, message) {
  const msg = String(message || '').trim()
  if (!msg) return '错误: message 不能为空'
  let argv
  if (agent === 'pi') {
    const pi = resolvePi()
    if (!pi) return '错误: 未找到 pi'
    argv = ['node', pi, '-p', '--session', sessionId, msg]
  } else if (agent === 'codex') {
    argv = [CODEX, 'exec', 'resume', sessionId, '--skip-git-repo-check', msg]
  } else if (agent === 'reasonix') {
    argv = [REASONIX, '-p', '--output-format', 'text', msg]
  } else {
    return '错误: agent 仅支持 pi / codex / reasonix（dsh 需用 dsh 插件内工具）'
  }
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: 600000, cwd: HOME })
  const out = (r.stdout || '') + (r.stderr || '')
  return out.trim() || '(无输出, exit=' + r.status + ')'
}

function agentOverview() {
  const lines = []
  try {
    const idx = readFileSync(join(HOME, '.codex/session_index.jsonl'), 'utf8').trim().split('\n').filter(Boolean)
    lines.push('codex: ' + idx.length + ' 会话')
  } catch { lines.push('codex: 0 会话') }
  try {
    const n = countPiSessions()
    lines.push('pi: ' + n + ' 会话')
  } catch { lines.push('pi: 0 会话') }
  try {
    const titles = JSON.parse(readFileSync(join(HOME, '.reasonix/global/desktop-topic-titles.json'), 'utf8'))
    lines.push('reasonix: ' + Object.keys(titles).length + ' topic')
  } catch { lines.push('reasonix: 0 topic') }
  return lines.join('\n')
}

function countPiSessions() {
  const base = join(HOME, '.pi/agent/sessions')
  if (!existsSync(base)) return 0
  let n = 0
  for (const d of readdirSync(base)) {
    const p = join(base, d)
    try { n += readdirSync(p).filter((f) => f.endsWith('.jsonl')).length } catch {}
  }
  return n
}

const TOOLS = [
  {
    name: 'agent_send',
    description: '向某个 Agent 发送指令指挥它工作并返回其输出。agent: pi/codex/reasonix（reasonix 无需 sessionId）。',
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', enum: ['pi', 'codex', 'reasonix'] },
        sessionId: { type: 'string', description: '会话 id（reasonix 可省略）' },
        message: { type: 'string', description: '要发送的指令' },
      },
      required: ['agent', 'message'],
    },
  },
  {
    name: 'agent_overview',
    description: '查看本机各 Agent 的会话数量概览。',
    inputSchema: { type: 'object', properties: {} },
  },
]

function respond(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
}

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  let m
  try { m = JSON.parse(line) } catch { return }
  const { id, method, params } = m
  if (method === 'initialize') {
    respond(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'agent-hub', version: '1.0.0' },
    })
  } else if (method === 'tools/list') {
    respond(id, { tools: TOOLS })
  } else if (method === 'tools/call') {
    const name = params && params.name
    const args = (params && params.arguments) || {}
    let text = ''
    if (name === 'agent_send') text = agentSend(args.agent, args.sessionId, args.message)
    else if (name === 'agent_overview') text = agentOverview()
    else text = '未知工具: ' + name
    respond(id, { content: [{ type: 'text', text }], isError: false })
  } else if (method === 'ping') {
    respond(id, {})
  }
  // notifications/initialized 等通知类消息不响应
})
