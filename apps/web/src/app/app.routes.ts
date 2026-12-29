import { Route } from '@angular/router';
import { adminGuard, authGuard, guestGuard, passwordChangedGuard } from './core/route-guards';
import { Login } from './pages/login/login';
import { ChangePassword } from './pages/change-password/change-password';
import { Dashboard } from './pages/dashboard/dashboard';
import { MyAccess } from './pages/my-access/my-access';
import { Approvals } from './pages/approvals/approvals';
import { Servers } from './pages/servers/servers';
import { Roles } from './pages/roles/roles';
import { Users } from './pages/users/users';
import { Audit } from './pages/audit/audit';
import { TemporaryAccess } from './pages/temporary-access/temporary-access';

const protectedRoute = [authGuard, passwordChangedGuard];

export const appRoutes: Route[] = [
  { path: 'login', component: Login, canActivate: [guestGuard] },
  { path: 'change-password', component: ChangePassword, canActivate: [authGuard] },
  { path: 'dashboard', component: Dashboard, canActivate: [...protectedRoute, adminGuard] },
  { path: 'my-access', component: MyAccess, canActivate: protectedRoute },
  { path: 'temporary-access', component: TemporaryAccess, canActivate: protectedRoute },
  { path: 'approvals', component: Approvals, canActivate: protectedRoute },
  { path: 'servers', component: Servers, canActivate: [...protectedRoute, adminGuard] },
  { path: 'roles', component: Roles, canActivate: [...protectedRoute, adminGuard] },
  { path: 'users', component: Users, canActivate: [...protectedRoute, adminGuard] },
  { path: 'audit', component: Audit, canActivate: [...protectedRoute, adminGuard] },
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: '**', redirectTo: 'dashboard' },
];
