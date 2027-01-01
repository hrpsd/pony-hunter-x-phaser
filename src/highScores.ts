const KEY = 'pony-hunter-x.high-scores';
const MAX_ENTRIES = 5;

/** The best round scores, kept in this browser, highest first. */
class HighScores {
    readonly scores: number[] = [];

    constructor() {
        try {
            const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
            if (Array.isArray(saved)) {
                this.scores = saved.filter((score): score is number => Number.isInteger(score) && score > 0).sort((a, b) => b - a).slice(0, MAX_ENTRIES);
            }
        } catch {
            // No storage, or something else in it: the table starts empty.
        }
    }

    /** Adds a score to the table. Returns its place, 0 being the best, or -1 if it did not make the table. */
    add(score: number): number {
        const better = this.scores.filter((other) => other >= score).length;
        if (better >= MAX_ENTRIES || score <= 0) {
            return -1;
        }
        this.scores.splice(better, 0, score);
        this.scores.length = Math.min(this.scores.length, MAX_ENTRIES);
        try {
            localStorage.setItem(KEY, JSON.stringify(this.scores));
        } catch {
            // The table lasts until the page is closed.
        }
        return better;
    }
}

export const highScores = new HighScores();
