import { expect, test } from '@playwright/test';

test('renders the AgentGate shell', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'AgentGate' })).toBeVisible();
});
