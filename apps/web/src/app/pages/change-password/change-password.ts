import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ConsoleAuth } from '../../core/console-auth';
import { errorMessage } from '../../core/console-api';

@Component({
  selector: 'app-change-password',
  imports: [FormsModule],
  templateUrl: './change-password.html',
})
export class ChangePassword {
  readonly auth = inject(ConsoleAuth);
  private readonly router = inject(Router);
  private readonly changeDetector = inject(ChangeDetectorRef);
  currentPassword = '';
  newPassword = '';
  confirmPassword = '';
  error = '';
  loading = false;

  async submit(): Promise<void> {
    this.error = '';
    if (this.newPassword !== this.confirmPassword) {
      this.error = 'The new passwords do not match.';
      return;
    }
    this.loading = true;
    try {
      await this.auth.changePassword(this.currentPassword, this.newPassword);
      await this.router.navigateByUrl('/dashboard');
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  async signOut(): Promise<void> {
    try {
      await this.auth.logout();
    } catch (error) {
      this.error = errorMessage(error);
      this.changeDetector.markForCheck();
    } finally {
      await this.router.navigateByUrl('/login');
    }
  }
}
