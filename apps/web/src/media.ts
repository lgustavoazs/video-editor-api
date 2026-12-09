import { PREVIEW_PHOTO_MAX_SIDE, previewPhotoSize } from "./lib.ts";

/** Leitura de dimensões e duração no navegador, conversão de HEIC e redução de fotos. */

export function imageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("Não foi possível abrir a imagem"));
    img.src = url;
  });
}

export function videoInfo(url: string): Promise<{ width: number; height: number; duration: number }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
    v.onerror = () => reject(new Error("Não foi possível abrir o vídeo neste navegador"));
    v.src = url;
  });
}

export function audioDuration(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const a = document.createElement("audio");
    a.preload = "metadata";
    a.onloadedmetadata = () => resolve(a.duration);
    a.onerror = () => reject(new Error("Não foi possível abrir o áudio neste navegador"));
    a.src = url;
  });
}

/**
 * Converte HEIC/HEIF (padrão do iPhone) em JPEG. A biblioteca (LGPL) é carregada
 * só quando aparece um arquivo HEIC, como um arquivo separado.
 */
export async function heicToJpeg(file: File): Promise<File> {
  const { heicTo } = await import("heic-to/csp");
  const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.92 });
  const name = file.name.replace(/\.(heic|heif)$/i, "") + ".jpg";
  return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
}

/**
 * Reduz uma foto JPEG para a pré-visualização (maior lado de `maxSide` px, JPEG 85%): a miniatura
 * não precisa do original e o envio fica muito mais rápido. A orientação do EXIF é aplicada aos
 * pixels (o arquivo novo não tem EXIF); o foco e o zoom são frações da foto e valem igual.
 * Outros formatos, fotos já pequenas e qualquer falha devolvem o arquivo original.
 */
export async function shrinkPhoto(file: File, maxSide = PREVIEW_PHOTO_MAX_SIDE): Promise<File> {
  if (file.type !== "image/jpeg") return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const size = previewPhotoSize(bitmap.width, bitmap.height, maxSide);
    if (!size) return file;
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
