import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ConsoleAuth } from './console-auth';

export const authGuard: CanActivateFn = async () => {
  const auth = inject(ConsoleAuth);
  const router = inject(Router);
  return (await auth.restore()) || router.createUrlTree(['/login']);
};

export const guestGuard: CanActivateFn = async () => {
  const auth = inject(ConsoleAuth);
  const router = inject(Router);
  return (await auth.restore()) ? router.createUrlTree(['/dashboard']) : true;
};

// Angular runs a route's guards concurrently, so every guard that reads the user must first
// wait for the stored session to be restored (e.g. after a page refresh).
export const passwordChangedGuard: CanActivateFn = async () => {
  const auth = inject(ConsoleAuth);
  const router = inject(Router);
  await auth.restore();
  return auth.user()?.mustChangePassword ? router.createUrlTree(['/change-password']) : true;
};

export const adminGuard: CanActivateFn = async () => {
  const auth = inject(ConsoleAuth);
  const router = inject(Router);
  await auth.restore();
  return auth.user()?.consoleRole === 'admin' ? true : router.createUrlTree(['/my-access']);
};
