import { CartridgeError } from './cartridge';

const maxTableBytes = 512 * 1024;
const maxFileBytes = 2 * 1024 * 1024;
const playerArchivePath = 'ARCHIVE/arc0.narc';
const decoder = new TextDecoder();
type Extent = { start: number; end: number };

function damaged(): never {
    throw new CartridgeError('damaged');
}

function names(fnt: DataView, fat: DataView, dataSize: number) {
    if (fnt.byteLength < 8 || !fat.byteLength || fat.byteLength % 8) damaged();
    const dirCount = fnt.getUint16(6, true);
    if (!dirCount || dirCount > 4096 || dirCount * 8 > fnt.byteLength) damaged();
    const paths = new Map<string, Extent>();
    const stack = [{ id: 0xf000, path: '' }];
    const visited = new Set<number>();
    while (stack.length) {
        const { id, path } = stack.pop()!;
        const index = id - 0xf000;
        if (index < 0 || index >= dirCount || visited.has(id)) damaged();
        visited.add(id);
        const record = index * 8;
        let offset = fnt.getUint32(record, true);
        let file = fnt.getUint16(record + 4, true);
        if (offset < dirCount * 8) damaged();
        while (true) {
            if (offset >= fnt.byteLength) damaged();
            const control = fnt.getUint8(offset++);
            if (control === 0) break;
            const size = control & 0x7f;
            if (!size || offset + size > fnt.byteLength) damaged();
            const name = decoder.decode(new Uint8Array(fnt.buffer, fnt.byteOffset + offset, size));
            const relative = path + name;
            offset += size;
            if (control & 0x80) {
                if (offset + 2 > fnt.byteLength) damaged();
                stack.push({ id: fnt.getUint16(offset, true), path: relative + '/' });
                offset += 2;
            } else {
                if (file * 8 + 8 > fat.byteLength) damaged();
                const start = fat.getUint32(file * 8, true);
                const end = fat.getUint32(file * 8 + 4, true);
                if (end < start || end > dataSize) damaged();
                paths.set(relative, { start, end });
                file++;
            }
        }
    }
    return paths;
}

function readNarc(archive: Uint8Array<ArrayBuffer>) {
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    if (archive.length < 16 || decoder.decode(archive.subarray(0, 4)) !== 'NARC') damaged();
    const count = view.getUint16(14, true);
    let offset = view.getUint16(12, true);
    if (offset < 16) damaged();
    const chunks = new Map<string, DataView<ArrayBuffer>>();
    for (let i = 0; i < count; i++) {
        if (offset + 8 > archive.length) damaged();
        const kind = decoder.decode(archive.subarray(offset, offset + 4));
        const size = view.getUint32(offset + 4, true);
        if (size < 8 || offset + size > archive.length) damaged();
        chunks.set(kind, new DataView(archive.buffer, archive.byteOffset + offset + 8, size - 8));
        offset += size;
    }
    const fat = chunks.get('BTAF'), fnt = chunks.get('BTNF'), image = chunks.get('GMIF');
    if (!fat || fat.byteLength < 4 || !fnt || !image) damaged();
    const fatSize = fat.getUint16(0, true) * 8;
    if (fatSize > fat.byteLength - 4) damaged();
    const paths = names(fnt, new DataView(fat.buffer, fat.byteOffset + 4, fatSize), image.byteLength);
    return (path: string) => {
        const extent = paths.get(path);
        if (!extent) damaged();
        return new Uint8Array(image.buffer, image.byteOffset + extent.start, extent.end - extent.start);
    };
}

export async function openMarioCard(image: Blob) {
    if (image.size < 512) throw new CartridgeError('unsupported');
    const header = await image.slice(0, 512).arrayBuffer();
    const signature = new Uint8Array(header, 0, 18);
    const title = decoder.decode(signature.subarray(0, 11));
    const gameCode = decoder.decode(signature.subarray(12, 16));
    if (title !== 'S.MARIO64DS' || !/^ASM[PEJK]$/.test(gameCode) ||
        decoder.decode(signature.subarray(16)) !== '01') throw new CartridgeError('unsupported');
    const view = new DataView(header);
    if (view.getUint8(0x12) !== 0) damaged();

    async function read(start: number, end: number, limit: number) {
        if (start < 512 || end <= start || end > image.size || end - start > limit) damaged();
        const bytes = await image.slice(start, end).arrayBuffer();
        if (bytes.byteLength !== end - start) damaged();
        return new Uint8Array(bytes);
    }

    function table(offset: number) {
        const start = view.getUint32(offset, true);
        const size = view.getUint32(offset + 4, true);
        return read(start, start + size, maxTableBytes);
    }

    const [fnt, fat] = await Promise.all([table(0x40), table(0x48)]);
    const paths = names(new DataView(fnt.buffer), new DataView(fat.buffer), image.size);
    async function asset(path: string) {
        const extent = paths.get(path);
        if (!extent) damaged();
        return read(extent.start, extent.end, maxFileBytes);
    }
    const archived = readNarc(await asset(playerArchivePath));
    return async (path: string) => path.startsWith('arc0:') ? archived(path.slice(5)) : asset(path);
}
