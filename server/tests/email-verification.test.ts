import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { initDb, saveDb, dbRun, dbGet } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { config } from '../src/config.js';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';

const testDbPath = path.join(process.cwd(), 'data', 'verify-test.db');
const testStoragePath = path.join(process.cwd(), 'data', 'verify-test-files');

let app: any;
let testCookies: string[] = [];

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.PORT = '0'; // avoid port conflict with other tests
  process.env.BASE_URL = 'http://localhost:9999';

  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  if (fs.existsSync(testStoragePath)) fs.rmSync(testStoragePath, { recursive: true, force: true });
  fs.mkdirSync(testStoragePath, { recursive: true });

  (config.database as any).url = testDbPath;
  (config.storage as any).localPath = testStoragePath;
  (config.emailVerification as any).baseUrl = 'http://localhost:9999';

  await initDb();
  await runMigrations();

  const mod = await import('../src/index.js');
  app = mod.default;
});

afterAll(() => {
  saveDb();
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  if (fs.existsSync(testStoragePath)) fs.rmSync(testStoragePath, { recursive: true, force: true });
});

describe('Email Verification', () => {
  const email = 'verify-test@example.com';
  const password = 'TestPass123';
  let verificationToken: string;

  it('should register and not auto-login', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email, password });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toBeTruthy();
    // Should not set auth cookie
    expect(res.headers['set-cookie']).toBeUndefined();
    // User should exist with email_verified=0
    const user = dbGet('SELECT id, email_verified, email_verification_token FROM users WHERE email = ?', [email]);
    expect(user).toBeTruthy();
    expect(user.email_verified).toBe(0);
    expect(user.email_verification_token).toBeTruthy();
    verificationToken = user.email_verification_token;
  });

  it('should reject login before verification', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Cookie', 'locale=en')
      .send({ email, password });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/verify|验证/);
  });

  it('should reject verify with missing token', async () => {
    const res = await request(app)
      .get('/api/auth/verify-email');
    expect(res.status).toBe(400);
  });

  it('should reject verify with invalid token', async () => {
    const res = await request(app)
      .get('/api/auth/verify-email?token=nonexistent-token');
    expect(res.status).toBe(400);
  });

  it('should verify email with valid token', async () => {
    const res = await request(app)
      .get(`/api/auth/verify-email?token=${verificationToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    // Verify DB updated
    const user = dbGet('SELECT email_verified, email_verification_token FROM users WHERE email = ?', [email]);
    expect(user.email_verified).toBe(1);
    expect(user.email_verification_token).toBe('');
  });

  it('should reject repeated verification', async () => {
    const res = await request(app)
      .get(`/api/auth/verify-email?token=${verificationToken}`);
    // Token already cleared, so should be invalid
    expect(res.status).toBe(400);
  });

  it('should allow login after verification', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email, password });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.user.email).toBe(email);
    testCookies = res.headers['set-cookie'] || [];
    expect(testCookies.length).toBeGreaterThan(0);
  });

  it('/api/auth/me should return user info after login', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', testCookies);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(email);
  });
});

describe('Email Verification - Expired Token', () => {
  const email = 'expired-test@example.com';
  const password = 'TestPass123';
  let expiredToken: string;

  it('should register and create token', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email, password });
    const user = dbGet('SELECT id, email_verification_token FROM users WHERE email = ?', [email]);
    expect(user.email_verification_token).toBeTruthy();
    expiredToken = user.email_verification_token;
  });

  it('should reject expired token', async () => {
    // Manually expire the token
    const pastDate = new Date(Date.now() - 1000).toISOString();
    dbRun('UPDATE users SET email_verification_expires = ? WHERE email = ?', [pastDate, email]);
    const res = await request(app)
      .get(`/api/auth/verify-email?token=${expiredToken}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('expired');
  });
});

describe('Mail Service', () => {
  it('sendMail returns false when no API key configured', async () => {
    const { sendMail } = await import('../src/services/mail.js');
    const result = await sendMail({
      to: { address: 'test@test.com' },
      subject: 'Test',
      htmlBody: '<p>Test</p>',
    });
    expect(result).toBe(false);
  });

  it('buildVerificationEmailHtml contains verify link for zh', async () => {
    const { buildVerificationEmailHtml } = await import('../src/services/mail.js');
    const html = buildVerificationEmailHtml('https://example.com/verify?token=abc123', 'zh');
    expect(html).toContain('https://example.com/verify?token=abc123');
    expect(html).toContain('验证您的邮箱地址');
    expect(html).toContain('验证邮箱地址');
  });

  it('buildVerificationEmailHtml contains verify link for en', async () => {
    const { buildVerificationEmailHtml } = await import('../src/services/mail.js');
    const html = buildVerificationEmailHtml('https://example.com/verify?token=abc123', 'en');
    expect(html).toContain('https://example.com/verify?token=abc123');
    expect(html).toContain('Verify your email address');
    expect(html).toContain('Verify Email Address');
  });
});
