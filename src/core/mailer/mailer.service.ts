import nodemailer, { Transporter } from 'nodemailer';
import { authMailTransportOptions } from './auth-mail-transport';
import { mailCredential } from '@core/config/env.config';
import { emailLoginPasswordUrl, emailLoginService } from '@modules/auth/email-login/email-login.service';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { IMailLog, MailLogModel, createMailLog } from '@modules/communications/models/mailLog.model';
import { VERIFICATION_CODE_EXPIRY_SECONDS } from '@modules/auth/models/userVerification.model';
import { verificationChallenges, VerificationPurpose } from '@modules/auth/services/verification-challenge.service';
import { normalizeExperienceProfile } from '../../common/constants/experience-profile.constant';
import { escape } from 'lodash';

interface MailPayload {
  to: string;
  subject: string;
  html: string;
  text?: string;
  sensitive?: boolean;
}

export class MailerService {
  private readonly transporter: Transporter;
  private authTransporter?: Transporter;

  constructor() {
    this.transporter = nodemailer.createTransport(authMailTransportOptions());
  }

  private async send({ to, subject, html, text, sensitive = false }: MailPayload): Promise<void> {
    const mailLog: IMailLog = new MailLogModel({ to, subject, html: sensitive ? '[Verification content redacted]' : html });
    try {
      const transporter = sensitive
        ? (this.authTransporter ??= nodemailer.createTransport(authMailTransportOptions()))
        : this.transporter;
      const info = await transporter.sendMail({
        from: `Presage Insights <${mailCredential.from}>`,
        ...(mailCredential.replyTo ? { replyTo: mailCredential.replyTo } : {}),
        to,
        subject,
        text: text || this.stripHtml(html),
        html,
        headers: { IsTransactional: 'True', 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' }
      });
      if (!sensitive) mailLog.messageId = info.messageId;
      if (!sensitive) mailLog.mailInfo = info;
      mailLog.status = 'success';
      if (!sensitive) console.log(`Message Id: ${info.messageId}, Accepted: ${info.accepted}, Rejected: ${info.rejected}, Response: ${info.response}`);
    } catch (error: any) {
      console.error('Error sending email:', sensitive ? 'Verification delivery failed' : error);
      mailLog.status = 'failed';
      mailLog.error = sensitive ? 'Verification delivery failed' : error;
      throw error;
    } finally {
      await createMailLog(mailLog);
    }
  }

  private loadTemplate(templateName: string): string {
    const templatePath = path.join(__dirname,`../../public/${templateName}`);
    return fs.readFileSync(templatePath, 'utf8');
  }

  private replace(template: string, data: Record<string, string>): string {
    let html = template;
    for (const key in data) {
      html = html.replaceAll(`{{${key}}}`, escape(String(data[key] ?? '')));
    }
    return html;
  }

  private getFullName(user: any): string {
    return [user.firstName, user.lastName].filter(Boolean).join(' ');
  }

  private getExperienceProfileLabel(value: any): string {
    switch (normalizeExperienceProfile(value)) {
      case 'cmms_only':
        return 'CMMS Only';
      case 'oem':
        return 'Pump OEM';
      case 'standard_account':
      default:
        return 'Standard CMMS';
    }
  }

  private formatDate(value: any): string {
    if (!value) {
      return 'Not scheduled';
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'Not scheduled';
    }
    return date.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  private formatDuration(value: any): string {
    const duration = Number(value);
    if (!Number.isFinite(duration) || duration <= 0) {
      return 'Not estimated';
    }
    return `${duration}h`;
  }

  private stripHtml(value: any): string {
    return String(value || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private truncate(value: string, maxLength: number): string {
    if (!value || value.length <= maxLength) {
      return value || '';
    }
    return `${value.slice(0, maxLength - 1).trim()}…`;
  }

  private expiryDurationFormat(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
      return `${minutes} minute${minutes === 1 ? '' : 's'}`;
    }

    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    if (remainingMinutes === 0) {
      return `${hours} hour${hours === 1 ? '' : 's'}`;
    }

    return `${hours} hour${hours === 1 ? '' : 's'} ${remainingMinutes} minute${remainingMinutes === 1 ? '' : 's'}`;
  }

  async sendVerificationCode(user: any, purpose: VerificationPurpose): Promise<boolean> {
    let otp: string | undefined;
    try {
      otp = await verificationChallenges.issueOtp(user, purpose);
      const fileName = this.loadTemplate(`verificationCode.template.html`);
      const html = this.replace(fileName,
        {
          OTP: otp,
          OTP_EXPIRY: this.expiryDurationFormat(VERIFICATION_CODE_EXPIRY_SECONDS),
          YEAR: new Date().getFullYear().toString(),
          NAME: this.getFullName(user) || user.username || 'there',
          EMAIL: user.email || 'your email address',
          LOGIN_LINK: mailCredential.loginUrl
        }
      );
      await this.send({to: user.email, subject: 'Verify your email address for Presage CMMS', html, sensitive: true});
      return true;
    } catch {
      if (otp) await verificationChallenges.discardOtp(user.email, otp, purpose);
      return false;
    }
  }

  async sendRegistrationConfirmation(user: any, account?: any): Promise<boolean> {
    try {
      const fileName = this.loadTemplate(`registration.template.html`);
      const html = this.replace(fileName,
        {
          YEAR: new Date().getFullYear().toString(),
          fullName: this.getFullName(user),
          userName: user.username,
          userEmail: user.email,
          registrationDate: new Date().toLocaleString(),
          loginLink: mailCredential.loginUrl,
          accountName: account?.account_name || 'Your organization',
          experienceProfile: this.getExperienceProfileLabel(account?.experience_profile),
          roleName: 'Administrator',
          companyType: account?.type || 'CMMS account'
        }
      );
      await this.send({to: user.email, subject: `Welcome to Presage CMMS - ${account?.account_name || 'Your account'} is ready`, html});
      return true;
    } catch {
      return false;
    }
  }

  async sendPasswordChangeConfirmation(user: any): Promise<void> {
    const fileName = this.loadTemplate(`confirmPasswordChange.template.html`);
    const html = this.replace(fileName,
      {
        userFullName: this.getFullName(user),
        userName: user.username,
        changedAt: new Date().toLocaleString(),
        loginUrl: mailCredential.loginUrl,
        YEAR: new Date().getFullYear().toString()
      }
    );
    await this.send({to: user.email, subject: 'Your Presage CMMS Password Has Been Updated', html});
  }

  async sendWorkOrderMail(workOrder: any, assignedUser: any, createdBy: any): Promise<void> {
    const fileName = this.loadTemplate(`workOrder.template.html`);
    const descriptionPreview = this.truncate(this.stripHtml(workOrder.description), 220) || 'No description provided.';
    const procedureCount = Array.isArray(workOrder.procedures)
      ? workOrder.procedures.length
      : Array.isArray(workOrder.procedure_entries)
        ? workOrder.procedure_entries.length
        : Array.isArray(workOrder.procedure_ids)
          ? workOrder.procedure_ids.length
          : 0;
    const plannedPartsCount = Array.isArray(workOrder.parts) ? workOrder.parts.length : 0;
    const startDate = this.formatDate(workOrder.start_date);
    const endDate = this.formatDate(workOrder.end_date);
    const estimatedDuration = this.formatDuration(workOrder.estimated_time);
    const workSource = workOrder.createdFrom || 'Work Order';
    const workType = workOrder.nature_of_work || workOrder.type || 'General';
    const assetName = workOrder.asset?.asset_name || 'Not linked';
    const locationName = workOrder.location?.location_name || 'Not linked';
    const subject = `Work Order - [${workOrder.order_no}] ${workOrder.priority || 'Medium'} Priority • ${workOrder.title}`;
    const orderId = encodeURIComponent(String(workOrder._id || workOrder.id || ''));
    if (!orderId) throw new Error('A work order ID is required for its notification');
    const destination = `/work-order/details/${orderId}?source=email`;
    const passwordLink = emailLoginPasswordUrl(destination);
    const enabled = process.env.EMAIL_LOGIN_ENABLED?.trim().toLowerCase();
    const useEmailLogin = enabled === 'true' || (!enabled && !!process.env.EMAIL_LOGIN_APP_URL?.trim());
    const userId = String(assignedUser._id || assignedUser.id);
    const accountId = String(assignedUser.account_id);
    let loginLink: Awaited<ReturnType<typeof emailLoginService.createEmailLoginLink>> | undefined;
    if (useEmailLogin) {
      try {
        loginLink = await emailLoginService.createEmailLoginLink({
          userId, accountId, destination, mailCategory: 'work-order', dispatchId: crypto.randomUUID()
        });
      } catch {
        // Keep the work-order notification usable if the optional credential cannot be issued.
        console.warn('Work order email sign-in link unavailable; using password sign-in.');
      }
    }
    const values: Record<string, string> =
      {
        userFullName: this.getFullName(assignedUser),
        workOrderNo: workOrder.order_no,
        title: workOrder.title,
        workOrderDescription: descriptionPreview,
        locationName,
        assetName,
        datetime: new Date().toLocaleString(),
        createdBy: this.getFullName(createdBy),
        assignedTo: this.getFullName(assignedUser) || assignedUser.email || 'Assigned user',
        startDate,
        endDate,
        estimatedDuration,
        status: workOrder.status,
        priority: workOrder.priority || 'Medium',
        workType,
        workSource,
        procedureCount: String(procedureCount),
        plannedPartsCount: String(plannedPartsCount),
        detailsLink: loginLink?.url || passwordLink,
        passwordLink,
        linkHint: loginLink
          ? 'This secure email link expires after 7 days. Your account may still require password verification.'
          : 'Sign in to open this work order.',
        YEAR: new Date().getFullYear().toString()
      };
    const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, character => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!
    ));
    // Substitute template fields once; never interpret placeholders embedded in record text.
    const html = fileName.replace(/\{\{(\w+)\}\}/g, (_placeholder, key: string) => escapeHtml(values[key]));
    try {
      await this.send({to: assignedUser.email, subject, html, sensitive: true});
    } catch (error) {
      if (loginLink) await emailLoginService.revokeCredential(loginLink.credentialId, accountId, userId);
      throw error;
    }
  }

  async sendUserCreatedMail(data: { userName: string; userEmail: string;}): Promise<void> {
    const fileName = this.loadTemplate(`userRegister.template.html`);
    const html = this.replace(fileName,
      {
        userName: data.userName,
        userEmail: data.userEmail,
        loginUrl: mailCredential.loginUrl,
        companyName: 'Presage Insights Pvt. Ltd.',
        createdAt: new Date().toLocaleString(),
        year: new Date().getFullYear().toString()
      }
    );
    await this.send({to: data.userEmail, subject: 'Welcome to Presage Insights - Your Account Is Ready', html});
  }
}

export const mailerService = new MailerService();
