export const consoleRoles = ['admin', 'approver', 'member'] as const;

export type ConsoleRole = (typeof consoleRoles)[number];
