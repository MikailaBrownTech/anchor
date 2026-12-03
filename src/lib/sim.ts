/**
 * The phone simulator has no sign-in, and it can read and delete demo people by phone number.
 * It runs in development. On a deployed site it stays off unless ENABLE_SIM=on is set on purpose,
 * and it should never be on once real people's information is in that database.
 */
export const simEnabled = () => process.env.NODE_ENV !== 'production' || process.env.ENABLE_SIM === 'on';
