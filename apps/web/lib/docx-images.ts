// Image helpers for the Word (.docx) documents: a picture or a QR code as PNG bytes.

/** An image as PNG bytes and its size, or null (missing, blocked, broken). */
export async function pngOf(src: string): Promise<{ data: Uint8Array; w: number; h: number } | null> {
  try {
    const res = await fetch(src, { mode: "cors" });
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    return blob ? { data: new Uint8Array(await blob.arrayBuffer()), w: bmp.width, h: bmp.height } : null;
  } catch {
    return null;   // the document is made without it
  }
}

export async function qrPng(code: string): Promise<Uint8Array | null> {
  try {
    const QRCode = (await import("qrcode")).default;
    const url = await QRCode.toDataURL(code, { errorCorrectionLevel: "M", margin: 1, width: 300 });
    const bin = atob(url.split(",")[1]);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
