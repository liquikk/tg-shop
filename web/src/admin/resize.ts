/**
 * Уменьшает фото перед загрузкой: до 1440 px по длинной стороне, JPEG/WebP.
 * Заодно отбрасываются метаданные (в том числе GPS-координаты с телефона).
 */
export async function resizeImage(file: File, maxSide = 1440, quality = 0.86): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  let w: number, h: number, source: CanvasImageSource;
  if (bitmap) {
    w = bitmap.width;
    h = bitmap.height;
    source = bitmap;
  } else {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось открыть фото'));
      el.src = URL.createObjectURL(file);
    });
    w = img.naturalWidth;
    h = img.naturalHeight;
    source = img;
  }
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  bitmap?.close();
  const toBlob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const blob = (await toBlob('image/webp')) ?? (await toBlob('image/jpeg'));
  if (!blob) throw new Error('Не удалось обработать фото');
  // Старые Safari вместо WebP молча отдают PNG — тогда лучше JPEG
  if (blob.type === 'image/png') return (await toBlob('image/jpeg')) ?? blob;
  return blob;
}
