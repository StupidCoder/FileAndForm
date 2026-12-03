const sectorSize = 512;
const noEntry = 0xffffffff;
const maxTableBytes = 8 * 1024 * 1024;
const maxArchiveBytes = 32 * 1024 * 1024;
const nameDecoder = new TextDecoder('utf-16le', { fatal: true });

export type CartridgeErrorCode = 'unsupported' | 'encrypted' | 'damaged';

export class CartridgeError extends Error {
    readonly code: CartridgeErrorCode;

    constructor(code: CartridgeErrorCode) {
        super(code);
        this.code = code;
    }
}

type Span = { start: number; size: number };
export type Cartridge = {
    optionalArtworks: Record<'boo' | 'magikoopa', boolean>;
    readArchive(name: string): Promise<Uint8Array<ArrayBuffer>>;
};

function damaged(): never {
    throw new CartridgeError('damaged');
}

function within(start: number, size: number, length: number) {
    return Number.isSafeInteger(start) && Number.isSafeInteger(size) &&
        start >= 0 && size >= 0 && start <= length - size;
}

async function read(image: Blob, start: number, size: number) {
    if (!within(start, size, image.size)) damaged();
    const data = await image.slice(start, start + size).arrayBuffer();
    if (data.byteLength !== size) damaged();
    return new DataView(data);
}

const u32 = (data: DataView, offset: number) => data.getUint32(offset, true);
const u64 = (data: DataView, offset: number) => Number(data.getBigUint64(offset, true));

function ascii(data: DataView, offset: number, length: number) {
    return String.fromCharCode(...new Uint8Array(data.buffer, offset, length));
}

function mediaUnit(data: DataView) {
    const shift = data.getUint8(0x18e);
    if (shift > 8) damaged();
    return sectorSize * 2 ** shift;
}

function* siblings(table: DataView, first: number, fixedSize: number) {
    const visited = new Set<number>();
    for (let offset = first; offset !== noEntry; offset = u32(table, offset + 4)) {
        if (!within(offset, fixedSize, table.byteLength) || visited.has(offset)) damaged();
        visited.add(offset);
        const length = u32(table, offset + fixedSize - 4);
        const start = offset + fixedSize;
        if (length % 2 || length > 1024 || !within(start, length, table.byteLength)) damaged();
        const name = nameDecoder.decode(new Uint8Array(table.buffer, start, length));
        yield { offset, name };
    }
}

// Read the NCSD executable partition's plaintext NCCH RomFS. Only the IVFC
// headers, two RomFS metadata tables and requested SZS files enter memory.
export async function openCartridge(image: Blob): Promise<Cartridge> {
    if (image.size < sectorSize) throw new CartridgeError('unsupported');
    const card = await read(image, 0, sectorSize);
    if (ascii(card, 0x100, 4) !== 'NCSD') throw new CartridgeError('unsupported');
    const unit = mediaUnit(card);
    const partition = { start: u32(card, 0x120) * unit, size: u32(card, 0x124) * unit };
    if (partition.size < sectorSize || !within(partition.start, partition.size, image.size)) damaged();
    const header = await read(image, partition.start, sectorSize);
    if (ascii(header, 0x100, 4) !== 'NCCH') damaged();

    // Captain Toad cartridge product family. Names on disk are arbitrary.
    if (!/^CTR-P-BZP[EPJK]$/.test(ascii(header, 0x150, 10))) throw new CartridgeError('unsupported');
    if ((header.getUint8(0x18f) & 4) === 0) throw new CartridgeError('encrypted');
    const contentUnit = mediaUnit(header);
    const rom = { start: u32(header, 0x1b0) * contentUnit, size: u32(header, 0x1b4) * contentUnit };
    if (rom.size < 0x60 || !within(rom.start, rom.size, partition.size)) damaged();
    rom.start += partition.start;
    const ivfc = await read(image, rom.start, 0x60);
    if (ascii(ivfc, 0, 4) !== 'IVFC' || u32(ivfc, 4) !== 0x10000) damaged();
    const blockShift = u32(ivfc, 0x4c);
    if (blockShift < 6 || blockShift > 20) damaged();
    const block = 2 ** blockShift;
    const levelStart = Math.ceil((0x60 + u32(ivfc, 8)) / block) * block;
    const levelSize = u64(ivfc, 0x44);
    if (levelSize < 0x28 || !within(levelStart, levelSize, rom.size)) damaged();
    const base = rom.start + levelStart;
    const level = await read(image, base, 0x28);
    if (u32(level, 0) !== 0x28) damaged();
    const dataStart = u32(level, 0x24);
    if (!within(dataStart, 0, levelSize)) damaged();

    async function readTable(field: number) {
        const start = u32(level, field);
        const size = u32(level, field + 4);
        if (start < 0x28 || size > maxTableBytes || !within(start, size, dataStart)) damaged();
        return read(image, base + start, size);
    }
    const [dirs, files] = await Promise.all([readTable(0x0c), readTable(0x1c)]);
    if (dirs.byteLength < 0x18) damaged();
    const objectDir = [...siblings(dirs, u32(dirs, 8), 0x18)].find(dir => dir.name === 'ObjectData');
    if (!objectDir) damaged();
    const archives = new Map<string, Span>();
    for (const { offset, name } of siblings(files, u32(dirs, objectDir.offset + 0x0c), 0x20)) {
        if (!name.endsWith('.szs')) continue;
        const start = u64(files, offset + 8);
        const size = u64(files, offset + 16);
        if (!within(start, size, levelSize - dataStart)) damaged();
        archives.set(name.slice(0, -4), { start: base + dataStart + start, size });
    }
    if (!['Kinopio', 'KinopicoNpc', 'KinopioAnimationSeason1OpeningStage', 'GoalItem'].every(name => archives.has(name))) damaged();
    const optionalArtworks = { boo: archives.has('Teresa'), magikoopa: archives.has('Kameck') };
    return {
        optionalArtworks,
        async readArchive(name) {
            const archive = archives.get(name);
            if (!archive || archive.size > maxArchiveBytes) damaged();
            const data = await read(image, archive.start, archive.size);
            return new Uint8Array(data.buffer as ArrayBuffer);
        },
    };
}
