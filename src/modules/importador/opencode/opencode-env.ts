const OPENCODE_ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TMPDIR',
  'TMP',
  'TEMP',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'TERM',
  'NO_COLOR',
  'COLORTERM',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
] as const;

/**
 * Minimal environment for the managed OpenCode process. Backend secrets and
 * application configuration must not be inherited by the child process.
 */
export function buildOpenCodeEnv(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of OPENCODE_ENV_ALLOWLIST) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}
