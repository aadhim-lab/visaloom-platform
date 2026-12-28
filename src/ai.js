import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';
import { one, q } from './db.js';
import { iso } from './rules.js';

let client;
const api = () => (client ||= new Anthropic({ timeout: 120_000, maxRetries: 1 }));

/** Counts one call against the daily cap. The cap protects a public demo from runaway cost. */
export async function spend() {
  const day = iso(Date.now());
  await q('INSERT INTO ai_usage (day, calls) VALUES (?,1) ON DUPLICATE KEY UPDATE calls=calls+1', [day]);
  if ((await one('SELECT calls FROM ai_usage WHERE day=?', [day])).calls > config.aiDailyLimit) throw new Error('Daily AI limit reached');
}
async function ask(params) {
  await spend();
  const r = await api().beta.messages.create({
    model: config.model, max_tokens: 16000, output_config: { effort: 'medium' }, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', ...params,
  });
  if (!['end_turn', 'tool_use'].includes(r.stop_reason)) throw new Error(`Claude stopped early: ${r.stop_reason}`);
  return r;
}
const textOf = r => r.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();

/** Tool loop. Each tool checks permissions itself, so the model can never do more than the signed-in person. */
export async function runTools({ system, messages, tools, maxTurns = 8 }) {
  const defs = tools.map(({ name, description, properties = {}, required = Object.keys(properties) }) => ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } }));
  const log = [...messages];
  for (let i = 0; i < maxTurns; i++) {
    const r = await ask({ system, messages: log, tools: defs });
    if (r.stop_reason !== 'tool_use') return textOf(r);
    log.push({ role: 'assistant', content: r.content });
    const content = [];
    for (const call of r.content.filter(b => b.type === 'tool_use')) {
      let out, is_error = false;
      try {
        const t = tools.find(x => x.name === call.name);
        if (!t) throw new Error('No such tool');
        out = JSON.stringify(await t.run(call.input || {}));
      } catch (e) { out = e.message; is_error = true; }
      content.push({ type: 'tool_result', tool_use_id: call.id, content: out, is_error });
    }
    log.push({ role: 'user', content });
  }
  throw new Error('The agent took too many steps');
}
export async function writeText(system, prompt) {
  return textOf(await ask({ system, messages: [{ role: 'user', content: prompt }] }));
}
export async function readJson(system, content, keys) {
  const schema = { type: 'object', properties: Object.fromEntries(Object.entries(keys).map(([k, d]) => [k, { type: 'string', description: d }])), required: Object.keys(keys), additionalProperties: false };
  const r = await ask({ system, messages: [{ role: 'user', content }], output_config: { effort: 'medium', format: { type: 'json_schema', schema } } });
  const v = JSON.parse(textOf(r));
  for (const k of Object.keys(keys)) if (typeof v[k] !== 'string') throw new Error('Unexpected reply');
  return v;
}
