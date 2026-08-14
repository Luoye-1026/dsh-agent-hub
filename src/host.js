// agent-hub · Host 半区（DSH 动态 Cordis 插件）
// 本文件内容是 `cordis_define` 的 `code.host` 参数：一个返回 Cordis Plugin 的函数体（以 `return {` 开头）。
// 运行于 DSH 的 Node 进程内，负责读取四个 Agent 的数据目录、spawn CLI、恢复会话、注册 RPC 与动态工具。
// 加载方式见 README.md。
return {
  inject: ['fs'],
  apply(ctx) {
    const fs = ctx.fs
    const shell = ctx.get('shell')
    const subprocess = ctx.get('subprocess')

    let homePromise = null
    function getHome() {
      if (homePromise === null) {
        homePromise = (async () => {
          if (shell !== undefined) {
            try {
              const res = await shell.run(shell.resolve({ command: 'printf %s "$HOME"' }))
              const h = res && res.stdout && typeof res.stdout.text === 'string' ? res.stdout.text.trim() : ''
              if (h.length > 0) return h
            } catch (e) {}
          }
          return '/Users/jinxin'
        })()
      }
      return homePromise
    }

    function shellCmd(command) {
      if (shell === undefined) return Promise.resolve(null)
      return shell.run(shell.resolve({ command })).then((res) => {
        return res && res.stdout && typeof res.stdout.text === 'string' ? res.stdout.text.trim() : null
      }).catch(() => null)
    }

    let piPathPromise = null
    function getPiPath() { if (piPathPromise === null) piPathPromise = shellCmd('command -v pi').then((p) => p || null); return piPathPromise }
    let nodePathPromise = null
    function getNodePath() { if (nodePathPromise === null) nodePathPromise = shellCmd('command -v node').then((p) => p || null); return nodePathPromise }
    let codexPathPromise = null
    function getCodexPath() {
      if (codexPathPromise === null) {
        codexPathPromise = (async () => {
          const known = '/Applications/ChatGPT.app/Contents/Resources/codex'
          try { const st = await fs.stat(await fs.resolve(known)); if (st) return known } catch (e) {}
          const fromShell = await shellCmd('command -v codex')
          return fromShell || known
        })()
      }
      return codexPathPromise
    }
    let reasonixPathPromise = null
    function getReasonixPath() {
      if (reasonixPathPromise === null) {
        reasonixPathPromise = (async () => {
          const known = '/Applications/Reasonix.app/Contents/MacOS/reasonix'
          try { const st = await fs.stat(await fs.resolve(known)); if (st) return known } catch (e) {}
          const fromShell = await shellCmd('command -v reasonix')
          return fromShell || known
        })()
      }
      return reasonixPathPromise
    }

    function makeUserMessage(text) {
      return { id: 'aghub-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
    }

    async function readTextAbs(path) { const target = await fs.resolve(path); return await fs.readText(target) }
    async function readJsonAbs(path, fallback) { try { return JSON.parse(await readTextAbs(path)) } catch (e) { return fallback } }
    async function listDirAbs(path) { try { return await fs.listDir(await fs.resolve(path)) } catch (e) { return [] } }
    async function processAlive(pattern) {
      if (shell === undefined) return null
      try { const res = await shell.run(shell.resolve({ command: 'pgrep -f ' + JSON.stringify(pattern) })); return res.exitCode === 0 ? 1 : 0 } catch (e) { return null }
    }

    function titleFromPiText(txt) {
      let title = ''
      const lines = txt.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const s = lines[i].trim()
        if (!s) continue
        let ev
        try { ev = JSON.parse(s) } catch (e) { continue }
        if (ev && ev.type === 'message' && ev.message && ev.message.role === 'user') {
          const c = ev.message.content
          if (Array.isArray(c) && c.length > 0 && c[0] && c[0].type === 'text' && typeof c[0].text === 'string') {
            title = c[0].text.trim()
            break
          }
        }
      }
      return title.length > 40 ? title.slice(0, 40) + '…' : title
    }

    // ---- 活动摘要提取 ----
    function trunc(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s }
    function textOfBlocks(content) {
      if (typeof content === 'string') return content.trim()
      if (!Array.isArray(content)) return ''
      const parts = []
      for (let i = 0; i < content.length; i++) {
        const b = content[i]
        if (b && typeof b.text === 'string' && b.text.trim()) parts.push(b.text)
      }
      return parts.join(' ').trim()
    }
    function piLine(line) {
      let ev; try { ev = JSON.parse(line) } catch (e) { return null }
      if (!ev || ev.type !== 'message' || !ev.message) return null
      const m = ev.message
      if (m.role === 'user') { const t = textOfBlocks(m.content); return t ? '👤 ' + trunc(t, 90) : null }
      if (m.role === 'assistant') {
        const t = textOfBlocks(m.content)
        if (t) return '🤖 ' + trunc(t, 90)
        if (Array.isArray(m.content)) { const tc = m.content.find((b) => b && b.type === 'toolCall'); if (tc && tc.name) return '🔧 ' + tc.name }
        return null
      }
      if (m.role === 'toolResult') return '📦 ' + (m.toolName || 'tool')
      return null
    }
    function codexLine(line) {
      let ev; try { ev = JSON.parse(line) } catch (e) { return null }
      if (!ev || !ev.payload) return null
      const p = ev.payload
      if (ev.type === 'response_item') {
        if (p.type === 'message') {
          const t = textOfBlocks(p.content)
          if (p.role === 'user') return t ? '👤 ' + trunc(t, 90) : null
          if (p.role === 'assistant') return t ? '🤖 ' + trunc(t, 90) : null
          return t ? trunc(t, 90) : null
        }
        if (p.type === 'function_call' || p.type === 'custom_tool_call') return '🔧 ' + (p.name || 'tool')
      }
      return null
    }
    function dshLine(line) {
      let ev; try { ev = JSON.parse(line) } catch (e) { return null }
      if (!ev || !ev.type) return null
      if (ev.type === 'user/message') { const t = textOfBlocks(ev.data && ev.data.content); return t ? '👤 ' + trunc(t, 90) : null }
      if (ev.type === 'assistant/message') { const msg = ev.data && ev.data.message; const t = textOfBlocks(msg && msg.content); return t ? '🤖 ' + trunc(t, 90) : null }
      if (ev.type === 'tool/call') return '🔧 ' + ((ev.data && ev.data.name) || 'tool')
      return null
    }
    function reasonixLine(line) {
      let ev; try { ev = JSON.parse(line) } catch (e) { return null }
      if (!ev || !ev.role) return null
      if (ev.role === 'user') { const t = textOfBlocks(ev.content); return t ? '👤 ' + trunc(t, 90) : null }
      if (ev.role === 'assistant') {
        const t = textOfBlocks(ev.content)
        if (t) return '🤖 ' + trunc(t, 90)
        if (Array.isArray(ev.tool_calls) && ev.tool_calls[0] && ev.tool_calls[0].name) return '🔧 ' + ev.tool_calls[0].name
        return null
      }
      return null
    }
    function summarize(agent, text) {
      const fn = { pi: piLine, codex: codexLine, dsh: dshLine, reasonix: reasonixLine }[agent]
      if (!fn) return text
      const out = []
      const lines = text.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const s = lines[i].trim()
        if (!s) continue
        const r = fn(s)
        if (r) out.push(r)
      }
      return out.length ? out.slice(-15).join('\n') : '(无可读消息)'
    }

    async function codexList() {
      const home = await getHome()
      let txt = ''
      try { txt = await readTextAbs(home + '/.codex/session_index.jsonl') } catch (e) {}
      const lines = txt.split('\n').map((l) => { const s = l.trim(); if (!s) return null; try { return JSON.parse(s) } catch (e) { return null } }).filter(Boolean)
      const sessions = lines.map((l) => ({ id: l.id || '', title: l.thread_name || '', updatedAt: l.updated_at || null })).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      const running = await processAlive('Codex')
      const byId = {}
      sessions.forEach((s) => { byId[s.id] = s.title })
      const active = []
      const activeFiles = await shellCmd("find '" + home + "/.codex/sessions' -name 'rollout-*.jsonl' -type f -mmin -10 2>/dev/null | head -5")
      if (activeFiles) {
        const files = activeFiles.split('\n').slice(0, 3)
        for (let i = 0; i < files.length; i++) {
          const p = files[i].trim()
          if (!p) continue
          const first = await shellCmd("head -1 '" + p + "'")
          if (!first) continue
          try {
            const meta = JSON.parse(first)
            const sid = meta && meta.payload && meta.payload.session_id
            if (sid && byId[sid] !== undefined) active.push({ id: sid, title: byId[sid] })
          } catch (e) {}
        }
      }
      return { agent: 'codex', label: 'Codex', sessionCount: sessions.length, lastUpdated: sessions.length ? sessions[0].updatedAt : null, running, active, sessions }
    }

    async function reasonixList() {
      const home = await getHome()
      const titles = await readJsonAbs(home + '/.reasonix/global/desktop-topic-titles.json', {})
      const tabsRaw = await readJsonAbs(home + '/.reasonix/desktop-tabs.json', {})
      const tabList = Array.isArray(tabsRaw) ? tabsRaw : (tabsRaw && tabsRaw.tabs ? tabsRaw.tabs : [])
      const byTopic = {}
      tabList.forEach((t) => { if (t && t.topicId) byTopic[t.topicId] = t })
      const titleMap = (titles && typeof titles === 'object') ? titles : {}
      const sessions = Object.keys(titleMap).map((topicId) => { const t = byTopic[topicId]; return { id: topicId, title: titleMap[topicId] || '', updatedAt: null, cwd: t ? (t.workspaceRoot || null) : null, model: t ? (t.model || null) : null } })
      const running = await processAlive('reasonix-desktop')
      const active = []
      const activeTabId = tabsRaw && tabsRaw.activeTab
      if (activeTabId) {
        let tt = activeTabId
        tabList.forEach((t) => { if (t && t.id === activeTabId && t.topicId) tt = t.topicId })
        if (titleMap[tt]) active.push({ id: tt, title: titleMap[tt] })
      }
      return { agent: 'reasonix', label: 'Reasonix', sessionCount: sessions.length, lastUpdated: null, running, active, sessions }
    }

    async function piList() {
      const home = await getHome()
      const base = home + '/.pi/agent/sessions'
      const cwdDirs = await listDirAbs(base)
      const sessions = []
      for (let i = 0; i < cwdDirs.length; i++) {
        const d = cwdDirs[i]
        if (!d || d.type !== 'directory') continue
        const files = await listDirAbs(base + '/' + d.name)
        for (let j = 0; j < files.length; j++) {
          const f = files[j]
          if (!f || f.type !== 'file' || !/\.jsonl$/.test(f.name)) continue
          let meta = null
          let title = ''
          try {
            const txt = await readTextAbs(base + '/' + d.name + '/' + f.name)
            const first = txt.split('\n')[0]
            if (first) meta = JSON.parse(first)
            title = titleFromPiText(txt)
          } catch (e) {}
          sessions.push({ id: (meta && meta.id) || f.name, title, updatedAt: (meta && meta.timestamp) || f.name, cwd: (meta && meta.cwd) || null })
        }
      }
      sessions.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      const running = await processAlive('bin/pi')
      const active = []
      const activeFiles = await shellCmd("find '" + home + "/.pi/agent/sessions' -name '*.jsonl' -type f -mmin -10 2>/dev/null | head -5")
      if (activeFiles) {
        const files = activeFiles.split('\n').slice(0, 3)
        for (let i = 0; i < files.length; i++) {
          const p = files[i].trim()
          if (!p) continue
          let title = ''
          try { const txt = await shellCmd("head -n 30 '" + p + "'"); if (txt) title = titleFromPiText(txt) } catch (e) {}
          if (title) active.push({ id: p.split('/').pop(), title })
        }
      }
      return { agent: 'pi', label: 'Pi', sessionCount: sessions.length, lastUpdated: sessions.length ? sessions[0].updatedAt : null, running, active, sessions }
    }

    async function dshList() {
      const sessionQuery = ctx.get('sessionQuery')
      const agents = ctx.get('agents')
      let records = []
      if (sessionQuery !== undefined) { try { records = await sessionQuery.listSessions() } catch (e) {} }
      const sessions = []
      for (let i = 0; i < records.length; i++) {
        const r = records[i]
        const h = (r && r.header) ? r.header : {}
        let title = ''
        if (sessionQuery !== undefined && h.id) {
          try { const t = await sessionQuery.readTitle(h.id); if (t && t.title) title = t.title } catch (e) {}
        }
        sessions.push({ id: h.id || '', title, updatedAt: (h.createdAt != null) ? new Date(h.createdAt).toISOString() : null, cwd: h.cwd || null, live: !!r.live })
      }
      sessions.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      const byId = {}
      sessions.forEach((s) => { byId[s.id] = s })
      let running = 0
      const active = []
      if (agents !== undefined) {
        try {
          const list = agents.list()
          running = list.length
          list.forEach((a) => { if (a && a.status === 'running' && byId[a.id]) active.push({ id: a.id, title: byId[a.id].title, cwd: byId[a.id].cwd }) })
        } catch (e) {}
      }
      return { agent: 'dsh', label: 'DSH', sessionCount: sessions.length, lastUpdated: sessions.length ? sessions[0].updatedAt : null, running, active, sessions }
    }

    const adapters = { codex: codexList, reasonix: reasonixList, pi: piList, dsh: dshList }

    const jobs = new Map()
    let jobSeq = 0
    function newJobId() { jobSeq += 1; return 'job-' + jobSeq }

    const policy = new Map()
    function policyKey(agent, sessionId) { return String(agent || '') + ':' + String(sessionId || '') }

    async function overviewImpl() {
      const out = []
      for (const k in adapters) {
        try { const r = await adapters[k](); out.push({ agent: r.agent, label: r.label, sessionCount: r.sessionCount, lastUpdated: r.lastUpdated, running: r.running, active: (r.active || []).slice(0, 3), top: r.sessions.slice(0, 8) }) }
        catch (e) { out.push({ agent: k, label: k, sessionCount: 0, lastUpdated: null, running: null, active: [], top: [], error: String((e && e.message) || e) }) }
      }
      return out
    }

    async function listSessionsImpl(agent) {
      if (!agent || !adapters[agent]) return { agent: agent || null, sessions: [] }
      try { const r = await adapters[agent](); return { agent, sessions: r.sessions.slice(0, 200) } }
      catch (e) { return { agent, sessions: [], error: String((e && e.message) || e) } }
    }

    async function getActivityImpl(agent) {
      const home = await getHome()
      let findCmd = null
      if (agent === 'codex') findCmd = "find '" + home + "/.codex/sessions' -name 'rollout-*.jsonl' -type f -exec ls -t {} + 2>/dev/null | head -1"
      else if (agent === 'pi') findCmd = "find '" + home + "/.pi/agent/sessions' -name '*.jsonl' -type f -exec ls -t {} + 2>/dev/null | head -1"
      else if (agent === 'reasonix') findCmd = "find '" + home + "/.reasonix/projects' -name '*.jsonl' -type f 2>/dev/null | grep -v subagents | xargs ls -t 2>/dev/null | head -1"
      else if (agent === 'dsh') findCmd = "find '" + home + "/.dsh/sessions' -name 'session.jsonl.zstd' -type f -exec ls -t {} + 2>/dev/null | head -1"
      else return { agent, text: '' }
      const newest = await shellCmd(findCmd)
      if (!newest) return { agent, text: '' }
      let tailCmd = null
      if (agent === 'dsh') tailCmd = "zstd -dc '" + newest + "' 2>/dev/null | tail -n 120"
      else tailCmd = "tail -n 120 '" + newest + "'"
      const raw = await shellCmd(tailCmd)
      const text = summarize(agent, raw || '')
      return { agent, file: newest, text: text }
    }

    async function sendMessageImpl(args) {
      const agent = args && args.agent
      const sessionId = args && args.sessionId
      const message = args && args.message
      if (typeof message !== 'string' || message.trim().length === 0) return { error: '缺少 message' }
      const needsSession = agent === 'pi' || agent === 'codex' || agent === 'dsh'
      if (needsSession && !sessionId) return { error: '缺少 sessionId' }
      const home = await getHome()
      const cwd = (args && args.cwd) || home
      const msg = message.trim()

      if (agent === 'dsh') {
        const agents = ctx.get('agents')
        if (agents === undefined) return { error: 'agents 服务不可用' }
        let liveAgent = null
        try { liveAgent = agents.get(sessionId) } catch (e) {}
        if (!liveAgent) {
          try { const handle = await agents.resume({ resumeSessionId: sessionId }); liveAgent = handle.agent }
          catch (e) { return { error: '恢复 dsh 会话失败: ' + String((e && e.message) || e) } }
        }
        try { liveAgent.followup(makeUserMessage(msg)) }
        catch (e) { return { error: '注入消息失败: ' + String((e && e.message) || e) } }
        const jobId = newJobId()
        jobs.set(jobId, { kind: 'dsh', liveAgent: liveAgent, seenRunning: false, agent: 'dsh', sessionId, message: msg, cwd, done: false })
        return { jobId, command: 'dsh.followup(' + sessionId + ')' }
      }

      if (subprocess === undefined) return { error: 'subprocess 服务不可用' }
      let argv = null
      if (agent === 'pi') {
        const piPath = await getPiPath()
        if (!piPath) return { error: '未找到 pi 可执行文件' }
        const nodePath = await getNodePath()
        argv = nodePath ? [nodePath, piPath, '-p', '--session', sessionId, msg] : [piPath, '-p', '--session', sessionId, msg]
      } else if (agent === 'codex') {
        const codexPath = await getCodexPath()
        if (!codexPath) return { error: '未找到 codex 可执行文件' }
        argv = [codexPath, 'exec', 'resume', sessionId, '--skip-git-repo-check', msg]
      } else if (agent === 'reasonix') {
        const reasonixPath = await getReasonixPath()
        if (!reasonixPath) return { error: '未找到 reasonix 可执行文件' }
        argv = [reasonixPath, '-p', '--output-format', 'text', msg]
      } else {
        return { error: '暂不支持指挥 ' + agent + '（当前支持 pi / codex / dsh / reasonix）' }
      }
      try {
        const handle = subprocess.spawn({ argv, cwd, stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 * 1024, spill: { maxBytes: 8 * 1024 * 1024 } }, stderr: { maxBytes: 1024 * 1024, spill: { maxBytes: 8 * 1024 * 1024 } } }, graceMs: 30000 })
        const jobId = newJobId()
        const rec = { kind: 'cli', handle, stdoutOffset: 0, stderrOffset: 0, agent, sessionId, message: msg, cwd, done: false, exitCode: null }
        jobs.set(jobId, rec)
        handle.done.then((outcome) => { rec.done = true; rec.exitCode = (outcome && outcome.exitCode != null) ? outcome.exitCode : null }).catch(() => { rec.done = true })
        return { jobId, command: argv.join(' ') }
      } catch (e) { return { error: String((e && e.message) || e) } }
    }

    async function getProgressImpl(args) {
      const jobId = args && args.jobId
      const rec = jobs.get(jobId)
      if (!rec) return { error: '未知任务 ' + jobId }
      if (rec.kind === 'dsh') {
        const st = rec.liveAgent && rec.liveAgent.status ? rec.liveAgent.status : 'idle'
        if (st === 'running') rec.seenRunning = true
        const done = rec.seenRunning && st === 'idle'
        if (done) rec.done = true
        return { jobId, status: done ? 'done' : 'running', text: '', exitCode: null, message: rec.message, agentStatus: st }
      }
      let text = ''
      try {
        const so = rec.handle.collected.stdout
        const se = rec.handle.collected.stderr
        if (so) { const r = so.readFrom(rec.stdoutOffset); if (r && r.text) { text += r.text; rec.stdoutOffset = r.nextOffset } }
        if (se) { const r = se.readFrom(rec.stderrOffset); if (r && r.text) { text += r.text; rec.stderrOffset = r.nextOffset } }
      } catch (e) {}
      return { jobId, status: rec.done ? 'done' : 'running', text, exitCode: rec.exitCode, message: rec.message, cwd: rec.cwd }
    }

    function getPolicyImpl(args) {
      const key = policyKey(args && args.agent, args && args.sessionId)
      return { agent: args && args.agent, sessionId: args && args.sessionId, mode: policy.get(key) || 'confirm' }
    }
    function setPolicyImpl(args) {
      const key = policyKey(args && args.agent, args && args.sessionId)
      const mode = (args && args.mode) === 'auto' ? 'auto' : 'confirm'
      policy.set(key, mode)
      return { agent: args && args.agent, sessionId: args && args.sessionId, mode }
    }

    harness.handle('overview', async () => overviewImpl())
    harness.handle('listSessions', async (args) => listSessionsImpl(args && args.agent))
    harness.handle('getActivity', async (args) => getActivityImpl(args && args.agent))
    harness.handle('sendMessage', async (args) => sendMessageImpl(args))
    harness.handle('getProgress', async (args) => getProgressImpl(args))
    harness.handle('getPolicy', async (args) => getPolicyImpl(args))
    harness.handle('setPolicy', async (args) => setPolicyImpl(args))
    harness.handle('listJobs', async () => {
      const out = []
      jobs.forEach((rec, id) => { out.push({ jobId: id, agent: rec.agent, sessionId: rec.sessionId, message: rec.message, done: rec.done, exitCode: rec.exitCode }) })
      return out
    })

    try {
      harness.registerTool(ctx, harness.defineTool({
        name: 'agent_hub_overview',
        description: '查看本机所有 Agent（Codex/Reasonix/Pi/dsh）的运行状态、活跃会话与会话数量概览。',
        parameters: {},
        output: {
          schema: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { agent: { type: 'string', required: true }, label: { type: 'string' }, sessionCount: { type: 'number' }, running: { type: 'number' } } } },
          render: (args, value) => [{ type: 'text', text: JSON.stringify(value) }]
        },
        async execute() {
          const list = await overviewImpl()
          return list.map((a) => ({ agent: a.agent, label: a.label, sessionCount: a.sessionCount, running: (a.running == null ? 0 : a.running) }))
        }
      }))

      harness.registerTool(ctx, harness.defineTool({
        name: 'agent_hub_send',
        description: '向某个 Agent 发送指令指挥它工作。agent 取值 pi/codex/dsh（需 sessionId）或 reasonix（新任务）。返回 jobId。',
        parameters: {
          agent: { type: 'string', required: true, enum: ['pi', 'codex', 'dsh', 'reasonix'], description: '目标 agent' },
          sessionId: { type: 'string', description: '会话 id（reasonix 可不填）' },
          message: { type: 'string', required: true, description: '要发送的指令' }
        },
        output: {
          schema: { type: 'object', additionalProperties: false, properties: { jobId: { type: 'string' }, command: { type: 'string' }, error: { type: 'string' } } },
          render: (args, value) => [{ type: 'text', text: (value && value.error) ? ('错误: ' + value.error) : ('已提交任务 ' + (value && value.jobId)) }]
        },
        async execute(args) {
          const r = await sendMessageImpl(args)
          if (r && r.error) return { error: r.error }
          return { jobId: r.jobId, command: r.command }
        }
      }))

      harness.registerTool(ctx, harness.defineTool({
        name: 'agent_hub_progress',
        description: '查询某个已提交任务（agent_hub_send 返回的 jobId）的执行进度与增量输出。status 为 done 时任务结束。',
        parameters: { jobId: { type: 'string', required: true, description: 'agent_hub_send 返回的 jobId' } },
        output: {
          schema: { type: 'object', additionalProperties: false, properties: { jobId: { type: 'string' }, status: { type: 'string' }, text: { type: 'string' }, exitCode: { type: 'number' }, agentStatus: { type: 'string' }, error: { type: 'string' } } },
          render: (args, value) => [{ type: 'text', text: (value && value.error) ? ('错误: ' + value.error) : ((value && value.text) || ('状态: ' + (value && value.status))) }]
        },
        async execute(args) {
          const r = await getProgressImpl(args)
          if (!r || r.error) return { error: r ? String(r.error) : '未知错误' }
          const out = { jobId: r.jobId, status: r.status, text: r.text || '' }
          if (r.exitCode != null) out.exitCode = r.exitCode
          if (r.agentStatus) out.agentStatus = r.agentStatus
          return out
        }
      }))

      harness.registerTool(ctx, harness.defineTool({
        name: 'agent_hub_activity',
        description: '查看某个 Agent 最近会话的最新活动（提取纯文本摘要：用户/助手消息与工具调用）。',
        parameters: { agent: { type: 'string', required: true, enum: ['pi', 'codex', 'dsh', 'reasonix'], description: '目标 agent' } },
        output: {
          schema: { type: 'object', additionalProperties: false, properties: { agent: { type: 'string' }, file: { type: 'string' }, text: { type: 'string' } } },
          render: (args, value) => [{ type: 'text', text: (value && value.text) || '(无最近活动)' }]
        },
        async execute(args) { return await getActivityImpl(args && args.agent) }
      }))

      console.log('[agent-hub] tools registered v13')
    } catch (e) {
      console.error('[agent-hub] tool registration failed: ' + String((e && e.message) || e))
    }

    console.log('[agent-hub] host ready v13')
  }
}
