/** Native runtime switches shared by the direct CLI and resident administration. */
import type { BrainEngine } from './engine.ts';
import { loadConfig, loadConfigFileOnly, saveConfig, type GBrainConfig } from './config.ts';
import { CHRONICLE_ACK_KEY, autoChronicleSetting, validateChronicleConfigValue } from './chronicle/config.ts';
import { opError } from './ops/contract.ts';
import { resolveBrainId } from './brain-resolver.ts';
import { getCliOptions } from './cli-options.ts';

export const RUNTIME_SETTING_KEYS = ['embedding_disabled', 'facts.extraction_enabled', 'auto_chronicle', 'search.expansion', 'search.crag_escalation'] as const;
export type RuntimeSettingKey = typeof RUNTIME_SETTING_KEYS[number];
export function isRuntimeSettingKey(key: unknown): key is RuntimeSettingKey {
  return typeof key === 'string' && (RUNTIME_SETTING_KEYS as readonly string[]).includes(key);
}

export function runtimeSettingsHostPlane(): boolean {
  try { return resolveBrainId(getCliOptions().brain ?? null) === 'host'; }
  catch { return false; }
}

export async function readRuntimeSetting(engine: BrainEngine, key: RuntimeSettingKey, hostPlane = true): Promise<{ value: string | null; note: string }> {
  const db = await engine.getConfig(key);
  if (key !== 'embedding_disabled') return { value: db, note: 'db plane' };
  const file = hostPlane ? loadConfig()?.embedding_disabled : undefined;
  if (file === undefined && db === null) return { value: null, note: 'effective value (file: unset, db: unset)' };
  const value = String(file === true || db === 'true');
  const planes = `file: ${file === undefined ? 'unset' : String(file)}, db: ${db ?? 'unset'}`;
  const agree = db === null || file === undefined || String(file === true) === db;
  return { value, note: agree
    ? `effective value (${planes}); either plane's true turns embedding off`
    : `planes disagree (${planes}); embedding stays off while either says true. Re-sync: gbrain config set ${key} <true|false>` };
}

/** Preserve the setter's native planes and chronicle acknowledgement. Never exit the owner process. */
export async function writeRuntimeSetting(engine: BrainEngine, key: RuntimeSettingKey, raw: string,
  hostPlane = true, residentConfig?: GBrainConfig): Promise<string[]> {
  const value = key === 'embedding_disabled' ? raw.trim().toLowerCase() : raw;
  const invalid = key === 'embedding_disabled' && value !== 'true' && value !== 'false'
    ? `${key} must be true or false. Nothing was written.`
    : key === 'auto_chronicle' ? validateChronicleConfigValue(key, value) : null;
  if (invalid) throw opError('invalid_params', invalid, `Run gbrain config set ${key} true or false.`);
  const cfg = key === 'embedding_disabled' && hostPlane ? loadConfigFileOnly() : null;
  if (cfg) {
    if (value === 'true') cfg.embedding_disabled = true;
    else delete cfg.embedding_disabled;
    saveConfig(cfg);
    // The running owner and its consumer share this config object.
    if (residentConfig) {
      if (value === 'true') residentConfig.embedding_disabled = true;
      else delete residentConfig.embedding_disabled;
    }
  }
  try { await engine.setConfig(key, value); }
  catch {
    throw opError('unavailable', `The database setting write failed${cfg ? ' after writing its file mirror' : ''}.`,
      `Read gbrain config get ${key} before retrying; the write may be incomplete.`);
  }
  const messages = [`Set ${key} = ${value}${key === 'embedding_disabled' ? ` (${hostPlane ? 'file + db planes' : 'db plane only — mounted brain'})` : ''}`];
  if (key === 'auto_chronicle') {
    try { await engine.setConfig(CHRONICLE_ACK_KEY, new Date().toISOString()); } catch { /* native best-effort acknowledgement */ }
    messages.unshift(autoChronicleSetting(value) === 'on'
      ? 'Automatic event extraction is on: each eligible new or changed meeting, conversation or calendar page gets one paid chat call, bounded by chronicle.job_budget_usd per page and chronicle.auto_daily_limit per day.\nTo turn it off: gbrain config set auto_chronicle false'
      : 'Automatic event extraction is off. To extract history on request (paid; ask the user first): gbrain chronicle-backfill --dry-run');
  }
  return messages;
}
