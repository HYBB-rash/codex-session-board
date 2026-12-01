const migrations = {
    "/api/task-migration/preview": { kind: "task", action: "preview" },
    "/api/task-migration/apply": { kind: "task", action: "apply" },
    "/api/archive-migration/preview": { kind: "archive", action: "preview" },
    "/api/archive-migration/apply": { kind: "archive", action: "apply" },
    "/api/archive-migration/rollback": { kind: "archive", action: "rollback" },
} as const;

export type MigrationRequest = (typeof migrations)[keyof typeof migrations];

export function migrationRequest(path: string): MigrationRequest | undefined {
    return Object.hasOwn(migrations, path)
        ? migrations[path as keyof typeof migrations]
        : undefined;
}
