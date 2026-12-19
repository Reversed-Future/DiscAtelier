-- A sale belongs to one physical copy. Its purchase and bindings stay intact.
CREATE TABLE IF NOT EXISTS copy_sales (
    copy_id TEXT PRIMARY KEY NOT NULL REFERENCES copies(id) ON DELETE CASCADE,
    sold_at TEXT NOT NULL,
    amount_minor INTEGER CHECK(amount_minor BETWEEN 0 AND 9000000000000),
    currency TEXT NOT NULL CHECK(currency IN ('CNY','HKD','JPY')),
    platform TEXT NOT NULL,
    notes TEXT NOT NULL
);
