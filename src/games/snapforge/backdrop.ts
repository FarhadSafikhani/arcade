/** Twilight backdrops, matched to the palette in snapforge.css. They stay a mid blue so black bricks still show. */
export const MODEL_BACKDROP = 0x414c72;
export const PILE_BACKDROP = 0x2b3557;
/** The table is lit, so it appears on screen as a lighter lavender, about #71779f. */
export const TABLE_COLOR = 0x4f5370;

const LEVEL_CARDS: Record<string, number> = {
    duck: 0x665e53, apple: 0x664553, pineapple: 0x586853,
    'sports-car': 0x664c53, castle: 0x494173
};
const COLLECTION_CARDS: Record<string, number> = {
    'land-animal': 0x635655, fruit: 0x664953, bird: 0x665b53,
    car: 0x41556e, landmarks: 0x494173, ocean: 0x3c6473, dinosaur: 0x5d6356
};

export function cardBackdrop(levelId: string, collection: string): number {
    return LEVEL_CARDS[levelId] ?? COLLECTION_CARDS[collection] ?? 0x3c5773;
}
