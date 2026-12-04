import './wasm_exec.js';
import wasmUrl from './characters.wasm?url';
import { CartridgeError, openCartridge, type CartridgeErrorCode } from './cartridge';
import { openMarioCard } from './ds-card';
import { openJakDisc } from './disc';
import { games, type ArtworkId, type GameId } from './games';

type ArchiveReader = (name: string) => Promise<Uint8Array<ArrayBuffer>>;
type GameImage = { game: GameId; ids: ArtworkId[]; read: ArchiveReader };

export type ExtractionRequest = { type: 'scan'; file: File } | { type: 'extract'; id: ArtworkId };
export type ExtractionReply = { type: 'scanned'; game: GameId; ids: ArtworkId[] } |
    { type: 'model'; id: ArtworkId; bytes: Uint8Array<ArrayBuffer> } |
    { type: 'error'; reason: CartridgeErrorCode | 'extraction' };

type Extract = (id: ArtworkId, read: ArchiveReader,
    complete: (error: string | null, bytes: Uint8Array<ArrayBuffer>) => void) => void;

async function openImage(file: File): Promise<GameImage> {
    try {
        const { readArchive, optionalArtworks } = await openCartridge(file);
        const ids = games.treasure.artworks.map(({ id }) => id)
            .filter(id => id !== 'boo' && id !== 'magikoopa' || optionalArtworks[id]);
        return { game: 'treasure', ids, read: readArchive };
    } catch (error) {
        if (!(error instanceof CartridgeError) || error.code !== 'unsupported') throw error;
    }
    try {
        const read = await openMarioCard(file);
        return { game: 'castle', ids: games.castle.artworks.map(({ id }) => id), read };
    } catch (error) {
        if (!(error instanceof CartridgeError) || error.code !== 'unsupported') throw error;
    }
    const read = await openJakDisc(file);
    return { game: 'precursor', ids: games.precursor.artworks.map(({ id }) => id), read };
}

const scope = self as unknown as {
    Go: new () => { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void> };
    extractCabinetCharacter?: Extract;
    onmessage: (event: MessageEvent<ExtractionRequest>) => void;
    postMessage: (message: ExtractionReply, transfer?: Transferable[]) => void;
};

let image: GameImage | undefined;
let converter: Promise<Extract> | undefined;
let active = false;

async function startConverter() {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw Error('Cannot load the game image decoder.');
    const go = new scope.Go();
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), go.importObject);
    void go.run(instance).catch(error => console.error(error));
    if (!scope.extractCabinetCharacter) throw Error('The game image decoder did not start.');
    return scope.extractCabinetCharacter;
}

scope.onmessage = async ({ data }) => {
    if (active) return;
    active = true;
    try {
        if (data.type === 'scan') {
            image = undefined;
            image = await openImage(data.file);
            scope.postMessage({ type: 'scanned', game: image.game, ids: image.ids });
        } else {
            if (!image?.ids.includes(data.id)) throw Error('Choose an available model.');
            converter ??= startConverter().catch(error => {
                converter = undefined;
                throw error;
            });
            const extract = await converter;
            const read = image.read;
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
