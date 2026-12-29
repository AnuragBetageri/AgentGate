import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerRegistryService } from '../application/server-registry.service';
import { ServerRegistryController } from './server-registry.controller';

describe('ServerRegistryController', () => {
  const previousNodeEnv = process.env['AG_NODE_ENV'];

  afterEach(() => {
    if (previousNodeEnv === undefined) {
      delete process.env['AG_NODE_ENV'];
    } else {
      process.env['AG_NODE_ENV'] = previousNodeEnv;
    }
  });

  function controllerWithRegistry() {
    const register = vi.fn().mockResolvedValue({ id: 'server-id' });
    const registry = { register } as unknown as ServerRegistryService;
    return { controller: new ServerRegistryController(registry), register };
  }

  const developmentHttpServer = {
    name: 'labelled development',
    prefix: 'labelled',
    environment: 'development',
    configuration: { transport: 'http', url: 'http://upstream.example/mcp' },
  };

  it('rejects plain HTTP upstreams on a production gateway regardless of the server label', async () => {
    process.env['AG_NODE_ENV'] = 'production';
    const { controller, register } = controllerWithRegistry();

    await expect(controller.registerServer(developmentHttpServer)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(register).not.toHaveBeenCalled();
  });

  it('still allows plain HTTP development upstreams outside production', async () => {
    process.env['AG_NODE_ENV'] = 'development';
    const { controller, register } = controllerWithRegistry();

    await controller.registerServer(developmentHttpServer);

    expect(register).toHaveBeenCalledOnce();
  });
});
