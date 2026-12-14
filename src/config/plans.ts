import { WorkspaceMode } from '../types/pdf';

export const ADMIN_EMAIL = 'randybarkah060301@gmail.com';
export const QRIS_IMAGE_PATH = '/assets/aistudio/image_babe047e.png';
export const QRIS_MERCHANT = 'HSN Creative, Elektr... (NMID: ID1026662968662)';

export type UserRole = 'user' | 'admin';
export type AccountStatus = 'inactive' | 'pending' | 'active' | 'suspended';
export type PaidPlanId = 'starter' | 'pro' | 'studio';
export type PlanId = 'none' | 'free' | PaidPlanId;
export type RequestStatus = 'pending' | 'approved' | 'rejected';

export const PLAN_RANK: Record<PlanId, number> = {
  none: 0,
  free: 1,
  starter: 2,
  pro: 3,
  studio: 4,
};

export interface FeatureDefinition {
  id: WorkspaceMode;
  label: string;
  shortDesc: string;
  highlight: string;
}

export const ALL_WORKSPACE_FEATURES: FeatureDefinition[] = [
  {
    id: 'word-pdf',
    label: 'PDF ⇄ Word',
    shortDesc: 'Konversi dokumen PDF ke Word (.docx) maupun Word ke PDF siap cetak.',
    highlight: 'Format tipografi terjaga dengan proses langsung di browser',
  },
  {
    id: 'image-pdf',
    label: 'Gambar ⇄ PDF',
    shortDesc: 'Ubah JPG, PNG, WebP ke PDF rapi atau ekstrak halaman PDF kembali ke gambar HD.',
    highlight: 'Atur ukuran kertas, margin, rotasi, crop, & kualitas ekspor dua arah',
  },
  {
    id: 'collage-pdf',
    label: 'Kolase',
    shortDesc: 'Susun banyak gambar dan teks dalam satu halaman PDF kustom dengan grid presisi.',
    highlight: 'Template kisi otomatis, drag-and-drop bebas, & teks kustom',
  },
  {
    id: 'merge-split',
    label: 'Gabung & Pecah',
    shortDesc: 'Gabungkan beberapa file PDF & gambar, duplikat halaman, atau pecah per rentang.',
    highlight: 'Ukuran kertas seragam/asli serta editor posisi gambar per halaman',
  },
  {
    id: 'compress-pdf',
    label: 'Kompres PDF',
    shortDesc: 'Perkecil ukuran file PDF hingga lebih dari 70% dengan pilihan preset DPI & grayscale.',
    highlight: 'Bandingkan ukuran awal vs hasil secara instan sebelum unduh',
  },
  {
    id: 'scan-pdf',
    label: 'Scan PDF',
    shortDesc: 'Pindai dokumen lewat kamera langsung atau foto galeri dengan filter bersih otomatis.',
    highlight: 'Auto-kontras dokumen, crop perspektif, & susun multi-halaman',
  },
  {
    id: 'pdf-editor',
    label: 'Edit PDF',
    shortDesc: 'Tambahkan teks, atur font, tempel gambar, blending mode, dan hapus background solid.',
    highlight: 'Anotasi halaman PDF langsung tanpa mengunggah ke server luar',
  },
];

export const ALL_FEATURE_KEYS: WorkspaceMode[] = ALL_WORKSPACE_FEATURES.map((f) => f.id);

export const FREE_PLAN_FEATURES: WorkspaceMode[] = ['word-pdf', 'image-pdf'];

export interface PricingPlan {
  id: PaidPlanId;
  name: string;
  audience: string;
  priceIdr: number;
  priceFormatted: string;
  billingNote: string;
  recommended?: boolean;
  summary: string;
  features: WorkspaceMode[];
  deliverables: string[];
}

export const PRICING_PLANS: PricingPlan[] = [
  {
    id: 'starter',
    name: 'Paket Dasar',
    audience: 'Pengguna Personal · Tanpa Iklan & Watermark',
    priceIdr: 29000,
    priceFormatted: 'Rp 29.000',
    billingNote: 'Sekali Bayar · Aktif Selamanya (Lifetime)',
    summary:
      'Akses penuh Paket Dasar (PDF ⇄ Word & Gambar ⇄ PDF dua arah) bebas iklan dan bersih tanpa watermark selamanya.',
    features: ['word-pdf', 'image-pdf'],
    deliverables: [
      'Akses penuh PDF ⇄ Word (konversi dua arah)',
      'Akses penuh Gambar ⇄ PDF dua arah (JPG/PNG/WebP ↔ PDF)',
      'Bebas Iklan & Tanpa Watermark · Sekali bayar, aktif selamanya',
    ],
  },
  {
    id: 'pro',
    name: 'Paket Profesional',
    audience: 'Pelajar, Admin & Kantor',
    priceIdr: 59000,
    priceFormatted: 'Rp 59.000',
    billingNote: 'Sekali Bayar · Aktif Selamanya (Lifetime)',
    recommended: true,
    summary:
      'Lengkap untuk kerja & administrasi: PDF ⇄ Word, Gambar ⇄ PDF, Kolase Kustom, Gabung/Pecah, Kompres PDF & Scan PDF.',
    features: ['word-pdf', 'image-pdf', 'collage-pdf', 'merge-split', 'compress-pdf', 'scan-pdf'],
    deliverables: [
      'Semua fitur Paket Dasar (PDF ⇄ Word & Gambar ⇄ PDF dua arah)',
      'Kolase 1 halaman kustom & Gabung/Pecah/Duplikat halaman',
      'Kompres PDF & Scan PDF (Kamera langsung + Filter Dokumen)',
      'Bebas Iklan & Tanpa Watermark · Aktif selamanya',
    ],
  },
  {
    id: 'studio',
    name: 'Paket Studio Lengkap',
    audience: 'Desainer & Tim Kreatif',
    priceIdr: 99000,
    priceFormatted: 'Rp 99.000',
    billingNote: 'Sekali Bayar · Aktif Selamanya (Lifetime)',
    summary:
      'Akses penuh seluruh 7 modul termasuk Kolase, Kompres, Scan, Edit PDF langsung, hapus background, & Google Drive.',
    features: [
      'word-pdf',
      'image-pdf',
      'collage-pdf',
      'merge-split',
      'compress-pdf',
      'scan-pdf',
      'pdf-editor',
    ],
    deliverables: [
      'Seluruh 6 fitur Paket Profesional (termasuk Kolase, Kompres & Scan PDF)',
      'Editor PDF Lengkap (Teks, Stiker, Blending & Hapus Background)',
      'Bebas Iklan & Tanpa Watermark · Google Drive & Aktif Selamanya',
    ],
  },
];

export function getPlanById(planId: PlanId | string | undefined): PricingPlan | null {
  if (!planId || planId === 'none' || planId === 'free') return null;
  return PRICING_PLANS.find((p) => p.id === planId) ?? null;
}

export function getPlanDisplayName(planId: PlanId | string | undefined): string {
  if (planId === 'free') return 'Versi Gratis (Beriklan)';
  return getPlanById(planId)?.name ?? 'Belum ada';
}

export function getFeatureLabel(key: WorkspaceMode): string {
  return ALL_WORKSPACE_FEATURES.find((f) => f.id === key)?.label ?? key;
}

export function formatIdr(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}
