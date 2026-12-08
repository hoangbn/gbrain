/** Route the supported runtime settings through the authenticated resident owner. */
import { loadConfig, isThinClient } from '../core/config.ts';
import { resolveBrainId } from '../core/brain-resolver.ts';
import { getCliOptions } from '../core/cli-options.ts';
import { loadMounts } from '../core/brain-registry.ts';
import { maybeDelegateLocalAdministration, persistenceConfigForBrain } from '../core/persistence/local-client.ts';
import { isRuntimeSettingKey } from '../core/runtime-settings.ts';
import { setCliExitVerdict } from '../core/cli-force-exit.ts';
import { opError } from '../core/ops/contract.ts';
import { reportPersistenceCliError } from './persistence-delegate.ts';

export async function maybeDelegateRuntimeConfig(args: string[]): Promise<boolean> {
  const [action, key, value, ...rest] = args.filter(arg => arg !== '--raw');
  if (!isRuntimeSettingKey(key) || action !== 'get' && action !== 'set') return false;
  if (rest.length || action === 'get' && value !== undefined || action === 'set' && value === undefined) return false;
  try {
    const brainId = resolveBrainId(getCliOptions().brain);
    const config = persistenceConfigForBrain(loadConfig(), brainId, brainId === 'host' ? [] : loadMounts());
    if (!config || isThinClient(config)) return false;
    const delegated = await maybeDelegateLocalAdministration(`runtime_config_${action}`, { key, ...(action === 'set' ? { value } : {}) },
      config, { timeoutMs: getCliOptions().timeoutMs ?? undefined });
    if (!delegated.handled) return false;
    const result = delegated.result as { value?: unknown; note?: unknown; messages?: unknown };
    if (action === 'get') {
      if (result.value === null) {
        console.error(`Config key not found: ${key}`);
        setCliExitVerdict(1);
      } else if (typeof result.value === 'string' && typeof result.note === 'string') {
        console.log(result.value);
        console.error(`[config] source: ${result.note}`);
      } else throw opError('unavailable', 'The resident owner returned an invalid config read.', 'Upgrade the CLI and owner to the same release.');
    } else if (Array.isArray(result.messages) && result.messages.every(message => typeof message === 'string')) {
      for (const message of result.messages) console.log(message);
    } else throw opError('unavailable', 'The resident owner returned an invalid config write receipt.', `Read gbrain config get ${key} before retrying.`);
    return true;
  } catch (error) {
    if (!await reportPersistenceCliError(error, false)) throw error;
    return true;
  }
}
