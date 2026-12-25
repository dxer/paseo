import { stripLinuxDesktopRuntimeEnv } from "./paseo-env.js";

// Daemon configuration inputs. General provider credentials and executable/runtime
// controls remain available to managed launches and their agent processes.
export const DAEMON_SETTING_ENV_KEYS = [
  "MCP_DEBUG",
  "PASEO_ALLOWED_HOSTS",
  "PASEO_APP_BASE_URL",
  "PASEO_CORS_ORIGINS",
  "PASEO_GIT_CONCURRENCY",
  "PASEO_GIT_MAX_PROCESSES_PER_SECOND",
  "PASEO_GIT_MAX_PROCESS_CONCURRENCY",
  "PASEO_HOSTNAMES",
  "PASEO_LISTEN",
  "PASEO_LOG",
  "PASEO_LOG_CONSOLE_FORMAT",
  "PASEO_LOG_CONSOLE_LEVEL",
  "PASEO_LOG_FILE_LEVEL",
  "PASEO_LOG_FILE_PATH",
  "PASEO_LOG_FILE_ROTATE_COUNT",
  "PASEO_LOG_FILE_ROTATE_SIZE",
  "PASEO_LOG_FORMAT",
  "PASEO_LOG_LEVEL",
  "PASEO_LOG_ROTATE_COUNT",
  "PASEO_LOG_ROTATE_SIZE",
  "PASEO_PASSWORD",
  "PASEO_PLUGIN_REGISTRY",
  "PASEO_RELAY_ENABLED",
  "PASEO_RELAY_ENDPOINT",
  "PASEO_RELAY_PUBLIC_ENDPOINT",
  "PASEO_RELAY_PUBLIC_USE_TLS",
  "PASEO_RELAY_USE_TLS",
  // COMPAT(serviceProxyRemoved): added in v0.19.0, remove after 2027-06-01.
  // Kept here so startup deprecation checks can detect and warn on legacy env vars.
  "PASEO_SERVICE_PROXY_ENABLED",
  "PASEO_SERVICE_PROXY_LISTEN",
  "PASEO_SERVICE_PROXY_PUBLIC_BASE_URL",
  "PASEO_TRUSTED_PROXIES",
  "PASEO_WEB_UI_DIST_DIR",
  "PASEO_WEB_UI_ENABLED",
  "PORT",
] as const;

const CONFIG_CONTEXT_ENV_KEYS = [
  "PASEO_NODE_ENV",
  "PASEO_DESKTOP_MANAGED",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
] as const;

export function configurationEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    [...DAEMON_SETTING_ENV_KEYS, ...CONFIG_CONTEXT_ENV_KEYS].map((key) => [key, env[key]]),
  );
}

export function daemonLaunchEnvironment(input: {
  env: NodeJS.ProcessEnv;
  home: string;
  mode: "managed" | "deployment";
  desktopManaged?: boolean;
  platform?: NodeJS.Platform;
}): NodeJS.ProcessEnv {
  const env = { ...input.env };
  if (input.mode === "managed") {
    for (const key of DAEMON_SETTING_ENV_KEYS) delete env[key];
  }
  delete env.PASEO_HOST;
  delete env.PASEO_DESKTOP_MANAGED;
  stripLinuxDesktopRuntimeEnv(env, { platform: input.platform });
  env.PASEO_HOME = input.home;
  if (input.desktopManaged) env.PASEO_DESKTOP_MANAGED = "1";
  return env;
}
