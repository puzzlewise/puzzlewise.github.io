export interface TracedTabChoice {
    templateIdx: number;
    templateId: string;
    flip: boolean;
    scalex: number;
    scaley: number;
    mid: number;
    neckScale: number;
}

let tracedTabRecorder: (choice: TracedTabChoice) => void = () => {};

export function setTracedTabChoiceRecorder(
    fn: ((choice: TracedTabChoice) => void) | null,
): void {
    tracedTabRecorder = fn ?? (() => {});
}

export function recordTracedTabChoice(choice: TracedTabChoice): void {
    tracedTabRecorder(choice);
}
