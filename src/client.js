// agent-hub · Client 半区（DSH 动态 Cordis 插件）
// 本文件内容是 `cordis_define` 的 `code.client` 参数：一个返回 Cordis Plugin 的函数体（以 `return {` 开头）。
// 运行于浏览器页面，负责渲染右下角浮层指挥台 UI，并通过 host.call 调用 Host 半区的 RPC。
// 加载方式见 README.md。
return {
  inject: ['timer'],
  apply(ctx) {
    const slots = ctx.get('slots')
    if (slots === undefined) return

    styles.insert('.agent-hub-panel{position:fixed;right:16px;bottom:16px;width:380px;max-height:76vh;z-index:9999;pointer-events:auto;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,0.25);font:13px/1.45 -apple-system,system-ui,sans-serif;display:flex;flex-direction:column;overflow:hidden}.agent-hub-header{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);user-select:none}.agent-hub-body{overflow-y:auto;padding:10px 12px}.agent-hub-card{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px 10px;margin-bottom:8px;cursor:pointer;background:var(--dsw-alias-bg-layer-1)}.agent-hub-card.active{border-color:var(--dsw-alias-brand-primary)}.agent-hub-row{display:flex;justify-content:space-between;align-items:center}.agent-hub-muted{color:var(--dsw-alias-label-secondary);font-size:11px}.agent-hub-badge{display:inline-block;padding:0 6px;border-radius:8px;background:var(--dsw-alias-state-success-primary);color:#fff;font-size:10px;margin-left:6px}.agent-hub-sess{padding:5px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);cursor:pointer;border-radius:4px}.agent-hub-sess.active{background:rgba(76,141,255,0.12)}.agent-hub-btn{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);border-radius:6px;padding:3px 8px;cursor:pointer;font-size:12px}.agent-hub-btn:disabled{opacity:0.5;cursor:not-allowed}.agent-hub-input{width:100%;box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);border-radius:6px;padding:6px 8px;margin-bottom:8px;font-size:12px;font-family:inherit}.agent-hub-progress{white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:8px;max-height:160px;overflow-y:auto;font-size:11px;font-family:ui-monospace,Menlo,monospace;margin:0}.agent-hub-active{font-size:11px;color:var(--dsw-alias-label-secondary);margin-bottom:2px}')

    function fmt(t) {
      if (!t) return '—'
      return String(t).replace('T', ' ').slice(0, 19)
    }

    const controllable = { pi: true, codex: true, dsh: true, reasonix: true }

    function Panel() {
      const [open, setOpen] = React.useState(false)
      const [agents, setAgents] = React.useState([])
      const [selected, setSelected] = React.useState(null)
      const [sessions, setSessions] = React.useState([])
      const [q, setQ] = React.useState('')
      const [target, setTarget] = React.useState(null)
      const [msg, setMsg] = React.useState('')
      const [auto, setAuto] = React.useState(false)
      const [confirming, setConfirming] = React.useState(false)
      const [jobId, setJobId] = React.useState(null)
      const [progress, setProgress] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [status, setStatus] = React.useState(null)
      const [activity, setActivity] = React.useState(null)

      React.useEffect(() => { refresh() }, [])

      function refresh() {
        host.call('overview').then((list) => setAgents(Array.isArray(list) ? list : [])).catch(() => {})
      }

      function pick(agent) {
        setSelected(agent); setSessions([]); setTarget(null); setProgress(''); setJobId(null); setStatus(null); setMsg(''); setConfirming(false); setActivity(null)
        host.call('listSessions', { agent }).then((r) => setSessions((r && Array.isArray(r.sessions)) ? r.sessions : [])).catch(() => {})
        host.call('getActivity', { agent }).then((r) => { if (r && r.text) setActivity(r.text) }).catch(() => {})
      }

      function selectSession(s) {
        setTarget(s); setProgress(''); setStatus(null); setJobId(null); setConfirming(false)
        host.call('getPolicy', { agent: selected, sessionId: s.id }).then((r) => { if (r) setAuto(r.mode === 'auto') }).catch(() => {})
      }

      function toggleAuto(checked) {
        setAuto(checked)
        if (target) host.call('setPolicy', { agent: selected, sessionId: target.id, mode: checked ? 'auto' : 'confirm' }).catch(() => {})
      }

      function sendNow(message) {
        if (!target || !controllable[selected]) return
        setBusy(true); setProgress(''); setJobId(null); setStatus(null); setConfirming(false); setMsg('')
        host.call('sendMessage', { agent: selected, sessionId: target.id, message, cwd: target.cwd }).then((r) => {
          if (r && r.jobId) { setJobId(r.jobId) }
          else { setStatus('错误: ' + ((r && r.error) ? r.error : '未知')); setBusy(false) }
        }).catch((e) => { setStatus('错误: ' + String((e && e.message) || e)); setBusy(false) })
      }

      React.useEffect(() => {
        if (!jobId) return
        return ctx.interval(() => {
          host.call('getProgress', { jobId }).then((r) => {
            if (!r) return
            if (r.text) setProgress((p) => p + r.text)
            if (r.status === 'done') { setStatus(r.agentStatus ? ('完成 · ' + r.agentStatus) : ('完成 (exit ' + r.exitCode + ')')); setBusy(false); setJobId(null) }
            else if (r.error) { setStatus('错误: ' + r.error); setBusy(false); setJobId(null) }
            else if (r.agentStatus) { setStatus('进行中 · ' + r.agentStatus) }
          }).catch(() => {})
        }, 800)
      }, [jobId])

      const filtered = sessions.filter((s) => {
        if (!q) return true
        const hay = ((s.title || '') + ' ' + (s.cwd || '') + ' ' + (s.id || '')).toLowerCase()
        return hay.indexOf(q.toLowerCase()) >= 0
      })

      if (!open) {
        return React.createElement('div', { className: 'agent-hub-panel', style: { width: 'auto', cursor: 'pointer' }, onClick: () => { setOpen(true); refresh() } },
          React.createElement('div', { className: 'agent-hub-header', style: { borderBottom: 'none' } }, React.createElement('span', null, '🧭 Agents')))
      }

      return React.createElement('div', { className: 'agent-hub-panel' },
        React.createElement('div', { className: 'agent-hub-header' },
          React.createElement('span', null, '🧭 Agent 指挥台'),
          React.createElement('button', { className: 'agent-hub-btn', onClick: () => refresh() }, '刷新'),
          React.createElement('button', { className: 'agent-hub-btn', onClick: () => setOpen(false) }, '收起')
        ),
        React.createElement('div', { className: 'agent-hub-body' },
          agents.map((a) => React.createElement('div', { key: a.agent, className: 'agent-hub-card' + (selected === a.agent ? ' active' : ''), onClick: () => pick(a.agent) },
            React.createElement('div', { className: 'agent-hub-row' },
              React.createElement('span', null, a.label || a.agent),
              React.createElement('span', { className: 'agent-hub-muted' }, (a.sessionCount || 0) + ' 会话')),
            (a.active && a.active.length > 0) ? React.createElement('div', { className: 'agent-hub-active' }, '正在: ' + a.active.map((x) => x.title || x.id).join(' · ')) : null,
            React.createElement('div', { className: 'agent-hub-muted' }, '最近: ' + fmt(a.lastUpdated) + (a.error ? ' · ' + a.error : '')))),
          selected ? React.createElement('div', { style: { marginTop: 10 } },
            activity ? React.createElement('div', null,
              React.createElement('div', { className: 'agent-hub-muted', style: { marginBottom: 4 } }, '最近活动:'),
              React.createElement('pre', { className: 'agent-hub-progress', style: { maxHeight: 120 } }, activity)) : null,
            React.createElement('input', { className: 'agent-hub-input', placeholder: '搜索标题 / cwd / id', value: q, onChange: (e) => setQ(e.target.value) }),
            filtered.slice(0, 100).map((s, i) => React.createElement('div', {
              key: i,
              className: 'agent-hub-sess' + (target && target.id === s.id ? ' active' : ''),
              onClick: () => selectSession(s)
            },
              React.createElement('div', null, s.title || s.id || '(无标题)'),
              React.createElement('div', { className: 'agent-hub-muted' }, (s.cwd || '') + ' · ' + fmt(s.updatedAt)))),
            filtered.length === 0 ? React.createElement('div', { className: 'agent-hub-muted' }, '无匹配会话') : null,
            controllable[selected] ? React.createElement('div', { style: { marginTop: 10, borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 10 } },
              target ? React.createElement('div', null,
                React.createElement('div', { className: 'agent-hub-muted', style: { marginBottom: 6 } }, '→ 发消息到 ' + selected + ' 会话: ' + (target.title || target.id)),
                confirming ? React.createElement('div', null,
                  React.createElement('div', { className: 'agent-hub-muted', style: { marginBottom: 6 } }, '确认发送这条消息？'),
                  React.createElement('div', { style: { whiteSpace: 'pre-wrap', marginBottom: 8, background: 'var(--dsw-alias-bg-layer-1)', padding: 6, borderRadius: 6 } }, msg),
                  React.createElement('div', { style: { display: 'flex', gap: 6 } },
                    React.createElement('button', { className: 'agent-hub-btn', onClick: () => sendNow(msg) }, '确认执行'),
                    React.createElement('button', { className: 'agent-hub-btn', onClick: () => setConfirming(false) }, '取消'))
                ) : React.createElement('div', null,
                  React.createElement('textarea', { className: 'agent-hub-input', rows: 3, placeholder: '输入要发给 ' + selected + ' 的指令…', value: msg, disabled: busy, onChange: (e) => setMsg(e.target.value) }),
                  React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
                    React.createElement('label', { className: 'agent-hub-muted', style: { display: 'flex', alignItems: 'center', gap: 4 } },
                      React.createElement('input', { type: 'checkbox', checked: auto, onChange: (e) => toggleAuto(e.target.checked) }), '本会话自动执行（跳过确认）'),
                    React.createElement('button', { className: 'agent-hub-btn', disabled: busy || !msg.trim(), onClick: () => (auto ? sendNow(msg) : setConfirming(true)) }, busy ? '执行中…' : '发送')),
                  status ? React.createElement('div', { className: 'agent-hub-muted', style: { marginBottom: 6 } }, status) : null,
                  progress ? React.createElement('pre', { className: 'agent-hub-progress' }, progress) : null)
              ) : React.createElement('div', { className: 'agent-hub-muted' }, '点击上方某个会话，即可给它发消息')
            ) : React.createElement('div', { className: 'agent-hub-muted', style: { marginTop: 10 } }, '该 agent 的指挥能力后续版本开放')
          ) : null
        )
      )
    }

    slots.inject('shell.overlay', () => slots.register({ name: 'shell.overlay', id: 'agent-hub', order: 0, label: 'Agents' }, () => React.createElement(Panel)))

    console.log('[agent-hub] client ready v13')
  }
}
