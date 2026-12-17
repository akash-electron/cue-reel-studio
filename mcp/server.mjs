// Cue MCP server (stdio). Talks to the app's local API on 127.0.0.1 with the token file.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { spawn } from 'child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const BASE = 'http://127.0.0.1:47821';
const token = () => fs.readFileSync(path.join(ROOT, 'data', 'token'), 'utf8').trim();

async function call(method, p, body, retry = true) {
  try {
    const r = await fetch(BASE + p, { method, headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return await r.json();
  } catch (e) {
    if (!retry) throw new Error('Cue app is not running / failed to start');
    spawn('open', [path.join(ROOT, 'Cue.app'), '--args', '--hidden'], { detached: true, stdio: 'ignore' }).unref(); // auto-start the app
    for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 1000)); try { await fetch(BASE + '/api/ping', { headers: { Authorization: 'Bearer ' + token() } }); break; } catch {} }
    return call(method, p, body, false);
  }
}
const short = j => ({ id: j.id, project: j.project, day: j.day, title: j.title, status: j.status, progress: j.progress, attempts: j.attempts, approved: !!j.approved, error: j.error || undefined });
const txt = o => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o, null, 1) }] });

const s = new McpServer({ name: 'cue', version: '1.0.0' });
s.tool('submit_script', 'Queue a reel script (or a carousel: JSON with "kind":"carousel" and "slides") in Cue. script = reel-machine JSON (string) or plain text lines (one line = one scene). The app makes the draft in the background and notifies; it never posts anywhere.',
  { project: z.string().optional().describe('project name or id, default "dev_electron"'), script: z.string(), cta: z.boolean().optional().describe('add the "Comment KEYWORD" end card (default: app setting)'), keyword: z.string().optional(), test: z.boolean().optional().describe('true = test run: output goes to tests/, never drafts, queue or tracker') },
  async ({ project, script, test, cta, keyword }) => { const r = await call('POST', '/api/jobs', { project: project || 'dev_electron', script, test: !!test, cta, keyword }); return txt(r.id ? short(r) : r); });
s.tool('list_jobs', 'List jobs (optionally for one project)', { project: z.string().optional() },
  async ({ project }) => { const r = await call('GET', '/api/state'); return txt((r.jobs || []).filter(j => !project || j.project === project).map(short)); });
s.tool('job_status', 'Detailed status + step list of one job', { id: z.string() },
  async ({ id }) => { const r = await call('GET', '/api/state'); const j = (r.jobs || []).find(x => x.id === id); return txt(j ? { ...short(j), steps: j.steps, log: (j.log || []).slice(-8) } : 'job not found'); });
for (const a of ['pause', 'resume', 'stop']) s.tool(a + '_job', `${a} a job`, { id: z.string() }, async ({ id }) => { const r = await call('POST', `/api/jobs/${id}/${a}`); return txt(r.id ? short(r) : r); });
await s.connect(new StdioServerTransport());
