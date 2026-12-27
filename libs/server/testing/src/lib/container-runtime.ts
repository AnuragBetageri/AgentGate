import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const DEFAULT_SOCKET = '/var/run/docker.sock';

export interface ContainerRuntimeProbe {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  defaultSocketExists(): boolean;
  activeContextHost(): string | undefined;
}

function systemProbe(): ContainerRuntimeProbe {
  return {
    env: process.env,
    platform: process.platform,
    defaultSocketExists: () => existsSync(DEFAULT_SOCKET),
    activeContextHost: () => {
      try {
        return execFileSync(
          'docker',
          ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000 },
        ).trim();
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * Testcontainers only looks at DOCKER_HOST and /var/run/docker.sock, so engines that expose
 * their socket elsewhere (Colima, OrbStack, Rancher Desktop) are not found. Fall back to the
 * socket of the Docker CLI's active context. Must run before the first container starts.
 */
export function configureContainerRuntime(probe: ContainerRuntimeProbe = systemProbe()): void {
  const { env } = probe;
  if (env['DOCKER_HOST'] !== undefined || probe.defaultSocketExists()) {
    return;
  }

  const host = probe.activeContextHost();
  if (host === undefined || !host.startsWith('unix://')) {
    return;
  }

  env['DOCKER_HOST'] = host;
  if (probe.platform === 'darwin') {
    // On macOS the engine runs in a VM, where its socket is always at the default path.
    env['TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE'] ??= DEFAULT_SOCKET;
  }
}
