/**
 * dsh-work-notes —— 宿主半边。
 *
 * 待办/备注按会话隔离：每条待办属于创建它的对话，只在该对话显示。
 * 单一数据源 applyAction：AI 工具与 GUI 面板的增删改都走它，
 * 保证两边看到的永远是同一份数据。
 *
 * 持久化放在 DSH 配置目录（<DSH_HOME>/storages/dsh-work-notes/notes.json），
 * 不写进插件包目录：包目录升级会被替换，node_modules 下还可能只读。
 * 刷新页面、重启应用后数据仍在。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 配置目录：优先用 DSH_HOME，否则用户主目录下的 .dsh。 */
function dshHome() {
  const fromEnv = process.env.DSH_HOME;
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv;
  return join(homedir(), '.dsh');
}
const STORAGE_DIR = join(dshHome(), 'storages', 'dsh-work-notes');
const NOTES_FILE = join(STORAGE_DIR, 'notes.json');

export const name = 'dsh-work-notes';
export const inject = ['tools', 'webServer', 'connection'];

export const STATE_ROUTE = '/__dsh-work-notes/state';
export const MUTATE_ROUTE = '/__dsh-work-notes/mutate';

/* ------------------------------------------------------------------ *
 * 模块状态：清单是扁平条目数组，每条用 sessionId 标记所属会话。
 * ------------------------------------------------------------------ */
let notes = [];
// 最近一次写盘的错误；空串表示写盘正常。随状态一并回传，让界面能提示用户。
let saveError = '';

/** 生成一个条目 id。 */
function newId() {
  return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** 规范化会话 id：非字符串一律归一为空串。 */
function normalizeSessionId(v) {
  return typeof v === 'string' ? v : '';
}

/** 读取文件并规范化每条记录，损坏文件则从空清单开始。 */
function adopt(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && Array.isArray(parsed.notes)) {
      notes = parsed.notes
        .filter((n) => n && typeof n === 'object')
        .map((n) => ({
          id: typeof n.id === 'string' && n.id ? n.id : newId(),
          sessionId: normalizeSessionId(n.sessionId),
          text: typeof n.text === 'string' ? n.text : '',
          done: n.done === true,
          // 正在处理与已完成互斥，旧数据没有该字段时按未完成处理。
          doing: n.doing === true && n.done !== true,
          createdAt: Number.isFinite(n.createdAt) ? n.createdAt : 0,
          updatedAt: Number.isFinite(n.updatedAt) ? n.updatedAt : 0,
        }))
        .filter((n) => n.text !== '');
    }
  } catch {
    notes = [];
  }
}

function loadNotes() {
  saveError = '';
  try {
    adopt(readFileSync(NOTES_FILE, 'utf8'));
  } catch {
    notes = [];
  }
}

/** 同步写盘：把结果记进 saveError，不再静默吞掉失败。 */
function saveNotes() {
  try {
    mkdirSync(STORAGE_DIR, { recursive: true });
    writeFileSync(NOTES_FILE, JSON.stringify({ version: 2, notes }), 'utf8');
    saveError = '';
  } catch (err) {
    const reason = (err && err.message) ? err.message : String(err);
    saveError = '写盘失败：改动只在内存中，刷新或重启会丢失（' + reason + '）';
  }
}

/** 删除会话时，清掉该会话名下的所有待办并落盘，避免留下孤儿数据。 */
function removeSessionNotes(sessionId) {
  const sid = normalizeSessionId(sessionId);
  const before = notes.length;
  notes = notes.filter((n) => n.sessionId !== sid);
  if (notes.length !== before) saveNotes();
}

/** 取某个会话的只读快照（深拷贝，防止外部改动内部数组）。 */
function snapshot(sessionId) {
  const sid = normalizeSessionId(sessionId);
  return { notes: notes.filter((n) => n.sessionId === sid).map((n) => ({ ...n })), saveError };
}

/** 把某个会话的清单排成人类可读文本，作为工具返回内容。 */
function formatList(sessionId) {
  const sid = normalizeSessionId(sessionId);
  const list = notes.filter((n) => n.sessionId === sid);
  if (list.length === 0) {
    return '本对话的清单是空的。用 add 记下接下来要做的工作。' + (saveError ? '\n⚠ ' + saveError : '');
  }
  const lines = [];
  for (const n of list) {
    // [x] 已完成、[~] 正在处理、[ ] 待处理。
    const mark = n.done ? '[x]' : (n.doing ? '[~]' : '[ ]');
    lines.push(`${mark} ${n.text}  (id: ${n.id})`);
  }
  const open = list.filter((n) => !n.done).length;
  const doing = list.filter((n) => n.doing).length;
  lines.push(`—— 本对话共 ${list.length} 条，未完成 ${open} 条，正在处理 ${doing} 条。`);
  if (saveError) lines.push('⚠ ' + saveError);
  return lines.join('\n');
}

/* ------------------------------------------------------------------ *
 * 单一数据源：工具与 GUI 的所有变更都走这里。
 * ------------------------------------------------------------------ */
function applyAction(action) {
  const a = action && typeof action === 'object' ? action : {};
  const sid = normalizeSessionId(a.sessionId);
  const now = Date.now();
  let message = '';
  switch (a.action) {
    case 'add': {
      const text = typeof a.text === 'string' ? a.text.trim() : '';
      if (!text) return { ok: false, text: '备注内容不能为空' };
      // 同一会话内拒绝完全相同的待办，防手滑重复录入。
      if (notes.some((n) => n.sessionId === sid && n.text === text)) {
        return { ok: false, text: '本对话已经有相同的待办了', ...snapshot(sid) };
      }
      notes.push({ id: newId(), sessionId: sid, text, done: false, doing: false, createdAt: now, updatedAt: now });
      message = `已记下：${text}`;
      saveNotes();
      break;
    }
    case 'doing': {
      // 标记「正在处理」，再点一次取消；与已完成互斥。
      const target = notes.find((n) => n.id === a.id && n.sessionId === sid);
      if (!target) return { ok: false, text: '没找到该条目' };
      target.doing = typeof a.doing === 'boolean' ? a.doing : !target.doing;
      if (target.doing) target.done = false;
      target.updatedAt = now;
      message = target.doing ? '已标记正在处理' : '已取消正在处理';
      saveNotes();
      break;
    }
    case 'done': {
      const target = notes.find((n) => n.id === a.id && n.sessionId === sid);
      if (!target) return { ok: false, text: '没找到该条目' };
      target.done = typeof a.done === 'boolean' ? a.done : !target.done;
      if (target.done) target.doing = false;
      target.updatedAt = now;
      message = target.done ? '已标记完成' : '已恢复未完成';
      saveNotes();
      break;
    }
    case 'edit': {
      const target = notes.find((n) => n.id === a.id && n.sessionId === sid);
      if (!target) return { ok: false, text: '没找到该条目' };
      const text = typeof a.text === 'string' ? a.text.trim() : '';
      if (!text) return { ok: false, text: '备注内容不能为空' };
      target.text = text;
      target.updatedAt = now;
      message = '已修改';
      saveNotes();
      break;
    }
    case 'remove': {
      const i = notes.findIndex((n) => n.id === a.id && n.sessionId === sid);
      if (i < 0) return { ok: false, text: '没找到该条目' };
      notes.splice(i, 1);
      message = '已删除';
      saveNotes();
      break;
    }
    case 'clear': {
      const before = notes.length;
      notes = notes.filter((n) => n.sessionId !== sid);
      message = notes.length !== before ? '已清空本对话清单' : '本对话清单已是空的';
      if (notes.length !== before) saveNotes();
      break;
    }
    case 'doneAll': {
      // 一键把本会话所有未完成项标记为完成。
      let changed = 0;
      for (const n of notes) {
        if (n.sessionId === sid && !n.done) { n.done = true; n.doing = false; n.updatedAt = now; changed += 1; }
      }
      message = changed ? `已标记完成 ${changed} 条` : '没有未完成的待办';
      if (changed) saveNotes();
      break;
    }
    case 'clearDone': {
      // 一键清掉本会话所有已完成项。
      const before = notes.length;
      notes = notes.filter((n) => !(n.sessionId === sid && n.done));
      const removed = before - notes.length;
      message = removed ? `已清空 ${removed} 条已完成` : '没有已完成的待办';
      if (removed) saveNotes();
      break;
    }
    case 'reorder': {
      // 按传入的 id 顺序重排本会话的待办；不在 ids 里的保持原序追加在后面。
      const order = Array.isArray(a.ids) ? a.ids : [];
      const pos = new Map();
      order.forEach((id, i) => { if (typeof id === 'string' && !pos.has(id)) pos.set(id, i); });
      const scoped = notes.filter((n) => n.sessionId === sid);
      const ordered = scoped.slice().sort((x, y) => {
        const px = pos.has(x.id) ? pos.get(x.id) : Number.MAX_SAFE_INTEGER;
        const py = pos.has(y.id) ? pos.get(y.id) : Number.MAX_SAFE_INTEGER;
        return px - py;
      });
      notes = notes.filter((n) => n.sessionId !== sid).concat(ordered);
      message = '已调整顺序';
      saveNotes();
      break;
    }
    case 'import': {
      // 批量导入：把传入的待办追加到当前会话，保留完成状态。
      const incoming = Array.isArray(a.notes) ? a.notes : [];
      let added = 0;
      for (const item of incoming) {
        const text = item && typeof item.text === 'string' ? item.text.trim() : '';
        if (!text) continue;
        notes.push({
          id: newId(), sessionId: sid, text,
          done: item.done === true,
          doing: item.doing === true && item.done !== true,
          createdAt: now, updatedAt: now,
        });
        added += 1;
      }
      message = `已导入 ${added} 条`;
      if (added > 0) saveNotes();
      break;
    }
    case 'list':
    default:
      message = formatList(sid);
      break;
  }
  return { ok: true, text: message, ...snapshot(sid) };
}

/* ------------------------------------------------------------------ *
 * HTTP 工具函数
 * ------------------------------------------------------------------ */
function writeJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

/** 读取 POST 请求体，带回退，避免异常请求打挂宿主。 */
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) {
        try { req.destroy(); } catch { /* 忽略 */ }
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', () => resolve(''));
  });
}

/* ------------------------------------------------------------------ *
 * 插件入口
 * ------------------------------------------------------------------ */
export function apply(ctx) {
  loadNotes();

  // 会话被删除/移出时，自动清掉它的待办，随插件卸载一起取消订阅。
  ctx.effect(() => ctx.on('api-session/removed', (sessionId) => {
    removeSessionNotes(sessionId);
  }), 'dsh-work-notes: 删除会话时清理待办');

  // AI 工具：会话里用自然语言记录/查看/完成/删除待办。
  ctx.effect(() => ctx.tools.register({
    name: 'work_notes',
    description:
      '记录与查看「接下来要做的工作/备注」。待办按对话隔离，只能看到当前对话的清单。' +
      '用户说「记下/待办/记住要做 X」用 add；想看清单用 list；正在处理用 doing；做完用 done；删掉用 remove；清空用 clear；调顺序用 reorder；全部完成用 doneAll；清空已用 clearDone。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'add', 'doing', 'done', 'edit', 'remove', 'clear', 'reorder', 'doneAll', 'clearDone'],
          description: '操作：list 查看 / add 新增 / doing 正在处理 / done 完成 / edit 修改 / remove 删除 / clear 清空本对话 / reorder 调整顺序 / doneAll 全部完成 / clearDone 清空已完成',
        },
        text: { type: 'string', description: '备注内容。add/edit 时必填' },
        id: { type: 'string', description: '条目 id。doing/done/edit/remove 时必填，可从 list 结果里取' },
        doing: { type: 'boolean', description: 'doing 操作时设为 true/false；不填则切换当前状态' },
        done: { type: 'boolean', description: 'done 操作时设为 true/false；不填则切换当前状态' },
        ids: { type: 'array', items: { type: 'string' }, description: 'reorder 时的新顺序（条目 id 数组）' },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          notes: { type: 'array', items: { type: 'object' } },
        },
      },
      render(args, value) {
        const v = value && typeof value === 'object' ? value : {};
        return [{ type: 'text', text: typeof v.text === 'string' ? v.text : JSON.stringify(v) }];
      },
    },
    async execute(args, exec) {
      const input = args && typeof args === 'object' ? args : {};
      // 会话 id 取自工具执行上下文，前端无法伪造。
      const sessionId = exec && exec.agent && exec.agent.id ? String(exec.agent.id) : '';
      return applyAction(Object.assign({}, input, { sessionId }));
    },
  }), 'dsh-work-notes: work_notes 工具');

  // 只读状态路由：GUI 面板轮询读取当前会话的清单。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATE_ROUTE,
    handler: (req, res) => {
      try {
        const rejection = ctx.connection?.requestRejection?.(req);
        if (rejection !== undefined && rejection !== null) {
          writeJson(res, 403, { ok: false, error: 'forbidden' });
          return;
        }
        if (req.method !== 'GET') {
          writeJson(res, 405, { ok: false, error: 'method not allowed' });
          return;
        }
        let sid = '';
        try { sid = new URL(req.url, 'http://localhost').searchParams.get('sessionId') || ''; } catch { /* 忽略 */ }
        writeJson(res, 200, { ok: true, value: snapshot(sid) });
      } catch (error) {
        try { writeJson(res, 500, { ok: false, error: String(error?.message ?? error) }); } catch { /* 忽略 */ }
      }
    },
  }), 'dsh-work-notes: 状态路由');

  // 变更路由：GUI 面板增删改，与工具共用 applyAction。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: MUTATE_ROUTE,
    handler: async (req, res) => {
      try {
        const rejection = ctx.connection?.requestRejection?.(req);
        if (rejection !== undefined && rejection !== null) {
          writeJson(res, 403, { ok: false, error: 'forbidden' });
          return;
        }
        if (req.method !== 'POST') {
          writeJson(res, 405, { ok: false, error: 'method not allowed' });
          return;
        }
        const raw = await readBody(req);
        let action = null;
        try { action = JSON.parse(raw); } catch {
          writeJson(res, 400, { ok: false, error: 'bad json' });
          return;
        }
        const result = applyAction(action);
        // 信封的 ok 只表示请求处理成功；业务成败放在 value.ok 里，由前端判断。
        writeJson(res, 200, { ok: true, value: result });
      } catch (error) {
        try { writeJson(res, 500, { ok: false, error: String(error?.message ?? error) }); } catch { /* 忽略 */ }
      }
    },
  }), 'dsh-work-notes: 变更路由');

  return () => {
    // 写盘已改为同步，无需清理定时器。
  };
}
