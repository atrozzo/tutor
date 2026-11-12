declare module "heic-convert" {
  /** Convert a HEIC/HEIF image to JPEG or PNG. Quality 0..1 (JPEG only). */
  export default function convert(options: { buffer: Buffer | Uint8Array; format: "JPEG" | "PNG"; quality?: number }): Promise<ArrayBuffer>;
}
