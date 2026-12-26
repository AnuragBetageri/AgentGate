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

export const passwordChangedGuard: CanActivateFn = () => {
  const auth = inject(ConsoleAuth);
  return auth.user()?.mustChangePassword
    ? inject(Router).createUrlTree(['/change-password'])
    : true;
};

export const adminGuard: CanActivateFn = () => {
  const auth = inject(ConsoleAuth);
  return auth.user()?.consoleRole === 'admin' ? true : inject(Router).createUrlTree(['/my-access']);
};
