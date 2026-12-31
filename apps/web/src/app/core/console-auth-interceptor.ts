import { HttpInterceptorFn } from '@angular/common/http';

const TOKEN_KEY = 'agentgate.console.token';

export const consoleAuthInterceptor: HttpInterceptorFn = (request, next) => {
  const token = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(TOKEN_KEY);
  if (!token || !request.url.startsWith('/api/v1/')) {
    return next(request);
  }
  return next(request.clone({ setHeaders: { Authorization: `Bearer ${token}` } }));
};
