import './worker-traced-tabs.js';
import { handleGenerationRequest, describeFailure } from './generation-worker-core.js';
import type { GenerationRequest } from './generation-core.js';
import type { GenerationResponse } from './generation-worker-core.js';

const workerScope = self as unknown as {
    addEventListener(
        type: 'message',
        listener: (event: MessageEvent<GenerationRequest>) => void,
    ): void;
    postMessage(message: GenerationResponse): void;
};

workerScope.addEventListener('message', (event) => {
    try {
        workerScope.postMessage(handleGenerationRequest(event.data));
    } catch (err) {
        workerScope.postMessage(describeFailure('infrastructure', err));
    }
});
