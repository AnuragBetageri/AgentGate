import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns a simple liveness response', () => {
    expect(new HealthController().health()).toEqual({ status: 'ok' });
  });
});
