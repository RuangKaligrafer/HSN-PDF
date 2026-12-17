import type { ImageBlendMode } from '../utils/pdfEditorEngine';

export type WorkspaceMode =
  | 'image-pdf'
  | 'collage-pdf'
  | 'word-pdf'
  | 'pdf-editor'
  | 'merge-split'
  | 'compress-pdf'
  | 'scan-pdf';

export type PaperSizeKey = 'a4' | 'letter' | 'legal' | 'f4' | 'a5' | 'a3' | 'fit' | 'custom';

export type PageOrientation = 'portrait' | 'landscape';

export type ImageFitMode = 'contain' | 'cover' | 'stretch';

export type PdfQualityPreset = 'high' | 'balanced' | 'compact';

export interface CropRect {
  /** Normalized 0..1 coordinates relative to original image */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UploadedImage {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  size: number;
  type: string;
  rotation: 0 | 90 | 180 | 270;
  originalDataUrl?: string;
  originalWidth?: number;
  originalHeight?: number;
  crop?: CropRect;
}

export interface ImageToPdfSettings {
  fileName: string;
  paperSize: PaperSizeKey;
  customWidthMm: number;
  customHeightMm: number;
  orientation: PageOrientation;
  marginMm: number;
  fitMode: ImageFitMode;
  backgroundColor: string;
  quality: PdfQualityPreset;
  showPageNumbers: boolean;
}

export type CollageItemType = 'image' | 'text';

export interface CollageItem {
  id: string;
  type: CollageItemType;
  name: string;
  // Coordinates & size in millimeters (relative to the PDF page)
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number; // degrees
  zIndex: number;
  opacity: number; // 0.1 to 1
  lockAspect: boolean;
  // Image-specific
  dataUrl?: string;
  processedDataUrl?: string;
  originalDataUrl?: string;
  originalWidth?: number;
  originalHeight?: number;
  crop?: CropRect;
  naturalWidth?: number;
  naturalHeight?: number;
  fit?: 'cover' | 'contain';
  borderRadiusMm?: number;
  borderWidthMm?: number;
  borderColor?: string;
  shadow?: boolean;
  blendMode?: ImageBlendMode;
  removeSolidBg?: boolean;
  removeBgColor?: string;
  removeBgTolerance?: number;
  removeBgFeather?: number;
  // Text-specific
  text?: string;
  fontFamily?: 'sans' | 'serif' | 'mono';
  fontSizePt?: number;
  fontWeight?: 'normal' | 'semibold' | 'bold';
  italic?: boolean;
  textColor?: string;
  textAlign?: 'left' | 'center' | 'right';
}

export interface CollagePage {
  id: string;
  name: string;
  backgroundColor: string;
  items: CollageItem[];
}

export interface CollageSettings {
  fileName: string;
  paperSize: Exclude<PaperSizeKey, 'fit'>;
  customWidthMm: number;
  customHeightMm: number;
  orientation: PageOrientation;
  marginMm: number;
  gapMm: number;
  snapToGrid: boolean;
  gridSizeMm: number;
  quality: PdfQualityPreset;
}

export type ExportImageFormat = 'png' | 'jpeg' | 'webp';

export interface ExtractedPdfPage {
  pageNumber: number;
  thumbnailUrl: string;
  widthPt: number;
  heightPt: number;
  selected: boolean;
}

export interface PdfToImageSettings {
  format: ExportImageFormat;
  scale: number; // 1, 2, 3, 4
  quality: number; // 0.5 - 1.0
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export interface WorkspaceExportAction {
  label: string;
  driveTitle?: string;
  disabled?: boolean;
  busy?: boolean;
  onDownload: () => void | Promise<void>;
  onUploadToDrive: () => void | Promise<void>;
}

