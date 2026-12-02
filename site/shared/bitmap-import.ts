import type { BitmapPixels } from './bitmap-pixels';

export async function validateImage(file: File) {
    if (file.size > 12 * 1024 * 1024) throw Error('Choose a bitmap smaller than 12 MB.');
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const png = header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47;
    const jpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const webp = String.fromCharCode(...header.slice(0, 4)) === 'RIFF' && String.fromCharCode(...header.slice(8)) === 'WEBP';
    if (!png && !jpeg && !webp) throw Error('Choose a PNG, JPEG or WebP image.');
}

export async function decodeBitmap(url: string) {
    const image = new Image();
    image.src = url;
    try { await image.decode(); }
    catch { throw Error('This bitmap could not be decoded. Try another copy of the image.'); }
    const w = image.naturalWidth, h = image.naturalHeight;
    if (w * h > 32_000_000) throw Error('Choose an image smaller than 32 megapixels.');
    return image;
}

export async function readPixels(url: string, resolution: number): Promise<BitmapPixels> {
    const image = await decodeBitmap(url);
    const w = image.naturalWidth, h = image.naturalHeight;
    const scale = Math.min(1, resolution / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('This browser could not read the bitmap.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { width, height, data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width, height, data };
}
