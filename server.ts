import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const ADMIN_EMAIL = (process.env.ADMIN_NOTIFY_EMAIL || 'randybarkah060301@gmail.com').trim();

interface FirebaseConfigFile {
  apiKey?: string;
}

function loadFirebaseApiKey(): string {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as FirebaseConfigFile;
    return parsed.apiKey || '';
  } catch {
    return '';
  }
}

const FIREBASE_API_KEY = loadFirebaseApiKey();

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!FIREBASE_API_KEY || !idToken || idToken.length > 8192) {
    return null;
  }

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_API_KEY
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
      }>;
    };
    const u = data.users?.[0];
    if (!u?.localId || !u.email) return null;
    return {
      uid: u.localId,
      email: u.email,
      emailVerified: Boolean(u.emailVerified),
      displayName: u.displayName || u.email.split('@')[0] || 'Pengguna',
    };
  } catch {
    return null;
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isEmailProviderConfigured(): { configured: boolean; provider: 'resend' | 'smtp' | 'none' } {
  if (process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim().length > 0) {
    return { configured: true, provider: 'resend' };
  }
  if (
    process.env.SMTP_USER &&
    process.env.SMTP_USER.trim().length > 0 &&
    process.env.SMTP_PASS &&
    process.env.SMTP_PASS.trim().length > 0
  ) {
    return { configured: true, provider: 'smtp' };
  }
  return { configured: false, provider: 'none' };
}

function getAdSenseConfig(): { configured: boolean; client: string; bannerSlot: string } {
  const client = (process.env.VITE_ADSENSE_CLIENT || process.env.ADSENSE_CLIENT || '').trim();
  const bannerSlot = (
    process.env.VITE_ADSENSE_BANNER_SLOT ||
    process.env.ADSENSE_BANNER_SLOT ||
    ''
  ).trim();
  return {
    configured: /^ca-pub-\d{10,20}$/.test(client),
    client,
    bannerSlot,
  };
}

// Simple in-memory rate limit per user UID (10 notification emails per 10 minutes)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(uid: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(uid);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(uid, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  if (bucket.count >= 10) {
    return false;
  }
  bucket.count += 1;
  return true;
}

interface NotifyAdminBody {
  requestId?: unknown;
  planName?: unknown;
  amountIdr?: unknown;
  payerName?: unknown;
  paymentRef?: unknown;
  note?: unknown;
  requestedFeatures?: unknown;
  proofImageDataUrl?: unknown;
  isUpgrade?: unknown;
}

async function sendAdminNotificationEmail(params: {
  userEmail: string;
  userName: string;
  requestId: string;
  planName: string;
  amountIdr: number;
  payerName: string;
  paymentRef: string;
  note: string;
  requestedFeatures: string[];
  proofImageDataUrl: string;
  isUpgrade: boolean;
}): Promise<{ delivered: boolean; provider: string; reason?: string }> {
  const { configured, provider } = isEmailProviderConfigured();
  if (!configured) {
    return { delivered: false, provider: 'none', reason: 'EMAIL_NOT_CONFIGURED' };
  }

  const subject = `[HSN PDF] ${
    params.isUpgrade ? 'Permintaan Upgrade Paket' : 'Pendaftaran & Pembayaran QRIS Baru'
  } - ${params.planName} (${params.userName})`;

  const formattedAmount = `Rp ${params.amountIdr.toLocaleString('id-ID')}`;
  const featureListText = params.requestedFeatures.join(', ');
  const appUrl = (process.env.APP_URL || '').trim();

  const textBody = [
    params.isUpgrade
      ? 'Ada permintaan UPGRADE PAKET baru di HSN PDF Converter:'
      : 'Ada pendaftaran & pembayaran QRIS baru di HSN PDF Converter:',
    '',
    `ID Permintaan : ${params.requestId}`,
    `Nama Google   : ${params.userName}`,
    `Email Google  : ${params.userEmail}`,
    `Paket Dipilih : ${params.planName} (${formattedAmount})`,
    `Fitur Diminta : ${featureListText}`,
    `Nama Pengirim : ${params.payerName}`,
    `Ref Transaksi : ${params.paymentRef || '-'}`,
    `Catatan       : ${params.note || '-'}`,
    appUrl ? `\nBuka Panel Admin: ${appUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
      <h2 style="margin: 0 0 8px; font-size: 18px; color: #1d4ed8;">
        ${params.isUpgrade ? 'Permintaan Upgrade Paket' : 'Pembayaran QRIS & Aktivasi Akun Baru'}
      </h2>
      <p style="margin: 0 0 16px; font-size: 14px; color: #475569;">
        Pengguna telah mengunggah bukti transfer QRIS dan menunggu aktivasi di Panel Admin.
      </p>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <tr><td style="padding: 6px 0; color: #64748b; width: 150px;">ID Permintaan</td><td style="padding: 6px 0; font-weight: 600;">${escapeHtml(params.requestId)}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Nama Pengguna</td><td style="padding: 6px 0; font-weight: 600;">${escapeHtml(params.userName)}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Email Google</td><td style="padding: 6px 0; font-weight: 600;">${escapeHtml(params.userEmail)}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Paket Dipilih</td><td style="padding: 6px 0; font-weight: 600;">${escapeHtml(params.planName)} (${escapeHtml(formattedAmount)})</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Fitur Diminta</td><td style="padding: 6px 0;">${escapeHtml(featureListText)}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Pengirim QRIS</td><td style="padding: 6px 0;">${escapeHtml(params.payerName)}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Ref Transaksi</td><td style="padding: 6px 0;">${escapeHtml(params.paymentRef || '-')}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Catatan</td><td style="padding: 6px 0;">${escapeHtml(params.note || '-')}</td></tr>
      </table>
      ${
        appUrl
          ? `<div style="margin-top: 20px;"><a href="${escapeHtml(
              appUrl
            )}" style="display: inline-block; background: #1d4ed8; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 8px; font-weight: 600; font-size: 13px;">Buka Panel Admin untuk Aktivasi</a></div>`
          : ''
      }
      <p style="margin-top: 16px; font-size: 12px; color: #64748b;">
        Bukti transfer terlampir pada email ini dan juga dapat dilihat langsung di Panel Admin.
      </p>
    </div>
  `;

  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(
    params.proofImageDataUrl
  );
  const ext = match?.[1] === 'png' ? 'png' : match?.[1] === 'webp' ? 'webp' : 'jpg';
  const base64Data = match?.[2] || '';

  if (provider === 'resend') {
    const fromEmail = (process.env.RESEND_FROM || 'HSN PDF Converter <onboarding@resend.dev>').trim();
    const resendPayload: Record<string, unknown> = {
      from: fromEmail,
      to: [ADMIN_EMAIL],
      subject,
      text: textBody,
      html: htmlBody,
    };
    if (base64Data) {
      resendPayload.attachments = [
        {
          filename: `bukti-qris-${params.requestId}.${ext}`,
          content: base64Data,
        },
      ];
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(resendPayload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { delivered: false, provider: 'resend', reason: errText.slice(0, 160) };
    }
    return { delivered: true, provider: 'resend' };
  }

  // SMTP (e.g., Gmail App Password)
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: smtpPort,
    secure: smtpPort === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  await transporter.sendMail({
    from: `HSN PDF Converter <${process.env.SMTP_USER}>`,
    to: ADMIN_EMAIL,
    replyTo: params.userEmail,
    subject,
    text: textBody,
    html: htmlBody,
    attachments: base64Data
      ? [
          {
            filename: `bukti-qris-${params.requestId}.${ext}`,
            content: Buffer.from(base64Data, 'base64'),
          },
        ]
      : [],
  });

  return { delivered: true, provider: 'smtp' };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/email-status', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const verified = await verifyFirebaseIdToken(token);
    if (!verified || !verified.emailVerified) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (verified.email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    res.json({
      ...isEmailProviderConfigured(),
      adsenseConfigured: getAdSenseConfig().configured,
    });
  });

  app.get('/api/public-ads-config', (_req: Request, res: Response) => {
    const cfg = getAdSenseConfig();
    res.json({
      configured: cfg.configured,
      client: cfg.configured ? cfg.client : '',
      bannerSlot: cfg.configured ? cfg.bannerSlot : '',
    });
  });

  app.post('/api/notify-admin', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const verified = await verifyFirebaseIdToken(token);
    if (!verified || !verified.emailVerified) {
      res.status(401).json({ error: 'Autentikasi Google yang valid diperlukan.' });
      return;
    }

    if (!checkRateLimit(verified.uid)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan notifikasi. Coba beberapa saat lagi.' });
      return;
    }

    const body = (req.body ?? {}) as NotifyAdminBody;
    const requestId = typeof body.requestId === 'string' ? body.requestId.trim().slice(0, 128) : '';
    const planName = typeof body.planName === 'string' ? body.planName.trim().slice(0, 80) : '';
    const amountIdr = typeof body.amountIdr === 'number' ? body.amountIdr : 0;
    const payerName = typeof body.payerName === 'string' ? body.payerName.trim().slice(0, 120) : '';
    const paymentRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim().slice(0, 120) : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    const isUpgrade = Boolean(body.isUpgrade);
    const proofImageDataUrl =
      typeof body.proofImageDataUrl === 'string' ? body.proofImageDataUrl.trim() : '';
    const requestedFeatures = Array.isArray(body.requestedFeatures)
      ? body.requestedFeatures.filter((item): item is string => typeof item === 'string').slice(0, 7)
      : [];

    if (
      !requestId ||
      !planName ||
      !Number.isInteger(amountIdr) ||
      amountIdr < 1000 ||
      amountIdr > 99000 ||
      !payerName
    ) {
      res.status(400).json({ error: 'Data konfirmasi pembayaran tidak lengkap atau nominal tidak valid.' });
      return;
    }

    if (
      !proofImageDataUrl ||
      proofImageDataUrl.length > 300000 ||
      !/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(proofImageDataUrl)
    ) {
      res.status(400).json({ error: 'Bukti transfer gambar yang valid wajib dilampirkan.' });
      return;
    }

    try {
      const result = await sendAdminNotificationEmail({
        userEmail: verified.email,
        userName: verified.displayName,
        requestId,
        planName,
        amountIdr,
        payerName,
        paymentRef,
        note,
        requestedFeatures,
        proofImageDataUrl,
        isUpgrade,
      });
      res.json(result);
    } catch (error) {
      console.error('Failed to send admin notification email:', error);
      res.json({ delivered: false, provider: 'error', reason: 'SEND_FAILED' });
    }
  });

  if (!IS_PROD) {
    const hmrDisabled =
      process.env.DISABLE_HMR === 'true' ||
      process.env.DISABLE_HMR === '1' ||
      process.env.ENABLE_HMR !== 'true';

    if (hmrDisabled) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`const sheetsMap = new Map();
const linkSheetsMap = new Map();

if ('document' in globalThis) {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}

let lastInsertedStyle;

export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = undefined;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document
      .querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]')
      .forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}

export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}

const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : Object;
export class ErrorOverlay extends BaseElement {}
`);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : undefined,
        ws: hmrDisabled ? false : undefined,
        watch: hmrDisabled ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
