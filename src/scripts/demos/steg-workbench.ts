interface CodecMeasure {
  usablePixels: number;
  totalBytes: number;
  capacity: number;
  canStoreFrame: boolean;
}

interface CodecInspectResult {
  status: 'found' | 'absent' | 'damaged' | 'unsupported';
  message?: string;
  messageBytes?: number;
  usedPixels?: number;
  reason?: string;
}

interface StegCodec {
  measure(rgba: Uint8ClampedArray): CodecMeasure;
  pixelsForBytes(messageBytes: number): number;
  byteLength(message: string): number;
  embed(rgba: Uint8ClampedArray, message: string): { data: Uint8ClampedArray; messageBytes: number; usedPixels: number };
  inspect(rgba: Uint8ClampedArray): CodecInspectResult;
}

declare global {
  interface Window {
    SteganographyCodec?: StegCodec;
  }
}

const PRESETS: Record<string, { url: string; name: string; defaultMsg: string }> = {
  quad: {
    url: '/assets/images/album/fpv-gold-quad.webp',
    name: 'fpv-race-quad',
    defaultMsg:
      'VTX_TELEMETRY_LOG // CALLSIGN: ROSS_DOUGLAS // CH: R8 5917MHz // 2-BIT LSB STEGO PAYLOAD VERIFIED VIA CRC-32.',
  },
  balrog: {
    url: '/assets/images/album/mini-balrog.webp',
    name: 'balrog-osl-mini',
    defaultMsg: 'SHADOW_AND_FLAME // OSL PAINTING NOTES HIDDEN IN LEAST-SIGNIFICANT RGB CHANNELS.',
  },
  spire: {
    url: '/assets/images/album/climb-desert-spire.webp',
    name: 'desert-sandstone-spire',
    defaultMsg: 'SUMMIT_REGISTER // PITCH 04 TOP-OUT // COORDINATES ENCODED LOSSLESSLY IN PNG.',
  },
};

export function initStegWorkbench(): void {
  const demo = document.querySelector<HTMLElement>('[data-steg-workbench]');
  const codec = window.SteganographyCodec;
  if (!demo || !codec || demo.dataset.bound === 'true') return;
  demo.dataset.bound = 'true';

  const upload = demo.querySelector<HTMLInputElement>('[data-steg-upload]')!;
  const viewCanvas = demo.querySelector<HTMLCanvasElement>('[data-steg-canvas]')!;
  const viewCtx = viewCanvas.getContext('2d')!;
  const stageWrap = demo.querySelector<HTMLElement>('[data-steg-stage]')!;
  const xrayHandle = demo.querySelector<HTMLElement>('[data-xray-line]')!;
  const xraySlider = demo.querySelector<HTMLInputElement>('[data-xray-slider]')!;
  const placeholder = demo.querySelector<HTMLElement>('[data-steg-placeholder]')!;

  const messageInput = demo.querySelector<HTMLTextAreaElement>('[data-steg-message]')!;
  const fillDumpBtn = demo.querySelector<HTMLButtonElement>('[data-steg-fill-dump]');
  const embedBtn = demo.querySelector<HTMLButtonElement>('[data-steg-embed]')!;
  const revealBtn = demo.querySelector<HTMLButtonElement>('[data-steg-reveal]')!;
  const downloadLink = demo.querySelector<HTMLAnchorElement>('[data-steg-download]')!;
  const statusEl = demo.querySelector<HTMLElement>('[data-steg-status]')!;
  const revealedArea = demo.querySelector<HTMLTextAreaElement>('[data-steg-revealed]')!;
  const revealWrap = demo.querySelector<HTMLElement>('[data-steg-reveal-result]')!;

  const dimEl = demo.querySelector<HTMLElement>('[data-steg-dimensions]')!;
  const capEl = demo.querySelector<HTMLElement>('[data-steg-capacity]')!;
  const usedEl = demo.querySelector<HTMLElement>('[data-steg-used]')!;
  const sizeNoteEl = demo.querySelector<HTMLElement>('[data-steg-message-size]')!;
  const presetBtns = Array.from(demo.querySelectorAll<HTMLButtonElement>('[data-steg-preset]'));

  // Offscreen lossless canvas holding untouched carrier/embedded RGBA pixels for PNG export
  const rawCanvas = document.createElement('canvas');
  const rawCtx = rawCanvas.getContext('2d', { willReadFrequently: true })!;

  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_PIXELS = 16000000;

  let pixels: ImageData | null = null;
  let xrayBuffer: ImageData | null = null;
  let capacity: CodecMeasure | null = null;
  let activeUsedPixels = 0;
  let splitRatio = 0.52;
  let outputURL: string | null = null;
  let busy = false;
  let filename = 'hidden-message';
  let revision = 0;

  function say(text: string, isError = false): void {
    statusEl.textContent = text;
    statusEl.classList.toggle('is-error', isError);
  }

  function clearDownload(): void {
    if (outputURL) URL.revokeObjectURL(outputURL);
    outputURL = null;
    downloadLink.hidden = true;
    downloadLink.removeAttribute('href');
  }

  function clearRevealed(): void {
    revealedArea.value = '';
    revealWrap.hidden = true;
  }

  /**
   * Builds the amplified 2-bit LSB Neon X-Ray ImageData from `pixels`:
   * Extracts (R & 3), (G & 3), (B & 3). Opaque pixels storing the active payload
   * glow in bright Night-Cam phosphor/cyan so the embedded UTF-8 region is unmistakable!
   */
  function rebuildXrayBuffer(): void {
    if (!pixels) {
      xrayBuffer = null;
      return;
    }
    const w = pixels.width;
    const h = pixels.height;
    const src = pixels.data;
    const out = new ImageData(w, h);
    const dst = out.data;

    let opaqueSeen = 0;
    for (let i = 0; i < src.length; i += 4) {
      const r2 = src[i] & 3;
        const g2 = src[i + 1] & 3;
      const b2 = src[i + 2] & 3;
      const a = src[i + 3];

      const isPayload = a === 255 && opaqueSeen < activeUsedPixels;
      if (a === 255) opaqueSeen += 1;

      if (isPayload) {
        // High-contrast neon phosphor highlight on active payload bits
        const energy = (r2 + g2 + b2) / 9;
        dst[i] = Math.round(25 + r2 * 45);
        dst[i + 1] = Math.round(95 + energy * 160);
        dst[i + 2] = Math.round(45 + b2 * 65);
        dst[i + 3] = 255;
      } else {
        // Ambient 2-bit carrier noise floor amplified 85x in cool midnight-emerald
        dst[i] = r2 * 38;
        dst[i + 1] = g2 * 64;
        dst[i + 2] = b2 * 58 + 14;
        dst[i + 3] = 255;
      }
    }
    xrayBuffer = out;
  }

  /**
   * Composites normal pixels on [0 .. splitX] and LSB X-Ray pixels on [splitX .. width],
   * plus a horizontal payload-boundary tick line on the X-Ray side when a payload is present.
   */
  function renderSplitCanvas(): void {
    if (!pixels || !xrayBuffer) return;
    const w = pixels.width;
    const h = pixels.height;
    if (viewCanvas.width !== w || viewCanvas.height !== h) {
      viewCanvas.width = w;
      viewCanvas.height = h;
    }

    const splitX = Math.max(0, Math.min(w, Math.round(w * splitRatio)));
    viewCtx.putImageData(pixels, 0, 0, 0, 0, splitX, h);
    if (splitX < w) {
      viewCtx.putImageData(xrayBuffer, 0, 0, splitX, 0, w - splitX, h);

      // Draw payload end row indicator on the X-Ray half if a watermark is embedded
      if (activeUsedPixels > 0) {
        const approxEndRow = Math.min(h - 2, Math.max(2, Math.ceil(activeUsedPixels / w)));
        viewCtx.strokeStyle = '#ffb020';
        viewCtx.lineWidth = Math.max(1.5, h / 280);
        viewCtx.setLineDash([6, 4]);
        viewCtx.beginPath();
        viewCtx.moveTo(splitX, approxEndRow);
        viewCtx.lineTo(w, approxEndRow);
        viewCtx.stroke();
        viewCtx.setLineDash([]);
      }
    }

    xrayHandle.style.left = `${(splitRatio * 100).toFixed(1)}%`;
  }

  function updateControls(): void {
    const bytes = codec!.byteLength(messageInput.value);
    const over = !!capacity && (!capacity.canStoreFrame || bytes > capacity.capacity);
    embedBtn.disabled = busy || !pixels || !capacity?.canStoreFrame || !bytes || over;
    revealBtn.disabled = busy || !pixels;
    messageInput.disabled = busy;

    sizeNoteEl.textContent = capacity
      ? `${bytes.toLocaleString()} UTF-8 bytes · ${codec!.pixelsForBytes(bytes).toLocaleString()} storage px needed / ${capacity.usablePixels.toLocaleString()} available`
      : `${bytes.toLocaleString()} UTF-8 bytes · choose or select a carrier image`;
    sizeNoteEl.classList.toggle('is-error', over);
  }

  function applyDetection(result: CodecInspectResult): void {
    activeUsedPixels = result.status === 'found' && result.usedPixels ? result.usedPixels : 0;
    usedEl.textContent = activeUsedPixels ? `${activeUsedPixels.toLocaleString()} px` : '0 px';
    rebuildXrayBuffer();
    renderSplitCanvas();

    if (result.status === 'found') {
      say(
        `Watermark detected: ${result.messageBytes?.toLocaleString()} UTF-8 bytes across ${activeUsedPixels.toLocaleString()} pixels. Drag the LSB X-Ray bar or click Reveal message.`,
      );
    } else if (result.status === 'absent') {
      say(
        capacity?.canStoreFrame
          ? 'Clean carrier loaded (no watermark yet). Type a payload and click Embed message.'
          : 'Too few opaque pixels to store a watermark frame.',
      );
    } else {
      say(result.reason || 'Damaged watermark.', true);
    }
  }

  async function loadImageUrl(url: string, baseName: string, autoEmbedMsg?: string): Promise<void> {
    const req = ++revision;
    clearDownload();
    clearRevealed();
    busy = true;
    updateControls();
    say('Decoding carrier image…');

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
      await img.decode();
      if (req !== revision) return;

      if (img.naturalWidth * img.naturalHeight > MAX_PIXELS) {
        throw new Error('Choose an image with at most 16 million pixels.');
      }

      rawCanvas.width = img.naturalWidth;
      rawCanvas.height = img.naturalHeight;
      rawCtx.drawImage(img, 0, 0);
      pixels = rawCtx.getImageData(0, 0, rawCanvas.width, rawCanvas.height);
      capacity = codec!.measure(pixels.data);
      filename = baseName;

      if (autoEmbedMsg && capacity.canStoreFrame) {
        messageInput.value = autoEmbedMsg;
        const embedded = codec!.embed(pixels.data, autoEmbedMsg);
        pixels = new ImageData(new Uint8ClampedArray(embedded.data), pixels.width, pixels.height);
        rawCtx.putImageData(pixels, 0, 0);
      }

      placeholder.hidden = true;
      viewCanvas.hidden = false;
      xrayHandle.hidden = false;
      dimEl.textContent = `${rawCanvas.width.toLocaleString()} × ${rawCanvas.height.toLocaleString()}`;
      capEl.textContent = `${capacity.capacity.toLocaleString()} bytes`;

      applyDetection(codec!.inspect(pixels.data));
    } catch (err) {
      if (req !== revision) return;
      say(err instanceof Error ? err.message : 'Unable to read image.', true);
    } finally {
      if (req === revision) {
        busy = false;
        updateControls();
      }
    }
  }

  // Preset Carrier Buttons
  for (const btn of presetBtns) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.stegPreset!;
      const p = PRESETS[key];
      if (!p) return;
      for (const b of presetBtns) b.classList.toggle('primary', b === btn);
      void loadImageUrl(p.url, p.name, p.defaultMsg);
    });
  }

  // Custom File Upload
  upload.addEventListener('change', async () => {
    const file = upload.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      say('Choose an image smaller than 20 MB.', true);
      return;
    }
    for (const b of presetBtns) b.classList.remove('primary');
    const blobUrl = URL.createObjectURL(file);
    try {
      await loadImageUrl(blobUrl, file.name.replace(/\.[^.]+$/, '') || 'image');
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  });

  // Fill multi-KB telemetry block so visitors can watch a large glowing band fill the top of the X-Ray view!
  fillDumpBtn?.addEventListener('click', () => {
    const lines = [
      '=== FPV FLIGHT BLACKBOX // LSB PAYLOAD DUMP ===',
      'OPERATOR: ROSS DOUGLAS | RIG: 5-INCH CARBON RACE | LINK: HDZERO R8 5917MHZ',
    ];
    for (let i = 0; i < 95; i++) {
      lines.push(
        `FRAME_${String(i).padStart(3, '0')} :: GYRO=(${(Math.sin(i) * 240).toFixed(1)}, ${(Math.cos(i) * 180).toFixed(1)}) VBAT=16.${6 - (i % 5)}V CRC=OK`,
      );
    }
    messageInput.value = lines.join('\n');
    clearDownload();
    updateControls();
    say('Loaded ~8 KB blackbox log into editor — click Embed message to watch the LSB X-Ray band expand!');
  });

  messageInput.addEventListener('input', () => {
    clearDownload();
    updateControls();
  });

  embedBtn.addEventListener('click', async () => {
    if (embedBtn.disabled || !pixels) return;
    const req = revision;
    clearDownload();
    clearRevealed();
    busy = true;
    updateControls();
    say('Encoding UTF-8 payload into 2-bit RGB planes and generating lossless PNG…');

    try {
      const result = codec!.embed(pixels.data, messageInput.value);
      pixels = new ImageData(new Uint8ClampedArray(result.data), pixels.width, pixels.height);
      rawCtx.putImageData(pixels, 0, 0);
      activeUsedPixels = result.usedPixels;
      usedEl.textContent = `${result.usedPixels.toLocaleString()} px`;
      rebuildXrayBuffer();
      renderSplitCanvas();

      window.dispatchEvent(new CustomEvent('fpv:load-spike', { detail: { load: 0.6 } }));

      const blob = await new Promise<Blob | null>((resolve) => rawCanvas.toBlob(resolve, 'image/png'));
      if (req !== revision) return;
      if (!blob) throw new Error('PNG encoding failed.');

      outputURL = URL.createObjectURL(blob);
      downloadLink.href = outputURL;
      downloadLink.download = `${filename}-hidden.png`;
      downloadLink.hidden = false;

      say(
        `Embedded ${result.messageBytes.toLocaleString()} bytes across ${result.usedPixels.toLocaleString()} pixels (dashed amber line marks payload boundary in X-Ray!).`,
      );
    } catch (err) {
      if (req === revision) say(err instanceof Error ? err.message : 'Embed error', true);
    } finally {
      if (req === revision) {
        busy = false;
        updateControls();
      }
    }
  });

  revealBtn.addEventListener('click', () => {
    if (!pixels || busy) return;
    clearRevealed();
    const res = codec!.inspect(pixels.data);
    applyDetection(res);
    if (res.status === 'found' && res.message !== undefined) {
      revealedArea.value = res.message;
      revealWrap.hidden = false;
      say('Payload decoded and CRC-32 integrity verified!');
    }
  });

  // Draggable X-Ray Split Bar + Range Input Sync
  const setSplit = (ratio: number) => {
    splitRatio = Math.max(0, Math.min(1, ratio));
    xraySlider.value = String(Math.round(splitRatio * 100));
    renderSplitCanvas();
  };

  xraySlider.addEventListener('input', () => {
    setSplit(Number(xraySlider.value) / 100);
  });

  let draggingSplit = false;
  const scrubStage = (clientX: number) => {
    const rect = viewCanvas.getBoundingClientRect();
    if (!rect.width) return;
    setSplit((clientX - rect.left) / rect.width);
  };

  stageWrap.addEventListener('pointerdown', (e) => {
    if (!pixels) return;
    draggingSplit = true;
    stageWrap.setPointerCapture(e.pointerId);
    scrubStage(e.clientX);
  });

  stageWrap.addEventListener('pointermove', (e) => {
    if (!draggingSplit) return;
    scrubStage(e.clientX);
  });

  stageWrap.addEventListener('pointerup', () => {
    draggingSplit = false;
  });

  // Boot immediately with Preset 1 (5" FPV Quad + pre-embedded payload!) so X-Ray works on arrival
  const defaultPreset = PRESETS.quad;
  void loadImageUrl(defaultPreset.url, defaultPreset.name, defaultPreset.defaultMsg);

  document.addEventListener('astro:before-swap', clearDownload, { once: true });
}
