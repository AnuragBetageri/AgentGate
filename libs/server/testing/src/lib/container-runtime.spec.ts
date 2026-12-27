import { configureContainerRuntime, type ContainerRuntimeProbe } from './container-runtime';

const COLIMA_SOCKET = 'unix:///Users/dev/.colima/default/docker.sock';

function probe(overrides: Partial<ContainerRuntimeProbe> = {}): ContainerRuntimeProbe {
  return {
    env: {},
    platform: 'darwin',
    defaultSocketExists: () => false,
    activeContextHost: () => COLIMA_SOCKET,
    ...overrides,
  };
}

describe('configureContainerRuntime', () => {
  it('uses the active Docker context when the default socket is missing', () => {
    const subject = probe();

    configureContainerRuntime(subject);

    expect(subject.env).toEqual({
      DOCKER_HOST: COLIMA_SOCKET,
      TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: '/var/run/docker.sock',
    });
  });

  it('only sets DOCKER_HOST on Linux, where the engine socket is mountable as-is', () => {
    const subject = probe({ platform: 'linux' });

    configureContainerRuntime(subject);

    expect(subject.env).toEqual({ DOCKER_HOST: COLIMA_SOCKET });
  });

  it('keeps a socket override the developer already set', () => {
    const subject = probe({ env: { TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: '/custom.sock' } });

    configureContainerRuntime(subject);

    expect(subject.env['TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE']).toBe('/custom.sock');
  });

  it.each([
    ['DOCKER_HOST is already set', probe({ env: { DOCKER_HOST: 'tcp://ci:2375' } })],
    ['the default socket exists', probe({ defaultSocketExists: () => true })],
    ['the Docker CLI is unavailable', probe({ activeContextHost: () => undefined })],
    ['the context is not a unix socket', probe({ activeContextHost: () => 'tcp://10.0.0.5:2375' })],
  ])('leaves the environment alone when %s', (_reason, subject) => {
    const before = { ...subject.env };

    configureContainerRuntime(subject);

    expect(subject.env).toEqual(before);
  });
});
