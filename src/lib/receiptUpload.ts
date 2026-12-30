export interface ReceiptUpload {
  amountUsd: string;
  reference: string;
  fileName: string;
  mimeType: string;
  contentBase64: string;
}

/** Read a chosen file into the shape the receipt endpoints expect. */
export function readFile(file: File): Promise<Pick<ReceiptUpload, 'fileName' | 'mimeType' | 'contentBase64'>> {
  return new Promise((resolve, reject) => {
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('The file must be smaller than 5 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.onload = () =>
      resolve({
        fileName: file.name,
        mimeType: file.type,
        contentBase64: String(reader.result).split(',')[1] ?? '',
      });
    reader.readAsDataURL(file);
  });
}
