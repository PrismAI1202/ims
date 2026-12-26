// What a certificate upload may be. Shared by the file field (checked the moment a file is picked, so a big one is never sent) and the
// server (storage.ts checks again). next.config.ts lets a form carry a little more than this, for the form's own fields.
export const MAX_UPLOAD_MB = 5;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const UPLOAD_ACCEPT = ".pdf,.png,.jpg,.jpeg";
export const UPLOAD_HINT = `PDF, PNG or JPG, up to ${MAX_UPLOAD_MB} MB`;

export const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Why a picked file can't be used, or null when it can. */
export function uploadProblem(file: { name: string; size: number }): string | null {
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return "Choose a PDF, PNG or JPG file.";
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) return `${file.name} is ${fileSize(file.size)}. The limit is ${MAX_UPLOAD_MB} MB: scan it at a lower resolution, or type the certificate reference instead.`;
  return null;
}
