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

    /* ---------- 美化样式（作用域类名，避免影响宿主界面） ---------- */

    const CSS = `
      .dshwn-wrap *, .dshwn-wrap *::before, .dshwn-wrap *::after { box-sizing: border-box; }
      .dshwn-wrap { position: relative; display: inline-flex; align-items: center; font-family: inherit; }
      .dshwn-chip {
        display: inline-flex; align-items: center; gap: 6px;
        padding: 4px 10px 4px 9px; border-radius: 999px; cursor: pointer;
        border: 1px solid rgba(127,127,127,0.22);
        background: linear-gradient(180deg, rgba(255,255,255,0.10), rgba(127,127,127,0.06));
        color: var(--dsw-alias-text-primary, inherit); font-size: 12px; line-height: 18px;
        font-weight: 500; user-select: none; white-space: nowrap;
        transition: border-color .18s ease, background .18s ease, box-shadow .18s ease, transform .18s ease;
      }
      .dshwn-chip:hover {
        border-color: var(--dsw-alias-brand, #4d8bff);
        box-shadow: 0 2px 10px rgba(77,139,255,0.16);
        transform: translateY(-1px);
      }
      .dshwn-chip.is-open {
        border-color: var(--dsw-alias-brand, #4d8bff);
        background: linear-gradient(180deg, rgba(77,139,255,0.22), rgba(77,139,255,0.10));
      }
      .dshwn-chip-icon { display: inline-flex; align-items: center; color: var(--dsw-alias-brand, #4d8bff); }
      .dshwn-badge {
        min-width: 20px; height: 18px; padding: 0 6px; border-radius: 999px;
        background: var(--dsw-alias-brand, #4d8bff); color: #fff;
        font-size: 11px; font-weight: 600; text-align: center; line-height: 18px;
        letter-spacing: .2px;
      }
      .dshwn-badge.is-all-done { background: #22b573; }
      .dshwn-panel {
        position: fixed; z-index: 9999; width: 360px; max-height: 72vh;
        display: flex; flex-direction: column;
        border-radius: 16px; border: 1px solid rgba(127,127,127,0.20);
        background: var(--dsw-alias-bg-panel, #fff);
        color: var(--dsw-alias-text-primary, #1f1f1f);
        box-shadow: 0 18px 48px rgba(0,0,0,0.20), 0 2px 8px rgba(0,0,0,0.08);
        overflow: hidden; font-size: 13px;
        animation: dshwn-pop .16s ease-out;
      }
      /* 四边与四角拉伸把手 */
      .dshwn-resizer { position: absolute; z-index: 3; user-select: none; }
      .dshwn-resizer:hover { background: rgba(77,139,255,0.16); }
      .dshwn-resizer.is-n { top: 0; left: 14px; right: 14px; height: 6px; cursor: ns-resize; }
      .dshwn-resizer.is-s { bottom: 0; left: 14px; right: 14px; height: 6px; cursor: ns-resize; }
      .dshwn-resizer.is-w { left: 0; top: 14px; bottom: 14px; width: 6px; cursor: ew-resize; }
      .dshwn-resizer.is-e { right: 0; top: 14px; bottom: 14px; width: 6px; cursor: ew-resize; }
      .dshwn-resizer.is-nw { top: 0; left: 0; width: 14px; height: 14px; cursor: nwse-resize; }
      .dshwn-resizer.is-ne { top: 0; right: 0; width: 14px; height: 14px; cursor: nesw-resize; }
      .dshwn-resizer.is-sw { bottom: 0; left: 0; width: 14px; height: 14px; cursor: nesw-resize; }
      .dshwn-resizer.is-se { bottom: 0; right: 0; width: 14px; height: 14px; cursor: nwse-resize; }
      .dshwn-resizing { user-select: none; }
      @keyframes dshwn-pop {
        from { opacity: 0; transform: translateY(-6px) scale(.985); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .dshwn-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 14px;
        background: linear-gradient(135deg, rgba(77,139,255,0.10), rgba(77,139,255,0.02) 70%);
        border-bottom: 1px solid rgba(127,127,127,0.14);
      }
      .dshwn-title { display: inline-flex; align-items: center; gap: 7px; font-weight: 600; font-size: 13px; min-width: 0; }
      .dshwn-title-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dshwn-title-dot {
        width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto;
        background: var(--dsw-alias-brand, #4d8bff);
        box-shadow: 0 0 0 3px rgba(77,139,255,0.16);
      }
      .dshwn-doing-pill {
        flex: 0 0 auto; padding: 2px 8px; border-radius: 999px;
        background: rgba(245,158,11,0.16); color: #e08a00;
        font-size: 11px; font-weight: 600; white-space: nowrap;
      }
      .dshwn-head-actions { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; }
      .dshwn-icon-btn {
        display: inline-flex; align-items: center; justify-content: center;
        height: 24px; padding: 0 7px; border-radius: 7px; cursor: pointer;
        border: 1px solid transparent; background: transparent; color: inherit;
        font-size: 11px; font-family: inherit;
        transition: background .15s ease, color .15s ease, border-color .15s ease;
      }
      .dshwn-icon-btn:hover:not(:disabled) {
        background: rgba(127,127,127,0.12); border-color: rgba(127,127,127,0.14);
      }
      .dshwn-icon-btn:disabled { opacity: .38; cursor: default; }
      .dshwn-icon-btn.is-accent { color: var(--dsw-alias-brand, #4d8bff); }
      .dshwn-progress { height: 3px; background: rgba(127,127,127,0.12); }
      .dshwn-progress-fill {
        height: 100%; background: linear-gradient(90deg, var(--dsw-alias-brand, #4d8bff), #22b573);
        transition: width .28s ease;
      }
      .dshwn-body { padding: 8px 12px 4px; overflow-y: auto; flex: 1 1 auto; }
      .dshwn-body::-webkit-scrollbar { width: 6px; }
      .dshwn-body::-webkit-scrollbar-thumb { background: rgba(127,127,127,0.28); border-radius: 3px; }
      .dshwn-row {
        display: flex; align-items: center; gap: 8px;
        padding: 6px 8px; margin-bottom: 4px; border-radius: 9px;
        border: 1px solid rgba(127,127,127,0.10);
        background: rgba(127,127,127,0.035);
        transition: background .15s ease, border-color .15s ease, box-shadow .15s ease;
      }
      .dshwn-row:hover {
        border-color: rgba(77,139,255,0.34);
        background: rgba(77,139,255,0.06);
      }
      .dshwn-row.is-dragging { opacity: .38; }
      .dshwn-row.is-drag-over { box-shadow: 0 -2px 0 var(--dsw-alias-brand, #4d8bff); }
      .dshwn-row.is-done { background: rgba(127,127,127,0.02); }
      .dshwn-row.is-doing {
        border-color: rgba(245,158,11,0.45);
        background: rgba(245,158,11,0.07);
      }
      .dshwn-row.is-doing:hover {
        border-color: rgba(245,158,11,0.65);
        background: rgba(245,158,11,0.11);
      }
      .dshwn-seq {
        flex: 0 0 auto; min-width: 22px; height: 22px; padding: 0 5px;
        display: inline-flex; align-items: center; justify-content: center;
        border-radius: 8px; background: rgba(77,139,255,0.14);
        color: var(--dsw-alias-brand, #4d8bff);
        font-size: 12px; font-weight: 700; line-height: 1;
      }
      .dshwn-row.is-doing .dshwn-seq { background: rgba(245,158,11,0.20); color: #e08a00; }
      .dshwn-row.is-done .dshwn-seq { background: rgba(34,181,115,0.14); color: #22b573; }
      .dshwn-handle {
        flex: 0 0 auto; cursor: grab; opacity: .35; font-size: 13px;
        line-height: 22px; user-select: none; transition: opacity .15s ease;
      }
      .dshwn-row:hover .dshwn-handle { opacity: .8; }
      .dshwn-check {
        flex: 0 0 auto; width: 14px; height: 14px; margin: 0; cursor: pointer;
        accent-color: var(--dsw-alias-brand, #4d8bff);
      }
      .dshwn-text { flex: 1 1 auto; word-break: break-word; line-height: 19px; font-size: 13px; }
      .dshwn-text.is-done { text-decoration: line-through; opacity: .52; }
      .dshwn-act {
        flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center;
        width: 24px; height: 24px; border-radius: 7px; cursor: pointer;
        border: 1px solid transparent; background: transparent;
        font-size: 12px; font-family: inherit; padding: 0;
        transition: background .15s ease, color .15s ease, opacity .15s ease;
      }
      .dshwn-act:hover:not(:disabled) { background: rgba(127,127,127,0.14); }
      .dshwn-act:disabled { opacity: .35; cursor: default; }
      /* 正在处理标记放大显示 */
      .dshwn-act.is-doing { color: #e08a00; font-size: 20px; width: 30px; height: 30px; }
      .dshwn-act.is-doing.is-active {
        background: rgba(245,158,11,0.24); border-color: rgba(245,158,11,0.50);
      }
      .dshwn-act.is-copy { color: var(--dsw-alias-brand, #4d8bff); }
      .dshwn-act.is-edit { color: var(--dsw-alias-brand, #4d8bff); }
      .dshwn-act.is-del { color: #e05a5a; }
      .dshwn-act.is-del:hover { background: rgba(224,90,90,0.12); }
      .dshwn-edit-row {
        display: flex; flex-direction: column; gap: 7px; padding: 8px; margin-bottom: 4px;
        border-radius: 10px; border: 1px solid var(--dsw-alias-brand, #4d8bff);
        background: rgba(77,139,255,0.05);
      }
      .dshwn-edit-actions { display: flex; justify-content: flex-end; gap: 6px; }
      .dshwn-toggle {
        display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
        border: none; background: transparent; color: var(--dsw-alias-brand, #4d8bff);
        font-size: 11px; font-weight: 500; font-family: inherit; padding: 2px 0 7px;
      }
      .dshwn-empty { text-align: center; padding: 20px 10px 24px; opacity: .62; line-height: 19px; font-size: 12px; }
      .dshwn-empty-icon { font-size: 22px; opacity: .55; margin-bottom: 5px; }
      .dshwn-err {
        color: #d94b4b; background: rgba(224,90,90,0.09);
        border-top: 1px solid rgba(224,90,90,0.18);
        font-size: 11px; padding: 6px 14px; line-height: 16px;
      }
      .dshwn-form {
        padding: 10px 12px 12px;
        border-top: 1px solid rgba(127,127,127,0.14);
        background: rgba(127,127,127,0.025);
      }
      .dshwn-input {
        width: 100%; padding: 7px 9px; border-radius: 9px;
        border: 1px solid rgba(127,127,127,0.26);
        background: var(--dsw-alias-bg-panel, #fff); color: inherit;
        font-family: inherit; font-size: 13px; line-height: 19px; resize: vertical;
        transition: border-color .15s ease, box-shadow .15s ease;
      }
      .dshwn-input:focus {
        outline: none; border-color: var(--dsw-alias-brand, #4d8bff);
        box-shadow: 0 0 0 3px rgba(77,139,255,0.14);
      }
      .dshwn-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 7px; }
      .dshwn-spacer { flex: 1 1 auto; }
      .dshwn-btn {
        height: 28px; padding: 0 11px; border-radius: 7px; cursor: pointer;
        border: 1px solid var(--dsw-alias-brand, #4d8bff);
        background: linear-gradient(180deg, rgba(77,139,255,1), rgba(66,124,235,1));
        color: #fff; font-size: 12px; font-weight: 500; font-family: inherit;
        box-shadow: 0 2px 6px rgba(77,139,255,0.24);
        transition: filter .15s ease, transform .15s ease;
      }
      .dshwn-btn:hover:not(:disabled) { filter: brightness(1.07); transform: translateY(-1px); }
      .dshwn-btn:disabled { opacity: .6; cursor: default; }
      .dshwn-btn.is-ghost {
        background: transparent; color: var(--dsw-alias-brand, #4d8bff);
        box-shadow: none; border-color: rgba(127,127,127,0.24);
      }
      .dshwn-btn.is-ghost:hover:not(:disabled) {
        border-color: var(--dsw-alias-brand, #4d8bff);
        background: rgba(77,139,255,0.08);
      }
      .dshwn-select {
        height: 28px; padding: 0 6px; border-radius: 7px;
        border: 1px solid rgba(127,127,127,0.24);
        background: var(--dsw-alias-bg-panel, #fff); color: inherit;
        font-family: inherit; font-size: 11px; cursor: pointer;
      }
    `;

    // 面板宽高按会话存本地，每个会话各自记住拉伸结果。
    const SIZE_KEY = 'dsh-work-notes:panel-size:';

    /** 解析尺寸记录，合法返回 {w,h}，否则 null。 */
    function parseSize(raw) {
      try {
        if (!raw) return null;
        const v = JSON.parse(raw);
        const w = Number(v && v.w);
        const hh = Number(v && v.h);
        // h=0 表示高度自适应，属于合法记录。
        if (w >= 320 && w <= 2000 && (hh === 0 || (hh >= 220 && hh <= 2000))) return { w, h: hh };
      } catch (_) { /* 忽略 */ }
      return null;
    }

    /** 读取指定会话的面板尺寸；无记录时用默认宽度，高度自适应。 */
    function loadSize(sessionId) {
      try {
        return parseSize(localStorage.getItem(SIZE_KEY + (sessionId || '_')))
          || { w: 360, h: 0 };
      } catch (_) { /* 忽略 */ }
      return { w: 360, h: 0 };
    }

    /** 清单小图标，统一线性风格。 */
    function ListIcon() {
      return h('svg', {
        width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round',
      },
        h('path', { d: 'M5 4h8M5 8h8M5 12h8' }),
        h('path', { d: 'M2 4l.8.8L4 3.5M2 8l.8.8L4 7.5M2 12l.8.8L4 11.5' }),
      );
    }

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
      const [size, setSize] = useState(() => loadSize(sessionId));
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
      // 当前已插入输入框的事项；同一条在草稿里还在时不能重复插入。
      const insertedRef = useRef(null);
      // 进行中的写操作数，非 0 时跳过轮询，避免旧快照短暂覆盖新状态。
      const pendingRef = useRef(0);
      // 写操作版本号，用来丢弃发出后已过期的轮询快照。
      const versionRef = useRef(0);
      // 是否有可撤回的复制，用 state 驱动头部“撤回”按钮的启用状态。
      const [canUndo, setCanUndo] = useState(false);
      // 固定的选择器，避免每次渲染都创建新函数。
      const selectDraft = useCallback(function (st) {
        return (st && typeof st.draft === 'string') ? st.draft : '';
      }, []);
      // 订阅输入框草稿：hook 必须每次渲染都调用且顺序固定。
      const liveDraft = (typeof props.useInput === 'function') ? props.useInput(selectDraft) : '';
      draftRef.current = liveDraft || '';

      // 消息发出后草稿会清空，此时自动解除插入锁定，允许再次复制同一条。
      useEffect(() => {
        const cur = insertedRef.current;
        if (cur && !(draftRef.current || '').includes(cur.text)) {
          insertedRef.current = null;
          undoRef.current = null;
          setCanUndo(false);
        }
      }, [liveDraft]);

      /** 打开面板前先量出标签位置，让面板贴在标签下方。 */
      function toggleOpen() {
        if (!open && wrapRef.current) {
          const r = wrapRef.current.getBoundingClientRect();
          const w = Math.max(320, Math.min(size.w, window.innerWidth - 16));
          setAnchor({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) });
        }
        setOpen((v) => !v);
      }

      /** 从四边或四角拖动调整面板大小与位置，松手后保存；只拉横向时高度仍自适应。 */
      function startResize(e, dir) {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const rect = e.currentTarget.parentElement.getBoundingClientRect();
        const hasE = dir.indexOf('e') >= 0;
        const hasW = dir.indexOf('w') >= 0;
        const hasN = dir.indexOf('n') >= 0;
        const hasS = dir.indexOf('s') >= 0;
        let last = { w: Math.round(rect.width), h: (hasN || hasS) ? Math.round(rect.height) : 0 };
        document.body.classList.add('dshwn-resizing');
        function onMove(ev) {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          let w = (hasE || hasW) ? (hasE ? rect.width + dx : rect.width - dx) : rect.width;
          let hh = (hasN || hasS) ? (hasS ? rect.height + dy : rect.height - dy) : rect.height;
          w = Math.max(320, Math.min(w, window.innerWidth - 16));
          hh = Math.max(220, Math.min(hh, window.innerHeight - 16));
          let left = hasW ? rect.left + (rect.width - w) : rect.left;
          let top = hasN ? rect.top + (rect.height - hh) : rect.top;
          left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
          top = Math.max(8, Math.min(top, window.innerHeight - hh - 8));
          last = { w: Math.round(w), h: (hasN || hasS) ? Math.round(hh) : 0 };
          setSize(last);
          setAnchor({ top, left });
        }
        function onUp() {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          document.body.classList.remove('dshwn-resizing');
          try { localStorage.setItem(SIZE_KEY + (sessionId || '_'), JSON.stringify(last)); } catch (_) { /* 忽略 */ }
        }
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }

      /** 从只读路由刷新当前会话的清单；写操作期间跳过，结果过期则丢弃。 */
      const refresh = useCallback(() => {
        if (pendingRef.current > 0) return Promise.resolve();
        const v0 = versionRef.current;
        const q = STATE_ROUTE + '?sessionId=' + encodeURIComponent(sessionId);
        return request(q, { method: 'GET' })
          .then((v) => {
            if (versionRef.current !== v0) return;
            setNotes(Array.isArray(v && v.notes) ? v.notes : []);
            setSaveWarn(v && v.saveError ? String(v.saveError) : '');
          })
          .catch((e) => {
            if (versionRef.current === v0) setErr(String((e && e.message) || e));
          });
      }, [sessionId]);

      // 会话切换或挂载时读一次；打开面板时立即刷新，不必等第一次轮询。
      useEffect(() => { void refresh(); }, [refresh]);
      // 切换会话时载入该会话自己的面板尺寸。
      useEffect(() => { setSize(loadSize(sessionId)); }, [sessionId]);
      useEffect(() => {
        if (open) void refresh();
      }, [open, refresh]);
      // 面板关闭时也保持低频轮询，让右上角徽标随工具写入的待办同步更新。
      useEffect(() => {
        const timer = setInterval(() => { void refresh(); }, 4000);
        return () => clearInterval(timer);
      }, [refresh]);

      /** 向变更路由提交一次操作，成功后用返回的清单更新界面。 */
      const doAction = useCallback((action) => {
        if (busy) return Promise.resolve();
        setBusy(true);
        pendingRef.current += 1;
        return request(MUTATE_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(Object.assign({ sessionId }, action)),
        })
          .then((v) => {
            // 写操作已落地，递增版本号让此前发出的轮询快照失效。
            versionRef.current += 1;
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
          .finally(() => {
            pendingRef.current -= 1;
            setBusy(false);
          });
      }, [busy, sessionId]);

      // 顺序以服务端数组为准（拖拽排序后由 reorder 动作持久化），前端不再重排。
      const totalCount = notes.length;
      const doneCount = notes.filter((n) => !!n.done).length;
      const doingCount = notes.filter((n) => !!n.doing).length;
      const percent = totalCount ? Math.round(doneCount * 100 / totalCount) : 0;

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
        // 同一条还在草稿里时不允许重复插入；消息已发出则自动解锁。
        if (insertedRef.current && insertedRef.current.id === n.id) {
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
        insertedRef.current = { id: n.id, text: n.text };
        setCanUndo(true);
        setErr('');
        setCopiedId(n.id);
        setTimeout(() => setCopiedId((cur) => (cur === n.id ? null : cur)), 1200);
      }

      /** 撤回最近一次复制：用复制前保存的草稿整段恢复输入框。 */
      function undoCopy() {
        if (!undoRef.current) { setErr('没有可撤回的复制'); return; }
        // 消息已发出、草稿不再含插入文本时，只清状态，不恢复旧草稿。
        const cur = insertedRef.current;
        if (cur && !(draftRef.current || '').includes(cur.text)) {
          insertedRef.current = null;
          undoRef.current = null;
          setCanUndo(false);
          setErr('');
          return;
        }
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
              notes: notes.map((n) => ({ text: n.text, done: !!n.done, doing: !!n.doing })),
            }, null, 2),
            mime: 'application/json;charset=utf-8', ext: 'json',
          };
        }
        const lines = notes.map((n, i) => (exportFmt === 'md'
          ? (n.done ? '- [x] ' : (n.doing ? '- [~] ' : '- [ ] ')) + n.text
          : (i + 1) + '. ' + (n.done ? '[已完成] ' : (n.doing ? '[处理中] ' : '')) + n.text));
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
            .map((x) => ({ text: x.text.trim(), done: x.done === true, doing: x.doing === true }));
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

      return h('div', { className: 'dshwn-wrap', ref: wrapRef },
        h('style', null, CSS),
        h('div', {
          className: 'dshwn-chip' + (open ? ' is-open' : ''),
          onClick: toggleOpen,
          title: '本对话的待办清单',
        },
          h('span', { className: 'dshwn-chip-icon' }, h(ListIcon)),
          h('span', null, '待办'),
          // 徽章显示进度：已完成数 / 总数，全部完成时转绿。
          h('span', { className: 'dshwn-badge' + (totalCount > 0 && doneCount === totalCount ? ' is-all-done' : '') },
            doneCount + '/' + totalCount),
        ),
        open ? h('div', {
          className: 'dshwn-panel',
          style: Object.assign({
            top: anchor.top, left: anchor.left,
            width: Math.max(320, Math.min(size.w, window.innerWidth - 16)),
          }, size.h ? { height: size.h, maxHeight: 'none' } : { maxHeight: '72vh' }),
        },
          h('div', { className: 'dshwn-head' },
            h('span', { className: 'dshwn-title' },
              h('span', { className: 'dshwn-title-dot' }),
              h('span', { className: 'dshwn-title-text' },
                sessionTitle ? (sessionTitle + ' · 待办事项') : '本对话待办'),
              doingCount > 0 ? h('span', { className: 'dshwn-doing-pill' }, '处理中 ' + doingCount) : null,
            ),
            h('div', { className: 'dshwn-head-actions' },
              h('button', {
                type: 'button',
                className: 'dshwn-icon-btn' + (canUndo ? ' is-accent' : ''),
                title: '撤回刚才复制进输入框的文字',
                disabled: !canUndo,
                onClick: undoCopy,
              }, '↶ 撤回'),
              h('button', {
                type: 'button', className: 'dshwn-icon-btn', title: '收起',
                onClick: () => setOpen(false),
              }, '×'),
            ),
          ),
          h('div', { className: 'dshwn-progress' },
            h('div', { className: 'dshwn-progress-fill', style: { width: percent + '%' } })),
          h('div', { className: 'dshwn-body' },
            notes.length === 0
              ? h('div', { className: 'dshwn-empty' },
                  h('div', { className: 'dshwn-empty-icon' }, '☑'),
                  h('div', null, '本对话还没有待办，下面添加一条吧'))
              : h(Fragment, null,
                  // 有已完成项时显示折叠开关，默认收起已完成。
                  doneCount > 0
                    ? h('button', {
                        type: 'button', className: 'dshwn-toggle',
                        onClick: () => setShowDone((v) => !v),
                      }, showDone ? '▾ 已完成 ' + doneCount + ' 项（点击收起）' : '▸ 已完成 ' + doneCount + ' 项（点击展开）')
                    : null,
                  // 折叠时跳过已完成项；序号沿用完整数组下标，保持真实顺序。
                  notes.map((n, i) => {
                    if (!showDone && n.done) return null;
                    // 编辑态的条目不参与拖拽。
                    const isEditing = editing && editing.id === n.id;
                    const inserted = !!(insertedRef.current && insertedRef.current.id === n.id);
                    const rowClass = 'dshwn-row'
                      + (isEditing ? ' is-editing' : '')
                      + (n.done ? ' is-done' : '')
                      + (n.doing ? ' is-doing' : '')
                      + (dragId === n.id ? ' is-dragging' : '')
                      + (dragOverId === n.id && dragId !== n.id ? ' is-drag-over' : '');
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
                    return h('div', Object.assign({ key: n.id, className: rowClass }, dragProps),
                      isEditing ? null : h('span', { className: 'dshwn-seq' }, String(i + 1)),
                      isEditing
                        ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' } },
                            h('textarea', {
                              className: 'dshwn-input', style: { minHeight: '64px' },
                              value: editing.text,
                              onChange: (e) => setEditing(Object.assign({}, editing, { text: e.target.value })),
                              onKeyDown: (e) => {
                                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
                                if (e.key === 'Escape') setEditing(null);
                              },
                            }),
                            h('div', { className: 'dshwn-edit-actions' },
                              h('button', { type: 'button', className: 'dshwn-btn', onClick: saveEdit }, '保存'),
                              h('button', {
                                type: 'button', className: 'dshwn-btn is-ghost',
                                onClick: () => setEditing(null),
                              }, '取消'),
                            ),
                          )
                        : h(Fragment, null,
                            h('span', { className: 'dshwn-handle', title: '按住拖动排序' }, '⠿'),
                            h('input', {
                              type: 'checkbox', className: 'dshwn-check', checked: !!n.done,
                              onChange: () => doAction({ action: 'done', id: n.id, done: !n.done }),
                            }),
                            h('span', { className: 'dshwn-text' + (n.done ? ' is-done' : '') }, n.text),
                            h('button', {
                              className: 'dshwn-act is-doing' + (n.doing ? ' is-active' : ''),
                              title: n.doing ? '取消正在处理' : '标记正在处理',
                              onClick: () => doAction({ action: 'doing', id: n.id }),
                            }, n.doing ? '◉' : '◎'),
                            h('button', {
                              className: 'dshwn-act is-copy',
                              title: inserted ? '已复制，撤回后可再次复制' : '复制到会话输入框',
                              disabled: inserted,
                              onClick: () => copyToInput(n),
                            }, (copiedId === n.id || inserted) ? '✓' : '⧉'),
                            h('button', {
                              className: 'dshwn-act is-edit', title: '编辑',
                              onClick: () => setEditing({ id: n.id, text: n.text }),
                            }, '✎'),
                            h('button', {
                              className: 'dshwn-act is-del', title: '删除',
                              onClick: () => doAction({ action: 'remove', id: n.id }),
                            }, '✕'),
                          ),
                    );
                  }),
                ),
          ),
          err ? h('div', { className: 'dshwn-err' }, err) : null,
          saveWarn ? h('div', { className: 'dshwn-err' }, saveWarn) : null,
          h('form', { className: 'dshwn-form', onSubmit: submitAdd },
            h('textarea', {
              className: 'dshwn-input', style: { minHeight: '72px' },
              value: text, placeholder: '接下来要做的事…（Enter 添加，Shift+Enter 换行）',
              onChange: (e) => setText(e.target.value),
              onKeyDown: (e) => {
                // 回车直接添加；Shift+回车换行；输入法组合期间不拦截。
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                  e.preventDefault();
                  submitAdd();
                }
              },
            }),
            h('div', { className: 'dshwn-bar' },
              // 按钮不随 busy 变化，避免点状态标记时闪烁；防重入由 doAction 保证。
              h('button', { type: 'submit', className: 'dshwn-btn' }, '添加'),
              text ? h('button', {
                type: 'button', className: 'dshwn-btn is-ghost',
                title: '清空输入框', onClick: () => setText(''),
              }, '清空输入') : null,
              h('span', { className: 'dshwn-spacer' }),
              h('select', {
                className: 'dshwn-select', value: exportFmt, title: '导出格式',
                onChange: (e) => setExportFmt(e.target.value),
              },
                h('option', { value: 'json' }, 'JSON'),
                h('option', { value: 'txt' }, '文本'),
                h('option', { value: 'md' }, 'Markdown'),
              ),
              h('button', { type: 'button', className: 'dshwn-btn is-ghost', onClick: exportNotes }, '导出'),
              h('button', { type: 'button', className: 'dshwn-btn is-ghost', onClick: () => fileRef.current && fileRef.current.click() }, '导入'),
              h('button', {
                type: 'button', className: 'dshwn-btn is-ghost',
                onClick: () => doAction({ action: 'clear' }),
              }, '清空'),
            ),
            h('input', {
              ref: fileRef, type: 'file',
              accept: '.json,application/json',
              style: { display: 'none' }, onChange: importNotes,
            }),
          ),
          ...['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map((dir) =>
            h('div', {
              key: dir,
              className: 'dshwn-resizer is-' + dir,
              title: '拖动调整面板大小',
              onMouseDown: (e) => startResize(e, dir),
            })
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
