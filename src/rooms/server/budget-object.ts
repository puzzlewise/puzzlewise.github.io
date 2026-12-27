import { DurableObject, type DurableObjectState } from 'cloudflare:workers';
import { RoomBudgetCore, type SpendKind, type SpendResult } from './room-budget.js';

export class RoomBudget extends DurableObject {
    private readonly core: RoomBudgetCore;

    constructor(ctx: DurableObjectState, env: unknown) {
        super(ctx, env);
        const sql = ctx.storage.sql;
        sql.exec(
            'CREATE TABLE IF NOT EXISTS spent (id INTEGER PRIMARY KEY CHECK (id = 0), day INTEGER NOT NULL, used INTEGER NOT NULL, creates INTEGER NOT NULL)',
        );
        this.core = new RoomBudgetCore(
            {
                read: () => {
                    const rows = sql.exec('SELECT day, used, creates FROM spent WHERE id = 0').toArray();
                    if (rows.length === 0) return null;
                    const [row] = rows;

                    return { day: Number(row.day), used: Number(row.used), creates: Number(row.creates) };
                },
                write: (day, used, creates) => {
                    sql.exec(
                        'INSERT OR REPLACE INTO spent (id, day, used, creates) VALUES (0, ?, ?, ?)',
                        day,
                        used,
                        creates,
                    );
                },
            },
            () => Date.now(),
        );
    }

    spend(kind: SpendKind, address: string | null): SpendResult {
        return this.core.spend(kind, address);
    }
}
