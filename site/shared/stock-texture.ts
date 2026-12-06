import * as T from 'three';

export function stockTexture(size: number) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 250; i++) {
        ctx.strokeStyle = `rgba(90,48,18,${.025 + (i % 7) * .006})`;
        ctx.beginPath();
        for (let x = 0; x <= 512; x += 8) {
            const y = i * 2.1 + Math.sin(x / 100 + i * .13) * 2 + Math.sin(x / 37 + i) * .5;
            x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
    }
    const texture = new T.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    const grainScale = 1 / size;
    texture.repeat.set(grainScale, grainScale);
    texture.colorSpace = T.SRGBColorSpace;
    return texture;
}
