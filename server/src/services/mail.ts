import { config } from '../config.js';

interface SendMailOptions {
  to: { address: string; name?: string };
  subject: string;
  htmlBody: string;
}

export async function sendMail(options: SendMailOptions): Promise<boolean> {
  const { zeptomailApiKey, zeptomailFromEmail, zeptomailFromName } = config.email;

  if (!zeptomailApiKey) {
    console.warn('[Mail] ZEPTOMAIL_API_KEY not configured, skipping email send');
    console.log(`[Mail] Would send email to ${options.to.address}: ${options.subject}`);
    return false;
  }

  try {
    const response = await fetch('https://api.zeptomail.com/v1.1/email', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Zoho-enczapikey ${zeptomailApiKey}`,
      },
      body: JSON.stringify({
        from: {
          address: zeptomailFromEmail,
          name: zeptomailFromName,
        },
        to: [
          {
            email_address: {
              address: options.to.address,
              name: options.to.name || '',
            },
          },
        ],
        subject: options.subject,
        htmlbody: options.htmlBody,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      console.error(`[Mail] Zeptomail error (${response.status}): ${body}`);
      return false;
    }

    console.log(`[Mail] Email sent successfully to ${options.to.address}`);
    return true;
  } catch (err) {
    console.error('[Mail] Failed to send email:', err);
    return false;
  }
}

export function buildVerificationEmailHtml(verifyLink: string, locale: string = 'zh'): string {
  const title = locale === 'en' ? 'Verify your email address' : '验证您的邮箱地址';
  const greeting = locale === 'en' ? 'Hello,' : '您好，';
  const instruction =
    locale === 'en'
      ? 'Thank you for registering. Please click the button below to verify your email address:'
      : '感谢您注册 Cista（密匣）账号。请点击下方按钮验证您的邮箱地址：';
  const buttonText = locale === 'en' ? 'Verify Email Address' : '验证邮箱地址';
  const ignoreMessage =
    locale === 'en'
      ? 'If you did not create an account, please ignore this email.'
      : '如果您没有注册账号，请忽略此邮件。';
  const linkText = locale === 'en' ? 'Or copy this link into your browser:' : '或者将以下链接复制到浏览器中打开：';

  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 24px;">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center">
      <table style="max-width: 480px; background: #fff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
        <tr><td style="text-align: center; padding-bottom: 16px;">
          <h1 style="font-size: 24px; margin: 0; color: #1a1a1a;">🔒 ${title}</h1>
        </td></tr>
        <tr><td style="color: #555; line-height: 1.6; padding-bottom: 24px;">
          <p>${greeting}</p>
          <p>${instruction}</p>
        </td></tr>
        <tr><td style="text-align: center; padding-bottom: 24px;">
          <a href="${verifyLink}" style="display: inline-block; background: #2563eb; color: #fff; text-decoration: none; padding: 12px 32px; border-radius: 8px; font-weight: 600; font-size: 16px;">
            ${buttonText}
          </a>
        </td></tr>
        <tr><td style="color: #888; font-size: 13px; line-height: 1.5;">
          <p>${linkText}</p>
          <p style="word-break: break-all;"><a href="${verifyLink}" style="color: #2563eb;">${verifyLink}</a></p>
        </td></tr>
    </td></tr>
  </table>
</body>
</html>`;
}

export function buildPasswordResetEmailHtml(resetLink: string, locale: string = 'zh'): string {
  const title = locale === 'en' ? 'Reset your password' : '重置您的密码';
  const greeting = locale === 'en' ? 'Hello,' : '您好，';
  const instruction =
    locale === 'en'
      ? 'We received a request to reset your password. Click the button below to set a new password:'
      : '我们收到了重置您密码的请求。请点击下方按钮设置新密码：';
  const buttonText = locale === 'en' ? 'Reset Password' : '重置密码';
  const ignoreMessage =
    locale === 'en'
      ? 'If you did not request a password reset, please ignore this email.'
      : '如果您没有请求重置密码，请忽略此邮件。';
  const warning =
    locale === 'en'
      ? 'This link will expire in 1 hour for security reasons.'
      : '出于安全原因，此链接将在 1 小时后过期。';
  const linkText = locale === 'en' ? 'Or copy this link into your browser:' : '或者将以下链接复制到浏览器中打开：';

  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; margin: 0; padding: 24px;">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center">
      <table style="max-width: 480px; background: #fff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
        <tr><td style="text-align: center; padding-bottom: 16px;">
          <h1 style="font-size: 24px; margin: 0; color: #1a1a1a;">🔑 ${title}</h1>
        </td></tr>
        <tr><td style="color: #555; line-height: 1.6; padding-bottom: 24px;">
          <p>${greeting}</p>
          <p>${instruction}</p>
        </td></tr>
        <tr><td style="text-align: center; padding-bottom: 24px;">
          <a href="${resetLink}" style="display: inline-block; background: #2563eb; color: #fff; text-decoration: none; padding: 12px 32px; border-radius: 8px; font-weight: 600; font-size: 16px;">
            ${buttonText}
          </a>
        </td></tr>
        <tr><td style="color: #888; font-size: 13px; line-height: 1.5;">
          <p>${linkText}</p>
          <p style="word-break: break-all;"><a href="${resetLink}" style="color: #2563eb;">${resetLink}</a></p>
        </td></tr>
        <tr><td style="color: #e67e22; font-size: 13px; padding-top: 16px;">
          <p>⚠️ ${warning}</p>
        </td></tr>
        <tr><td style="color: #aaa; font-size: 12px; padding-top: 16px; border-top: 1px solid #eee; margin-top: 16px;">
          <p>${ignoreMessage}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
