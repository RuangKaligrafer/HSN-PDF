import { jsPDF } from 'jspdf';
import { UploadedImage } from '../types/pdf';
import { createId } from './imageLoader';

function drawSampleGraphic(
  title: string,
  subtitle: string,
  accent: string,
  bgStart: string,
  bgEnd: string,
  pattern: 'arch' | 'chart' | 'card' | 'grid',
  width = 1200,
  height = 900
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Clean background
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, bgStart);
  grad.addColorStop(1, bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Pattern visual
  ctx.save();
  if (pattern === 'arch') {
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.arc(width * 0.72, height * 0.44, 240, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.85;
    ctx.fillRect(width * 0.56, height * 0.32, 340, 260);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.14;
    ctx.fillRect(width * 0.62, height * 0.38, 220, 140);
  } else if (pattern === 'chart') {
    const bars = [140, 220, 185, 290, 245, 340];
    bars.forEach((bh, idx) => {
      ctx.fillStyle = idx === bars.length - 1 ? accent : 'rgba(255,255,255,0.22)';
      ctx.fillRect(width * 0.48 + idx * 78, height * 0.72 - bh, 52, bh);
    });
  } else if (pattern === 'card') {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.strokeRect(width * 0.55, height * 0.2, 390, 480);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(width * 0.58, height * 0.24, 330, 220);
    ctx.fillStyle = accent;
    ctx.fillRect(width * 0.58, height * 0.52, 180, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(width * 0.58, height * 0.58, 270, 14);
    ctx.fillRect(width * 0.58, height * 0.62, 220, 14);
  } else {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        ctx.fillStyle =
          (r + c) % 2 === 0 ? 'rgba(255,255,255,0.14)' : `${accent}66`;
        ctx.fillRect(width * 0.52 + c * 145, height * 0.2 + r * 145, 125, 125);
      }
    }
  }
  ctx.restore();

  // Accent mark
  ctx.fillStyle = accent;
  ctx.fillRect(88, 96, 64, 8);

  // Title & subtitle
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 62px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(title, 88, 195);

  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '400 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(subtitle, 88, 250);

  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = '500 20px "JetBrains Mono", monospace';
  ctx.fillText('HSN STUDIO SAMPLE  ·  300 DPI READY', 88, height - 74);

  return canvas.toDataURL('image/png');
}

export function generateSampleImages(): UploadedImage[] {
  const specs: Array<{
    name: string;
    title: string;
    subtitle: string;
    accent: string;
    bgStart: string;
    bgEnd: string;
    pattern: 'arch' | 'chart' | 'card' | 'grid';
    w: number;
    h: number;
  }> = [
    {
      name: '01-Sampul-Laporan.png',
      title: 'Laporan Kuartal',
      subtitle: 'Ringkasan Visual & Dokumen Proyek 2026',
      accent: '#3b82f6',
      bgStart: '#0f172a',
      bgEnd: '#1e293b',
      pattern: 'arch',
      w: 1200,
      h: 850,
    },
    {
      name: '02-Grafik-Kinerja.png',
      title: 'Pertumbuhan Data',
      subtitle: 'Analisis Metrik & Performa Operasional',
      accent: '#10b981',
      bgStart: '#0b192c',
      bgEnd: '#132a46',
      pattern: 'chart',
      w: 1200,
      h: 850,
    },
    {
      name: '03-Katalog-Produk.png',
      title: 'Lembar Spesifikasi',
      subtitle: 'Desain Tata Letak & Identitas Produk',
      accent: '#f59e0b',
      bgStart: '#18181b',
      bgEnd: '#27272a',
      pattern: 'card',
      w: 1000,
      h: 1200,
    },
    {
      name: '04-Galeri-Grid.png',
      title: 'Portofolio Visual',
      subtitle: 'Komposisi Kolase Multi-Gambar Cetak',
      accent: '#06b6d4',
      bgStart: '#0f1d2f',
      bgEnd: '#162c46',
      pattern: 'grid',
      w: 1200,
      h: 900,
    },
  ];

  return specs.map((s) => {
    const dataUrl = drawSampleGraphic(
      s.title,
      s.subtitle,
      s.accent,
      s.bgStart,
      s.bgEnd,
      s.pattern,
      s.w,
      s.h
    );
    return {
      id: createId('sample'),
      name: s.name,
      dataUrl,
      width: s.w,
      height: s.h,
      size: Math.round((dataUrl.length * 3) / 4),
      type: 'image/png',
      rotation: 0,
    };
  });
}

export function generateSamplePdfBuffer(): { buffer: ArrayBuffer; fileName: string; size: number } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Page 1: Executive Cover
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 297, 'F');
  doc.setFillColor(37, 99, 235);
  doc.rect(20, 42, 24, 3, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(30);
  doc.text('DOKUMEN CONTOH', 20, 65);
  doc.text('HSN PDF CONVERTER', 20, 79);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(13);
  doc.setTextColor(148, 163, 184);
  doc.text('Uji ekstraksi PDF ke gambar PNG, JPEG, atau WebP resolusi tinggi.', 20, 96);
  doc.setDrawColor(51, 65, 85);
  doc.line(20, 255, 190, 255);
  doc.setFontSize(10);
  doc.text('Halaman 1 dari 3  |  Format A4 (210 x 297 mm)', 20, 266);

  // Page 2: Clean Data Sheet
  doc.addPage();
  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, 210, 297, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('Ringkasan Spesifikasi Dokumen', 20, 32);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(71, 85, 105);
  doc.text('Contoh halaman berlatar terang untuk pengujian ketajaman teks dan tabel.', 20, 42);

  const rows = [
    ['Mode Konversi', 'PDF ke PNG / JPEG / WebP'],
    ['Skala Resolusi', 'Hingga 4x (300 DPI siap cetak)'],
    ['Ekspor Massal', 'Unduh satuan atau paket arsip ZIP'],
    ['Pemrosesan', '100% lokal di browser perangkat Anda'],
  ];
  let y = 62;
  rows.forEach(([k, v], idx) => {
    doc.setFillColor(idx % 2 === 0 ? 255 : 241, idx % 2 === 0 ? 255 : 245, idx % 2 === 0 ? 255 : 249);
    doc.rect(20, y, 170, 14, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.rect(20, y, 170, 14, 'S');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text(k, 25, y + 9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(v, 95, y + 9);
    y += 14;
  });

  // Page 3: Geometric Poster
  doc.addPage();
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, 210, 297, 'F');
  doc.setFillColor(37, 99, 235);
  doc.rect(20, 20, 170, 110, 'F');
  doc.setFillColor(16, 185, 129);
  doc.rect(20, 140, 80, 80, 'F');
  doc.setFillColor(245, 158, 11);
  doc.rect(110, 140, 80, 80, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(24);
  doc.text('Uji Warna & Ketajaman', 32, 82);
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12);
  doc.text('Halaman 3 — Siap diekstrak menjadi gambar berkualitas tinggi.', 20, 245);

  const buffer = doc.output('arraybuffer');
  return {
    buffer,
    fileName: 'HSN-Contoh-Dokumen-3-Halaman.pdf',
    size: buffer.byteLength,
  };
}
