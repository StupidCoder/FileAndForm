import { traceBitmap, type BitmapPixels, type BitmapSettings } from './bitmap';

self.onmessage = async (event: MessageEvent<{ image: BitmapPixels; settings: BitmapSettings }>) => {
    try {
        self.postMessage({ result: await traceBitmap(event.data.image, event.data.settings) });
    } catch (error) {
        self.postMessage({ error: (error as Error).message });
    }
};
