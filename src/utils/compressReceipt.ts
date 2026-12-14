/**
 * Compress a user-uploaded QRIS transfer receipt image client-side into a compact
 * JPEG data URL (<= 240 KB base64) suitable for Firestore storage and email attachment.
 */
export async function compressReceiptImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File bukti transfer harus berupa gambar (JPG, PNG, atau WebP).');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar bukti transfer.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar bukti transfer.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Format gambar bukti transfer tidak valid atau rusak.'));
    el.src = dataUrl;
  });

  const attemptEncode = (maxDim: number, quality: number): string => {
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar kanvas.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  };

  const candidates: Array<[number, number]> = [
    [880, 0.78],
    [760, 0.68],
    [640, 0.56],
    [520, 0.45],
  ];

  for (const [maxDim, quality] of candidates) {
    const encoded = attemptEncode(maxDim, quality);
    if (encoded.length <= 240000) {
      return encoded;
    }
  }

  throw new Error('Ukuran gambar bukti transfer terlalu besar. Gunakan tangkapan layar yang lebih kecil.');
}
