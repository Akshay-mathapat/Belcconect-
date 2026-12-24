/**
 * Client-side image compression helper to keep uploads well under Vercel's ~4.5 MB request body limit
 * while preserving readability for chat attachments and profile logos.
 */
export const MAX_SERVER_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (safe under Vercel 4.5 MB body limit)

export async function compressImageForUpload(
  file: File,
  options: { maxDimension?: number; targetBytes?: number; quality?: number } = {}
): Promise<File> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return file;
  }

  const compressibleTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
  const targetBytes = options.targetBytes ?? 2.5 * 1024 * 1024;
  if (!compressibleTypes.has(file.type) || file.size <= targetBytes) {
    return file;
  }

  const maxDimension = options.maxDimension ?? 1920;
  let quality = options.quality ?? 0.82;

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = async () => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          const scale = Math.min(maxDimension / width, maxDimension / height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        const outputType = file.type === "image/png" ? "image/webp" : file.type;
        const toBlob = (q: number) =>
          new Promise<Blob | null>((res) => canvas.toBlob(res, outputType, q));

        let blob = await toBlob(quality);
        while (blob && blob.size > MAX_SERVER_UPLOAD_BYTES && quality > 0.45) {
          quality -= 0.12;
          blob = await toBlob(quality);
        }

        URL.revokeObjectURL(objectUrl);
        if (!blob || blob.size >= file.size) {
          resolve(file);
          return;
        }

        const ext = outputType === "image/webp" ? "webp" : "jpg";
        const baseName = file.name.replace(/\.[^.]+$/, "");
        resolve(new File([blob], `${baseName}.${ext}`, { type: outputType, lastModified: Date.now() }));
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };

    img.src = objectUrl;
  });
}

/**
 * Higher-resolution preset for KYC/eKYC identity documents so text remains sharp & readable
 * while staying well below Vercel's ~4.5 MB request body limit.
 */
export async function compressDocumentImageForUpload(file: File): Promise<File> {
  return compressImageForUpload(file, {
    maxDimension: 2200,
    targetBytes: 2.0 * 1024 * 1024,
    quality: 0.88,
  });
}
