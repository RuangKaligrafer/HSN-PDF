import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Combine,
  Copy,
  Download,
  Eye,
  FilePlus2,
  FileText,
  GripVertical,
  HardDrive,
  ImagePlus,
  Layers,
  Loader2,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import { WorkspaceExportAction } from '../types/pdf';
import { createId, isImageFile, readImageFiles } from '../utils/imageLoader';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { formatFileSize, PAPER_SIZES, sanitizeFileName } from '../utils/paperSizes';
import { renderPdfPageToBlob, triggerBlobDownload } from '../utils/pdfExtractor';
import {
  buildCutPointGroups,
  buildEveryNGroups,
  buildMergedPdfBlob,
  buildSplitExportPayload,
  createImagePageMergeEntry,
  createMergeSourceDoc,
  downloadSingleSplitGroup,
  formatPageNumberList,
  getEffectivePageDimensionsPt,
  getReferencePdfSizePt,
  loadPdfForMergeOrSplit,
  MergePageSizeMode,
  MergePageSizeSettings,
  MergePdfPageItem,
  MergePdfSourceDoc,
  parsePageRangeExpression,
  parseSplitGroupsExpression,
  PlacedPageImage,
  ptToMm,
  renderCompositePageThumbnail,
  resolveTargetPageSizePt,
  SplitGroupSpec,
  SplitPdfDocument,
  SplitStrategy,
  UniformOrientation,
  UniformPagePreset,
} from '../utils/pdfMergeSplit';
import { PendingDriveUpload } from './DriveUploadConfirmModal';
import { MergeImagePageEditorModal } from './MergeImagePageEditorModal';
import { MobileDockTool, MobileToolDock } from './MobileToolDock';

export type MergeSplitSubMode = 'merge' | 'split';

interface MergeSplitPdfWorkspaceProps {
  isActive?: boolean;
  subMode: MergeSplitSubMode;
  onSubModeChange: (sub: MergeSplitSubMode) => void;
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  incomingDriveFiles: File[];
  onConsumeDriveFiles: () => void;
  onRegisterExport?: (action: WorkspaceExportAction | null) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const UNIFORM_PRESET_OPTIONS: Array<{ id: UniformPagePreset; label: string }> = [
  { id: 'match-first', label: 'Samakan dengan PDF Pertama' },
  { id: 'a4', label: PAPER_SIZES.a4.label + ` (${PAPER_SIZES.a4.subtitle})` },
  { id: 'f4', label: PAPER_SIZES.f4.label + ` (${PAPER_SIZES.f4.subtitle})` },
  { id: 'letter', label: PAPER_SIZES.letter.label + ` (${PAPER_SIZES.letter.subtitle})` },
  { id: 'legal', label: PAPER_SIZES.legal.label + ` (${PAPER_SIZES.legal.subtitle})` },
  { id: 'a5', label: PAPER_SIZES.a5.label + ` (${PAPER_SIZES.a5.subtitle})` },
  { id: 'a3', label: PAPER_SIZES.a3.label + ` (${PAPER_SIZES.a3.subtitle})` },
];

function buildSamplePdfFilesForMerge(): Array<{
  buffer: ArrayBuffer;
  fileName: string;
  size: number;
}> {
  const makeDoc = (
    title: string,
    subtitle: string,
    pages: Array<{ heading: string; body: string; accent: [number, number, number] }>,
    fileName: string
  ) => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    pages.forEach((p, idx) => {
      if (idx > 0) doc.addPage();
      doc.setFillColor(248, 250, 252);
      doc.rect(0, 0, 210, 297, 'F');
      doc.setFillColor(...p.accent);
      doc.rect(20, 28, 32, 4, 'F');
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(22);
      doc.text(title, 20, 46);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12);
      doc.setTextColor(71, 85, 105);
      doc.text(subtitle, 20, 56);
      doc.setDrawColor(203, 213, 225);
      doc.line(20, 68, 190, 68);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(15, 23, 42);
      doc.text(p.heading, 20, 86);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(11);
      doc.setTextColor(51, 65, 85);
      doc.text(p.body, 20, 98, { maxWidth: 170 });
      doc.setFontSize(10);
      doc.setTextColor(100, 116, 139);
      doc.text(`${fileName}  ·  Halaman ${idx + 1} dari ${pages.length}`, 20, 276);
    });
    const buffer = doc.output('arraybuffer');
    return { buffer, fileName, size: buffer.byteLength };
  };

  return [
    makeDoc(
      'Dokumen A — Sampul & Ringkasan',
      'Contoh berkas pertama untuk uji penggabungan PDF',
      [
        {
          heading: '1. Pendahuluan Proyek',
          body: 'Berkas ini dapat digabungkan dengan berkas kedua atau halaman gambar, diatur ulang urutannya, atau disaring rentang halamannya tanpa menurunkan ketajaman teks vektor.',
          accent: [37, 99, 235],
        },
        {
          heading: '2. Jadwal Pelaksanaan',
          body: 'Halaman kedua dari Dokumen A. Anda dapat beralih ke mode Susun Halaman untuk menduplikat atau memindahkan halaman ini.',
          accent: [37, 99, 235],
        },
      ],
      '01-Dokumen-Utama.pdf'
    ),
    makeDoc(
      'Dokumen B — Lampiran Data',
      'Contoh berkas kedua untuk uji penggabungan PDF',
      [
        {
          heading: 'Lampiran I: Ringkasan Anggaran',
          body: 'Halaman pertama dari Dokumen B. Gunakan fitur Ukuran Halaman untuk menyeragamkan ukuran semua halaman atau membiarkan ukuran asli tiap PDF.',
          accent: [16, 185, 129],
        },
        {
          heading: 'Lampiran II: Catatan Penutup',
          body: 'Halaman terakhir dari Dokumen B. Anda juga dapat menambahkan halaman gambar dan menyunting posisi gambar langsung di dalam halaman.',
          accent: [16, 185, 129],
        },
      ],
      '02-Lampiran-Data.pdf'
    ),
  ];
}

function buildSamplePdfForSplit(): {
  buffer: ArrayBuffer;
  fileName: string;
  size: number;
} {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const sections = [
    {
      title: 'Bagian 1: Sampul Laporan',
      desc: 'Halaman pembuka dokumen 6 halaman untuk simulasi pemecahan PDF.',
      color: [37, 99, 235] as [number, number, number],
    },
    {
      title: 'Bagian 1: Daftar Isi',
      desc: 'Rincian struktur dokumen dan daftar lampiran.',
      color: [37, 99, 235] as [number, number, number],
    },
    {
      title: 'Bagian 2: Analisis Keuangan',
      desc: 'Ringkasan pendapatan dan beban operasional kuartal berjalan.',
      color: [16, 185, 129] as [number, number, number],
    },
    {
      title: 'Bagian 2: Grafik Pertumbuhan',
      desc: 'Visualisasi perbandingan capaian target per divisi.',
      color: [16, 185, 129] as [number, number, number],
    },
    {
      title: 'Bagian 3: Lampiran Teknis',
      desc: 'Spesifikasi standar dan catatan implementasi sistem.',
      color: [245, 158, 11] as [number, number, number],
    },
    {
      title: 'Bagian 3: Lembar Pengesahan',
      desc: 'Halaman penutup dan tanda tangan persetujuan resmi.',
      color: [245, 158, 11] as [number, number, number],
    },
  ];

  sections.forEach((sec, idx) => {
    if (idx > 0) doc.addPage();
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, 210, 297, 'F');
    doc.setFillColor(...sec.color);
    doc.rect(20, 24, 170, 24, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(`HALAMAN ${idx + 1}`, 28, 39);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(22);
    doc.text(sec.title, 20, 74);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12);
    doc.setTextColor(71, 85, 105);
    doc.text(sec.desc, 20, 88, { maxWidth: 170 });

    doc.setDrawColor(226, 232, 240);
    doc.rect(20, 112, 170, 110);
    doc.setFontSize(11);
    doc.setTextColor(100, 116, 139);
    doc.text(`Area konten halaman ${idx + 1} · Format A4`, 30, 130);

    doc.setFontSize(10);
    doc.text(`HSN-Contoh-6-Halaman.pdf  ·  ${idx + 1} / ${sections.length}`, 20, 276);
  });

  const buffer = doc.output('arraybuffer');
  return {
    buffer,
    fileName: 'HSN-Contoh-6-Halaman.pdf',
    size: buffer.byteLength,
  };
}

function transformImagesOnPageRotate90Cw(
  images: PlacedPageImage[],
  oldPageW: number,
  oldPageH: number
): PlacedPageImage[] {
  void oldPageW;
  return images.map((img) => {
    const cx = img.xPt + img.widthPt / 2;
    const cy = img.yPt + img.heightPt / 2;
    const nextCx = oldPageH - cy;
    const nextCy = cx;
    return {
      ...img,
      xPt: Number((nextCx - img.widthPt / 2).toFixed(2)),
      yPt: Number((nextCy - img.heightPt / 2).toFixed(2)),
      rotation: (img.rotation + 90) % 360,
    };
  });
}

export function MergeSplitPdfWorkspace({
  isActive = true,
  subMode,
  onSubModeChange,
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  incomingDriveFiles,
  onConsumeDriveFiles,
  onRegisterExport,
  onNotify,
}: MergeSplitPdfWorkspaceProps) {
  const [mobileDockTool, setMobileDockTool] = useState<string | null>(null);
  // ===== MERGE STATE =====
  const [mergeDocs, setMergeDocs] = useState<MergePdfSourceDoc[]>([]);
  const [mergePageItems, setMergePageItems] = useState<MergePdfPageItem[]>([]);
  const [mergeView, setMergeView] = useState<'by-file' | 'by-page'>('by-file');
  const [mergeOutputName, setMergeOutputName] = useState('HSN-Gabungan.pdf');
  const [sizeSettings, setSizeSettings] = useState<MergePageSizeSettings>({
    mode: 'default',
    preset: 'match-first',
    orientation: 'portrait',
  });
  const [dragMergeDocId, setDragMergeDocId] = useState<string | null>(null);
  const [dragMergePageId, setDragMergePageId] = useState<string | null>(null);

  // Interactive page image layout editor modal state
  const [editorTarget, setEditorTarget] = useState<{
    scope: 'doc' | 'page';
    id: string;
    title: string;
    sourceType: 'pdf-page' | 'image-page';
    baseThumbnailUrl?: string;
    widthPt: number;
    heightPt: number;
    placedImages: PlacedPageImage[];
  } | null>(null);

  // ===== SPLIT STATE =====
  const [splitDoc, setSplitDoc] = useState<SplitPdfDocument | null>(null);
  const [splitStrategy, setSplitStrategy] = useState<SplitStrategy>('ranges');
  const [rangeExtractMode, setRangeExtractMode] = useState<'single-pdf' | 'separate-pdfs'>(
    'separate-pdfs'
  );
  const [rangeInput, setRangeInput] = useState('1-2, 3-4');
  const [everyN, setEveryN] = useState(1);
  const [cutAfterPages, setCutAfterPages] = useState<number[]>([]);
  const [lastClickedSplitPage, setLastClickedSplitPage] = useState<number | null>(null);
  const [downloadingGroupId, setDownloadingGroupId] = useState<string | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  // ===== SHARED STATE =====
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [loadingState, setLoadingState] = useState<{ percent: number; label: string } | null>(null);
  const [processing, setProcessing] = useState(false);
  const [processProgress, setProcessProgress] = useState<{
    percent: number;
    label: string;
  } | null>(null);
  const [previewModal, setPreviewModal] = useState<{
    title: string;
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [loadingPreviewKey, setLoadingPreviewKey] = useState<string | null>(null);

  const mergeFileInputRef = useRef<HTMLInputElement>(null);
  const mergeImageInputRef = useRef<HTMLInputElement>(null);
  const splitFileInputRef = useRef<HTMLInputElement>(null);
  const splitCardRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const justFinishedMarqueeRef = useRef(false);

  // Target page dimensions for newly added image pages & uniform mode preview
  const targetPageDimsPt = useMemo(() => {
    if (sizeSettings.mode === 'uniform') {
      return resolveTargetPageSizePt(sizeSettings, mergeDocs);
    }
    if (sizeSettings.preset !== 'match-first') {
      return resolveTargetPageSizePt(sizeSettings, mergeDocs);
    }
    return getReferencePdfSizePt(mergeDocs);
  }, [mergeDocs, sizeSettings]);

  // ===== FILE LOADING HANDLERS =====
  const addMergePdfBuffers = useCallback(
    async (items: Array<{ buffer: ArrayBuffer; fileName: string; size: number }>) => {
      if (items.length === 0) return;
      const newDocs: MergePdfSourceDoc[] = [];
      const newPages: MergePdfPageItem[] = [];

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setLoadingState({
          percent: Math.round(((i + 0.1) / items.length) * 100),
          label: `Memuat ${item.fileName} (${i + 1}/${items.length})...`,
        });

        try {
          const created = await createMergeSourceDoc(
            item.buffer,
            item.fileName,
            item.size,
            (pct, label) => {
              const overall = Math.round(((i + pct / 100) / items.length) * 100);
              setLoadingState({ percent: overall, label });
            }
          );
          newDocs.push(created.doc);
          newPages.push(...created.pages);
        } catch (err) {
          onNotify(
            'error',
            err instanceof Error ? err.message : `Gagal membaca ${item.fileName}.`
          );
        }
      }

      setLoadingState(null);
      if (newDocs.length > 0) {
        setMergeDocs((prev) => [...prev, ...newDocs]);
        setMergePageItems((prev) => [...prev, ...newPages]);
        onNotify(
          'success',
          `${newDocs.length} file PDF (${newPages.length} halaman) ditambahkan ke daftar gabung.`
        );
      }
    },
    [onNotify]
  );

  const addMergeImageFiles = useCallback(
    async (imageFiles: File[], combineIntoSinglePage = false) => {
      if (imageFiles.length === 0) return;
      setLoadingState({ percent: 25, label: 'Memuat gambar...' });
      try {
        const loadedImages = await readImageFiles(imageFiles);
        if (loadedImages.length === 0) {
          onNotify('error', 'Tidak ada file gambar yang valid.');
          return;
        }

        const pageW = targetPageDimsPt.widthPt;
        const pageH = targetPageDimsPt.heightPt;
        const createdDocs: MergePdfSourceDoc[] = [];
        const createdPages: MergePdfPageItem[] = [];

        if (combineIntoSinglePage || loadedImages.length === 1) {
          const entry = await createImagePageMergeEntry({
            images: loadedImages,
            pageWidthPt: pageW,
            pageHeightPt: pageH,
          });
          createdDocs.push(entry.doc);
          createdPages.push(entry.page);
        } else {
          for (let i = 0; i < loadedImages.length; i++) {
            setLoadingState({
              percent: 30 + Math.round(((i + 1) / loadedImages.length) * 65),
              label: `Menyiapkan halaman gambar ${i + 1}/${loadedImages.length}...`,
            });
            const entry = await createImagePageMergeEntry({
              images: [loadedImages[i]],
              pageWidthPt: pageW,
              pageHeightPt: pageH,
            });
            createdDocs.push(entry.doc);
            createdPages.push(entry.page);
          }
        }

        setMergeDocs((prev) => [...prev, ...createdDocs]);
        setMergePageItems((prev) => [...prev, ...createdPages]);
        onNotify(
          'success',
          `${createdPages.length} halaman gambar ditambahkan (${ptToMm(pageW).toFixed(0)} × ${ptToMm(pageH).toFixed(0)} mm). Klik ikon edit gambar untuk mengatur posisi atau menambah gambar lagi.`
        );
      } catch (err) {
        onNotify(
          'error',
          err instanceof Error ? err.message : 'Gagal memuat gambar.'
        );
      } finally {
        setLoadingState(null);
      }
    },
    [onNotify, targetPageDimsPt]
  );

  const loadSplitPdfBuffer = useCallback(
    async (buffer: ArrayBuffer, fileName: string, fileSize: number) => {
      setLoadingState({ percent: 8, label: `Membaca ${fileName}...` });
      try {
        const loaded = await loadPdfForMergeOrSplit(
          buffer,
          fileName,
          fileSize,
          (percent, label) => setLoadingState({ percent, label })
        );

        const pages = loaded.thumbnails.map((thumb, idx) => ({
          pageNumber: idx + 1,
          thumbnailUrl: thumb,
          widthPt: loaded.pageDimensions[idx]?.widthPt ?? 595,
          heightPt: loaded.pageDimensions[idx]?.heightPt ?? 842,
          selected: true,
        }));

        setSplitDoc({
          fileName,
          fileSize,
          buffer: loaded.cleanBuffer,
          numPages: loaded.numPages,
          pages,
        });

        if (loaded.numPages >= 4) {
          const mid = Math.ceil(loaded.numPages / 2);
          setRangeInput(`1-${mid}, ${mid + 1}-${loaded.numPages}`);
          setCutAfterPages([mid]);
        } else if (loaded.numPages >= 2) {
          setRangeInput(`1, 2${loaded.numPages > 2 ? `-${loaded.numPages}` : ''}`);
          setCutAfterPages([1]);
        } else {
          setRangeInput('1');
          setCutAfterPages([]);
        }
        setEveryN(1);
        setLastClickedSplitPage(null);

        onNotify('success', `${fileName} (${loaded.numPages} halaman) siap dipecah.`);
      } catch (err) {
        onNotify(
          'error',
          err instanceof Error ? err.message : 'Gagal membuka file PDF untuk dipecah.'
        );
      } finally {
        setLoadingState(null);
      }
    },
    [onNotify]
  );

  const handleIncomingFiles = useCallback(
    async (files: File[]) => {
      const pdfFiles = files.filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      const imageFiles = files.filter(isImageFile);

      if (subMode === 'split') {
        if (pdfFiles.length === 0) {
          onNotify('error', 'Harap pilih file berformat PDF (.pdf) untuk dipecah.');
          return;
        }
        const first = pdfFiles[0];
        await loadSplitPdfBuffer(await first.arrayBuffer(), first.name, first.size);
        return;
      }

      if (pdfFiles.length === 0 && imageFiles.length === 0) {
        onNotify('error', 'Harap pilih file PDF (.pdf) atau gambar (PNG, JPG, WebP).');
        return;
      }

      if (pdfFiles.length > 0) {
        const prepared: Array<{ buffer: ArrayBuffer; fileName: string; size: number }> = [];
        for (const f of pdfFiles) {
          prepared.push({
            buffer: await f.arrayBuffer(),
            fileName: f.name,
            size: f.size,
          });
        }
        await addMergePdfBuffers(prepared);
      }

      if (imageFiles.length > 0) {
        await addMergeImageFiles(imageFiles, false);
      }
    },
    [addMergeImageFiles, addMergePdfBuffers, loadSplitPdfBuffer, onNotify, subMode]
  );

  useEffect(() => {
    if (incomingDriveFiles.length > 0) {
      const files = [...incomingDriveFiles];
      onConsumeDriveFiles();
      void handleIncomingFiles(files);
    }
  }, [incomingDriveFiles, onConsumeDriveFiles, handleIncomingFiles]);

  // ===== MERGE ACTIONS =====
  const mergeFileStats = useMemo(() => {
    let totalSelectedPages = 0;
    let hasError = false;
    const perDocCounts = new Map<string, { count: number; error?: string }>();

    for (const doc of mergeDocs) {
      if (doc.kind === 'image-page') {
        totalSelectedPages += 1;
        perDocCounts.set(doc.id, { count: 1 });
        continue;
      }
      const parsed = parsePageRangeExpression(doc.pageRangeInput, doc.numPages);
      if (parsed.error) {
        hasError = true;
        perDocCounts.set(doc.id, { count: 0, error: parsed.error });
      } else {
        totalSelectedPages += parsed.pages.length;
        perDocCounts.set(doc.id, { count: parsed.pages.length });
      }
    }

    return { totalSelectedPages, hasError, perDocCounts };
  }, [mergeDocs]);

  const activeMergePageCount =
    mergeView === 'by-file' ? mergeFileStats.totalSelectedPages : mergePageItems.length;

  const moveMergeDoc = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= mergeDocs.length) return;
    setMergeDocs((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const rotateMergeDoc = async (id: string) => {
    const target = mergeDocs.find((d) => d.id === id);
    if (!target) return;

    if (target.kind === 'image-page') {
      const oldDim = target.pageDimensions[0] || { widthPt: 595, heightPt: 842 };
      const newW = oldDim.heightPt;
      const newH = oldDim.widthPt;
      const rotatedImgs = transformImagesOnPageRotate90Cw(
        target.placedImages || [],
        oldDim.widthPt,
        oldDim.heightPt
      );
      const thumb = await renderCompositePageThumbnail({
        widthPt: newW,
        heightPt: newH,
        placedImages: rotatedImgs,
      });

      setMergeDocs((prev) =>
        prev.map((d) =>
          d.id === id
            ? {
                ...d,
                pageDimensions: [{ widthPt: newW, heightPt: newH }],
                placedImages: rotatedImgs,
                thumbnails: [thumb],
              }
            : d
        )
      );
      setMergePageItems((prev) =>
        prev.map((p) =>
          p.sourceDocId === id
            ? {
                ...p,
                widthPt: newW,
                heightPt: newH,
                placedImages: rotatedImgs,
                thumbnailUrl: thumb,
              }
            : p
        )
      );
      return;
    }

    setMergeDocs((prev) =>
      prev.map((d) =>
        d.id === id
          ? { ...d, rotationDelta: ((d.rotationDelta + 90) % 360) as 0 | 90 | 180 | 270 }
          : d
      )
    );
  };

  const duplicateMergeDoc = (doc: MergePdfSourceDoc) => {
    const clonedId = createId(doc.kind === 'image-page' ? 'mimgdoc' : 'mpdf');
    const clonedPlaced = doc.placedImages?.map((img) => ({
      ...img,
      id: createId('pimg'),
    }));
    const clonedDoc: MergePdfSourceDoc = {
      ...doc,
      id: clonedId,
      placedImages: clonedPlaced,
    };
    const clonedPages: MergePdfPageItem[] = doc.thumbnails.map((thumb, idx) => ({
      id: createId('mpage'),
      sourceType: doc.kind === 'image-page' ? 'image-page' : 'pdf-page',
      sourceDocId: clonedId,
      sourceFileName: doc.fileName,
      pageNumber: idx + 1,
      thumbnailUrl: thumb,
      baseThumbnailUrl: doc.kind === 'pdf' ? thumb : undefined,
      widthPt: doc.pageDimensions[idx]?.widthPt ?? 595,
      heightPt: doc.pageDimensions[idx]?.heightPt ?? 842,
      rotationDelta: doc.rotationDelta,
      placedImages: clonedPlaced ? clonedPlaced.map((i) => ({ ...i, id: createId('pimg') })) : [],
    }));
    setMergeDocs((prev) => [...prev, clonedDoc]);
    setMergePageItems((prev) => [...prev, ...clonedPages]);
  };

  const removeMergeDoc = (id: string) => {
    setMergeDocs((prev) => prev.filter((d) => d.id !== id));
    setMergePageItems((prev) => prev.filter((p) => p.sourceDocId !== id));
  };

  const sortMergeDocsAlphabetically = () => {
    setMergeDocs((prev) => [...prev].sort((a, b) => a.fileName.localeCompare(b.fileName)));
  };

  const reverseMergeDocs = () => {
    if (mergeView === 'by-file') {
      setMergeDocs((prev) => [...prev].reverse());
    } else {
      setMergePageItems((prev) => [...prev].reverse());
    }
  };

  const syncMergePagesFromDocs = () => {
    const rebuilt: MergePdfPageItem[] = [];
    for (const doc of mergeDocs) {
      if (doc.kind === 'image-page') {
        const dim = doc.pageDimensions[0] || { widthPt: 595, heightPt: 842 };
        rebuilt.push({
          id: createId('mpage'),
          sourceType: 'image-page',
          sourceDocId: doc.id,
          sourceFileName: doc.fileName,
          pageNumber: 1,
          thumbnailUrl: doc.thumbnails[0] || '',
          widthPt: dim.widthPt,
          heightPt: dim.heightPt,
          rotationDelta: doc.rotationDelta,
          placedImages: (doc.placedImages || []).map((i) => ({ ...i })),
        });
        continue;
      }

      const parsed = parsePageRangeExpression(doc.pageRangeInput, doc.numPages);
      const pageNums = parsed.error ? [] : parsed.pages;
      for (const p of pageNums) {
        const thumb = doc.thumbnails[p - 1] || '';
        rebuilt.push({
          id: createId('mpage'),
          sourceType: 'pdf-page',
          sourceDocId: doc.id,
          sourceFileName: doc.fileName,
          pageNumber: p,
          thumbnailUrl: thumb,
          baseThumbnailUrl: thumb,
          widthPt: doc.pageDimensions[p - 1]?.widthPt ?? 595,
          heightPt: doc.pageDimensions[p - 1]?.heightPt ?? 842,
          rotationDelta: doc.rotationDelta,
          placedImages: [],
        });
      }
    }
    setMergePageItems(rebuilt);
    onNotify('info', 'Susunan halaman disinkronkan dengan urutan & filter dokumen.');
  };

  const moveMergePage = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= mergePageItems.length) return;
    setMergePageItems((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const rotateMergePage = async (id: string) => {
    const target = mergePageItems.find((p) => p.id === id);
    if (!target) return;

    if (target.sourceType === 'image-page') {
      const newW = target.heightPt;
      const newH = target.widthPt;
      const rotatedImgs = transformImagesOnPageRotate90Cw(
        target.placedImages,
        target.widthPt,
        target.heightPt
      );
      const thumb = await renderCompositePageThumbnail({
        widthPt: newW,
        heightPt: newH,
        placedImages: rotatedImgs,
      });

      setMergePageItems((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                widthPt: newW,
                heightPt: newH,
                placedImages: rotatedImgs,
                thumbnailUrl: thumb,
              }
            : p
        )
      );
      return;
    }

    setMergePageItems((prev) =>
      prev.map((p) =>
        p.id === id
          ? { ...p, rotationDelta: ((p.rotationDelta + 90) % 360) as 0 | 90 | 180 | 270 }
          : p
      )
    );
  };

  const duplicateMergePage = (index: number) => {
    setMergePageItems((prev) => {
      const source = prev[index];
      if (!source) return prev;
      const copy: MergePdfPageItem = {
        ...source,
        id: createId('mpage'),
        placedImages: source.placedImages.map((img) => ({ ...img, id: createId('pimg') })),
      };
      const next = [...prev];
      next.splice(index + 1, 0, copy);
      return next;
    });
  };

  const removeMergePage = (id: string) => {
    setMergePageItems((prev) => prev.filter((p) => p.id !== id));
  };

  const openEditorForDoc = (doc: MergePdfSourceDoc) => {
    const baseW = doc.pageDimensions[0]?.widthPt ?? targetPageDimsPt.widthPt;
    const baseH = doc.pageDimensions[0]?.heightPt ?? targetPageDimsPt.heightPt;
    const eff = getEffectivePageDimensionsPt(baseW, baseH, doc.rotationDelta, sizeSettings, mergeDocs);
    const scaleX = eff.widthPt / Math.max(1, baseW);
    const scaleY = eff.heightPt / Math.max(1, baseH);
    const mappedImgs = (doc.placedImages || []).map((im) => ({
      ...im,
      xPt: Number((im.xPt * scaleX).toFixed(2)),
      yPt: Number((im.yPt * scaleY).toFixed(2)),
      widthPt: Number((im.widthPt * scaleX).toFixed(2)),
      heightPt: Number((im.heightPt * scaleY).toFixed(2)),
    }));

    setEditorTarget({
      scope: 'doc',
      id: doc.id,
      title: doc.fileName,
      sourceType: doc.kind === 'image-page' ? 'image-page' : 'pdf-page',
      baseThumbnailUrl: doc.kind === 'pdf' ? doc.thumbnails[0] : undefined,
      widthPt: eff.widthPt,
      heightPt: eff.heightPt,
      placedImages: mappedImgs,
    });
  };

  const openEditorForPage = (page: MergePdfPageItem, index: number) => {
    const eff = getEffectivePageDimensionsPt(
      page.widthPt,
      page.heightPt,
      page.rotationDelta,
      sizeSettings,
      mergeDocs
    );
    const scaleX = eff.widthPt / Math.max(1, page.widthPt);
    const scaleY = eff.heightPt / Math.max(1, page.heightPt);
    const mappedImgs = page.placedImages.map((im) => ({
      ...im,
      xPt: Number((im.xPt * scaleX).toFixed(2)),
      yPt: Number((im.yPt * scaleY).toFixed(2)),
      widthPt: Number((im.widthPt * scaleX).toFixed(2)),
      heightPt: Number((im.heightPt * scaleY).toFixed(2)),
    }));

    setEditorTarget({
      scope: 'page',
      id: page.id,
      title: `Halaman #${index + 1} (${page.sourceFileName})`,
      sourceType: page.sourceType,
      baseThumbnailUrl: page.baseThumbnailUrl,
      widthPt: eff.widthPt,
      heightPt: eff.heightPt,
      placedImages: mappedImgs,
    });
  };

  const handleSaveEditorImages = async (updatedImages: PlacedPageImage[]) => {
    if (!editorTarget) return;
    const { scope, id, widthPt, heightPt, sourceType, baseThumbnailUrl } = editorTarget;

    const newThumb = await renderCompositePageThumbnail({
      widthPt,
      heightPt,
      baseThumbnailUrl: sourceType === 'pdf-page' ? baseThumbnailUrl : undefined,
      placedImages: updatedImages,
    });

    const formatLabelFromItems = (items: PlacedPageImage[]) => {
      if (items.length === 0) return 'Halaman Gambar (Kosong)';
      const imgCount = items.filter((i) => i.kind !== 'text').length;
      const txtCount = items.filter((i) => i.kind === 'text').length;
      if (items.length === 1 && imgCount === 1) return items[0].name;
      if (items.length === 1 && txtCount === 1) return `Teks: ${(items[0].text || items[0].name).slice(0, 28)}`;
      const parts: string[] = [];
      if (imgCount > 0) parts.push(`${imgCount} gambar`);
      if (txtCount > 0) parts.push(`${txtCount} teks`);
      return `Halaman Kustom (${parts.join(' · ')})`;
    };

    if (scope === 'doc') {
      const nextLabel = formatLabelFromItems(updatedImages);

      setMergeDocs((prev) =>
        prev.map((d) =>
          d.id === id
            ? {
                ...d,
                fileName: d.kind === 'image-page' ? nextLabel : d.fileName,
                pageDimensions: [{ widthPt, heightPt }],
                placedImages: updatedImages,
                thumbnails: [newThumb],
              }
            : d
        )
      );
      setMergePageItems((prev) =>
        prev.map((p) =>
          p.sourceDocId === id
            ? {
                ...p,
                sourceFileName: p.sourceType === 'image-page' ? nextLabel : p.sourceFileName,
                widthPt,
                heightPt,
                placedImages: updatedImages.map((i) => ({ ...i })),
                thumbnailUrl: newThumb,
              }
            : p
        )
      );
    } else {
      setMergePageItems((prev) =>
        prev.map((p) => {
          if (p.id !== id) return p;
          const nextLabel =
            p.sourceType === 'image-page'
              ? formatLabelFromItems(updatedImages)
              : p.sourceFileName;
          return {
            ...p,
            sourceFileName: nextLabel,
            widthPt,
            heightPt,
            rotationDelta: p.sourceType === 'image-page' ? 0 : p.rotationDelta,
            placedImages: updatedImages,
            thumbnailUrl: newThumb,
          };
        })
      );
    }

    setEditorTarget(null);
    onNotify('success', `Tata letak ${updatedImages.length} elemen pada halaman disimpan.`);
  };

  const handleCreateBlankMultiImagePage = async () => {
    const pageW = targetPageDimsPt.widthPt;
    const pageH = targetPageDimsPt.heightPt;
    const entry = await createImagePageMergeEntry({
      images: [],
      pageWidthPt: pageW,
      pageHeightPt: pageH,
      customLabel: 'Halaman Gambar Baru',
    });
    setMergeDocs((prev) => [...prev, entry.doc]);
    setMergePageItems((prev) => [...prev, entry.page]);
    setEditorTarget({
      scope: mergeView === 'by-file' ? 'doc' : 'page',
      id: mergeView === 'by-file' ? entry.doc.id : entry.page.id,
      title: entry.doc.fileName,
      sourceType: 'image-page',
      widthPt: pageW,
      heightPt: pageH,
      placedImages: [],
    });
  };

  const handleDownloadMerged = async () => {
    if (processing || mergeDocs.length === 0) return;
    if (mergeView === 'by-file' && mergeFileStats.hasError) {
      onNotify('error', 'Perbaiki format rentang halaman yang ditandai merah terlebih dahulu.');
      return;
    }
    if (activeMergePageCount === 0) {
      onNotify('info', 'Belum ada halaman yang siap digabungkan.');
      return;
    }

    setProcessing(true);
    setProcessProgress({ percent: 5, label: 'Memulai penggabungan PDF...' });
    try {
      const result = await buildMergedPdfBlob({
        mode: mergeView,
        docs: mergeDocs,
        pageItems: mergePageItems,
        fileName: mergeOutputName,
        sizeSettings,
        onProgress: (percent, label) => setProcessProgress({ percent, label }),
      });
      triggerBlobDownload(result.blob, result.fileName);
      onNotify(
        'success',
        `${result.fileName} (${result.totalPages} halaman) berhasil digabungkan dan diunduh.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menggabungkan PDF.');
    } finally {
      setTimeout(() => {
        setProcessing(false);
        setProcessProgress(null);
      }, 350);
    }
  };

  const handleUploadMergedToDrive = () => {
    if (mergeDocs.length === 0 || activeMergePageCount === 0) return;
    if (mergeView === 'by-file' && mergeFileStats.hasError) {
      onNotify('error', 'Perbaiki format rentang halaman sebelum mengunggah.');
      return;
    }
    const defaultFileName = sanitizeFileName(mergeOutputName, 'pdf');
    onRequestDriveUpload({
      defaultFileName,
      mimeType: 'application/pdf',
      description: `${mergeDocs.length} dokumen (${activeMergePageCount} halaman) akan digabungkan dan diunggah langsung ke folder Google Drive yang sedang dibuka.`,
      buildBlob: async (onProg) => {
        const res = await buildMergedPdfBlob({
          mode: mergeView,
          docs: mergeDocs,
          pageItems: mergePageItems,
          fileName: defaultFileName,
          sizeSettings,
          onProgress: onProg,
        });
        return { blob: res.blob, fileName: res.fileName, mimeType: 'application/pdf' };
      },
    });
  };

  // ===== SPLIT COMPUTATIONS & ACTIONS =====
  const selectedSplitPages = useMemo(
    () => (splitDoc ? splitDoc.pages.filter((p) => p.selected).map((p) => p.pageNumber) : []),
    [splitDoc]
  );

  const splitPlan = useMemo((): { groups: SplitGroupSpec[]; error?: string } => {
    if (!splitDoc) return { groups: [] };
    const cleanBase = splitDoc.fileName.replace(/\.pdf$/i, '') || 'HSN-Pecah';

    if (splitStrategy === 'every-n') {
      return { groups: buildEveryNGroups(splitDoc.numPages, everyN, splitDoc.fileName) };
    }

    if (splitStrategy === 'cut-points') {
      return {
        groups: buildCutPointGroups(splitDoc.numPages, cutAfterPages, splitDoc.fileName),
      };
    }

    if (rangeExtractMode === 'single-pdf') {
      const parsed = parsePageRangeExpression(rangeInput, splitDoc.numPages);
      if (parsed.error) return { groups: [], error: parsed.error };
      if (parsed.pages.length === 0) {
        return { groups: [], error: 'Pilih minimal 1 halaman untuk diekstrak.' };
      }
      return {
        groups: [
          {
            id: 'extract-single',
            label: `Hal ${formatPageNumberList(parsed.pages)}`,
            fileName: sanitizeFileName(`${cleanBase}-ekstrak`, 'pdf'),
            pageNumbers: parsed.pages,
          },
        ],
      };
    }

    return parseSplitGroupsExpression(rangeInput, splitDoc.numPages, splitDoc.fileName);
  }, [cutAfterPages, everyN, rangeExtractMode, rangeInput, splitDoc, splitStrategy]);

  const pageGroupIndexMap = useMemo(() => {
    const map = new Map<number, number>();
    splitPlan.groups.forEach((grp, idx) => {
      grp.pageNumbers.forEach((p) => {
        if (!map.has(p)) map.set(p, idx + 1);
      });
    });
    return map;
  }, [splitPlan.groups]);

  const toggleSplitPageSelection = (pageNumber: number, e?: React.MouseEvent) => {
    if (justFinishedMarqueeRef.current || !splitDoc) return;

    let nextPages = splitDoc.pages;
    if (e?.shiftKey && lastClickedSplitPage !== null) {
      const low = Math.min(lastClickedSplitPage, pageNumber);
      const high = Math.max(lastClickedSplitPage, pageNumber);
      nextPages = splitDoc.pages.map((p) =>
        p.pageNumber >= low && p.pageNumber <= high ? { ...p, selected: true } : p
      );
    } else {
      nextPages = splitDoc.pages.map((p) =>
        p.pageNumber === pageNumber ? { ...p, selected: !p.selected } : p
      );
    }

    setSplitDoc({ ...splitDoc, pages: nextPages });
    setLastClickedSplitPage(pageNumber);
  };

  const setSplitBatchSelection = (mode: 'all' | 'none' | 'odd' | 'even') => {
    if (!splitDoc) return;
    setSplitDoc({
      ...splitDoc,
      pages: splitDoc.pages.map((p) => ({
        ...p,
        selected:
          mode === 'all'
            ? true
            : mode === 'none'
            ? false
            : mode === 'odd'
            ? p.pageNumber % 2 === 1
            : p.pageNumber % 2 === 0,
      })),
    });
  };

  const applySelectedPagesToRangeInput = (asSinglePdf: boolean) => {
    if (selectedSplitPages.length === 0) {
      onNotify('info', 'Pilih minimal satu halaman di kanvas terlebih dahulu.');
      return;
    }
    const formatted = formatPageNumberList(selectedSplitPages);
    setSplitStrategy('ranges');
    setRangeExtractMode(asSinglePdf ? 'single-pdf' : 'separate-pdfs');
    setRangeInput(formatted);
  };

  const toggleCutAfterPage = (pageNumber: number) => {
    if (!splitDoc || pageNumber >= splitDoc.numPages) return;
    setSplitStrategy('cut-points');
    setCutAfterPages((prev) =>
      prev.includes(pageNumber)
        ? prev.filter((p) => p !== pageNumber)
        : [...prev, pageNumber].sort((a, b) => a - b)
    );
  };

  const handleSplitGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !splitDoc || splitDoc.pages.length === 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input')) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const initialSelected = new Set(
      splitDoc.pages.filter((p) => p.selected).map((p) => p.pageNumber)
    );
    let draggingBox = false;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!draggingBox) {
        if (Math.hypot(dx, dy) < 6) return;
        draggingBox = true;
      }

      const left = Math.min(startX, moveEvent.clientX);
      const top = Math.min(startY, moveEvent.clientY);
      const width = Math.abs(dx);
      const height = Math.abs(dy);
      setMarqueeRect({ left, top, width, height });

      const selBox = { left, right: left + width, top, bottom: top + height };
      const hitPages = new Set<number>();
      splitCardRefs.current.forEach((el, pageNum) => {
        if (!el) return;
        const r = el.getBoundingClientRect();
        const intersects = !(
          selBox.right < r.left ||
          selBox.left > r.right ||
          selBox.bottom < r.top ||
          selBox.top > r.bottom
        );
        if (intersects) hitPages.add(pageNum);
      });

      setSplitDoc((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) => ({
            ...p,
            selected: additive
              ? initialSelected.has(p.pageNumber) || hitPages.has(p.pageNumber)
              : hitPages.has(p.pageNumber),
          })),
        };
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      if (draggingBox) {
        setMarqueeRect(null);
        justFinishedMarqueeRef.current = true;
        setTimeout(() => {
          justFinishedMarqueeRef.current = false;
        }, 60);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const handleDownloadSplitAll = async () => {
    if (!splitDoc || processing || splitPlan.groups.length === 0 || splitPlan.error) return;
    setProcessing(true);
    setProcessProgress({ percent: 5, label: 'Memulai pemecahan PDF...' });
    try {
      const result = await buildSplitExportPayload({
        sourceBuffer: splitDoc.buffer,
        sourceFileName: splitDoc.fileName,
        groups: splitPlan.groups,
        onProgress: (percent, label) => setProcessProgress({ percent, label }),
      });
      triggerBlobDownload(result.blob, result.fileName);
      onNotify(
        'success',
        result.fileCount === 1
          ? `${result.fileName} berhasil diekstrak dan diunduh.`
          : `${result.fileCount} file PDF berhasil dikemas ke ${result.fileName}.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memecah dokumen PDF.');
    } finally {
      setTimeout(() => {
        setProcessing(false);
        setProcessProgress(null);
      }, 350);
    }
  };

  const handleDownloadSingleGroup = async (group: SplitGroupSpec) => {
    if (!splitDoc || downloadingGroupId) return;
    setDownloadingGroupId(group.id);
    try {
      await downloadSingleSplitGroup({ sourceBuffer: splitDoc.buffer, group });
      onNotify('success', `${group.fileName} berhasil diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengunduh bagian PDF.');
    } finally {
      setDownloadingGroupId(null);
    }
  };

  const handleUploadSplitToDrive = () => {
    if (!splitDoc || splitPlan.groups.length === 0 || splitPlan.error) return;
    const cleanBase = splitDoc.fileName.replace(/\.pdf$/i, '') || 'HSN-Pecah';
    const isSingle = splitPlan.groups.length === 1;
    const defaultFileName = isSingle
      ? splitPlan.groups[0].fileName
      : sanitizeFileName(`${cleanBase}-pecah`, 'zip');
    const mimeType = isSingle ? 'application/pdf' : 'application/zip';

    onRequestDriveUpload({
      defaultFileName,
      mimeType,
      description: isSingle
        ? `1 file PDF hasil ekstraksi (${splitPlan.groups[0].label}) akan diunggah ke folder Google Drive yang sedang dibuka.`
        : `${splitPlan.groups.length} file PDF hasil pemecahan akan dikemas menjadi arsip ZIP dan diunggah ke folder Google Drive yang sedang dibuka.`,
      buildBlob: async (onProg) => {
        const res = await buildSplitExportPayload({
          sourceBuffer: splitDoc.buffer,
          sourceFileName: splitDoc.fileName,
          groups: splitPlan.groups,
          onProgress: onProg,
        });
        return { blob: res.blob, fileName: res.fileName, mimeType: res.mimeType };
      },
    });
  };

  // ===== HIGH-RES LIGHTBOX PREVIEW =====
  const handlePreviewPage = async (
    key: string,
    title: string,
    buffer: ArrayBuffer,
    pageNumber: number
  ) => {
    setLoadingPreviewKey(key);
    try {
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) });
      const doc = await loadingTask.promise;
      const rendered = await renderPdfPageToBlob(doc, pageNumber, {
        format: 'png',
        scale: 2,
        quality: 0.95,
      });
      setPreviewModal({
        title,
        dataUrl: rendered.dataUrl,
        width: rendered.width,
        height: rendered.height,
      });
    } catch {
      onNotify('error', 'Gagal memuat pratinjau halaman.');
    } finally {
      setLoadingPreviewKey(null);
    }
  };

  const downloadActionRef = useRef<() => void>(() => {});
  downloadActionRef.current = () => {
    if (subMode === 'merge') void handleDownloadMerged();
    else void handleDownloadSplitAll();
  };

  const driveActionRef = useRef<() => void>(() => {});
  driveActionRef.current = () => {
    if (subMode === 'merge') handleUploadMergedToDrive();
    else handleUploadSplitToDrive();
  };

  const isMergeDisabled =
    mergeDocs.length === 0 ||
    activeMergePageCount === 0 ||
    (mergeView === 'by-file' && mergeFileStats.hasError);
  const isSplitDisabled =
    !splitDoc || splitPlan.groups.length === 0 || Boolean(splitPlan.error);

  useEffect(() => {
    if (!isActive || !onRegisterExport) return;
    onRegisterExport({
      label:
        subMode === 'merge'
          ? `Gabung (${activeMergePageCount} Hal)`
          : splitPlan.groups.length > 1
          ? `Pecah (${splitPlan.groups.length} ZIP)`
          : `PDF Pecah`,
      driveTitle: `Folder: ${activeDriveFolder.name}`,
      disabled: subMode === 'merge' ? isMergeDisabled : isSplitDisabled,
      busy: processing,
      onDownload: () => downloadActionRef.current(),
      onUploadToDrive: () => driveActionRef.current(),
    });
  }, [
    isActive,
    onRegisterExport,
    subMode,
    activeMergePageCount,
    splitPlan.groups.length,
    isMergeDisabled,
    isSplitDisabled,
    activeDriveFolder.name,
    processing,
  ]);

  const subModeSwitcher = (
    <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0">
      <button
        type="button"
        onClick={() => onSubModeChange('merge')}
        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
          subMode === 'merge'
            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        <Combine className="w-3.5 h-3.5" />
        <span>Gabung PDF</span>
      </button>
      <button
        type="button"
        onClick={() => onSubModeChange('split')}
        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
          subMode === 'split'
            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        <Scissors className="w-3.5 h-3.5" />
        <span>Pecah PDF</span>
      </button>
    </div>
  );

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-0 h-full overflow-hidden"
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes('Files') ||
          e.dataTransfer.types.includes(DRIVE_DRAG_MIME) ||
          e.dataTransfer.types.includes('text/uri-list')
        ) {
          e.preventDefault();
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDraggingOver(false);
        const droppedFiles = Array.from(e.dataTransfer.files || []);
        if (droppedFiles.length > 0) {
          await handleIncomingFiles(droppedFiles);
          return;
        }
        try {
          setLoadingState({ percent: 12, label: 'Mengunduh file dari Google Drive...' });
          const driveFiles = await resolveDroppedDriveFiles(e.dataTransfer);
          if (driveFiles && driveFiles.length > 0) {
            await handleIncomingFiles(driveFiles);
          } else {
            setLoadingState(null);
          }
        } catch (err) {
          setLoadingState(null);
          onNotify(
            'error',
            err instanceof Error ? err.message : 'Gagal mengimpor file dari Google Drive.'
          );
        }
      }}
    >
      <input
        ref={mergeFileInputRef}
        type="file"
        accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,image/bmp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) {
            void handleIncomingFiles(files);
            e.target.value = '';
          }
        }}
      />

      <input
        ref={mergeImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) {
            void addMergeImageFiles(files, false);
            e.target.value = '';
          }
        }}
      />

      <input
        ref={splitFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleIncomingFiles([file]);
            e.target.value = '';
          }
        }}
      />

      {/* MAIN VIEWPORT */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden relative canvas-desk-bg">
        {/* Top Toolbar */}
        <div className="min-h-12 px-3 sm:px-4 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111827]/85 backdrop-blur-sm flex items-center justify-between gap-2 overflow-x-auto shrink-0">
          <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400 min-w-0 flex-wrap">
            {subModeSwitcher}
            {subMode === 'merge' && mergeDocs.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums whitespace-nowrap">
                  {mergeDocs.length} item · {activeMergePageCount} hal
                </span>
              </>
            )}
            {subMode === 'split' && splitDoc && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-[220px]">{splitDoc.fileName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums whitespace-nowrap">
                  {splitDoc.numPages} hal · {splitPlan.groups.length} bagian
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={onToggleDrive}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                driveOpen
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Google Drive</span>
            </button>

            {subMode === 'merge' && mergeDocs.length > 0 && (
              <>
                <div className="inline-flex p-0.5 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setMergeView('by-file')}
                    className={`px-2.5 py-0.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      mergeView === 'by-file'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Per Dokumen
                  </button>
                  <button
                    type="button"
                    onClick={() => setMergeView('by-page')}
                    className={`px-2.5 py-0.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                      mergeView === 'by-page'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Susun Halaman
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => mergeImageInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Tambah Gambar</span>
                </button>

                <button
                  type="button"
                  onClick={() => mergeFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>Tambah PDF</span>
                </button>
              </>
            )}

            {subMode === 'split' && splitDoc && (
              <>
                <button
                  type="button"
                  onClick={() => setSplitBatchSelection('all')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Pilih Semua
                </button>
                <button
                  type="button"
                  onClick={() => setSplitBatchSelection('none')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Batal Pilih
                </button>
                <button
                  type="button"
                  onClick={() => setSplitBatchSelection('odd')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Ganjil
                </button>
                <button
                  type="button"
                  onClick={() => setSplitBatchSelection('even')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Genap
                </button>
              </>
            )}
          </div>
        </div>

        {processProgress && (
          <div className="px-4 py-1.5 bg-blue-50/90 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex items-center gap-3 shrink-0">
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] font-medium text-blue-700 dark:text-blue-300 mb-1">
                <span className="truncate">{processProgress.label}</span>
                <span className="font-mono tabular-nums">{processProgress.percent}%</span>
              </div>
              <div className="h-1 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${processProgress.percent}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Drag Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-20 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-[2px] border-2 border-dashed border-blue-600 dark:border-blue-400 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-6 py-4 rounded-xl shadow-lg text-center">
              <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {subMode === 'merge'
                  ? 'Lepaskan file PDF atau gambar untuk digabungkan'
                  : 'Lepaskan file PDF untuk dipecah'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {subMode === 'merge'
                  ? 'Mendukung banyak file PDF dan gambar (PNG, JPG, WebP) sekaligus'
                  : 'Semua halaman akan dimuat sebagai pratinjau'}
              </p>
            </div>
          </div>
        )}

        {/* Viewport Body */}
        <div
          onPointerDown={subMode === 'split' ? handleSplitGridPointerDown : undefined}
          className="flex-1 min-h-0 overflow-auto p-6 sm:p-8 select-none"
        >
          {loadingState ? (
            <div className="h-full min-h-[400px] flex items-center justify-center">
              <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3 text-center">
                <Loader2 className="w-7 h-7 text-blue-600 dark:text-blue-400 animate-spin mx-auto" />
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  {loadingState.label}
                </p>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-150"
                    style={{ width: `${loadingState.percent}%` }}
                  />
                </div>
                <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {loadingState.percent}%
                </p>
              </div>
            </div>
          ) : subMode === 'merge' ? (
            mergeDocs.length === 0 ? (
              <div className="h-full min-h-[420px] flex items-center justify-center">
                <div className="w-full max-w-xl rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#111827]/90 p-8 sm:p-10 text-center">
                  <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                    <Combine className="w-6 h-6" />
                  </div>
                  <h1 className="text-lg font-semibold text-slate-900 dark:text-white text-balance">
                    Gabungkan PDF & Halaman Gambar Menjadi Satu Dokumen
                  </h1>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-md mx-auto leading-relaxed">
                    Seret file PDF maupun gambar (PNG, JPG, WebP) ke sini. Seragamkan ukuran halaman atau pertahankan ukuran asli tiap PDF, serta atur posisi beberapa gambar di dalam satu halaman.
                  </p>
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => mergeFileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Pilih PDF / Gambar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCreateBlankMultiImagePage()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <ImagePlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <span>Buat Halaman Multi-Gambar</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleDrive}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <HardDrive className="w-4 h-4" />
                      <span>Google Drive</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void addMergePdfBuffers(buildSamplePdfFilesForMerge())}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <span>Muat Contoh</span>
                    </button>
                  </div>
                  <p className="mt-5 text-xs text-slate-400 dark:text-slate-500">
                    Mendukung multi-PDF + multi-gambar dalam 1 halaman · Ukuran halaman seragam atau default
                  </p>
                </div>
              </div>
            ) : mergeView === 'by-file' ? (
              <div className="max-w-[1000px] mx-auto space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Seret kartu dokumen atau gunakan tombol panah untuk mengatur urutan penggabungan.
                  </span>
                  <div className="flex items-center gap-3 whitespace-nowrap">
                    <span className="font-mono tabular-nums">
                      Total {mergeFileStats.totalSelectedPages} halaman
                    </span>
                    <button
                      type="button"
                      onClick={() => setMergeView('by-page')}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      Susun & duplikat per halaman
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {mergeDocs.map((doc, idx) => {
                    const stats = mergeFileStats.perDocCounts.get(doc.id);
                    const previewKey = `doc-${doc.id}`;
                    const isImgPage = doc.kind === 'image-page';
                    const effDim = getEffectivePageDimensionsPt(
                      doc.pageDimensions[0]?.widthPt ?? 595,
                      doc.pageDimensions[0]?.heightPt ?? 842,
                      doc.rotationDelta,
                      sizeSettings,
                      mergeDocs
                    );

                    return (
                      <div
                        key={doc.id}
                        draggable
                        onDragStart={() => setDragMergeDocId(doc.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (!dragMergeDocId || dragMergeDocId === doc.id) return;
                          setMergeDocs((prev) => {
                            const from = prev.findIndex((d) => d.id === dragMergeDocId);
                            const to = prev.findIndex((d) => d.id === doc.id);
                            if (from === -1 || to === -1) return prev;
                            const next = [...prev];
                            const [moved] = next.splice(from, 1);
                            next.splice(to, 0, moved);
                            return next;
                          });
                          setDragMergeDocId(null);
                        }}
                        onDragEnd={() => setDragMergeDocId(null)}
                        className={`rounded-xl border bg-white dark:bg-[#111827] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-4 transition-colors ${
                          dragMergeDocId === doc.id
                            ? 'border-blue-500 opacity-60'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span
                            title="Seret untuk mengurutkan"
                            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-grab active:cursor-grabbing shrink-0"
                          >
                            <GripVertical className="w-4 h-4" />
                          </span>

                          <span className="w-6 text-xs font-mono tabular-nums font-semibold text-slate-400 dark:text-slate-500 shrink-0">
                            {String(idx + 1).padStart(2, '0')}
                          </span>

                          {/* Page 1 Thumbnail */}
                          <button
                            type="button"
                            onClick={() => {
                              if (isImgPage) {
                                openEditorForDoc(doc);
                              } else if (doc.buffer) {
                                void handlePreviewPage(
                                  previewKey,
                                  `${doc.fileName} — Halaman 1`,
                                  doc.buffer,
                                  1
                                );
                              }
                            }}
                            title={
                              isImgPage
                                ? 'Klik untuk mengatur posisi gambar pada halaman'
                                : 'Lihat pratinjau halaman 1'
                            }
                            className="relative w-14 h-[72px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center"
                          >
                            {doc.thumbnails[0] ? (
                              <img
                                src={doc.thumbnails[0]}
                                alt={doc.fileName}
                                className="max-w-full max-h-full object-contain transition-transform"
                                style={{
                                  transform: isImgPage ? undefined : `rotate(${doc.rotationDelta}deg)`,
                                }}
                              />
                            ) : (
                              <FileText className="w-5 h-5 text-slate-400" />
                            )}
                            {loadingPreviewKey === previewKey && (
                              <div className="absolute inset-0 bg-white/70 dark:bg-slate-900/70 flex items-center justify-center">
                                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                              </div>
                            )}
                          </button>

                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {doc.fileName}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              <span>
                                {isImgPage
                                  ? `${doc.placedImages?.length ?? 0} elemen · 1 hal`
                                  : `${doc.numPages} halaman`}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {ptToMm(effDim.widthPt).toFixed(0)} × {ptToMm(effDim.heightPt).toFixed(0)} mm
                              </span>
                              {!isImgPage && doc.fileSize > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatFileSize(doc.fileSize)}</span>
                                </>
                              )}
                              {!isImgPage && doc.rotationDelta !== 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-blue-600 dark:text-blue-400">
                                    Putar {doc.rotationDelta}°
                                  </span>
                                </>
                              )}
                            </div>

                            {isImgPage ? (
                              <div className="pt-1 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openEditorForDoc(doc)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-medium hover:bg-blue-100 dark:hover:bg-blue-950/70 transition-colors"
                                >
                                  <SlidersHorizontal className="w-3 h-3" />
                                  <span>Edit Tata Letak / Teks & Gambar</span>
                                </button>
                              </div>
                            ) : (
                              <div className="pt-1 flex flex-wrap items-center gap-2">
                                <label className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  Halaman:
                                </label>
                                <input
                                  type="text"
                                  value={doc.pageRangeInput}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setMergeDocs((prev) =>
                                      prev.map((d) =>
                                        d.id === doc.id ? { ...d, pageRangeInput: val } : d
                                      )
                                    );
                                  }}
                                  placeholder={`Semua (1-${doc.numPages})`}
                                  className={`w-40 px-2 py-1 rounded-md border text-xs font-mono bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 ${
                                    stats?.error
                                      ? 'border-red-400 focus:ring-red-500'
                                      : 'border-slate-200 dark:border-slate-700 focus:ring-blue-600'
                                  }`}
                                />
                                {stats?.error ? (
                                  <span className="text-[11px] text-red-600 dark:text-red-400">
                                    {stats.error}
                                  </span>
                                ) : (
                                  <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                                    {stats?.count ?? doc.numPages} hal diambil
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Document Actions */}
                        <div className="flex items-center gap-1 self-end sm:self-center shrink-0">
                          <button
                            type="button"
                            onClick={() => moveMergeDoc(idx, -1)}
                            disabled={idx === 0}
                            title="Geser ke atas"
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveMergeDoc(idx, 1)}
                            disabled={idx === mergeDocs.length - 1}
                            title="Geser ke bawah"
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void rotateMergeDoc(doc.id)}
                            title="Putar 90°"
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateMergeDoc(doc)}
                            title="Duplikat item"
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeMergeDoc(doc.id)}
                            title="Hapus"
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* MERGE BY-PAGE VIEW */
              <div className="max-w-[1200px] mx-auto space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Seret halaman untuk menyusun ulang, klik ikon gambar untuk mengedit posisi / menambah beberapa gambar di 1 halaman, duplikat, atau putar 90°.
                  </span>
                  <button
                    type="button"
                    onClick={syncMergePagesFromDocs}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                  >
                    Sinkronkan ulang dari daftar dokumen
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                  {mergePageItems.map((page, idx) => {
                    const sourceDoc = mergeDocs.find((d) => d.id === page.sourceDocId);
                    const previewKey = `page-${page.id}`;
                    const effDim = getEffectivePageDimensionsPt(
                      page.widthPt,
                      page.heightPt,
                      page.rotationDelta,
                      sizeSettings,
                      mergeDocs
                    );

                    return (
                      <div
                        key={page.id}
                        draggable
                        onDragStart={() => setDragMergePageId(page.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (!dragMergePageId || dragMergePageId === page.id) return;
                          setMergePageItems((prev) => {
                            const from = prev.findIndex((p) => p.id === dragMergePageId);
                            const to = prev.findIndex((p) => p.id === page.id);
                            if (from === -1 || to === -1) return prev;
                            const next = [...prev];
                            const [moved] = next.splice(from, 1);
                            next.splice(to, 0, moved);
                            return next;
                          });
                          setDragMergePageId(null);
                        }}
                        onDragEnd={() => setDragMergePageId(null)}
                        className={`rounded-xl border bg-white dark:bg-[#111827] overflow-hidden flex flex-col transition-colors cursor-grab active:cursor-grabbing ${
                          dragMergePageId === page.id
                            ? 'border-blue-500 opacity-60'
                            : 'border-slate-200 dark:border-slate-800 hover:border-blue-400/70'
                        }`}
                      >
                        <div className="relative p-3 bg-slate-100/80 dark:bg-slate-900/70 aspect-[4/4.8] flex items-center justify-center overflow-hidden">
                          <img
                            src={page.thumbnailUrl}
                            alt={`${page.sourceFileName} Hal ${page.pageNumber}`}
                            draggable={false}
                            className="max-w-full max-h-full object-contain paper-shadow bg-white pointer-events-none transition-transform"
                            style={{
                              transform:
                                page.sourceType === 'image-page'
                                  ? undefined
                                  : `rotate(${page.rotationDelta}deg)`,
                            }}
                          />
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-slate-900/80 text-white text-[10px] font-mono tabular-nums">
                            #{idx + 1}
                          </span>
                        </div>

                        <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-medium text-slate-900 dark:text-slate-100 truncate">
                              {page.sourceFileName}
                            </p>
                            <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {page.sourceType === 'image-page'
                                ? `${page.placedImages.length} elemen`
                                : `Asal Hal ${page.pageNumber}${
                                    page.placedImages.length > 0
                                      ? ` + ${page.placedImages.length} elemen`
                                      : ''
                                  }`}
                              {' · '}
                              {ptToMm(effDim.widthPt).toFixed(0)}×{ptToMm(effDim.heightPt).toFixed(0)}
                              {page.rotationDelta !== 0 ? ` · ${page.rotationDelta}°` : ''}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => moveMergePage(idx, -1)}
                                disabled={idx === 0}
                                title="Geser kiri"
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 text-[10px]"
                              >
                                ←
                              </button>
                              <button
                                type="button"
                                onClick={() => moveMergePage(idx, 1)}
                                disabled={idx === mergePageItems.length - 1}
                                title="Geser kanan"
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 text-[10px]"
                              >
                                →
                              </button>
                            </div>
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => openEditorForPage(page, idx)}
                                title="Edit tata letak, tambah gambar atau teks di halaman ini"
                                className={`p-1.5 rounded border transition-colors ${
                                  page.placedImages.length > 0
                                    ? 'border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                <ImagePlus className="w-3 h-3" />
                              </button>
                              {sourceDoc?.buffer && page.sourceType === 'pdf-page' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handlePreviewPage(
                                      previewKey,
                                      `${page.sourceFileName} — Hal ${page.pageNumber}`,
                                      sourceDoc.buffer!,
                                      page.pageNumber
                                    )
                                  }
                                  disabled={loadingPreviewKey === previewKey}
                                  title="Pratinjau"
                                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  {loadingPreviewKey === previewKey ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Eye className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => duplicateMergePage(idx)}
                                title="Duplikat halaman"
                                aria-label={`Duplikat halaman ${idx + 1}`}
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void rotateMergePage(page.id)}
                                title="Putar 90°"
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <RotateCw className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeMergePage(page.id)}
                                title="Hapus halaman"
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          ) : !splitDoc ? (
            /* SPLIT EMPTY STATE */
            <div className="h-full min-h-[420px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#111827]/90 p-8 sm:p-10 text-center">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                  <Scissors className="w-6 h-6" />
                </div>
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white text-balance">
                  Pecah & Ekstrak Halaman PDF Sesuai Kebutuhan
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                  Pisahkan dokumen PDF berdasarkan rentang halaman, setiap N halaman, atau tandai titik potong langsung di antara halaman.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => splitFileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Pilih File PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleDrive}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <HardDrive className="w-4 h-4" />
                    <span>Dari Google Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const s = buildSamplePdfForSplit();
                      void loadSplitPdfBuffer(s.buffer, s.fileName, s.size);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <span>Muat Contoh</span>
                  </button>
                </div>
                <p className="mt-5 text-xs text-slate-400 dark:text-slate-500">
                  Tanpa batas jumlah halaman · Unduh satuan PDF atau paket arsip .ZIP
                </p>
              </div>
            </div>
          ) : (
            /* SPLIT PAGE GRID */
            <div className="max-w-[1200px] mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {splitStrategy === 'cut-points'
                    ? 'Klik tombol gunting pada kartu halaman untuk menandai batas pemecahan antar bagian.'
                    : 'Seret kotak mouse untuk memilih banyak halaman, atau tahan Shift lalu klik untuk seleksi rentang.'}
                </span>
                {splitStrategy === 'ranges' && selectedSplitPages.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => applySelectedPagesToRangeInput(true)}
                      className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                    >
                      Ekstrak {selectedSplitPages.length} hal ke 1 PDF
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => applySelectedPagesToRangeInput(false)}
                      className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                    >
                      Pisah tiap halaman terpilih
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-5">
                {splitDoc.pages.map((page) => {
                  const groupIndex = pageGroupIndexMap.get(page.pageNumber);
                  const hasCutAfter = cutAfterPages.includes(page.pageNumber);
                  const previewKey = `split-${page.pageNumber}`;
                  const isLastPage = page.pageNumber === splitDoc.numPages;

                  return (
                    <div
                      key={page.pageNumber}
                      ref={(el) => {
                        if (el) splitCardRefs.current.set(page.pageNumber, el);
                        else splitCardRefs.current.delete(page.pageNumber);
                      }}
                      className={`rounded-xl border transition-colors bg-white dark:bg-[#111827] overflow-hidden flex flex-col ${
                        splitStrategy === 'ranges' && page.selected
                          ? 'border-blue-600 dark:border-blue-500 ring-1 ring-blue-600/20'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div
                        onClick={(e) => toggleSplitPageSelection(page.pageNumber, e)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleSplitPageSelection(page.pageNumber);
                          }
                        }}
                        className="relative p-4 bg-slate-100/80 dark:bg-slate-900/70 aspect-[4/4.6] flex items-center justify-center overflow-hidden cursor-pointer"
                      >
                        <img
                          src={page.thumbnailUrl}
                          alt={`Halaman ${page.pageNumber}`}
                          draggable={false}
                          className="max-w-full max-h-full object-contain paper-shadow bg-white pointer-events-none"
                        />

                        {splitStrategy === 'ranges' && (
                          <div className="absolute top-3 left-3 p-1 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400">
                            {page.selected ? (
                              <CheckSquare className="w-4 h-4" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                        )}
                      </div>

                      <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Halaman {page.pageNumber}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                            {groupIndex ? `Masuk Bagian ${groupIndex}` : 'Tidak disertakan'}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void handlePreviewPage(
                                previewKey,
                                `${splitDoc.fileName} — Halaman ${page.pageNumber}`,
                                splitDoc.buffer,
                                page.pageNumber
                              )
                            }
                            disabled={loadingPreviewKey === previewKey}
                            title="Pratinjau ukuran penuh"
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {loadingPreviewKey === previewKey ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {!isLastPage && (
                            <button
                              type="button"
                              onClick={() => toggleCutAfterPage(page.pageNumber)}
                              title={
                                hasCutAfter
                                  ? `Hapus batas potong setelah halaman ${page.pageNumber}`
                                  : `Potong setelah halaman ${page.pageNumber}`
                              }
                              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                                hasCutAfter && splitStrategy === 'cut-points'
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Scissors className="w-3 h-3" />
                              <span>
                                {hasCutAfter && splitStrategy === 'cut-points'
                                  ? 'Terpotong'
                                  : 'Potong'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Floating Marquee Selection Box */}
        {marqueeRect && (
          <div
            className="fixed z-50 pointer-events-none border border-blue-500 bg-blue-500/15 dark:bg-blue-400/20 rounded-xs"
            style={{
              left: marqueeRect.left,
              top: marqueeRect.top,
              width: marqueeRect.width,
              height: marqueeRect.height,
            }}
          />
        )}
      </main>

      {/* DESKTOP RIGHT INSPECTOR SIDEBAR */}
      <aside className="hidden lg:flex w-[305px] xl:w-[325px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {subMode === 'merge' ? 'Pengaturan Gabung PDF' : 'Pengaturan Pecah PDF'}
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {subMode === 'merge' ? (
            <>
              {/* Merge Output Filename */}
              <div className="space-y-1.5">
                <label
                  htmlFor="merge-output-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Nama File Hasil
                </label>
                <input
                  id="merge-output-name"
                  type="text"
                  value={mergeOutputName}
                  onChange={(e) => setMergeOutputName(e.target.value)}
                  placeholder="HSN-Gabungan.pdf"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {/* Page Size Mode: Default vs Uniform */}
              <div className="space-y-2.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Ukuran Halaman
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {(
                    [
                      { id: 'default', label: 'Default PDF' },
                      { id: 'uniform', label: 'Seragamkan' },
                    ] as Array<{ id: MergePageSizeMode; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSizeSettings((s) => ({ ...s, mode: opt.id }))}
                      className={`py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        sizeSettings.mode === opt.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {sizeSettings.mode === 'default'
                    ? 'Tiap PDF mempertahankan ukuran aslinya. Halaman gambar otomatis mengikuti ukuran acuan di bawah.'
                    : 'Semua halaman PDF & gambar akan diskalakan proporsional ke satu ukuran seragam.'}
                </p>

                {/* Reference / Uniform Size Preset */}
                <div className="space-y-1.5 pt-0.5">
                  <label
                    htmlFor="merge-page-preset"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    {sizeSettings.mode === 'uniform'
                      ? 'Ukuran Target Seragam'
                      : 'Ukuran Acuan Halaman Gambar'}
                  </label>
                  <select
                    id="merge-page-preset"
                    value={sizeSettings.preset}
                    onChange={(e) =>
                      setSizeSettings((s) => ({
                        ...s,
                        preset: e.target.value as UniformPagePreset,
                      }))
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {UNIFORM_PRESET_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {sizeSettings.preset !== 'match-first' && (
                    <div className="grid grid-cols-2 gap-1.5 pt-1">
                      {(
                        [
                          { id: 'portrait', label: 'Potret' },
                          { id: 'landscape', label: 'Lanskap' },
                        ] as Array<{ id: UniformOrientation; label: string }>
                      ).map((ori) => (
                        <button
                          key={ori.id}
                          type="button"
                          onClick={() =>
                            setSizeSettings((s) => ({ ...s, orientation: ori.id }))
                          }
                          className={`py-1.5 rounded-md border text-xs font-medium transition-colors ${
                            sizeSettings.orientation === ori.id
                              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {ori.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Ukuran acuan: {ptToMm(targetPageDimsPt.widthPt).toFixed(1)} ×{' '}
                    {ptToMm(targetPageDimsPt.heightPt).toFixed(1)} mm
                  </p>
                </div>
              </div>

              {/* Summary & Quick Management */}
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Item dimuat</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {mergeDocs.length} item
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Total halaman hasil</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {activeMergePageCount} halaman
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => mergeFileInputRef.current?.click()}
                    className="py-1.5 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    + Tambah PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => mergeImageInputRef.current?.click()}
                    className="py-1.5 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    + Tambah Gambar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateBlankMultiImagePage()}
                    className="col-span-2 py-1.5 px-2 rounded-md border border-blue-200 dark:border-blue-800/70 bg-blue-50/60 dark:bg-blue-950/30 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/60"
                  >
                    + Buat Halaman Multi-Gambar
                  </button>

                  {mergeDocs.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={sortMergeDocsAlphabetically}
                        disabled={mergeView !== 'by-file' || mergeDocs.length < 2}
                        className="py-1.5 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40"
                      >
                        Urutkan A–Z
                      </button>
                      <button
                        type="button"
                        onClick={reverseMergeDocs}
                        disabled={mergeDocs.length < 2 && mergePageItems.length < 2}
                        className="py-1.5 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40"
                      >
                        Balik Urutan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMergeDocs([]);
                          setMergePageItems([]);
                        }}
                        className="col-span-2 py-1.5 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        Kosongkan Daftar
                      </button>
                    </>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Active Split File Card */}
              {splitDoc && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {splitDoc.fileName}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                        {splitDoc.numPages} halaman · {formatFileSize(splitDoc.fileSize)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSplitDoc(null)}
                      title="Tutup dokumen"
                      className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => splitFileInputRef.current?.click()}
                    className="w-full py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    Ganti File PDF
                  </button>
                </div>
              )}

              {/* Split Strategy Selector */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Metode Pemecahan
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {(
                    [
                      { id: 'ranges', label: 'Rentang' },
                      { id: 'every-n', label: 'Tiap N Hal' },
                      { id: 'cut-points', label: 'Potong' },
                    ] as Array<{ id: SplitStrategy; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSplitStrategy(tab.id)}
                      className={`py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        splitStrategy === tab.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Strategy-specific Controls */}
              {splitStrategy === 'ranges' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Mode Hasil Rentang
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRangeExtractMode('separate-pdfs')}
                        className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                          rangeExtractMode === 'separate-pdfs'
                            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold">PDF Terpisah</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                          1 file per rentang
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRangeExtractMode('single-pdf')}
                        className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                          rangeExtractMode === 'single-pdf'
                            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold">1 File Ekstrak</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Gabung pilihan
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="split-range-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Rentang Halaman
                    </label>
                    <input
                      id="split-range-input"
                      type="text"
                      value={rangeInput}
                      onChange={(e) => setRangeInput(e.target.value)}
                      placeholder="Contoh: 1-2, 3-4, 5"
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-mono bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 ${
                        splitPlan.error
                          ? 'border-red-400 focus:ring-red-500'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-blue-600'
                      }`}
                    />
                    {splitPlan.error ? (
                      <p className="text-[11px] text-red-600 dark:text-red-400">
                        {splitPlan.error}
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Pisahkan dengan koma untuk membuat beberapa file, misal{' '}
                        <span className="font-mono">1-3, 4-6</span>.
                      </p>
                    )}

                    {splitDoc && selectedSplitPages.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          applySelectedPagesToRangeInput(rangeExtractMode === 'single-pdf')
                        }
                        className="w-full py-1.5 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                      >
                        Pakai {selectedSplitPages.length} Halaman Terpilih (
                        {formatPageNumberList(selectedSplitPages)})
                      </button>
                    )}
                  </div>
                </div>
              )}

              {splitStrategy === 'every-n' && (
                <div className="space-y-2">
                  <label
                    htmlFor="split-every-n"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Jumlah Halaman per File
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="split-every-n"
                      type="number"
                      min={1}
                      max={splitDoc ? splitDoc.numPages : 999}
                      value={everyN}
                      onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                      className="w-24 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setEveryN(n)}
                          className={`px-2.5 py-1.5 rounded-md border text-xs font-mono tabular-nums transition-colors ${
                            everyN === n
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {everyN === 1
                      ? 'Setiap halaman akan dipisahkan menjadi 1 file PDF tersendiri.'
                      : `Dokumen akan dibagi otomatis setiap ${everyN} halaman.`}
                  </p>
                </div>
              )}

              {splitStrategy === 'cut-points' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Titik Potong Aktif
                    </span>
                    {cutAfterPages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCutAfterPages([])}
                        className="text-[11px] text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                      >
                        Reset titik
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {cutAfterPages.length === 0
                      ? 'Klik tombol "Potong" pada kartu halaman di sebelah kiri untuk menentukan di mana dokumen harus dipisah.'
                      : `Dokumen dipotong setelah halaman: ${cutAfterPages.join(', ')}.`}
                  </p>
                </div>
              )}

              {/* Split Output File Preview List */}
              {splitDoc && splitPlan.groups.length > 0 && !splitPlan.error && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Pratinjau Hasil ({splitPlan.groups.length} file)
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-0.5">
                    {splitPlan.groups.map((grp) => (
                      <div
                        key={grp.id}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {grp.fileName}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {grp.label} · {grp.pageNumbers.length} hal
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDownloadSingleGroup(grp)}
                          disabled={downloadingGroupId === grp.id}
                          title={`Unduh ${grp.fileName}`}
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-600 hover:text-white hover:border-blue-600 transition-colors shrink-0"
                        >
                          {downloadingGroupId === grp.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </aside>

      {/* MOBILE STICKY BOTTOM EDIT DOCK */}
      <MobileToolDock
        activeToolId={mobileDockTool}
        onSelectTool={setMobileDockTool}
        tools={
          subMode === 'merge'
            ? ([
                {
                  id: 'merge-files',
                  label: 'Tambah & Urutan',
                  icon: FilePlus2,
                  badge: mergeDocs.length,
                  content: (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => mergeFileInputRef.current?.click()}
                          className="py-2 px-3 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                        >
                          + Tambah PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => mergeImageInputRef.current?.click()}
                          className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                        >
                          + Tambah Gambar
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCreateBlankMultiImagePage()}
                        className="w-full py-2 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 text-xs font-semibold"
                      >
                        + Buat Halaman Multi-Gambar
                      </button>
                      {mergeDocs.length > 0 && (
                        <div className="grid grid-cols-3 gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={sortMergeDocsAlphabetically}
                            disabled={mergeView !== 'by-file' || mergeDocs.length < 2}
                            className="py-1.5 px-2 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium disabled:opacity-40"
                          >
                            Urut A–Z
                          </button>
                          <button
                            type="button"
                            onClick={reverseMergeDocs}
                            disabled={mergeDocs.length < 2 && mergePageItems.length < 2}
                            className="py-1.5 px-2 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium disabled:opacity-40"
                          >
                            Balik Urutan
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMergeDocs([]);
                              setMergePageItems([]);
                            }}
                            className="py-1.5 px-2 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-red-600"
                          >
                            Kosongkan
                          </button>
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  id: 'merge-paper',
                  label: 'Ukuran Kertas & Nama',
                  icon: SlidersHorizontal,
                  content: (
                    <div className="space-y-3">
                      <input
                        type="text"
                        value={mergeOutputName}
                        onChange={(e) => setMergeOutputName(e.target.value)}
                        placeholder="HSN-Gabungan.pdf"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
                        {(
                          [
                            { id: 'default', label: 'Default PDF' },
                            { id: 'uniform', label: 'Seragamkan' },
                          ] as Array<{ id: MergePageSizeMode; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSizeSettings((s) => ({ ...s, mode: opt.id }))}
                            className={`py-1.5 rounded text-xs font-medium ${
                              sizeSettings.mode === opt.id
                                ? 'bg-white dark:bg-slate-800 shadow-xs'
                                : 'text-slate-500'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <select
                        value={sizeSettings.preset}
                        onChange={(e) =>
                          setSizeSettings((s) => ({
                            ...s,
                            preset: e.target.value as UniformPagePreset,
                          }))
                        }
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                      >
                        {UNIFORM_PRESET_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ),
                },
              ] satisfies MobileDockTool[])
            : ([
                {
                  id: 'split-strategy',
                  label: 'Metode Pecah',
                  icon: Scissors,
                  badge: splitPlan.groups.length,
                  content: (
                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
                        {(
                          [
                            { id: 'ranges', label: 'Rentang' },
                            { id: 'every-n', label: 'Tiap N Hal' },
                            { id: 'cut-points', label: 'Potong' },
                          ] as Array<{ id: SplitStrategy; label: string }>
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setSplitStrategy(tab.id)}
                            className={`py-1.5 rounded text-xs font-medium ${
                              splitStrategy === tab.id
                                ? 'bg-white dark:bg-slate-800 shadow-xs'
                                : 'text-slate-500'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                      {splitStrategy === 'ranges' && (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setRangeExtractMode('separate-pdfs')}
                              className={`py-1.5 px-2 rounded-lg border text-xs font-semibold ${
                                rangeExtractMode === 'separate-pdfs'
                                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              PDF Terpisah
                            </button>
                            <button
                              type="button"
                              onClick={() => setRangeExtractMode('single-pdf')}
                              className={`py-1.5 px-2 rounded-lg border text-xs font-semibold ${
                                rangeExtractMode === 'single-pdf'
                                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              1 File Ekstrak
                            </button>
                          </div>
                          <input
                            type="text"
                            value={rangeInput}
                            onChange={(e) => setRangeInput(e.target.value)}
                            placeholder="Contoh: 1-2, 3-4"
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                          />
                        </div>
                      )}
                      {splitStrategy === 'every-n' && (
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            max={splitDoc ? splitDoc.numPages : 999}
                            value={everyN}
                            onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                            className="w-24 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-mono"
                          />
                          {[1, 2, 3, 5].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setEveryN(n)}
                              className={`px-2.5 py-1.5 rounded border text-xs font-mono ${
                                everyN === n
                                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      )}
                      {splitStrategy === 'cut-points' && (
                        <p className="text-xs text-slate-500">
                          {cutAfterPages.length === 0
                            ? 'Ketuk tombol "Potong" pada kartu halaman di kanvas atas.'
                            : `Diputus setelah halaman: ${cutAfterPages.join(', ')}`}
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  id: 'split-files',
                  label: 'File & Hasil',
                  icon: Layers,
                  badge: splitPlan.groups.length,
                  content: (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => splitFileInputRef.current?.click()}
                        className="w-full py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                      >
                        {splitDoc ? `Ganti PDF (${splitDoc.fileName})` : 'Pilih File PDF'}
                      </button>
                      {splitDoc && splitPlan.groups.length > 0 && !splitPlan.error && (
                        <div className="space-y-1.5">
                          {splitPlan.groups.map((grp) => (
                            <div
                              key={grp.id}
                              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-medium truncate">{grp.fileName}</p>
                                <p className="text-[10px] font-mono text-slate-500">
                                  {grp.label} · {grp.pageNumbers.length} hal
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDownloadSingleGroup(grp)}
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ),
                },
              ] satisfies MobileDockTool[])
        }
      />

      {/* Interactive Page Image Position Editor Modal */}
      {editorTarget && (
        <MergeImagePageEditorModal
          open={Boolean(editorTarget)}
          title={editorTarget.title}
          sourceType={editorTarget.sourceType}
          baseThumbnailUrl={editorTarget.baseThumbnailUrl}
          pageWidthPt={editorTarget.widthPt}
          pageHeightPt={editorTarget.heightPt}
          initialImages={editorTarget.placedImages}
          onClose={() => setEditorTarget(null)}
          onSave={(imgs) => void handleSaveEditorImages(imgs)}
          onNotify={onNotify}
        />
      )}

      {/* High-Resolution Lightbox Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-8"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] w-full bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums min-w-0">
                <span className="font-sans font-semibold text-slate-900 dark:text-white truncate">
                  {previewModal.title}
                </span>
                <span aria-hidden="true">·</span>
                <span className="shrink-0">
                  {previewModal.width} × {previewModal.height} px
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                aria-label="Tutup pratinjau"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-6 canvas-desk-bg flex items-center justify-center">
              <img
                src={previewModal.dataUrl}
                alt={previewModal.title}
                className="max-w-full max-h-[74vh] object-contain paper-shadow bg-white"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
