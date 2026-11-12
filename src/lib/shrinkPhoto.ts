/** Longest side of a photo sent for reading: plenty for handwriting, and well under the AI's image limit. */
export const MAX_PHOTO_SIDE = 2000;

/**
 * A camera photo made smaller in the browser before upload (S32): at most
 * MAX_PHOTO_SIDE pixels on its longest side, as JPEG, turned the right way up.
 * Files the browser can't decode (e.g. HEIC outside Safari) are sent as they are;
 * the server converts them.
 */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // transparent PNGs become white, not black, as JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob && blob.size < file.size * 1.5 ? blob : file;
  } catch {
    return file;
  }
}
