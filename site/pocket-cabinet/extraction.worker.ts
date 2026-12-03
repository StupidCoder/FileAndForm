import './wasm_exec.js';
import wasmUrl from './characters.wasm?url';
import { CartridgeError, openCartridge, type Cartridge, type CartridgeErrorCode } from './cartridge';

export type ArtworkId = 'kinopio' | 'kinopico' | 'goal-star' | keyof Cartridge['optionalArtworks'];
export type ExtractionRequest = { type: 'scan'; file: File } | { type: 'extract'; id: ArtworkId };
export type ExtractionReply = { type: 'scanned'; optionalArtworks: Cartridge['optionalArtworks'] } |
    { type: 'model'; id: ArtworkId; bytes: Uint8Array<ArrayBuffer> } |
    { type: 'error'; reason: CartridgeErrorCode | 'extraction' };

type Extract = (id: ArtworkId, read: Cartridge['readArchive'],
    complete: (error: string | null, bytes: Uint8Array<ArrayBuffer>) => void) => void;

const scope = self as unknown as {
    Go: new () => { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void> };
    extractCabinetCharacter?: Extract;
    onmessage: (event: MessageEvent<ExtractionRequest>) => void;
    postMessage: (message: ExtractionReply, transfer?: Transferable[]) => void;
};

let cartridge: Cartridge | undefined;
let converter: Promise<Extract> | undefined;
let active = false;

async function startConverter() {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw Error('Cannot load the cartridge decoder.');
    const go = new scope.Go();
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), go.importObject);
    void go.run(instance).catch(error => console.error(error));
    if (!scope.extractCabinetCharacter) throw Error('The cartridge decoder did not start.');
    return scope.extractCabinetCharacter;
}

scope.onmessage = async ({ data }) => {
    if (active) return;
    active = true;
    try {
        if (data.type === 'scan') {
            cartridge = undefined;
            cartridge = await openCartridge(data.file);
            scope.postMessage({ type: 'scanned', optionalArtworks: cartridge.optionalArtworks });
        } else {
            if (!cartridge) throw Error('Choose a cartridge image first.');
            converter ??= startConverter().catch(error => {
                converter = undefined;
                throw error;
            });
            const extract = await converter;
            const read = cartridge.readArchive;
            const bytes = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
                extract(data.id, read, (error, output) => error ? reject(Error(error)) : resolve(output));
            });
            scope.postMessage({ type: 'model', id: data.id, bytes }, [bytes.buffer]);
        }
    } catch (error) {
        if (!(error instanceof CartridgeError)) console.error(error);
        const reason = data.type === 'scan' ?
            (error instanceof CartridgeError ? error.code : 'damaged') : 'extraction';
        scope.postMessage({ type: 'error', reason });
    } finally {
        active = false;
    }
};
