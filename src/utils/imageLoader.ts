import { UploadedImage } from '../types/pdf';

const ACCEPTED_IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/bmp',
  'image/gif',
];

export function isImageFile(file: File): boolean {
  if (ACCEPTED_IMAGE_TYPES.includes(file.type.toLowerCase())) {
    return true;
  }
  return /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name);
}

export function createId(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar'));
    img.src = src;
  });
}

export async function readImageFiles(files: FileList | File[]): Promise<UploadedImage[]> {
  const validFiles = Array.from(files).filter(isImageFile);
  const results: UploadedImage[] = [];

  for (const file of validFiles) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`Gagal membaca ${file.name}`));
      reader.readAsDataURL(file);
    });

    const img = await loadImageElement(dataUrl);
    results.push({
      id: createId('img'),
      name: file.name,
      dataUrl,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      size: file.size,
      type: file.type || 'image/png',
      rotation: 0,
    });
  }

  return results;
}
