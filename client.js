/**
 * dsh-work-notes —— 浏览器半边。
 *
 * 在会话顶部标题栏右侧工具区挂一个「待办 N」小标签，点开后是一个面板：
 * 只显示当前对话的待办，可勾选完成、删除、添加、编辑。
 * 数据全部通过同源路由读写，与会话里的 work_notes 工具共用同一份清单，
 * 并按 sessionId 隔离：每条待办只属于创建它的对话。
 */
window.__ModuleLoader__.load({
  id: 'dsh-work-notes',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef, Fragment } = React;

    const SLOT = 'conversation.session.header.utilities';
    const ID = 'dsh-work-notes';
     const STATE_ROUTE = '__dsh-work-notes/state';
     const MUTATE_ROUTE = '__dsh-work-notes/mutate';

    /* ---------- 同源路由请求 ---------- */

    /** 生成候选 URL：根绝对优先，再退回 baseURI 相对（兼容 Electron）。 */
    function routeCandidates(route) {
      const out = [];
      try { out.push(new URL('/' + route, location.origin).href); } catch (_) { /* 忽略 */ }
      try { out.push(new URL(route, document.baseURI).href); } catch (_) { /* 忽略 */ }
      return out.filter((v, i, a) => a.indexOf(v) === i);
    }

    /** 依次尝试候选 URL 请求，成功解包 {ok,value} 信封。 */
    function request(route, init) {
      const candidates = routeCandidates(route);
      let index = 0;
      function next() {
        if (index >= candidates.length) return Promise.reject(new Error('无可用路由'));
        const url = candidates[index++];
        return fetch(url, Object.assign({ cache: 'no-store' }, init))
          .then((resp) => {
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            return resp.json();
          })
          .then((env) => {
            if (!env || env.ok !== true) throw new Error((env && env.error) || '响应异常');
            return env.value;
          })
          .catch((err) => {
            if (index < candidates.length) return next();
            throw err;
          });
      }
      return next();
    }

    /* ---------- 内联样式 ---------- */

    const S = {
      wrap: { position: 'relative', display: 'inline-flex', alignItems: 'center', fontFamily: 'inherit' },
      chip: {
        display: 'inline-flex', alignItems: 'center', gap: '5px',
        padding: '3px 9px', borderRadius: '14px', cursor: 'pointer',
        border: '1px solid rgba(127,127,127,0.28)', background: 'rgba(127,127,127,0.08)',
        color: 'var(--dsw-alias-text-primary, inherit)', fontSize: '12px', lineHeight: '18px',
        userSelect: 'none', whiteSpace: 'nowrap',
      },
      chipActive: { borderColor: 'var(--dsw-alias-brand, #4d8bff)', background: 'rgba(77,139,255,0.14)' },
      badge: {
        minWidth: '16px', height: '16px', padding: '0 4px', borderRadius: '8px',
        background: 'var(--dsw-alias-brand, #4d8bff)', color: '#fff',
        fontSize: '11px', textAlign: 'center', lineHeight: '16px',
      },
      panel: {
        position: 'fixed', zIndex: 9999,
        width: '480px', maxHeight: '70vh', display: 'flex', flexDirection: 'column',
        borderRadius: '12px', border: '1px solid rgba(127,127,127,0.24)',
        background: 'var(--dsw-alias-bg-panel, #fff)', color: 'var(--dsw-alias-text-primary, #1f1f1f)',
        boxShadow: '0 8px 28px rgba(0,0,0,0.18)', overflow: 'hidden', fontSize: '14px',
      },
      head: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 12px', borderBottom: '1px solid rgba(127,127,127,0.16)', fontWeight: 600,
      },
      close: { cursor: 'pointer', border: 'none', background: 'transparent', fontSize: '16px', color: 'inherit', padding: '0 4px' },
      body: { padding: '6px 12px', overflowY: 'auto', flex: '1 1 auto' },
      // 整行垂直居中，让序号徽章、拖拽柄、复选框和文字对齐在同一水平线。
      row: {
        display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 6px', margin: '0 -6px',
        borderRadius: '6px', borderBottom: '1px solid rgba(127,127,127,0.10)',
      },
      rowDragging: { opacity: 0.4 },
      rowDragOver: { boxShadow: '0 -2px 0 var(--dsw-alias-brand, #4d8bff)' },
      // 序号做成圆形徽章，放大加粗，一眼就能看清顺序。
      seq: {
        flex: '0 0 auto', minWidth: '24px', height: '24px', padding: '0 5px', boxSizing: 'border-box',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '12px',
        background: 'rgba(127,127,127,0.14)', color: 'var(--dsw-alias-text-primary, inherit)',
        fontSize: '15px', fontWeight: 700, lineHeight: '1',
      },
      handle: { flex: '0 0 auto', cursor: 'grab', opacity: 0.45, fontSize: '16px', lineHeight: '24px', userSelect: 'none' },
      text: { flex: '1 1 auto', wordBreak: 'break-word', lineHeight: '24px', fontSize: '14px' },
      done: { textDecoration: 'line-through', opacity: 0.55 },
      del: { cursor: 'pointer', border: 'none', background: 'transparent', color: '#e05a5a', fontSize: '13px', padding: '0 2px' },
      edit: { cursor: 'pointer', border: 'none', background: 'transparent', color: 'var(--dsw-alias-brand, #4d8bff)', fontSize: '13px', padding: '0 2px' },
      copy: { cursor: 'pointer', border: 'none', background: 'transparent', color: 'var(--dsw-alias-brand, #4d8bff)', fontSize: '13px', padding: '0 2px' },
      editRow: { display: 'flex', gap: '6px', padding: '5px 0', flexWrap: 'wrap' },
      empty: { opacity: 0.6, padding: '14px 0', textAlign: 'center', lineHeight: '20px' },
      form: {
        display: 'flex', gap: '6px', padding: '10px 12px',
        borderTop: '1px solid rgba(127,127,127,0.16)', flexWrap: 'wrap',
      },
      input: {
        flex: '1 1 100%', boxSizing: 'border-box', padding: '8px 10px',
        borderRadius: '6px', border: '1px solid rgba(127,127,127,0.3)',
        background: 'transparent', color: 'inherit', fontFamily: 'inherit', fontSize: '14px',
        lineHeight: '20px', resize: 'vertical',
      },
      btn: {
        padding: '6px 12px', borderRadius: '6px', cursor: 'pointer',
        border: '1px solid var(--dsw-alias-brand, #4d8bff)',
        background: 'var(--dsw-alias-brand, #4d8bff)', color: '#fff', fontSize: '13px',
      },
      btnGhost: { background: 'transparent', color: 'var(--dsw-alias-brand, #4d8bff)' },
      err: { color: '#e05a5a', fontSize: '12px', padding: '0 12px 8px' },
      // 已完成项的折叠开关，放在列表顶部，点击切换显示/隐藏。
      toggleDone: {
        display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer',
        border: 'none', background: 'transparent', color: 'var(--dsw-alias-brand, #4d8bff)',
        fontSize: '12px', padding: '4px 0 8px',
      },
       // 导出格式下拉框。
       select: {
         padding: '5px 6px', borderRadius: '6px', border: '1px solid rgba(127,127,127,0.3)',
         background: 'transparent', color: 'inherit', fontFamily: 'inherit',
         fontSize: '13px', cursor: 'pointer',
       },
     };

    /* ---------- 面板组件 ---------- */

    /** sessionId 由槽的 inject 回调注入，作为本面板数据的会话边界。 */
    function Panel(props) {
      const sessionId = (props && typeof props.sessionId === 'string') ? props.sessionId : '';
      // 由槽注入的输入框操作，用于把待办文本写进会话输入框。
      const inputActions = (props && props.inputActions) || null;
      // 从槽注入的 useSessions 取当前会话自身的标题；displayTitle 会回退到工作区目录名，故不用。
      const sessionTitle = (props && typeof props.useSessions === 'function') ? (props.useSessions((s) => {
        const sum = sessionId && s && s.byId ? s.byId[sessionId] : undefined;
        return (sum && sum.title) || '';
      }) || '') : '';
      const [notes, setNotes] = useState([]);
      const [open, setOpen] = useState(false);
      const [text, setText] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      // 写盘失败警告，单独显示，避免被轮询清掉。
      const [saveWarn, setSaveWarn] = useState('');
      const [editing, setEditing] = useState(null);
      const [anchor, setAnchor] = useState({ top: 0, left: 0 });
      const [dragId, setDragId] = useState(null);
      const [dragOverId, setDragOverId] = useState(null);
       // 是否已完成项折叠隐藏；导出格式默认 JSON。
       const [showDone, setShowDone] = useState(false);
       const [exportFmt, setExportFmt] = useState('json');
        // 记录刚复制成功的条目，给按钮一个短暂反馈；null 表示无。
        const [copiedId, setCopiedId] = useState(null);
        const wrapRef = useRef(null);
        const fileRef = useRef(null);
        // 最近一次渲染时输入框里的整段草稿，供“撤回复制”时恢复。
        const draftRef = useRef('');
        // 复制前保存的草稿快照；null 表示当前没有可撤回的复制。
        const undoRef = useRef(null);
        // 当前已插入输入框的事项 id；同一条在未撤回前不能重复插入。
        const insertedRef = useRef(null);
        // 是否有可撤回的复制，用 state 驱动头部“撤回”按钮的启用状态。
        const [canUndo, setCanUndo] = useState(false);
        // 固定的选择器，避免每次渲染都创建新函数。
        const selectDraft = useCallback(function (st) {
          return (st && typeof st.draft === 'string') ? st.draft : '';
        }, []);
        // 订阅输入框草稿：hook 必须每次渲染都调用且顺序固定。
        const liveDraft = (typeof props.useInput === 'function') ? props.useInput(selectDraft) : '';
        draftRef.current = liveDraft || '';

      /** 打开面板前先量出标签位置，让面板贴在标签下方。 */
      function toggleOpen() {
        if (!open && wrapRef.current) {
          const r = wrapRef.current.getBoundingClientRect();
          setAnchor({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - 488)) });
        }
        setOpen((v) => !v);
      }

      /** 从只读路由刷新当前会话的清单。 */
      const refresh = useCallback(() => {
        const q = STATE_ROUTE + '?sessionId=' + encodeURIComponent(sessionId);
        return request(q, { method: 'GET' })
          .then((v) => {
            setNotes(Array.isArray(v && v.notes) ? v.notes : []);
            setSaveWarn(v && v.saveError ? String(v.saveError) : '');
          })
          .catch((e) => setErr(String((e && e.message) || e)));
      }, [sessionId]);

      // 会话切换或挂载时读一次；打开时低频轮询，便于看到工具写入的改动。
      useEffect(() => { void refresh(); }, [refresh]);
      useEffect(() => {
        if (!open) return undefined;
        const timer = setInterval(() => { void refresh(); }, 4000);
        return () => clearInterval(timer);
      }, [open, refresh]);

      /** 向变更路由提交一次操作，成功后用返回的清单更新界面。 */
      const doAction = useCallback((action) => {
        if (busy) return Promise.resolve();
        setBusy(true);
        return request(MUTATE_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(Object.assign({ sessionId }, action)),
        })
          .then((v) => {
            if (v && v.ok === false) {
              // 业务失败（如重复待办）：显示服务端原因，不动列表和输入框。
              setErr(String((v && v.text) || '操作失败'));
              if (v && v.saveError) setSaveWarn(String(v.saveError));
              return;
            }
            setNotes(Array.isArray(v && v.notes) ? v.notes : []);
            setErr('');
            setSaveWarn(v && v.saveError ? String(v.saveError) : '');
            if (action.action === 'add') setText('');
          })
          .catch((e) => setErr(String((e && e.message) || e)))
          .finally(() => setBusy(false));
      }, [busy, sessionId]);

      // 顺序以服务端数组为准（拖拽排序后由 reorder 动作持久化），前端不再重排。
      const totalCount = notes.length;
      const doneCount = notes.filter((n) => !!n.done).length;

      /** 点击面板外部时收起。 */
      useEffect(() => {
        if (!open) return undefined;
        function onDown(e) {
          if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
        }
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
      }, [open]);

      function submitAdd(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        const t = text.trim();
        if (!t) return;
        // 同一对话内已有完全相同的待办时，直接提示，不再重复添加。
        if (notes.some((n) => n.text === t)) {
          setErr('本对话已经有相同的待办了');
          return;
        }
        doAction({ action: 'add', text: t });
      }

      /** 保存编辑：走 edit 动作，成功后退出编辑态。 */
      function saveEdit() {
        if (!editing || !editing.text.trim() || busy) return;
        doAction({ action: 'edit', id: editing.id, text: editing.text.trim() })
          .then(() => setEditing(null));
      }

      /** 同步写入系统剪贴板：先 execCommand 兼容 Electron，再试异步 API。 */
      function copyToClipboard(text) {
        // 同步回退必须留在点击手势内执行，否则浏览器会拒绝。
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.top = '-9999px';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        } catch (_) { /* 忽略 */ }
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).catch(() => {});
          }
        } catch (_) { /* 忽略 */ }
      }

      /** 把某条待办文本插入会话输入框光标处，并同步复制到剪贴板。 */
      function copyToInput(n) {
        // 同一条在未撤回前不允许重复插入。
        if (insertedRef.current === n.id) {
          setErr('这条已经复制过了，撤回后才能再次复制');
          return;
        }
        copyToClipboard(n.text);
        if (!inputActions || typeof inputActions.insertText !== 'function') {
          setErr('已复制到剪贴板，但当前无法写入输入框');
          return;
        }
        let ok = false;
        try {
          ok = !!inputActions.insertText(n.text, inputActions.captureInsertion());
        } catch (_) { ok = false; }
        if (!ok) { setErr('已复制到剪贴板，但插入输入框失败，请重试'); return; }
        // 记住插入前的整段草稿，供“撤回”整段恢复。
        undoRef.current = { text: draftRef.current };
        insertedRef.current = n.id;
        setCanUndo(true);
        setErr('');
        setCopiedId(n.id);
        setTimeout(() => setCopiedId((cur) => (cur === n.id ? null : cur)), 1200);
      }

      /** 撤回最近一次复制：用复制前保存的草稿整段恢复输入框。 */
      function undoCopy() {
        if (!undoRef.current) { setErr('没有可撤回的复制'); return; }
        if (!inputActions || typeof inputActions.setDraft !== 'function') {
          setErr('当前无法撤回输入框内容');
          return;
        }
        try {
          inputActions.setDraft(undoRef.current.text);
          undoRef.current = null;
          insertedRef.current = null;
          setCanUndo(false);
          setErr('');
        } catch (_) {
          setErr('撤回失败，请重试');
        }
      }

      /** 按所选格式生成导出内容：json / txt / md。 */
      function buildExport() {
        const title = sessionTitle || '本对话待办';
        if (exportFmt === 'json') {
          return {
            body: JSON.stringify({
              app: 'dsh-work-notes', version: 1,
              notes: notes.map((n) => ({ text: n.text, done: !!n.done })),
            }, null, 2),
            mime: 'application/json;charset=utf-8', ext: 'json',
          };
        }
        const lines = notes.map((n, i) => (exportFmt === 'md'
          ? (n.done ? '- [x] ' : '- [ ] ') + n.text
          : (i + 1) + '. ' + (n.done ? '[已完成] ' : '') + n.text));
        if (exportFmt === 'md') {
          return { body: '# ' + title + '\n\n' + lines.join('\n'), mime: 'text/markdown;charset=utf-8', ext: 'md' };
        }
        return { body: title + '\n\n' + lines.join('\n'), mime: 'text/plain;charset=utf-8', ext: 'txt' };
      }

      /** 导出当前会话待办为文件，格式由下拉框决定。 */
      function exportNotes() {
        const out = buildExport();
        const blob = new Blob([out.body], { type: out.mime });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = '待办-' + (sessionTitle || '当前会话') + '.' + out.ext;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      /** 导入按钮：读取本插件导出的 JSON 文件批量导入。 */
      function importNotes(e) {
        const input = e && e.target;
        const file = input && input.files && input.files[0];
        if (!file) return;
        input.value = '';
        const reader = new FileReader();
        reader.onload = () => {
          let incoming = [];
          try {
            const parsed = JSON.parse(String(reader.result));
            incoming = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.notes) ? parsed.notes : []);
          } catch (_) {
            setErr('导入失败：不是有效的 JSON 文件');
            return;
          }
          const items = incoming
            .filter((x) => x && typeof x === 'object' && typeof x.text === 'string' && x.text.trim())
            .map((x) => ({ text: x.text.trim(), done: x.done === true }));
          if (items.length === 0) { setErr('导入失败：文件里没有可导入的待办'); return; }
          void doAction({ action: 'import', notes: items });
        };
        reader.onerror = () => setErr('导入失败：读取文件出错');
        reader.readAsText(file, 'utf-8');
      }

      /** 把 from 项移动到 to 项位置，按当前顺序提交 reorder 持久化。 */
      function moveItem(from, to) {
        if (!from || from === to || busy) return;
        const ids = notes.map((n) => n.id);
        const fi = ids.indexOf(from);
        const ti = ids.indexOf(to);
        if (fi < 0 || ti < 0) return;
        ids.splice(fi, 1);
        ids.splice(ti, 0, from);
        doAction({ action: 'reorder', ids });
      }

      return h('div', { ref: wrapRef, style: S.wrap },
        h('div', {
          style: Object.assign({}, S.chip, open ? S.chipActive : {}),
          onClick: toggleOpen,
          title: '本对话的待办清单',
        },
          h('span', null, '待办'),
          // 徽章显示进度：已完成数 / 总数。
          h('span', { style: S.badge }, doneCount + '/' + totalCount),
        ),
        open ? h('div', { style: Object.assign({}, S.panel, { top: anchor.top, left: anchor.left }) },
          h('div', { style: S.head },
            h('span', null, sessionTitle ? (sessionTitle + ' · 待办事项') : '本对话待办'),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
              h('button', {
                type: 'button',
                style: Object.assign({}, S.close, {
                  fontSize: '13px',
                  color: canUndo ? 'var(--dsw-alias-brand, #4d8bff)' : 'rgba(127,127,127,0.45)',
                }),
                title: '撤回刚才复制进输入框的文字',
                disabled: !canUndo,
                onClick: undoCopy,
              }, '↶ 撤回'),
              h('button', { style: S.close, onClick: () => setOpen(false) }, '×'),
            ),
          ),
         h('div', { style: S.body },
           notes.length === 0
              ? h('div', { style: S.empty }, '本对话还没有待办，下面添加一条吧')
              : h(Fragment, null,
                  // 有已完成项时显示折叠开关，默认收起已完成。
                  doneCount > 0
                    ? h('button', {
                        type: 'button', style: S.toggleDone,
                        onClick: () => setShowDone((v) => !v),
                      }, showDone ? '▾ 已完成 ' + doneCount + ' 项（点击收起）' : '▸ 已完成 ' + doneCount + ' 项（点击展开）')
                    : null,
                  // 折叠时跳过已完成项；序号沿用完整数组下标，保持真实顺序。
                  notes.map((n, i) => {
                    if (!showDone && n.done) return null;
                    // 编辑态的条目不参与拖拽。
                  const isEditing = editing && editing.id === n.id;
                  const inserted = insertedRef.current === n.id;
                  const rowStyle = Object.assign({}, isEditing ? S.editRow : S.row,
                    dragId === n.id ? S.rowDragging : {},
                    dragOverId === n.id && dragId !== n.id ? S.rowDragOver : {});
                  const dragProps = isEditing ? {} : {
                    draggable: true,
                    onDragStart: (e) => {
                      setDragId(n.id);
                      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.id); } catch (_) { /* 忽略 */ }
                    },
                    onDragOver: (e) => {
                      e.preventDefault();
                      try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* 忽略 */ }
                      if (dragOverId !== n.id) setDragOverId(n.id);
                    },
                    onDragLeave: () => { if (dragOverId === n.id) setDragOverId(null); },
                    onDrop: (e) => {
                      e.preventDefault();
                      const from = dragId;
                      setDragId(null);
                      setDragOverId(null);
                      if (from) moveItem(from, n.id);
                    },
                    onDragEnd: () => { setDragId(null); setDragOverId(null); },
                  };
                  return h('div', Object.assign({ key: n.id, style: rowStyle }, dragProps),
                    isEditing
                      ? h('textarea', {
                          style: Object.assign({}, S.input, { flex: '1 1 160px', minHeight: '64px' }),
                          value: editing.text,
                          onChange: (e) => setEditing(Object.assign({}, editing, { text: e.target.value })),
                          onKeyDown: (e) => {
                            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
                            if (e.key === 'Escape') setEditing(null);
                          },
                        })
                      : h('span', { style: S.seq }, String(i + 1)),
                    isEditing
                      ? h(React.Fragment, null,
                          h('button', { type: 'button', style: S.btn, onClick: saveEdit, disabled: busy }, '保存'),
                          h('button', {
                            type: 'button', style: Object.assign({}, S.btn, S.btnGhost),
                            onClick: () => setEditing(null),
                          }, '取消'),
                        )
                      : h(React.Fragment, null,
                          h('span', { style: S.handle, title: '按住拖动排序' }, '⠿'),
                          h('input', {
                            type: 'checkbox', checked: !!n.done,
                            onChange: () => doAction({ action: 'done', id: n.id, done: !n.done }),
                          }),
                          h('span', { style: Object.assign({}, S.text, n.done ? S.done : {}) }, n.text),
                          h('button', {
                            style: Object.assign({}, S.copy, inserted ? { opacity: 0.45, cursor: 'default' } : {}),
                            title: inserted ? '已复制，撤回后可再次复制' : '复制到会话输入框',
                            disabled: inserted,
                            onClick: () => copyToInput(n),
                          }, (copiedId === n.id || inserted) ? '✓' : '⧉'),
                          h('button', {
                            style: S.edit, title: '编辑',
                            onClick: () => setEditing({ id: n.id, text: n.text }),
                          }, '✎'),
                          h('button', {
                            style: S.del, title: '删除',
                            onClick: () => doAction({ action: 'remove', id: n.id }),
                          }, '✕'),
                        ),
                  );
                  }),
                ),
          ),
          err ? h('div', { style: S.err }, err) : null,
          saveWarn ? h('div', { style: S.err }, saveWarn) : null,
          h('form', { style: S.form, onSubmit: submitAdd },
            h('textarea', {
              style: Object.assign({}, S.input, { minHeight: '72px' }), value: text, placeholder: '接下来要做的事…',
              onChange: (e) => setText(e.target.value),
            }),
            h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', padding: '0 12px 8px' } },
              h('button', { type: 'submit', style: S.btn, disabled: busy }, busy ? '…' : '添加'),
              h('select', {
                style: S.select, value: exportFmt, title: '导出格式',
                onChange: (e) => setExportFmt(e.target.value),
              },
                h('option', { value: 'json' }, 'JSON'),
                h('option', { value: 'txt' }, '文本'),
                h('option', { value: 'md' }, 'Markdown'),
              ),
              h('button', { type: 'button', style: Object.assign({}, S.btn, S.btnGhost), onClick: exportNotes }, '导出'),
              h('button', { type: 'button', style: Object.assign({}, S.btn, S.btnGhost), onClick: () => fileRef.current && fileRef.current.click() }, '导入'),
              h('button', {
                type: 'button', style: Object.assign({}, S.btn, S.btnGhost),
                onClick: () => doAction({ action: 'clear' }),
              }, '清空本对话'),
            ),
           h('input', {
             ref: fileRef, type: 'file',
             accept: '.json,application/json',
             style: { display: 'none' }, onChange: importNotes,
           }),
          ),
        ) : null,
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: ID,
          order: 50,
          // session scope 的槽：把当前会话 id 注入组件，用作数据边界。
          inject: (sessionId) => ({ sessionId }),
        }, Panel)), ID + ': 顶部待办标签');
      },
    };
  },
});
