export const games = {
    treasure: {
        title: 'Treasure Tracker Collection',
        artworks: [
            { id: 'kinopio', name: 'Captain Toad', tone: 'amber', motif: 'gem' },
            { id: 'kinopico', name: 'Toadette', tone: 'pink', motif: 'flower' },
            { id: 'goal-star', name: 'Goal Star', tone: 'mint', motif: 'star' },
            { id: 'boo', name: 'Boo', tone: 'lilac', motif: 'moon' },
            { id: 'magikoopa', name: 'Magikoopa', tone: 'blue', motif: 'wand' },
        ],
        hints: [
            'The little explorer packed everything except a jump button.',
            'Turn the whole mountain to see what the headlamp missed.',
            'A crown of light, a backpack, and a star just out of reach.',
        ],
    },
    precursor: {
        title: 'The Precursor Legacy',
        artworks: [
            { id: 'jak', name: 'Jak', tone: 'mint', motif: 'bolt' },
            { id: 'daxter', name: 'Daxter', tone: 'amber', motif: 'paw' },
            { id: 'gol', name: 'Gol', tone: 'lilac', motif: 'flask' },
            { id: 'maia', name: 'Maia', tone: 'pink', motif: 'flask' },
        ],
        hints: [
            'He climbed out of the pool with orange fur and a lot more to say.',
            'A village built on stilts pays its bills in ancient eggs.',
            'When the green stuff heals and the blue stuff makes you fast, leave the dark stuff alone.',
        ],
    },
    castle: {
        title: 'Super Mario 64 DS',
        artworks: [
            { id: 'mario', name: 'Mario', tone: 'pink', motif: 'star' },
            { id: 'luigi', name: 'Luigi', tone: 'mint', motif: 'star' },
            { id: 'wario', name: 'Wario', tone: 'amber', motif: 'star' },
            { id: 'yoshi', name: 'Yoshi', tone: 'mint', motif: 'paw' },
            { id: 'toad', name: 'Toad', tone: 'blue', motif: 'gem' },
            { id: 'goomba', name: 'Goomba', tone: 'amber', motif: 'paw' },
            { id: 'whomp', name: 'Whomp', tone: 'lilac', motif: 'gem' },
        ],
        hints: [
            'The castle has paintings you can jump through, if you find the right keys first.',
            'Thirty extra stars turned a solo trip into a four-person rescue.',
            'The doorman has a face of stone and a habit of falling flat.',
        ],
    },
} as const;

export type GameId = keyof typeof games;
export type Artwork = (typeof games)[GameId]['artworks'][number];
export type ArtworkId = Artwork['id'];

const hints = Object.values(games).flatMap(game => [...game.hints]);

export function randomHint(previous?: string) {
    const choices = hints.filter(hint => hint !== previous);
    return choices[Math.floor(Math.random() * choices.length)];
}
