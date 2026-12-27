declare module 'cloudflare:workers' {
    export interface HibernatableSocket {
        readonly readyState: number;
        accept(): void;
        send(message: string): void;
        close(code?: number, reason?: string): void;
        serializeAttachment(value: unknown): void;
        deserializeAttachment(): unknown;
    }

    export interface DurableObjectState {
        readonly storage: {
            readonly kv: {
                get(key: string): unknown;
                put(key: string, value: unknown): void;
            };
            readonly sql: {
                exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
            };
            setAlarm(at: number): Promise<void>;
            deleteAll(): Promise<void>;
        };
        acceptWebSocket(socket: HibernatableSocket): void;
        getWebSockets(): HibernatableSocket[];
        setWebSocketAutoResponse(pair: unknown): void;
        getWebSocketAutoResponseTimestamp(socket: HibernatableSocket): Date | null;
    }

    export abstract class DurableObject<Env = unknown> {
        protected readonly ctx: DurableObjectState;
        protected readonly env: Env;
        constructor(ctx: DurableObjectState, env: Env);
    }
}
