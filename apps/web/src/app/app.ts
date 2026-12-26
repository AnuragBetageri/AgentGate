import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ConsoleAuth } from './core/console-auth';

@Component({
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly auth = inject(ConsoleAuth);
  private readonly router = inject(Router);
  logoutError = '';

  async logout(): Promise<void> {
    this.logoutError = '';
    try {
      await this.auth.logout();
    } catch (error) {
      this.logoutError = error instanceof Error ? error.message : 'Sign out failed.';
    } finally {
      await this.router.navigateByUrl('/login');
    }
  }
}
